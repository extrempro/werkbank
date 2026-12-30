"""Freiwillige Fotos je Modell: ansehen, hochladen, entfernen.

Ansehen darf, wer „Racks & Kabel“ liest; ändern nur, wer verwaltet, weil alle Bereiche dieselben
Modelle nutzen. Welches Gerät welche Fotos zeigt, steht in photo_view.py.
"""

import hashlib
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.blobs import blob_response
from werkbank.core.branding import ImageError, _png_size, _webp_size
from werkbank.core.deps import DbDep
from werkbank.core.locks import named_lock
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.uploads import receive_file
from werkbank.modules.inventory.plans import jpeg_size
from werkbank.modules.racks.catalog import Admin, _model
from werkbank.modules.racks.common import DbId, Reader, audit, conflict, request_ip
from werkbank.modules.racks.models import SIDES, RackModelPhoto
from werkbank.modules.racks.photo_layout import LayoutIn, stored_layout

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


@router.get("/modelle/{model_id}/foto/{side}")
def read_photo(model_id: DbId, side: Side, user: Reader, db: DbDep) -> Response:
    here = (RackModelPhoto.model_id == model_id, RackModelPhoto.side == side)
    row = db.execute(
        select(RackModelPhoto.content_type, RackModelPhoto.etag).where(*here)
    ).one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Dieses Foto gibt es nicht.")
    return blob_response(
        db,
        RackModelPhoto.data,
        *here,
        RackModelPhoto.etag == row.etag,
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
) -> dict[str, int | str]:
    """Der Inhalt der Anfrage ist das Bild selbst. Ein vorhandenes wird ersetzt."""
    ip = request_ip(request)

    def load() -> None:
        named_lock(db, f"rack-foto-{model_id}-{side}")
        _model(db, model_id)

    return await receive_file(
        request,
        db,
        user,
        load=load,
        save=lambda _, data: _store(db, user, ip, model_id, side, data),
        max_bytes=MAX_BYTES,
        too_large="Das Foto ist größer als 1 MB.",
    )


def _store(
    db: Session, user: CurrentUser, ip: str | None, model_id: int, side: Side, data: bytes
) -> dict[str, int | str]:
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
    # Auf dem neuen Bild sitzen die Anschlüsse woanders
    row.layout = []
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
    return {"id": model.id, "photo": row.etag}


@router.put("/modelle/{model_id}/foto/{side}/anschluesse")
def save_layout(
    request: Request, model_id: DbId, side: Side, body: LayoutIn, user: Admin, db: DbDep
) -> dict[str, int]:
    """Wo auf dem Foto welcher Anschluss sitzt. Eine leere Liste nimmt die Angaben weg."""
    model = _model(db, model_id)
    row = db.get(RackModelPhoto, (model.id, side))
    if row is None:
        raise HTTPException(status_code=404, detail="Dieses Foto gibt es nicht mehr.")
    if body.photo != row.etag:
        raise conflict("Das Foto wurde inzwischen ersetzt. Lade die Seite neu.")
    layout = stored_layout(body.groups, model.ports, side)
    if layout != row.layout:
        row.layout = layout
        details: dict[str, object] = {
            "modell": model.name,
            "seite": SIDES[side],
            "anschluesse": sum(len(group.holes) for group in body.groups),
        }
        ip = request_ip(request)
        audit(db, user, ip, "rack_modell.foto_anschluesse", "rack_modell", model.id, details)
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
