"""Switch-Stacks aus NetBox („Virtual Chassis“) den Geräten zuordnen.

Nichts wird geraten: Passt ein Stack nicht eindeutig, kommt das Gerät ohne ihn, mit einem Hinweis.
"""

from collections import defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from werkbank.modules.exchange.numbers import DEVICE_COLUMNS, Known
from werkbank.modules.racks.models import KINDS, STACK_NO_MAX
from werkbank.modules.racks.stack_view import STACKABLE

if TYPE_CHECKING:
    from werkbank.modules.exchange.netbox import Row, Source

NAMES_MAX = 10


def name_members(sources: list[Source]) -> None:
    """Mitglieder ohne eigenen Namen heißen in der Werkbank „Stack:2“. In den übrigen Listen steht
    NetBox' Notname „Stack:2 (17)“, auch er wird ersetzt."""
    written: dict[str, str] = {}
    for source in sources:
        for _, row in source.rows if source.kind == "devices" else ():
            if not row["name"] and row.get("vc") and row.get("vc_position"):
                row["name"] = f"{row['vc']}:{row['vc_position']}"
                if number := row.get("id"):
                    written[f"{row['name']} ({number})"] = row["name"]
    if not written:
        return
    for source in sources:
        for _, row in source.rows:
            for column in (*DEVICE_COLUMNS, "parent"):
                if new := written.get(row.get(column, "")):
                    row[column] = new


@dataclass
class Stacks:
    # Zeile → Stack, Nummer, Master (ja oder leer)
    cells: dict[int, list[str]] = field(default_factory=dict)
    notes: list[str] = field(default_factory=list)


def _position(row: Row) -> int | None:
    text = row.get("vc_position", "")
    number = int(text) if text.isascii() and text.isdigit() and len(text) < 6 else -1
    return number if 0 <= number <= STACK_NO_MAX else None


def _own_name(rows: list[tuple[int, Row]], known: Known) -> str:
    """Name des Stacks hier: Steht schon ein Gerät daraus in einem, gilt dessen Name. Leer, wenn
    nicht feststeht, welcher gemeint ist: Ein gleicher Name allein genügt nicht."""
    here = {
        stack
        for _, row in rows
        if (stack := known.stack_of.get(row["name"].casefold())) is not None
    }
    here |= {name for _, row in rows if (name := row.get("vc_here", ""))}
    if here:
        name = next(iter(here))
        return name if len(here) == 1 and name.lower() in known.stacks else ""
    name = rows[0][1]["vc"]
    return "" if name.lower() in known.stacks else name


def _repeats(numbers: list[int | None]) -> bool:
    found = [number for number in numbers if number is not None]
    return len(set(found)) < len(found)


def find_stacks(source: Source, known: Known, kind_of: Callable[[Row], str]) -> Stacks:
    """Stack je Gerät. Was in der Werkbank schon in einem steht, bleibt, wie es ist."""
    out = Stacks()
    groups: dict[str, list[tuple[int, Row]]] = defaultdict(list)
    for line, row in source.rows:
        if row.get("vc"):
            groups[row.get("vc_id") or row["vc"].lower()].append((line, row))
    names = {key: _own_name(rows, known) for key, rows in groups.items()}
    same = [name.lower() for name in names.values()]
    unclear, other, taken = set(), set(), set()
    for key, rows in groups.items():
        name = names[key]
        free = [(line, row) for line, row in rows if row["name"].casefold() not in known.stack_of]
        if not name or len(name) > 80 or same.count(name.lower()) > 1:
            unclear |= {rows[0][1]["vc"]} if free else set()
            continue
        here = known.stacks.get(name.lower())
        used = [_position(row) for _, row in rows]
        if not rows[0][1].get("vc_id") and _repeats(used):
            # Ohne Nummer des Stacks: wohl zwei Stacks mit demselben Namen
            unclear |= {rows[0][1]["vc"]} if free else set()
            continue
        for line, row in free:
            number = _position(row)
            if kind_of(row) != KINDS[STACKABLE]:
                other.add(row["name"])
            elif number is None or used.count(number) > 1 or (here and number in here.numbers):
                taken.add(row["name"])
            else:
                master = bool(row.get("vc_master")) and not (here and here.master)
                out.cells[line] = [here.name if here else name, str(number), "ja" if master else ""]
    if unclear:
        out.notes.append(
            f"Welcher Stack gemeint ist, ist nicht eindeutig: {_names(unclear)}. Diese Geräte "
            "kommen ohne Stack. Du kannst ihn danach am Gerät eintragen."
        )
    if other:
        out.notes.append(
            f"Ohne Stack kommen: {_names(other)}. In der Werkbank bilden nur Switches einen Stack."
        )
    if taken:
        out.notes.append(
            f"Ohne Stack kommen: {_names(taken)}. Ihre Nummer im Stack fehlt oder ist schon "
            "vergeben. Trag sie danach am Gerät ein."
        )
    if out.cells and "vc_master" not in source.columns:
        out.notes.append(
            "Welcher Switch in einem Stack der Master ist, steht nicht in der Datei. Trag es "
            "danach am Gerät ein."
        )
    return out


def _names(names: Iterable[str]) -> str:
    found = sorted(names, key=str.casefold)
    more = len(found) - NAMES_MAX
    return ", ".join(found[:NAMES_MAX]) + (f" und {more} weitere" if more > 0 else "")
