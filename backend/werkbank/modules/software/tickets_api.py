"""Software an Tickets: Vorschlag aus Name und Stichwörtern, Verknüpfen von Hand, „Passt nicht“.

Am Ticket sieht jede Person, die das Ticket sieht, den Namen der verknüpften Software
(entschieden). Lizenzen, Vertrag und Support nur mit „Software lesen“. Verknüpfen darf, wer das
Ticket bearbeiten darf. Bei der Software stehen die Tickets aus den eigenen Bereichen einzeln,
die übrigen nur als Anzahl.
"""

import re
from datetime import datetime

from fastapi import APIRouter, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep
from werkbank.modules.software.api import contacts_out
from werkbank.modules.software.common import (
    MODULE,
    Reader,
    SoftwareId,
    can_read,
    client_ip,
    conflict,
    load_software,
    not_found,
)
from werkbank.modules.software.models import (
    STATUS_RETIRED,
    Software,
    SoftwareComponent,
    SoftwareQuota,
    SoftwareTicketDismissal,
    SoftwareTicketLink,
    SoftwareUser,
)
from werkbank.modules.tickets.access import AccessDep, TicketAccess, forbidden
from werkbank.modules.tickets.api import TicketNumber, _visible_ticket
from werkbank.modules.tickets.models import OPEN_STATUSES, Ticket, TicketEntry

router = APIRouter(prefix="/api/software")
SUGGESTIONS_MAX = 5


def _pattern(word: str) -> re.Pattern[str]:
    return re.compile(rf"(?<!\w){re.escape(word.casefold())}(?!\w)")


def ticket_text(db: Session, ticket: Ticket) -> str:
    """Betreff und ursprüngliche Meldung, klein geschrieben."""
    original = db.scalar(
        select(TicketEntry.body)
        .where(TicketEntry.ticket_id == ticket.id, TicketEntry.original.is_(True))
        .limit(1)
    )
    return f"{ticket.subject}\n{original or ''}".casefold()


class ReasonOut(BaseModel):
    word: str
    # „name“ oder „stichwort“
    kind: str


class SuggestionOut(BaseModel):
    software_id: int
    name: str
    component_id: int | None
    component_name: str
    reasons: list[ReasonOut]


def suggestions(db: Session, ticket: Ticket, skip: set[int]) -> list[SuggestionOut]:
    """Software, deren Name oder Stichwörter (auch von Bestandteilen) im Ticket stehen."""
    text = ticket_text(db, ticket)
    found: list[SuggestionOut] = []
    rows = db.scalars(select(Software).where(Software.status != STATUS_RETIRED)).all()
    components: dict[int, list[SoftwareComponent]] = {}
    for component in db.scalars(
        select(SoftwareComponent).where(SoftwareComponent.active.is_(True))
    ).all():
        components.setdefault(component.software_id, []).append(component)
    for row in rows:
        if row.id in skip:
            continue
        best: tuple[SoftwareComponent | None, list[ReasonOut]] | None = None
        for component in components.get(row.id, []):
            reasons = (
                [ReasonOut(word=component.name, kind="name")]
                if _pattern(component.name).search(text)
                else []
            )
            reasons += [
                ReasonOut(word=w, kind="stichwort")
                for w in component.keywords
                if _pattern(w).search(text)
            ]
            if reasons and (best is None or len(reasons) > len(best[1])):
                best = (component, reasons)
        own = [ReasonOut(word=row.name, kind="name")] if _pattern(row.name).search(text) else []
        own += [
            ReasonOut(word=w, kind="stichwort") for w in row.keywords if _pattern(w).search(text)
        ]
        if best is not None:
            found.append(
                SuggestionOut(
                    software_id=row.id,
                    name=row.name,
                    component_id=best[0].id if best[0] else None,
                    component_name=best[0].name if best[0] else "",
                    reasons=own + best[1],
                )
            )
        elif own:
            found.append(
                SuggestionOut(
                    software_id=row.id,
                    name=row.name,
                    component_id=None,
                    component_name="",
                    reasons=own,
                )
            )
    found.sort(key=lambda s: (-len(s.reasons), s.name.casefold()))
    return found[:SUGGESTIONS_MAX]


class LinkedOut(BaseModel):
    id: int
    software_id: int
    name: str
    is_package: bool
    status: str
    component_id: int | None
    component_name: str
    created_by_name: str
    created_at: datetime
    # Nur mit „Software lesen“: Lizenzen, Laufzeit und Support
    details: dict[str, object] | None


class TicketSoftwareOut(BaseModel):
    can_edit: bool
    can_read_software: bool
    linked: list[LinkedOut]
    suggestions: list[SuggestionOut]
    # Software und Bestandteile zum Verknüpfen von Hand
    choices: list[dict[str, object]]


def _details(db: Session, row: Software, ticket: Ticket) -> dict[str, object]:
    quotas = db.scalars(select(SoftwareQuota).where(SoftwareQuota.software_id == row.id)).all()
    assigned = (
        db.scalar(
            select(func.count())
            .select_from(SoftwareUser)
            .where(SoftwareUser.quota_id.in_([q.id for q in quotas]))
        )
        or 0
    )
    quantity = sum(q.quantity or 0 for q in quotas)
    reporter = (ticket.reporter_mail or "").casefold()
    in_list = bool(
        reporter
        and db.scalar(
            select(SoftwareUser.id)
            .join(SoftwareQuota, SoftwareQuota.id == SoftwareUser.quota_id)
            .where(SoftwareQuota.software_id == row.id)
            .where(SoftwareUser.upn.ilike(reporter))
            .limit(1)
        )
    )
    contacts = contacts_out(db, [row.id]).get(row.id, [])
    support = [
        {
            "name": c.name,
            "email": c.email,
            "phone": c.phone,
            "url": c.url,
            "partner": c.partner_name,
        }
        for c in contacts
        if c.kind == "extern"
    ][:3]
    responsible = [
        {"oid": c.oid, "name": c.name, "role": c.role}
        for c in contacts
        if c.kind in ("stelle", "intern") and c.name
    ][:3]
    return {
        "assigned": assigned,
        "quantity": quantity or None,
        "reporter_in_list": in_list,
        "support": support,
        "responsible": responsible,
    }


def _ticket_software(db: Session, access: TicketAccess, ticket: Ticket) -> TicketSoftwareOut:
    links = db.scalars(
        select(SoftwareTicketLink).where(SoftwareTicketLink.ticket_id == ticket.id)
    ).all()
    linked_ids = {link.software_id for link in links}
    dismissed = set(
        db.scalars(
            select(SoftwareTicketDismissal.software_id).where(
                SoftwareTicketDismissal.ticket_id == ticket.id
            )
        ).all()
    )
    readable = can_read(access.user)
    out: list[LinkedOut] = []
    for link in links:
        row = db.get(Software, link.software_id)
        if row is None:
            continue
        component = db.get(SoftwareComponent, link.component_id) if link.component_id else None
        out.append(
            LinkedOut(
                id=link.id,
                software_id=row.id,
                name=row.name,
                is_package=row.is_package,
                status=row.status,
                component_id=component.id if component else None,
                component_name=component.name if component else "",
                created_by_name=link.created_by_name,
                created_at=link.created_at,
                details=_details(db, row, ticket) if readable else None,
            )
        )
    editable = access.can_edit(ticket.area_id)
    choices: list[dict[str, object]] = []
    if editable:
        components: dict[int, list[SoftwareComponent]] = {}
        for component in db.scalars(
            select(SoftwareComponent).where(SoftwareComponent.active.is_(True))
        ).all():
            components.setdefault(component.software_id, []).append(component)
        for row in db.scalars(
            select(Software).where(Software.status != STATUS_RETIRED).order_by(Software.name)
        ).all():
            choices.append(
                {
                    "software_id": row.id,
                    "component_id": None,
                    "name": row.name,
                    "component_name": "",
                }
            )
            for component in sorted(components.get(row.id, []), key=lambda c: c.name.casefold()):
                choices.append(
                    {
                        "software_id": row.id,
                        "component_id": component.id,
                        "name": row.name,
                        "component_name": component.name,
                    }
                )
    return TicketSoftwareOut(
        can_edit=editable,
        can_read_software=readable,
        linked=out,
        suggestions=suggestions(db, ticket, linked_ids | dismissed) if editable else [],
        choices=choices,
    )


@router.get("/tickets/{number}")
def ticket_software(number: TicketNumber, access: AccessDep, db: DbDep) -> TicketSoftwareOut:
    ticket = _visible_ticket(db, access, number)
    return _ticket_software(db, access, ticket)


class LinkIn(BaseModel):
    software_id: int = Field(ge=1)
    component_id: int | None = Field(default=None, ge=1)


def _editable_ticket(db: Session, access: TicketAccess, number: int) -> Ticket:
    ticket = _visible_ticket(db, access, number, write=True)
    if not access.can_edit(ticket.area_id):
        raise forbidden("Software verknüpfen darf, wer das Ticket bearbeiten darf.")
    return ticket


def _audit(
    db: Session,
    request: Request,
    access: TicketAccess,
    action: str,
    software_id: int,
    ticket: Ticket,
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"software.{action}",
        user_id=access.user.user_id,
        object_type="software",
        object_id=str(software_id),
        ip=client_ip(request),
        details={"ticket": ticket.number},
    )


@router.post("/tickets/{number}/links", status_code=status.HTTP_201_CREATED)
def link_ticket(
    request: Request, number: TicketNumber, body: LinkIn, access: AccessDep, db: DbDep
) -> TicketSoftwareOut:
    ticket = _editable_ticket(db, access, number)
    row = db.get(Software, body.software_id)
    if row is None:
        raise not_found()
    if body.component_id is not None:
        component = db.get(SoftwareComponent, body.component_id)
        if component is None or component.software_id != row.id:
            raise not_found()
    existing = db.scalar(
        select(SoftwareTicketLink).where(
            SoftwareTicketLink.ticket_id == ticket.id, SoftwareTicketLink.software_id == row.id
        )
    )
    if existing is not None:
        if existing.component_id == body.component_id:
            raise conflict("Die Software ist schon verknüpft.")
        # Umhängen zwischen Paket und Bestandteil
        existing.component_id = body.component_id
    else:
        db.add(
            SoftwareTicketLink(
                software_id=row.id,
                component_id=body.component_id,
                ticket_id=ticket.id,
                created_by_name=access.user.display_name[:256],
            )
        )
    _audit(db, request, access, "ticket_verknuepft", row.id, ticket)
    db.commit()
    return _ticket_software(db, access, ticket)


@router.delete("/tickets/{number}/links/{software_id}")
def unlink_ticket(
    request: Request, number: TicketNumber, software_id: SoftwareId, access: AccessDep, db: DbDep
) -> TicketSoftwareOut:
    ticket = _editable_ticket(db, access, number)
    result = db.execute(
        delete(SoftwareTicketLink).where(
            SoftwareTicketLink.ticket_id == ticket.id, SoftwareTicketLink.software_id == software_id
        )
    )
    if not result.rowcount:  # type: ignore[attr-defined]
        raise not_found()
    _audit(db, request, access, "ticket_geloest", software_id, ticket)
    db.commit()
    return _ticket_software(db, access, ticket)


@router.post("/tickets/{number}/dismiss/{software_id}")
def dismiss(
    request: Request, number: TicketNumber, software_id: SoftwareId, access: AccessDep, db: DbDep
) -> TicketSoftwareOut:
    """„Passt nicht“: Der Vorschlag kommt für dieses Ticket nicht wieder."""
    ticket = _editable_ticket(db, access, number)
    if db.get(Software, software_id) is None:
        raise not_found()
    if not db.get(SoftwareTicketDismissal, (ticket.id, software_id)):
        db.add(SoftwareTicketDismissal(ticket_id=ticket.id, software_id=software_id))
    db.commit()
    return _ticket_software(db, access, ticket)


# --- Bei der Software ---------------------------------------------------------------------


class SoftwareTicketOut(BaseModel):
    number: int
    subject: str
    status: str
    open: bool
    component_name: str
    updated_at: datetime


class SoftwareTicketsOut(BaseModel):
    items: list[SoftwareTicketOut]
    # Tickets in Bereichen, die die Person nicht sieht (nur die Anzahl)
    hidden: int


@router.get("/{software_id}/tickets")
def software_tickets(
    software_id: SoftwareId, user: Reader, access: AccessDep, db: DbDep
) -> SoftwareTicketsOut:
    row = load_software(db, software_id)
    pairs = db.execute(
        select(Ticket, SoftwareComponent.name)
        .join(SoftwareTicketLink, SoftwareTicketLink.ticket_id == Ticket.id)
        .outerjoin(SoftwareComponent, SoftwareComponent.id == SoftwareTicketLink.component_id)
        .where(SoftwareTicketLink.software_id == row.id)
        .order_by(Ticket.updated_at.desc())
        .limit(500)
    ).all()
    items: list[SoftwareTicketOut] = []
    hidden = 0
    for ticket, component in pairs:
        if not access.can_read(ticket.area_id):
            hidden += 1
            continue
        items.append(
            SoftwareTicketOut(
                number=ticket.number,
                subject=ticket.subject,
                status=ticket.status,
                open=ticket.status in OPEN_STATUSES,
                component_name=component or "",
                updated_at=ticket.updated_at,
            )
        )
    return SoftwareTicketsOut(items=items, hidden=hidden)
