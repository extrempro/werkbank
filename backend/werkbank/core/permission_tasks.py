"""Aufgabe für die Verwaltung: neue Bereiche in den Berechtigungsprofilen einstellen."""

from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.permissions import AREA_BY_KEY
from werkbank.core.profiles import missing_areas
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import TaskItem, counted


def permission_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Seit dem letzten Speichern eines Profils ist ein Bereich dazugekommen."""
    if not user.has_any_role(Role.WERKBANK_ADMIN):
        return []
    missing = missing_areas(db)
    if not missing:
        return []
    names = ", ".join(AREA_BY_KEY[key].name for key in missing)
    return [
        TaskItem(
            module="Verwaltung",
            area="Berechtigungen",
            title=counted(
                len(missing),
                "Neuen Bereich in den Profilen festlegen",
                "Neue Bereiche in den Profilen festlegen",
            ),
            subtitle=f"Noch in keinem Profil: {names}",
            link="/verwaltung/berechtigungen?ansicht=profile",
            count=len(missing),
        )
    ]
