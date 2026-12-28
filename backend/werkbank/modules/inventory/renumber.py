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
from werkbank.modules.inventory.api import place_label
from werkbank.modules.inventory.models import (
    InventoryNumberRange,
    InventoryPosition,
    InventoryWorkplace,
)
from werkbank.modules.inventory.places import room_place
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
    """Die laufende Zahl einer Nummer; ``None``, wenn sie keine hat.

    Ein Präfix darf mit einer Ziffer enden („R2“ und 17 → „R2017“). Darum zählen zuerst die
    bekannten Präfixe, sonst die längste Zahl am Ende, die der Kreis schon vergeben haben kann.
    """
    rests = [number[len(prefix) :] for prefix in prefixes if number.startswith(prefix)]
    if tail := _DIGITS.search(number):
        digits = tail.group()
        rests += [digits[start:] for start in range(len(digits) - 2)]
    for rest in rests:
        if rest.isascii() and rest.isdigit():
            value = int(rest)
            if value < next_value and format_number("", value) == rest:
                return value
    return None


@dataclass
class Renumbering:
    """Was sich ändern würde: Eintrag und neue Nummer."""

    total: int
    changes: list[tuple[Entry, str]] = field(default_factory=list)
    # Einträge, deren neue Nummer es schon gibt
    clashes: list[tuple[Entry, str]] = field(default_factory=list)
    # Einträge ohne erkennbare laufende Zahl bleiben, wie sie sind
    unknown: int = 0


def plan(rows: Iterable[Entry], before: str, prefix: str, next_value: int) -> Renumbering:
    """Neue Nummern für alle Einträge, die das Präfix noch nicht haben."""
    entries = list(rows)
    result = Renumbering(total=len(entries))
    taken = {row.number for row in entries}
    for row in entries:
        value = split_value(row.number, (before, prefix), next_value)
        if value is None:
            result.unknown += 1
            continue
        number = format_number(prefix, value)
        if number == row.number:
            continue
        if number in taken:
            result.clashes.append((row, number))
        else:
            taken.add(number)
            result.changes.append((row, number))
    return result


def _range(db: Session, key: str) -> tuple[str, int]:
    row = db.get(InventoryNumberRange, key)
    return (row.prefix, row.next_value) if row else ("", 1)


def plan_for(
    db: Session, key: RenumberKey, prefix: str | None = None, *, lock: bool = False
) -> Renumbering:
    """Plan für den Nummernkreis; ohne ``prefix`` für das geltende."""
    before, next_value = _range(db, key)
    table = TABLES[key]
    query = select(table).order_by(table.id)
    if lock:
        query = query.with_for_update()
    rows: list[Entry] = list(db.scalars(query))
    found = plan(rows, before, before if prefix is None else prefix, next_value)
    found.changes.sort(key=lambda change: change[0].number)
    return found


def title(db: Session, row: Entry) -> str:
    """Woran man den Eintrag außer an der Nummer erkennt."""
    if isinstance(row, InventoryPosition):
        return row.name
    return place_label(room_place(db, row.room_id)) if row.room_id else "ohne Raum"


def clash_text(found: Renumbering) -> str:
    numbers = [number for _, number in found.clashes]
    more = f" und {len(numbers) - CLASHES_SHOWN} weitere" if len(numbers) > CLASHES_SHOWN else ""
    names = ", ".join(f"„{number}“" for number in numbers[:CLASHES_SHOWN])
    return (
        f"Schon vergeben: {names}{more}. Darum lässt sich nichts umstellen. "
        "Wähl ein anderes Präfix."
    )


def preview(db: Session, found: Renumbering) -> BulkPreview:
    """Folgen für den Dialog; mit doppelten Nummern ändert sich nichts (``affected`` 0)."""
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
            BulkSample(id=row.id, title=title(db, row), before=row.number, after=number)
            for row, number in shown[:SAMPLES]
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

    found = plan_for(db, key, prefix, lock=True)
    if found.clashes:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=clash_text(found))
    if len(found.changes) != expected:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Inzwischen hat sich etwas geändert. Bitte sieh dir die Vorschau erneut an.",
        )
    renamed: dict[str, str] = {}
    for row, number in found.changes:
        renamed[row.number] = number
        text = f"Nummer geändert: {row.number} → {number}"
        row.former_numbers = former_with(row, number)
        row.number = number
        if isinstance(row, InventoryPosition):
            add_staff_event(db, user, text, position_id=row.id)
        else:
            add_staff_event(db, user, text, workplace_id=row.id)
    if key == "stelle":
        renumber_accepted(db, renamed)
    return len(renamed)
