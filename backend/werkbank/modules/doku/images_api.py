"""Bilder einer Doku-Seite hochladen, ansehen und auf eine andere Seite übernehmen (spec.md 8f).

Ein Bild hat keine eigenen Rechte: Ansehen darf es, wer die Seite lesen darf, zu der es gehört.
Die Seite steht deshalb in jeder Adresse; passt sie nicht zum Bild, gibt es 404.
"""

import asyncio
import uuid

from fastapi import APIRouter, HTTPException, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.bodylimit import allow_body
from werkbank.core.branding import ImageError
from werkbank.core.deps import DbDep, SettingsDep, get_current_user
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

# So lange darf das Hochladen eines Bilds dauern
UPLOAD_SECONDS = 60


class ImageOut(BaseModel):
    id: uuid.UUID
    width: int
    height: int


class CopyIn(BaseModel):
    # Seite, auf der das Bild kopiert wurde (steht in der Zwischenablage)
    page_id: uuid.UUID
    image_id: uuid.UUID


async def _body(request: Request) -> bytes:
    """Liest nie mehr als die Höchstgröße in den Speicher, auch ohne ehrliche Längenangabe."""
    allow_body(request, MAX_BYTES)
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail="Das Bild ist zu groß."
            )
    return bytes(data)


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
async def upload_image(
    request: Request, page_id: PageId, access: AccessDep, db: DbDep, settings: SettingsDep
) -> ImageOut:
    """Der Inhalt der Anfrage ist das Bild selbst. Rechte vor und nach dem Lesen geprüft."""

    def check() -> None:
        _editable(db, access, page_id)
        # Datenbankverbindung zurückgeben: Wie lange das Hochladen dauert, bestimmt der Browser
        db.close()

    def save(data: bytes) -> ImageOut:
        # Sitzung, Rechte und Sperre können sich während des Hochladens geändert haben
        fresh = get_access(get_current_user(request, settings, db), db)
        return _add(db, fresh, _editable(db, fresh, page_id), data, "bild_hochgeladen")

    await run_in_threadpool(check)
    try:
        async with asyncio.timeout(UPLOAD_SECONDS):
            data = await _body(request)
    except TimeoutError as error:
        raise HTTPException(
            status_code=status.HTTP_408_REQUEST_TIMEOUT, detail="Das Hochladen dauert zu lange."
        ) from error
    return await run_in_threadpool(save, data)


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
    image = db.get(DokuImage, image_id)
    if image is None or image.page_id != page.id:
        raise not_found("Bild")
    data, content_type = image.data, image.content_type
    # Vor dem Senden: Bei langsamer Verbindung hielte die Antwort sonst die Datenbankverbindung
    db.close()
    return Response(
        content=data,
        media_type=content_type,
        headers={
            # Nicht im Browser ablegen: Rechte können sich ändern
            "Cache-Control": "no-store",
            "Content-Disposition": "inline",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )
