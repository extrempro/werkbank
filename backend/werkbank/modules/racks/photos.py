"""Freiwillige Fotos je Modell: ansehen, hochladen, entfernen.

Ansehen darf, wer „Racks & Kabel“ liest; ändern nur, wer verwaltet, weil alle Bereiche dieselben
Modelle nutzen. Welches Gerät welche Fotos zeigt, steht in photo_view.py.
"""

import hashlib
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from werkbank.core.bodylimit import allow_body
from werkbank.core.branding import ImageError, _png_size, _webp_size
from werkbank.core.deps import DbDep
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.inventory.plans import jpeg_size
from werkbank.modules.racks.catalog import Admin, _model
from werkbank.modules.racks.common import DbId, Reader, audit, request_ip
from werkbank.modules.racks.models import SIDES, RackModelPhoto

router = APIRouter(prefix="/api/racks")
Side = Literal["vorn", "hinten"]
# Die Oberfläche verkleinert vorher auf 1600 Pixel; das reicht für jede Ansicht
MAX_BYTES = 1024 * 1024
MIN_SIDE = 20
MAX_SIDE = 4000
READERS = (("image/png", _png_size), ("image/jpeg", jpeg_size), ("image/webp", _webp_size))


def inspect_photo(data: bytes) -> tuple[str, int, int]:
    """Format am Inhalt erkannt (nie SVG) und Abmessungen geprüft"""
    for content_type, reader in READERS:
        size = reader(data)
        if size is None:
            continue
        if not all(MIN_SIDE <= value <= MAX_SIDE for value in size):
            raise ImageError(
                f"Das Foto muss in Breite und Höhe zwischen {MIN_SIDE} und {MAX_SIDE} Pixel haben."
            )
        return content_type, *size
    raise ImageError("Erlaubt sind nur PNG-, JPEG- und WebP-Dateien.")


async def _body(request: Request) -> bytes:
    """Liest nie mehr als die Höchstgröße in den Speicher, auch ohne ehrliche Längenangabe"""
    allow_body(request, MAX_BYTES)
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_BYTES:
            raise HTTPException(status_code=413, detail="Das Foto ist größer als 1 MB.")
    return bytes(data)


@router.get("/modelle/{model_id}/foto/{side}")
def read_photo(model_id: DbId, side: Side, user: Reader, db: DbDep) -> Response:
    row = db.get(RackModelPhoto, (model_id, side))
    if row is None:
        raise HTTPException(status_code=404, detail="Dieses Foto gibt es nicht.")
    return Response(
        content=row.data,
        media_type=row.content_type,
        headers={
            # Wie Grundrisse: nicht im Browser-Speicher ablegen
            "Cache-Control": "no-store",
            "ETag": f'"{row.etag}"',
            "Content-Disposition": "inline",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )


@router.put("/modelle/{model_id}/foto/{side}")
async def save_photo(
    request: Request, model_id: DbId, side: Side, user: Admin, db: DbDep
) -> dict[str, int]:
    """Der Inhalt der Anfrage ist das Bild selbst. Ein vorhandenes wird ersetzt."""
    data = await _body(request)
    # Das Warten auf die Sperre darf den Server nicht für alle anderen anhalten
    return await run_in_threadpool(_store, db, user, request_ip(request), model_id, side, data)


def _store(
    db: Session, user: CurrentUser, ip: str | None, model_id: int, side: Side, data: bytes
) -> dict[str, int]:
    try:
        content_type, width, height = inspect_photo(data)
    except ImageError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    model = _model(db, model_id)
    row = db.get(RackModelPhoto, (model.id, side))
    if row is None:
        row = RackModelPhoto(model_id=model.id, side=side)
        db.add(row)
    row.content_type, row.data = content_type, data
    row.etag = hashlib.sha256(data).hexdigest()[:32]
    row.width, row.height = width, height
    row.updated_at = now_utc()
    details: dict[str, object] = {
        "modell": model.name,
        "seite": SIDES[side],
        "format": content_type,
        "breite": width,
        "hoehe": height,
        "bytes": len(data),
    }
    audit(db, user, ip, "rack_modell.foto_gesetzt", "rack_modell", model.id, details)
    db.commit()
    return {"id": model.id}


@router.delete("/modelle/{model_id}/foto/{side}")
def delete_photo(
    request: Request, model_id: DbId, side: Side, user: Admin, db: DbDep
) -> dict[str, bool]:
    model = _model(db, model_id)
    row = db.get(RackModelPhoto, (model.id, side))
    if row is None:
        raise HTTPException(status_code=404, detail="Dieses Foto gibt es nicht mehr.")
    db.delete(row)
    details: dict[str, object] = {"modell": model.name, "seite": SIDES[side]}
    ip = request_ip(request)
    audit(db, user, ip, "rack_modell.foto_entfernt", "rack_modell", model.id, details)
    db.commit()
    return {"deleted": True}
