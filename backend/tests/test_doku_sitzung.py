# ruff: noqa: F811  (Fixtures aus test_doku)
"""Offene Doku-Seiten enden mit der Sitzung: Abmelden, anderes Gerät, Ablauf, geänderte Rollen."""

import asyncio
import uuid
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pycrdt import Doc, create_update_message
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from tests.test_doku import (  # noqa: F401
    BASE,
    LIVE,
    _ends_with,
    _nested,
    _wait_for,
    client_for,
    db,
    new_page,
    space,
)
from werkbank.core.models import User, UserSession
from werkbank.core.sessions import SESSION_COOKIE, hash_token, now_utc
from werkbank.modules.doku import collab

SESSIONS = "/api/account/sessions"


def _cookie(client: TestClient) -> str:
    return str(client.cookies[SESSION_COOKIE])


def _joined(count: int = 1) -> bool:
    """Wartet, bis so viele Verbindungen den Inhalt bekommen (nach der zweiten Prüfung)."""
    return _wait_for(lambda: sum(peer.ready for peer in collab._open_peers()) >= count)


def _hash(client: TestClient) -> str:
    return hash_token(_cookie(client))


def _logout(this: TestClient, other: TestClient, db: Session) -> None:
    assert this.post("/auth/logout").status_code == 303


def _end_from_other_device(this: TestClient, other: TestClient, db: Session) -> None:
    session_id = db.scalar(select(UserSession.id).where(UserSession.token_hash == _hash(this)))
    assert other.delete(f"{SESSIONS}/{session_id}").status_code == 200


def _end_all_others(this: TestClient, other: TestClient, db: Session) -> None:
    assert other.post(f"{SESSIONS}/logout-others").status_code == 200


def _login_again(this: TestClient, other: TestClient, db: Session) -> None:
    body = {"oid": "ina-beispiel", "name": "Ina Beispiel", "roles": ["Doku.Nutzer"]}
    assert this.post("/auth/test-login", json=body).status_code == 303


@pytest.mark.db
@pytest.mark.parametrize("end", [_logout, _end_from_other_device, _end_all_others, _login_again])
def test_open_page_ends_with_the_session(
    db: Session, space: int, end: Callable[[TestClient, TestClient, Session], None]
) -> None:
    other = client_for("Ina Beispiel")
    page = new_page(other, space, "Ablauf")["id"]
    with (
        client_for("Ina Beispiel") as ina,
        ina.websocket_connect(f"{LIVE}/{page}") as ws,
        ina.websocket_connect(
            f"{LIVE}/{page}", headers={"Cookie": f"{SESSION_COOKIE}={_cookie(other)}"}
        ) as stays,
    ):
        assert _joined(2)
        # Regelmäßige Prüfung (10 Sekunden) spielt hier keine Rolle: Das Ende wirkt sofort
        end(ina, other, db)
        room = next(iter(collab.ROOMS.rooms.values()))
        assert [peer.ended for peer in room.peers if not peer.ready] in ([], [True])
        # Auch wer die Verbindung nicht schließt, ändert nichts mehr
        ws.send_bytes(create_update_message(_nested(2)))
        assert _ends_with(ws) == 4401
        assert _ends_with(stays, 0.3) is None
        assert not room.dirty


def _set(db: Session, client: TestClient, **values: Any) -> None:
    db.execute(update(UserSession).where(UserSession.token_hash == _hash(client)).values(**values))
    db.commit()


def _removed(db: Session, client: TestClient) -> None:
    db.execute(delete(UserSession).where(UserSession.token_hash == _hash(client)))
    db.commit()


def _idle(db: Session, client: TestClient) -> None:
    _set(db, client, last_seen_at=now_utc() - timedelta(minutes=31))


def _expired(db: Session, client: TestClient) -> None:
    _set(db, client, expires_at=now_utc() - timedelta(seconds=1))


def _role_lost(db: Session, client: TestClient) -> None:
    db.execute(update(User).where(User.entra_oid == "test:ina-beispiel").values(permissions=[]))
    db.commit()


@pytest.mark.db
@pytest.mark.parametrize(
    ("change", "code"), [(_removed, 4401), (_idle, 4401), (_expired, 4401), (_role_lost, 4001)]
)
def test_regular_check_ends_open_pages(
    db: Session,
    space: int,
    monkeypatch: pytest.MonkeyPatch,
    change: Callable[[Session, TestClient], None],
    code: int,
) -> None:
    monkeypatch.setattr(collab, "SWEEP_SECONDS", 0.2)
    page = new_page(client_for("Ina Beispiel"), space, "Ablauf")["id"]
    with client_for("Ina Beispiel") as ina, ina.websocket_connect(f"{LIVE}/{page}") as ws:
        assert _joined()
        change(db, ina)
        assert _ends_with(ws) == code


@pytest.mark.db
def test_editing_counts_as_use_and_reading_does_not(
    db: Session, space: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(collab, "SWEEP_SECONDS", 0.2)
    page = new_page(client_for("Ina Beispiel"), space, "Ablauf")["id"]

    def last_seen(client: TestClient) -> datetime:
        db.rollback()
        seen = db.scalar(
            select(UserSession.last_seen_at).where(UserSession.token_hash == _hash(client))
        )
        assert seen is not None
        return seen

    with client_for("Ina Beispiel") as ina, ina.websocket_connect(f"{LIVE}/{page}") as ws:
        assert _joined()
        before = now_utc() - timedelta(minutes=20)
        _set(db, ina, last_seen_at=before)
        assert _ends_with(ws, 0.6) is None
        assert last_seen(ina) == before
        ws.send_bytes(create_update_message(_nested(2)))
        assert _wait_for(lambda: last_seen(ina) > before + timedelta(minutes=19))


@pytest.mark.db
def test_check_survives_a_database_failure(
    db: Session, space: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(collab, "SWEEP_SECONDS", 0.1)
    original, calls = collab._check_peers, []

    def fails_once(settings: Any) -> Any:
        calls.append(1)
        if len(calls) == 1:
            raise RuntimeError("Datenbank nicht erreichbar")
        return original(settings)

    page = new_page(client_for("Ina Beispiel"), space, "Ablauf")["id"]
    monkeypatch.setattr(collab, "_check_peers", fails_once)
    with client_for("Ina Beispiel") as ina, ina.websocket_connect(f"{LIVE}/{page}") as ws:
        assert _joined()
        assert _wait_for(lambda: len(calls) >= 2)
        _removed(db, ina)
        assert _ends_with(ws) == 4401


@pytest.mark.db
def test_logout_succeeds_when_disconnecting_fails(
    db: Session, space: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fails(_settings: Any) -> Any:
        raise RuntimeError("Datenbank nicht erreichbar")

    page = new_page(client_for("Ina Beispiel"), space, "Ablauf")["id"]
    with client_for("Ina Beispiel") as ina, ina.websocket_connect(f"{LIVE}/{page}"):
        assert _joined()
        monkeypatch.setattr(collab, "_check_peers", fails)
        assert ina.post("/auth/logout").status_code == 303
        assert ina.get(f"{BASE}/pages/{page}").status_code == 401


class Silent:
    """Ein Browser, der verbunden bleibt, aber nichts abnimmt."""

    def __init__(self) -> None:
        self.closed: list[int] = []

    async def send_bytes(self, data: bytes) -> None:
        await asyncio.Event().wait()

    async def close(self, code: int) -> None:
        self.closed.append(code)


class Reads(Silent):
    def __init__(self) -> None:
        super().__init__()
        self.got: list[bytes] = []

    async def send_bytes(self, data: bytes) -> None:
        self.got.append(data)


def _peer(ws: Any) -> collab.Peer:
    return collab.Peer(
        ws=ws,
        name="Ina",
        can_write=True,
        session_id=uuid.uuid4(),
        roles=frozenset(),
        ready=True,
    )


def test_a_silent_browser_does_not_stop_saving(monkeypatch: pytest.MonkeyPatch) -> None:
    async def run() -> None:
        silent, reads = Silent(), Reads()
        writer, stuck, other = _peer(Reads()), _peer(silent), _peer(reads)
        room = collab.Room(
            page_id=uuid.uuid4(), space_id=1, doc=Doc(), peers=[writer, stuck, other]
        )
        edit = asyncio.create_task(collab._handle(room, writer, create_update_message(_nested(2))))
        await asyncio.sleep(0.05)
        # Schon während des Verteilens: Speichern vorgemerkt, die anderen haben die Änderung
        assert not edit.done()
        assert room.dirty and room.save_task is not None
        assert len(reads.got) == 1
        await edit
        await asyncio.sleep(0)
        assert stuck.ended and silent.closed == [collab.CLOSE_TRY_LATER]
        assert not other.ended and not writer.ended
        room.save_task.cancel()

    monkeypatch.setattr(collab, "SEND_SECONDS", 0.2)
    asyncio.run(run())


@pytest.mark.db
def test_connections_per_person_are_limited(
    db: Session, space: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(collab, "PEERS_PER_PERSON", 1)
    page = new_page(client_for("Ina Beispiel"), space, "Ablauf")["id"]
    with client_for("Ina Beispiel") as ina, ina.websocket_connect(f"{LIVE}/{page}"):
        assert _joined()
        with ina.websocket_connect(f"{LIVE}/{page}") as second:
            assert _ends_with(second) == 1013
