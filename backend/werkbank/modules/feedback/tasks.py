"""Aufgaben für Werkbank-Admins: neue Rückmeldungen sichten (Stand „neu“) und Antworten der
Person lesen (offen, letzte Antwort von ihr)."""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import TaskItem
from werkbank.modules.feedback.api import CLOSED
from werkbank.modules.feedback.models import SIDE_PERSON, FeedbackEntry, FeedbackReply


def feedback_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Je eine Aufgabe, solange es Rückmeldungen im Stand „neu“ bzw. offene mit einer Antwort der
    Person als letzter gibt; verschwindet mit dem Stand bzw. mit der Antwort der IT."""
    if not user.has_any_role(Role.WERKBANK_ADMIN):
        return []
    count = db.scalar(select(func.count()).where(FeedbackEntry.status == "neu")) or 0
    # Offene Rückmeldungen, deren letzte Antwort von der Person ist
    last = (
        select(FeedbackReply.entry_id, func.max(FeedbackReply.id).label("last_id"))
        .group_by(FeedbackReply.entry_id)
        .subquery()
    )
    answered = (
        db.scalar(
            select(func.count())
            .select_from(FeedbackEntry)
            .join(last, last.c.entry_id == FeedbackEntry.id)
            .join(FeedbackReply, FeedbackReply.id == last.c.last_id)
            .where(FeedbackEntry.status.not_in(CLOSED), FeedbackReply.side == SIDE_PERSON)
        )
        or 0
    )
    items: list[TaskItem] = []
    if count:
        items.append(
            TaskItem(
                module="Rückmeldungen",
                title="Neue Rückmeldungen sichten" if count > 1 else "Neue Rückmeldung sichten",
                subtitle="Stand setzen oder antworten",
                link="/verwaltung/rueckmeldungen",
                count=int(count),
            )
        )
    if answered:
        items.append(
            TaskItem(
                module="Rückmeldungen",
                title="Antworten auf Rückmeldungen lesen"
                if answered > 1
                else "Antwort auf eine Rückmeldung lesen",
                subtitle="Die Person hat geantwortet",
                link="/verwaltung/rueckmeldungen",
                count=int(answered),
            )
        )
    return items
