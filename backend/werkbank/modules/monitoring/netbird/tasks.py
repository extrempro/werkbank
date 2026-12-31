"""Aufgaben aus NetBird für die Startseite: Änderungen, die auf Bestätigung warten."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import TaskEntry, TaskItem, counted, first_entries
from werkbank.modules.monitoring.netbird.areas import confirm_scope
from werkbank.modules.monitoring.netbird.collector import latest_state
from werkbank.modules.monitoring.netbird.models import NbChange
from werkbank.modules.monitoring.netbird.notifications import CHANGES_LINK, change_link

MODULE_LABEL = "IT-Monitoring"


def _entry(change: NbChange) -> TaskEntry:
    kind = "Gruppe" if change.kind == "group" else "Policy"
    return TaskEntry(
        title=f"{kind} „{change.object_name}“: Änderung bestätigen",
        link=change_link(change.id),
        note=change.summary,
        badge="Kritisch" if change.critical else None,
    )


def netbird_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Offene Änderungen an Gruppen und Policies, die die Person bestätigen darf (Stufe
    „Bestätigen“ ohne Bereiche, sonst „Bestätigen“ im Bereich der Änderung)."""
    if not user.has_any_role(Role.NETBIRD_READER, Role.NETBIRD_APPROVER, Role.NETBIRD_ADMIN):
        return []
    state = latest_state(db)
    scope = confirm_scope(db, user, state.data if state else {})
    if scope is None:
        return []
    changes = [
        change
        for change in db.scalars(
            select(NbChange)
            .where(NbChange.status == "offen")
            .order_by(NbChange.critical.desc(), NbChange.detected_at.desc())
        )
        if scope.has_change(change)
    ]
    total = len(changes)
    critical = sum(1 for change in changes if change.critical)
    if not total:
        return []
    subtitle = "Gruppen und Policies"
    if critical:
        subtitle += f", davon {critical} kritisch"
    # Einzelheiten nur mit dem Recht der Seite dahinter, sonst bleibt es bei der Zahl
    entries = first_entries(map(_entry, changes)) if user.has_any_role(Role.NETBIRD_READER) else ()
    return [
        TaskItem(
            module=MODULE_LABEL,
            area="NetBird",
            title=counted(
                total, "Änderung in NetBird bestätigen", "Änderungen in NetBird bestätigen"
            ),
            subtitle=subtitle,
            link=CHANGES_LINK,
            count=total,
            group="dich",
            entries=entries,
        )
    ]
