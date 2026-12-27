"""Suche im Bereich IT-Projekte: Projekte, ihre Aufgaben und Jour fixes."""

from sqlalchemy import func, select

from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.projects.access import ProjectAccess, has_area_role, visible_projects
from werkbank.modules.projects.models import Project, ProjectMeeting, ProjectTask

MODULE = "IT-Projekte"


def projects_search(ctx: SearchContext) -> list[SearchHit]:
    """Nur sichtbare Projekte; Aufgaben und Jour fixes nur mit Leserecht für diesen Teil."""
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
    hits.sort(key=lambda hit: ctx.rank(hit.title))
    return [*hits, *_tasks(ctx, visible), *_meetings(ctx, visible)]


def _readable(visible: dict[int, ProjectAccess], part: str) -> list[int]:
    return [project_id for project_id, access in visible.items() if access.can_read(part)]


def _tasks(ctx: SearchContext, visible: dict[int, ProjectAccess]) -> list[SearchHit]:
    rows = ctx.db.execute(
        select(ProjectTask, Project.name)
        .join(Project, Project.id == ProjectTask.project_id)
        .where(
            Project.id.in_(_readable(visible, "aufgaben")),
            ctx.where(ProjectTask.text, ProjectTask.owner),
        )
        .order_by(ProjectTask.done, ctx.order(ProjectTask.text), ProjectTask.id.desc())
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Projektaufgabe",
            title=task.text,
            subtitle=f"{project} · {'erledigt' if task.done else 'offen'}",
            link=f"/projekte/{task.project_id}",
        )
        for task, project in rows
    ]


def _meetings(ctx: SearchContext, visible: dict[int, ProjectAccess]) -> list[SearchHit]:
    """Jour fixes nach Titel und Protokoll."""
    rows = ctx.db.execute(
        select(ProjectMeeting, Project.name)
        .join(Project, Project.id == ProjectMeeting.project_id)
        .where(
            Project.id.in_(_readable(visible, "jour_fixe")),
            ctx.where(ProjectMeeting.title, ProjectMeeting.body),
        )
        .order_by(ctx.order(ProjectMeeting.title), ProjectMeeting.held_on.desc())
        .order_by(ProjectMeeting.id.desc())
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Jour fixe",
            title=meeting.title,
            subtitle=f"{project} · {meeting.held_on:%d.%m.%Y}",
            link=f"/projekte/{meeting.project_id}",
        )
        for meeting, project in rows
    ]
