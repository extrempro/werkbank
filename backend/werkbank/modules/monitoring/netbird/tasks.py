"""Aufgaben aus NetBird für die Startseite: Änderungen, die auf Bestätigung warten."""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import TaskItem
from werkbank.modules.monitoring.netbird.models import NbChange
from werkbank.modules.monitoring.netbird.notifications import CHANGES_LINK

MODULE_LABEL = "IT-Monitoring"


def netbird_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Offene Änderungen an Gruppen und Policies, nur für die Stufe „Bestätigen“."""
    if not user.has_any_role(Role.NETBIRD_APPROVER):
        return []
    row = db.execute(
        select(func.count(), func.count().filter(NbChange.critical.is_(True))).where(
            NbChange.status == "offen"
        )
    ).one()
    total, critical = int(row[0]), int(row[1])
    if not total:
        return []
    subtitle = "Gruppen und Policies"
    if critical:
        subtitle += f", davon {critical} kritisch"
    return [
        TaskItem(
            module=MODULE_LABEL,
            title="Änderungen in NetBird bestätigen",
            subtitle=subtitle,
            link=CHANGES_LINK,
            count=total,
            group="dich",
        )
    ]
