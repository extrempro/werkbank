"""Aufgaben des Moduls IT-Bestand für die Startseite."""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.tasks import TaskEntry, TaskItem, counted, first_entries
from werkbank.modules.inventory.entries import due_of, local_day, ready_tasks
from werkbank.modules.inventory.entries_api import EDIT as ENTRY_EDIT
from werkbank.modules.inventory.entries_api import allowed, visible_entries
from werkbank.modules.inventory.exits_api import EDIT, visible_exits
from werkbank.modules.inventory.models import InventoryCase, InventoryEntry, InventoryEntryTask
from werkbank.modules.inventory.sync import OPEN_STATES

MODULE_LABEL = "IT-Bestand"
CASES_LINK = "/bestand/vorgaenge"
EXITS_LINK = "/bestand/austritte"
ENTRIES_LINK = "/bestand/eintritte"


def exit_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Austritte, in denen für die Person etwas zu erledigen ist (jeder Bereich seinen Teil)."""
    if not any(user.has_any_role(*roles) for roles in EDIT.values()):
        return []
    count = sum(1 for row in visible_exits(db, user) if row.mine)
    if not count:
        return []
    return [
        TaskItem(
            module=MODULE_LABEL,
            area="Austritte",
            title=counted(count, "Austritt bearbeiten", "Austritte bearbeiten"),
            subtitle="Konto deaktiviert oder gelöscht, dein Bereich hat noch etwas offen",
            link=EXITS_LINK,
            count=count,
        )
    ]


def _entry_row(entry: InventoryEntry, late: list[InventoryEntryTask]) -> TaskEntry:
    """Ein Eintritt mit seiner dringendsten Aufgabe, ohne den Namen der neuen Person."""
    first = min(late, key=lambda task: (due_of(entry, task), task.id))
    more = len(late) - 1
    return TaskEntry(
        title=f"Eintritt zum {entry.first_day:%d.%m.%Y}: {first.title}",
        link=f"{ENTRIES_LINK}?auswahl={entry.id}",
        due=due_of(entry, first),
        note=f"und {counted(more, 'eine weitere Aufgabe', f'{more} weitere Aufgaben')}"
        if more
        else None,
    )


def entry_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Eintritte, in denen die Person jetzt etwas erledigen kann; Fälliges getrennt."""
    areas = allowed(user, ENTRY_EDIT)
    if not areas:
        return []
    today = local_day(now_utc())
    due: list[TaskEntry] = []
    later = 0
    for entry in visible_entries(db, user):
        ready = ready_tasks(entry, areas)
        late = [task for task in ready if due_of(entry, task) <= today]
        if late:
            due.append(_entry_row(entry, late))
        elif ready:
            later += 1
    items = []
    if due:
        items.append(
            TaskItem(
                module=MODULE_LABEL,
                area="Eintritte",
                title=counted(len(due), "Eintritt vorbereiten", "Eintritte vorbereiten"),
                subtitle="Eine Aufgabe deines Bereichs ist heute fällig oder überfällig",
                link=f"{ENTRIES_LINK}?ansicht=dein",
                count=len(due),
                group="frist",
                entries=first_entries(due),
            )
        )
    if later:
        items.append(
            TaskItem(
                module=MODULE_LABEL,
                area="Eintritte",
                title=counted(later, "Eintritt vorbereiten", "Eintritte vorbereiten"),
                subtitle="Neue Personen, dein Bereich hat noch etwas offen",
                link=f"{ENTRIES_LINK}?ansicht=dein",
                count=later,
            )
        )
    return items


def inventory_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Offene Vorgänge für die, die den Bestand pflegen."""
    if not user.has_any_role(Role.INVENTORY_EDITOR):
        return []
    open_cases = db.scalar(
        select(func.count()).select_from(InventoryCase).where(InventoryCase.status.in_(OPEN_STATES))
    )
    if not open_cases:
        return []
    return [
        TaskItem(
            module=MODULE_LABEL,
            area="Vorgänge",
            title=counted(open_cases, "Vorgang bearbeiten", "Vorgänge bearbeiten"),
            subtitle="Neue und angefangene Vorgänge",
            link=CASES_LINK,
            count=open_cases,
        )
    ]
