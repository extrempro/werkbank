"""Mehrfachbearbeitung der Tickets (design.md „Mehrfachbearbeitung und Export“).

Vorschau und Ausführen nehmen dieselbe Anfrage: welche Tickets (Nummern) und was sich ändert
(Status, Zuständigkeit, Priorität oder Kategorie). Je Ticket gelten die Rechte des Bereichs wie
beim einzelnen Ticket; was nicht geht, wird mit Grund übersprungen. Mehrfachänderungen schicken
keine automatischen Mails an die Melder (entschieden). Jedes geänderte Ticket bekommt einen
Eintrag im Verlauf, das Protokoll einen Eintrag je Bereich und Vorgang.
"""

from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.tickets.access import (
    AccessDep,
    TicketAccess,
    area_people,
    get_access,
    group_source,
    people_with_level,
)
from werkbank.modules.tickets.api import actor
from werkbank.modules.tickets.models import (
    AREA_ADMIN,
    AREA_EDIT,
    STATUS_CLOSED,
    STATUS_IN_PROGRESS,
    STATUS_SOLVED,
    STATUS_WAITING,
    Ticket,
    TicketCategory,
)
from werkbank.modules.tickets.service import (
    PRIORITY_LABELS,
    STATUS_LABELS,
    Actor,
    apply_solution,
    assign,
    protocol,
    set_status,
    system_entry,
)

router = APIRouter(prefix="/api/tickets")

# Ohne „Erinnerung“: die braucht einen Zeitpunkt je Ticket
BULK_STATUSES = (STATUS_IN_PROGRESS, STATUS_WAITING, STATUS_SOLVED, STATUS_CLOSED)
FIELD_LABELS = {
    "status": "Status",
    "assignee": "Zuständig",
    "priority": "Priorität",
    "category": "Kategorie",
}


class TicketBulk(BaseModel):
    numbers: list[int] = Field(min_length=1, max_length=MAX_IDS)
    field: Literal["status", "assignee", "priority", "category"]
    # Status, Objekt-ID der Person (leer: niemand, „ich“: ich selbst), Priorität, Kategorie-ID
    value: str = Field(default="", max_length=64)


class AssignableOut(BaseModel):
    oid: str
    name: str
    # Bereiche, in denen die Person Tickets bearbeiten darf
    areas: list[int]


def _tickets(db: Session, access: TicketAccess, numbers: list[int]) -> list[Ticket]:
    rows = list(
        db.scalars(select(Ticket).where(Ticket.number.in_(set(numbers))).order_by(Ticket.number))
    )
    # Unsichtbare Tickets verraten nicht, dass es sie gibt
    if len(rows) != len(set(numbers)) or any(not access.can_read(row.area_id) for row in rows):
        raise HTTPException(status_code=422, detail="Nicht alle Tickets gibt es noch.")
    return rows


def _title(ticket: Ticket) -> str:
    return f"T-{ticket.number} {ticket.subject}"[:120]


class _People:
    """Personen je Bereich, die Tickets bearbeiten dürfen (einmal je Bereich gelesen)."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.cache: dict[int, dict[str, str]] = {}

    def of(self, area_id: int) -> dict[str, str]:
        if area_id not in self.cache:
            self.cache[area_id] = {
                member.oid.lower(): member.name
                for member, _ in area_people(self.db, area_id, (AREA_ADMIN, AREA_EDIT))
            }
        return self.cache[area_id]


def _plan(
    db: Session, access: TicketAccess, body: TicketBulk, rows: list[Ticket]
) -> tuple[Plan, dict[str, object]]:
    """Folgen je Ticket; zweiter Wert: neuer Wert je Ticket-ID (z. B. Name der Person)."""
    plan = Plan()
    values: dict[str, object] = {}
    me = actor(access)
    people = _People(db)
    with_level = people_with_level(db) if body.field == "assignee" else set()
    value = body.value.strip()
    if body.field == "status" and value not in BULK_STATUSES:
        raise HTTPException(status_code=422, detail="Diesen Status kannst du hier nicht setzen.")
    if body.field == "priority" and value not in PRIORITY_LABELS:
        raise HTTPException(status_code=422, detail="Priorität: niedrig, mittel oder hoch.")
    category: TicketCategory | None = None
    if body.field == "category" and value:
        try:
            category = db.get(TicketCategory, int(value))
        except ValueError:
            category = None
        if category is None:
            raise HTTPException(status_code=422, detail="Diese Kategorie gibt es nicht.")
    categories = {row.id: row.name for row in db.scalars(select(TicketCategory))}
    target_oid = None
    if body.field == "assignee" and value:
        target_oid = access.oid if value == "ich" else value.lower()
    for ticket in rows:
        title = _title(ticket)
        key = str(ticket.id)
        if not access.can_edit(ticket.area_id):
            plan.add_blocked(ticket.number, "nur lesen in diesem Bereich")
            continue
        if ticket.status == "merged":
            plan.add_blocked(ticket.number, "zusammengeführt")
            continue
        if body.field == "status":
            if ticket.status == value:
                plan.same.append(ticket.number)
            else:
                plan.add_change(
                    ticket.number, title, STATUS_LABELS[ticket.status], STATUS_LABELS[value]
                )
        elif body.field == "priority":
            if ticket.priority == value:
                plan.same.append(ticket.number)
            else:
                plan.add_change(
                    ticket.number,
                    title,
                    PRIORITY_LABELS.get(ticket.priority, ticket.priority),
                    PRIORITY_LABELS[value],
                )
        elif body.field == "category":
            if ticket.category_id == (category.id if category else None):
                plan.same.append(ticket.number)
            elif category is not None and (
                category.area_id != ticket.area_id or not category.active
            ):
                plan.add_blocked(ticket.number, "Kategorie gehört nicht zum Bereich des Tickets")
            else:
                plan.add_change(
                    ticket.number,
                    title,
                    categories.get(ticket.category_id or 0, "keine"),
                    category.name if category else "keine",
                )
        else:
            current = ticket.assignee_oid or None
            if current == target_oid:
                plan.same.append(ticket.number)
                continue
            if (
                target_oid is not None
                and target_oid != access.oid
                and target_oid not in people.of(ticket.area_id)
            ):
                plan.add_blocked(ticket.number, "Person kann in diesem Bereich nicht bearbeiten")
                continue
            # Wie beim einzelnen Ticket: Bereichsverwaltung alles; sonst ein freies Ticket
            # zuweisen oder ein eigenes übergeben bzw. freigeben. Ohne Stufe für Tickets kann die
            # zuständige Person nichts mehr tun, dann gilt das Ticket als frei
            allowed = (
                access.is_area_admin(ticket.area_id)
                or current is None
                or current == access.oid
                or current.lower() not in with_level
            )
            if not allowed:
                plan.add_blocked(
                    ticket.number,
                    "übergeben darf nur die zuständige Person oder die Bereichsverwaltung",
                )
                continue
            if target_oid is None:
                name = ""
            elif target_oid == access.oid:
                name = me.name
            else:
                name = people.of(ticket.area_id)[target_oid]
            values[key] = name
            plan.add_change(
                ticket.number, title, ticket.assignee_name or "niemand", name or "niemand"
            )
    return plan, values


@router.post("/bulk/preview")
def bulk_preview(body: TicketBulk, access: AccessDep, db: DbDep) -> BulkPreview:
    """Was die Mehrfachaktion bewirken würde, ohne etwas zu ändern."""
    rows = _tickets(db, access, body.numbers)
    plan, _ = _plan(db, access, body, rows)
    return plan.preview(len(rows))


@router.post("/bulk/apply")
def bulk_apply(
    request: Request, body: TicketBulk, access: AccessDep, db: DbDep, settings: SettingsDep
) -> BulkResult:
    """Führt die Mehrfachaktion aus, ohne Mails an die Melder; ab 500 Tickets im Hintergrund."""
    plan, _ = _plan(db, access, body, _tickets(db, access, body.numbers))
    ip = request.client.host if request.client else None
    return run_bulk(db, settings, "tickets.mehrfach", access.user, body, ip, plan)


@register_bulk(
    "tickets.mehrfach",
    TicketBulk,
    ("Ticket", "Tickets"),
    "/tickets",
    (Role.TICKETS_USER,),
)
def _apply(
    db: Session, settings: Settings, user: CurrentUser, body: TicketBulk, ip: str | None
) -> BulkResult:
    # Rechte je Bereich frisch aus der Datenbank (auch im Hintergrund)
    access = get_access(user, db, settings, group_source(db, settings))
    rows = _tickets(db, access, body.numbers)
    plan, values = _plan(db, access, body, rows)
    chosen = set(plan.change)
    me: Actor = actor(access)
    value = body.value.strip()
    per_area: dict[int, int] = {}
    for ticket in rows:
        if ticket.number not in chosen:
            continue
        per_area[ticket.area_id] = per_area.get(ticket.area_id, 0) + 1
        if body.field == "status":
            old = ticket.status
            set_status(ticket, value, db)
            if value == STATUS_SOLVED:
                apply_solution(db, ticket, None, "", False, me)
            system_entry(
                db,
                ticket,
                f"Status: {STATUS_LABELS[old]} → {STATUS_LABELS[value]} (mehrere Tickets)",
                me,
            )
        elif body.field == "priority":
            old_priority = PRIORITY_LABELS.get(ticket.priority, ticket.priority)
            ticket.priority = value
            ticket.updated_at = now_utc()
            system_entry(
                db,
                ticket,
                f"Priorität: {old_priority} → {PRIORITY_LABELS[value]} (mehrere Tickets)",
                me,
            )
        elif body.field == "category":
            ticket.category_id = int(value) if value else None
            ticket.updated_at = now_utc()
            system_entry(db, ticket, "Kategorie geändert (mehrere Tickets)", me)
        else:
            new_oid = (access.oid if value == "ich" else value.lower()) if value else None
            old_name = ticket.assignee_name or "niemand"
            name = str(values.get(str(ticket.id), ""))
            assign(ticket, new_oid, name, access.oid)
            ticket.updated_at = now_utc()
            system_entry(
                db,
                ticket,
                f"Zuständig: {old_name} → {name or 'niemand'} (mehrere Tickets)",
                me,
            )
    result = plan.result()
    for area_id, count in per_area.items():
        protocol(
            db,
            me,
            "tickets_mehrfach",
            area_id=area_id,
            details={"feld": FIELD_LABELS[body.field], "tickets": count},
        )
    db.commit()
    return result


@router.get("/bulk/assignable")
def assignable(access: AccessDep, db: DbDep) -> list[AssignableOut]:
    """Personen, denen sich Tickets zuweisen lassen, mit ihren Bereichen (nur wo ich bearbeite)."""
    found: dict[str, AssignableOut] = {}
    for area_id in access.visible_areas:
        if not access.can_edit(area_id):
            continue
        for member, _ in area_people(db, area_id, (AREA_ADMIN, AREA_EDIT)):
            oid = member.oid.lower()
            entry = found.setdefault(oid, AssignableOut(oid=oid, name=member.name, areas=[]))
            entry.areas.append(area_id)
    return sorted(found.values(), key=lambda entry: entry.name.casefold())
