"""Suche in den Zuständigkeiten: Laufwerke, Teams und Software mit ihren Personen und Rollen."""

from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.responsibilities.api import _subjects
from werkbank.modules.responsibilities.service import KIND_LABELS, can_read

MODULE = "Zuständigkeiten"
NAMES_MAX = 3


def responsibilities_search(ctx: SearchContext) -> list[SearchHit]:
    """Gegenstände nach Name, Beschreibung, Rolle und zuständiger Person."""
    if not can_read(ctx.user):
        return []
    rows = []
    for _, subject in _subjects(ctx.db, ctx.user):
        people = [person.name or person.position_label for person in subject.people]
        fields = [subject.title, subject.detail, KIND_LABELS.get(subject.kind, subject.kind)]
        for person in subject.people:
            fields += [person.name, person.position_label, person.role, person.partner_name]
        fields += [owner.name for owner in subject.owners]
        if ctx.found(fields):
            names = [name for name in dict.fromkeys(people) if name]
            more = f" + {len(names) - NAMES_MAX} weitere" if len(names) > NAMES_MAX else ""
            rows.append((subject, ", ".join(names[:NAMES_MAX]) + more))
    rows.sort(key=lambda row: (ctx.rank(row[0].title), row[0].title.casefold(), row[0].id))
    return [
        SearchHit(
            module=MODULE,
            kind="Zuständigkeit",
            title=subject.title,
            subtitle=" · ".join(
                part for part in (KIND_LABELS.get(subject.kind, subject.kind), names) if part
            ),
            link=f"/bestand/zustaendigkeiten?auswahl={subject.id}",
        )
        for subject, names in rows[:FETCH_PER_KIND]
    ]
