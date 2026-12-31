"""Stand der Systeme (spec.md 6.2a): Module melden, wie es den angebundenen Systemen geht.

Gelesen wird nur, was die Abrufe schon in der Werkbank gespeichert haben, nie live. Jedes Modul
prüft selbst Rolle und Bereich und meldet nichts, wenn die Person die zugehörige Seite nicht
öffnen darf oder das System nicht eingerichtet ist. Ein Fehler eines Systems ist keine Aufgabe.
"""

import logging
from collections.abc import Callable, Sequence
from dataclasses import asdict, dataclass
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.deps import CurrentUserDep, DbDep, SettingsDep
from werkbank.core.sessions import CurrentUser

# „bad“ gestört, „todo“ ansehen, „ok“ ohne Befund
SystemState = Literal["bad", "todo", "ok"]
ORDER: dict[SystemState, int] = {"bad": 0, "todo": 1, "ok": 2}
FINE = "in Ordnung"


@dataclass(frozen=True)
class Outage:
    """Eine laufende Störung für den Hinweis ganz oben auf der Startseite."""

    title: str
    link: str
    since: datetime | None = None


@dataclass(frozen=True)
class SystemItem:
    """Ein System: Name, Zustand in zwei, drei Wörtern, dazu ein kurzer Satz und der Stand."""

    name: str
    link: str
    state: SystemState = "ok"
    text: str = FINE
    note: str | None = None
    # Stand der Daten
    at: datetime | None = None
    outages: tuple[Outage, ...] = ()


SystemProvider = Callable[[Session, CurrentUser, Settings], list[SystemItem]]

router = APIRouter(prefix="/api/start")
logger = logging.getLogger(__name__)


class OutageOut(BaseModel):
    title: str
    link: str
    since: datetime | None


class SystemOut(BaseModel):
    name: str
    link: str
    state: SystemState
    text: str
    note: str | None
    at: datetime | None
    outages: list[OutageOut]


class SystemsOut(BaseModel):
    systems: list[SystemOut]
    # Ein System ließ sich nicht auswerten und fehlt: Die Startseite sagt das dazu
    incomplete: bool


@router.get("/systems")
def list_systems(
    request: Request, user: CurrentUserDep, db: DbDep, settings: SettingsDep
) -> SystemsOut:
    """Die Systeme, die die Person sehen darf, das Schlimmste zuerst."""
    providers: Sequence[SystemProvider] = getattr(request.app.state, "system_providers", ())
    items: list[SystemItem] = []
    incomplete = False
    for provider in providers:
        try:
            items += provider(db, user, settings)
        except Exception as error:
            # Ein unerwarteter Stand bei einem System darf die übrigen nicht verdecken
            db.rollback()
            incomplete = True
            logger.warning(
                "Stand der Systeme: %s fehlgeschlagen (%s)",
                getattr(provider, "__name__", "?"),
                type(error).__name__,
            )
    items.sort(key=lambda item: ORDER[item.state])
    return SystemsOut(systems=[SystemOut(**asdict(item)) for item in items], incomplete=incomplete)
