"""Suche im Bereich IT-Projekte: Projekte nach Name und Beschreibung."""

from sqlalchemy import func, select

from werkbank.core.search import SearchContext, SearchHit
from werkbank.modules.projects.access import has_area_role, visible_projects
from werkbank.modules.projects.models import Project

MODULE = "IT-Projekte"


def projects_search(ctx: SearchContext) -> list[SearchHit]:
    """Projekte, deren Name oder Beschreibung alle Wörter enthalten; nur sichtbare Projekte."""
    if not has_area_role(ctx.user):
        return []
    visible = visible_projects(ctx.db, ctx.user)
    hits: list[SearchHit] = []
    for row in ctx.db.scalars(select(Project).order_by(func.lower(Project.name), Project.id)).all():
        if row.id not in visible:
            continue
        if not ctx.found((row.name, row.description)):
            continue
        subtitle = f"Status: {row.status}"
        if row.description:
            subtitle += f" · {row.description}"
        hits.append(
            SearchHit(
                module=MODULE,
                kind="Projekt",
                title=row.name,
                subtitle=subtitle,
                link=f"/projekte/{row.id}",
            )
        )
    return sorted(hits, key=lambda hit: ctx.rank(hit.title))
