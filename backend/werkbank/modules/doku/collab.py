"""Gemeinsames Bearbeiten in Echtzeit (spec.md 8f, Phase D2).

Ein WebSocket je geöffneter Seite (`/api/doku/live/{id}`), Protokoll wie `y-websocket`
(Synchronisation und Anwesenheit). Der Server hält je Seite ein gemeinsames Dokument (pycrdt),
verteilt Änderungen an alle Verbundenen und speichert kurz nach der letzten Änderung:
als Stand des gemeinsamen Dokuments und als geprüftes JSON des Editors (Positivliste wie beim
Speichern über die API). Ist der Inhalt nicht erlaubt, wird nichts gespeichert und alle laden neu.

Rechte: Anmeldung über das Sitzungs-Cookie, Herkunft (Origin) muss die der Werkbank sein. Wer nur
lesen darf (oder die Seite ist gesperrt bzw. der Arbeitsbereich archiviert), bekommt Änderungen,
seine eigenen nimmt der Server nicht an. Ändern sich Rechte oder Sperre, trennt der Server alle
Verbindungen der Seite; die Oberfläche verbindet sich neu und bekommt die neuen Rechte.

Läuft in einem Prozess (uvicorn ohne mehrere Worker); die Räume liegen im Speicher.
"""

import asyncio
import contextlib
import json
import logging
import uuid
from dataclasses import dataclass, field
from typing import Any, Literal

import anyio
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from pycrdt import (
    Doc,
    Encoder,
    YMessageType,
    YSyncMessageType,
    create_awareness_message,
    create_sync_message,
    create_update_message,
    handle_sync_message,
)
from sqlalchemy.exc import DataError

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import SESSION_COOKIE, load_session
from werkbank.db import get_sessionmaker
from werkbank.modules.doku.access import can_edit, load_access, visible_page
from werkbank.modules.doku.content import ContentError, clean_content, has_foreign_attrs
from werkbank.modules.doku.models import DokuPage
from werkbank.modules.doku.service import load_settings, record_edit
from werkbank.modules.doku.ydoc import (
    TYPES_MAX,
    apply_update,
    doc_from_state,
    doc_state,
    doc_to_json,
    json_to_doc,
)
from werkbank.modules.doku.yupdate import Reader, UpdateError, check_update, read_payload

logger = logging.getLogger(__name__)

router = APIRouter()

# Speichern so lange nach der letzten Änderung
SAVE_DELAY_SECONDS = 2.0
# Ging das Speichern schief (z. B. Datenbank kurz nicht erreichbar), nächster Versuch nach
RETRY_DELAY_SECONDS = 10.0
# Größte Nachricht und höchste Zahl gleichzeitiger Verbindungen je Seite
MESSAGE_MAX_BYTES = 2 * 1024 * 1024
PEERS_MAX = 50
# Einträge je Nachricht zur Anwesenheit (ein Browser gibt auch die der anderen weiter)
AWARENESS_MAX = 500
AWARENESS_STATE_MAX = 4000
# So viele unsichtbare Bausteine darf der gespeicherte Stand haben, sonst wird er neu aufgebaut
HIDDEN_TYPES_MAX = 20_000

# Gründe beim Trennen (die Oberfläche lädt bei 4001 neu, bei 4403 nicht mehr verbinden)
CLOSE_RELOAD = 4001
CLOSE_FORBIDDEN = 4403
CLOSE_TOO_BIG = 4413
# So lange wartet der Server beim Trennen auf einen Browser
CLOSE_SECONDS = 2.0


@dataclass(eq=False)
class Peer:
    ws: WebSocket
    name: str
    can_write: bool
    # Objekt-ID der Person (letzte Änderung mit Avatar und Profil)
    oid: str = ""
    # Kennungen der Browser-Fenster dieser Verbindung (Anwesenheit) mit letztem Zähler
    clients: dict[int, int] = field(default_factory=dict)
    # Erst wahr, wenn die Rechte nach dem Beitritt noch einmal geprüft sind; vorher kein Inhalt
    ready: bool = False


@dataclass(eq=False)
class Room:
    page_id: uuid.UUID
    space_id: int
    doc: Doc[Any]
    # Alle Bausteine seit dem Laden, auch gelöschte und solche, die noch auf andere warten
    types: int = 0
    peers: list[Peer] = field(default_factory=list)
    # Anwesenheit aller Verbundenen: Kennung → (Zähler, Zustand als JSON)
    awareness: dict[int, tuple[int, str]] = field(default_factory=dict)
    # Wer seit dem letzten Speichern geändert hat: (Name, Objekt-ID)
    editors: list[tuple[str, str]] = field(default_factory=list)
    dirty: bool = False
    save_task: asyncio.Task[None] | None = None
    closed: bool = False
    saving: asyncio.Lock = field(default_factory=asyncio.Lock)
    # Gesetzt, sobald der geschlossene Raum gespeichert ist; erst dann darf die Seite neu laden
    done: asyncio.Event = field(default_factory=asyncio.Event)


class Rooms:
    """Alle offenen Seiten dieses Prozesses."""

    def __init__(self) -> None:
        self.rooms: dict[uuid.UUID, Room] = {}
        self.loop: asyncio.AbstractEventLoop | None = None
        self._lock: asyncio.Lock | None = None
        self._lock_loop: asyncio.AbstractEventLoop | None = None

    @property
    def lock(self) -> asyncio.Lock:
        """Sperre der laufenden Ereignisschleife (in Tests startet jeder Server eine neue)."""
        loop = asyncio.get_running_loop()
        if self._lock is None or self._lock_loop is not loop:
            self._lock = asyncio.Lock()
            self._lock_loop = loop
            self.rooms.clear()
        return self._lock


ROOMS = Rooms()


# --- Anwesenheit (Format wie y-protocols/awareness) ---------------------------------------


def parse_awareness(payload: bytes) -> list[tuple[int, int, str]]:
    reader = Reader(payload)
    count = reader.count()
    if count > AWARENESS_MAX:
        raise UpdateError("Zu viele Einträge zur Anwesenheit.")
    entries = []
    for _ in range(count):
        client = reader.number()
        clock = reader.number()
        state = reader.block().decode()
        entries.append((client, clock, state))
    return entries


def encode_awareness(entries: list[tuple[int, int, str]]) -> bytes:
    encoder = Encoder()
    encoder.write_var_uint(len(entries))
    for client, clock, state in entries:
        encoder.write_var_uint(client)
        encoder.write_var_uint(clock)
        encoder.write_var_string(state)
    return encoder.to_bytes()


def _with_name(state: str, name: str) -> str:
    """Der angezeigte Name kommt vom Server, nicht aus dem Browser (kein Vortäuschen)."""
    if state == "null":
        return state
    try:
        data = json.loads(state)
    except ValueError:
        return "null"
    if not isinstance(data, dict):
        return "null"
    raw = data.get("user")
    user: dict[str, Any] = raw if isinstance(raw, dict) else {}
    color = user.get("color")
    color = color if isinstance(color, str) else ""
    data["user"] = {"name": name, "color": color[:20]}
    result = json.dumps(data)
    if len(result) > AWARENESS_STATE_MAX:
        return json.dumps({"user": data["user"]})
    return result


# --- Laden und Speichern (in einem Thread mit eigener Datenbank-Sitzung) ------------------


@dataclass
class Entry:
    can_write: bool
    name: str
    oid: str = ""


def _check(settings: Settings, cookie: str | None, page_id: uuid.UUID) -> Entry | None:
    with get_sessionmaker()() as db:
        user = load_session(db, settings, cookie)
        if user is None:
            return None
        if not user.has_any_role(Role.DOKU_USER, Role.DOKU_ADMIN):
            return None
        access = load_access(db, user)
        try:
            page, role = visible_page(db, access, page_id)
        except Exception:
            return None
        writable = (
            can_edit(role) and page.locked_at is None and page.space_id not in access.archived
        )
        db.commit()
        return Entry(can_write=writable, name=user.display_name, oid=access.oid)


def _count_nodes(node: dict[str, Any]) -> int:
    return 1 + sum(_count_nodes(child) for child in node.get("content") or [])


def _doc_from_page(page: DokuPage) -> tuple[Doc[Any], int] | None:
    """Gespeicherter Stand mit der Zahl seiner Bausteine; None, wenn er neu aufzubauen ist."""
    if not page.ystate:
        return None
    try:
        types = check_update(page.ystate)
    except UpdateError:
        logger.warning("Doku %s: gespeicherter Stand unlesbar, neu aufgebaut", page.id.hex)
        return None
    if types > _count_nodes(page.content) + HIDDEN_TYPES_MAX:
        logger.warning("Doku %s: gespeicherter Stand zu groß, neu aufgebaut", page.id.hex)
        return None
    return doc_from_state(page.ystate, types), types


def _load(page_id: uuid.UUID) -> tuple[Doc[Any], int, int] | None:
    """Gemeinsames Dokument, Arbeitsbereich und Zahl der Bausteine."""
    with get_sessionmaker()() as db:
        page = db.get(DokuPage, page_id)
        if page is None or page.deleted_at is not None:
            return None
        stored = _doc_from_page(page)
        if stored is not None:
            return stored[0], page.space_id, stored[1]
        doc = json_to_doc(page.content)
        page.ystate = doc_state(doc)
        types = check_update(page.ystate)
        db.commit()
        return doc, page.space_id, types


SaveResult = Literal["ok", "abgelehnt", "bereinigt"]


def _save(
    page_id: uuid.UUID, state: bytes, content: dict[str, Any], editors: list[tuple[str, str]]
) -> SaveResult:
    """Geprüften Inhalt speichern.

    „abgelehnt“: Inhalt nicht erlaubt, nichts gespeichert. „bereinigt“: Das gemeinsame Dokument
    trug Eigenschaften, die es im Editor nicht gibt (veränderter Client). Gespeichert ist nur der
    geprüfte Inhalt; der Stand des gemeinsamen Dokuments wird verworfen und beim nächsten Öffnen
    aus dem geprüften Inhalt neu aufgebaut. In beiden Fällen lädt der Raum neu."""
    try:
        cleaned, text = clean_content(content)
    except ContentError:
        # Ohne den Fehlertext: Er kann Teile des Inhalts nennen (Log Injection)
        logger.warning("Doku %s: Inhalt aus der Live-Bearbeitung abgelehnt", page_id.hex)
        return "abgelehnt"
    foreign = has_foreign_attrs(content)
    if foreign:
        logger.warning(
            "Doku %s: fremde Eigenschaften aus der Live-Bearbeitung entfernt", page_id.hex
        )
    with get_sessionmaker()() as db:
        page = db.get(DokuPage, page_id)
        if page is None or page.deleted_at is not None:
            return "ok"
        page.ystate = None if foreign else state
        if cleaned != page.content:
            page.content = cleaned
            page.text = text
            settings = load_settings(db)
            for name, oid in editors or [("", "")]:
                record_edit(db, page, name, settings, oid=oid)
        db.commit()
    return "bereinigt" if foreign else "ok"


# --- Räume --------------------------------------------------------------------------------


async def _send(peer: Peer, data: bytes) -> None:
    with contextlib.suppress(Exception):
        await peer.ws.send_bytes(data)


async def _broadcast(room: Room, data: bytes, skip: Peer | None = None) -> None:
    for peer in list(room.peers):
        if peer is not skip and peer.ready:
            await _send(peer, data)


async def _save_doc(room: Room, editors: list[tuple[str, str]]) -> SaveResult:
    state = doc_state(room.doc)
    try:
        content = doc_to_json(room.doc)
    except ContentError:
        logger.warning("Doku %s: Inhalt aus der Live-Bearbeitung abgelehnt", room.page_id.hex)
        return "abgelehnt"
    try:
        return await anyio.to_thread.run_sync(_save, room.page_id, state, content, editors)
    except DataError:
        # Die Datenbank nimmt den Inhalt nicht an; ein neuer Versuch hülfe nicht
        logger.warning("Doku %s: Inhalt von der Datenbank abgelehnt", room.page_id.hex)
        return "abgelehnt"


async def _persist(room: Room) -> None:
    # Nacheinander: Beim Schließen ist ein schon laufendes Speichern so auch wirklich fertig
    async with room.saving:
        if not room.dirty:
            return
        room.dirty = False
        editors = list(room.editors)
        room.editors.clear()
        try:
            result = await _save_doc(room, editors)
        except Exception:
            # Nichts gespeichert: Die Änderungen bleiben offen, samt der Personen dahinter
            room.dirty = True
            room.editors[:0] = [entry for entry in editors if entry not in room.editors]
            raise
    if result != "ok":
        await _close_room(room, CLOSE_RELOAD, persist=False)


async def _save_later(room: Room, delay: float) -> None:
    await asyncio.sleep(delay)
    room.save_task = None
    try:
        await _persist(room)
    except Exception as exc:
        logger.error("Doku %s: Speichern fehlgeschlagen (%s)", room.page_id.hex, type(exc).__name__)
        if not room.closed:
            _schedule_save(room, RETRY_DELAY_SECONDS)


def _schedule_save(room: Room, delay: float | None = None) -> None:
    if room.save_task is None:
        wait = SAVE_DELAY_SECONDS if delay is None else delay
        room.save_task = asyncio.create_task(_save_later(room, wait))


async def _close_room(room: Room, code: int, *, persist: bool) -> None:
    if room.closed:
        return
    room.closed = True
    if room.save_task is not None:
        room.save_task.cancel()
        room.save_task = None
    try:
        if persist:
            await _persist(room)
    finally:
        # Erst nach dem Speichern austragen: Wer schon wieder beitritt, lüde sonst den alten Stand
        # und überschriebe damit die letzten Eingaben
        if ROOMS.rooms.get(room.page_id) is room:
            del ROOMS.rooms[room.page_id]
        room.done.set()
        # Auch nach einem Fehler beim Speichern trennen: Sonst bliebe ein entzogener Zugriff offen
        peers = list(room.peers)
        room.peers.clear()
        await asyncio.gather(*(_disconnect(peer, code) for peer in peers))


async def _disconnect(peer: Peer, code: int) -> None:
    """Trennen; wer nichts mehr abnimmt, hält die anderen nicht auf."""
    with contextlib.suppress(Exception):
        await asyncio.wait_for(peer.ws.close(code), CLOSE_SECONDS)


async def _room(page_id: uuid.UUID) -> Room | None:
    while (leaving := ROOMS.rooms.get(page_id)) is not None and leaving.closed:
        await leaving.done.wait()
    async with ROOMS.lock:
        room = ROOMS.rooms.get(page_id)
        if room is not None:
            return room
        loaded = await anyio.to_thread.run_sync(_load, page_id)
        if loaded is None:
            return None
        room = Room(page_id=page_id, space_id=loaded[1], doc=loaded[0], types=loaded[2])
        ROOMS.rooms[page_id] = room
        ROOMS.loop = asyncio.get_running_loop()
        return room


async def _handle(room: Room, peer: Peer, message: bytes) -> None:
    if not message:
        return
    kind = message[0]
    body = message[1:]
    if kind == YMessageType.SYNC and body:
        sync_type = body[0]
        if sync_type == YSyncMessageType.SYNC_STEP1:
            # Länge vorab prüfen: Die Bibliothek liest sie ohne Grenze
            read_payload(body[1:])
            reply = handle_sync_message(body, room.doc)
            if reply is not None:
                await _send(peer, reply)
            return
        if not peer.can_write:
            # Nur lesen: Änderungen aus diesem Browser werden nicht übernommen
            return
        update = read_payload(body[1:])
        if update == b"\x00\x00":
            return
        types = check_update(update)
        if types > TYPES_MAX:
            raise UpdateError("Zu viele Bausteine auf einmal.")
        room.types += types
        apply_update(room.doc, update, room.types)
        await _broadcast(room, create_update_message(update), skip=peer)
        if (peer.name, peer.oid) not in room.editors:
            room.editors.append((peer.name, peer.oid))
        room.dirty = True
        if room.types > TYPES_MAX:
            # Speichern und neu laden: Dabei fällt weg, was nur noch mitgeschleppt wird
            logger.info("Doku %s: viele Bausteine, Seite lädt neu", room.page_id.hex)
            await _close_room(room, CLOSE_RELOAD, persist=True)
            return
        _schedule_save(room)
    elif kind == YMessageType.AWARENESS and body:
        entries = []
        for client, clock, state in parse_awareness(read_payload(body)):
            if len(peer.clients) >= 10 and client not in peer.clients:
                continue
            peer.clients[client] = clock
            safe = _with_name(state, peer.name)
            room.awareness[client] = (clock, safe)
            if safe == "null":
                room.awareness.pop(client, None)
            entries.append((client, clock, safe))
        if entries:
            await _broadcast(room, create_awareness_message(encode_awareness(entries)), skip=peer)


async def _leave(room: Room, peer: Peer) -> None:
    if peer in room.peers:
        room.peers.remove(peer)
    gone = [(client, clock + 1, "null") for client, clock in peer.clients.items()]
    for client, _, _ in gone:
        room.awareness.pop(client, None)
    if gone:
        await _broadcast(room, create_awareness_message(encode_awareness(gone)))
    if not room.peers:
        await _close_room(room, 1000, persist=True)


def _error_kind(exc: Exception) -> str:
    """Feste Bezeichnung der Fehlerart für das Protokoll (kein Text aus der Nachricht)."""
    for kind, label in (
        (ValueError, "ungültiger Inhalt"),
        (KeyError, "fehlendes Feld"),
        (TypeError, "falscher Typ"),
        (IndexError, "zu kurz"),
    ):
        if isinstance(exc, kind):
            return label
    return "anderer Fehler"


@router.websocket("/api/doku/live/{page_id}")
async def live(websocket: WebSocket, page_id: uuid.UUID) -> None:
    settings: Settings = websocket.app.state.settings
    origin = websocket.headers.get("origin", "")
    entry = None
    if origin == settings.public_origin:
        entry = await anyio.to_thread.run_sync(
            _check, settings, websocket.cookies.get(SESSION_COOKIE), page_id
        )
    await websocket.accept()
    if entry is None:
        await websocket.close(CLOSE_FORBIDDEN)
        return
    room = await _room(page_id)
    if room is None or len(room.peers) >= PEERS_MAX:
        await websocket.close(CLOSE_FORBIDDEN if room is None else 1013)
        return
    peer = Peer(ws=websocket, name=entry.name, can_write=entry.can_write, oid=entry.oid)
    room.peers.append(peer)
    try:
        # Zwischen Prüfung und Beitritt können sich Rechte geändert haben; das Trennen der offenen
        # Seiten hätte diese Verbindung dann noch nicht erfasst
        now = await anyio.to_thread.run_sync(
            _check, settings, websocket.cookies.get(SESSION_COOKIE), page_id
        )
        if room.closed or now is None or now.can_write != peer.can_write:
            await websocket.close(CLOSE_FORBIDDEN if now is None else CLOSE_RELOAD)
            return
        peer.ready = True
        await _send(peer, create_sync_message(room.doc))
        if room.awareness:
            await _send(
                peer,
                create_awareness_message(
                    encode_awareness([(c, clock, s) for c, (clock, s) in room.awareness.items()])
                ),
            )
        while True:
            message = await websocket.receive_bytes()
            if len(message) > MESSAGE_MAX_BYTES:
                await websocket.close(CLOSE_TOO_BIG)
                break
            if room.closed:
                break
            try:
                await _handle(room, peer, message)
            except Exception as exc:  # fehlerhafte Nachricht: Verbindung trennen
                # Nur ein fester Text je Fehlerart, nichts aus der Nachricht (Log Injection)
                logger.warning(
                    "Doku %s: Nachricht nicht verarbeitet (%s)", room.page_id.hex, _error_kind(exc)
                )
                await websocket.close(1003)
                break
    except WebSocketDisconnect:
        pass
    except RuntimeError:
        # Verbindung schon geschlossen (z. B. durch Zurücksetzen des Raums)
        pass
    finally:
        if not room.closed:
            await _leave(room, peer)


# --- Aufrufe aus der API (laufen in Threads) -----------------------------------------------


def reset_page(page_id: uuid.UUID, *, persist: bool, timeout: float = 10.0) -> None:
    """Alle Verbindungen einer Seite trennen (sie laden neu). `persist`: offene Änderungen
    vorher speichern (z. B. beim Sperren); sonst verwerfen (z. B. beim Wiederherstellen)."""
    reset_pages([page_id], persist=persist, timeout=timeout)


def reset_pages(page_ids: list[uuid.UUID], *, persist: bool, timeout: float = 10.0) -> None:
    """Wie `reset_page` für mehrere Seiten, gleichzeitig: Keine wartet auf eine andere."""
    loop = ROOMS.loop
    rooms = [room for page_id in page_ids if (room := ROOMS.rooms.get(page_id)) is not None]
    if loop is None or not rooms or loop.is_closed():
        return

    async def close_all() -> None:
        await asyncio.gather(
            *(_close_room(room, CLOSE_RELOAD, persist=persist) for room in rooms),
            return_exceptions=True,
        )

    future = asyncio.run_coroutine_threadsafe(close_all(), loop)
    with contextlib.suppress(Exception):
        future.result(timeout)


def reset_space(space_id: int) -> None:
    """Alle offenen Seiten eines Arbeitsbereichs trennen (Rechte oder Archiv geändert)."""
    rooms = list(ROOMS.rooms.values())
    reset_pages([room.page_id for room in rooms if room.space_id == space_id], persist=True)
