"""Bilder aus der Datenbank stückweise senden.

Wie schnell ein Bild gelesen wird, bestimmt der Browser. Im Speicher liegt deshalb nur das
nächste Stück, geholt mit einer eigenen kurzen Datenbanksitzung.
"""

from collections.abc import Iterator
from typing import Any

from fastapi.responses import StreamingResponse
from sqlalchemy import ColumnElement, func, select
from sqlalchemy.orm import InstrumentedAttribute, Session

from werkbank.db import get_sessionmaker

CHUNK_BYTES = 256 * 1024


def _chunks(
    column: InstrumentedAttribute[bytes], where: tuple[ColumnElement[bool], ...], size: int
) -> Iterator[bytes]:
    for start in range(0, size, CHUNK_BYTES):
        with get_sessionmaker()() as db:
            piece = db.scalar(select(func.substring(column, start + 1, CHUNK_BYTES)).where(*where))
        if not piece:
            # Inzwischen gelöscht oder ersetzt: Die Antwort bleibt zu kurz, der Browser merkt es
            return
        yield bytes(piece)


def blob_response(
    db: Session,
    column: InstrumentedAttribute[bytes],
    *where: ColumnElement[bool],
    media_type: str,
    headers: dict[str, str],
) -> StreamingResponse:
    """`where` muss auch den Stand festlegen (z. B. den ETag), sonst mischen sich beim Ersetzen
    Stücke zweier Bilder. Rechte prüft der Aufrufer vorher."""
    size: Any = db.scalar(select(func.octet_length(column)).where(*where)) or 0
    return StreamingResponse(
        _chunks(column, where, size),
        media_type=media_type,
        headers={**headers, "Content-Length": str(size)},
    )
