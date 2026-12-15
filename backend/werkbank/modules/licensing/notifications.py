"""Glocke und Aufgaben der Lizenzverwaltung: neue Abweichungen zwischen Plan und Entra."""

from collections.abc import Iterable
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.notifications import Event
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import TaskItem, counted
from werkbank.modules.licensing.deviations import compute
from werkbank.modules.licensing.models import LicDeviationSeen

ABGLEICH_LINK = "/m365/lizenzverwaltung/abgleich"
MODULE_LABEL = "Lizenzverwaltung"


def licensing_notifications(db: Session, settings: Settings, now: datetime) -> Iterable[Event]:
    """Je neue Abweichung (nicht aus dem Ausgangsstand) eine Meldung, nur einmal."""
    fresh = set(
        db.scalars(select(LicDeviationSeen.key).where(LicDeviationSeen.baseline.is_(False)))
    )
    if not fresh:
        return
    for item in compute(db):
        if item.key in fresh:
            yield Event(
                kind="lizenzen.abweichung",
                key=item.key,
                title=f"Lizenzen: {item.title}: {item.subject}",
                link=ABGLEICH_LINK,
            )


def licensing_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Offene Warnungen des Abgleichs für den Lizenz-Verwalter."""
    if not user.has_any_role(Role.LICENSE_MANAGER):
        return []
    warnings = [item for item in compute(db) if item.level == "warnung"]
    if not warnings:
        return []
    return [
        TaskItem(
            module="Microsoft 365",
            area=MODULE_LABEL,
            title=counted(len(warnings), "Lizenz-Abweichung prüfen", "Lizenz-Abweichungen prüfen"),
            subtitle="Plan und Lizenzgruppen in Entra passen nicht zusammen",
            link=ABGLEICH_LINK,
            count=len(warnings),
        )
    ]
