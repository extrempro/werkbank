"""Suche im Bereich Evergreen: Einträge nach Nummer, Titel, Meldung und Text."""

import re

from sqlalchemy import and_, or_, select

from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.evergreen.models import SOFTWARE, EvEntry
from werkbank.modules.evergreen.service import OPEN_STATES, READER_ROLES

MODULE = "Evergreen"
NUMBER = re.compile(r"^EV-(\d{4})-(\d{1,6})$", re.IGNORECASE)
STATUS_LABEL = {"neu": "Neu", "bearbeitet": "Bearbeitet", "abgeschlossen": "Abgeschlossen"}


def evergreen_search(ctx: SearchContext) -> list[SearchHit]:
    """Offene Einträge zuerst, dann die neuesten."""
    if not ctx.user.has_any_role(*READER_ROLES):
        return []
    conditions = [ctx.where(EvEntry.title, EvEntry.source_ref, EvEntry.body)]
    number = NUMBER.match(ctx.text)
    if number:
        conditions.append(
            and_(EvEntry.year == int(number.group(1)), EvEntry.sequence == int(number.group(2)))
        )
    rows = ctx.db.scalars(
        select(EvEntry)
        .where(or_(*conditions))
        .order_by(EvEntry.status.notin_(OPEN_STATES), ctx.order(EvEntry.title), EvEntry.id.desc())
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Eintrag",
            title=entry.title,
            subtitle=(
                f"{entry.number} · {SOFTWARE.get(entry.software, entry.software)}"
                f" · {STATUS_LABEL.get(entry.status, entry.status)}"
            ),
            link=f"/m365/neuerungen/{entry.id}",
        )
        for entry in rows
    ]
