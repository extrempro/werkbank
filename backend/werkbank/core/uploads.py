"""Dateien annehmen, ohne währenddessen eine Datenbankverbindung zu halten.

Wie lange das Hochladen dauert, bestimmt der Browser. Deshalb: Rechte prüfen, Verbindung
zurückgeben, lesen, Sitzung und Rechte noch einmal prüfen, speichern.

Dateien liegen beim Annehmen im Speicher. Deshalb ist begrenzt, wie viele Uploads eine Person
zugleich hat und wie viel alle zusammen belegen; weitere warten, ohne etwas zu halten.
"""

import asyncio
import uuid
from collections import Counter
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from time import monotonic

from fastapi import HTTPException, Request, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session
from starlette.requests import ClientDisconnect

from werkbank.core.bodylimit import allow_body
from werkbank.core.deps import get_app_settings, get_current_user
from werkbank.core.sessions import CurrentUser

MB = 1024 * 1024
# So lange darf das Hochladen dauern: Grundzeit und Zugabe je erlaubtem Megabyte
BASE_SECONDS = 60
SECONDS_PER_MB = 10
# Gleichzeitige Uploads je Person und Speicher aller Uploads zusammen (der Web-Dienst hat 1 GB)
PER_PERSON = 3
MEMORY_BYTES = 200 * MB
# So lange wartet ein weiterer Upload auf einen freien Platz
WAIT_SECONDS = 60

_running: Counter[uuid.UUID] = Counter()
_reserved: Counter[uuid.UUID] = Counter()


@asynccontextmanager
async def _slot(user_id: uuid.UUID, size: int) -> AsyncIterator[None]:
    """Platz für einen Upload. Läuft nur in der Schleife des Servers, braucht also keine Sperre."""
    size = min(size, MEMORY_BYTES)
    deadline = monotonic() + WAIT_SECONDS
    while _running[user_id] >= PER_PERSON or _reserved.total() + size > MEMORY_BYTES:
        if monotonic() >= deadline:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Gerade werden viele Dateien hochgeladen. Bitte gleich noch einmal.",
                headers={"Retry-After": "30"},
            )
        await asyncio.sleep(0.1)
    _running[user_id] += 1
    _reserved[user_id] += size
    try:
        yield
    finally:
        _running[user_id] -= 1
        _reserved[user_id] -= size
        if not _running[user_id]:
            del _running[user_id], _reserved[user_id]


def _still_allowed(request: Request, db: Session, user: CurrentUser) -> None:
    """Abgemeldet oder eine Rolle verloren, während die Datei unterwegs war?"""
    fresh = get_current_user(request, get_app_settings(request), db)
    if fresh.user_id != user.user_id or not set(user.roles) <= set(fresh.roles):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Keine Berechtigung")


def _too_large(max_bytes: int, message: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
        detail=message or f"Die Datei ist größer als {max_bytes // MB} MB.",
    )


def _expected(request: Request, max_bytes: int, message: str) -> int:
    """Angekündigte Größe; ohne brauchbare Angabe die Höchstgröße."""
    declared = request.headers.get("content-length", "")
    if not declared.isdigit():
        return max_bytes
    if int(declared) > max_bytes:
        raise _too_large(max_bytes, message)
    return int(declared)


async def _read(request: Request, max_bytes: int, message: str) -> bytes:
    """Liest nie mehr als die Höchstgröße in den Speicher, auch ohne ehrliche Längenangabe."""
    allow_body(request, max_bytes)
    data = bytearray()
    try:
        async with asyncio.timeout(BASE_SECONDS + SECONDS_PER_MB * max_bytes / MB):
            async for chunk in request.stream():
                data += chunk
                if len(data) > max_bytes:
                    raise _too_large(max_bytes, message)
    except TimeoutError as error:
        raise HTTPException(
            status_code=status.HTTP_408_REQUEST_TIMEOUT, detail="Das Hochladen dauert zu lange."
        ) from error
    except ClientDisconnect as error:
        # Der Browser hat abgebrochen: kein Fehler des Servers, die Antwort liest niemand mehr
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Das Hochladen wurde abgebrochen."
        ) from error
    return bytes(data)


async def receive_file[R, T](
    request: Request,
    db: Session,
    user: CurrentUser,
    *,
    load: Callable[[], R],
    save: Callable[[R, bytes], T],
    max_bytes: int | Callable[[R], int],
    too_large: str = "",
) -> T:
    """`load` prüft Rechte und Objekt und läuft zweimal: vor dem Lesen und noch einmal vor `save`,
    weil sich beides währenddessen geändert haben kann. Was `load` liefert, gilt deshalb nur für
    den jeweiligen Durchlauf."""

    def before() -> int:
        found = load()
        limit = max_bytes if isinstance(max_bytes, int) else max_bytes(found)
        db.close()
        return limit

    def after(data: bytes) -> T:
        _still_allowed(request, db, user)
        return save(load(), data)

    limit = await run_in_threadpool(before)
    async with _slot(user.user_id, _expected(request, limit, too_large)):
        data = await _read(request, limit, too_large)
        return await run_in_threadpool(after, data)
