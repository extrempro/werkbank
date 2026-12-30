"""Statistik im IT-Bestand, Reiter „Geräte im Detail“: Auswertungen zum Nachschlagen.

Gezählt werden aktive Geräte (ausgemusterte nur unter „Ausmusterungen je Jahr“). Filter:
Hersteller, Art, Standort und Abteilung (jeweils 0 = ohne). Die Zahlen entstehen bei jedem Aufruf
aus dem aktuellen Bestand. Überblick und Planung stehen in overview.py und overview_planning.py.
"""

from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import date
from functools import cached_property
from typing import Annotated, Literal

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.modules.inventory.age import start_of
from werkbank.modules.inventory.api import STATUS_ACTIVE, STATUS_RETIRED, Reader
from werkbank.modules.inventory.hardware_usage import usages
from werkbank.modules.inventory.loans import local_today
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryHardware,
    InventoryKind,
    InventoryLoan,
    InventoryLoanItem,
    InventoryMaker,
    InventoryModel,
    InventoryPosition,
    InventorySite,
    InventoryWorkplacePosition,
)
from werkbank.modules.inventory.overview import overview, planning
from werkbank.modules.inventory.places import site_of_room

router = APIRouter(prefix="/api/inventory")
router.add_api_route("/overview", overview)
router.add_api_route("/planning", planning)

# Lange Listen enden mit „Andere“
TOP_OS = 10
NO_MAKER = "Ohne Hersteller"
NO_KIND = "Ohne Art"
NO_SITE = "Ohne Standort"
NO_DEPARTMENT = "Ohne Abteilung"
OTHER = "Andere"
UNKNOWN_AGE = "unbekannt"
AGE_LABELS = [
    "unter 1 Jahr",
    "1 bis 2 Jahre",
    "2 bis 3 Jahre",
    "3 bis 4 Jahre",
    "4 bis 5 Jahre",
    "5 bis 6 Jahre",
    "6 Jahre und älter",
]
MONTH_NAMES = (
    "Jan",
    "Feb",
    "Mär",
    "Apr",
    "Mai",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Okt",
    "Nov",
    "Dez",
)
# Betriebssysteme ohne Sicherheitsupdates des Herstellers (Anfang des Namens)
UNSUPPORTED_OS = ("Windows 7", "Windows 8", "Windows 10", "Windows Server 2012")
FilterKey = Literal["maker", "kind", "site", "department"]


class Count(BaseModel):
    label: str
    count: int
    # Wert für den Filter, wenn ein Klick auf den Balken die Seite filtert
    value: int | None = None
    # Hervorheben (z. B. Betriebssystem ohne Support); immer zusätzlich im Text
    warn: bool = False


class Chart(BaseModel):
    key: str
    title: str
    items: list[Count]
    # Klick auf einen Balken setzt diesen Filter
    filter: FilterKey | None = None
    note: str = ""
    # Einheit der Zahlen, z. B. „Geräte“ oder „Verleihe“
    unit: str = "Geräte"


class Option(BaseModel):
    # ID; 0 = ohne
    id: int
    name: str
    count: int


class StatisticsOut(BaseModel):
    makers: list[Option]
    kinds: list[Option]
    departments: list[Option]
    # Geräte, die zu den Filtern passen
    total: int
    charts: list[Chart]


def age_label(start: date | None, today: date) -> str:
    if start is None or start > today:
        return UNKNOWN_AGE
    years = today.year - start.year - ((today.month, today.day) < (start.month, start.day))
    return AGE_LABELS[min(years, len(AGE_LABELS) - 1)]


def unsupported_os(name: str) -> bool:
    return any(name == prefix or name.startswith(prefix + " ") for prefix in UNSUPPORTED_OS)


def fold(counter: Counter[str], top: int) -> list[Count]:
    """Die größten ``top`` Einträge, der Rest als „Andere“."""
    ranked_items = sorted(counter.items(), key=lambda item: (-item[1], item[0].casefold()))
    items = [Count(label=label, count=count) for label, count in ranked_items[:top]]
    rest = sum(count for _, count in ranked_items[top:])
    if rest:
        items.append(Count(label=OTHER, count=rest))
    return items


def _with_ids(counter: Counter[int], names: dict[int, str], empty: str) -> list[Count]:
    """Zählung nach ID mit Namen; ID 0 steht für „ohne“ und kommt ans Ende."""
    items = [
        Count(label=names.get(key, empty) if key else empty, count=count, value=key)
        for key, count in counter.items()
    ]
    return sorted(items, key=lambda item: (item.value == 0, -item.count, item.label.casefold()))


@dataclass(frozen=True)
class Filters:
    """Gewählte Filter der Seite; None = nicht gefiltert, 0 = ohne."""

    maker: int | None
    kind: int | None
    site: int | None
    department: int | None

    @property
    def active(self) -> bool:
        return any(
            value is not None for value in (self.maker, self.kind, self.site, self.department)
        )


@dataclass
class Stock:
    """Der Bestand mit allem, was die Auswertungen nachschlagen; einmal je Aufruf geladen."""

    filters: Filters
    # Alle Geräte, auch ausgemusterte und ungefiltert
    hardware: list[InventoryHardware]
    kinds: dict[int, InventoryKind]
    # Modell → Name und Hersteller
    models: dict[int, tuple[str, int]]
    maker_names: dict[int, str]
    site_names: dict[int, str]
    department_names: dict[int, str]
    # Gerät → Standort seines Raums, wie in der Liste der Hardware
    site_of_device: dict[int, int]
    positions: dict[int, InventoryPosition]
    departments_of_workplace: dict[int, set[int]]
    loans: dict[int, InventoryLoan]

    @cached_property
    def kind_names(self) -> dict[int, str]:
        return {key: row.name for key, row in self.kinds.items()}

    @cached_property
    def in_use(self) -> list[InventoryHardware]:
        """Aktive Geräte, ungefiltert."""
        return [row for row in self.hardware if row.status == STATUS_ACTIVE]

    @cached_property
    def shown(self) -> list[InventoryHardware]:
        """Aktive Geräte, die zu den Filtern passen."""
        return [row for row in self.in_use if self.matches(row)]

    def maker_of(self, row: InventoryHardware) -> int:
        return (self.models.get(row.model_id, (None, None))[1] or 0) if row.model_id else 0

    def site_of(self, row: InventoryHardware) -> int:
        """Standort des Raums, in dem das Gerät ist, auch über Arbeitsplatz oder Stelle."""
        return self.site_of_device.get(row.id, 0)

    def departments_of(self, row: InventoryHardware) -> set[int]:
        """Mehrere, wenn sich Stellen verschiedener Abteilungen den Arbeitsplatz teilen."""
        if row.position_id is not None:
            return {self.department_of_position(row.position_id)}
        if row.workplace_id is not None:
            return self.departments_of_workplace.get(row.workplace_id, {0})
        return {0}

    def department_of_position(self, position_id: int) -> int:
        position = self.positions.get(position_id)
        return (position.department_id or 0) if position else 0

    def matches(self, row: InventoryHardware, skip: FilterKey | None = None) -> bool:
        """Ob das Gerät zu den Filtern passt; ``skip`` lässt einen davon außer Acht."""
        chosen = self.filters
        return (
            (skip == "maker" or chosen.maker is None or self.maker_of(row) == chosen.maker)
            and (skip == "kind" or chosen.kind is None or row.kind_id == chosen.kind)
            and (skip == "site" or chosen.site is None or self.site_of(row) == chosen.site)
            and (
                skip == "department"
                or chosen.department is None
                or chosen.department in self.departments_of(row)
            )
        )


def _load_stock(db: Session, filters: Filters) -> Stock:
    hardware = list(db.scalars(select(InventoryHardware)))
    sites = site_of_room(db)
    stock = Stock(
        filters=filters,
        hardware=hardware,
        kinds={row.id: row for row in db.scalars(select(InventoryKind)).all()},
        models={
            row.id: (row.name, row.maker_id) for row in db.scalars(select(InventoryModel)).all()
        },
        maker_names=dict(db.execute(select(InventoryMaker.id, InventoryMaker.name)).all()),
        site_names=dict(db.execute(select(InventorySite.id, InventorySite.name)).all()),
        department_names=dict(
            db.execute(select(InventoryDepartment.id, InventoryDepartment.name)).all()
        ),
        site_of_device={
            key: sites[usage.room_id]
            for key, usage in usages(db, hardware).items()
            if usage.room_id in sites
        },
        positions={row.id: row for row in db.scalars(select(InventoryPosition)).all()},
        departments_of_workplace={},
        loans={loan.id: loan for loan in db.scalars(select(InventoryLoan)).all()},
    )
    for workplace_id, position_id in db.execute(
        select(InventoryWorkplacePosition.workplace_id, InventoryWorkplacePosition.position_id)
    ):
        stock.departments_of_workplace.setdefault(workplace_id, set()).add(
            stock.department_of_position(position_id)
        )
    return stock


def _options(
    stock: Stock,
    skip: FilterKey,
    key_of: Callable[[InventoryHardware], Iterable[int]],
    names: dict[int, str],
    empty: str,
) -> list[Option]:
    """Auswahl eines Filters; gezählt wird unter den übrigen Filtern."""
    counter: Counter[int] = Counter()
    for row in stock.in_use:
        if stock.matches(row, skip):
            counter.update(key_of(row))
    return [
        Option(id=item.value or 0, name=item.label, count=item.count)
        for item in _with_ids(counter, names, empty)
    ]


def _in_order(counter: Counter[str], labels: Iterable[str]) -> list[Count]:
    """Zählung in fester Reihenfolge, ohne leere Einträge."""
    return [Count(label=label, count=counter[label]) for label in labels if counter[label]]


# --- Auswertungen -------------------------------------------------------------------------------


def _os_name(row: InventoryHardware) -> str:
    name = (row.ninja_facts or {}).get("os") if row.ninja_id is not None else None
    return name if isinstance(name, str) and name else "Ohne Angabe"


def _last_months(today: date, count: int) -> list[date]:
    """Die ersten Tage der letzten ``count`` Monate, der laufende zuletzt."""
    months = []
    for back in range(count - 1, -1, -1):
        year, month = divmod(today.year * 12 + today.month - 1 - back, 12)
        months.append(date(year, month + 1, 1))
    return months


def _shown_loans(stock: Stock, items: list[tuple[int, int]]) -> list[InventoryLoan]:
    """Verleihe mit mindestens einem Gerät aus der Auswahl (auch ausgemusterte Geräte)."""
    if not stock.filters.active:
        return list(stock.loans.values())
    wanted = {row.id for row in stock.hardware if stock.matches(row)}
    loan_ids = {loan_id for loan_id, hardware_id in items if hardware_id in wanted}
    return [loan for loan in stock.loans.values() if loan.id in loan_ids]


def _loans_chart(db: Session, stock: Stock, today: date) -> Chart:
    """Neue Verleihe je Monat, auch Monate ohne einen."""
    items = [
        (loan_id, hardware_id)
        for loan_id, hardware_id in db.execute(
            select(InventoryLoanItem.loan_id, InventoryLoanItem.hardware_id)
        )
    ]
    per_month = Counter(f"{loan.issued_on:%Y-%m}" for loan in _shown_loans(stock, items))
    return Chart(
        key="monate",
        title="Neue Verleihe je Monat",
        unit="Verleihe",
        items=[
            Count(
                label=f"{MONTH_NAMES[month.month - 1]} {month.year}",
                count=per_month[f"{month:%Y-%m}"],
            )
            for month in _last_months(today, 12)
        ],
    )


def _retired_chart(stock: Stock) -> Chart:
    per_year = Counter(
        str(row.retired_on.year)
        for row in stock.hardware
        if row.status == STATUS_RETIRED and row.retired_on is not None and stock.matches(row)
    )
    return Chart(
        key="jahr",
        title="Ausmusterungen je Jahr",
        items=_in_order(per_year, sorted(per_year)),
    )


def _device_charts(stock: Stock, today: date) -> list[Chart]:
    by_kind = Counter(row.kind_id for row in stock.shown)
    by_site = Counter(stock.site_of(row) for row in stock.shown)
    by_age = Counter(age_label(start_of(row), today) for row in stock.shown)
    by_os = Counter(_os_name(row) for row in stock.shown)
    return [
        Chart(
            key="art",
            title="Geräte je Art",
            filter="kind",
            items=_with_ids(by_kind, stock.kind_names, NO_KIND),
        ),
        Chart(
            key="standort",
            title="Geräte je Standort",
            filter="site",
            items=_with_ids(by_site, stock.site_names, NO_SITE),
            note="Standort des Raums, auch über Arbeitsplatz oder Stelle.",
        ),
        Chart(
            key="alter",
            title="Alter der Geräte",
            items=_in_order(by_age, [*AGE_LABELS, UNKNOWN_AGE]),
            note="Grundlage: Anschaffungsdatum, sonst Baujahr aus NinjaOne.",
        ),
        Chart(
            key="os",
            title="Betriebssystem (NinjaOne)",
            items=[
                item.model_copy(update={"warn": unsupported_os(item.label)})
                for item in fold(by_os, TOP_OS)
            ],
            note="Hervorgehoben: Systeme ohne Sicherheitsupdates des Herstellers.",
        ),
    ]


@router.get("/statistics")
def statistics(
    user: Reader,
    db: DbDep,
    maker: Annotated[int | None, Query(ge=0)] = None,
    kind: Annotated[int | None, Query(ge=0)] = None,
    site: Annotated[int | None, Query(ge=0)] = None,
    department: Annotated[int | None, Query(ge=0)] = None,
) -> StatisticsOut:
    """Auswertungen der Geräte; die Filter grenzen sie ein (0 = ohne)."""
    today = local_today()
    stock = _load_stock(db, Filters(maker, kind, site, department))
    return StatisticsOut(
        makers=_options(
            stock, "maker", lambda row: [stock.maker_of(row)], stock.maker_names, NO_MAKER
        ),
        kinds=_options(stock, "kind", lambda row: [row.kind_id], stock.kind_names, NO_KIND),
        departments=_options(
            stock,
            "department",
            lambda row: sorted(stock.departments_of(row)),
            stock.department_names,
            NO_DEPARTMENT,
        ),
        total=len(stock.shown),
        charts=[
            *_device_charts(stock, today),
            _loans_chart(db, stock, today),
            _retired_chart(stock),
        ],
    )
