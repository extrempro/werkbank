"""Meine Aufgaben (spec.md 6.2): Module melden, was für die angemeldete Person zu tun ist.

Die Aufgaben werden bei jeder Abfrage aus dem aktuellen Stand der Module ermittelt und nicht
gespeichert. Eine Tabelle für einzeln zugewiesene Aufgaben kommt mit der Workflow-Engine.
"""

from collections.abc import Callable, Iterable, Sequence
from dataclasses import asdict, dataclass
from datetime import date
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.deps import CurrentUserDep, DbDep, SettingsDep
from werkbank.core.sessions import CurrentUser

TaskGroup = Literal["frist", "dich", "stapel"]

# Bereiche wie im Menü der Werkbank; jede Aufgabe gehört zu genau einem (docs/design.md,
# Abschnitt „Aufgaben“). Der Unterbereich (z. B. „Lizenzverwaltung“) steht in ``area``.
AREAS = (
    "Microsoft 365",
    "IT-Monitoring",
    "Tickets",
    "IT-Bestand",
    "Projekte",
    "Dokumentation",
    "IT-Budget",
    "Verwaltung",
)


def counted(count: int, one: str, many: str) -> str:
    """Titel in Einzahl oder Mehrzahl, je nach Zahl („Rechnung prüfen“ / „Rechnungen prüfen“)."""
    return one if count == 1 else many


# So viele Einträge nennt eine Aufgabe höchstens einzeln; der Rest steht in der Liste dahinter
ENTRIES_MAX = 20


@dataclass(frozen=True)
class TaskEntry:
    """Ein einzelner Eintrag hinter einer Aufgabe, für „Mit Frist“ und „Für dich“ (Startseite).

    Der Titel nennt den Eintrag und was zu tun ist; Namen von Personen setzt das Modul nicht
    ein (Betreff oder Titel aus dem Eintrag selbst können welche enthalten). due ist der Tag,
    an dem es fällig ist; note die Unterzeile; badge ein kurzes Kennzeichen (z. B. „Hoch“).
    """

    title: str
    link: str
    due: date | None = None
    note: str | None = None
    badge: str | None = None


def first_entries(entries: Iterable[TaskEntry]) -> tuple[TaskEntry, ...]:
    """Die ersten Einträge: Fälliges zuerst, ohne Frist in der gegebenen Reihenfolge danach."""
    ordered = sorted(entries, key=lambda entry: (entry.due is None, entry.due or date.max))
    return tuple(ordered[:ENTRIES_MAX])


@dataclass(frozen=True)
class TaskItem:
    """Eine Aufgabe für Startseite und Aufgaben-Fenster. count: wie viele Dinge dahinter stehen.

    module ist der Bereich im Menü (``AREAS``), area der Unterbereich, falls es einen gibt.
    Der Titel sagt, was zu tun ist (Verb, Einzahl oder Mehrzahl nach count), die Unterzeile in
    einem Satz, warum oder wie. link führt genau zu den betroffenen Einträgen (mit Filter).
    group ordnet sie ein: „frist“ (ein echter Termin rückt näher oder ist vorbei), „dich“ (dir
    zugewiesen oder nur von dir zu bestätigen), „stapel“ (zum Abarbeiten). Fehler eines Systems
    sind keine Aufgabe, sondern Glocke und Hinweis auf der Seite.
    entries nennt die Dinge dahinter einzeln („frist“ und „dich“), höchstens ``ENTRIES_MAX`` und
    nur, was die Person auch in der Liste sieht.
    """

    module: str
    title: str
    link: str
    subtitle: str | None = None
    count: int = 1
    group: TaskGroup = "stapel"
    area: str | None = None
    entries: tuple[TaskEntry, ...] = ()


TaskProvider = Callable[[Session, CurrentUser, Settings], list[TaskItem]]

router = APIRouter(prefix="/api")


class TaskEntryOut(BaseModel):
    title: str
    link: str
    due: date | None
    note: str | None
    badge: str | None


class TaskOut(BaseModel):
    module: str
    # Unterbereich, z. B. „Lizenzverwaltung“
    area: str | None = None
    title: str
    subtitle: str | None
    link: str
    count: int
    group: TaskGroup
    # Die Einträge einzeln (höchstens ENTRIES_MAX); leer: nur die Zahl
    entries: list[TaskEntryOut]


class TasksOut(BaseModel):
    tasks: list[TaskOut]
    total: int


@router.get("/tasks")
def list_tasks(
    request: Request, user: CurrentUserDep, db: DbDep, settings: SettingsDep
) -> TasksOut:
    """Aufgaben der angemeldeten Person aus allen Modulen."""
    providers: Sequence[TaskProvider] = getattr(request.app.state, "task_providers", ())
    items = [item for provider in providers for item in provider(db, user, settings)]
    return TasksOut(
        tasks=[
            TaskOut(
                module=item.module,
                area=item.area,
                title=item.title,
                subtitle=item.subtitle,
                link=item.link,
                count=item.count,
                group=item.group,
                entries=[TaskEntryOut(**asdict(entry)) for entry in item.entries],
            )
            for item in items
        ],
        total=sum(item.count for item in items),
    )
