"""Dateien annehmen, ohne währenddessen eine Datenbankverbindung zu halten.

Wie lange das Hochladen dauert, bestimmt der Browser. Hielte die Anfrage dabei ihre Verbindung,
reichten wenige langsame Uploads, um alle anderen aufzuhalten. Deshalb: Rechte prüfen, Verbindung
zurückgeben, lesen, Sitzung und Rechte noch einmal prüfen, speichern.
"""

import asyncio
from collections.abc import Callable

from fastapi import HTTPException, Request, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from werkbank.core.bodylimit import allow_body
from werkbank.core.deps import get_app_settings, get_current_user
from werkbank.core.sessions import CurrentUser

MB = 1024 * 1024
# So lange darf das Hochladen dauern: Grundzeit und Zugabe je erlaubtem Megabyte
BASE_SECONDS = 60
SECONDS_PER_MB = 10


def _still_allowed(request: Request, db: Session, user: CurrentUser) -> None:
    """Abgemeldet oder eine Rolle verloren, während die Datei unterwegs war?"""
    fresh = get_current_user(request, get_app_settings(request), db)
    if fresh.user_id != user.user_id or not set(user.roles) <= set(fresh.roles):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Keine Berechtigung")


async def _read(request: Request, max_bytes: int, message: str) -> bytes:
    """Liest nie mehr als die Höchstgröße in den Speicher, auch ohne ehrliche Längenangabe."""
    too_large = HTTPException(
        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
        detail=message or f"Die Datei ist größer als {max_bytes // MB} MB.",
    )
    allow_body(request, max_bytes)
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > max_bytes:
        raise too_large
    data = bytearray()
    try:
        async with asyncio.timeout(BASE_SECONDS + SECONDS_PER_MB * max_bytes / MB):
            async for chunk in request.stream():
                data += chunk
                if len(data) > max_bytes:
                    raise too_large
    except TimeoutError as error:
        raise HTTPException(
            status_code=status.HTTP_408_REQUEST_TIMEOUT, detail="Das Hochladen dauert zu lange."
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
    data = await _read(request, limit, too_large)
    return await run_in_threadpool(after, data)
