"""Statistik im IT-Bestand: Kennzahlen und Auswertungen für die Seite „Statistik“.

Gezählt werden aktive Geräte (ausgemusterte nur unter „Ausmusterung“). Filter: Hersteller,
Art, Standort und Abteilung (jeweils 0 = ohne). Die Zahlen entstehen bei jedem Aufruf aus dem
aktuellen Bestand. Die Seite gliedert sich in Bereiche mit je mehreren Auswertungen.
"""

import re
from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from functools import cached_property
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.modules.budget.settings import fiscal_year_name, fiscal_year_of, load_settings
from werkbank.modules.inventory.api import STATUS_ACTIVE, STATUS_RETIRED, WHEREABOUTS, Reader
from werkbank.modules.inventory.loans import local_today
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryFloor,
    InventoryHardware,
    InventoryKind,
    InventoryLoan,
    InventoryLoanItem,
    InventoryMaker,
    InventoryModel,
    InventoryPosition,
    InventoryRetireReason,
    InventoryRoom,
    InventorySection,
    InventorySite,
    InventoryWorkplace,
    InventoryWorkplacePosition,
)
from werkbank.modules.inventory.ninja import contact_of
from werkbank.modules.inventory.staff import workplace_summaries

router = APIRouter(prefix="/api/inventory")

# Lange Listen enden mit „Andere“
TOP_MODELS = 12
TOP_OS = 10
TOP_KINDS_LOANED = 6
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
FREE = "Im Lager, frei"
STATUS_LABELS = [
    "An einer Stelle",
    "Am Arbeitsplatz",
    FREE,
    "Verliehen",
    "Reserviert für einen Verleih",
]
# Arbeitsplatz, dem etwas aus seiner Vorlage fehlt
GAP = "Es fehlt etwas"
ON_TIME = "Pünktlich"
RETURN_LABELS = (
    ON_TIME,
    "Bis 7 Tage später",
    "Mehr als 7 Tage später",
    "Noch offen, überfällig",
)
MISSING_LABELS = (
    "Ohne Anschaffungsdatum",
    "Ohne Raum",
    "Ohne Modell",
    "Ohne Inventurnummer",
    "Ohne Seriennummer",
)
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
# So lange ohne Kontakt in NinjaOne gilt ein Gerät als „nicht online“
OFFLINE_DAYS = 30
# Erneuerungsbedarf: laufendes Geschäftsjahr und die drei folgenden
RENEWAL_YEARS = 4
OVERDUE = "überfällig"
_BUILT = re.compile(r"^(\d{4})-KW(\d{1,2})$")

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


class Section(BaseModel):
    key: str
    title: str
    intro: str
    charts: list[Chart]


class Option(BaseModel):
    # ID; 0 = ohne
    id: int
    name: str
    count: int


class Kpis(BaseModel):
    total: int
    new_this_month: int
    free: int
    loans_open: int
    loans_overdue: int
    # None: Für keine Art ist eine Nutzungsdauer eingetragen
    renewal_due: int | None
    workplaces_gap: int
    missing: int


class StatisticsOut(BaseModel):
    makers: list[Option]
    kinds: list[Option]
    sites: list[Option]
    departments: list[Option]
    maker_id: int | None
    kind_id: int | None
    site_id: int | None
    department_id: int | None
    year_label: str
    kpis: Kpis
    sections: list[Section]


def built_date(value: Any) -> date | None:
    """Baujahr aus dem Custom Field der Monitore („2024-KW12“) als Montag dieser Woche."""
    if not isinstance(value, str):
        return None
    match = _BUILT.match(value.strip())
    if not match:
        return None
    try:
        return date.fromisocalendar(int(match[1]), int(match[2]), 1)
    except ValueError:
        return None


def age_label(start: date | None, today: date) -> str:
    if start is None or start > today:
        return UNKNOWN_AGE
    years = today.year - start.year - ((today.month, today.day) < (start.month, start.day))
    return AGE_LABELS[min(years, len(AGE_LABELS) - 1)]


def add_years(start: date, years: int) -> date:
    try:
        return start.replace(year=start.year + years)
    except ValueError:  # 29. Februar
        return start.replace(year=start.year + years, day=28)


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


def ranked(counter: Counter[str]) -> list[Count]:
    return fold(counter, len(counter))


def _with_ids(counter: Counter[int], names: dict[int, str], empty: str) -> list[Count]:
    """Zählung nach ID mit Namen; ID 0 steht für „ohne“ und kommt ans Ende."""
    items = [
        Count(label=names.get(key, empty) if key else empty, count=count, value=key)
        for key, count in counter.items()
    ]
    return sorted(items, key=lambda item: (item.value == 0, -item.count, item.label.casefold()))


def _site_of_room(db: Session) -> dict[int, int]:
    """Raum → Standort."""
    return dict(
        db.execute(
            select(InventoryRoom.id, InventorySite.id)
            .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
            .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
            .join(InventorySite, InventorySite.id == InventorySection.site_id)
        ).all()
    )


def _zabbix_gaps(db: Session) -> tuple[int, int] | None:
    """Nicht überwacht und ohne Bestandseintrag aus dem Zabbix-Abgleich; None ohne Zabbix."""
    from werkbank.modules.monitoring.zabbix.config import stored_connection
    from werkbank.modules.monitoring.zabbix.inventory import match_inventory

    if stored_connection(db).get("enabled") is not True:
        return None
    matched = match_inventory(db)
    without = sum(1 for gap in matched.gaps.values() if gap == "ohne_bestand")
    return len(matched.unmonitored), without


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
    site_of_room: dict[int, int]
    room_of_workplace: dict[int, int | None]
    positions: dict[int, InventoryPosition]
    # Arbeitsplatz und Stelle, die ihn nutzt
    links: list[tuple[int, int]]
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

    def model_name(self, row: InventoryHardware) -> str:
        name = self.models.get(row.model_id, (None, None))[0] if row.model_id else None
        return name or "Ohne Modell"

    def site_of(self, row: InventoryHardware) -> int:
        """Standort über den Raum des Geräts, sonst über den seines Arbeitsplatzes."""
        room = row.room_id or (
            self.room_of_workplace.get(row.workplace_id) if row.workplace_id else None
        )
        return self.site_of_room.get(room, 0) if room else 0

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
    stock = Stock(
        filters=filters,
        hardware=list(db.scalars(select(InventoryHardware)).all()),
        kinds={row.id: row for row in db.scalars(select(InventoryKind)).all()},
        models={
            row.id: (row.name, row.maker_id) for row in db.scalars(select(InventoryModel)).all()
        },
        maker_names=dict(db.execute(select(InventoryMaker.id, InventoryMaker.name)).all()),
        site_names=dict(db.execute(select(InventorySite.id, InventorySite.name)).all()),
        department_names=dict(
            db.execute(select(InventoryDepartment.id, InventoryDepartment.name)).all()
        ),
        site_of_room=_site_of_room(db),
        room_of_workplace=dict(
            db.execute(select(InventoryWorkplace.id, InventoryWorkplace.room_id)).all()
        ),
        positions={row.id: row for row in db.scalars(select(InventoryPosition)).all()},
        links=[
            (workplace_id, position_id)
            for workplace_id, position_id in db.execute(
                select(
                    InventoryWorkplacePosition.workplace_id, InventoryWorkplacePosition.position_id
                )
            )
        ],
        departments_of_workplace={},
        loans={loan.id: loan for loan in db.scalars(select(InventoryLoan)).all()},
    )
    for workplace_id, position_id in stock.links:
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


# --- Überblick ----------------------------------------------------------------------------------


def _status_of(row: InventoryHardware, loan: InventoryLoan | None, today: date) -> str:
    """Wo das Gerät ist; ein offener Verleih zählt vor Stelle und Arbeitsplatz."""
    if loan is not None:
        return "Reserviert für einen Verleih" if loan.issued_on > today else "Verliehen"
    if row.position_id is not None:
        return "An einer Stelle"
    if row.workplace_id is not None:
        return "Am Arbeitsplatz"
    return FREE


def _statuses(db: Session, stock: Stock, today: date) -> dict[int, str]:
    """Gerät → wo es ist, für die gezeigten Geräte."""
    open_items = dict(
        db.execute(
            select(InventoryLoanItem.hardware_id, InventoryLoanItem.loan_id).where(
                InventoryLoanItem.returned_on.is_(None)
            )
        ).all()
    )
    return {
        row.id: _status_of(
            row, stock.loans.get(open_items[row.id]) if row.id in open_items else None, today
        )
        for row in stock.shown
    }


def _os_name(row: InventoryHardware) -> str:
    name = (row.ninja_facts or {}).get("os") if row.ninja_id is not None else None
    return name if isinstance(name, str) and name else "Ohne Angabe"


def _overview_section(stock: Stock, statuses: dict[int, str]) -> Section:
    by_kind = Counter(row.kind_id for row in stock.shown)
    by_maker = Counter(stock.maker_of(row) for row in stock.shown)
    by_model = Counter(stock.model_name(row) for row in stock.shown)
    by_os = Counter(_os_name(row) for row in stock.shown)
    return Section(
        key="ueberblick",
        title="Überblick",
        intro="Was es gibt und wo es ist. Ein Klick auf einen Balken bei Art oder Hersteller "
        "filtert die ganze Seite.",
        charts=[
            Chart(
                key="art",
                title="Geräte je Art",
                filter="kind",
                items=_with_ids(by_kind, stock.kind_names, NO_KIND),
            ),
            Chart(
                key="status",
                title="Wo die Geräte sind",
                items=_in_order(Counter(statuses.values()), STATUS_LABELS),
                note="„Im Lager, frei“ sind Geräte ohne Stelle, Arbeitsplatz und Verleih.",
            ),
            Chart(
                key="hersteller",
                title="Hersteller",
                filter="maker",
                items=_with_ids(by_maker, stock.maker_names, NO_MAKER),
            ),
            Chart(key="modell", title="Modelle", items=fold(by_model, TOP_MODELS)),
            Chart(
                key="os",
                title="Betriebssystem (NinjaOne)",
                items=[
                    item.model_copy(update={"warn": unsupported_os(item.label)})
                    for item in fold(by_os, TOP_OS)
                ],
                note="Hervorgehoben: Systeme ohne Sicherheitsupdates des Herstellers.",
            ),
        ],
    )


# --- Alter und Erneuerung -----------------------------------------------------------------------


def _start_of(row: InventoryHardware) -> date | None:
    """Ab wann das Alter zählt: Anschaffung, sonst Baujahr aus NinjaOne."""
    return row.purchased_on or built_date((row.ninja_facts or {}).get("built"))


@dataclass
class Renewal:
    """Wann Geräte die Nutzungsdauer ihrer Art erreichen."""

    # Ob für mindestens eine Art eine Nutzungsdauer eingetragen ist
    planned: bool
    # Überfällig bzw. Name des Geschäftsjahrs → Geräte
    due: Counter[str] = field(default_factory=Counter)
    overdue_by_kind: Counter[str] = field(default_factory=Counter)
    # Geräte mit Nutzungsdauer, aber ohne Datum
    undated: int = 0


def _renewal(stock: Stock, today: date, years: list[int], start_month: int) -> Renewal:
    """Fällige Erneuerungen je Geschäftsjahr; spätere als in ``years`` bleiben außen vor."""
    lifetimes = {key: row.lifetime_years for key, row in stock.kinds.items() if row.lifetime_years}
    result = Renewal(planned=bool(lifetimes))
    for row in stock.shown:
        lifetime = lifetimes.get(row.kind_id)
        if lifetime is None:
            continue
        start = _start_of(row)
        if start is None:
            result.undated += 1
            continue
        due = add_years(start, lifetime)
        if due <= today:
            result.due[OVERDUE] += 1
            kind = stock.kind_names.get(row.kind_id, NO_KIND)
            result.overdue_by_kind[f"{kind} ({lifetime} Jahre)"] += 1
            continue
        year = fiscal_year_of(due, start_month)
        if year in years:
            result.due[fiscal_year_name(year, start_month)] += 1
    return result


def _renewal_note(renewal: Renewal) -> str:
    if not renewal.planned:
        return (
            "Noch keine Nutzungsdauer eingetragen. Das geht in den Stammdaten bei den "
            "Hardware-Arten."
        )
    return f"{renewal.undated} Geräte ohne Datum sind nicht dabei." if renewal.undated else ""


def _age_section(
    stock: Stock, renewal: Renewal, today: date, year_label: str, year_names: list[str]
) -> Section:
    by_age = Counter(age_label(_start_of(row), today) for row in stock.shown)
    overdue = renewal.due[OVERDUE]
    # Künftige Jahre auch mit 0, damit die Zeitachse keine Lücken hat
    renewal_items = [Count(label=OVERDUE, count=overdue, warn=overdue > 0)] + [
        Count(label=f"{year_label} {name}", count=renewal.due[name]) for name in year_names
    ]
    return Section(
        key="alter",
        title="Alter & Erneuerung",
        intro="Wie alt die Geräte sind und wann sie die Nutzungsdauer ihrer Art erreichen. "
        "Die Nutzungsdauer stellst du in den Stammdaten bei den Hardware-Arten ein.",
        charts=[
            Chart(
                key="alter",
                title="Alter der Geräte",
                items=_in_order(by_age, [*AGE_LABELS, UNKNOWN_AGE]),
                note="Grundlage: Anschaffungsdatum, sonst Baujahr aus NinjaOne.",
            ),
            Chart(
                key="erneuerung",
                title=f"Erneuerungsbedarf je {year_label}",
                items=renewal_items if renewal.planned else [],
                note=_renewal_note(renewal),
            ),
            Chart(
                key="erneuerung_art",
                title="Überfällig nach Art",
                items=ranked(renewal.overdue_by_kind),
            ),
        ],
    )


# --- Standorte und Arbeitsplätze ----------------------------------------------------------------


def _workplace_states(db: Session, stock: Stock) -> Counter[str]:
    """Ausstattung der Arbeitsplätze; nur die Filter nach Standort und Abteilung greifen."""
    site, department = stock.filters.site, stock.filters.department
    states: Counter[str] = Counter()
    for entry in workplace_summaries(db):
        site_id = stock.site_of_room.get(entry.room_id, 0) if entry.room_id else 0
        if site is not None and site_id != site:
            continue
        if department is not None and department not in stock.departments_of_workplace.get(
            entry.id, {0}
        ):
            continue
        if entry.complete is None:
            states["Ohne Vorlage"] += 1
        else:
            states["Vollständig" if entry.complete else GAP] += 1
    return states


def _position_states(stock: Stock) -> Counter[str]:
    """Stellen nach Besetzung und Hardware; nur der Filter nach Abteilung greift."""
    department = stock.filters.department
    equipped = {row.position_id for row in stock.in_use if row.position_id is not None}
    equipped_workplaces = {row.workplace_id for row in stock.in_use if row.workplace_id is not None}
    equipped.update(
        position_id
        for workplace_id, position_id in stock.links
        if workplace_id in equipped_workplaces
    )
    states: Counter[str] = Counter()
    for position in stock.positions.values():
        if department is not None and (position.department_id or 0) != department:
            continue
        occupied = "Besetzt" if position.person_oid else "Unbesetzt"
        has = "mit" if position.id in equipped else "ohne"
        states[f"{occupied} {has} Hardware"] += 1
    return states


def _places_section(
    stock: Stock, statuses: dict[int, str], workplace_states: Counter[str]
) -> Section:
    by_site = Counter(stock.site_of(row) for row in stock.shown)
    free_by_kind = Counter(row.kind_id for row in stock.shown if statuses[row.id] == FREE)
    return Section(
        key="orte",
        title="Standorte & Arbeitsplätze",
        intro="Verteilung auf die Standorte und wie vollständig Arbeitsplätze und Stellen "
        "ausgestattet sind.",
        charts=[
            Chart(
                key="standort",
                title="Geräte je Standort",
                filter="site",
                items=_with_ids(by_site, stock.site_names, NO_SITE),
                note="Standort über den Raum des Geräts, sonst über den Arbeitsplatz.",
            ),
            Chart(
                key="ausstattung",
                title="Ausstattung der Arbeitsplätze",
                unit="Arbeitsplätze",
                items=[
                    item.model_copy(update={"warn": item.label == GAP})
                    for item in _in_order(workplace_states, ("Vollständig", GAP, "Ohne Vorlage"))
                ],
                note="Verglichen mit der Vorlage des Arbeitsplatzes. Filter nach Art und "
                "Hersteller wirken hier nicht.",
            ),
            Chart(
                key="lager",
                title="Freie Geräte im Lager",
                filter="kind",
                items=_with_ids(free_by_kind, stock.kind_names, NO_KIND),
                note="Was sofort ausgegeben oder verliehen werden kann.",
            ),
            Chart(
                key="stellen",
                title="Stellen",
                unit="Stellen",
                items=_in_order(
                    _position_states(stock),
                    (
                        "Besetzt mit Hardware",
                        "Besetzt ohne Hardware",
                        "Unbesetzt mit Hardware",
                        "Unbesetzt ohne Hardware",
                    ),
                ),
                note="Hardware direkt an der Stelle oder an ihren Arbeitsplätzen. Unbesetzte "
                "Stellen mit Hardware sind Kandidaten für das Lager.",
            ),
        ],
    )


# --- Verleih ------------------------------------------------------------------------------------


def _last_months(today: date, count: int) -> list[date]:
    """Die ersten Tage der letzten ``count`` Monate, der laufende zuletzt."""
    months = []
    for back in range(count - 1, -1, -1):
        year, month = divmod(today.year * 12 + today.month - 1 - back, 12)
        months.append(date(year, month + 1, 1))
    return months


def _return_label(loan: InventoryLoan, since: date, today: date) -> str | None:
    """Pünktlichkeit eines Verleihs; None, wenn er noch läuft oder vor ``since`` endete."""
    if loan.returned_on is None:
        return "Noch offen, überfällig" if loan.due_on < today else None
    if loan.returned_on < since:
        return None
    late = (loan.returned_on - loan.due_on).days
    if late <= 0:
        return ON_TIME
    return "Bis 7 Tage später" if late <= 7 else "Mehr als 7 Tage später"


def _shown_loans(stock: Stock, items: list[tuple[int, int]]) -> list[InventoryLoan]:
    """Verleihe mit mindestens einem Gerät aus der Auswahl (auch ausgemusterte Geräte)."""
    if not stock.filters.active:
        return list(stock.loans.values())
    wanted = {row.id for row in stock.hardware if stock.matches(row)}
    loan_ids = {loan_id for loan_id, hardware_id in items if hardware_id in wanted}
    return [loan for loan in stock.loans.values() if loan.id in loan_ids]


def _loans_section(
    stock: Stock, loans: list[InventoryLoan], items: list[tuple[int, int]], today: date
) -> Section:
    months = _last_months(today, 12)
    since = months[0]
    recent = [loan for loan in loans if loan.issued_on >= since]
    per_month = Counter(f"{loan.issued_on:%Y-%m}" for loan in recent)
    recent_ids = {loan.id for loan in recent}
    kind_of_hardware = {row.id: row.kind_id for row in stock.hardware}
    loaned_kinds = Counter(
        stock.kind_names.get(kind_of_hardware.get(hardware_id, 0), NO_KIND)
        for loan_id, hardware_id in items
        if loan_id in recent_ids
    )
    returns = Counter(
        label for loan in loans if (label := _return_label(loan, since, today)) is not None
    )
    durations = [
        max((loan.returned_on - loan.issued_on).days, 0)
        for loan in loans
        if loan.returned_on is not None and loan.returned_on >= since
    ]
    return Section(
        key="verleih",
        title="Verleih",
        intro="Wie viel in den letzten zwölf Monaten verliehen wurde und ob es pünktlich "
        "zurückkam.",
        charts=[
            Chart(
                key="monate",
                title="Neue Verleihe je Monat",
                unit="Verleihe",
                items=[
                    Count(
                        label=f"{MONTH_NAMES[month.month - 1]} {month.year}",
                        count=per_month[f"{month:%Y-%m}"],
                    )
                    for month in months
                ],
            ),
            Chart(
                key="verleih_art",
                title="Am häufigsten verliehen",
                items=fold(loaned_kinds, TOP_KINDS_LOANED),
            ),
            Chart(
                key="rueckgabe",
                title="Rückgabe",
                unit="Verleihe",
                items=[
                    item.model_copy(update={"warn": item.label != ON_TIME})
                    for item in _in_order(returns, RETURN_LABELS)
                ],
                note=(
                    f"Durchschnittliche Dauer: {round(sum(durations) / len(durations))} Tage."
                    if durations
                    else ""
                ),
            ),
        ],
    )


# --- Ausmusterung -------------------------------------------------------------------------------


def _retired_section(db: Session, stock: Stock, today: date) -> Section:
    reasons = dict(db.execute(select(InventoryRetireReason.id, InventoryRetireReason.name)).all())
    retired = [
        (row, row.retired_on.year)
        for row in stock.hardware
        if row.status == STATUS_RETIRED and row.retired_on is not None and stock.matches(row)
    ]
    per_year = Counter(str(year) for _, year in retired)
    this_year = [row for row, year in retired if year == today.year]
    reason_counts = Counter(
        reasons.get(row.retire_reason_id or 0, "Ohne Grund") for row in this_year
    )
    whereabouts = Counter(
        WHEREABOUTS.get(row.retire_whereabouts or "", "ohne Angabe") for row in this_year
    )
    # Löschen muss man nur, was einen Datenträger hat
    with_storage = [
        row
        for row in this_year
        if (kind := stock.kinds.get(row.kind_id)) is not None and kind.has_storage
    ]
    wiped = sum(1 for row in with_storage if row.retire_wiped)
    return Section(
        key="ausmusterung",
        title="Ausmusterung",
        intro="Was die IT verlassen hat, warum und wohin.",
        charts=[
            Chart(
                key="jahr",
                title="Ausmusterungen je Jahr",
                items=_in_order(per_year, sorted(per_year)),
            ),
            Chart(key="grund", title=f"Gründe ({today.year})", items=ranked(reason_counts)),
            Chart(
                key="verbleib",
                title=f"Verbleib ({today.year})",
                items=ranked(whereabouts),
                note=(
                    f"Datenträger gelöscht oder vernichtet: {wiped} von {len(with_storage)} "
                    "bestätigt."
                    if with_storage
                    else ""
                ),
            ),
        ],
    )


# --- Datenqualität ------------------------------------------------------------------------------


def _missing_details(stock: Stock) -> Counter[str]:
    missing: Counter[str] = Counter()
    for row in stock.shown:
        missing["Ohne Anschaffungsdatum"] += _start_of(row) is None
        missing["Ohne Raum"] += stock.site_of(row) == 0 and row.room_id is None
        missing["Ohne Modell"] += row.model_id is None
        missing["Ohne Inventurnummer"] += not row.inventory_no
        missing["Ohne Seriennummer"] += not row.serial.strip()
    return missing


def _is_offline(row: InventoryHardware, now: datetime) -> bool:
    if row.ninja_id is None:
        return False
    contact = contact_of(row.ninja_facts or {})
    return contact is not None and now - contact > timedelta(days=OFFLINE_DAYS)


def _quality_section(db: Session, stock: Stock, missing: Counter[str], now: datetime) -> Section:
    zabbix = _zabbix_gaps(db)
    sync = {
        f"Seit {OFFLINE_DAYS} Tagen nicht online (NinjaOne)": sum(
            _is_offline(row, now) for row in stock.shown
        )
    }
    if zabbix is not None:
        sync["Nicht in Zabbix überwacht"], sync["In Zabbix ohne Bestandseintrag"] = zabbix
    return Section(
        key="daten",
        title="Datenqualität",
        intro="Wo Angaben fehlen oder der Bestand nicht zu anderen Quellen passt.",
        charts=[
            Chart(
                key="luecken",
                title="Fehlende Angaben",
                items=_in_order(missing, MISSING_LABELS),
                note="„Ohne Raum“: weder das Gerät noch sein Arbeitsplatz hat einen Raum.",
            ),
            Chart(
                key="abgleich",
                title="Abgleich mit anderen Quellen",
                items=[Count(label=k, count=v, warn=v > 0) for k, v in sync.items()],
                note=(
                    "Zabbix ist nicht eingerichtet."
                    if zabbix is None
                    else "Der Zabbix-Abgleich zählt den ganzen Bestand, ohne Filter."
                ),
            ),
        ],
    )


# --- Ganze Seite --------------------------------------------------------------------------------


@router.get("/statistics")
def statistics(
    user: Reader,
    db: DbDep,
    maker: Annotated[int | None, Query(ge=0)] = None,
    kind: Annotated[int | None, Query(ge=0)] = None,
    site: Annotated[int | None, Query(ge=0)] = None,
    department: Annotated[int | None, Query(ge=0)] = None,
) -> StatisticsOut:
    """Kennzahlen und Auswertungen; die Filter grenzen die Geräte ein (0 = ohne)."""
    today = local_today()
    now = datetime.now(UTC)
    budget = load_settings(db)
    current_year = fiscal_year_of(today, budget.start_month)
    years = [current_year + offset for offset in range(RENEWAL_YEARS)]
    year_names = [fiscal_year_name(year, budget.start_month) for year in years]

    stock = _load_stock(db, Filters(maker, kind, site, department))
    statuses = _statuses(db, stock, today)
    renewal = _renewal(stock, today, years, budget.start_month)
    workplace_states = _workplace_states(db, stock)
    loan_items = [
        (loan_id, hardware_id)
        for loan_id, hardware_id in db.execute(
            select(InventoryLoanItem.loan_id, InventoryLoanItem.hardware_id)
        )
    ]
    loans = _shown_loans(stock, loan_items)
    open_loans = [loan for loan in loans if loan.returned_on is None]
    missing = _missing_details(stock)

    return StatisticsOut(
        makers=_options(
            stock, "maker", lambda row: [stock.maker_of(row)], stock.maker_names, NO_MAKER
        ),
        kinds=_options(stock, "kind", lambda row: [row.kind_id], stock.kind_names, NO_KIND),
        sites=_options(stock, "site", lambda row: [stock.site_of(row)], stock.site_names, NO_SITE),
        departments=_options(
            stock,
            "department",
            lambda row: sorted(stock.departments_of(row)),
            stock.department_names,
            NO_DEPARTMENT,
        ),
        maker_id=maker,
        kind_id=kind,
        site_id=site,
        department_id=department,
        year_label=budget.year_label,
        kpis=Kpis(
            total=len(stock.shown),
            new_this_month=sum(
                row.created_at.astimezone(UTC).date() >= today.replace(day=1) for row in stock.shown
            ),
            free=sum(status == FREE for status in statuses.values()),
            loans_open=sum(loan.issued_on <= today for loan in open_loans),
            loans_overdue=sum(loan.due_on < today for loan in open_loans),
            renewal_due=renewal.due[OVERDUE] if renewal.planned else None,
            workplaces_gap=workplace_states[GAP],
            missing=missing.total(),
        ),
        sections=[
            _overview_section(stock, statuses),
            _age_section(stock, renewal, today, budget.year_label, year_names),
            _places_section(stock, statuses, workplace_states),
            _loans_section(stock, loans, loan_items, today),
            _retired_section(db, stock, today),
            _quality_section(db, stock, missing, now),
        ],
    )
