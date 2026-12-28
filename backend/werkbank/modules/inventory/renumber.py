"""Vorhandene Stellen und Arbeitsplätze auf das Präfix ihres Nummernkreises umstellen.

Nur das Präfix wechselt, die Zahl bleibt: Aus ``AP-017`` wird ``PLATZ-017``. Die bisherige Nummer
bleibt am Eintrag (``former_numbers``) und im Verlauf stehen, damit man ihn auch über ein altes
Schild findet. Vorgänge, Verleihe, Ausgaben und Rückgaben behalten ihre Nummern: Sie stehen schon
in Mails und Belegen.

Umgestellt wird ganz oder gar nicht: Gäbe es eine neue Nummer schon, ändert sich nichts.
"""

import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Literal

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.bulk import SAMPLES, BulkGroup, BulkPreview, BulkSample
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.api import _places
from werkbank.modules.inventory.models import (
    InventoryNumberRange,
    InventoryPosition,
    InventoryWorkplace,
)
from werkbank.modules.inventory.staff import add_staff_event, format_number

RenumberKey = Literal["stelle", "arbeitsplatz"]
Entry = InventoryPosition | InventoryWorkplace
TABLES: dict[str, type[InventoryPosition] | type[InventoryWorkplace]] = {
    "stelle": InventoryPosition,
    "arbeitsplatz": InventoryWorkplace,
}
_DIGITS = re.compile(r"[0-9]+$")
# So viele doppelte Nummern nennt der Hinweis
CLASHES_SHOWN = 3


def split_value(number: str, prefixes: Iterable[str], next_value: int) -> int | None:
    """Die laufende Zahl einer Nummer; ``None``, wenn sie nicht eindeutig aus dem Kreis stammt.

    Zuerst zählen die bekannten Präfixe, denn eins darf mit einer Ziffer enden („R2“ und 17 →
    „R2017“). Sonst gilt die ganze Zahl am Ende, wenn der Kreis sie schon vergeben haben kann.
    """
    rests = [number[len(prefix) :] for prefix in prefixes if number.startswith(prefix)]
    if tail := _DIGITS.search(number):
        rests.append(tail.group())
    for rest in rests:
        if rest.isascii() and rest.isdigit():
            value = int(rest)
            if value < next_value and format_number("", value) == rest:
                return value
    return None


@dataclass
class Renumbering:
    """Was sich ändern würde, jeweils bisherige → neue Nummer."""

    total: int
    changes: dict[str, str] = field(default_factory=dict)
    # Die neue Nummer gibt es schon
    clashes: dict[str, str] = field(default_factory=dict)
    # Einträge ohne erkennbare laufende Zahl bleiben, wie sie sind
    unknown: int = 0


def plan(numbers: Iterable[str], before: str, prefix: str, next_value: int) -> Renumbering:
    """Neue Nummern für alle, die das Präfix noch nicht haben."""
    present = sorted(numbers)
    result = Renumbering(total=len(present))
    taken = set(present)
    for old in present:
        value = split_value(old, (before, prefix), next_value)
        if value is None:
            result.unknown += 1
            continue
        new = format_number(prefix, value)
        if new == old:
            continue
        if new in taken:
            result.clashes[old] = new
        else:
            taken.add(new)
            result.changes[old] = new
    return result


def plan_for(db: Session, key: RenumberKey, prefix: str | None = None) -> Renumbering:
    """Plan für den Nummernkreis; ohne ``prefix`` für das geltende."""
    row = db.get(InventoryNumberRange, key)
    before, next_value = (row.prefix, row.next_value) if row else ("", 1)
    numbers = db.scalars(select(TABLES[key].number)).all()
    return plan(numbers, before, before if prefix is None else prefix, next_value)


def _entries(db: Session, key: RenumberKey, numbers: Iterable[str]) -> list[Entry]:
    table = TABLES[key]
    query = select(table).where(table.number.in_(list(numbers))).order_by(table.number)
    return list(db.scalars(query))


def titles(db: Session, key: RenumberKey, numbers: Iterable[str]) -> list[tuple[int, str, str]]:
    """Kennung, Nummer und woran man den Eintrag sonst erkennt: Stelle bzw. Ort."""
    places = _places(db) if key == "arbeitsplatz" else {}
    return [
        (
            row.id,
            row.number,
            row.name
            if isinstance(row, InventoryPosition)
            else places.get(row.room_id or 0, "ohne Raum"),
        )
        for row in _entries(db, key, numbers)
    ]


def clash_text(found: Renumbering) -> str:
    numbers = list(found.clashes.values())
    more = f" und {len(numbers) - CLASHES_SHOWN} weitere" if len(numbers) > CLASHES_SHOWN else ""
    names = ", ".join(f"„{number}“" for number in numbers[:CLASHES_SHOWN])
    return (
        f"Schon vergeben: {names}{more}. Darum lässt sich nichts umstellen. "
        "Wähl ein anderes Präfix."
    )


def preview(db: Session, key: RenumberKey, prefix: str) -> BulkPreview:
    """Folgen für den Dialog; mit doppelten Nummern ändert sich nichts (``affected`` 0)."""
    found = plan_for(db, key, prefix)
    shown = found.clashes or found.changes
    same = found.total - len(found.changes) - len(found.clashes) - found.unknown
    if found.clashes:
        groups = [
            BulkGroup(
                kind="nicht_moeglich", count=len(found.clashes), reason="Nummer gibt es schon"
            )
        ]
    else:
        groups = [BulkGroup(kind="aendern", count=len(found.changes))]
        if same:
            groups.append(BulkGroup(kind="gleich", count=same))
        if found.unknown:
            groups.append(
                BulkGroup(
                    kind="nicht_moeglich", count=found.unknown, reason="keine laufende Nummer"
                )
            )
    return BulkPreview(
        total=found.total,
        affected=0 if found.clashes else len(found.changes),
        groups=groups,
        samples=[
            BulkSample(id=item_id, title=title, before=number, after=shown[number])
            for item_id, number, title in titles(db, key, list(shown)[:SAMPLES])
        ],
        warning=clash_text(found) if found.clashes else "",
    )


def former_with(row: Entry, number: str) -> str:
    """Bisherige Nummern samt der jetzigen, ohne die neue (nach einem Zurückstellen)."""
    known = [entry for entry in row.former_numbers.split() if entry not in (number, row.number)]
    return " ".join([*known, row.number])


def apply(db: Session, user: CurrentUser, key: RenumberKey, prefix: str, expected: int) -> int:
    """Stellt um und liefert die Zahl der geänderten Einträge.

    Aufrufer hält die Reihe (``lock_changes``) und den Nummernkreis und speichert. ``expected`` ist
    die Zahl aus der Vorschau: Hat sich inzwischen etwas geändert, soll niemand mehr umstellen,
    als er gesehen hat. Bewusst nicht im Hintergrund, auch bei vielen Einträgen: Präfix und
    Nummern gelten zusammen oder gar nicht.
    """
    # Spät importiert: Die Lizenzverwaltung hängt selbst am IT-Bestand
    from werkbank.modules.licensing.deviations import renumber_accepted

    # Alle Zeilen festhalten, auch die unveränderten: Der Plan gilt bis zum Speichern
    table = TABLES[key]
    rows: list[Entry] = list(db.scalars(select(table).order_by(table.id).with_for_update()))
    found = plan_for(db, key, prefix)
    if found.clashes:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=clash_text(found))
    if len(found.changes) != expected:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Inzwischen hat sich etwas geändert. Bitte sieh dir die Vorschau erneut an.",
        )
    for row in rows:
        number = found.changes.get(row.number)
        if number is None:
            continue
        text = f"Nummer geändert: {row.number} → {number}"
        row.former_numbers = former_with(row, number)
        row.number = number
        if isinstance(row, InventoryPosition):
            add_staff_event(db, user, text, position_id=row.id)
        else:
            add_staff_event(db, user, text, workplace_id=row.id)
    if key == "stelle":
        renumber_accepted(db, found.changes)
    db.flush()
    return len(found.changes)
