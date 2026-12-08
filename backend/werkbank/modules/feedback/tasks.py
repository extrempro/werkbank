"""Aufgabe für Werkbank-Admins: neue Rückmeldungen sichten (Stand „neu“)."""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import TaskItem
from werkbank.modules.feedback.models import FeedbackEntry


def feedback_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Solange Rückmeldungen den Stand „neu“ haben; verschwindet, sobald der Stand wechselt."""
    if not user.has_any_role(Role.WERKBANK_ADMIN):
        return []
    count = db.scalar(select(func.count()).where(FeedbackEntry.status == "neu")) or 0
    if not count:
        return []
    return [
        TaskItem(
            module="Rückmeldungen",
            title="Neue Rückmeldungen sichten" if count > 1 else "Neue Rückmeldung sichten",
            subtitle="Stand setzen oder antworten",
            link="/verwaltung/rueckmeldungen",
            count=int(count),
        )
    ]
