"""Suche in den Rückmeldungen: alle für Werkbank-Admins, sonst nur die eigenen."""

from sqlalchemy import String, func, select

from werkbank.core.roles import Role
from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.feedback.models import FeedbackEntry, FeedbackReply

MODULE = "Rückmeldungen"
TITLE_MAX = 80
KIND_TEXT = {"fehler": "Fehler", "idee": "Idee"}


def feedback_search(ctx: SearchContext) -> list[SearchHit]:
    admin = ctx.user.has_any_role(Role.WERKBANK_ADMIN)
    replies = (
        select(func.coalesce(func.string_agg(FeedbackReply.text, " "), "", type_=String))
        .where(FeedbackReply.entry_id == FeedbackEntry.id)
        .scalar_subquery()
    )
    fields = [FeedbackEntry.text, replies]
    query = select(FeedbackEntry)
    if admin:
        fields.append(FeedbackEntry.user_name)
    else:
        query = query.where(FeedbackEntry.user_id == ctx.user.user_id)
    rows = ctx.db.scalars(
        query.where(ctx.where(*fields)).order_by(FeedbackEntry.id.desc()).limit(FETCH_PER_KIND)
    )
    hits = []
    for row in rows:
        text = " ".join(row.text.split())
        parts = [KIND_TEXT.get(row.kind, row.kind), f"vom {row.created_at:%d.%m.%Y}"]
        if admin and row.user_name:
            parts.append(row.user_name)
        hits.append(
            SearchHit(
                module=MODULE,
                kind="Rückmeldung",
                title=text if len(text) <= TITLE_MAX else text[: TITLE_MAX - 1].rstrip() + "…",
                subtitle=" · ".join(parts),
                link=f"/verwaltung/rueckmeldungen/{row.id}" if admin else "/konto/rueckmeldungen",
            )
        )
    return hits
