"""Aufgaben aus den Tickets für die Startseite: offene Tickets, die der Person zugewiesen sind."""

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import ENTRIES_MAX, TaskEntry, TaskItem, counted, first_entries
from werkbank.modules.tickets.access import area_roles, group_source, user_oid
from werkbank.modules.tickets.models import OPEN_STATUSES, Ticket
from werkbank.modules.tickets.service import PRIORITY_LABELS, STATUS_LABELS

MODULE_LABEL = "Tickets"
MINE_LINK = "/tickets?ansicht=mine"


def tickets_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Nur Tickets aus Bereichen, die die Person gerade lesen darf."""
    oid = user_oid(db, user)
    if not oid:
        return []
    areas = area_roles(db, settings, group_source(db, settings), oid)
    if not areas:
        return []
    mine = (
        Ticket.assignee_oid == oid,
        Ticket.status.in_(OPEN_STATUSES),
        Ticket.area_id.in_(list(areas)),
    )
    count = db.scalar(select(func.count()).select_from(Ticket).where(*mine))
    if not count:
        return []
    rank = case((Ticket.priority == "high", 0), else_=1)
    tickets = db.scalars(
        select(Ticket)
        .where(*mine)
        .order_by(rank, Ticket.updated_at.desc(), Ticket.id)
        .limit(ENTRIES_MAX)
    )
    return [
        TaskItem(
            module=MODULE_LABEL,
            title=counted(int(count), "Ticket bearbeiten", "Tickets bearbeiten"),
            subtitle="Dir zugewiesen: offen, in Arbeit, wartend oder mit Erinnerung",
            link=MINE_LINK,
            count=int(count),
            group="dich",
            entries=first_entries(
                TaskEntry(
                    title=ticket.subject,
                    link=f"/tickets/{ticket.number}",
                    note=f"T-{ticket.number} · {STATUS_LABELS[ticket.status]}",
                    badge=PRIORITY_LABELS["high"] if ticket.priority == "high" else None,
                )
                for ticket in tickets
            ),
        )
    ]
