"""Aufgaben des Bereichs Evergreen für die Startseite (nur Bearbeiter)."""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import TaskItem, counted
from werkbank.modules.evergreen.models import SOFTWARE, EntryStatus, EvEntry
from werkbank.modules.evergreen.service import EDITOR_ROLES, info_filter


def evergreen_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Je Software: wie viele neue Einträge noch gesichtet werden müssen. Reine Info-Meldungen
    zählen nicht mit, wie in der Liste mit der Vorgabe „Reine Info-Meldungen ausblenden“."""
    if not user.has_any_role(*EDITOR_ROLES):
        return []
    rows = db.execute(
        info_filter(select(EvEntry.software, func.count()))
        .where(EvEntry.status == EntryStatus.NEW)
        .group_by(EvEntry.software)
    ).all()
    return [
        TaskItem(
            module="Microsoft 365",
            area="Nachrichtencenter",
            title=counted(
                int(count),
                f"Neuerung in {SOFTWARE.get(software, software)} sichten",
                f"Neuerungen in {SOFTWARE.get(software, software)} sichten",
            ),
            subtitle="Notiz anfügen oder abschließen",
            link="/m365/neuerungen?ansicht=neu",
            count=int(count),
        )
        for software, count in sorted(rows)
        if count
    ]
