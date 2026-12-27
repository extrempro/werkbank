"""Aufgaben aus dem Regelwerk der FortiGates für die Startseite."""

from datetime import timedelta

from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.tasks import TaskItem, counted
from werkbank.modules.monitoring.fortigate.rulestate import assigned_rows, local_today, open_rows

RULES_LINK = "/monitoring/fortigate/regelwerk/punkte"
# Ab so vielen Tagen vor der Frist steht die Aufgabe unter „Fristen“
DUE_SOON = timedelta(days=7)


def fortigate_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Mir zugewiesene Policies und, für Bearbeitende, neue ohne Zuständige."""
    if not user.has_any_role(Role.FORTIGATE_READER):
        return []
    now = now_utc()
    out: list[TaskItem] = []
    mine = assigned_rows(db, now, user.user_id)
    if mine:
        dates = [row.due_on for row in mine if row.due_on is not None]
        first = min(dates, default=None)
        soon = first is not None and first <= local_today(now) + DUE_SOON
        out.append(
            TaskItem(
                module="IT-Monitoring",
                area="FortiGate",
                title=counted(
                    len(mine), "Policy ans Regelwerk anpassen", "Policies ans Regelwerk anpassen"
                ),
                subtitle=f"Dir zugewiesen, nächste Frist {first:%d.%m.%Y}"
                if first
                else "Dir zugewiesen",
                link=f"{RULES_LINK}?stand=alle&zustaendig=ich",
                count=len(mine),
                group="frist" if soon else "dich",
            )
        )
    if user.has_any_role(Role.FORTIGATE_EDITOR):
        free = [row for row in open_rows(db, now) if row.owner_id is None]
        if free:
            out.append(
                TaskItem(
                    module="IT-Monitoring",
                    area="FortiGate",
                    title=counted(
                        len(free),
                        "Policy gegen das Regelwerk klären",
                        "Policies gegen das Regelwerk klären",
                    ),
                    subtitle="Neu, geändert oder Review fällig, noch ohne Zuständige",
                    link=f"{RULES_LINK}?zustaendig=niemand",
                    count=len(free),
                )
            )
    return out
