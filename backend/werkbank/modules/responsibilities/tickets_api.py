"""Zuständigkeiten an Tickets: Laufwerke und Teams verknüpfen, Vorschlag aus dem Ticket.

Nur für die IT (wer IT-Bestand oder Software lesen darf) und nur, wer das Ticket sieht. Verknüpfen
darf, wer das Ticket bearbeiten darf. Software verknüpft weiter der Bereich Software (Abschnitt
„Software“ im Ticket, dort mit ihren Zuständigen). Vorschläge kommen nur aus Namen und Pfaden der
eingetragenen Laufwerke und Teams in Betreff und erster Nachricht; verknüpft wird nie von selbst.
Benachrichtigt wird niemand.
"""

import re
from datetime import datetime

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep
from werkbank.modules.responsibilities.api import (
    ItemId,
    OwnerOut,
    PersonOut,
    _no_race,
    _subjects,
)
from werkbank.modules.responsibilities.models import (
    Drive,
    Subject,
    Team,
    TicketDismissal,
    TicketLink,
)
from werkbank.modules.responsibilities.service import KIND_LABELS, MODULE, can_read
from werkbank.modules.software.tickets_api import ticket_text
from werkbank.modules.tickets.access import AccessDep, TicketAccess, forbidden
from werkbank.modules.tickets.api import TicketNumber, _visible_ticket
from werkbank.modules.tickets.models import OPEN_STATUSES, Ticket

router = APIRouter(prefix="/api/responsibilities")

SUGGESTIONS_MAX = 5
# Kürzere Namen ergeben zu viele falsche Treffer (z. B. „IT“, „Bau“)
NAME_MIN = 4
LINKABLE = ("laufwerk", "team")


def _words(word: str) -> re.Pattern[str]:
    """Ganzes Wort bzw. ganze Wortfolge, Groß/Klein egal."""
    return re.compile(rf"(?<!\w){re.escape(word.casefold())}(?!\w)")


def _path_forms(path: str) -> list[str]:
    """Pfad als Vergleichsformen: vollständig und ohne führende Schrägstriche (nas-a\\planung)."""
    clean = path.strip().casefold().replace("/", "\\")
    if len(clean) < NAME_MIN:
        return []
    bare = clean.lstrip("\\")
    return [form for form in {clean, bare} if len(form) >= NAME_MIN]


class ReasonOut(BaseModel):
    word: str
    # „name“ oder „pfad“
    kind: str


class SuggestionOut(BaseModel):
    subject_id: int
    kind: str
    title: str
    reasons: list[ReasonOut]


class LinkedOut(BaseModel):
    subject_id: int
    kind: str
    title: str
    detail: str
    people: list[PersonOut]
    owners: list[OwnerOut]
    hints: list[str]
    created_by_name: str
    created_at: datetime


class ChoiceOut(BaseModel):
    subject_id: int
    kind: str
    title: str


class TicketResponsibilitiesOut(BaseModel):
    can_edit: bool
    linked: list[LinkedOut]
    suggestions: list[SuggestionOut]
    choices: list[ChoiceOut]


def _require_it(access: TicketAccess) -> None:
    """Nur für die IT: wer IT-Bestand oder Software lesen darf."""
    if not can_read(access.user):
        raise forbidden("Zuständigkeiten sieht nur, wer IT-Bestand oder Software lesen darf.")


def _candidates(db: Session) -> list[tuple[int, str, str, str]]:
    """Laufwerke und Teams: Gegenstand, Art, Name, Pfad (Teams ohne Pfad)."""
    rows: list[tuple[int, str, str, str]] = []
    for subject_id, name, path in db.execute(
        select(Subject.id, Drive.name, Drive.path).join(Drive, Drive.id == Subject.drive_id)
    ).all():
        rows.append((subject_id, "laufwerk", name, path))
    for subject_id, name, gone in db.execute(
        select(Subject.id, Team.name, Team.gone).join(Team, Team.id == Subject.team_id)
    ).all():
        if not gone:
            rows.append((subject_id, "team", name, ""))
    return rows


def suggestions(db: Session, ticket: Ticket, skip: set[int]) -> list[SuggestionOut]:
    """Laufwerke und Teams, deren Name oder Pfad im Ticket steht (Betreff, erste Nachricht)."""
    text = ticket_text(db, ticket)
    found: list[SuggestionOut] = []
    for subject_id, kind, name, path in _candidates(db):
        if subject_id in skip:
            continue
        reasons: list[ReasonOut] = []
        if len(name.strip()) >= NAME_MIN and _words(name.strip()).search(text):
            reasons.append(ReasonOut(word=name, kind="name"))
        if any(form in text for form in _path_forms(path)):
            reasons.append(ReasonOut(word=path, kind="pfad"))
        if reasons:
            found.append(
                SuggestionOut(subject_id=subject_id, kind=kind, title=name, reasons=reasons)
            )
    # Pfad zuerst (sehr sicher), dann mehr Gründe, dann Name
    found.sort(
        key=lambda s: (
            not any(r.kind == "pfad" for r in s.reasons),
            -len(s.reasons),
            s.title.casefold(),
        )
    )
    return found[:SUGGESTIONS_MAX]


def _out(db: Session, access: TicketAccess, ticket: Ticket) -> TicketResponsibilitiesOut:
    links = list(db.scalars(select(TicketLink).where(TicketLink.ticket_id == ticket.id)))
    linked_ids = {link.subject_id for link in links}
    dismissed = set(
        db.scalars(select(TicketDismissal.subject_id).where(TicketDismissal.ticket_id == ticket.id))
    )
    subjects = {out.id: out for _, out in _subjects(db, access.user, linked_ids)} if links else {}
    linked: list[LinkedOut] = []
    for link in sorted(links, key=lambda row: row.created_at):
        out = subjects.get(link.subject_id)
        if out is None:
            continue
        linked.append(
            LinkedOut(
                subject_id=out.id,
                kind=out.kind,
                title=out.title,
                detail=out.detail,
                people=out.people,
                owners=out.owners,
                hints=out.hints,
                created_by_name=link.created_by_name,
                created_at=link.created_at,
            )
        )
    editable = access.can_edit(ticket.area_id) and ticket.anonymized_at is None
    choices = (
        sorted(
            (
                ChoiceOut(subject_id=subject_id, kind=kind, title=name)
                for subject_id, kind, name, _ in _candidates(db)
                if subject_id not in linked_ids
            ),
            key=lambda c: (c.kind, c.title.casefold()),
        )
        if editable
        else []
    )
    return TicketResponsibilitiesOut(
        can_edit=editable,
        linked=linked,
        suggestions=suggestions(db, ticket, linked_ids | dismissed) if editable else [],
        choices=choices,
    )


@router.get("/tickets/{number}")
def ticket_responsibilities(
    number: TicketNumber, access: AccessDep, db: DbDep
) -> TicketResponsibilitiesOut:
    _require_it(access)
    ticket = _visible_ticket(db, access, number)
    return _out(db, access, ticket)


class LinkIn(BaseModel):
    subject_id: int = Field(ge=1, le=2_000_000_000)


def _editable(db: Session, access: TicketAccess, number: int) -> Ticket:
    _require_it(access)
    ticket = _visible_ticket(db, access, number, write=True)
    if not access.can_edit(ticket.area_id):
        raise forbidden("Verknüpfen darf, wer das Ticket bearbeiten darf.")
    return ticket


def _linkable(db: Session, subject_id: int) -> Subject:
    subject = db.get(Subject, subject_id)
    if subject is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    if subject.kind not in LINKABLE:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Software verknüpfst du im Abschnitt „Software“ des Tickets.",
        )
    return subject


def _audit(
    db: Session,
    request: Request,
    access: TicketAccess,
    action: str,
    subject: Subject,
    ticket: Ticket,
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"zustaendigkeiten.{action}",
        user_id=access.user.user_id,
        object_type=subject.kind,
        object_id=str(subject.id),
        ip=request.client.host if request.client else None,
        details={"ticket": ticket.number},
    )


@router.post("/tickets/{number}/links", status_code=status.HTTP_201_CREATED)
def link(
    request: Request, number: TicketNumber, body: LinkIn, access: AccessDep, db: DbDep
) -> TicketResponsibilitiesOut:
    ticket = _editable(db, access, number)
    subject = _linkable(db, body.subject_id)
    exists = db.scalar(
        select(TicketLink.id).where(
            TicketLink.ticket_id == ticket.id, TicketLink.subject_id == subject.id
        )
    )
    if exists is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"{KIND_LABELS[subject.kind]} ist schon verknüpft.",
        )
    with _no_race(db):
        db.add(
            TicketLink(
                subject_id=subject.id,
                ticket_id=ticket.id,
                created_by_name=access.user.display_name[:256],
            )
        )
        db.flush()
        _audit(db, request, access, "ticket_verknuepft", subject, ticket)
        db.commit()
    return _out(db, access, ticket)


@router.delete("/tickets/{number}/links/{subject_id}")
def unlink(
    request: Request, number: TicketNumber, subject_id: ItemId, access: AccessDep, db: DbDep
) -> TicketResponsibilitiesOut:
    ticket = _editable(db, access, number)
    subject = _linkable(db, subject_id)
    result = db.execute(
        delete(TicketLink).where(
            TicketLink.ticket_id == ticket.id, TicketLink.subject_id == subject.id
        )
    )
    if not result.rowcount:  # type: ignore[attr-defined]
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    _audit(db, request, access, "ticket_geloest", subject, ticket)
    db.commit()
    return _out(db, access, ticket)


@router.post("/tickets/{number}/dismiss/{subject_id}")
def dismiss(
    request: Request, number: TicketNumber, subject_id: ItemId, access: AccessDep, db: DbDep
) -> TicketResponsibilitiesOut:
    """„Passt nicht“: Der Vorschlag kommt für dieses Ticket nicht wieder."""
    ticket = _editable(db, access, number)
    subject = _linkable(db, subject_id)
    with _no_race(db):
        if db.get(TicketDismissal, (ticket.id, subject.id)) is None:
            db.add(TicketDismissal(ticket_id=ticket.id, subject_id=subject.id))
        db.commit()
    return _out(db, access, ticket)


# --- Beim Gegenstand ------------------------------------------------------------------------


class SubjectTicketOut(BaseModel):
    number: int
    subject: str
    status: str
    open: bool
    updated_at: datetime


class SubjectTicketsOut(BaseModel):
    items: list[SubjectTicketOut]
    # Tickets in Bereichen, die die Person nicht sieht (nur die Anzahl)
    hidden: int


@router.get("/subjects/{subject_id}/tickets")
def subject_tickets(subject_id: ItemId, access: AccessDep, db: DbDep) -> SubjectTicketsOut:
    """Verknüpfte Tickets eines Laufwerks oder Teams: eigene Bereiche einzeln, sonst die Zahl."""
    _require_it(access)
    if db.get(Subject, subject_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    tickets = db.scalars(
        select(Ticket)
        .join(TicketLink, TicketLink.ticket_id == Ticket.id)
        .where(TicketLink.subject_id == subject_id)
        .order_by(Ticket.updated_at.desc())
        .limit(500)
    ).all()
    items: list[SubjectTicketOut] = []
    hidden = 0
    for ticket in tickets:
        if not access.can_read(ticket.area_id):
            hidden += 1
            continue
        items.append(
            SubjectTicketOut(
                number=ticket.number,
                subject=ticket.subject,
                status=ticket.status,
                open=ticket.status in OPEN_STATUSES,
                updated_at=ticket.updated_at,
            )
        )
    return SubjectTicketsOut(items=items, hidden=hidden)
