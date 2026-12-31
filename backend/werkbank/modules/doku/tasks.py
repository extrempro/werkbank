"""Aufgaben aus der Dokumentation für die Startseite: offene Kommentare mit Beteiligung."""

from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import TaskEntry, TaskItem, counted, first_entries
from werkbank.modules.doku.access import load_access
from werkbank.modules.doku.overview_api import open_threads, readable_pages

MODULE_LABEL = "Dokumentation"
DOKU_LINK = "/doku#offene-kommentare"


def doku_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Nur Kommentare auf Seiten, die die Person lesen darf."""
    access = load_access(db, user)
    if not access.oid or not access.space_ids:
        return []
    visible, _, _ = readable_pages(db, access)
    threads = open_threads(db, access, list(visible))
    if not threads:
        return []
    pages = len({thread.page_id for thread in threads})
    threads.sort(key=lambda thread: thread.created_at, reverse=True)
    return [
        TaskItem(
            module=MODULE_LABEL,
            title=counted(len(threads), "Kommentar beantworten", "Kommentare beantworten"),
            subtitle="Offen, und du bist beteiligt: "
            + ("auf einer Seite" if pages == 1 else f"auf {pages} Seiten"),
            link=DOKU_LINK,
            count=len(threads),
            group="dich",
            entries=first_entries(
                TaskEntry(
                    title=f"Kommentar auf „{visible[thread.page_id].title}“ beantworten",
                    link=f"/doku/seite/{thread.page_id}?kommentar={thread.id}",
                )
                for thread in threads
            ),
        )
    ]
