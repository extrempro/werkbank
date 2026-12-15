"""Aufgaben für Werkbank-Admins: neue Rückmeldungen sichten (Stand „neu“) und Antworten der
Person lesen (offen, letzte Antwort von ihr)."""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import TaskItem, counted
from werkbank.modules.feedback.api import answered_ids
from werkbank.modules.feedback.models import FeedbackEntry


def feedback_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Je eine Aufgabe, solange es Rückmeldungen im Stand „neu“ bzw. offene mit einer Antwort der
    Person als letzter gibt; verschwindet mit dem Stand bzw. mit der Antwort der IT."""
    if not user.has_any_role(Role.WERKBANK_ADMIN):
        return []
    count = db.scalar(select(func.count()).where(FeedbackEntry.status == "neu")) or 0
    answered = db.scalar(select(func.count()).select_from(answered_ids().subquery())) or 0
    items: list[TaskItem] = []
    if count:
        items.append(
            TaskItem(
                module="Verwaltung",
                area="Rückmeldungen",
                title=counted(count, "Neue Rückmeldung sichten", "Neue Rückmeldungen sichten"),
                subtitle="Stand setzen oder antworten",
                link="/verwaltung/rueckmeldungen?ansicht=neu",
                count=int(count),
            )
        )
    if answered:
        items.append(
            TaskItem(
                module="Verwaltung",
                area="Rückmeldungen",
                title=counted(
                    answered, "Antwort auf Rückmeldung lesen", "Antworten auf Rückmeldungen lesen"
                ),
                subtitle="Die Person hat geantwortet",
                link="/verwaltung/rueckmeldungen?ansicht=antwort",
                count=int(answered),
            )
        )
    return items
