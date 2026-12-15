"""Meine Aufgaben (spec.md 6.2): Module melden, was für die angemeldete Person zu tun ist.

Die Aufgaben werden bei jeder Abfrage aus dem aktuellen Stand der Module ermittelt und nicht
gespeichert. Eine Tabelle für einzeln zugewiesene Aufgaben kommt mit der Workflow-Engine.
"""

from collections.abc import Callable, Sequence
from dataclasses import dataclass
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


@dataclass(frozen=True)
class TaskItem:
    """Eine Aufgabe für Startseite und Aufgaben-Fenster. count: wie viele Dinge dahinter stehen.

    module ist der Bereich im Menü (``AREAS``), area der Unterbereich, falls es einen gibt.
    Der Titel sagt, was zu tun ist (Verb, Einzahl oder Mehrzahl nach count), die Unterzeile in
    einem Satz, warum oder wie. link führt genau zu den betroffenen Einträgen (mit Filter).
    group ordnet sie ein: „frist“ (ein echter Termin rückt näher oder ist vorbei), „dich“ (dir
    zugewiesen oder nur von dir zu bestätigen), „stapel“ (zum Abarbeiten). Fehler eines Systems
    sind keine Aufgabe, sondern Glocke und Hinweis auf der Seite.
    """

    module: str
    title: str
    link: str
    subtitle: str | None = None
    count: int = 1
    group: TaskGroup = "stapel"
    area: str | None = None


TaskProvider = Callable[[Session, CurrentUser, Settings], list[TaskItem]]

router = APIRouter(prefix="/api")


class TaskOut(BaseModel):
    module: str
    # Unterbereich, z. B. „Lizenzverwaltung“
    area: str | None = None
    title: str
    subtitle: str | None
    link: str
    count: int
    group: TaskGroup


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
            )
            for item in items
        ],
        total=sum(item.count for item in items),
    )
