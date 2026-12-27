"""Suche im Bereich Software: Name, Beschreibung, Stichwörter und Bestandteile."""

from sqlalchemy import func, select

from werkbank.core.search import SearchContext, SearchHit
from werkbank.modules.software.common import can_read
from werkbank.modules.software.models import STATUS_RETIRED, Software, SoftwareComponent

MODULE = "Software"


def software_search(ctx: SearchContext) -> list[SearchHit]:
    """Software, deren Name, Beschreibung, Stichwörter oder Bestandteile alle Wörter enthalten."""
    if not can_read(ctx.user):
        return []
    components: dict[int, list[str]] = {}
    for software_id, name in ctx.db.execute(
        select(SoftwareComponent.software_id, SoftwareComponent.name).where(
            SoftwareComponent.removed_at.is_(None)
        )
    ).all():
        components.setdefault(software_id, []).append(name)
    hits: list[SearchHit] = []
    for row in ctx.db.scalars(
        select(Software).order_by(func.lower(Software.name), Software.id)
    ).all():
        parts = [row.name, row.description, *row.keywords, *components.get(row.id, [])]
        if not ctx.found(parts):
            continue
        subtitle = "Paket" if row.is_package else "Software"
        if row.status == STATUS_RETIRED:
            subtitle += " · außer Betrieb"
        if row.description:
            subtitle += f" · {row.description}"
        hits.append(
            SearchHit(
                module=MODULE,
                kind="Paket" if row.is_package else "Software",
                title=row.name,
                subtitle=subtitle,
                link=f"/bestand/software/{row.id}",
            )
        )
    return sorted(hits, key=lambda hit: ctx.rank(hit.title))
