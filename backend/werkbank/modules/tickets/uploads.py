"""Hochgeladene Anhänge zu Antworten und Notizen zuordnen, versenden und aufräumen."""

import uuid
from datetime import timedelta

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.sessions import now_utc
from werkbank.modules.tickets.files import file_path, remove_file
from werkbank.modules.tickets.models import Ticket, TicketAttachment, TicketEntry

# Höchstens so viele Dateien je Antwort oder Notiz (und je Person und Ticket vor dem Senden)
UPLOADS_MAX = 10
PENDING_KEEP = timedelta(days=1)


def _problem(code: int, detail: str) -> HTTPException:
    return HTTPException(status_code=code, detail=detail)


def pending_uploads(
    db: Session, ticket: Ticket, oid: str, ids: list[uuid.UUID]
) -> list[TicketAttachment]:
    """Die gewählten, noch nicht gesendeten eigenen Dateien dieses Tickets; sonst 422."""
    if not ids:
        return []
    wanted = list(dict.fromkeys(ids))
    rows = list(
        db.scalars(
            select(TicketAttachment).where(
                TicketAttachment.id.in_(wanted),
                TicketAttachment.ticket_id == ticket.id,
                TicketAttachment.entry_id.is_(None),
                TicketAttachment.uploaded_by_oid == oid,
            )
        )
    )
    if len(rows) != len(wanted):
        raise _problem(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Ein Anhang ist nicht mehr da. Lade ihn bitte neu hoch.",
        )
    order = {item: index for index, item in enumerate(wanted)}
    return sorted(rows, key=lambda row: order[row.id])


def attach(rows: list[TicketAttachment], entry: TicketEntry) -> None:
    for row in rows:
        row.entry_id = entry.id


def read_files(settings: Settings, rows: list[TicketAttachment]) -> list[tuple[str, str, bytes]]:
    """Inhalte für den Versand als Mail-Anhang."""
    files: list[tuple[str, str, bytes]] = []
    for row in rows:
        path = file_path(settings.tickets_files_dir, row.key or "")
        if path is None or not path.exists():
            raise _problem(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                f"{row.filename} ist nicht mehr da. Lade die Datei bitte neu hoch.",
            )
        files.append((row.filename, row.content_type, path.read_bytes()))
    return files


def prune_pending(db: Session, settings: Settings) -> int:
    """Hochgeladene, aber nie gesendete Dateien nach einem Tag löschen (Wartung)."""
    old = list(
        db.scalars(
            select(TicketAttachment).where(
                TicketAttachment.entry_id.is_(None),
                TicketAttachment.uploaded_by_oid.is_not(None),
                TicketAttachment.created_at < now_utc() - PENDING_KEEP,
            )
        )
    )
    for row in old:
        remove_file(settings.tickets_files_dir, row.key)
        db.delete(row)
    return len(old)
