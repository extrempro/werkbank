"""Suche in den Tickets: Nummer, Betreff, Melder, Kategorie und zuständige Person.

Der Text der Nachrichten zählt bewusst nicht mit, wie in der Ticketliste.
"""

import re

from sqlalchemy import select

from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.tickets.access import LEVEL_ROLES, area_roles, group_source, user_oid
from werkbank.modules.tickets.models import Ticket, TicketArea, TicketCategory

MODULE = "Tickets"
STATUS_TEXT = {
    "new": "neu",
    "in_progress": "in Arbeit",
    "waiting": "wartet",
    "reminder": "Erinnerung",
    "solved": "gelöst",
    "closed": "geschlossen",
    "merged": "zusammengeführt",
}
_NUMBER = re.compile(r"^(?:t-?)?(\d{1,12})$", re.IGNORECASE)


def tickets_search(ctx: SearchContext) -> list[SearchHit]:
    """Nur Tickets der Bereiche, in denen die Person eine Rolle hat, wie in der Liste."""
    if not ctx.user.has_any_role(*LEVEL_ROLES):
        return []
    oid = user_oid(ctx.db, ctx.user)
    if not oid:
        return []
    areas = area_roles(ctx.db, ctx.settings, group_source(ctx.db, ctx.settings), oid)
    if not areas:
        return []
    condition = ctx.where(
        Ticket.subject,
        Ticket.reporter_name,
        Ticket.reporter_mail,
        Ticket.assignee_name,
        TicketCategory.name,
    )
    number = _NUMBER.match(ctx.text)
    wanted = Ticket.number == (int(number.group(1)) if number else -1)
    rows = ctx.db.execute(
        select(Ticket, TicketArea.name)
        .join(TicketArea, TicketArea.id == Ticket.area_id)
        .outerjoin(TicketCategory, TicketCategory.id == Ticket.category_id)
        .where(Ticket.area_id.in_(areas), condition | wanted)
        .order_by(wanted.desc(), ctx.order(Ticket.subject), Ticket.number.desc())
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Ticket",
            title=f"T-{ticket.number} · {ticket.subject}",
            subtitle=f"{area} · {STATUS_TEXT.get(ticket.status, ticket.status)}",
            link=f"/tickets/{ticket.number}",
        )
        for ticket, area in rows
    ]
