"""Aufgaben aus dem Regelwerk der FortiGates für die Startseite."""

from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.tasks import ENTRIES_MAX, TaskEntry, TaskItem, counted
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgRuleState, FgSnapshot
from werkbank.modules.monitoring.fortigate.rulestate import (
    DEVICE_ENTRY,
    assigned_rows,
    local_today,
    open_rows,
)

RULES_LINK = "/monitoring/fortigate/regelwerk/punkte"
# Ab so vielen Tagen vor der Frist steht die Aufgabe unter „Fristen“
DUE_SOON = timedelta(days=7)


def _names(db: Session, device_id: int) -> dict[str, str]:
    """Namen der Policies aus dem letzten Stand, ohne die ganze Konfiguration zu laden."""
    policies = db.scalar(
        select(FgSnapshot.data["policies"])
        .where(FgSnapshot.device_id == device_id)
        .order_by(FgSnapshot.taken_at.desc(), FgSnapshot.id.desc())
        .limit(1)
    )
    return {str(policy.get("id")): str(policy.get("name") or "") for policy in policies or []}


def _entries(db: Session, rows: list[FgRuleState]) -> tuple[TaskEntry, ...]:
    """Die zugewiesenen Policies mit Namen, das Fällige zuerst."""
    first = sorted(rows, key=lambda row: (row.due_on is None, row.due_on or date.max))
    first = first[:ENTRIES_MAX]
    ids = {row.device_id for row in first}
    devices = {row.id: row.name for row in db.scalars(select(FgDevice).where(FgDevice.id.in_(ids)))}
    names = {device_id: _names(db, device_id) for device_id in ids}
    out = []
    for row in first:
        name = names[row.device_id].get(str(row.policy_id)) or f"Nr. {row.policy_id}"
        out.append(
            TaskEntry(
                title="Gerät ans Regelwerk anpassen"
                if row.policy_id == DEVICE_ENTRY
                else f"Policy „{name}“ ans Regelwerk anpassen",
                link=f"{RULES_LINK}?stand=alle&zustaendig=ich"
                f"&auswahl={row.device_id}:{row.policy_id}",
                due=row.due_on,
                note=devices.get(row.device_id),
            )
        )
    return tuple(out)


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
                entries=_entries(db, mine),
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
