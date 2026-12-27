"""Doku: Übersicht für die angemeldete Person.

„Für dich“ (Erwähnungen, offene Kommentare mit Beteiligung, offene Aufgaben auf Seiten, die die
Person angelegt oder zuletzt geändert hat), „Zuletzt geändert“ und Kennzahlen je Arbeitsbereich.
Alles nur aus Seiten, die die Person lesen darf. „Von mir“ und „deine Seiten“ gehen nach dem
Anzeigenamen, weil die Doku bei Änderungen den Namen speichert (auch aus der Live-Bearbeitung).
"""

import uuid
from datetime import datetime, timedelta
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.sessions import now_utc
from werkbank.modules.doku.access import (
    LEVEL,
    AccessDep,
    DokuAccess,
    RightsResolver,
    space_pages,
)
from werkbank.modules.doku.models import (
    ROLE_READ,
    DokuComment,
    DokuPage,
    DokuSpace,
    DokuThread,
)

router = APIRouter(prefix="/api/doku")

MENTION_DAYS = 30
MENTIONS_MAX = 5
PAGES_NAMED = 3
RECENT_MAX = 50
SEP = " \u203a "


class Mention(BaseModel):
    page_id: uuid.UUID
    page_title: str
    by: str
    at: datetime


class PageCount(BaseModel):
    count: int
    pages: list[str]


class RecentPage(BaseModel):
    id: uuid.UUID
    title: str
    icon: str
    path: str
    by: str
    at: datetime


class SpaceStats(BaseModel):
    id: int
    pages: int
    changed_at: datetime | None


class OverviewOut(BaseModel):
    name: str
    mentions: list[Mention]
    open_threads: PageCount
    open_tasks: PageCount
    recent: list[RecentPage]
    recent_total: int
    spaces: list[SpaceStats]


def open_tasks(node: Any) -> int:
    """Nicht abgehakte Aufgaben im Inhalt einer Seite."""
    if isinstance(node, list):
        return sum(open_tasks(item) for item in node)
    if not isinstance(node, dict):
        return 0
    own = (
        1 if node.get("type") == "taskItem" and not (node.get("attrs") or {}).get("checked") else 0
    )
    return own + open_tasks(node.get("content") or [])


def _path(page: DokuPage, pages: dict[uuid.UUID, DokuPage], space: str) -> str:
    names: list[str] = []
    seen = {page.id}
    current = pages.get(page.parent_id) if page.parent_id else None
    while current is not None and current.id not in seen and len(names) < 5:
        seen.add(current.id)
        names.append(current.title)
        current = pages.get(current.parent_id) if current.parent_id else None
    return SEP.join([space, *reversed(names)])


def readable_pages(
    db: Session, access: DokuAccess
) -> tuple[dict[uuid.UUID, DokuPage], dict[int, str], list[SpaceStats]]:
    """Seiten, die die Person lesen darf, Namen der Arbeitsbereiche und Kennzahlen je Bereich."""
    visible: dict[uuid.UUID, DokuPage] = {}
    space_names: dict[int, str] = {}
    stats: list[SpaceStats] = []
    if access.space_ids:
        for space in db.scalars(select(DokuSpace).where(DokuSpace.id.in_(list(access.space_ids)))):
            space_names[space.id] = space.name
            pages = space_pages(db, space.id, content=True)
            resolver = RightsResolver(db, access, pages)
            own = [p for p in pages if LEVEL[resolver.role(p)] >= LEVEL[ROLE_READ]]
            visible.update({p.id: p for p in own})
            stats.append(
                SpaceStats(
                    id=space.id,
                    pages=len(own),
                    changed_at=max((p.updated_at for p in own), default=None),
                )
            )
    return visible, space_names, stats


def open_threads(db: Session, access: DokuAccess, ids: list[uuid.UUID]) -> list[DokuThread]:
    """Offene Kommentare auf diesen Seiten, die die Person begonnen oder beantwortet hat."""
    if not access.oid or not ids:
        return []
    involved = select(DokuComment.thread_id).where(DokuComment.author_oid == access.oid)
    return list(
        db.scalars(
            select(DokuThread).where(
                DokuThread.page_id.in_(ids),
                DokuThread.resolved_at.is_(None),
                or_(DokuThread.created_by_oid == access.oid, DokuThread.id.in_(involved)),
            )
        ).all()
    )


@router.get("/overview")
def overview(
    access: AccessDep,
    db: DbDep,
    changes: Annotated[Literal["alle", "ich", "andere"], Query()] = "alle",
    limit: Annotated[int, Query(ge=1, le=RECENT_MAX)] = 5,
) -> OverviewOut:
    name = access.name
    now = now_utc()
    visible, space_names, stats = readable_pages(db, access)
    all_pages = visible

    mentions: list[Mention] = []
    open_pages: list[str] = []
    open_count = 0
    if access.oid and visible:
        ids = list(visible)
        rows = db.execute(
            select(DokuComment, DokuThread.page_id)
            .join(DokuThread, DokuThread.id == DokuComment.thread_id)
            .where(
                DokuThread.page_id.in_(ids),
                DokuComment.mentions.contains([access.oid]),
                DokuComment.created_at >= now - timedelta(days=MENTION_DAYS),
            )
            .order_by(DokuComment.created_at.desc())
            .limit(MENTIONS_MAX)
        )
        for comment, page_id in rows:
            mentions.append(
                Mention(
                    page_id=page_id,
                    page_title=visible[page_id].title,
                    by=comment.author_name,
                    at=comment.created_at,
                )
            )
        threads = open_threads(db, access, ids)
        open_count = len(threads)
        for thread in threads:
            title = visible[thread.page_id].title
            if title not in open_pages:
                open_pages.append(title)

    task_count = 0
    task_pages: list[str] = []
    for page in visible.values():
        if name and name in (page.updated_by_name, page.created_by_name):
            count = open_tasks(page.content)
            if count:
                task_count += count
                task_pages.append(page.title)

    recent_all = sorted(visible.values(), key=lambda p: p.updated_at, reverse=True)
    if changes == "ich":
        recent_all = [p for p in recent_all if p.updated_by_name == name]
    elif changes == "andere":
        recent_all = [p for p in recent_all if p.updated_by_name != name]
    recent = [
        RecentPage(
            id=p.id,
            title=p.title,
            icon=p.icon,
            path=_path(p, all_pages, space_names.get(p.space_id, "")),
            by=p.updated_by_name or p.created_by_name,
            at=p.updated_at,
        )
        for p in recent_all[:limit]
    ]
    return OverviewOut(
        name=name,
        mentions=mentions,
        open_threads=PageCount(count=open_count, pages=open_pages[:PAGES_NAMED]),
        open_tasks=PageCount(count=task_count, pages=sorted(task_pages)[:PAGES_NAMED]),
        recent=recent,
        recent_total=len(recent_all),
        spaces=stats,
    )
