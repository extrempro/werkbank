"""Tickets an Verleih, Ausgabe und Rückgabe (spec.md, IT-Bestand, „Tickets an Vorgängen“).

Verknüpfen und lösen darf, wer im IT-Bestand bearbeiten darf und das Ticket lesen kann. Am
Ticket sehen alle, die das Ticket sehen, Art, Nummer und Stand der Vorgänge (entschieden); den
Inhalt nur mit Rechten im IT-Bestand (die Seiten prüfen das). Ins Ticket schreibt die Werkbank
interne Notizen beim Verknüpfen, beim Lösen und wenn der Vorgang fertig ist; sie gehen nicht an
den Melder. Nachrichten an die Person nennen das Ticket nicht (entschieden).
"""

import re
from datetime import date, datetime
from typing import Annotated, Any, Literal, Protocol

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import ColumnElement, Select, delete, func, or_, select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.api import Editor, ObjectId, Reader, _audit
from werkbank.modules.inventory.models import (
    InventoryEntry,
    InventoryIssue,
    InventoryLoan,
    InventoryReturn,
    InventoryTicketLink,
)
from werkbank.modules.inventory.search import escape_like
from werkbank.modules.tickets.access import AccessDep, TicketAccess
from werkbank.modules.tickets.models import OPEN_STATUSES, Ticket
from werkbank.modules.tickets.service import (
    STATUS_LABELS,
    Actor,
    system_entry,
    ticket_label,
)

router = APIRouter(prefix="/api/inventory")

Kind = Literal["verleih", "ausgabe", "rueckgabe", "eintritt"]
KIND_LABELS: dict[str, str] = {
    "verleih": "Verleih",
    "ausgabe": "Ausgabe",
    "rueckgabe": "Rückgabe",
    "eintritt": "Eintritt",
}
LINKS_MAX = 20
SUGGESTIONS_MAX = 10
# Wer einen Vorgang mit Ticket anlegen darf; Eintritte auch aus der Lizenzverwaltung
Linker = Annotated[CurrentUser, Depends(require_roles(Role.INVENTORY_EDITOR, Role.LICENSE_MANAGER))]
TicketNumber = Annotated[int, Path(ge=1, le=1_000_000_000_000)]
_NUMBER = re.compile(r"^\s*(?:t-?)?(\d{1,12})\s*$", re.IGNORECASE)

Process = InventoryLoan | InventoryIssue | InventoryReturn | InventoryEntry


def _not_found(text: str) -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, text)


def process_state(kind: str, row: Process, today: date) -> tuple[str, bool]:
    """Stand eines Vorgangs als Text und ob er fertig ist."""
    if isinstance(row, InventoryLoan):
        if row.returned_on is not None:
            return "zurück", True
        if row.issued_on > today:
            return "geplant", False
        return ("überfällig" if row.due_on < today else "verliehen"), False
    if isinstance(row, InventoryIssue):
        labels = {
            "vorbereitung": ("in Vorbereitung", False),
            "bereit": ("bereit zur Übergabe", False),
            "uebergeben": ("übergeben", True),
            "abgebrochen": ("abgebrochen", True),
        }
        return labels.get(row.state, (row.state, False))
    if isinstance(row, InventoryEntry):
        return row.state, row.state != "offen"
    return ("abgeschlossen", True) if row.state == "abgeschlossen" else ("offen", False)


def get_process(db: Session, kind: str, object_id: int) -> Process | None:
    if kind == "verleih":
        return db.get(InventoryLoan, object_id)
    if kind == "ausgabe":
        return db.get(InventoryIssue, object_id)
    if kind == "rueckgabe":
        return db.get(InventoryReturn, object_id)
    if kind == "eintritt":
        return db.get(InventoryEntry, object_id)
    return None


def load_process(db: Session, kind: str, object_id: int) -> Process:
    row = get_process(db, kind, object_id)
    if row is None:
        raise _not_found(f"Diese(n) {KIND_LABELS.get(kind, 'Vorgang')} gibt es nicht.")
    return row


def _readable_ticket(db: Session, access: TicketAccess, number: int) -> Ticket:
    ticket = db.scalar(select(Ticket).where(Ticket.number == number))
    if ticket is None or not access.can_read(ticket.area_id):
        raise _not_found("Dieses Ticket gibt es nicht oder du darfst es nicht sehen.")
    return ticket


def _note(db: Session, ticket: Ticket, text: str, actor: Actor) -> None:
    system_entry(db, ticket, f"IT-Bestand: {text}", actor)


def link_ticket(
    db: Session,
    access: TicketAccess,
    kind: str,
    row: Process,
    number: int,
    user: CurrentUser,
    actor_name: str,
) -> Ticket:
    """Verknüpft (idempotent) und schreibt die interne Notiz ins Ticket."""
    ticket = _readable_ticket(db, access, number)
    existing = db.scalar(
        select(InventoryTicketLink).where(
            InventoryTicketLink.kind == kind,
            InventoryTicketLink.object_id == row.id,
            InventoryTicketLink.ticket_id == ticket.id,
        )
    )
    if existing is not None:
        return ticket
    count = db.scalar(
        select(func.count())
        .select_from(InventoryTicketLink)
        .where(InventoryTicketLink.kind == kind, InventoryTicketLink.object_id == row.id)
    )
    if (count or 0) >= LINKS_MAX:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Höchstens {LINKS_MAX} Tickets je Vorgang.")
    db.add(
        InventoryTicketLink(
            kind=kind,
            object_id=row.id,
            ticket_id=ticket.id,
            created_by_name=actor_name,
            created_by_oid=access.oid,
        )
    )
    _note(
        db,
        ticket,
        f"{KIND_LABELS[kind]} {row.number} verknüpft",
        Actor(oid=access.oid or None, name=actor_name),
    )
    return ticket


def notify_done(db: Session, kind: str, row: Process, text: str) -> None:
    """Interne Notiz in allen verknüpften Tickets, z. B. „ist vollständig zurück“."""
    tickets = db.scalars(
        select(Ticket)
        .join(InventoryTicketLink, InventoryTicketLink.ticket_id == Ticket.id)
        .where(InventoryTicketLink.kind == kind, InventoryTicketLink.object_id == row.id)
    ).all()
    for ticket in tickets:
        _note(db, ticket, f"{KIND_LABELS[kind]} {row.number} {text}", Actor(None, "Werkbank"))


def ticket_labels(db: Session, kind: str, ids: list[int]) -> dict[int, list[str]]:
    """Ticketnummern je Vorgang (für Listen und Export), aufsteigend."""
    result: dict[int, list[str]] = {}
    if not ids:
        return result
    for object_id, number in db.execute(
        select(InventoryTicketLink.object_id, Ticket.number)
        .join(Ticket, Ticket.id == InventoryTicketLink.ticket_id)
        .where(InventoryTicketLink.kind == kind, InventoryTicketLink.object_id.in_(ids))
        .order_by(Ticket.number)
    ):
        result.setdefault(object_id, []).append(ticket_label(number))
    return result


class HasTickets(Protocol):
    id: int
    tickets: list[str]


TicketFilter = Annotated[Literal["", "mit", "ohne"], Query()]


def ticket_search(kind: str, term: str) -> Select[Any] | None:
    """Suche nach einer Ticketnummer („T-123“ oder „123“): Vorgänge mit diesem Ticket."""
    number = _NUMBER.match(term)
    if number is None:
        return None
    return (
        select(InventoryTicketLink.object_id)
        .join(Ticket, Ticket.id == InventoryTicketLink.ticket_id)
        .where(InventoryTicketLink.kind == kind, Ticket.number == int(number.group(1)))
    )


def ticket_conditions(kind: str, term: str, column: Any) -> list[Any]:
    """Bedingung für die Suche in Listen: Vorgänge mit dieser Ticketnummer."""
    sub = ticket_search(kind, term)
    return [] if sub is None else [column.in_(sub)]


def apply_tickets[S: HasTickets](db: Session, kind: str, rows: list[S], wanted: str) -> list[S]:
    """Ticketnummern an die Zusammenfassungen hängen und nach „mit / ohne Ticket“ filtern."""
    labels = ticket_labels(db, kind, [row.id for row in rows])
    for row in rows:
        row.tickets = labels.get(row.id, [])
    if wanted == "mit":
        return [row for row in rows if row.tickets]
    if wanted == "ohne":
        return [row for row in rows if not row.tickets]
    return rows


# --- Vorgang: Tickets ----------------------------------------------------------------


class LinkedTicketOut(BaseModel):
    number: int
    label: str
    # leer, wenn du das Ticket nicht sehen darfst
    subject: str | None
    status: str | None
    status_label: str | None
    open: bool
    readable: bool
    # Status ändern („Als gelöst markieren“) möglich
    can_edit: bool
    expected_status: str | None
    expected_assignee_oid: str | None
    linked_by: str
    linked_by_oid: str | None
    linked_at: datetime


class ProcessTicketsOut(BaseModel):
    tickets: list[LinkedTicketOut]
    # Vorgang fertig (zurück, übergeben, abgeschlossen, abgebrochen)
    done: bool


def _process_tickets(
    db: Session, access: TicketAccess, kind: str, row: Process
) -> ProcessTicketsOut:
    from werkbank.modules.inventory.loans import local_today

    rows = db.execute(
        select(InventoryTicketLink, Ticket)
        .join(Ticket, Ticket.id == InventoryTicketLink.ticket_id)
        .where(InventoryTicketLink.kind == kind, InventoryTicketLink.object_id == row.id)
        .order_by(Ticket.number)
    ).all()
    tickets = []
    for link, ticket in rows:
        readable = access.can_read(ticket.area_id)
        tickets.append(
            LinkedTicketOut(
                number=ticket.number,
                label=ticket_label(ticket.number),
                subject=ticket.subject if readable else None,
                status=ticket.status if readable else None,
                status_label=STATUS_LABELS.get(ticket.status) if readable else None,
                open=ticket.status in OPEN_STATUSES,
                readable=readable,
                can_edit=readable
                and access.can_edit(ticket.area_id)
                and ticket.anonymized_at is None,
                expected_status=ticket.status if readable else None,
                expected_assignee_oid=ticket.assignee_oid if readable else None,
                linked_by=link.created_by_name,
                linked_by_oid=link.created_by_oid or None,
                linked_at=link.created_at,
            )
        )
    return ProcessTicketsOut(tickets=tickets, done=process_state(kind, row, local_today())[1])


@router.get("/{kind}/{object_id}/tickets")
def process_tickets(
    kind: Kind, object_id: ObjectId, user: Reader, access: AccessDep, db: DbDep
) -> ProcessTicketsOut:
    return _process_tickets(db, access, kind, load_process(db, kind, object_id))


class LinkIn(BaseModel):
    number: int = Field(ge=1, le=1_000_000_000_000)


def actor_name(db: Session, user: CurrentUser) -> str:
    from werkbank.core.models import User

    name = db.scalar(select(User.display_name).where(User.id == user.user_id))
    return name or ""


@router.post("/{kind}/{object_id}/tickets", status_code=status.HTTP_201_CREATED)
def add_ticket(
    request: Request,
    kind: Kind,
    object_id: ObjectId,
    body: LinkIn,
    user: Editor,
    access: AccessDep,
    db: DbDep,
) -> ProcessTicketsOut:
    """Verknüpft ein Ticket, das du sehen darfst."""
    row = load_process(db, kind, object_id)
    ticket = link_ticket(db, access, kind, row, body.number, user, actor_name(db, user))
    _audit(
        db,
        request,
        user,
        "ticket_verknuepft",
        kind,
        row.id,
        {"nummer": row.number, "ticket": ticket_label(ticket.number)},
    )
    db.commit()
    return _process_tickets(db, access, kind, row)


@router.delete("/{kind}/{object_id}/tickets/{number}")
def remove_ticket(
    request: Request,
    kind: Kind,
    object_id: ObjectId,
    number: TicketNumber,
    user: Editor,
    access: AccessDep,
    db: DbDep,
) -> ProcessTicketsOut:
    """Löst die Verknüpfung (auch zu einem Ticket, das du nicht sehen darfst)."""
    row = load_process(db, kind, object_id)
    ticket = db.scalar(select(Ticket).where(Ticket.number == number))
    if ticket is None:
        raise _not_found("Dieses Ticket gibt es nicht.")
    removed = db.execute(
        delete(InventoryTicketLink).where(
            InventoryTicketLink.kind == kind,
            InventoryTicketLink.object_id == row.id,
            InventoryTicketLink.ticket_id == ticket.id,
        )
    )
    if not removed.rowcount:  # type: ignore[attr-defined]
        raise _not_found("Dieses Ticket ist nicht verknüpft.")
    name = actor_name(db, user)
    _note(
        db,
        ticket,
        f"Verknüpfung mit {KIND_LABELS[kind]} {row.number} gelöst",
        Actor(oid=access.oid or None, name=name),
    )
    _audit(
        db,
        request,
        user,
        "ticket_geloest",
        kind,
        row.id,
        {"nummer": row.number, "ticket": ticket_label(ticket.number)},
    )
    db.commit()
    return _process_tickets(db, access, kind, row)


class SuggestionOut(BaseModel):
    number: int
    label: str
    subject: str
    status_label: str
    area: str
    created_at: datetime
    # Melder ist die gewählte Person
    reporter_match: bool


@router.get("/ticket-suggestions")
def ticket_suggestions(
    user: Linker,
    access: AccessDep,
    db: DbDep,
    mail: Annotated[str, Query(max_length=320)] = "",
    q: Annotated[str, Query(max_length=100)] = "",
) -> list[SuggestionOut]:
    """Tickets zum Verknüpfen: zuerst offene der Person (Melder), sonst Suche nach Nummer oder
    Betreff. Nur Tickets aus Bereichen, die du sehen darfst."""
    from werkbank.modules.tickets.models import TicketArea

    areas = access.visible_areas
    if not areas:
        return []
    query = select(Ticket, TicketArea.name).join(TicketArea, TicketArea.id == Ticket.area_id)
    query = query.where(Ticket.area_id.in_(areas), Ticket.status != "merged")
    term = q.strip()
    mail_clean = mail.strip().lower()
    if term:
        number = _NUMBER.match(term)
        pattern = f"%{escape_like(term.lower())}%"
        conditions: list[ColumnElement[bool]] = [
            func.lower(Ticket.subject).like(pattern, escape="\\")
        ]
        if number:
            conditions.append(Ticket.number == int(number.group(1)))
        query = query.where(or_(*conditions))
    elif mail_clean:
        query = query.where(
            func.lower(Ticket.reporter_mail) == mail_clean, Ticket.status.in_(OPEN_STATUSES)
        )
    else:
        return []
    rows = db.execute(query.order_by(Ticket.created_at.desc()).limit(50)).all()
    result = [
        SuggestionOut(
            number=ticket.number,
            label=ticket_label(ticket.number),
            subject=ticket.subject,
            status_label=STATUS_LABELS.get(ticket.status, ticket.status),
            area=area,
            created_at=ticket.created_at,
            reporter_match=bool(mail_clean) and (ticket.reporter_mail or "").lower() == mail_clean,
        )
        for ticket, area in rows
    ]
    # Tickets der Person zuerst, dann die neuesten
    result.sort(key=lambda item: (not item.reporter_match, -item.created_at.timestamp()))
    return result[:SUGGESTIONS_MAX]


# --- Ticket: verknüpfte Vorgänge ------------------------------------------------------


class LinkedProcessOut(BaseModel):
    kind: str
    kind_label: str
    id: int
    number: str
    state_label: str
    done: bool
    detail: str


class TicketProcessesOut(BaseModel):
    processes: list[LinkedProcessOut]
    # Vorgänge aus dem Ticket anlegen (IT-Bestand bearbeiten)
    can_create: bool
    # Einen Eintritt legt auch die Lizenzverwaltung an
    can_create_entry: bool
    # Melder: für die Vorbelegung der Person
    reporter_mail: str


@router.get("/tickets/{number}/processes")
def ticket_processes(number: TicketNumber, access: AccessDep, db: DbDep) -> TicketProcessesOut:
    """Vorgänge am Ticket: für alle, die das Ticket sehen (Art, Nummer, Stand)."""
    from werkbank.modules.inventory.loans import local_today

    ticket = _readable_ticket(db, access, number)
    today = local_today()
    processes = []
    for link in db.scalars(
        select(InventoryTicketLink)
        .where(InventoryTicketLink.ticket_id == ticket.id)
        .order_by(InventoryTicketLink.created_at)
    ):
        row = get_process(db, link.kind, link.object_id)
        if row is None:
            continue
        state, done = process_state(link.kind, row, today)
        processes.append(
            LinkedProcessOut(
                kind=link.kind,
                kind_label=KIND_LABELS[link.kind],
                id=row.id,
                number=row.number,
                state_label=state,
                done=done,
                detail=_detail(row),
            )
        )
    can_create = access.user.has_any_role(Role.INVENTORY_EDITOR)
    return TicketProcessesOut(
        processes=processes,
        can_create=can_create,
        can_create_entry=can_create or access.user.has_any_role(Role.LICENSE_MANAGER),
        reporter_mail=(ticket.reporter_mail or "") if can_create else "",
    )


def _detail(row: Process) -> str:
    if isinstance(row, InventoryLoan):
        if row.returned_on is not None:
            return f"{row.issued_on:%d.%m.} bis {row.returned_on:%d.%m.%Y}"
        return f"bis {row.due_on:%d.%m.%Y}"
    if isinstance(row, InventoryIssue):
        return f"angelegt {row.created_at:%d.%m.%Y}"
    if isinstance(row, InventoryEntry):
        # Ohne Namen: Das Ticket sehen auch Rollen ohne Rechte im IT-Bestand
        return f"erster Tag {row.first_day:%d.%m.%Y}"
    return f"angelegt {row.created_at:%d.%m.%Y}"
