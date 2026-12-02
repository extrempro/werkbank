"""Sortieren und Gruppieren für seitenweise Listen (design.md „Sortieren und Gruppieren“).

Die Liste liegt beim Server ganz vor (Filter und Suche schon angewandt). Er sortiert sie,
legt bei Gruppierung gleiche Gruppen zusammen und schneidet dann die Seite heraus. So
stimmen Reihenfolge und Gruppen auch über „Weitere anzeigen“ hinweg.

Anfrage wie in der Adresse der Oberfläche: ``sort=<schluessel>-auf|ab``, ``group=<schluessel>``.
Leere Werte stehen immer am Ende, egal in welcher Richtung.
"""

from collections import Counter
from collections.abc import Callable, Sequence
from typing import Annotated, Any

from fastapi import Query
from pydantic import BaseModel

SortQuery = Annotated[str, Query(max_length=60, pattern=r"^([a-z_]+-(auf|ab))?$")]
GroupQuery = Annotated[str, Query(max_length=40, pattern=r"^[a-z_]*$")]


class GroupCount(BaseModel):
    """Eine Gruppe der ganzen Trefferliste: Wert des Merkmals (leer: ohne) und Anzahl."""

    key: str
    count: int


def _empty(value: Any) -> bool:
    return value is None or value == ""


def _norm(value: Any) -> Any:
    return value.casefold() if isinstance(value, str) else value


def ordered[T](
    rows: Sequence[T],
    sort: str,
    sorts: dict[str, Callable[[T], Any]],
    default: str,
    tie: Callable[[T], Any],
) -> list[T]:
    """Sortiert stabil nach ``sort`` (unbekannt: ``default``), bei Gleichstand nach ``tie``."""
    key, _, way = (sort or default).rpartition("-")
    if key not in sorts:
        key, _, way = default.rpartition("-")
    value = sorts[key]
    base = sorted(rows, key=tie)
    present = [row for row in base if not _empty(value(row))]
    missing = [row for row in base if _empty(value(row))]
    present.sort(key=lambda row: _norm(value(row)), reverse=way == "ab")
    return present + missing


def grouped[T](
    rows: list[T], group: str, groups: dict[str, Callable[[T], str]]
) -> tuple[list[T], list[GroupCount]]:
    """Legt gleiche Gruppen zusammen (Reihenfolge nach Name, „ohne“ zuletzt), Zahl je Gruppe."""
    label = groups.get(group)
    if label is None:
        return rows, []
    counts = Counter(label(row) or "" for row in rows)
    names = sorted((name for name in counts if name), key=str.casefold)
    if "" in counts:
        names.append("")
    rank = {name: index for index, name in enumerate(names)}
    rows = sorted(rows, key=lambda row: rank[label(row) or ""])
    return rows, [GroupCount(key=name, count=counts[name]) for name in names]
