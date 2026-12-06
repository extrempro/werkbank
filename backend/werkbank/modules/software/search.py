"""Suche im Bereich Software: Name, Beschreibung, Stichwörter und Bestandteile."""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.search import SearchHit
from werkbank.core.sessions import CurrentUser
from werkbank.modules.software.common import can_read
from werkbank.modules.software.models import STATUS_RETIRED, Software, SoftwareComponent

MODULE = "Software"
MAX_ITEMS = 8


def software_search(db: Session, user: CurrentUser, query: str) -> list[SearchHit]:
    """Software, deren Name, Beschreibung, Stichwörter oder Bestandteile den Suchtext enthalten."""
    if not can_read(user):
        return []
    needle = query.casefold()
    components: dict[int, list[str]] = {}
    for software_id, name in db.execute(
        select(SoftwareComponent.software_id, SoftwareComponent.name).where(
            SoftwareComponent.removed_at.is_(None)
        )
    ).all():
        components.setdefault(software_id, []).append(name)
    hits: list[SearchHit] = []
    for row in db.scalars(select(Software).order_by(func.lower(Software.name), Software.id)).all():
        parts = [row.name, row.description, *row.keywords, *components.get(row.id, [])]
        if not any(needle in part.casefold() for part in parts):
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
        if len(hits) == MAX_ITEMS:
            break
    return hits
