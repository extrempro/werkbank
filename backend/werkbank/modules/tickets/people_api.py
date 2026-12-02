"""Tickets auf der Profilseite einer Person (design.md „Personen anzeigen“).

Nur Bereiche, in denen beide eine Rolle haben: Wer die Person nicht aus einem gemeinsamen
Bereich kennt, bekommt 404, damit nicht erkennbar ist, ob sie Tickets bearbeitet.
"""

from fastapi import APIRouter, Path
from pydantic import BaseModel
from sqlalchemy import func, select

from werkbank.core.deps import DbDep, SettingsDep
from werkbank.modules.tickets.access import (
    AccessDep,
    GroupSourceDep,
    area_roles,
    not_found,
)
from werkbank.modules.tickets.models import AREA_ADMIN, OPEN_STATUSES, Ticket, TicketArea

router = APIRouter(prefix="/api/tickets/personen")


class SharedAreaOut(BaseModel):
    id: int
    name: str
    color: str
    role: str
    # Offene Tickets der Person in diesem Bereich
    open: int


class PersonTicketsOut(BaseModel):
    areas: list[SharedAreaOut]


@router.get("/{oid}")
def person_tickets(
    access: AccessDep,
    db: DbDep,
    settings: SettingsDep,
    source: GroupSourceDep,
    oid: str = Path(pattern=r"^[0-9A-Za-z:._-]{1,64}$"),
) -> PersonTicketsOut:
    oid = oid.lower()
    theirs = area_roles(db, settings, source, oid)
    shared = sorted(set(theirs) & set(access.visible_areas))
    if not shared:
        raise not_found()
    counts = dict(
        db.execute(
            select(Ticket.area_id, func.count())
            .where(
                Ticket.area_id.in_(shared),
                Ticket.assignee_oid == oid,
                Ticket.status.in_(OPEN_STATUSES),
            )
            .group_by(Ticket.area_id)
        ).all()
    )
    areas = db.scalars(select(TicketArea).where(TicketArea.id.in_(shared))).all()
    return PersonTicketsOut(
        areas=[
            SharedAreaOut(
                id=area.id,
                name=area.name,
                color=area.color,
                role="Bereichsverwaltung" if theirs[area.id] == AREA_ADMIN else "Bearbeiten",
                open=counts.get(area.id, 0),
            )
            for area in sorted(areas, key=lambda row: row.name.lower())
        ]
    )
