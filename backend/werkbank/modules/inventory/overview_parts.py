"""Bausteine der Statistik: gewählter Standort und Pflegebereich, Karten und ihre Zahlen."""

from collections.abc import Callable, Iterable
from dataclasses import dataclass
from typing import Literal
from urllib.parse import urlencode

from pydantic import BaseModel

# Farbe eines Teils; „warn“ steht zusätzlich immer im Text
Tone = Literal["1", "2", "3", "4", "5", "rest", "warn"]
OWN_AREAS = "meine"


@dataclass(frozen=True)
class Scope:
    """Worauf die Seite eingegrenzt ist; None: alles."""

    site: int | None = None
    areas: frozenset[int] | None = None
    # Pflegebereich, wie er in der Adresse steht
    area_key: str = ""

    def at(self, site_id: int | None) -> bool:
        return self.site is None or site_id == self.site

    def cares(self, area_id: int | None) -> bool:
        return self.areas is None or area_id in self.areas

    def fits(self, site_id: int | None, area_id: int | None) -> bool:
        return self.at(site_id) and self.cares(area_id)

    def link(self, path: str, **params: str | int) -> str:
        """Liste, die Standort und Pflegebereich kennt; leere Angaben fallen weg"""
        return _url(path, {"standort": self.site, "bereich": self.area_key, **params})

    def site_link(self, path: str, **params: str | int) -> str:
        """Liste, die nur den Standort kennt"""
        return _url(path, {"standort": self.site, **params})


def _url(path: str, params: dict[str, str | int | None]) -> str:
    query = urlencode({key: value for key, value in params.items() if value not in (None, "")})
    return f"{path}?{query}" if query else path


class Part(BaseModel):
    """Teil der Gesamtzahl; zusammen ergeben sie den Balken."""

    label: str
    count: int
    tone: Tone
    link: str


class Fact(BaseModel):
    label: str
    count: float
    # „3 von 8“
    of: int | None = None
    unit: str = ""
    link: str
    warn: bool = False


class Card(BaseModel):
    key: str
    title: str
    total: int
    unit: str
    parts: list[Part]
    facts: list[Fact]


class Cell(BaseModel):
    count: int
    link: str


class SiteRow(BaseModel):
    name: str
    # In der Reihenfolge der Spalten
    cells: list[Cell]


class SiteTable(BaseModel):
    columns: list[str]
    rows: list[SiteRow]


@dataclass(frozen=True)
class Column:
    """Spalte „Je Standort“: zu jedem Eintrag seine Standorte (leer: ohne)"""

    title: str
    path: str
    sites: list[frozenset[int]]
    params: dict[str, str]

    @classmethod
    def of(cls, title: str, path: str, sites: Iterable[int | None], **params: str) -> Column:
        found = [frozenset() if site is None else frozenset({site}) for site in sites]
        return cls(title, path, found, params)


def count[T](rows: Iterable[T], test: Callable[[T], bool]) -> int:
    return sum(1 for row in rows if test(row))


def site_table(columns: list[Column], names: dict[int, str], scope: Scope) -> SiteTable:
    """Je Standort eine Zeile, am Ende „Ohne Standort“, wenn es dort etwas gibt."""

    def row(name: str, site_id: int) -> SiteRow:
        def here(sites: frozenset[int]) -> bool:
            return site_id in sites if site_id else not sites

        return SiteRow(
            name=name,
            cells=[
                Cell(
                    count=count(column.sites, here),
                    link=Scope(area_key=scope.area_key).link(
                        column.path, **column.params, standort=site_id or "ohne"
                    ),
                )
                for column in columns
            ],
        )

    shown = [(key, name) for key, name in names.items() if scope.at(key)]
    if scope.site is None:
        shown.append((0, "Ohne Standort"))
    rows = [row(name, key) for key, name in shown]
    filled = [one for one in rows if any(cell.count for cell in one.cells)]
    return SiteTable(columns=[column.title for column in columns], rows=filled)
