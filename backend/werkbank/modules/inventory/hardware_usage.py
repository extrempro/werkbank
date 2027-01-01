"""Bei wem ein Gerät ist, wo es steht und was daran zu klären ist (Liste und Seite der Hardware).

Alles wird in wenigen Abfragen für den ganzen Bestand gelesen, damit die Liste auch bei
tausenden Geräten nicht je Zeile fragt.
"""

from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Literal
from zoneinfo import ZoneInfo

from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.models import (
    InventoryCase,
    InventoryHardware,
    InventoryIssueItem,
    InventoryLoan,
    InventoryLoanItem,
    InventoryPosition,
    InventoryWorkplace,
    InventoryWorkplacePosition,
)

LOCAL_TZ = ZoneInfo("Europe/Berlin")

Use = Literal["zugeordnet", "frei", "verliehen", "reserviert", "rack", "ungeklaert", "ausgemustert"]
Reason = Literal["ueberfaellig", "weg", "rueckgabe"]
# Vorgänge an einem Gerät, die in der Liste unter „Zu klären“ stehen (Schlüssel wie in cases.py)
CASE_REASONS: dict[str, Reason] = {"weg": "weg", "rueckgabe": "rueckgabe"}


class PersonRef(BaseModel):
    name: str
    # leer: Name ohne Konto in Entra
    oid: str | None = None


class PositionRef(BaseModel):
    id: int
    number: str
    name: str
    person: PersonRef | None


class LoanBrief(BaseModel):
    id: int
    person: PersonRef
    due_on: date
    overdue: bool
    # Vorab geplant: ab wann; bis dahin ist das Gerät nur reserviert
    starts_on: date | None = None


class HardwareTodo(BaseModel):
    """Ein offener Punkt; geklärt wird er im Verleih bzw. im Vorgang."""

    reason: Reason
    since: date
    loan_id: int | None = None
    case_id: int | None = None


@dataclass
class Usage:
    use: Use = "frei"
    people: list[PersonRef] = field(default_factory=list)
    # Raum, in dem das Gerät ist: eigener, sonst über Arbeitsplatz oder Stelle
    room_id: int | None = None
    loan: LoanBrief | None = None
    todo: list[HardwareTodo] = field(default_factory=list)
    # Abteilungen, die das Gerät nutzen (am geteilten Arbeitsplatz mehrere), IDs der Stammdaten.
    # Ausgemusterte behalten hier die ihrer früheren Zuordnung, für die Statistik
    departments: frozenset[int] = frozenset()


class TodoGroup(BaseModel):
    """Gleiche offene Punkte zusammengezählt, über den ganzen Bestand."""

    reason: Reason
    count: int
    # seit wann der älteste offen ist
    since: date
    # Gerät, wenn es nur eines ist: Dann führt der Knopf gleich dorthin
    hardware_id: int | None = None


class TodoSummary(BaseModel):
    # Geräte mit mindestens einem offenen Punkt
    total: int = 0
    groups: list[TodoGroup] = []


def local_day(at: datetime) -> date:
    return at.astimezone(LOCAL_TZ).date()


def _person(position: InventoryPosition) -> PersonRef | None:
    if position.person_oid:
        return PersonRef(name=position.person_name, oid=position.person_oid)
    return PersonRef(name=position.person_text) if position.person_text else None


@dataclass
class _Seats:
    """Wer an welchem Arbeitsplatz sitzt und in welchem Raum."""

    people: dict[int, PersonRef]
    positions: dict[int, list[int]]
    room_of_workplace: dict[int, int | None]
    room_of_position: dict[int, int]
    # Stelle → Abteilung, Person (Entra) → Abteilungen ihrer Stellen, Pool → Abteilung
    department_of_position: dict[int, int]
    departments_of_person: dict[str, set[int]]
    department_of_pool: dict[int, int]


def _seats(db: Session) -> _Seats:
    people: dict[int, PersonRef] = {}
    department_of_position: dict[int, int] = {}
    departments_of_person: dict[str, set[int]] = {}
    for row in db.scalars(select(InventoryPosition)):
        if (person := _person(row)) is not None:
            people[row.id] = person
        if row.department_id is not None:
            department_of_position[row.id] = row.department_id
            if row.person_oid:
                departments_of_person.setdefault(row.person_oid, set()).add(row.department_id)
    rooms: dict[int, int | None] = {}
    department_of_pool: dict[int, int] = {}
    for workplace_id, room_id, pool, department_id in db.execute(
        select(
            InventoryWorkplace.id,
            InventoryWorkplace.room_id,
            InventoryWorkplace.pool,
            InventoryWorkplace.department_id,
        )
    ):
        rooms[workplace_id] = room_id
        if pool and department_id is not None:
            department_of_pool[workplace_id] = department_id
    positions: dict[int, list[int]] = {}
    room_of_position: dict[int, int] = {}
    for workplace_id, position_id in db.execute(
        select(InventoryWorkplacePosition.workplace_id, InventoryWorkplacePosition.position_id)
        .join(InventoryWorkplace, InventoryWorkplace.id == InventoryWorkplacePosition.workplace_id)
        .join(InventoryPosition, InventoryPosition.id == InventoryWorkplacePosition.position_id)
        .order_by(InventoryWorkplace.number, InventoryPosition.number)
    ):
        positions.setdefault(workplace_id, []).append(position_id)
        room = rooms.get(workplace_id)
        if room is not None:
            room_of_position.setdefault(position_id, room)
    return _Seats(
        people,
        positions,
        rooms,
        room_of_position,
        department_of_position,
        departments_of_person,
        department_of_pool,
    )


def holder_positions(db: Session, row: InventoryHardware) -> list[PositionRef]:
    """Stelle des Geräts bzw. alle Stellen an seinem Arbeitsplatz."""
    query = select(InventoryPosition).order_by(InventoryPosition.number)
    if row.position_id is not None:
        query = query.where(InventoryPosition.id == row.position_id)
    elif row.workplace_id is not None:
        query = query.join(
            InventoryWorkplacePosition,
            InventoryWorkplacePosition.position_id == InventoryPosition.id,
        ).where(InventoryWorkplacePosition.workplace_id == row.workplace_id)
    else:
        return []
    return [
        PositionRef(id=entry.id, number=entry.number, name=entry.name, person=_person(entry))
        for entry in db.scalars(query)
    ]


def _loans(db: Session, today: date) -> dict[int, LoanBrief]:
    return {
        hardware_id: LoanBrief(
            id=loan.id,
            person=PersonRef(name=loan.person_name, oid=loan.person_oid or None),
            due_on=loan.due_on,
            overdue=loan.due_on < today,
            starts_on=loan.issued_on if loan.issued_on > today else None,
        )
        for hardware_id, loan in db.execute(
            select(InventoryLoanItem.hardware_id, InventoryLoan)
            .join(InventoryLoan, InventoryLoan.id == InventoryLoanItem.loan_id)
            .where(InventoryLoanItem.returned_on.is_(None))
        )
    }


def _case_devices(case: InventoryCase) -> list[int]:
    """Geräte eines Vorgangs. Eine Rückgabe umfasst alle zurückgegebenen; `hardware_id` nennt
    dort nur das erste."""
    ids = [case.hardware_id] if case.hardware_id is not None else []
    if case.kind == "rueckgabe":
        ids += [
            entry for entry in (case.facts or {}).get("hardware_ids") or [] if type(entry) is int
        ]
    return list(dict.fromkeys(ids))


def _cases(db: Session) -> dict[int, list[HardwareTodo]]:
    found: dict[int, list[HardwareTodo]] = {}
    for case in db.scalars(
        select(InventoryCase)
        .where(
            InventoryCase.kind.in_(CASE_REASONS),
            InventoryCase.status != "fertig",
        )
        .order_by(InventoryCase.id)
    ):
        for hardware_id in _case_devices(case):
            found.setdefault(hardware_id, []).append(
                HardwareTodo(
                    reason=CASE_REASONS[case.kind],
                    since=local_day(case.created_at),
                    case_id=case.id,
                )
            )
    return found


def _in_racks(db: Session) -> dict[int, tuple[int | None, int | None]]:
    """Geräte im Rack mit zuständiger Abteilung und, an älteren Einträgen, Stelle."""
    # Erst hier geladen: Die Racks greifen selbst auf den IT-Bestand zu
    from werkbank.modules.racks.models import RackDevice

    return {
        hardware_id: (department_id, position_id)
        for hardware_id, department_id, position_id in db.execute(
            select(RackDevice.hardware_id, RackDevice.department_id, RackDevice.position_id).where(
                RackDevice.hardware_id.is_not(None),
                or_(RackDevice.rack_id.is_not(None), RackDevice.room_id.is_not(None)),
            )
        )
        if hardware_id is not None
    }


def _departments(
    row: InventoryHardware,
    seats: _Seats,
    loan: LoanBrief | None,
    rack: tuple[int | None, int | None] | None,
) -> frozenset[int]:
    """Abteilungen eines Geräts, allein aus vorhandenen Zuordnungen.

    Verliehen: über die Stelle der ausleihenden Person, nicht über ihre Abteilung in Entra; die
    kann anders heißen als in den Stammdaten. Im Rack: die zuständige Abteilung. Der Raum sagt
    nichts über die Abteilung.
    """
    if loan is not None and loan.starts_on is None:
        return frozenset(seats.departments_of_person.get(loan.person.oid or "", ()))
    if row.position_id is not None:
        found = {seats.department_of_position.get(row.position_id)}
    elif row.workplace_id is not None:
        found = {
            seats.department_of_position.get(entry)
            for entry in seats.positions.get(row.workplace_id, [])
        } | {seats.department_of_pool.get(row.workplace_id)}
    elif rack is not None:
        department_id, position_id = rack
        found = {department_id or seats.department_of_position.get(position_id or 0)}
    else:
        return frozenset()
    return frozenset(entry for entry in found if entry is not None)


def usages(db: Session, rows: list[InventoryHardware]) -> dict[int, Usage]:
    """Verwendung je Gerät."""
    seats = _seats(db)
    loans = _loans(db, local_day(now_utc()))
    cases = _cases(db)
    racks = _in_racks(db)
    reserved = set(
        db.scalars(select(InventoryIssueItem.hardware_id).where(InventoryIssueItem.active))
    )

    def use_of(row: InventoryHardware, todo: list[HardwareTodo]) -> Use:
        if row.status == "ausgemustert":
            return "ausgemustert"
        if row.id in loans:
            return "verliehen" if loans[row.id].starts_on is None else "reserviert"
        if row.position_id is not None or row.workplace_id is not None:
            return "zugeordnet"
        if row.id in reserved:
            return "reserviert"
        if row.id in racks:
            return "rack"
        # Fehlt in NinjaOne oder wird nach der Rückgabe geprüft: noch nicht wieder zu vergeben
        return "ungeklaert" if todo else "frei"

    def people_of(row: InventoryHardware) -> list[PersonRef]:
        if row.owner_oid:
            return [PersonRef(name=row.owner_name, oid=row.owner_oid)]
        ids = (
            [row.position_id]
            if row.position_id is not None
            else seats.positions.get(row.workplace_id or 0, [])
        )
        return [seats.people[entry] for entry in ids if entry in seats.people]

    found: dict[int, Usage] = {}
    for row in rows:
        loan = loans.get(row.id)
        departments = _departments(row, seats, loan, racks.get(row.id))
        if row.status == "ausgemustert":
            found[row.id] = Usage(use="ausgemustert", room_id=row.room_id, departments=departments)
            continue
        todo = list(cases.get(row.id, []))
        if loan is not None and loan.overdue:
            todo.insert(0, HardwareTodo(reason="ueberfaellig", since=loan.due_on, loan_id=loan.id))
        room = row.room_id
        if room is None and row.workplace_id is not None:
            room = seats.room_of_workplace.get(row.workplace_id)
        elif room is None and row.position_id is not None:
            room = seats.room_of_position.get(row.position_id)
        found[row.id] = Usage(
            use=use_of(row, todo),
            people=people_of(row),
            room_id=room,
            loan=loan,
            todo=todo,
            departments=departments,
        )
    return found


def todo_summary(found: dict[int, list[HardwareTodo]]) -> TodoSummary:
    """„Zu klären“ über der Liste: gleiche Gründe zusammengezählt, die meisten zuerst."""
    hits: dict[Reason, dict[int, date]] = {}
    for hardware_id, entries in found.items():
        for todo in entries:
            devices = hits.setdefault(todo.reason, {})
            devices[hardware_id] = min(todo.since, devices.get(hardware_id, todo.since))
    groups = [
        TodoGroup(
            reason=reason,
            count=len(devices),
            since=min(devices.values()),
            hardware_id=next(iter(devices)) if len(devices) == 1 else None,
        )
        for reason, devices in hits.items()
    ]
    groups.sort(key=lambda group: (-group.count, group.reason))
    return TodoSummary(total=len({entry for ids in hits.values() for entry in ids}), groups=groups)
