"""Nummern aus NetBox an Racks und Geräten: Damit erkennt der Import sie auch nach dem Umbenennen.

Wer zuerst geholt und dann in der Werkbank oder in NetBox umbenannt hat, bekäme sonst alles doppelt.
Name und Raum aus der Werkbank gelten dabei weiter, NetBox ändert sie nicht.
"""

import re
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_DB_ID
from werkbank.modules.racks.models import KINDS, Rack, RackDevice, RackStack

if TYPE_CHECKING:
    from werkbank.modules.exchange.netbox import Source

# Liste der Werkbank → Tabelle mit der Spalte `netbox_id`
MODELS: dict[str, type[Rack] | type[RackDevice]] = {"racks": Rack, "geraete": RackDevice}
FIELD = "NetBox-Nummer"
OTHER_NUMBER = (
    "Diesen Namen trägt in der Werkbank ein Eintrag mit einer anderen Nummer aus NetBox. Wähl die "
    "Zeile nur, wenn beide dasselbe sind."
)


@dataclass
class KnownStack:
    """Ein Stack der Werkbank: vergebene Nummern, und ob er schon einen Master hat"""

    name: str
    numbers: set[int] = field(default_factory=set)
    master: bool = False


@dataclass
class Known:
    """Racks und Geräte der Werkbank mit ihrer Nummer aus NetBox"""

    # Nummer → Name
    devices: dict[int, str] = field(default_factory=dict)
    # Name (klein geschrieben) von Geräten, die noch keine Nummer haben
    unnumbered: set[str] = field(default_factory=set)
    # Nummer → Name und Raum
    racks: dict[int, tuple[str, int]] = field(default_factory=dict)
    # Ohne Nummer: Racks mit Name und Raum, Geräte mit Namen
    loose_racks: list[tuple[str, int]] = field(default_factory=list)
    loose_devices: list[str] = field(default_factory=list)
    # Seriennummer → Name, nur Geräte ohne Nummer
    serials: dict[str, str] = field(default_factory=dict)
    # Name (klein geschrieben) → Rack ohne Nummer, in dem das Gerät steht
    inside: dict[str, tuple[str, int]] = field(default_factory=dict)
    # Namen (klein geschrieben) der Geräte, die weder in einem Rack noch in einem Raum stehen
    unplaced: set[str] = field(default_factory=set)
    # Name (klein geschrieben) → Art des Geräts, wie sie in der Werkbank heißt
    kinds: dict[str, str] = field(default_factory=dict)
    # Stacks nach Namen (klein geschrieben); dazu der Stack eines Geräts nach seinem Namen und
    # nach seiner Nummer aus NetBox
    stacks: dict[str, KnownStack] = field(default_factory=dict)
    stack_of: dict[str, str] = field(default_factory=dict)
    stack_by_number: dict[int, str] = field(default_factory=dict)

    def has_device(self, number: int, name: str) -> bool:
        return number in self.devices or name.casefold() in self.unnumbered

    def is_unplaced(self, number: int) -> bool:
        return self.devices.get(number, "").casefold() in self.unplaced

    def has_no_rack(self, number: int, name: str) -> bool:
        """Gibt es hier, aber ohne Platz; ohne Nummer aus NetBox zählt der Name"""
        if number in self.devices:
            return self.is_unplaced(number)
        return name.casefold() in self.unnumbered & self.unplaced


def load_known(db: Session) -> Known:
    out = Known()
    racks = {row.id: row for row in db.scalars(select(Rack))}
    for number, name, serial, rack_id, room_id in db.execute(
        select(
            RackDevice.netbox_id,
            RackDevice.name,
            RackDevice.serial,
            RackDevice.rack_id,
            RackDevice.room_id,
        )
    ):
        rack = racks.get(rack_id or 0)
        if rack is None and room_id is None:
            out.unplaced.add(name.casefold())
        if rack is not None and rack.netbox_id is None:
            out.inside[name.casefold()] = (rack.name, rack.room_id)
        if number is None and serial:
            out.serials[serial.casefold()] = name
        if number is None:
            out.unnumbered.add(name.casefold())
            out.loose_devices.append(name)
        else:
            out.devices[number] = name
    for rack in racks.values():
        if rack.netbox_id is None:
            out.loose_racks.append((rack.name, rack.room_id))
        else:
            out.racks[rack.netbox_id] = (rack.name, rack.room_id)
    _load_stacks(db, out)
    return out


def _load_stacks(db: Session, out: Known) -> None:
    names = {row.id: row.name for row in db.scalars(select(RackStack))}
    for number, name, kind, stack_id, stack_no, master in db.execute(
        select(
            RackDevice.netbox_id,
            RackDevice.name,
            RackDevice.kind,
            RackDevice.stack_id,
            RackDevice.stack_no,
            RackDevice.stack_master,
        )
    ):
        out.kinds[name.casefold()] = KINDS.get(kind, kind)
        stack = names.get(stack_id or 0)
        if stack is None:
            continue
        found = out.stacks.setdefault(stack.lower(), KnownStack(stack))
        found.numbers.add(stack_no or 0)
        found.master |= master
        out.stack_of[name.casefold()] = stack
        if number is not None:
            out.stack_by_number[number] = stack


def number_of(text: str) -> int | None:
    found = int(text) if re.fullmatch(r"[0-9]{1,10}", text) else 0
    return found if 1 <= found <= MAX_DB_ID else None


# --- Gleich aussehende Namen ------------------------------------------------------------------


def look(name: str) -> str:
    """Namen, die auf dem Bildschirm gleich aussehen, ergeben denselben Text: ohne unsichtbare
    Zeichen, mit einem Bindestrich für alle Arten davon"""
    text = unicodedata.normalize("NFKC", name)
    text = "".join(
        "-" if unicodedata.category(sign) == "Pd" or sign == "\u2212" else sign
        for sign in text
        if unicodedata.category(sign) != "Cf"
    )
    return " ".join(text.split()).casefold()


def alike(name: str) -> str:
    """Nur Buchstaben und Ziffern, leicht Verwechseltes gleich: „R-01“, „R 01“ und „RO1“ könnten
    dasselbe sein"""
    text = look(name).translate(str.maketrans("oil", "011"))
    return "".join(sign for sign in text if sign.isalnum()) or text


# --- Namen der Werkbank einsetzen -------------------------------------------------------------


@dataclass
class Renamed:
    """Was in der Werkbank anders heißt als in NetBox: (dort, hier)"""

    devices: list[tuple[str, str]] = field(default_factory=list)
    racks: list[tuple[str, str]] = field(default_factory=list)
    # Namen, die ein bekanntes Gerät hier trägt und ein anderes in NetBox (klein geschrieben)
    clashes: set[str] = field(default_factory=set)


# Spalten, in denen der Name eines Geräts steht
DEVICE_COLUMNS = ("device", "device_a", "device_b")


def use_own_names(sources: list[Source], known: Known, rooms: dict[int, str]) -> Renamed:
    """Setzt bei bekannten Racks und Geräten den Namen der Werkbank ein, überall wo er vorkommt.
    Racks bekommen dazu ihren Raum (`own_room`) und ihren Namen (`own_name`)."""
    out = Renamed()
    numbers: dict[str, set[int]] = defaultdict(set)
    names: set[str] = set()
    # Schnittstellen der Geräte, mit dem Namen aus NetBox
    real: set[tuple[str, str]] = set()
    for source in sources:
        for _, row in source.rows:
            if source.kind == "racks":
                _own_rack(row, known, rooms, out)
                continue
            is_device = source.kind == "devices"
            name = row.get("name" if is_device else "device", "")
            if source.kind == "interfaces":
                real.add((name.casefold(), row["name"]))
            if name:
                names.add(name.casefold())
                if number := number_of(row.get("id" if is_device else "device_id", "")):
                    numbers[name.casefold()].add(number)
    own = {
        name: known.devices[next(iter(found))]
        for name, found in numbers.items()
        # Mehrere Geräte mit demselben Namen: Welches gemeint ist, bliebe geraten
        if len(found) == 1 and next(iter(found)) in known.devices
    }
    own |= _same_look(names - own.keys(), known)
    written: dict[str, str] = {}
    for source in sources:
        columns = (*DEVICE_COLUMNS, *(["name"] if source.kind == "devices" else []))
        for _, row in source.rows:
            for column in columns:
                name = row.get(column, "")
                if new := own.get(name.casefold()):
                    written[name] = new
                    row[column] = new
    _own_parents(sources, own, real)
    out.devices = sorted(
        (old, new) for old, new in written.items() if old.casefold() != new.casefold()
    )
    used = Counter(own.get(name, name).casefold() for name in names)
    out.clashes = {name for name, count in used.items() if count > 1}
    return out


def _same_look(names: set[str], known: Known) -> dict[str, str]:
    """Geräte ohne Nummer, deren Name nur anders geschrieben ist, z. B. mit einem unsichtbaren
    Zeichen: Sie sind dieselben"""
    here: dict[str, list[str]] = defaultdict(list)
    for name in known.loose_devices:
        here[look(name)].append(name)
    return {
        name: found[0]
        for name in names
        if name not in known.unnumbered and len(found := here.get(look(name), [])) == 1
    }


def _own_parents(sources: list[Source], own: dict[str, str], real: set[tuple[str, str]]) -> None:
    """Unter „Parent“ einer Adresse kann auch eine virtuelle Maschine stehen. Sie behält ihren
    Namen, und heißt sie wie ein Gerät hier, gehört die Adresse trotzdem nicht zu ihm (`other`)."""
    taken = {name.casefold() for name in own.values()}
    for source in sources:
        for _, row in source.rows if source.kind == "addresses" else ():
            name = row.get("parent", "").casefold()
            port = row.get("interface", "")
            # Ohne Namen kommt sie von „Aus NetBox holen“ und liegt sicher an einem Gerät
            if name in own and "interface" in row and (not port or (name, port) in real):
                row["parent"] = own[name]
            elif name in taken and name not in own:
                row["other"] = "ja"


def _own_rack(row: dict[str, str], known: Known, rooms: dict[int, str], out: Renamed) -> None:
    found = known.racks.get(number_of(row.get("id", "")) or 0)
    if found is None or found[1] not in rooms:
        return
    row["own_name"], row["own_room"] = found[0], rooms[found[1]]
    if row["name"].casefold() != found[0].casefold():
        out.racks.append((row["name"], found[0]))


def renamed_note(noun: str, names: list[tuple[str, str]]) -> str:
    shown = ", ".join(f"„{old}“ ist hier „{new}“" for old, new in names[:5])
    more = f" und {len(names) - 5} weitere" if len(names) > 5 else ""
    return f"{noun} mit anderem Namen als in NetBox: {shown}{more}. Der Name hier bleibt."


# --- Merken -----------------------------------------------------------------------------------


def numbers_of(db: Session, table: str) -> dict[int, tuple[int | None, int | None]]:
    """Kennung → Nummer aus NetBox und Bereich"""
    model = MODELS[table]
    rows = db.execute(select(model.id, model.netbox_id, model.area_id))
    return {entry_id: (number, area_id) for entry_id, number, area_id in rows}


def remember(db: Session, table: str, entry_id: int, number: int) -> None:
    model = MODELS[table]
    # Am Eintrag selbst ändert sich nichts: „Geändert am“ bleibt
    db.execute(
        update(model)
        .where(model.id == entry_id)
        .values(netbox_id=number, updated_at=model.updated_at)
    )
