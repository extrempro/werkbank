"""Sortieren und Gruppieren seitenweiser Listen (core/listing.py)."""

from dataclasses import dataclass
from datetime import date

from werkbank.core.listing import GroupCount, grouped, ordered


@dataclass
class Row:
    id: int
    name: str
    day: date | None
    group: str


ROWS = [
    Row(1, "beta", date(2026, 1, 2), "B"),
    Row(2, "Alpha", None, ""),
    Row(3, "gamma", date(2026, 1, 1), "A"),
    Row(4, "alpha", date(2026, 1, 2), "B"),
]
SORTS = {"name": lambda row: row.name, "tag": lambda row: row.day}
GROUPS = {"gruppe": lambda row: row.group}


def ids(rows: list[Row]) -> list[int]:
    return [row.id for row in rows]


def test_ordered_ignores_case_and_breaks_ties_by_id() -> None:
    assert ids(ordered(ROWS, "name-auf", SORTS, "name-auf", lambda row: row.id)) == [2, 4, 1, 3]
    assert ids(ordered(ROWS, "name-ab", SORTS, "name-auf", lambda row: row.id)) == [3, 1, 2, 4]


def test_empty_values_stay_last_in_both_directions() -> None:
    up = ordered(ROWS, "tag-auf", SORTS, "name-auf", lambda row: row.id)
    down = ordered(ROWS, "tag-ab", SORTS, "name-auf", lambda row: row.id)
    assert ids(up) == [3, 1, 4, 2]
    assert ids(down) == [1, 4, 3, 2]


def test_unknown_or_empty_sort_uses_default() -> None:
    expected = ids(ordered(ROWS, "name-auf", SORTS, "name-auf", lambda row: row.id))
    assert ids(ordered(ROWS, "", SORTS, "name-auf", lambda row: row.id)) == expected
    assert ids(ordered(ROWS, "gibtsnicht-ab", SORTS, "name-auf", lambda row: row.id)) == expected


def test_grouped_keeps_order_inside_groups_and_puts_without_last() -> None:
    rows = ordered(ROWS, "name-auf", SORTS, "name-auf", lambda row: row.id)
    together, counts = grouped(rows, "gruppe", GROUPS)
    assert ids(together) == [3, 4, 1, 2]
    assert counts == [
        GroupCount(key="A", count=1),
        GroupCount(key="B", count=2),
        GroupCount(key="", count=1),
    ]
    same, none = grouped(rows, "keine", GROUPS)
    assert same == rows and none == []
