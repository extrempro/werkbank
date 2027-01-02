"""Stellen und Arbeitsplätze im IT-Bestand, dazu Nummernkreise und die Personensuche.

Eine Stelle wird von einer Person aus Entra besetzt; die Besetzung pflegt nur die Werkbank.
Hardware und Arbeitsplätze hängen an der Stelle, nicht an der Person. Ein Arbeitsplatz ist
einzeln (höchstens eine Stelle) oder geteilt (mehrere Stellen) und kann eine Ausstattungsvorlage
haben; die Werkbank zeigt dann, was fehlt.
"""

import re
from collections.abc import Callable, Collection
from dataclasses import dataclass
from datetime import date, datetime
from typing import Annotated, Literal, get_args

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_DB_ID, BulkId, BulkPreview
from werkbank.core.deps import DbDep
from werkbank.core.listing import GroupCount, GroupQuery, SortQuery, grouped, ordered
from werkbank.core.locks import DEADLOCK, WAIT_SECONDS
from werkbank.core.models import User
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.inventory.api import (
    EVENTS_MAX,
    PAGE_MAX,
    PAGE_SIZE,
    STATUS_ACTIVE,
    Editor,
    EventOut,
    HardwareSummary,
    LocationOut,
    ObjectId,
    Reader,
    _audit,
    _names,
    _not_empty,
    _places,
    _summary,
    holders,
    place_label,
    position_label,
    single_line,
    site_choices,
    warranties,
    workplace_label,
)
from werkbank.modules.inventory.departments import DepartmentRef, department_refs
from werkbank.modules.inventory.hardware_usage import usages
from werkbank.modules.inventory.models import (
    InventoryCase,
    InventoryDepartment,
    InventoryEvent,
    InventoryFloor,
    InventoryHardware,
    InventoryIssue,
    InventoryKind,
    InventoryKit,
    InventoryLoan,
    InventoryNumberRange,
    InventoryPosition,
    InventoryReturn,
    InventoryRoom,
    InventorySection,
    InventorySite,
    InventoryWorkplace,
    InventoryWorkplacePosition,
    InventoryWorkplacePurpose,
)
from werkbank.modules.inventory.people import (
    PeopleError,
    PeopleFinder,
    get_people_finder,
)
from werkbank.modules.inventory.person_change import (
    DeviceChoices,
    PositionDevices,
    change_person,
    devices_of,
    lock_changes,
)
from werkbank.modules.inventory.personnel_list import KEEP, last_list_at, list_status, usage
from werkbank.modules.inventory.places import room_place, room_spots
from werkbank.modules.inventory.position_links import PositionLinksOut, position_links
from werkbank.modules.inventory.position_usage import (
    PositionReason,
    PositionTodo,
    PositionTodoSummary,
    SeatOut,
    position_uses,
    todo_summary,
)
from werkbank.modules.inventory.room_kinds import room_label
from werkbank.modules.inventory.successions import running
from werkbank.modules.inventory.workplace_usage import (
    KindCount,
    MissingSummary,
    Stock,
    kind_counts,
    missing_summary,
    stock_of,
)
from werkbank.modules.network.sites import SiteRef, site_ref

router = APIRouter(prefix="/api/inventory")

RANGE_LABELS = {
    "stelle": "Stellen",
    "arbeitsplatz": "Arbeitsplätze",
    "vorgang": "Vorgänge",
    "verleih": "Verleih",
    "ausgabe": "Ausgabe",
    "rueckgabe": "Rückgabe",
}
# Vorschlag für neue Racks und Access Points; die Zahl ergibt sich aus den vorhandenen
# (racks/names.py)
RACK_RANGE_LABELS = {
    "rack_server": "Racks in Serverräumen",
    "rack_verteiler": "Racks in Etagenverteilern",
    "access_point": "Access Points",
}
_PREFIX = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,9}$")
_OID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
POSITIONS_PER_WORKPLACE = 50


def _not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")


def _conflict(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)


def _invalid(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)


# --- Schemas ------------------------------------------------------------------------------


class PersonOut(BaseModel):
    oid: str
    name: str
    upn: str
    department: str = ""
    job_title: str = ""
    enabled: bool = True


class PersonIn(BaseModel):
    oid: str = Field(min_length=36, max_length=36)
    name: str = Field(min_length=1, max_length=200)
    upn: str = Field(default="", max_length=200)

    @field_validator("oid")
    @classmethod
    def plain_oid(cls, value: str) -> str:
        value = value.lower()
        if not _OID.match(value):
            raise ValueError("Keine gültige Objekt-ID")
        return value

    @field_validator("name", "upn")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)

    @field_validator("name")
    @classmethod
    def name_not_empty(cls, value: str) -> str:
        return _not_empty(value)


class NumberRangeOut(BaseModel):
    key: str
    label: str
    prefix: str
    next_number: str
    # Vorhandene Einträge mit anderem Präfix, die sich umstellen lassen (Stellen, Arbeitsplätze)
    outdated: int = 0


class NumberRangePreviewIn(BaseModel):
    prefix: str = Field(min_length=1, max_length=10)

    @field_validator("prefix")
    @classmethod
    def plain(cls, value: str) -> str:
        value = value.strip()
        if not _PREFIX.match(value):
            raise ValueError("Nur Buchstaben, Ziffern und . _ / -, höchstens 10 Zeichen")
        return value


class NumberRangeIn(NumberRangePreviewIn):
    # Zahl der vorhandenen Einträge aus der Vorschau, die mit umgestellt werden; ohne: nur neue
    renumber: int | None = Field(default=None, ge=1, le=MAX_DB_ID)


class PositionIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    department_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    staff_group: str = Field(default="", max_length=120)
    person: PersonIn | None = None
    # Name ohne Konto in Entra; gilt nur ohne Person
    person_text: str = Field(default="", max_length=200)
    note: str = Field(default="", max_length=500)
    # Steht absichtlich nicht in der Personalliste; None: unverändert
    outside_list: bool | None = None
    # Beim Wechsel der Person: was je Gerät passiert (`person_change`)
    devices: DeviceChoices = []

    @field_validator("name", "note", "staff_group", "person_text")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)

    @field_validator("name")
    @classmethod
    def name_not_empty(cls, value: str) -> str:
        return _not_empty(value)


class PositionBrief(BaseModel):
    id: int
    number: str
    name: str
    # Name aus Entra, sonst der eingetragene ohne Konto; leer = unbesetzt
    person_name: str
    person_oid: str | None = None


def position_brief(row: InventoryPosition) -> PositionBrief:
    return PositionBrief(
        id=row.id,
        number=row.number,
        name=row.name,
        person_name=row.person_name if row.person_oid else row.person_text,
        person_oid=row.person_oid or None,
    )


class MissingPart(BaseModel):
    label: str
    count: int


class WorkplaceBrief(BaseModel):
    id: int
    number: str
    name: str
    shared: bool
    place: str | None
    pool: bool = False


class SeatedWorkplaceOut(WorkplaceBrief):
    # Was laut Vorlage am Arbeitsplatz fehlt
    lacking: list[MissingPart] = []


class SuccessorOut(BaseModel):
    """Wer die Stelle nach einer Übergabezeit übernimmt."""

    entry_id: int
    name: str
    first_day: date
    leave_on: date | None
    # Das Konto ist bestätigt
    confirmed: bool
    person_oid: str | None


class PositionSummary(BaseModel):
    id: int
    number: str
    # Frühere Nummern, mit Leerzeichen getrennt
    former_numbers: str = ""
    name: str
    department_id: int | None
    department: str
    # Dieselbe Abteilung mit Farbe und Kürzel für ihre Marke
    department_ref: DepartmentRef | None = None
    person: PersonOut | None
    # Name ohne Konto in Entra (nur ohne Person)
    person_text: str = ""
    staff_group: str = ""
    workplaces: int
    hardware: int
    # Standorte der Arbeitsplätze, z. B. „Haus Nord, Haus Süd“
    sites: str
    created_at: datetime
    # Ohne Konto in Entra und ohne Arbeitsplatz und Hardware: im IT-Bestand ausgeblendet
    hidden: bool = False
    # Zur Personalliste: gelistet, fehlt, ausserhalb oder leer (noch kein Abgleich)
    list_status: str = ""
    # Pool-Arbeitsplätze der Abteilung (möglich, nicht fest zugeordnet)
    pool_workplaces: int = 0
    successor: SuccessorOut | None = None
    # Arbeitsplätze mit Raum und Geräte nach Art (ohne die an geteilten Arbeitsplätzen)
    seats: list[SeatOut] = []
    kinds: list[KindCount] = []
    # Was an der Stelle zu klären ist
    todo: list[PositionTodo] = []


class PositionListOut(BaseModel):
    items: list[PositionSummary]
    # Treffer insgesamt (Suche), für „Mehr anzeigen“
    total: int
    # IDs aller Treffer, für „Alle N Treffer wählen“ bei der Mehrfachbearbeitung
    ids: list[int] = []
    # Gruppen der ganzen Trefferliste mit Anzahl (nur beim Gruppieren)
    groups: list[GroupCount] = []
    # Treffer, die ausgeblendet sind (ohne Konto, ohne Arbeitsplatz und Hardware)
    hidden: int = 0
    # Zahl je Filter und offene Punkte, beides über den ganzen Bestand ohne Suche und Filter
    counts: dict[str, int] = {}
    todo: PositionTodoSummary = PositionTodoSummary()
    # Abteilungen mit Stellen, für den Filter
    departments: list[DepartmentRef] = []


class DeletedOut(BaseModel):
    id: int


class WorkplaceHardwareOut(BaseModel):
    """Hardware an einem Arbeitsplatz der Stelle (nicht direkt an der Stelle)."""

    workplace: WorkplaceBrief
    # Wie viele Stellen den Arbeitsplatz nutzen (bei geteilten mehr als eine)
    positions: int
    devices: list[HardwareSummary]


class PoolWorkplaceOut(WorkplaceBrief):
    purpose: str | None
    # Ausstattung nach Vorlage; None ohne Vorlage
    complete: bool | None
    missing: int


class PositionOut(PositionSummary):
    note: str
    workplace_list: list[SeatedWorkplaceOut]
    # Pool-Arbeitsplätze der Abteilung, die die Stelle nutzen kann (nicht fest zugeordnet)
    pool_list: list[PoolWorkplaceOut] = []
    # Stellen der Abteilung, die sich den Pool teilen
    pool_positions: int = 0
    # Nur Hardware, die direkt an der Stelle hängt
    hardware_list: list[HardwareSummary]
    # Hardware an den Arbeitsplätzen der Stelle, je Arbeitsplatz
    workplace_hardware: list[WorkplaceHardwareOut]
    events: list[EventOut]


class WorkplaceIn(BaseModel):
    room_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    shared: bool = False
    # Pool-Arbeitsplatz: ohne Stelle, mit Zweck (Pflicht) und Abteilung (freiwillig)
    pool: bool = False
    purpose_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    department_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    kit_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    position_ids: list[BulkId] = Field(default_factory=list, max_length=POSITIONS_PER_WORKPLACE)
    note: str = Field(default="", max_length=500)

    @field_validator("note")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)


class WorkplaceNew(WorkplaceIn):
    """Neuer Arbeitsplatz: Raum ist Pflicht, der Platz im Grundriss freiwillig (in Prozent)."""

    spot_x: float | None = Field(default=None, ge=0, le=100)
    spot_y: float | None = Field(default=None, ge=0, le=100)


class SpotIn(BaseModel):
    """Platz im Raum in Prozent der Raumbreite und -höhe; beides leer entfernt ihn."""

    x: float | None = Field(default=None, ge=0, le=100)
    y: float | None = Field(default=None, ge=0, le=100)


class EquipmentRow(BaseModel):
    label: str
    need: int
    have: int
    kinds: list[str]
    # Geräte, die die Zeile erfüllen: am Arbeitsplatz oder an einer seiner Stellen
    devices: list[HardwareSummary]


class Equipment(BaseModel):
    kit: str
    complete: bool
    missing: int
    rows: list[EquipmentRow]
    # Geräte am Arbeitsplatz, die die Vorlage nicht verlangt
    others: list[HardwareSummary]


class WorkplaceSummary(BaseModel):
    id: int
    number: str
    # Frühere Nummern, mit Leerzeichen getrennt
    former_numbers: str = ""
    name: str
    shared: bool
    pool: bool
    purpose_id: int | None
    purpose: str | None
    department_id: int | None
    department: str | None
    department_ref: DepartmentRef | None = None
    # Abteilungen, die hier sitzen: beim Pool seine, sonst die der Stellen
    departments: list[int] = []
    room_id: int | None
    place: str | None
    positions: list[PositionBrief]
    kit_id: int | None
    kit: str | None
    # None ohne Vorlage
    complete: bool | None
    missing: int
    lacking: list[MissingPart] = []
    # Fehlt etwas, obwohl hier jemand sitzt, steht der Arbeitsplatz unter „Zu klären“
    todo: bool = False
    # Geräte nach Art, samt denen der Stellen, die die Vorlage erfüllen
    kinds: list[KindCount] = []
    # Standort (Gebäude) des Raums
    site: str | None = None
    site_id: int | None = None
    # Raum und Etage einzeln, wie in `place`
    room: str | None = None
    floor: str | None = None
    created_at: datetime


class WorkplaceListOut(BaseModel):
    items: list[WorkplaceSummary]
    # Treffer insgesamt (Filter, Suche), für „Mehr anzeigen“
    total: int
    ids: list[int] = []
    groups: list[GroupCount] = []
    # Über den ganzen Bestand, unabhängig von Filter und Suche
    counts: dict[str, int] = {}
    todo: MissingSummary = MissingSummary()
    # Standorte, an denen etwas ist, für den Filter und die Marke
    sites: list[SiteRef] = []
    # Abteilungen, die hier sitzen, für den Filter
    departments: list[DepartmentRef] = []


class WorkplaceOut(WorkplaceSummary):
    note: str
    location: LocationOut | None
    # Standort des Raums mit Farbe, für die Marke
    site_ref: SiteRef | None = None
    # Platz im Raum (Prozent des Raums), None = nicht gesetzt
    spot_x: float | None
    spot_y: float | None
    hardware_list: list[HardwareSummary]
    equipment: Equipment | None
    events: list[EventOut]
    # Pool mit Abteilung: Stellen der Abteilung, die ihn nutzen können
    pool_positions: list[PositionBrief] = []


class AssigneesOut(BaseModel):
    """Kurzlisten für Auswahlfelder, z. B. beim Gerät."""

    positions: list[PositionBrief]
    workplaces: list[WorkplaceBrief]


# --- Hilfsfunktionen ------------------------------------------------------------------------


def add_staff_event(
    db: Session,
    user: CurrentUser,
    text: str,
    *,
    position_id: int | None = None,
    workplace_id: int | None = None,
) -> None:
    db.add(
        InventoryEvent(
            position_id=position_id,
            workplace_id=workplace_id,
            user_id=user.user_id,
            occurred_at=now_utc(),
            text=text[:400],
        )
    )


def _events(db: Session, **target: int) -> list[EventOut]:
    ((column, value),) = target.items()
    rows = db.execute(
        select(InventoryEvent.occurred_at, InventoryEvent.text, User.display_name, User.entra_oid)
        .outerjoin(User, User.id == InventoryEvent.user_id)
        .where(getattr(InventoryEvent, column) == value)
        .order_by(InventoryEvent.occurred_at.desc(), InventoryEvent.id.desc())
        .limit(EVENTS_MAX)
    ).all()
    return [
        EventOut(
            occurred_at=at,
            who=name or "Werkbank",
            who_oid=oid.lower() if oid else None,
            text=text,
        )
        for at, text, name, oid in rows
    ]


def format_number(prefix: str, value: int) -> str:
    return f"{prefix}{value:03d}"


def next_number(
    db: Session,
    key: str,
    table: type[InventoryPosition]
    | type[InventoryWorkplace]
    | type[InventoryCase]
    | type[InventoryLoan]
    | type[InventoryIssue]
    | type[InventoryReturn],
) -> str:
    """Nächste freie Nummer des Kreises; die Zeile ist bis zum Commit gesperrt."""
    number_range = db.scalars(
        select(InventoryNumberRange).where(InventoryNumberRange.key == key).with_for_update()
    ).first()
    if number_range is None:
        number_range = InventoryNumberRange(key=key, prefix="", next_value=1)
        db.add(number_range)
    value = number_range.next_value
    while True:
        number = format_number(number_range.prefix, value)
        taken = db.scalar(select(func.count()).select_from(table).where(table.number == number))
        value += 1
        if not taken:
            break
    number_range.next_value = value
    return number


def _department(db: Session, department_id: int | None) -> InventoryDepartment | None:
    if department_id is None:
        return None
    # Festhalten, damit die Abteilung nicht gleichzeitig gelöscht wird
    row = db.get(InventoryDepartment, department_id, with_for_update=KEEP)
    if row is None:
        raise _invalid("Unbekannte Abteilung")
    return row


def _position(db: Session, position_id: int) -> InventoryPosition:
    row = db.get(InventoryPosition, position_id)
    if row is None:
        raise _not_found()
    return row


def _workplace(db: Session, workplace_id: int) -> InventoryWorkplace:
    row = db.get(InventoryWorkplace, workplace_id)
    if row is None:
        raise _not_found()
    return row


def _person(row: InventoryPosition) -> PersonOut | None:
    if row.person_oid is None:
        return None
    return PersonOut(oid=row.person_oid, name=row.person_name, upn=row.person_upn)


def person_label(row: InventoryPosition) -> str:
    if row.person_oid:
        return row.person_name
    return f"{row.person_text} (ohne Konto)" if row.person_text else "unbesetzt"


@dataclass(frozen=True)
class PositionState:
    """Gemeinsame Angaben einer Stelle, um vorher und nachher zu vergleichen."""

    name: str
    department: str
    staff_group: str
    note: str
    person: tuple[str | None, str]
    person_label: str
    outside_list: bool


def position_state(db: Session, row: InventoryPosition) -> PositionState:
    department = db.get(InventoryDepartment, row.department_id) if row.department_id else None
    return PositionState(
        name=row.name,
        department=department.name if department else "keine",
        staff_group=row.staff_group or "",
        note=row.note or "",
        person=(row.person_oid, "" if row.person_oid else row.person_text),
        person_label=person_label(row),
        outside_list=bool(row.outside_list),
    )


def _short(text: str, limit: int = 120) -> str:
    return text if len(text) <= limit else f"{text[: limit - 1]}…"


def state_changes(before: PositionState, after: PositionState) -> dict[str, str]:
    """Geänderte Angaben: Bezeichnung des Felds → Text für den Verlauf.

    Die Besetzung steht vorn und sehr lange Namen sind gekürzt, damit alte und neue Person immer
    in den Eintrag passen (höchstens 400 Zeichen).
    """
    changes: dict[str, str] = {}
    if before.person != after.person:
        changes["Besetzung"] = (
            f"Besetzung: {_short(before.person_label)} → {_short(after.person_label)}"
        )
    if before.name != after.name:
        changes["Bezeichnung"] = f"Bezeichnung: {before.name} → {after.name}"
    if before.department != after.department:
        changes["Abteilung"] = f"Abteilung: {before.department} → {after.department}"
    if before.staff_group != after.staff_group:
        changes["Beschäftigungsgruppe"] = "Beschäftigungsgruppe geändert"
    if before.note != after.note:
        changes["Notiz"] = "Notiz geändert"
    if before.outside_list != after.outside_list:
        changes["Personalliste"] = (
            "Steht nicht in der Personalliste (erwartet)"
            if after.outside_list
            else "Wird in der Personalliste erwartet"
        )
    return changes


def record_changes(
    db: Session,
    user: CurrentUser,
    row: InventoryPosition,
    before: PositionState,
    lead: str = "Geändert",
) -> list[str]:
    """Schreibt geänderte gemeinsame Angaben in den Verlauf der Stelle.

    Diesen Verlauf zeigen IT-Bestand und Lizenzverwaltung. Liefert die geänderten Felder.
    """
    changes = state_changes(before, position_state(db, row))
    if changes:
        add_staff_event(db, user, f"{lead}: " + "; ".join(changes.values()), position_id=row.id)
    return list(changes)


def _site_names(db: Session) -> dict[int, str]:
    """Standort (Gebäude) je Raum."""
    return dict(
        db.execute(
            select(InventoryRoom.id, InventorySite.name)
            .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
            .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
            .join(InventorySite, InventorySite.id == InventorySection.site_id)
        ).all()
    )


def _links(db: Session) -> list[tuple[int, int]]:
    """Paare (Arbeitsplatz, Stelle)."""
    return [
        (workplace_id, position_id)
        for workplace_id, position_id in db.execute(
            select(InventoryWorkplacePosition.workplace_id, InventoryWorkplacePosition.position_id)
        ).all()
    ]


def _hardware_counts(db: Session, column: str) -> dict[int, int]:
    attr = getattr(InventoryHardware, column)
    return dict(
        db.execute(
            select(attr, func.count())
            .where(attr.is_not(None), InventoryHardware.status == STATUS_ACTIVE)
            .group_by(attr)
        ).all()
    )


def _hardware_of(db: Session, **where: int) -> list[HardwareSummary]:
    ((column, value),) = where.items()
    rows = db.scalars(
        select(InventoryHardware)
        .where(
            getattr(InventoryHardware, column) == value, InventoryHardware.status == STATUS_ACTIVE
        )
        .order_by(func.lower(InventoryHardware.label), InventoryHardware.id)
    ).all()
    return _device_summaries(db, list(rows))


def _device_summaries(db: Session, rows: list[InventoryHardware]) -> list[HardwareSummary]:
    """Geräte wie in der Hardware-Liste: mit Zuordnung, Garantie und Verwendung."""
    if not rows:
        return []
    kinds, models = _names(db)
    places, known, guarantees = _places(db), holders(db), warranties(db)
    use, departments = usages(db, rows), department_refs(db)
    return [
        _summary(row, kinds, models, places, known, guarantees, use.get(row.id), departments)
        for row in rows
    ]


def _sites_text(names: set[str]) -> str:
    return ", ".join(sorted(names, key=str.casefold))


def position_summaries(db: Session, only: int | None = None) -> list[PositionSummary]:
    query = select(InventoryPosition)
    if only is not None:
        query = query.where(InventoryPosition.id == only)
    rows = db.scalars(query.order_by(InventoryPosition.number, InventoryPosition.id)).all()
    departments = department_refs(db)
    rooms_of_workplace = dict(
        db.execute(select(InventoryWorkplace.id, InventoryWorkplace.room_id)).all()
    )
    sites = _site_names(db)
    workplaces_of: dict[int, list[int]] = {}
    for workplace_id, position_id in _links(db):
        workplaces_of.setdefault(position_id, []).append(workplace_id)
    hardware = _hardware_counts(db, "position_id")
    last = last_list_at(db)
    pools = _pool_counts(db)
    successors = {
        row.position_id: SuccessorOut(
            entry_id=row.id,
            name=f"{row.first_name} {row.last_name}",
            first_day=row.first_day,
            leave_on=row.leave_on,
            confirmed=row.person_oid is not None,
            person_oid=row.person_oid,
        )
        for row in running(db, None if only is None else [only])
    }
    uses = position_uses(db, list(rows), _places(db))
    result: list[PositionSummary] = []
    for row in rows:
        own = workplaces_of.get(row.id, [])
        department = departments.get(row.department_id or 0)
        names = {
            sites[room]
            for room in (rooms_of_workplace.get(workplace_id) for workplace_id in own)
            if room is not None and room in sites
        }
        result.append(
            PositionSummary(
                id=row.id,
                number=row.number,
                former_numbers=row.former_numbers,
                name=row.name,
                department_id=row.department_id,
                department=department.name if department else "",
                department_ref=department,
                person=_person(row),
                person_text="" if row.person_oid else row.person_text,
                staff_group=row.staff_group,
                workplaces=len(own),
                hardware=hardware.get(row.id, 0),
                sites=_sites_text(names),
                created_at=row.created_at,
                hidden=not row.person_oid and not own and not hardware.get(row.id, 0),
                list_status=list_status(row, last),
                pool_workplaces=pools.get(row.department_id, 0) if row.department_id else 0,
                successor=successors.get(row.id),
                seats=uses[row.id].seats,
                kinds=uses[row.id].kinds,
                todo=uses[row.id].todo,
            )
        )
    return result


def _pool_counts(db: Session) -> dict[int, int]:
    """Zahl der Pool-Arbeitsplätze je Abteilung."""
    return {
        department_id: int(count)
        for department_id, count in db.execute(
            select(InventoryWorkplace.department_id, func.count())
            .where(InventoryWorkplace.pool.is_(True))
            .where(InventoryWorkplace.department_id.is_not(None))
            .group_by(InventoryWorkplace.department_id)
        ).all()
        if department_id is not None
    }


def position_out(db: Session, row: InventoryPosition) -> PositionOut:
    found = position_summaries(db, row.id)
    if not found:
        # Gleichzeitig gelöscht: Gespeichert war die Änderung, die Stelle gibt es nicht mehr
        raise _not_found()
    summary = found[0]
    places = _places(db)
    workplaces = db.scalars(
        select(InventoryWorkplace)
        .join(
            InventoryWorkplacePosition,
            InventoryWorkplacePosition.workplace_id == InventoryWorkplace.id,
        )
        .where(InventoryWorkplacePosition.position_id == row.id)
        .order_by(InventoryWorkplace.number)
    ).all()
    stocks = stock_of(db, list(workplaces))
    briefs = [
        SeatedWorkplaceOut(
            id=entry.id,
            number=entry.number,
            name=entry.name,
            shared=entry.shared,
            place=places.get(entry.room_id) if entry.room_id else None,
            lacking=[
                MissingPart(label=label, count=count)
                for label, count in stocks[entry.id].lacking.items()
            ],
        )
        for entry in workplaces
    ]
    sharing: dict[int, int] = dict(
        db.execute(
            select(InventoryWorkplacePosition.workplace_id, func.count())
            .where(InventoryWorkplacePosition.workplace_id.in_([entry.id for entry in briefs]))
            .group_by(InventoryWorkplacePosition.workplace_id)
        ).all()
    )
    via_workplaces = [
        WorkplaceHardwareOut(
            workplace=brief,
            positions=sharing.get(brief.id, 1),
            devices=devices,
        )
        for brief in briefs
        if (devices := _hardware_of(db, workplace_id=brief.id))
    ]
    pool_list: list[PoolWorkplaceOut] = []
    pool_positions = 0
    if row.department_id is not None:
        for entry in workplace_summaries(db, department_pool=row.department_id):
            pool_list.append(
                PoolWorkplaceOut(
                    id=entry.id,
                    number=entry.number,
                    name=entry.name,
                    shared=entry.shared,
                    place=entry.place,
                    pool=True,
                    purpose=entry.purpose,
                    complete=entry.complete,
                    missing=entry.missing,
                )
            )
        if pool_list:
            pool_positions = int(
                db.scalar(
                    select(func.count())
                    .select_from(InventoryPosition)
                    .where(InventoryPosition.department_id == row.department_id)
                )
                or 0
            )
    return PositionOut(
        **summary.model_dump(),
        note=row.note,
        workplace_list=briefs,
        pool_list=pool_list,
        pool_positions=pool_positions,
        hardware_list=_hardware_of(db, position_id=row.id),
        workplace_hardware=via_workplaces,
        events=_events(db, position_id=row.id),
    )


def equipment(db: Session, workplace: InventoryWorkplace, stock: Stock) -> Equipment | None:
    """Vorlage des Arbeitsplatzes mit den Geräten, die sie erfüllen."""
    if stock.kit is None:
        return None
    # In einem Zug gelesen, nicht je Zeile der Vorlage
    needed = [*(device for slot in stock.slots for device in slot.devices), *stock.others]
    summaries = {entry.id: entry for entry in _device_summaries(db, needed)}

    def out(devices: list[InventoryHardware]) -> list[HardwareSummary]:
        return [summaries[device.id] for device in devices]

    return Equipment(
        kit=stock.kit,
        complete=stock.missing == 0,
        missing=stock.missing,
        rows=[
            EquipmentRow(
                label=slot.label,
                need=slot.need,
                have=len(slot.devices),
                kinds=slot.kinds,
                devices=out(slot.devices),
            )
            for slot in stock.slots
        ],
        others=out(stock.others),
    )


def workplace_summaries(
    db: Session, only: int | None = None, department_pool: int | None = None
) -> list[WorkplaceSummary]:
    query = select(InventoryWorkplace)
    if only is not None:
        query = query.where(InventoryWorkplace.id == only)
    if department_pool is not None:
        # Nur die Pool-Arbeitsplätze dieser Abteilung
        query = query.where(
            InventoryWorkplace.pool.is_(True),
            InventoryWorkplace.department_id == department_pool,
        )
    rows = db.scalars(query.order_by(InventoryWorkplace.number, InventoryWorkplace.id)).all()
    places = _places(db)
    sites = _site_names(db)
    spots = room_spots(db)
    kits = {row.id: row.name for row in db.scalars(select(InventoryKit)).all()}
    purposes = {row.id: row.name for row in db.scalars(select(InventoryWorkplacePurpose)).all()}
    departments = department_refs(db)
    positions = {row.id: row for row in db.scalars(select(InventoryPosition)).all()}
    positions_of: dict[int, list[PositionBrief]] = {}
    for workplace_id, position_id in _links(db):
        position = positions.get(position_id)
        if position is not None:
            positions_of.setdefault(workplace_id, []).append(position_brief(position))
    stocks = stock_of(db, list(rows))
    kind_names = {row.id: row.name for row in db.scalars(select(InventoryKind)).all()}
    result: list[WorkplaceSummary] = []
    for row in rows:
        stock = stocks[row.id]
        spot = spots.get(row.room_id) if row.room_id else None
        department = departments.get(row.department_id or 0)
        seated = sorted(positions_of.get(row.id, []), key=lambda entry: entry.number)
        sitting = (
            [row.department_id]
            if row.pool
            else [positions[entry.id].department_id for entry in seated]
        )
        result.append(
            WorkplaceSummary(
                id=row.id,
                number=row.number,
                former_numbers=row.former_numbers,
                name=row.name,
                shared=row.shared,
                pool=row.pool,
                purpose_id=row.purpose_id,
                purpose=purposes.get(row.purpose_id) if row.purpose_id else None,
                department_id=row.department_id,
                department=department.name if department else None,
                department_ref=department,
                departments=sorted({entry for entry in sitting if entry is not None}),
                room_id=row.room_id,
                place=places.get(row.room_id) if row.room_id else None,
                positions=seated,
                kit_id=row.kit_id,
                kit=kits.get(row.kit_id) if row.kit_id else None,
                complete=stock.missing == 0 if stock.kit is not None else None,
                missing=stock.missing,
                lacking=[
                    MissingPart(label=label, count=count) for label, count in stock.lacking.items()
                ],
                todo=stock.missing > 0 and any(entry.person_name for entry in seated),
                kinds=kind_counts(stock, kind_names),
                site=sites.get(row.room_id) if row.room_id else None,
                site_id=spot.site_id if spot else None,
                room=spot.room if spot else None,
                floor=spot.floor if spot else None,
                created_at=row.created_at,
            )
        )
    return result


def workplace_out(db: Session, row: InventoryWorkplace) -> WorkplaceOut:
    summary = workplace_summaries(db, row.id)[0]
    place = room_place(db, row.room_id)
    return WorkplaceOut(
        **summary.model_dump(),
        note=row.note,
        location=LocationOut(**vars(place)) if place else None,
        site_ref=site_ref(db, place.site_id) if place else None,
        spot_x=row.spot_x if row.room_id else None,
        spot_y=row.spot_y if row.room_id else None,
        hardware_list=_hardware_of(db, workplace_id=row.id),
        equipment=equipment(db, row, stock_of(db, [row])[row.id]),
        events=_events(db, workplace_id=row.id),
        pool_positions=_department_positions(db, row.department_id) if row.pool else [],
    )


def _department_positions(db: Session, department_id: int | None) -> list[PositionBrief]:
    """Stellen einer Abteilung (für „Wer ihn nutzen kann“ am Pool-Arbeitsplatz)."""
    if department_id is None:
        return []
    return [
        position_brief(position)
        for position in db.scalars(
            select(InventoryPosition)
            .where(InventoryPosition.department_id == department_id)
            .order_by(InventoryPosition.number)
        )
    ]


# --- Personen aus Entra -----------------------------------------------------------------------


@router.get("/people")
def search_people(
    user: Editor,
    finder: Annotated[PeopleFinder, Depends(get_people_finder)],
    q: Annotated[str, Query(min_length=2, max_length=60)],
) -> list[PersonOut]:
    """Personen aus Entra für die Besetzung einer Stelle (nur für Bearbeiter)."""
    try:
        people = finder(q)
    except PeopleError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Die Suche in Entra ist gerade nicht möglich. {exc}",
        ) from exc
    return [PersonOut(**vars(person)) for person in people]


# --- Nummernkreise ----------------------------------------------------------------------------


def number_ranges(db: Session) -> list[NumberRangeOut]:
    # Spät importiert: renumber.py baut auf diesem Modul auf
    from werkbank.modules.inventory.renumber import plan_for

    outdated = {
        "stelle": len(plan_for(db, "stelle").changes),
        "arbeitsplatz": len(plan_for(db, "arbeitsplatz").changes),
    }
    rows = {row.key: row for row in db.scalars(select(InventoryNumberRange)).all()}
    result: list[NumberRangeOut] = []
    for key, label in RANGE_LABELS.items():
        row = rows.get(key)
        prefix = row.prefix if row else ""
        value = row.next_value if row else 1
        result.append(
            NumberRangeOut(
                key=key,
                label=label,
                prefix=prefix,
                next_number=format_number(prefix, value),
                outdated=outdated.get(key, 0),
            )
        )
    # Spät importiert: Racks hängen selbst am IT-Bestand
    from werkbank.modules.racks.names import (
        ACCESS_POINT_RANGE,
        access_point_prefix,
        next_number_of,
        next_rack_number,
        rack_prefix,
    )
    from werkbank.modules.racks.plan_models import PlanPlace

    for key, label in RACK_RANGE_LABELS.items():
        if key == ACCESS_POINT_RANGE:
            prefix = access_point_prefix(db)
            value = next_number_of(db, PlanPlace.name, prefix)
        else:
            prefix = rack_prefix(db, key)
            value = next_rack_number(db, prefix)
        number = format_number(prefix, value)
        result.append(NumberRangeOut(key=key, label=label, prefix=prefix, next_number=number))
    return result


@router.get("/number-ranges")
def read_number_ranges(user: Reader, db: DbDep) -> list[NumberRangeOut]:
    return number_ranges(db)


@router.put("/number-ranges/{key}")
def update_number_range(
    request: Request,
    key: Literal[
        "stelle",
        "arbeitsplatz",
        "vorgang",
        "verleih",
        "ausgabe",
        "rueckgabe",
        "rack_server",
        "rack_verteiler",
        "access_point",
    ],
    body: NumberRangeIn,
    user: Editor,
    db: DbDep,
) -> list[NumberRangeOut]:
    """Neues Präfix für neue Einträge; die Zahl läuft weiter. Mit ``renumber`` bekommen es auch
    die vorhandenen Stellen bzw. Arbeitsplätze, in derselben Transaktion."""
    from werkbank.modules.inventory.renumber import apply
    from werkbank.modules.racks.names import access_point_prefix, prefix_clash, rack_prefix

    if body.renumber is not None:
        if key not in ("stelle", "arbeitsplatz"):
            raise _invalid("Umstellen lassen sich nur Stellen und Arbeitsplätze.")
        # Vor jeder anderen Sperre, siehe dort
        lock_changes(db)
    is_rack = key in RACK_RANGE_LABELS
    if is_rack and body.prefix[-1].isdigit():
        # Sonst wäre nicht klar, wo das Präfix endet und die Nummer beginnt
        raise _invalid("Das Präfix für Racks und Access Points darf nicht mit einer Ziffer enden.")
    if used_by := prefix_clash(db, key, body.prefix):
        raise _invalid(f"„{body.prefix}“ nutzen schon die {used_by}. Bitte ein anderes wählen.")
    # Bis zum ersten Speichern gilt das vorgegebene Präfix
    default = access_point_prefix(db) if key == "access_point" else rack_prefix(db, key)
    db.execute(
        insert(InventoryNumberRange)
        .values(key=key, prefix=default if is_rack else "", next_value=1)
        .on_conflict_do_nothing()
    )
    row = db.get_one(InventoryNumberRange, key, with_for_update=True)
    before = row.prefix
    details: dict[str, object] = {"kreis": key, "vorher": before, "nachher": body.prefix}
    if body.renumber is not None and key in ("stelle", "arbeitsplatz"):
        try:
            details["umgestellt"] = apply(db, user, key, body.prefix, body.renumber)
        except OperationalError as exc:
            db.rollback()
            if getattr(exc.orig, "sqlstate", None) != DEADLOCK:
                raise
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Gerade wird dort viel geändert. Bitte gleich noch einmal versuchen.",
                headers={"Retry-After": str(WAIT_SECONDS)},
            ) from None
    row.prefix = body.prefix
    _audit(
        db,
        request,
        user,
        "nummernkreis",
        "nummernkreis",
        0,
        details,
    )
    db.commit()
    return number_ranges(db)


@router.post("/number-ranges/{key}/renumber/preview")
def preview_renumbering(
    key: Literal["stelle", "arbeitsplatz"], body: NumberRangePreviewIn, user: Editor, db: DbDep
) -> BulkPreview:
    """Was sich ändert, wenn auch die vorhandenen Einträge das Präfix bekommen."""
    from werkbank.modules.inventory.renumber import preview

    return preview(db, key, body.prefix)


# --- Stellen ----------------------------------------------------------------------------------


def _position_details(row: InventoryPosition) -> dict[str, object]:
    """Ins Audit-Log: Kennungen der Stelle, ob besetzt, aber keine Namen von Personen."""
    return {
        "nummer": row.number,
        "abteilung": row.department_id,
        "besetzt": row.person_oid is not None,
    }


def _found(needle: str, values: list[str | None]) -> bool:
    return any(needle in (value or "").casefold() for value in values)


POSITION_SORTS: dict[str, Callable[[PositionSummary], object]] = {
    "stelle": lambda entry: entry.name,
    "nummer": lambda entry: entry.number,
    "person": lambda entry: entry.person.name if entry.person else (entry.person_text or None),
    "abteilung": lambda entry: entry.department,
    "arbeitsplaetze": lambda entry: entry.workplaces,
    "hardware": lambda entry: sum(part.count for part in entry.kinds),
    "standorte": lambda entry: entry.sites,
    "angelegt": lambda entry: entry.created_at,
}
POSITION_GROUPS: dict[str, Callable[[PositionSummary], str]] = {
    "abteilung": lambda entry: entry.department,
    "besetzung": lambda entry: (
        "besetzt" if entry.person else ("ohne Konto" if entry.person_text else "unbesetzt")
    ),
    "standorte": lambda entry: entry.sites,
}


# Filter nach Abteilung; 0 = ohne
DepartmentQuery = Annotated[int | None, Query(ge=0, le=MAX_DB_ID)]
PositionFilter = Literal["alle", "besetzt", "unbesetzt", "wechsel"]
ListFilter = Literal["", "fehlt", "ausserhalb"]


def _position_filter(entry: PositionSummary, filter_: PositionFilter) -> bool:
    occupied = entry.person is not None or bool(entry.person_text)
    match filter_:
        case "besetzt":
            return occupied
        case "unbesetzt":
            return not occupied
        case "wechsel":
            return entry.successor is not None
        case _:
            return True


def _present(db: Session, wanted: Collection[int | None]) -> list[DepartmentRef]:
    """Abteilungen zur Auswahl im Filter, nach Name."""
    return [ref for key, ref in department_refs(db).items() if key in wanted]


def chosen_positions(
    rows: list[PositionSummary],
    filter_: PositionFilter,
    liste: ListFilter,
    reason: PositionReason | Literal[""],
    hidden: bool,
    department: int | None = None,
) -> list[PositionSummary]:
    """Filter der Liste (``department``: 0 = ohne). Der Filter zur Personalliste und ein Grund aus
    „Zu klären“ zeigen auch die sonst ausgeblendeten Stellen (freie, ohne Konto)."""
    return [
        entry
        for entry in rows
        if _position_filter(entry, filter_)
        and (department is None or (entry.department_id or 0) == department)
        and (not liste or entry.list_status == liste)
        and (not reason or any(todo.reason == reason for todo in entry.todo))
        and (hidden or liste or reason or not entry.hidden)
    ]


def filtered_positions(rows: list[PositionSummary], q: str) -> list[PositionSummary]:
    """Stellen, die zur Suche passen (Nummer, Name, Person, Abteilung, Arbeitsplätze)."""
    needle = q.strip().casefold()
    if not needle:
        return rows
    return [
        entry
        for entry in rows
        if _found(
            needle,
            [
                entry.number,
                entry.former_numbers,
                entry.name,
                entry.person.name if entry.person else "",
                entry.person.upn if entry.person else "",
                entry.person_text,
                entry.staff_group,
                entry.department,
                entry.sites,
                *(
                    text
                    for seat in entry.seats
                    for text in (seat.number, seat.place, seat.room and room_label(seat.room))
                ),
            ],
        )
    ]


def arranged_positions(
    rows: list[PositionSummary], sort: str, group: str
) -> tuple[list[PositionSummary], list[GroupCount]]:
    """Sortiert (Vorgabe: Bezeichnung) und bei Gruppierung nach Gruppen zusammengelegt."""
    rows = ordered(rows, sort, POSITION_SORTS, "stelle-auf", lambda entry: entry.id)
    return grouped(rows, group, POSITION_GROUPS)


@router.get("/positions")
def list_positions(
    user: Reader,
    db: DbDep,
    q: Annotated[str, Query(max_length=100)] = "",
    offset: Annotated[int, Query(ge=0, le=1_000_000)] = 0,
    limit: Annotated[int, Query(ge=1, le=PAGE_MAX)] = PAGE_SIZE,
    sort: SortQuery = "",
    group: GroupQuery = "",
    hidden: Annotated[bool, Query()] = False,
    liste: Annotated[ListFilter, Query()] = "",
    filter_: Annotated[PositionFilter, Query(alias="filter")] = "alle",
    reason: Annotated[PositionReason | Literal[""], Query()] = "",
    department: DepartmentQuery = None,
) -> PositionListOut:
    """Stellen seitenweise; ``q`` sucht in Nummer, Name, Person, Abteilung und Arbeitsplätzen.

    Stellen ohne Konto in Entra und ohne Arbeitsplatz und Hardware zeigt die Liste nur mit
    ``hidden=true``; sie gehören zum gemeinsamen Stellenplan, sind für den IT-Bestand aber leer.
    """
    everything = position_summaries(db)
    found = chosen_positions(
        filtered_positions(everything, q), filter_, liste, reason, True, department
    )
    hidden_count = sum(1 for entry in found if entry.hidden)
    found = chosen_positions(found, "alle", liste, reason, hidden)
    rows, groups = arranged_positions(found, sort, group)
    # Zahlen an den Filtern: ohne Suche und Grund, aber passend zu den übrigen Filtern
    shown = chosen_positions(everything, "alle", liste, "", hidden, department)
    return PositionListOut(
        items=rows[offset : offset + limit],
        total=len(rows),
        ids=[entry.id for entry in rows],
        groups=groups,
        hidden=hidden_count,
        counts={
            key: sum(_position_filter(entry, key) for entry in shown)
            for key in get_args(PositionFilter)
        },
        todo=todo_summary((entry.id, entry.todo) for entry in everything),
        departments=_present(db, {entry.department_id for entry in everything}),
    )


@router.post("/positions", status_code=status.HTTP_201_CREATED)
def create_position(request: Request, body: PositionIn, user: Editor, db: DbDep) -> PositionOut:
    department = _department(db, body.department_id)
    row = InventoryPosition(
        number=next_number(db, "stelle", InventoryPosition),
        name=body.name,
        department_id=department.id if department else None,
        person_oid=body.person.oid if body.person else None,
        person_name=body.person.name if body.person else "",
        person_upn=body.person.upn if body.person else "",
        person_text="" if body.person else body.person_text,
        staff_group=body.staff_group,
        note=body.note,
        outside_list=bool(body.outside_list),
    )
    db.add(row)
    db.flush()
    add_staff_event(db, user, "Stelle angelegt", position_id=row.id)
    if body.person:
        add_staff_event(db, user, f"Besetzt durch {body.person.name}", position_id=row.id)
    _audit(db, request, user, "stelle_angelegt", "stelle", row.id, _position_details(row))
    db.commit()
    db.refresh(row)
    return position_out(db, row)


@router.get("/positions/{position_id}")
def read_position(position_id: ObjectId, user: Reader, db: DbDep) -> PositionOut:
    return position_out(db, _position(db, position_id))


@router.get("/positions/{position_id}/links")
def read_position_links(position_id: ObjectId, user: Reader, db: DbDep) -> PositionLinksOut:
    """Zuständigkeiten der Stelle, dazu Software und Verleih der Person darauf."""
    return position_links(db, user, _position(db, position_id))


@router.put("/positions/{position_id}")
def update_position(
    request: Request, position_id: ObjectId, body: PositionIn, user: Editor, db: DbDep
) -> PositionOut:
    lock_changes(db)
    row = _position(db, position_id)
    department = _department(db, body.department_id)
    devices = change_person(
        db,
        user,
        row,
        body.person.oid if body.person else None,
        body.person.name if body.person else body.person_text,
        body.devices,
    )
    before = _position_details(row)
    state = position_state(db, row)
    if body.outside_list is not None:
        row.outside_list = body.outside_list
    row.name = body.name
    row.department_id = department.id if department else None
    row.staff_group = body.staff_group
    row.person_text = "" if body.person else body.person_text
    row.note = body.note
    row.person_oid = body.person.oid if body.person else None
    # Name und Anmeldename aktualisieren, auch wenn dieselbe Person gewählt bleibt
    row.person_name = body.person.name if body.person else ""
    row.person_upn = body.person.upn if body.person else ""
    if record_changes(db, user, row, state):
        _audit(
            db,
            request,
            user,
            "stelle_geaendert",
            "stelle",
            row.id,
            {
                "vorher": before,
                "nachher": _position_details(row),
                **({"geraete": devices} if devices else {}),
            },
        )
    db.commit()
    db.refresh(row)
    return position_out(db, row)


@router.get("/positions/{position_id}/devices")
def read_position_devices(position_id: ObjectId, user: Reader, db: DbDep) -> PositionDevices | None:
    """Geräte der Person an der Stelle, über die ein Wechsel entscheidet; None: keine."""
    return next(iter(devices_of(db, [_position(db, position_id)])), None)


@router.delete("/positions/{position_id}")
def delete_position(request: Request, position_id: ObjectId, user: Editor, db: DbDep) -> DeletedOut:
    """Löscht eine Stelle, an der nichts mehr hängt (`personnel_list.Usage`)."""
    row = _position(db, position_id)
    # Zuerst die Vorgänge der Prüfung (Sperr-Reihenfolge wie beim Entscheiden: Vorgänge vor
    # Stellen); scheitert das Löschen später, rollt das mit zurück.
    # Spät importiert: die Prüfungen hängen selbst an diesem Modul
    from werkbank.modules.inventory.position_reviews import forget_positions

    forget_positions(db, [row.id], user.display_name)
    used = usage(db, {row.id})[row.id]
    if used.blocker:
        raise _conflict(used.refusal)
    details = _position_details(row)
    db.delete(row)
    _audit(db, request, user, "stelle_geloescht", "stelle", position_id, details)
    db.commit()
    return DeletedOut(id=position_id)


# --- Arbeitsplätze ----------------------------------------------------------------------------


def _workplace_details(row: InventoryWorkplace, position_ids: list[int]) -> dict[str, object]:
    return {
        "nummer": row.number,
        "bezeichnung": row.name,
        "raum": row.room_id,
        "geteilt": row.shared,
        "pool": row.pool,
        "zweck": row.purpose_id,
        "abteilung": row.department_id,
        "vorlage": row.kit_id,
        "stellen": sorted(position_ids),
    }


def _check_pool(db: Session, body: WorkplaceIn) -> tuple[int | None, int | None]:
    """Zweck und Abteilung eines Pool-Arbeitsplatzes; bei anderen Arbeitsplätzen beide leer."""
    if not body.pool:
        return None, None
    if body.position_ids:
        raise _invalid(
            "Ein Pool-Arbeitsplatz gehört keiner Stelle. Entferne die Stellen oder wähle "
            "„Einzelarbeitsplatz“ bzw. „Geteilter Arbeitsplatz“."
        )
    if body.purpose_id is None:
        raise _invalid("Bitte wähle den Zweck des Pool-Arbeitsplatzes.")
    if db.get(InventoryWorkplacePurpose, body.purpose_id) is None:
        raise _invalid("Unbekannter Zweck")
    if body.department_id is not None and db.get(InventoryDepartment, body.department_id) is None:
        raise _invalid("Unbekannte Abteilung")
    return body.purpose_id, body.department_id


def _check_workplace(
    db: Session, body: WorkplaceIn
) -> tuple[list[InventoryPosition], int | None, int | None]:
    position_ids = list(dict.fromkeys(body.position_ids))
    if not body.shared and not body.pool and len(position_ids) > 1:
        raise _invalid(
            "Ein Einzelarbeitsplatz gehört zu höchstens einer Stelle. Wähle „geteilt“ oder "
            "entferne die übrigen Stellen."
        )
    positions = (
        list(
            db.scalars(
                select(InventoryPosition)
                .where(InventoryPosition.id.in_(position_ids))
                .order_by(InventoryPosition.id)
                .with_for_update(read=True, key_share=True)
            ).all()
        )
        if position_ids
        else []
    )
    if len(positions) != len(position_ids):
        raise _invalid("Unbekannte Stelle")
    room_id = body.room_id
    if room_id is not None and db.get(InventoryRoom, room_id) is None:
        raise _invalid("Unbekannter Raum")
    kit_id = body.kit_id
    if kit_id is not None and db.get(InventoryKit, kit_id) is None:
        raise _invalid("Unbekannte Vorlage")
    order = {position_id: index for index, position_id in enumerate(position_ids)}
    positions.sort(key=lambda entry: order[entry.id])
    return positions, room_id, kit_id


def _workplace_position_ids(db: Session, workplace_id: int) -> list[int]:
    return list(
        db.scalars(
            select(InventoryWorkplacePosition.position_id).where(
                InventoryWorkplacePosition.workplace_id == workplace_id
            )
        ).all()
    )


def _set_positions(
    db: Session, user: CurrentUser, row: InventoryWorkplace, positions: list[InventoryPosition]
) -> list[str]:
    """Setzt die Stellen; liefert Texte für den Verlauf und vermerkt es bei den Stellen."""
    before = set(_workplace_position_ids(db, row.id))
    after = {position.id for position in positions}
    texts: list[str] = []
    for position in positions:
        if position.id not in before:
            db.add(InventoryWorkplacePosition(workplace_id=row.id, position_id=position.id))
            texts.append(f"Stelle hinzugefügt: {position_label(position)}")
            add_staff_event(
                db,
                user,
                f"Arbeitsplatz verknüpft: {workplace_label(row)}",
                position_id=position.id,
            )
    removed = before - after
    if removed:
        db.execute(
            delete(InventoryWorkplacePosition).where(
                InventoryWorkplacePosition.workplace_id == row.id,
                InventoryWorkplacePosition.position_id.in_(removed),
            )
        )
        for position in db.scalars(
            select(InventoryPosition).where(InventoryPosition.id.in_(removed))
        ).all():
            texts.append(f"Stelle entfernt: {position_label(position)}")
            add_staff_event(
                db,
                user,
                f"Arbeitsplatz entfernt: {workplace_label(row)}",
                position_id=position.id,
            )
    return texts


def _workplace_filter(entry: WorkplaceSummary, filter_: str) -> bool:
    if filter_ == "einzeln":
        return not entry.shared and not entry.pool
    if filter_ == "geteilt":
        return entry.shared and not entry.pool
    if filter_ == "pool":
        return entry.pool
    if filter_ == "frei":
        # Pool-Arbeitsplätze haben absichtlich keine Stelle und sind nicht „frei“
        return not entry.positions and not entry.pool
    if filter_ == "unvollstaendig":
        return entry.complete is False
    if filter_ == "vollstaendig":
        return entry.complete is True
    return True


WorkplaceFilter = Literal[
    "alle", "einzeln", "geteilt", "pool", "frei", "unvollstaendig", "vollstaendig"
]


def _workplace_type(entry: WorkplaceSummary) -> str:
    if entry.pool:
        return "Pool"
    return "geteilt" if entry.shared else "einzeln"


def _equipment_rank(entry: WorkplaceSummary) -> int | None:
    """Ausstattung zum Sortieren: fehlende Geräte; ohne Vorlage leer."""
    return None if entry.complete is None else entry.missing


WORKPLACE_SORTS: dict[str, Callable[[WorkplaceSummary], object]] = {
    "arbeitsplatz": lambda entry: entry.number,
    "typ": _workplace_type,
    "ort": lambda entry: entry.place,
    "stellen": lambda entry: (
        (entry.positions[0].person_name or entry.positions[0].name) if entry.positions else None
    ),
    "ausstattung": _equipment_rank,
    "angelegt": lambda entry: entry.created_at,
}
WORKPLACE_GROUPS: dict[str, Callable[[WorkplaceSummary], str]] = {
    "typ": _workplace_type,
    # Mit ID: Gleichnamige Standorte gibt es in mehreren Städten
    "standort": lambda entry: f"{entry.site} #{entry.site_id}" if entry.site else "",
    "raum": lambda entry: entry.place or "",
    "vorlage": lambda entry: entry.kit or "",
}


def filtered_workplaces(
    everything: list[WorkplaceSummary],
    filter_: str,
    q: str,
    reason: str = "",
    site: int | None = None,
    department: int | None = None,
) -> list[WorkplaceSummary]:
    """Arbeitsplätze nach Filter, fehlendem Teil (``reason``, nur „Zu klären“), Standort,
    Abteilung und Suche (Nummer, Name, Raum, Vorlage, Zweck, Stellen)."""
    rows = [
        entry
        for entry in everything
        if _workplace_filter(entry, filter_)
        and (site is None or (entry.site_id or 0) == site)
        and (department is None or department in (entry.departments or [0]))
        and (not reason or (entry.todo and any(part.label == reason for part in entry.lacking)))
    ]
    needle = q.strip().casefold()
    if not needle:
        return rows
    return [
        entry
        for entry in rows
        if _found(
            needle,
            [
                entry.number,
                entry.former_numbers,
                entry.name,
                entry.place,
                entry.kit,
                entry.purpose,
                entry.department,
                "pool" if entry.pool else None,
                *(f"{brief.number} {brief.name} {brief.person_name}" for brief in entry.positions),
            ],
        )
    ]


def arranged_workplaces(
    rows: list[WorkplaceSummary], sort: str, group: str
) -> tuple[list[WorkplaceSummary], list[GroupCount]]:
    """Sortiert (Vorgabe: Nummer) und bei Gruppierung nach Gruppen zusammengelegt."""
    rows = ordered(rows, sort, WORKPLACE_SORTS, "arbeitsplatz-auf", lambda entry: entry.id)
    return grouped(rows, group, WORKPLACE_GROUPS)


@router.get("/workplaces")
def list_workplaces(
    user: Reader,
    db: DbDep,
    filter_: Annotated[WorkplaceFilter, Query(alias="filter")] = "alle",
    q: Annotated[str, Query(max_length=100)] = "",
    offset: Annotated[int, Query(ge=0, le=1_000_000)] = 0,
    limit: Annotated[int, Query(ge=1, le=PAGE_MAX)] = PAGE_SIZE,
    sort: SortQuery = "",
    group: GroupQuery = "",
    reason: Annotated[str, Query(max_length=80)] = "",
    site: Annotated[int | None, Query(ge=0, le=MAX_DB_ID)] = None,
    department: DepartmentQuery = None,
) -> WorkplaceListOut:
    """Arbeitsplätze seitenweise; ``q`` sucht in Nummer, Name, Raum, Vorlage und Stellen."""
    everything = workplace_summaries(db)
    rows, groups = arranged_workplaces(
        filtered_workplaces(everything, filter_, q, reason, site, department), sort, group
    )
    return WorkplaceListOut(
        items=rows[offset : offset + limit],
        total=len(rows),
        ids=[entry.id for entry in rows],
        groups=groups,
        counts={
            key: sum(_workplace_filter(entry, key) for entry in everything)
            for key in get_args(WorkplaceFilter)
        },
        todo=missing_summary(
            {
                entry.id: {part.label: part.count for part in entry.lacking}
                for entry in everything
                if entry.todo
            }
        ),
        sites=site_choices(db, (entry.site_id for entry in everything)),
        departments=_present(db, {key for entry in everything for key in entry.departments}),
    )


@router.get("/assignees")
def read_assignees(user: Reader, db: DbDep) -> AssigneesOut:
    """Stellen und Arbeitsplätze in Kurzform für Auswahlfelder."""
    places = _places(db)
    return AssigneesOut(
        positions=[
            PositionBrief(
                id=row.id,
                number=row.number,
                name=row.name,
                person_name=row.person_name if row.person_oid else "",
            )
            for row in db.scalars(select(InventoryPosition).order_by(InventoryPosition.number))
        ],
        workplaces=[
            WorkplaceBrief(
                id=row.id,
                number=row.number,
                name=row.name,
                shared=row.shared,
                place=places.get(row.room_id) if row.room_id else None,
                pool=row.pool,
            )
            for row in db.scalars(select(InventoryWorkplace).order_by(InventoryWorkplace.number))
        ],
    )


@router.post("/workplaces", status_code=status.HTTP_201_CREATED)
def create_workplace(request: Request, body: WorkplaceNew, user: Editor, db: DbDep) -> WorkplaceOut:
    # Erst die Reihe: Sonst hielten sich dies und das Umstellen der Nummern gegenseitig auf
    lock_changes(db)
    # Beim Anlegen ist der Raum Pflicht; bestehende Arbeitsplätze dürfen (noch) ohne sein.
    if body.room_id is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="Bitte wähle einen Raum."
        )
    if (body.spot_x is None) != (body.spot_y is None):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Bitte gib beide Werte für den Platz an oder lass beide leer.",
        )
    positions, room_id, kit_id = _check_workplace(db, body)
    purpose_id, department_id = _check_pool(db, body)
    row = InventoryWorkplace(
        number=next_number(db, "arbeitsplatz", InventoryWorkplace),
        name="",
        room_id=room_id,
        shared=body.shared and not body.pool,
        pool=body.pool,
        purpose_id=purpose_id,
        department_id=department_id,
        kit_id=kit_id,
        note=body.note,
        spot_x=round(body.spot_x, 2) if body.spot_x is not None else None,
        spot_y=round(body.spot_y, 2) if body.spot_y is not None else None,
    )
    db.add(row)
    db.flush()
    add_staff_event(db, user, "Arbeitsplatz angelegt", workplace_id=row.id)
    if room_id is not None:
        add_staff_event(
            db, user, f"Standort: {place_label(room_place(db, room_id))}", workplace_id=row.id
        )
    if row.spot_x is not None:
        add_staff_event(db, user, "Platz im Raum gesetzt", workplace_id=row.id)
    for text in _set_positions(db, user, row, positions):
        add_staff_event(db, user, text, workplace_id=row.id)
    _audit(
        db,
        request,
        user,
        "arbeitsplatz_angelegt",
        "arbeitsplatz",
        row.id,
        _workplace_details(row, [position.id for position in positions]),
    )
    db.commit()
    db.refresh(row)
    return workplace_out(db, row)


@router.get("/workplaces/{workplace_id}")
def read_workplace(workplace_id: ObjectId, user: Reader, db: DbDep) -> WorkplaceOut:
    return workplace_out(db, _workplace(db, workplace_id))


@router.put("/workplaces/{workplace_id}")
def update_workplace(
    request: Request, workplace_id: ObjectId, body: WorkplaceIn, user: Editor, db: DbDep
) -> WorkplaceOut:
    # Erst die Reihe: Sonst hielten sich dies und das Umstellen der Nummern gegenseitig auf
    lock_changes(db)
    row = _workplace(db, workplace_id)
    positions, room_id, kit_id = _check_workplace(db, body)
    purpose_id, department_id = _check_pool(db, body)
    shared = body.shared and not body.pool
    before = _workplace_details(row, _workplace_position_ids(db, row.id))
    changes: list[str] = []
    if row.shared != shared or row.pool != body.pool:
        changes.append("Typ: " + ("Pool" if body.pool else "geteilt" if shared else "einzeln"))
    if row.purpose_id != purpose_id:
        new_purpose = db.get(InventoryWorkplacePurpose, purpose_id) if purpose_id else None
        changes.append(f"Zweck: {new_purpose.name if new_purpose else 'keiner'}")
    if row.department_id != department_id:
        new_department = db.get(InventoryDepartment, department_id) if department_id else None
        changes.append(f"Abteilung: {new_department.name if new_department else 'keine'}")
    if row.room_id != room_id:
        changes.append(
            f"Standort: {place_label(room_place(db, row.room_id))} → "
            f"{place_label(room_place(db, room_id))}"
        )
    if row.kit_id != kit_id:
        old = db.get(InventoryKit, row.kit_id) if row.kit_id else None
        new = db.get(InventoryKit, kit_id) if kit_id else None
        changes.append(
            f"Ausstattung: {old.name if old else 'keine Vorlage'} → "
            f"{new.name if new else 'keine Vorlage'}"
        )
    if row.note != body.note:
        changes.append("Notiz geändert")
    row.shared = shared
    row.pool = body.pool
    row.purpose_id = purpose_id
    row.department_id = department_id
    if row.room_id != room_id:
        # Neuer Raum: der Platz im alten Raum passt nicht mehr
        row.spot_x = None
        row.spot_y = None
    row.room_id = room_id
    row.kit_id = kit_id
    row.note = body.note
    changes.extend(_set_positions(db, user, row, positions))
    if changes:
        add_staff_event(db, user, "Geändert: " + "; ".join(changes), workplace_id=row.id)
        _audit(
            db,
            request,
            user,
            "arbeitsplatz_geaendert",
            "arbeitsplatz",
            row.id,
            {
                "vorher": before,
                "nachher": _workplace_details(row, [position.id for position in positions]),
            },
        )
    db.commit()
    db.refresh(row)
    return workplace_out(db, row)


@router.put("/workplaces/{workplace_id}/spot")
def set_workplace_spot(
    request: Request, workplace_id: ObjectId, body: SpotIn, user: Editor, db: DbDep
) -> WorkplaceOut:
    """Setzt den Platz im Raum (Grundriss) oder entfernt ihn."""
    row = _workplace(db, workplace_id)
    if (body.x is None) != (body.y is None):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Bitte gib beide Werte an oder lass beide leer.",
        )
    if body.x is not None and row.room_id is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ordne dem Arbeitsplatz zuerst einen Raum zu.",
        )
    x = round(body.x, 2) if body.x is not None else None
    y = round(body.y, 2) if body.y is not None else None
    if (row.spot_x, row.spot_y) != (x, y):
        row.spot_x = x
        row.spot_y = y
        add_staff_event(
            db,
            user,
            "Platz im Raum gesetzt" if x is not None else "Platz im Raum entfernt",
            workplace_id=row.id,
        )
        _audit(
            db,
            request,
            user,
            "arbeitsplatz_platz",
            "arbeitsplatz",
            row.id,
            {"nummer": row.number, "x": x, "y": y},
        )
        db.commit()
        db.refresh(row)
    return workplace_out(db, row)


@router.delete("/workplaces/{workplace_id}")
def delete_workplace(
    request: Request, workplace_id: ObjectId, user: Editor, db: DbDep
) -> DeletedOut:
    # Erst die Reihe: Sonst hielten sich dies und das Umstellen der Nummern gegenseitig auf
    lock_changes(db)
    row = _workplace(db, workplace_id)
    devices = db.scalar(
        select(func.count())
        .select_from(InventoryHardware)
        .where(InventoryHardware.workplace_id == row.id)
    )
    if devices:
        raise _conflict("An diesem Arbeitsplatz hängt noch Hardware.")
    details = _workplace_details(row, _workplace_position_ids(db, row.id))
    for position_id in _workplace_position_ids(db, row.id):
        add_staff_event(
            db,
            user,
            f"Arbeitsplatz entfernt: {workplace_label(row)} (Arbeitsplatz gelöscht)",
            position_id=position_id,
        )
    db.delete(row)
    _audit(db, request, user, "arbeitsplatz_geloescht", "arbeitsplatz", workplace_id, details)
    db.commit()
    return DeletedOut(id=workplace_id)
