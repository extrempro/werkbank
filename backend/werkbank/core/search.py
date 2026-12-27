"""Suche über alle Module (spec.md 6.10).

Jedes Modul meldet eine Funktion an, die zu einem Suchbegriff Treffer liefert. Die Funktion
prüft selbst, was die Person sehen darf; die Suche zeigt nie mehr als die Seiten des Moduls.
"""

import logging
from collections import Counter
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from typing import Annotated, Any

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel
from sqlalchemy import ColumnElement, and_, case, func, or_
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.deps import CurrentUserDep, DbDep, SettingsDep
from werkbank.core.sessions import CurrentUser

MIN_QUERY_LENGTH = 2
MAX_QUERY_LENGTH = 100
# So viele Treffer je Art gehen an die Oberfläche; gibt es mehr, sagt sie das dazu
MAX_PER_KIND = 50
# Einer mehr, damit auffällt, dass es weitere gibt
FETCH_PER_KIND = MAX_PER_KIND + 1
# Ab hier bleibt der Rest der Eingabe zusammen, damit die Abfrage nicht beliebig wächst
MAX_WORDS = 8


@dataclass(frozen=True)
class SearchHit:
    """Ein Treffer. kind: Art des Treffers als Text, z. B. „Einstellung“."""

    module: str
    kind: str
    title: str
    link: str
    subtitle: str | None = None


@dataclass(frozen=True)
class SearchContext:
    """Wer sucht was. Jedes Wort muss vorkommen, egal in welchem Feld und in welcher Reihenfolge."""

    db: Session
    user: CurrentUser
    settings: Settings
    text: str
    words: tuple[str, ...]

    def where(self, *fields: Any) -> ColumnElement[bool]:
        """Bedingung für die Datenbank; Platzhalter in den Wörtern zählen als Text."""
        return and_(
            *(
                or_(*(field.icontains(word, autoescape=True) for field in fields))
                for word in self.words
            )
        )

    def order(self, title: Any) -> ColumnElement[int]:
        """Reihenfolge nach dem Titel wie in ``rank``, damit die Grenze nicht den besten trifft."""
        return case(
            (func.lower(title) == func.lower(self.text), 0),
            (title.istartswith(self.text, autoescape=True), 1),
            (title.icontains(self.text, autoescape=True), 2),
            else_=3,
        )

    def found(self, parts: Iterable[str]) -> bool:
        """Dasselbe wie ``where`` für schon gelesene Werte."""
        values = [part.casefold() for part in parts]
        return all(any(word.casefold() in value for value in values) for word in self.words)

    def rank(self, title: str) -> int:
        """0: genau der Suchbegriff, 1: beginnt damit, 2: enthält ihn, 3: Treffer anderswo."""
        value, text = title.casefold(), self.text.casefold()
        if value == text:
            return 0
        return 1 if value.startswith(text) else 2 if text in value else 3


def search_context(db: Session, user: CurrentUser, settings: Settings, query: str) -> SearchContext:
    words = query.split(maxsplit=MAX_WORDS - 1)
    return SearchContext(db, user, settings, " ".join(query.split()), tuple(words))


SearchProvider = Callable[[SearchContext], list[SearchHit]]

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api")


class SearchHitOut(BaseModel):
    module: str
    kind: str
    title: str
    subtitle: str | None
    link: str


class SearchKind(BaseModel):
    module: str
    kind: str


class SearchOut(BaseModel):
    query: str
    hits: list[SearchHitOut]
    # Arten, von denen es mehr Treffer gibt als mitgeschickt
    more: list[SearchKind] = []
    # Ein Bereich hat nicht geantwortet; seine Treffer fehlen
    incomplete: bool = False


@router.get("/search")
def search(
    request: Request,
    user: CurrentUserDep,
    db: DbDep,
    settings: SettingsDep,
    q: Annotated[str, Query(min_length=MIN_QUERY_LENGTH, max_length=MAX_QUERY_LENGTH)],
) -> SearchOut:
    """Treffer aus allen Modulen, die die angemeldete Person nutzen darf."""
    # Das Nullzeichen lehnt die Datenbank ab
    query = q.replace("\x00", "").strip()
    if len(query) < MIN_QUERY_LENGTH:
        return SearchOut(query=query, hits=[])
    context = search_context(db, user, settings, query)
    providers: Sequence[SearchProvider] = getattr(request.app.state, "search_providers", ())
    counts: Counter[tuple[str, str]] = Counter()
    hits: list[SearchHitOut] = []
    incomplete = False
    for provider in providers:
        try:
            found = provider(context)
        except SQLAlchemyError:
            # Ein Fehler in einem Bereich soll nicht die ganze Suche kosten; die Seite sagt es dazu
            logger.exception("Suche in einem Bereich fehlgeschlagen")
            db.rollback()
            incomplete = True
            continue
        for hit in found:
            counts[hit.module, hit.kind] += 1
            if counts[hit.module, hit.kind] <= MAX_PER_KIND:
                hits.append(SearchHitOut(**vars(hit)))
    return SearchOut(
        query=query,
        hits=hits,
        incomplete=incomplete,
        more=[
            SearchKind(module=module, kind=kind)
            for (module, kind), count in counts.items()
            if count > MAX_PER_KIND
        ],
    )
