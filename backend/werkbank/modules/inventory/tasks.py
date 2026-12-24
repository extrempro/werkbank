"""Aufgaben des Moduls IT-Bestand für die Startseite."""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import TaskItem, counted
from werkbank.modules.inventory.exits_api import EDIT, visible_exits
from werkbank.modules.inventory.models import InventoryCase
from werkbank.modules.inventory.sync import OPEN_STATES

MODULE_LABEL = "IT-Bestand"
CASES_LINK = "/bestand/vorgaenge"


EXITS_LINK = "/bestand/austritte"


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
