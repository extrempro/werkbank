"""Bilder einer Doku-Seite hochladen, ansehen und auf eine andere Seite übernehmen (spec.md 8f).

Ein Bild hat keine eigenen Rechte: Ansehen darf es, wer die Seite lesen darf, zu der es gehört.
Die Seite steht deshalb in jeder Adresse; passt sie nicht zum Bild, gibt es 404.
"""

import uuid

from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.blobs import blob_response
from werkbank.core.branding import ImageError
from werkbank.core.deps import DbDep
from werkbank.core.uploads import receive_file
from werkbank.modules.doku.access import (
    AccessDep,
    DokuAccess,
    get_access,
    not_found,
    visible_page,
)
from werkbank.modules.doku.api import PageId, _writable
from werkbank.modules.doku.image_store import MAX_BYTES, PageFullError, store
from werkbank.modules.doku.models import DokuImage, DokuPage

router = APIRouter(prefix="/api/doku")


class ImageOut(BaseModel):
    id: uuid.UUID
    width: int
    height: int


class CopyIn(BaseModel):
    # Seite, auf der das Bild kopiert wurde (steht in der Zwischenablage)
    page_id: uuid.UUID
    image_id: uuid.UUID


def _editable(db: Session, access: DokuAccess, page_id: uuid.UUID) -> DokuPage:
    page, _ = visible_page(db, access, page_id, write=True)
    _writable(page)
    return page


def _add(db: Session, access: DokuAccess, page: DokuPage, data: bytes, action: str) -> ImageOut:
    try:
        image = store(db, page, data, name=access.name, oid=access.oid)
    except ImageError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(error)
        ) from error
    except PageFullError as error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
    write_audit(
        db,
        module="doku",
        action=action,
        object_type="seite",
        object_id=str(page.id),
        user_id=access.user.user_id,
        details={"bild": str(image.id), "format": image.content_type, "bytes": image.size},
    )
    result = ImageOut(id=image.id, width=image.width, height=image.height)
    db.commit()
    return result


@router.post("/pages/{page_id}/images", status_code=status.HTTP_201_CREATED)
async def upload_image(request: Request, page_id: PageId, access: AccessDep, db: DbDep) -> ImageOut:
    """Der Inhalt der Anfrage ist das Bild selbst. Rechte vor und nach dem Lesen geprüft."""

    def load() -> tuple[DokuAccess, DokuPage]:
        fresh = get_access(access.user, db)
        return fresh, _editable(db, fresh, page_id)

    def save(found: tuple[DokuAccess, DokuPage], data: bytes) -> ImageOut:
        return _add(db, *found, data, "bild_hochgeladen")

    return await receive_file(
        request,
        db,
        access.user,
        load=load,
        save=save,
        max_bytes=MAX_BYTES,
        too_large="Das Bild ist zu groß.",
    )


@router.post("/pages/{page_id}/images/copy")
def copy_image(page_id: PageId, body: CopyIn, access: AccessDep, db: DbDep) -> ImageOut:
    """Beim Einfügen von einer anderen Seite: eigene Kopie, damit das Bild hier die Rechte dieser
    Seite hat. Nur wer die Ursprungsseite lesen darf; gehört das Bild schon hierher, bleibt es.

    Das Bild muss zu der Seite gehören, auf der es kopiert wurde: Sonst könnte jemand die Kennung
    eines fremden Bilds in eine gemeinsame Seite schreiben und warten, bis eine Person mit mehr
    Rechten sie ausschneidet und wieder einfügt."""
    page = _editable(db, access, page_id)
    image = db.get(DokuImage, body.image_id)
    if image is None or image.page_id not in (page.id, body.page_id):
        raise not_found("Bild")
    if image.page_id == page.id:
        return ImageOut(id=image.id, width=image.width, height=image.height)
    try:
        visible_page(db, access, image.page_id)
    except HTTPException as error:
        # Gleiche Antwort wie bei einem Bild, das es nicht gibt
        raise not_found("Bild") from error
    return _add(db, access, page, image.data, "bild_uebernommen")


@router.get("/pages/{page_id}/images/{image_id}")
def read_image(page_id: PageId, image_id: uuid.UUID, access: AccessDep, db: DbDep) -> Response:
    page, _ = visible_page(db, access, page_id)
    here = (DokuImage.id == image_id, DokuImage.page_id == page.id)
    content_type = db.scalar(select(DokuImage.content_type).where(*here))
    if content_type is None:
        raise not_found("Bild")
    return blob_response(
        db,
        DokuImage.data,
        *here,
        media_type=content_type,
        headers={
            # Nicht im Browser ablegen: Rechte können sich ändern
            "Cache-Control": "no-store",
            "Content-Disposition": "inline",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )
