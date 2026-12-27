"""Anhänge an Antworten und Notizen (Ticketseite).

Dateien werden vor dem Senden einzeln hochgeladen (Inhalt der Anfrage, Dateiname im Kopf
`X-Dateiname`) und liegen dann ohne Eintrag beim Ticket. Beim Senden der Antwort oder Notiz
werden sie dem Eintrag zugeordnet; eine Antwort schickt sie als Anhang mit. Es gelten die
Regeln des Bereichs wie beim Eingang: Größengrenze und erlaubte Dateitypen, Typ am Inhalt
geprüft. Nicht gesendete Dateien löscht die Wartung nach einem Tag.
"""

import uuid
from urllib.parse import unquote

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.locks import named_lock
from werkbank.core.uploads import receive_file
from werkbank.modules.tickets.access import (
    AccessDep,
    GroupSourceDep,
    forbidden,
    get_access,
    not_found,
)
from werkbank.modules.tickets.api import TicketNumber, _visible_ticket
from werkbank.modules.tickets.files import remove_file, store_file
from werkbank.modules.tickets.mailparse import CONTENT_TYPES, detect_type, safe_filename
from werkbank.modules.tickets.models import Ticket, TicketArea, TicketAttachment, TicketEntry
from werkbank.modules.tickets.uploads import UPLOADS_MAX, attach, pending_uploads

router = APIRouter(prefix="/api/tickets")


class UploadOut(BaseModel):
    id: str
    filename: str
    size: int
    content_type: str


def _problem(code: int, detail: str) -> HTTPException:
    return HTTPException(status_code=code, detail=detail)


@router.post("/{number}/uploads", status_code=status.HTTP_201_CREATED)
async def upload(
    number: TicketNumber,
    request: Request,
    access: AccessDep,
    db: DbDep,
    settings: SettingsDep,
    source: GroupSourceDep,
) -> UploadOut:

    def load() -> tuple[Ticket, TicketArea]:
        # Zuordnung zum Bereich frisch lesen, sie kann sich während des Hochladens ändern
        current = get_access(access.user, db, settings, source)
        ticket = _visible_ticket(db, current, number, write=True)
        area = db.get(TicketArea, ticket.area_id)
        if area is None:
            raise not_found()
        named_lock(db, f"ticket-dateien-{ticket.id}-{current.oid}")
        pending = db.scalar(
            select(func.count()).where(
                TicketAttachment.ticket_id == ticket.id,
                TicketAttachment.entry_id.is_(None),
                TicketAttachment.uploaded_by_oid == current.oid,
            )
        )
        if (pending or 0) >= UPLOADS_MAX:
            raise _problem(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                f"Höchstens {UPLOADS_MAX} Dateien je Nachricht.",
            )
        return ticket, area

    def save(found: tuple[Ticket, TicketArea], data: bytes) -> UploadOut:
        ticket, area = found
        if not data:
            raise _problem(status.HTTP_422_UNPROCESSABLE_CONTENT, "Die Datei ist leer.")
        name = safe_filename(unquote(request.headers.get("x-dateiname", ""))) or "datei"
        kind = detect_type(name, data)
        if kind is None:
            raise _problem(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "Dateityp nicht erkannt oder passt nicht zur Endung.",
            )
        if kind not in set(area.allowed_types or []):
            raise _problem(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "Dieser Dateityp ist im Bereich nicht erlaubt.",
            )
        key = store_file(settings.tickets_files_dir, data)
        row = TicketAttachment(
            ticket_id=ticket.id,
            entry_id=None,
            filename=name[:255],
            content_type=CONTENT_TYPES.get(kind, "application/octet-stream"),
            size=len(data),
            key=key,
            uploaded_by_oid=access.oid,
        )
        try:
            db.add(row)
            db.commit()
        except Exception:
            remove_file(settings.tickets_files_dir, key)
            raise
        return UploadOut(
            id=str(row.id), filename=row.filename, size=row.size, content_type=row.content_type
        )

    return await receive_file(
        request,
        db,
        access.user,
        load=load,
        save=save,
        max_bytes=lambda found: max(found[1].max_attachment_mb, 1) * 1024 * 1024,
    )


@router.delete("/{number}/uploads/{upload_id}")
def discard(
    number: TicketNumber,
    access: AccessDep,
    db: DbDep,
    settings: SettingsDep,
    upload_id: uuid.UUID,
) -> dict[str, bool]:
    """Noch nicht gesendete eigene Datei wieder entfernen."""
    ticket = _visible_ticket(db, access, number, write=True)
    row = db.get(TicketAttachment, upload_id)
    if (
        row is None
        or row.ticket_id != ticket.id
        or row.entry_id is not None
        or row.uploaded_by_oid != access.oid
    ):
        raise not_found()
    key = row.key
    db.delete(row)
    db.commit()
    remove_file(settings.tickets_files_dir, key)
    return {"ok": True}


class OriginalIn(BaseModel):
    attachments: list[uuid.UUID] = Field(min_length=1, max_length=UPLOADS_MAX)


@router.post("/{number}/uploads/original")
def attach_to_original(
    number: TicketNumber, body: OriginalIn, access: AccessDep, db: DbDep
) -> dict[str, int]:
    """Hochgeladene Dateien an das Anliegen hängen, gleich nach dem Anlegen von Hand.

    Nur wer das Ticket angelegt hat (Verfasser des ersten Eintrags), und nur eigene,
    noch nicht gesendete Dateien. Es geht keine Mail hinaus.
    """
    ticket = _visible_ticket(db, access, number, write=True)
    entry = db.scalar(
        select(TicketEntry)
        .where(TicketEntry.ticket_id == ticket.id, TicketEntry.original.is_(True))
        .order_by(TicketEntry.id)
        .limit(1)
    )
    if entry is None or entry.author_oid != access.oid or ticket.channel == "mail":
        raise forbidden("Anhänge ans Anliegen hängt nur, wer das Ticket von Hand angelegt hat.")
    rows = pending_uploads(db, ticket, access.oid, body.attachments)
    attach(rows, entry)
    db.commit()
    return {"attached": len(rows)}
