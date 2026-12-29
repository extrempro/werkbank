"""Womit eine Stelle arbeitet und was an ihr zu klären ist (Liste und Seite der Stellen).

Alles wird in wenigen Abfragen für alle Stellen gelesen, damit die Liste auch bei Hunderten nicht
je Zeile fragt. „Zu klären“ fasst nur zusammen, was es anderswo schon gibt (Austritt, Personalliste,
Eintritt); entschieden wird dort.
"""

from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Literal

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.hardware_usage import local_day
from werkbank.modules.inventory.models import (
    InventoryEntry,
    InventoryEvent,
    InventoryExit,
    InventoryExitPart,
    InventoryHardware,
    InventoryIssue,
    InventoryKind,
    InventoryPosition,
    InventoryRoom,
    InventoryWorkplace,
    InventoryWorkplacePosition,
)
from werkbank.modules.inventory.personnel_list import MISSING, last_list_at, list_status
from werkbank.modules.inventory.workplace_usage import KindCount

PositionReason = Literal["konto", "personalliste", "start"]
# So viele Tage vor dem ersten Tag fällt auf, dass noch nichts vorbereitet ist
START_AHEAD = timedelta(days=14)


class SeatOut(BaseModel):
    """Arbeitsplatz der Stelle mit seinem Raum."""

    id: int
    number: str
    # Bezeichnung des Raums; leer ohne Raum
    room: str
    place: str | None
    shared: bool


class PositionTodo(BaseModel):
    reason: PositionReason
    # Wo es geklärt wird
    exit_id: int | None = None
    entry_id: int | None = None
    first_day: date | None = None


class PositionTodoGroup(BaseModel):
    reason: PositionReason
    count: int
    # Stelle, wenn es nur eine ist: Dann führt der Knopf gleich dorthin
    position_id: int | None = None


class PositionTodoSummary(BaseModel):
    # Stellen mit mindestens einem offenen Punkt
    total: int = 0
    groups: list[PositionTodoGroup] = []


@dataclass
class PositionUse:
    seats: list[SeatOut] = field(default_factory=list)
    # Geräte der Stelle und an ihren eigenen Arbeitsplätzen; an geteilten gehören sie allen
    kinds: list[KindCount] = field(default_factory=list)
    todo: list[PositionTodo] = field(default_factory=list)


def _kept(db: Session) -> set[tuple[str, int]]:
    """Person und Stelle, die ein Austritt bewusst besetzt lässt (Teil „stelle“)."""
    return {
        (oid, position_id)
        for oid, kept in db.execute(
            select(InventoryExit.person_oid, InventoryExitPart.kept)
            .join(InventoryExitPart, InventoryExitPart.exit_id == InventoryExit.id)
            .where(InventoryExitPart.kind == "stelle")
        )
        for position_id in kept
    }


def _new_since(db: Session, rows: list[InventoryPosition], last: datetime | None) -> set[int]:
    """Stellen, die der letzte Abgleich so noch nicht kennen konnte: seitdem angelegt, seitdem neu
    besetzt oder mit laufendem Eintritt. Beim nächsten Abgleich klärt es sich."""
    if last is None:
        return set()
    ids = [row.id for row in rows]
    changed = db.scalars(
        select(InventoryEvent.position_id).where(
            InventoryEvent.position_id.in_(ids),
            InventoryEvent.occurred_at > last,
            # Text aus `staff.state_changes`
            InventoryEvent.text.contains("Besetzung: "),
        )
    )
    entries = db.scalars(
        select(InventoryEntry.position_id).where(
            InventoryEntry.state == "offen", InventoryEntry.position_id.in_(ids)
        )
    )
    found = {row.id for row in rows if row.created_at > last}
    return found | {item for item in (*changed, *entries) if item is not None}


def _todos(
    db: Session, rows: list[InventoryPosition], equipped: set[int]
) -> dict[int, list[PositionTodo]]:
    last = last_list_at(db)
    kept, new = _kept(db), _new_since(db, rows, last)
    exits = {
        oid: exit_id
        for oid, exit_id in db.execute(
            select(InventoryExit.person_oid, InventoryExit.id).where(
                InventoryExit.state == "offen", InventoryExit.over.is_(False)
            )
        )
    }
    soon = local_day(now_utc()) + START_AHEAD
    starting: dict[int, InventoryEntry] = {}
    for entry in db.scalars(
        select(InventoryEntry)
        .where(
            InventoryEntry.state == "offen",
            # Bei einer Nachfolge ist die Stelle schon ausgestattet und besetzt
            InventoryEntry.succession.is_(False),
            InventoryEntry.first_day <= soon,
            InventoryEntry.position_id.in_([row.id for row in rows]),
        )
        .order_by(InventoryEntry.first_day, InventoryEntry.id)
    ):
        if entry.position_id is not None:
            starting.setdefault(entry.position_id, entry)

    found: dict[int, list[PositionTodo]] = {}
    for row in rows:
        todo: list[PositionTodo] = []
        occupied = bool(row.person_oid or row.person_text)
        if row.person_oid and (row.person_oid, row.id) in kept:
            # Im Austritt entschieden: Die Stelle bleibt vorerst besetzt
            pass
        elif row.person_oid in exits:
            todo.append(PositionTodo(reason="konto", exit_id=exits[row.person_oid]))
        elif occupied and row.id not in new and list_status(row, last) == MISSING:
            # Mit Austritt ist klar, warum die Person fehlt
            todo.append(PositionTodo(reason="personalliste"))
        start = starting.get(row.id)
        if start is not None and row.id not in equipped:
            todo.append(PositionTodo(reason="start", entry_id=start.id, first_day=start.first_day))
        found[row.id] = todo
    return found


def position_uses(
    db: Session, rows: list[InventoryPosition], places: dict[int, str]
) -> dict[int, PositionUse]:
    """Arbeitsplätze, Arten der Geräte und offene Punkte je Stelle."""
    if not rows:
        return {}
    ids = [row.id for row in rows]
    uses = {row_id: PositionUse() for row_id in ids}
    rooms = dict(db.execute(select(InventoryRoom.id, InventoryRoom.name)).all())
    own: dict[int, list[int]] = {}
    for position_id, seat in db.execute(
        select(InventoryWorkplacePosition.position_id, InventoryWorkplace)
        .join(InventoryWorkplace, InventoryWorkplace.id == InventoryWorkplacePosition.workplace_id)
        .where(InventoryWorkplacePosition.position_id.in_(ids))
        .order_by(InventoryWorkplace.number, InventoryWorkplace.id)
    ):
        uses[position_id].seats.append(
            SeatOut(
                id=seat.id,
                number=seat.number,
                room=rooms.get(seat.room_id, "") if seat.room_id else "",
                place=places.get(seat.room_id) if seat.room_id else None,
                shared=seat.shared,
            )
        )
        if not seat.shared:
            own.setdefault(seat.id, []).append(position_id)
    counts: dict[int, Counter[str]] = {row_id: Counter() for row_id in ids}
    for held_by, workplace_id, kind in db.execute(
        select(InventoryHardware.position_id, InventoryHardware.workplace_id, InventoryKind.name)
        .join(InventoryKind, InventoryKind.id == InventoryHardware.kind_id)
        .where(InventoryHardware.status == "aktiv")
    ):
        for target in [held_by] if held_by is not None else own.get(workplace_id or 0, []):
            if target in counts:
                counts[target][kind] += 1
    equipped = {row_id for row_id in ids if uses[row_id].seats or counts[row_id]}
    # Geräte einer laufenden Ausgabe hängen erst nach der Übergabe an der Stelle
    equipped.update(
        db.scalars(
            select(InventoryIssue.position_id).where(
                InventoryIssue.state.in_(("vorbereitung", "bereit")),
                InventoryIssue.position_id.in_(ids),
            )
        )
    )
    todos = _todos(db, rows, equipped)
    for row_id, use in uses.items():
        use.kinds = [
            KindCount(kind=kind, count=counts[row_id][kind])
            for kind in sorted(counts[row_id], key=str.casefold)
        ]
        use.todo = todos[row_id]
    return uses


def todo_summary(rows: Iterable[tuple[int, list[PositionTodo]]]) -> PositionTodoSummary:
    """„Zu klären“ über der Liste: gleiche Gründe zusammengezählt."""
    hits: dict[PositionReason, list[int]] = {}
    total = 0
    for position_id, todo in rows:
        total += bool(todo)
        for entry in todo:
            hits.setdefault(entry.reason, []).append(position_id)
    return PositionTodoSummary(
        total=total,
        groups=[
            PositionTodoGroup(
                reason=reason,
                count=len(hits[reason]),
                position_id=hits[reason][0] if len(hits[reason]) == 1 else None,
            )
            for reason in ("konto", "personalliste", "start")
            if reason in hits
        ],
    )
