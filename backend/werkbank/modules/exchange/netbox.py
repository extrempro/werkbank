"""CSV-Dateien aus NetBox in die eigenen Listen übersetzen; danach läuft der Import wie sonst.

NetBox exportiert, was die Tabelle zeigt („Aktuelle Ansicht“) oder alle Spalten („Alle Daten“); die
Überschriften sind auf Englisch oder Deutsch, je nach Sprache der Person. Erkannt wird eine Liste
an ihren Spalten. Übersetzt wird aus allen Dateien zusammen: Kabel brauchen die Namen aus den
Schnittstellen, Racks die Räume, die die Person in der Vorschau den Orten aus NetBox zuordnet.

Geprüft gegen den Quelltext von NetBox 3.7 bis 4.x (`*/tables/*.py`) und des Plugins NetBox DNS.
"""

import contextlib
import html
import ipaddress
import re
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from functools import cached_property

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select

from werkbank.core.hidden_chars import strip_direction
from werkbank.core.roles import Role
from werkbank.modules.exchange.cabling import ALL_VLANS, NO_VLAN, PORTS, TAGGED, UNTAGGED
from werkbank.modules.exchange.csvfile import CsvError, CsvFile
from werkbank.modules.exchange.dns_match import coming_names, compare_records, zone_of
from werkbank.modules.exchange.netbox_client import some_names
from werkbank.modules.exchange.netbox_vlans import VLAN_HEADER, VlanPlaces, split_label
from werkbank.modules.exchange.netz import (
    BLOCKS,
    DEVICE,
    HOSTS,
    MANAGEMENT,
    PARENT,
    PARENTS,
    PORT,
    PUBLIC,
    RECORDS,
    SUBNETS,
    VLANS,
    ZONES,
)
from werkbank.modules.exchange.numbers import (
    Known,
    Renamed,
    alike,
    load_known,
    look,
    number_of,
    renamed_note,
    use_own_names,
)
from werkbank.modules.exchange.racks import (
    DEVICES,
    MODELS,
    ROLE,
    STACK_COLUMNS,
    _rooms,
    current_model,
    parse_groups,
    roles_for,
    room_path,
)
from werkbank.modules.exchange.stacks import find_stacks, name_members
from werkbank.modules.exchange.tables import ID_COLUMN, Context, RowError, Table, key_for
from werkbank.modules.network.ips import dns_view
from werkbank.modules.network.models import NetZone
from werkbank.modules.network.service import plain_text, zone_name
from werkbank.modules.network.sites import site_names
from werkbank.modules.network.zonefile import TTL_MAX
from werkbank.modules.racks.activity import device_active, is_active
from werkbank.modules.racks.common import RACK_ROLES
from werkbank.modules.racks.fiber import fiber_text
from werkbank.modules.racks.models import KINDS, RackDevice, RackModel, RackPortGroup
from werkbank.modules.racks.port_vlans import WITH_VLANS, sites_of
from werkbank.modules.racks.ports import check_groups
from werkbank.modules.racks.supply import FIBER, FLOWS, PLUGS

Row = dict[str, str]
Net = ipaddress.IPv4Network | ipaddress.IPv6Network
# Spalte → Überschriften in NetBox, klein geschrieben; die erste ist Englisch
HEADERS: dict[str, tuple[str, ...]] = {
    "a": ("termination a", "abschlusspunkt a"),
    "active": ("active", "aktiv"),
    "address": ("ip address", "ip-adresse"),
    "b": ("termination b", "abschlusspunkt b"),
    "cable": ("cable", "kabel"),
    "comments": ("comments", "kommentare"),
    "description": ("description", "beschreibung"),
    "device": ("device", "gerät"),
    "device_a": ("device a", "gerät a"),
    "device_b": ("device b", "gerät b"),
    # Nur bei „Aus NetBox holen“
    "device_id": ("device id",),
    "device_type": ("device type", "gerätetyp"),
    "dns_name": ("dns name", "dns-name"),
    "enabled": ("enabled", "aktiviert"),
    "face": ("rack face", "face", "rackseite"),
    "feed_leg": ("feed leg", "phasenlage"),
    "fqdn": ("fqdn",),
    "full_depth": ("full depth", "volle tiefe"),
    "height": ("height", "u height", "height (u)", "höhe", "höhe in he", "höhe (he)"),
    "id": ("id",),
    "interface": ("interface", "schnittstelle"),
    "ipv4": ("ipv4 address", "ipv4-adresse"),
    "ipv6": ("ipv6 address", "ipv6-adresse"),
    "label": ("label", "bezeichnung", "beschriftung"),
    "location": ("location", "lokation"),
    "manufacturer": ("manufacturer", "hersteller"),
    "mappings": ("mappings", "zuordnungen"),
    "maximum_draw": ("maximum draw (w)", "maximaler stromverbrauch (w)"),
    "mode": ("mode", "modus"),
    "name": ("name",),
    "parent": ("parent", "übergeordnet"),
    # Nur bei „Aus NetBox holen“: Anschlüsse des Gerätetyps wie in der Spalte der Modelle
    "port_groups": ("anschlüsse werkbank",),
    "poe_mode": ("poe mode", "poe-modus"),
    "poe_type": ("poe type", "poe-typ"),
    "position": ("position",),
    "positions": ("positions", "positionen", "position"),
    "power_port": ("power port", "stromanschluss"),
    "prefix": ("prefix",),
    "rack": ("rack",),
    "rear_port": ("rear port", "rückanschluss"),
    "rear_position": ("position", "rear port position"),
    "role": ("role", "rolle"),
    "scope": ("scope", "geltungsbereich"),
    "serial": ("serial number", "seriennummer"),
    "site": ("site", "standort"),
    "speed": ("speed", "geschwindigkeit"),
    "status": ("status",),
    "tagged": ("tagged vlans",),
    "tags": ("tags", "schlagwörter"),
    "ttl": ("ttl",),
    "default_ttl": ("default ttl",),
    "type": ("type", "typ"),
    "untagged": ("untagged vlan",),
    "value": ("value", "wert"),
    "view": ("view", "ansicht"),
    "vc": ("virtual chassis", "virtuelles gehäuse"),
    "vc_position": ("vc position", "vc-position"),
    # Nur bei „Aus NetBox holen“
    "machine": ("virtual machine",),
    "primary": ("primary",),
    "vc_id": ("vc id",),
    "vc_master": ("vc master",),
    # Name des Stacks in der Werkbank, wenn dort schon ein Gerät daraus in einem steht
    "vc_here": ("vc werkbank",),
    "vid": ("vid",),
    "vlan": ("vlan",),
    "vrf": ("vrf",),
}
# Art der Liste → Spalten, an denen sie zu erkennen ist; die erste passende gilt
LISTS: tuple[tuple[str, tuple[str, ...], tuple[str, ...]], ...] = (
    # (Art, alle davon, mindestens eine davon)
    ("cables", ("a", "b"), ()),
    ("addresses", ("address", "dns_name", "status"), ()),
    ("prefixes", ("prefix", "status"), ()),
    ("vlans", ("vid", "name", "status"), ()),
    ("records", ("zone", "type", "name", "value"), ("id", "tags", "fqdn", "view")),
    ("zones", ("name", "view", "status"), ()),
    ("device_types", ("device_type", "manufacturer"), ("full_depth", "height")),
    ("devices", ("name", "site", "rack", "role", "type"), ()),
    ("racks", ("name", "site", "location", "height"), ()),
    ("interfaces", ("name", "device", "type", "enabled"), ()),
    ("front", ("name", "device", "type", "rear_port"), ()),
    ("ports", ("name", "device", "type", "positions"), ("mappings",)),
    ("rear", ("name", "device", "type", "positions"), ()),
    ("outlets", ("name", "device", "type"), ("feed_leg", "power_port")),
    ("power", ("name", "device", "type", "maximum_draw"), ()),
    # Am Dateinamen zu unterscheiden, siehe kind_of
    ("console", ("name", "device", "type", "speed"), ()),
)
TITLES = {
    "cables": "Kabel",
    "addresses": "IP-Adressen",
    "prefixes": "Prefixe",
    "vlans": "VLANs",
    "records": "DNS-Einträge",
    "zones": "DNS-Zonen",
    "device_types": "Gerätetypen",
    "devices": "Geräte",
    "racks": "Racks",
    "interfaces": "Schnittstellen",
    "front": "Frontanschlüsse",
    "rear": "Rückanschlüsse",
    "outlets": "Steckdosen",
    "power": "Stromanschlüsse",
    "console": "Konsolenanschlüsse",
    "consoleserver": "Konsolenserver-Anschlüsse",
}
ALL_DATA = "Wähle in NetBox beim Export „Alle Daten“ („All Data“)."
# Spalten mit Zeilenumbrüchen; überall sonst zählt nur eine Zeile
LONG = {"description", "comments"}
# In einem DNS-Eintrag zählt jedes Leerzeichen
EXACT = {"value"}
CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f]")
EMPTY = {"\u2014", "-", "None"}
YES = {"true", "yes", "ja", "\u2714"}
# So viele Gruppen von Anschlüssen darf ein Gerät haben (racks/ports.py)
GROUPS_MAX = 12
PREFIX_MAX = 20
PORTS_TEXT_MAX = 4000
# Grenzen, damit kleine Dateien nicht beliebig viel Arbeit machen
PLACES_MAX = 1000
MAPPINGS_MAX = 50_000
# NetBox kürzt Werte von DNS-Einträgen in der Tabelle auf 48 Zeichen
CUT = "\u2026"


@dataclass
class Source:
    """Eine Datei aus NetBox: ihre Zeilen mit den Spalten nach `HEADERS`"""

    name: str
    kind: str
    columns: set[str]
    rows: list[tuple[int, Row]]


@dataclass
class Place:
    """Ein Ort in NetBox (Standort und Lokation) mit dem Technikraum, der dazugehört"""

    key: str
    racks: int
    room_id: int | None


@dataclass
class Result:
    files: list[CsvFile]
    places: list[Place] = field(default_factory=list)


@dataclass(frozen=True)
class Port:
    """Anschluss, wie ihn die Werkbank nennt: Bezeichnung der Gruppe und Nummer"""

    prefix: str
    number: int

    @property
    def name(self) -> str:
        return f"{self.prefix} {self.number}".strip()

    def is_called(self, name: str) -> bool:
        """Heißt der Anschluss in NetBox genauso?"""
        return self.name.replace(" ", "").casefold() == name.replace(" ", "").casefold()


# --- Erkennen ---------------------------------------------------------------------------------


def _columns(header: list[str]) -> dict[str, int]:
    names = [name.strip().casefold() for name in header]
    out = {}
    for column, known in {**HEADERS, "zone": ("zone",)}.items():
        at = next((names.index(name) for name in known if name in names), None)
        if at is not None:
            out[column] = at
    return out


def kind_of(name: str, header: list[str]) -> str | None:
    columns = _columns(header).keys()
    fits = (
        kind
        for kind, every, some in LISTS
        if columns >= set(every) and (not some or columns & set(some))
    )
    kind = next(fits, None)
    if kind == "ports":
        # Front- und Rückanschlüsse haben seit NetBox 4.5 dieselben Spalten
        rear = re.search(r"rear|r(?:ü|u\u0308)ck|rueck", name, re.IGNORECASE)
        return "rear" if rear else "front"
    if kind == "console" and "server" in name.casefold():
        return "consoleserver"
    return kind


def source_of(file: CsvFile) -> Source | None:
    kind = kind_of(file.name, file.header)
    if kind is None:
        return None
    columns = _columns(file.header)
    rows = []
    for line, cells in file.rows:
        row = {}
        for column, at in columns.items():
            text = _text(cells[at], column) if at < len(cells) else ""
            row[column] = "" if text in EMPTY else text
        rows.append((line, row))
    return Source(name=file.name, kind=kind, columns=set(columns), rows=rows)


def _text(cell: str, column: str) -> str:
    """Verweise stehen in manchen Spalten als HTML-Text, z. B. „&amp;“. Dabei kommen Zeichen
    herein, die beim Lesen der Datei schon entfernt waren."""
    # Eine Zahl mit Tausenden Ziffern als Zeichen bleibt so stehen
    with contextlib.suppress(ValueError):
        cell = html.unescape(cell)
    text = CONTROL.sub("", strip_direction(cell))
    if column in LONG:
        return text.strip()
    return text.replace("\n", " ").strip() if column in EXACT else " ".join(text.split())


def _yes(text: str) -> bool:
    return text.casefold() in YES


def _note(*parts: str) -> str:
    """Freitext für die Notiz, nichts doppelt"""
    return "\n".join(dict.fromkeys(part.strip() for part in parts if part.strip()))


# --- Netz und DNS -----------------------------------------------------------------------------


class Translator:
    """Übersetzt alle Dateien aus NetBox zusammen"""

    def __init__(self, ctx: Context, sources: list[Source], rooms: dict[str, int]) -> None:
        self.ctx = ctx
        self.sources = sources
        self.chosen = rooms
        # Räume und Geräte sieht nur, wer Racks lesen darf
        self.reads_racks = ctx.user.has_any_role(*RACK_ROLES)
        self.rooms = _rooms(ctx) if self.reads_racks else {}
        self.known = load_known(ctx.db) if self.reads_racks else Known()
        name_members(sources)
        self.renamed = self._own_names()
        self.places: dict[str, Place] = {}
        self.ports = _ports(sources)
        self.glass = _glass(sources)
        self.flows = _flows(sources, self.ports)
        self.plugs = _plugs(sources, self.ports)
        self.own_forms = _own_forms(ctx) if self.reads_racks else set()
        self.cables = _cable_column(sources)
        self.twice = _twice(sources) | self.renamed.clashes
        self.labels = {
            (row["device"].casefold(), row["name"]): _label(row)
            for source in sources
            if source.kind in PORT_LISTS
            for _, row in source.rows
        }
        # Modelle, in die ihre Anschlüsse aus NetBox nicht passen
        self.unfit: list[str] = []
        # Geräte, deren Anschlüsse in der Werkbank ganz anders heißen
        self.strangers: set[str] = set()
        self.alike_devices = {alike(name): name for name in self.known.loose_devices}
        self.moved = self._renumbered()
        self.models = _model_names(sources)
        self.kinds = _device_kinds(sources)
        self.device_names = {row["name"].casefold() for _, row in self.rows("devices")}
        self.interfaces = {
            (row["device"].casefold(), row["name"]) for _, row in self.rows("interfaces")
        }
        # Für Adressen an passiven Geräten: Netzwerkanschlüsse und Arten, die mitkommen
        self.networked = {
            row["device"].casefold()
            for _, row in self.rows("interfaces")
            if _port_kind("interfaces", row["type"])
        }
        self.passive: dict[str, bool] = {}
        self.bare_owners: set[str] = set()
        # Gerät → seine primäre Adresse
        self.primary = {
            row["name"].casefold(): (
                row.get("address") or row.get("ipv4") or row.get("ipv6") or ""
            ).split("/")[0]
            for _, row in self.rows("devices")
        }
        self.paths = {room_path(room): room for room in self.rooms.values()}
        # Ort in NetBox → Räume der Racks von dort, die schon hier stehen
        self.own_rooms: dict[str, set[str]] = defaultdict(set)
        for _, row in self.rows("racks"):
            if "own_room" in row:
                self.own_rooms[_place_key(row)].add(row["own_room"])
        self.alike_racks: dict[str, list[tuple[str, int]]] = defaultdict(list)
        for name, room_id in self.known.loose_racks:
            self.alike_racks[alike(name)].append((name, room_id))
        self._find_places()
        self._same_look()
        self.contents = self._find_contents()
        self.sites = self._find_sites()
        self.vlans = VlanPlaces(ctx, self._site)
        self.vlans.read(self.rows("vlans"))
        self.rack_places = self._find_racks()
        self.rack_twice = self._same_racks()
        model_kinds = self._model_kinds()
        self.coming_kinds = {
            row["name"].casefold(): self._kind_here(row, model_kinds)
            for _, row in self.rows("devices")
        }

    def rows(self, kind: str) -> Iterable[tuple[int, Row]]:
        return (row for source in self.sources if source.kind == kind for row in source.rows)

    def _own_names(self) -> Renamed:
        if not self.reads_racks:
            return Renamed()
        rooms = {number: room_path(room) for number, room in self.rooms.items()}
        return use_own_names(self.sources, self.known, rooms)

    def _twice_text(self, device: str) -> str:
        clash = device.casefold() in self.renamed.clashes
        return (NAME_TAKEN if clash else TWICE).format(device)

    def exists(self, table: Table, key: str) -> bool:
        return self.ctx.find(table, key) is not None

    def translate(self, source: Source) -> list[CsvFile]:
        work: dict[str, Callable[[Source], list[CsvFile]]] = {
            "prefixes": self._prefixes,
            "vlans": self._vlans,
            "addresses": self._addresses,
            "zones": self._zones,
            "records": self._records,
            "racks": self._racks,
            "device_types": self._types,
            "devices": self._devices,
            "cables": self._cables,
        }
        if source.kind == "rear":
            out = _file(source, ["Gerät", "Anschluss"])
            out.notes.append(
                "Rückanschlüsse sind in der Werkbank keine eigenen Anschlüsse. Sie dienen hier "
                "dazu, Kabel zwischen Patchfeldern als feste Leitungen zu erkennen."
            )
            return [out]
        return work.get(source.kind, self._device_ports)(source)

    # --- Orte ---

    def _find_places(self) -> None:
        for _, row in self.rows("racks"):
            if "own_room" in row:
                # Schon in der Werkbank: Dort steht der Raum
                continue
            key = _place_key(row)
            if key not in self.places:
                if len(self.places) >= PLACES_MAX:
                    raise CsvError(f"Mehr als {PLACES_MAX} Orte. Teil die Liste der Racks auf.")
                room_id = self.chosen.get(key)
                if room_id is None and key not in self.chosen:
                    room_id = self._guess(row)
                room = room_id if room_id in self.rooms else None
                self.places[key] = Place(key=key, racks=0, room_id=room)
            self.places[key].racks += 1

    def _same_look(self) -> None:
        """Racks ohne Nummer, deren Name im selben Raum nur anders geschrieben ist"""
        here: dict[tuple[int, str], list[str]] = defaultdict(list)
        for name, room_id in self.known.loose_racks:
            here[room_id, look(name)].append(name)
        for _, row in self.rows("racks"):
            place = self.places.get(_place_key(row))
            if "own_room" not in row and place and place.room_id:
                found = here.get((place.room_id, look(row["name"])), [])
                if len(found) == 1:
                    row["own_name"] = found[0]

    def _rack_doubt(self, row: Row) -> str:
        """Steht ein Rack mit so einem Namen schon irgendwo, ist es vielleicht dasselbe. Was seine
        Nummer aus NetBox hat, ist sicher ein anderes."""
        found = [
            (name, self.rooms[room_id])
            for name, room_id in self.alike_racks.get(alike(row["name"]), [])
            if room_id in self.rooms
        ]
        if not found:
            return self._contents_doubt(row)
        name, room = found[0]
        return (
            f"In der Werkbank steht schon ein Rack „{name}“ in „{room_path(room)}“. Ist es "
            "dasselbe, wähl bei „Orte aus NetBox“ diesen Raum und gib ihm denselben Namen wie in "
            "NetBox. Sonst entsteht ein zweites."
        )

    def _find_contents(self) -> dict[tuple[str, str], set[tuple[str, int]]]:
        """(Standort, Rack) in NetBox → Racks ohne Nummer, in denen Geräte daraus hier stehen"""
        out: dict[tuple[str, str], set[tuple[str, int]]] = defaultdict(set)
        for _, row in self.rows("devices"):
            if row["rack"] and (rack := self.known.inside.get(row["name"].casefold())):
                out[row["site"], row["rack"]].add(rack)
        return out

    def _contents_doubt(self, row: Row) -> str:
        """Vor dem Merken der Nummern umbenannt: Dann verraten nur noch die Geräte das Rack"""
        found = sorted(self.contents.get((row["site"], row["name"]), set()))
        if "own_room" in row or not found:
            return ""
        name, room_id = found[0]
        where = f" in „{room_path(self.rooms[room_id])}“" if room_id in self.rooms else ""
        return (
            f"Geräte daraus stehen hier schon im Rack „{name}“{where}. Ist es dasselbe, gib ihm "
            f"dort kurz den Namen „{row['name']}“ und lies noch einmal ein. Danach kannst du es "
            "wieder umbenennen. Sonst entsteht ein zweites."
        )

    def _device_doubt(self, name: str, serial: str) -> str:
        found = self.alike_devices.get(alike(name)) if name else None
        found = found or self.known.serials.get(serial.casefold())
        return (
            f"In der Werkbank gibt es schon ein Gerät „{found}“ mit ähnlichem Namen oder gleicher "
            f"Seriennummer. Ist es dasselbe, gib ihm dort kurz den Namen „{name}“ und lies noch "
            "einmal ein. Danach kannst du es wieder umbenennen. Sonst entsteht ein zweites."
            if found
            else ""
        )

    def _guess(self, row: Row) -> int | None:
        """Raum der schon übernommenen Racks von dort, sonst einer, der wie die Lokation heißt.
        Gibt es nicht genau einen, wählt die Person"""
        own = self.own_rooms.get(_place_key(row), set())
        if len(own) == 1:
            return self.paths[next(iter(own))].id
        name = row.get("location", "").casefold()
        found = [
            room
            for room in self.rooms.values()
            if name and name in (room.name.casefold(), room.description.casefold())
        ]
        site = row.get("site", "").casefold()
        same = [room for room in found if room.site.rsplit(", ", 1)[0].casefold() == site]
        fits = same or found
        return fits[0].id if len(fits) == 1 else None

    def _room(self, row: Row) -> str:
        if "own_room" in row:
            return row["own_room"]
        place = self.places.get(_place_key(row))
        return room_path(self.rooms[place.room_id]) if place and place.room_id else ""

    def _find_sites(self) -> dict[str, set[str]]:
        """Name in NetBox → Standorte der Werkbank: gleicher Name, sonst die Orte der Räume"""
        same: dict[str, set[str]] = defaultdict(set)
        for site in site_names(self.ctx.db).values():
            same[site.casefold()].add(site)
            same[site.rsplit(", ", 1)[0].casefold()].add(site)
        mapped: dict[str, set[str]] = defaultdict(set)
        for place in self.places.values():
            if place.room_id:
                name = place.key.split(" / ")[0].casefold()
                mapped[name].add(self.rooms[place.room_id].site)
        for _, row in self.rows("racks"):
            if "own_room" in row:
                mapped[row["site"].casefold()].add(self.paths[row["own_room"]].site)
        return {**mapped, **same}

    def _site(self, name: str) -> str:
        found = self.sites.get(name.casefold(), set()) if name else set()
        return next(iter(found)) if len(found) == 1 else ""

    def _find_racks(self) -> dict[tuple[str, str], dict[str, set[tuple[str, str]]]]:
        """(Standort, Rack) → Ort in NetBox → Name und Raum in der Werkbank"""
        out: dict[tuple[str, str], dict[str, set[tuple[str, str]]]] = defaultdict(dict)
        for _, row in self.rows("racks"):
            places = out[row["site"], row["name"]]
            places.setdefault(_place_key(row), set()).add((_rack_name(row), self._room(row)))
        return out

    def _same_racks(self) -> set[tuple[str, str]]:
        """(Raum, Name) von Racks, die es in NetBox mehrmals gibt und die in der Werkbank eins
        wären. In welchem ein Gerät steckt, ließe sich dann nicht mehr sagen."""
        found: dict[tuple[str, str], set[str]] = defaultdict(set)
        for source in self.sources:
            for line, row in source.rows if source.kind == "racks" else ():
                if room := self._room(row):
                    number = row.get("id") or f"{source.name} {line}"
                    found[room, _rack_name(row).casefold()].add(number)
        return {key for key, racks in found.items() if len(racks) > 1}

    def _rack_of(self, row: Row) -> tuple[str, str, str]:
        """Name und Raum des Racks, in dem ein Gerät steckt, oder der Grund, warum er offen ist"""
        found = self.rack_places.get((row["site"], row["rack"]), {})
        if _place_key(row) in found:
            found = {_place_key(row): found[_place_key(row)]}
        if not found:
            problem = f"Lies auch die Racks aus NetBox ein: „{row['rack']}“ steht in keiner Datei."
            return row["rack"], "", problem
        key, racks = next(iter(found.items()))
        if len(found) > 1 or len(racks) > 1:
            problem = f"Das Rack „{row['rack']}“ gibt es in NetBox an mehreren Orten."
            return row["rack"], "", problem
        name, room = next(iter(racks))
        if (room, name.casefold()) in self.rack_twice:
            return name, "", self._rack_twice_text(name)
        return name, room, "" if room else f"Wähl oben den Raum für „{key}“."

    def _rack_twice_text(self, name: str) -> str:
        own = {new.casefold() for _, new in self.renamed.racks}
        return (RACK_TAKEN if name.casefold() in own else RACK_TWICE).format(name)

    # --- Netze und Adressen ---

    def _prefixes(self, source: Source) -> list[CsvFile]:
        nets = _file(source, ["Netz", "Name", "VLAN", "Standort", "Notiz"])
        blocks = _file(source, ["Block", "Bezeichnung", "Notiz"])
        parsed = [(line, row, _network(row["prefix"])) for line, row in source.rows]
        above = _parents([net for _, _, net in parsed if net is not None])
        above |= {net for _, row, net in parsed if net and row["status"].casefold() == "container"}
        parents = self._above(source, [(at, row, net) for at, row, net in parsed if net in above])
        sites = homeless = 0
        for line, row, net in parsed:
            if net in above:
                continue
            vlan = split_label(row.get("vlan", ""))
            vlan_name = vlan[1] if vlan else ""
            description = row.get("description", "")
            known = net is not None and self.exists(SUBNETS, str(net))
            name = description or vlan_name or ("" if known else row["prefix"])
            text = _note(description if len(name) > 120 else "", _vrf(row), row.get("comments", ""))
            where = row.get("scope") or row.get("site", "")
            if net is not None and net.is_global:
                homeless += bool(where)
                blocks.rows.append((line, [row["prefix"], name[:120], text]))
                continue
            site = self._site(where)
            sites += bool(where and not site)
            number = ""
            if vlan:
                lost = bool(where and not site)
                number = self.vlans.at_net(vlan[0], vlan_name, site, line, homeless=lost)
            nets.rows.append((line, [row["prefix"], name[:120], number, site, text]))
        if sites:
            nets.notes.append(
                f"Bei {sites} {'Netz' if sites == 1 else 'Netzen'} fehlt der Standort: "
                "Den Namen aus NetBox gibt es unter „Standorte“ nicht."
            )
        if homeless:
            blocks.notes.append(
                f"{homeless} {'Block kommt' if homeless == 1 else 'Blöcke kommen'} ohne Standort. "
                "Wähl ihn danach unter „Öffentliche IPs“ am Block."
            )
        if self.vlans.unsure:
            count = len(self.vlans.unsure)
            nets.notes.append(
                f"Bei {count} {'Netz' if count == 1 else 'Netzen'} fehlt das VLAN: Welches mit "
                "dieser Nummer gemeint ist, lässt sich nicht sicher sagen. Hol die VLANs mit "
                "oder wähl es danach am Netz."
            )
        # VLANs, die nur am Netz stehen, in keiner eigenen Liste
        vlans = _file(source, VLAN_HEADER)
        vlans.rows = [(line, [*cells, ""]) for line, cells in self.vlans.take_added()]
        return _filled(parents, nets, blocks, vlans)

    def _above(self, source: Source, rows: list[tuple[int, Row, Net | None]]) -> CsvFile:
        """Übergeordnete Netze: gleich große nur einmal, am liebsten das ohne VRF"""
        out = _file(source, [PARENT, "Name", "Standort", "Notiz"])
        found: dict[Net, tuple[int, Row]] = {}
        stay: list[str] = []
        public: list[str] = []
        twice = sites = 0
        for line, row, net in rows:
            if net is None:
                continue
            if self.exists(SUBNETS, str(net)):
                stay.append(str(net))
            elif net.is_global:
                public.append(str(net))
            elif net in found:
                twice += 1
                if _vrf(found[net][1]) and not _vrf(row):
                    found[net] = line, row
            else:
                found[net] = line, row
        for net, (line, row) in found.items():
            description, vlan = row.get("description", ""), row.get("vlan", "")
            name = description or ("" if self.exists(PARENTS, str(net)) else str(net))
            where = row.get("scope") or row.get("site", "")
            site = self._site(where)
            sites += bool(where and not site)
            text = _note(
                description if len(name) > 120 else "",
                _vrf(row),
                f"VLAN in NetBox: {vlan}" if vlan else "",
                row.get("comments", ""),
            )
            out.rows.append((line, [str(net), name[:120], site, text]))
        if stay:
            one = len(set(stay)) == 1
            out.notes.append(
                f"{some_names(dict.fromkeys(stay))} {'steht' if one else 'stehen'} hier schon als "
                f"Netz mit eigenen Adressen und {'bleibt' if one else 'bleiben'} es. Netze darin "
                "lassen sich so nicht übernehmen."
            )
        if public:
            out.notes.append(
                f"Übergeordnete Netze mit öffentlichen Adressen kommen nicht mit: "
                f"{some_names(dict.fromkeys(public))}. Öffentliche Blöcke stehen für sich."
            )
        if twice:
            out.notes.append(
                "Übergeordnete Netze, die es in NetBox in mehreren VRFs gibt, kommen nur einmal."
            )
        if sites:
            out.notes.append(
                f"Bei {sites} {'übergeordnetem Netz' if sites == 1 else 'übergeordneten Netzen'} "
                "fehlt der Standort: Den Namen aus NetBox gibt es unter „Standorte“ nicht."
            )
        return out

    def _vlans(self, source: Source) -> list[CsvFile]:
        out = _file(source, VLAN_HEADER)
        for line, row in source.rows:
            status = row["status"]
            text = _note(
                row.get("description", ""),
                row.get("comments", ""),
                "" if status.casefold() in ("", "active", "aktiv") else f"In NetBox: {status}",
            )
            site, problem = self.vlans.at_list(row)
            if problem:
                out.problems[line] = problem
            out.rows.append((line, [row["vid"], row["name"][:120], site, text]))
        if self.vlans.homeless:
            count = self.vlans.homeless
            out.notes.append(
                f"{count} {'VLAN gilt' if count == 1 else 'VLANs gelten'} erst einmal überall: Den "
                "Standort aus NetBox gibt es unter „Standorte“ nicht."
            )
        return [out]

    def _addresses(self, source: Source) -> list[CsvFile]:
        link = [DEVICE, PORT]
        inside = _file(source, ["Adresse", "Name", "Art", "Zweck", *link, MANAGEMENT, "Notiz"])
        outside = _file(source, ["Adresse", "Zweck", "Dienst", *link, "Notiz"])
        unsure = 0
        for line, row in source.rows:
            address = row["address"].split("/")[0]
            description = row.get("description", "")
            machine = row.get("machine", "")
            name = row["dns_name"] or row.get("parent", "") or machine or description
            text = _note(
                "" if name == description else description,
                row.get("comments", ""),
                f"Virtuelle Maschine: {machine}" if machine and machine != name else "",
            )
            device, port, sure = self._owner(source, row)
            unsure += not sure
            reserved = row["status"].casefold() in ("reserved", "reserviert")
            if _is_public(address):
                # Was die Werkbank schon genauer weiß, bleibt
                known = self.exists(PUBLIC, address)
                purpose = "reserviert" if reserved else "" if known else "sonstiges"
                outside.rows.append((line, [address, purpose, name[:120], device, port, text]))
            else:
                known = self.exists(HOSTS, address)
                kind = "reserviert" if reserved else "" if known else "vergeben"
                name = name or ("" if known else "aus NetBox")
                role = "" if known else row.get("role", "")
                first = _yes(row.get("primary", "")) or (
                    address == self.primary.get(device.casefold())
                )
                main = "ja" if device and first else ""
                cells = [address, name[:120], kind, role, device, port, main, text]
                inside.rows.append((line, cells))
        if outside.rows:
            outside.notes.append(
                "Den Zweck kennt NetBox nicht, er steht erst einmal auf „sonstiges“."
            )
        if unsure:
            (inside if inside.rows else outside).notes.append(
                f"{unsure} {'Adresse kommt' if unsure == 1 else 'Adressen kommen'} ohne Gerät: Ob "
                "es ein Infrastruktur-Gerät ist, zeigen erst die Schnittstellen. Lies sie "
                f"zusammen mit den Adressen ein. {ALL_DATA}"
            )
        if self.bare_owners:
            (inside if inside.rows else outside).notes.append(
                "Diese Geräte sind hier passiv, ihre Adressen kommen ohne Gerät: "
                f"{', '.join(sorted(self.bare_owners)[:10])}."
            )
        if note := self._other_dns_names(source):
            (inside if inside.rows else outside).notes.append(note)
        return _filled(inside, outside)

    def _other_dns_names(self, source: Source) -> str:
        """Hinweis, wo der DNS-Name aus NetBox nicht zu den Zonen der Werkbank passt. Ohne passende
        Zone bleibt offen, was stimmt."""
        view = dns_view(self.ctx.db, all_zones=True)
        zones = set(self.ctx.db.scalars(select(NetZone.name)))
        # Zonen, die gerade mitkommen, stehen noch nicht in der Werkbank
        coming = coming_names(row for _, row in self.rows("records"))
        found = []
        for _, row in source.rows:
            name = row["dns_name"].casefold().rstrip(".")
            address = row["address"].split("/")[0].casefold()
            if not name or coming.get(name, set()) & {address, ""}:
                continue
            here = [*view.names.get(address, []), *view.via_cname.get(address, [])]
            labels = name.split(".")
            covered = any(".".join(labels[at:]) in zones for at in range(len(labels)))
            if name not in here and (here or covered):
                instead = f"dort {here[0]}" if here else "dort kein Eintrag"
                found.append(f"{address} ({name[:80]}, {instead})")
        if not found:
            return ""
        more = f" und {len(found) - 10} weitere" if len(found) > 10 else ""
        return (
            f"Bei {len(found)} {'Adresse' if len(found) == 1 else 'Adressen'} passt der DNS-Name "
            f"aus NetBox nicht zu deinen DNS-Zonen: {', '.join(found[:10])}{more}."
        )

    def _owner(self, source: Source, row: Row) -> tuple[str, str, bool]:
        """Gerät und Anschluss einer Adresse; das Letzte: Es bleibt nichts offen. Unter „Parent“
        kann auch eine virtuelle Maschine stehen, erst die Schnittstelle macht es eindeutig."""
        device, name = row.get("parent", ""), row.get("interface", "")
        key = device.casefold()
        if row.get("other"):
            return "", "", False
        if not device or key in self.twice or not self._has_device(device):
            return "", "", True
        # Ohne Namen kommt sie von „Aus NetBox holen“ und liegt an einer virtuellen Schnittstelle
        if "interface" not in source.columns or (name and (key, name) not in self.interfaces):
            return "", "", False
        port = self.ports.get(("interfaces", key, name))
        if self._is_passive(device):
            self.bare_owners.add(device)
            return "", "", True
        return device, port.name if port and not self._unsure(device) else "", True

    def _is_passive(self, name: str) -> bool:
        """Hat das Gerät hier keine IP-Adressen? Eine Leiste, deren Netzwerkanschluss gerade
        mitkommt, hat welche."""
        key = name.casefold()
        if key not in self.passive:
            network = key in self.networked
            found = self.ctx.find(DEVICES, name.lower())
            if found is not None:
                kind = self.ctx.db.get_one(RackDevice, found).kind
                active = device_active(self.ctx.db, found) or is_active(
                    kind, passive=True, network=network
                )
            else:
                kind = key_for(self.coming_kinds.get(key, "Sonstiges"), KINDS)
                active = is_active(kind, passive=False, network=network)
            self.passive[key] = not active
        return self.passive[key]

    def _has_device(self, name: str) -> bool:
        if not self.reads_racks:
            return False
        return name.casefold() in self.device_names or self.exists(DEVICES, name.lower())

    def _zones(self, source: Source) -> list[CsvFile]:
        out = _file(source, ["Zone", "Prüfung", "Standard-TTL", "Notiz"])
        for line, row in source.rows:
            text = self._cut(out, row, 2000)
            name = row["name"].rstrip(".")
            ttl = row.get("default_ttl", "")
            if ttl and not (ttl.isascii() and ttl.isdigit() and int(ttl[:20]) <= TTL_MAX):
                out.notes.append(f"Die Standard-TTL von „{name[:80]}“ ist ungültig und fehlt.")
                ttl = ""
            # Was in NetBox nicht aktiv ist, fände der Abgleich im DNS auch nicht
            idle = row["status"].casefold() not in ("", "active", "aktiv", "dynamic")
            check = "keine" if idle and not self.exists(ZONES, zone_name(name) or "") else ""
            out.rows.append((line, [name, check, ttl, text]))
        return [out]

    def _records(self, source: Source) -> list[CsvFile]:
        out = _file(source, [ID_COLUMN, "Zone", "Name", "Typ", "Wert", "TTL", "Aktiv", "Notiz"])
        skipped = 0
        match = compare_records(self.ctx, source.rows)
        out.doubts = match.doubts
        for line, row in source.rows:
            if row["type"].upper() == "SOA":
                skipped += 1
                continue
            value = match.values.get(line, row["value"])
            if value.endswith(CUT):
                out.problems[line] = (
                    "NetBox kürzt lange Werte beim Export. Lies für diese Zone die Zonendatei ein "
                    "oder trag den Eintrag von Hand ein."
                )
            zone = zone_of(row)
            active = row.get("active", "").casefold()
            active = "nein" if active in ("false", "nein") else "ja" if active else ""
            text = " ".join(row.get("description", "").split())[:300]
            ident = match.idents.get(line, "")
            cells = [ident, zone, row["name"], row["type"], value, row.get("ttl", ""), active, text]
            out.rows.append((line, cells))
        if skipped:
            out.notes.append(f"{skipped} SOA-Einträge ausgelassen: Sie gehören zum DNS-Server.")
        return [out]

    # --- Racks und Geräte ---

    def _racks(self, source: Source) -> list[CsvFile]:
        out = _file(source, ["Rack", "Raum", "Höhe (HE)", "Notiz"])
        for line, row in source.rows:
            room, name = self._room(row), _rack_name(row)
            if not room:
                out.problems[line] = f"Wähl oben den Raum für „{_place_key(row)}“."
            elif (room, name.casefold()) in self.rack_twice:
                out.problems[line] = self._rack_twice_text(name)
            _number_line(out, line, row)
            text = self._cut(out, row, 1000)
            height = re.sub(r"(?:U|HE)$", "", row["height"]).strip()
            out.rows.append((line, [name, room, height, text]))
            if doubt := self._rack_doubt(row):
                out.doubts[line] = doubt
        if self.renamed.racks:
            out.notes.append(renamed_note("Racks", self.renamed.racks))
        return [out]

    @staticmethod
    def _cut(out: CsvFile, row: Row, limit: int) -> str:
        """Notiz, höchstens so lang wie in der Werkbank: Ein langer Kommentar hielte sonst das Rack
        und alles darin auf"""
        text = _note(row.get("description", ""), row.get("comments", ""))
        if len(text) <= limit:
            return text
        out.notes.append(f"Die Notiz zu „{row['name']}“ ist auf {limit} Zeichen gekürzt.")
        return text[: limit - 1].rstrip() + CUT

    def _known(self, model: str) -> str:
        """Art eines vorhandenen Modells: Sie bleibt, aus NetBox kommt sie nur geschätzt"""
        found = self.ctx.db.get(RackModel, self.ctx.find(MODELS, model.lower()) or 0)
        return KINDS.get(found.kind, "") if found else ""

    def _types(self, source: Source) -> list[CsvFile]:
        out = _file(source, ["Modell", "Art", "Höhe (HE)", "Halbe Tiefe", "Anschlüsse"])
        bare: list[str] = []
        merged: list[str] = []
        kinds = self._model_kinds()
        wanted = {
            self._model_of(row).lower()
            for _, row in self.rows("devices")
            if not self.exists(DEVICES, row["name"].lower())
        }
        for line, row in source.rows:
            model = _model_name(row.get("manufacturer", ""), row["device_type"])
            if current_model(self.ctx, model) != model:
                # Hier mit einem anderen Modell zusammengelegt: Es kommt nicht wieder dazu
                merged.append(model)
                continue
            kind = self._known(model) or kinds.get(model) or _guess_kind(model)
            depth = ""
            if "full_depth" in source.columns:
                depth = "nein" if _yes(row["full_depth"]) else "ja"
            height = _height(row["height"]) if "height" in source.columns else ""
            if model.lower() in wanted and self._known(model):
                height, depth = self._keep_size(out, model, height, depth)
            ports, empty = self._model_ports(model, kind, row.get("port_groups", ""))
            if empty:
                bare.append(model)
            if empty or (ports and self._known(model)):
                # Ergänzt wird nur, was fehlt; die Maße von hier bleiben dabei
                height, depth = self._keep_size(out, model, height, depth)
            out.rows.append((line, [model, kind, height, depth, ports]))
        if self.unfit:
            out.notes.append(
                "Die Anschlüsse aus NetBox passen nicht in diese Modelle: "
                f"{', '.join(self.unfit[:10])}. Trag sie dort ein."
            )
            self.unfit = []
        if merged:
            some = ", ".join(sorted(merged)[:10]) + (" …" if len(merged) > 10 else "")
            out.notes.append(f"Hier mit anderen Modellen zusammengelegt: {some}.")
        if bare:
            out.notes.append(
                f"Diese Modelle haben hier noch keine Anschlüsse: {', '.join(sorted(bare)[:10])}. "
                "Aus NetBox ergänzt sie, wer „Racks & Kabel“ verwaltet."
            )
        out.notes.append("Die Art ist aus den Namen geschätzt. Prüf sie in der Vorschau.")
        return [out]

    def _model_ports(self, model: str, kind: str, text: str) -> tuple[str, bool]:
        """Anschlüsse aus der Vorlage in NetBox, bei vorhandenen Modellen nur, wenn sie keine
        haben. Der zweite Wert: Sie fehlen, aber diese Person darf sie nicht ergänzen."""
        if not text:
            return "", False
        try:
            # Vor dem Lesen: Eine riesige Zelle soll nicht lange rechnen
            if len(text) > PORTS_TEXT_MAX or text.count(";") >= GROUPS_MAX:
                raise RowError("zu lang")
            check_groups(parse_groups(text), key_for(kind, KINDS))
        except HTTPException, RowError, ValidationError:
            self.unfit.append(model)
            return "", False
        found = self.ctx.db.get(RackModel, self.ctx.find(MODELS, model.lower()) or 0)
        if found is None:
            return text, False
        if found.ports:
            return "", False
        may = self.ctx.user.has_any_role(Role.RACKS_ADMIN)
        return (text, False) if may else ("", True)

    def _keep_size(self, out: CsvFile, model: str, height: str, depth: str) -> tuple[str, str]:
        """Ein neues Gerät braucht das Modell, soll es aber nicht nebenbei ändern"""
        found = MODELS.load(self.ctx, [self.ctx.find(MODELS, model.lower()) or 0])
        for values in found.values():
            other = height and height.replace(".", ",") != values["Höhe (HE)"]
            if other or (depth and depth != values["Halbe Tiefe"]):
                out.notes.append(
                    f"Das Modell „{model}“ hat hier andere Maße als in NetBox. Die von hier "
                    "bleiben und gelten auch für neue Geräte."
                )
        return "", ""

    def _model_kinds(self) -> dict[str, str]:
        """Häufigste Art unter den Geräten eines Modells"""
        found: dict[str, Counter[str]] = defaultdict(Counter)
        for _, row in self.rows("devices"):
            found[self._model_of(row)][self.kinds.get(row["name"].casefold(), "Sonstiges")] += 1
        return {model: count.most_common(1)[0][0] for model, count in found.items()}

    def _kind_here(self, row: Row, kinds: dict[str, str]) -> str:
        """Art, die das Gerät in der Werkbank hat oder bekommt"""
        model = self._model_of(row)
        here = self.known.kinds.get(row["name"].casefold())
        return here or self._known(model) or kinds.get(model, "Sonstiges")

    def _model_of(self, row: Row) -> str:
        maker = row.get("manufacturer") or self.models.get(row["type"], "")
        return current_model(self.ctx, _model_name(maker, row["type"]))

    def _devices(self, source: Source) -> list[CsvFile]:
        names = ["Gerät", "Modell", "Rack", "Raum", "Unterste HE", "Seite", "Seriennummer", "Notiz"]
        out = _file(source, [*names, ROLE])
        roles = {name.casefold(): name for name in roles_for(self.ctx).values()}
        missing: set[str] = set()
        models = _file(source, ["Modell", "Art", "Höhe (HE)"])
        typed = {
            _model_name(row.get("manufacturer", ""), row["device_type"])
            for _, row in self.rows("device_types")
        }
        kinds = self._model_kinds()
        stacks = find_stacks(source, self.known, lambda row: self._kind_here(row, kinds))
        if stacks.cells:
            out.header += STACK_COLUMNS
        out.notes += stacks.notes
        # Neu oder hier noch ohne Rack: Nur dort fehlt mit der Höheneinheit etwas
        no_unit: set[str] = set()
        unplaced = self.known.unplaced
        for line, row in source.rows:
            model = self._model_of(row)
            if model not in typed and not self._known(model):
                typed.add(model)
                height = _height(row.get("height", ""))
                models.rows.append((line, [model, kinds.get(model, "Sonstiges"), height]))
            if not row["name"]:
                out.problems[line] = "Das Gerät hat in NetBox keinen Namen."
            elif row["name"].casefold() in self.twice:
                out.problems[line] = self._twice_text(row["name"])
            _number_line(out, line, row)
            place = ["", "", "", ""]
            unit = _number(row.get("position", ""))
            if row["rack"] and unit:
                rack, room, problem = self._rack_of(row)
                rear = row.get("face", "").casefold() in ("rear", "rückseite")
                place = [rack, room, unit, "hinten" if rear else "vorn"]
                if problem:
                    out.problems.setdefault(line, problem)
            here = row["name"].casefold()
            if row["rack"] and not unit and (here not in self.known.kinds or here in unplaced):
                no_unit.add(row["name"] or "Gerät ohne Namen")
            text = self._cut(out, row, 4000)
            serial = row.get("serial", "")
            stack = stacks.cells.get(line, [])
            wanted = row.get("role", "")
            role = roles.get(wanted.casefold(), "")
            if wanted and not role:
                missing.add(wanted[:80])
            out.rows.append((line, [row["name"], model, *place, serial, text, role, *stack]))
            if doubt := self._device_doubt(row["name"], serial):
                out.doubts[line] = doubt
        if missing:
            some = ", ".join(sorted(missing)[:10]) + (" …" if len(missing) > 10 else "")
            out.notes.append(
                f"Diese Rollen gibt es noch nicht: {some}. Ohne sie kommen die Geräte ohne "
                "Rolle. Leg sie unter „Rack-Modelle“ an und lies die Geräte noch einmal ein."
            )
        if self.renamed.devices:
            out.notes.append(renamed_note("Geräte", self.renamed.devices))
        if "position" not in source.columns:
            out.notes.append(
                "Die Spalte „Position“ fehlt, neue Geräte kommen ohne Platz in die Liste. "
                f"{ALL_DATA}"
            )
        elif no_unit:
            out.notes.append(no_unit_note(no_unit))
        return _filled(models, out)

    # --- Anschlüsse ---

    def _renumbered(self) -> set[str]:
        """Geräte, bei denen die Nummern aus diesen Dateien nicht zu denen in der Werkbank passen,
        z. B. weil nur ein Teil der Anschlüsse dabei ist. Dort zu raten, steckte Kabel um."""
        labels = {
            (values["Gerät"].casefold(), values["Anschluss"].casefold()): values["Beschriftung"]
            for values in (PORTS.load(self.ctx, None) if self.ports else {}).values()
        }
        renamed: dict[str, set[str]] = defaultdict(set)
        # Anschluss in der Werkbank → Beschriftung laut NetBox
        expected: dict[tuple[str, str], str] = {}
        for (_, device, name), port in self.ports.items():
            expected[device, port.name.casefold()] = self.labels.get((device, name), "")
            if not port.is_called(name):
                renamed[device].add(name)
        # Name aus NetBox, der in der Werkbank an einem Anschluss als Beschriftung steht
        written: dict[tuple[str, str], set[str]] = defaultdict(set)
        for (device, port_name), text in labels.items():
            if text and expected.get((device, port_name)) != text:
                written[device, text.split(": ")[0]].add(port_name)
        self.strangers = {device for device, _ in labels} & {device for _, device, _ in self.ports}
        out = set()
        for (_, device, name), port in self.ports.items():
            label = labels.get((device, port.name.casefold()))
            # In NetBox fiel davor ein Anschluss weg: Dieser hier rutschte beim Zählen nach vorn
            wrong = bool(written.get((device, name[:80]), set()) - {port.name.casefold()})
            if label is not None:
                self.strangers.discard(device)
                head = label.split(": ")[0]
                if port.is_called(name):
                    # Dort steht der Name eines anderen Anschlusses aus NetBox
                    wrong |= head in renamed[device] and self.labels.get((device, name)) != label
                else:
                    wrong |= head != name[:80]
            if wrong:
                out.add(device)
        return out

    def _form(self, here: tuple[str, str]) -> str:
        """Steckerform aus NetBox. Bei LWL füllt sie nur eine Lücke: Sie gilt für die ganze Gruppe,
        und eine von Hand gewählte hielte neue Anschlüsse darin auf."""
        return "" if (here[0], here[1].casefold()) in self.own_forms else self.plugs.get(here, "")

    def _unsure(self, device: str) -> str:
        """Grund, warum die Anschlüsse eines Geräts nicht sicher zuzuordnen sind"""
        if device.casefold() in self.twice:
            return self._twice_text(device)
        if device.casefold() in self.moved:
            return (
                f"Die Anschlüsse von „{device}“ sind in der Werkbank anders nummeriert oder "
                "beschriftet. Lies alle Anschlüsse des Geräts zusammen ein oder trag sie dort ein."
            )
        return ""

    def _device_ports(self, source: Source) -> list[CsvFile]:
        names = ["Gerät", "Anschluss", "Art", "Seite", "Beschriftung", "PoE", "PoE-Standard"]
        names += ["Stromrichtung"] if source.kind in FLOW_OF else []
        names += ["Steckerform"] if source.kind in PLUG_LISTS else []
        with_vlans = "mode" in source.columns and VLANS.may_import(self.ctx)
        names += [UNTAGGED, TAGGED] if with_vlans else []
        out = _file(source, names)
        if not with_vlans and any(self._may_have_vlans(row) for _, row in source.rows):
            out.notes.append(
                "Die VLANs an den Anschlüssen kommen nicht mit: Dafür musst du auch Netze pflegen "
                "dürfen."
            )
        skipped = 0
        others = {row["device"] for _, row in source.rows} if self.strangers else set()
        others = {name for name in others if name.casefold() in self.strangers}
        if others:
            out.notes.append(
                "In der Werkbank stehen schon Anschlüsse mit anderen Namen, die aus NetBox kämen "
                f"dazu: {', '.join(sorted(others)[:10])}."
            )
        for line, row in source.rows:
            kind = _port_kind(source.kind, row["type"])
            if not kind:
                skipped += 1
                continue
            port = self.ports[source.kind, row["device"].casefold(), row["name"]]
            if problem := self._unsure(row["device"]):
                out.problems[line] = problem
            label = _label(row)
            if not port.is_called(row["name"]):
                label = f"{row['name']}: {label}" if label else row["name"]
            cells = [
                row["device"],
                port.name,
                kind,
                _side(source.kind),
                label[:80],
                *_poe(row, kind),
            ]
            here = row["device"].casefold(), port.prefix
            cells += [self.flows.get(here, "")] if source.kind in FLOW_OF else []
            cells += [self._form(here)] if source.kind in PLUG_LISTS else []
            if with_vlans:
                cells += self._port_vlans(row, port.name)
            out.rows.append((line, cells))
        if skipped:
            out.notes.append(
                f"{skipped} virtuelle {'Schnittstelle' if skipped == 1 else 'Schnittstellen'} "
                "(auch WLAN und Bündel) ausgelassen: Dort steckt kein Kabel."
            )
        # VLANs, die es hier noch nicht gibt; an einem Anschluss können es mehrere sein
        vlans = _file(source, VLAN_HEADER)
        vlans.rows = [
            (line, [*cells, ""]) for line, (_, cells) in enumerate(self.vlans.take_added(), start=2)
        ]
        return _filled(out, vlans)

    def _port_vlans(self, row: Row, port: str) -> list[str]:
        """Untagged und tagged eines Anschlusses, als Nummern; nur an Switches"""
        if not self._may_have_vlans(row):
            return ["", ""]
        mode = row["mode"].casefold()
        site = self._site_of(row["device"])

        def numbers(labels: list[str]) -> str:
            """Fehlt eins, ist ein leerer Wert keine Aussage; sonst heißt er „keine“"""
            wanted = list(filter(None, map(split_label, labels)))
            found = [self.vlans.at_port(*vlan, site) for vlan in wanted]
            if not all(found):
                self.ctx.without_vlan.add(f"{row['device']}, {port}")
            return ", ".join(filter(None, found)) or ("" if wanted else NO_VLAN)

        untagged = numbers([row.get("untagged", "")])
        if "all" in mode or "alle" in mode:
            return [untagged, ALL_VLANS]
        if mode in ("access", "zugriff"):
            # Ohne VLAN ist der Anschluss in NetBox nur halb ausgefüllt
            return [untagged if untagged != NO_VLAN else "", NO_VLAN]
        # Namen können Kommas enthalten; ein Eintrag endet mit seiner Nummer in Klammern
        return [untagged, numbers(re.split(r"(?<=\d\)),", row.get("tagged", "")))]

    def _may_have_vlans(self, row: Row) -> bool:
        return bool(row.get("mode")) and self._device_kind(row["device"]) == KINDS[WITH_VLANS]

    def _device_kind(self, device: str) -> str:
        key = device.casefold()
        return self.known.kinds.get(key) or self.kinds.get(key, KINDS[WITH_VLANS])

    @cached_property
    def _device_sites(self) -> dict[str, str]:
        """Gerät → Standort in der Werkbank: dort, wo es steht oder gleich eingebaut wird"""
        rows = {
            name.casefold(): device_id
            for device_id, name in self.ctx.db.execute(select(RackDevice.id, RackDevice.name))
        }
        sites, names = sites_of(self.ctx.db, rows.values()), site_names(self.ctx.db)
        out = {name: names.get(sites.get(key, 0), "") for name, key in rows.items()}
        for _, row in self.rows("devices"):
            name = row["name"].casefold()
            if out.get(name) or not (row["rack"] and _number(row.get("position", ""))):
                continue
            room = self.paths.get(self._rack_of(row)[1])
            out[name] = names.get(room.site_id, "") if room else ""
        return out

    def _site_of(self, device: str) -> str:
        return self._device_sites.get(device.casefold(), "")

    # --- Kabel ---

    def _cables(self, source: Source) -> list[CsvFile]:
        cables = _file(
            source,
            [
                "Von Gerät",
                "Von Anschluss",
                "Nach Gerät",
                "Nach Anschluss",
                "Bezeichnung",
                "Fasertyp",
            ],
        )
        if not source.columns >= {"device_a", "device_b"}:
            cables.error = f"Die Spalten „Device A“ und „Device B“ fehlen. {ALL_DATA}"
            return [cables]
        panels = Panels(self)
        pairs: list[Pair] = []
        for line, row in source.rows:
            ends = [(row["device_a"], row["a"]), (row["device_b"], row["b"])]
            name = row.get("label", "")
            number = f"#{row['id']}" if row.get("id") else ""
            cells = [ends[0][0], ends[0][1], ends[1][0], ends[1][1], name[:40], ""]
            fiber = fiber_of(row.get("type", ""))
            if any("," in device or not device or not port for device, port in ends):
                cables.problems[line] = (
                    "Das Kabel hat mehr als ein Gerät je Ende, ein Gerät mit Komma im Namen oder "
                    "endet an etwas anderem als "
                    "einem Gerät, z. B. einer Leitung des Anbieters."
                )
                cables.rows.append((line, cells))
                continue
            found = [self._end(device, port, {name, number} - {""}) for device, port in ends]
            kinds = [kind for kind, _ in found]
            problem = next((text for _, text in found if text), "")
            if not problem and kinds == ["rear", "rear"]:
                joined, problem = panels.pairs(line, name, fiber, ends)
                pairs += joined
                if not problem:
                    continue
            elif not problem and "rear" in kinds:
                problem = (
                    "Das Kabel steckt hinten an einem Patchfeld. In der Werkbank verbindet hinten "
                    "eine feste Leitung zwei Patchfelder; trag sie auf der Seite „Kabel“ "
                    "unter „Feste Leitungen“ ein."
                )
            if problem:
                cables.problems[line] = problem
            for at, ((device, port), kind) in enumerate(zip(ends, kinds, strict=True)):
                known = self.ports.get((kind, device.casefold(), port))
                cells[at * 2 + 1] = known.name if known else port
            # An einem Kupferanschluss ist der Typ in NetBox wohl vertippt; das Kabel kommt trotzdem
            if all(
                (kind, device.casefold(), port) in self.glass
                for (device, port), kind in zip(ends, kinds, strict=True)
            ):
                cells[5] = fiber
            cables.rows.append((line, cells))
        runs = _file(
            source,
            [
                "Feste Leitung",
                "Von Patchfeld",
                "Von Anschluss",
                "Nach Patchfeld",
                "Nach Anschluss",
                "Anzahl",
                "Fasertyp",
            ],
        )
        runs.rows = _runs(pairs)
        if runs.rows:
            runs.notes.append(
                "Kabel zwischen den Rückseiten zweier Patchfelder sind hier feste Leitungen; "
                "nebeneinander liegende sind zusammengefasst."
            )
        if open_lines := _unclear_fibers(pairs, runs.rows):
            runs.notes.append(
                "Ohne Fasertyp, weil NetBox ihn nicht an allen Kabeln oder verschieden nennt: "
                f"{some_names(open_lines)}."
            )
        return _filled(cables, runs)

    def _end(self, device: str, name: str, cable: set[str]) -> tuple[str, str]:
        """Liste, in der der Anschluss steht, oder der Grund, warum er nicht sicher ist: Eine
        Schnittstelle, eine Konsole und beide Seiten eines Patchfelds dürfen gleich heißen."""
        if problem := self._unsure(device):
            return "", problem
        found = {
            kind: self.cables[kind, device.casefold(), name]
            for kind in (*PORT_LISTS, "rear")
            if (kind, device.casefold(), name) in self.cables
        }
        if not found:
            return "", (
                f"„{name}“ an „{device}“ steht in keiner Datei. Lies die Anschlüsse aus NetBox "
                "zusammen mit den Kabeln ein."
            )
        here = [kind for kind, value in found.items() if value in cable]
        if len(here) == 1:
            return here[0], ""
        only = next(iter(found))
        sure = only != "front" or any(True for _ in self.rows("rear"))
        if not here and len(found) == 1 and found[only] is None and sure:
            return only, ""
        return "", (
            f"Welcher Anschluss „{name}“ an „{device}“ gemeint ist, geht aus den Dateien nicht "
            f"hervor. {ALL_DATA}"
        )


@dataclass(frozen=True)
class Pair:
    """Zwei Anschlüsse vorn an Patchfeldern, die hinten verbunden sind"""

    line: int
    label: str
    a_device: str
    a: Port
    b_device: str
    b: Port
    # Name wie in `FIBERS`; leer: nicht angegeben oder Kupfer
    fiber: str = ""


class Panels:
    """Patchfelder: welcher Rückanschluss zu welchen Frontanschlüssen gehört"""

    def __init__(self, translator: Translator) -> None:
        # (Gerät, Rückanschluss) → Position → Frontanschluss
        self.behind: dict[tuple[str, str], dict[int, Port]] = defaultdict(dict)
        self.used: set[tuple[str, str]] = set()
        self.glass: set[tuple[str, Port]] = set()
        count = 0
        for _, row in translator.rows("front"):
            device = row["device"].casefold()
            port = translator.ports["front", device, row["name"]]
            if ("front", device, row["name"]) in translator.glass:
                self.glass.add((device, port))
            for rear, position in _mapped(row):
                self.behind[device, rear][position] = port
                count += 1
                if count > MAPPINGS_MAX:
                    raise CsvError(
                        "Die Patchfelder haben zu viele Anschlüsse. Teil die Dateien auf."
                    )

    def pairs(
        self, line: int, label: str, fiber: str, ends: list[tuple[str, str]]
    ) -> tuple[list[Pair], str]:
        """Verbundene Anschlüsse vorn, oder der Grund, warum es keine gibt"""
        (a_device, a), (b_device, b) = sorted(ends)
        keys = {(a_device.casefold(), a), (b_device.casefold(), b)}
        if self.used & keys or len(keys) < 2:
            return [], "An einem der Rückanschlüsse steckt schon ein anderes Kabel."
        self.used |= keys
        left = self.behind.get((a_device.casefold(), a), {})
        right = self.behind.get((b_device.casefold(), b), {})
        found = [
            Pair(
                line,
                label,
                a_device,
                left[at],
                b_device,
                right[at],
                fiber
                if (a_device.casefold(), left[at]) in self.glass
                and (b_device.casefold(), right[at]) in self.glass
                else "",
            )
            for at in sorted(left.keys() & right.keys())
        ]
        if found:
            return found, ""
        return [], (
            "Die Rückanschlüsse passen zu keinem Frontanschluss. Lies auch die Front- und "
            "Rückanschlüsse aus NetBox ein."
        )


def _mapped(row: Row) -> list[tuple[str, int]]:
    """Rückanschluss und Position eines Frontanschlusses, je nach Stand von NetBox"""
    if row.get("mappings"):
        parts = [part.strip().rpartition(":") for part in row["mappings"].split(",")]
        return [
            (name, int(at)) for name, _, at in parts if name and re.fullmatch(r"[0-9]{1,4}", at)
        ]
    if row.get("rear_port"):
        at = _number(row.get("rear_position", "")) or "1"
        return [(row["rear_port"], int(at))] if re.fullmatch(r"[0-9]{1,4}", at) else []
    return [(row["name"], 1)]


def _runs(pairs: list[Pair]) -> list[tuple[int, list[str]]]:
    """Fasst Paare zusammen, die auf beiden Seiten der Reihe nach liegen. Der
    Fasertyp gilt nur, wenn ihn alle nennen: Geteilt passte der Block nicht mehr zu der Leitung, die
    hier schon steht, und geraten wird nicht."""
    out: list[tuple[int, list[str]]] = []
    ordered = sorted(
        set(pairs),
        key=lambda pair: (pair.a_device, pair.b_device, pair.a.prefix, pair.a.number, pair.line),
    )
    blocks: list[list[Pair]] = []
    for pair in ordered:
        last = blocks[-1][-1] if blocks else None
        if (
            last is not None
            and (last.a_device, last.b_device) == (pair.a_device, pair.b_device)
            and pair.a == Port(last.a.prefix, last.a.number + 1)
            and pair.b == Port(last.b.prefix, last.b.number + 1)
        ):
            blocks[-1].append(pair)
        else:
            blocks.append([pair])
    names: Counter[str] = Counter()
    used: set[int] = set()
    highest = 0
    for block in blocks:
        first = block[0]
        labels = {pair.label for pair in block}
        name = first.label if len(labels) == 1 and first.label else ""
        name = name or f"{first.a_device} \u2013 {first.b_device}"
        names[name.casefold()] += 1
        if names[name.casefold()] > 1:
            name = f"{name[:36]} {names[name.casefold()]}"
        # Jede Zeile der Vorschau braucht eine eigene Zeile der Datei
        line = next((pair.line for pair in block if pair.line not in used), highest + 1)
        used.add(line)
        highest = max(highest, line)
        ends = [first.a_device, first.a.name, first.b_device, first.b.name]
        fibers = {pair.fiber for pair in block}
        fiber = first.fiber if len(fibers) == 1 else ""
        out.append((line, [name[:40], *ends, str(len(block)), fiber]))
    return sorted(out)


def _unclear_fibers(pairs: list[Pair], runs: list[tuple[int, list[str]]]) -> list[str]:
    """Feste Leitungen ohne Fasertyp, obwohl NetBox an einem ihrer Kabel einen nennt"""
    typed = {(pair.a_device, pair.a.prefix, pair.a.number) for pair in pairs if pair.fiber}
    first = {(pair.a_device, pair.a.name): pair.a for pair in pairs}
    out = []
    for _, (name, device, port, _, _, count, fiber) in runs:
        start = first[device, port]
        numbers = range(start.number, start.number + int(count))
        if not fiber and any((device, start.prefix, number) in typed for number in numbers):
            out.append(name)
    return out


# --- Anschlüsse benennen ----------------------------------------------------------------------


def _port_kind(kind: str, text: str) -> str:
    """Art des Anschlusses; leer: Dort steckt kein Kabel"""
    lower = text.casefold()
    if kind in ("power", "outlets"):
        return "Strom"
    if kind in ("console", "consoleserver"):
        return "Konsole"
    if kind == "front":
        copper = r"\dp\dc|gg45|tera|punch|bnc|connector|mrj|usb|other|andere"
        return "Kupfer" if not lower or re.search(copper, lower) else "LWL"
    if re.match(
        r"virtual|virtuell|bridge|brücke|link aggregation|channel|kanal|ieee 802|other \(w"
        # Mobilfunk
        r"|(?:gsm|cdma|lte|[2-5]g)$",
        lower,
    ):
        return ""
    # „Juniper VCP“ (Virtual Chassis Port) ist dasselbe unter anderem Namen
    if "stack" in lower or "vcp" in lower:
        return "Stacking"
    if re.search(r"base-t|base-c[xr]|xdsl", lower) or lower in ("", "other", "andere", "sonstige"):
        return "Kupfer"
    return "LWL"


# Was NetBox trennt: „Power Ports“ nehmen Strom auf, „Power Outlets“ geben ihn ab
FLOW_OF = {"power": "Eingang", "outlets": "Ausgang"}
# Listen, deren Art auch die Steckerform sagen kann
PLUG_LISTS = (*FLOW_OF, "interfaces", "front")


def _plug(kind: str, text: str) -> str:
    """Steckerform aus der Art in NetBox („iec-60320-c13“, „C13“); leer: keine, die die Werkbank
    kennt, oder eine, die nicht zur Liste passt"""
    if kind in ("interfaces", "front"):
        return _fiber_plug(kind, text.casefold().strip())
    if found := re.search(r"(?:^|[^a-z0-9])c(13|14|19|20)$", text.casefold().strip()):
        plug = f"C{found[1]}"
    elif re.search(r"\bita-f$|\bcee.7.3\b", text.casefold()):
        plug = "Schuko"
    else:
        return ""
    return plug if FLOWS[PLUGS[plug]] == FLOW_OF.get(kind) else ""


def fiber_of(text: str) -> str:
    """„smf-os2“ oder „Multimode Fiber (OM4)“ → Fasertyp, wie ihn der Import nennt. Ohne Klasse
    („smf“) bleibt er offen: Geraten wird nicht."""
    found = re.search(r"\b(os[12]|om[1-5])\b", text.casefold())
    return fiber_text(found[1]) if found else ""


def _fiber_plug(kind: str, text: str) -> str:
    """Schacht („10gbase-x-sfpp“, „QSFP28 (100GE)“) oder Buchse am Patchfeld („lc-upc“, „LC/UPC“).
    OSFP, FC und andere Formen kennt die Werkbank nicht, dort bleibt es offen."""
    if kind == "interfaces":
        found = re.search(r"\b(q?sfp)", text)
        return found[1].upper() if found else ""
    found = re.match(r"(lc|sc|st|mpo|lsh|e2000)(?:[/-][au]?pc)?$", text)
    # LSH ist der Normname von E2000
    return {"lsh": "E2000"}.get(found[1], found[1].upper()) if found else ""


def _side(kind: str) -> str:
    return "hinten" if kind in ("power", "outlets") else "vorn"


def _poe(row: Row, kind: str) -> tuple[str, str]:
    """PoE und Standard eines Anschlusses, in Worten der Werkbank"""
    role = {"pd": "braucht", "pse": "liefert"}.get(row.get("poe_mode", "").casefold(), "")
    if not role or kind != "Kupfer":
        return "", ""
    found = re.search(r"802\.3(af|at|bt)", row.get("poe_type", ""))
    return role, found[1] if found else ""


def _split(name: str) -> tuple[str, int | None]:
    found = re.search(r"[0-9]{1,3}$", name)
    return (name[: found.start()].strip(), int(found[0])) if found else (name.strip(), None)


def _label(row: Row) -> str:
    return row.get("label") or " ".join(row.get("description", "").split())


def _cable_column(sources: list[Source]) -> dict[tuple[str, str, str], str | None]:
    """Kabel je Anschluss laut NetBox; None: Die Spalte fehlt in der Datei"""
    return {
        (source.kind, row["device"].casefold(), row["name"]): row.get("cable")
        for source in sources
        if source.kind in PORT_LISTS or source.kind == "rear"
        for _, row in source.rows
        if source.kind == "rear" or _port_kind(source.kind, row["type"])
    }


def _twice(sources: list[Source]) -> set[str]:
    """Geräte, deren Name in NetBox mehrmals vorkommt. In der Werkbank ist er eindeutig."""
    devices: dict[str, set[str]] = defaultdict(set)
    ports: dict[tuple[str, str, str], set[str]] = defaultdict(set)
    for source in sources:
        for line, row in source.rows:
            # Dieselbe Liste zweimal hochgeladen ist kein zweites Gerät
            number = row.get("id") or f"{source.name} {line}"
            if source.kind == "devices" and row["name"]:
                devices[row["name"].casefold()].add(number)
            elif source.kind in PORT_LISTS:
                ports[source.kind, row["device"].casefold(), row["name"]].add(number)
    return {name for name, found in devices.items() if len(found) > 1} | {
        device for (_, device, _), found in ports.items() if len(found) > 1
    }


def _short(prefix: str) -> str:
    """„TenGigabitEthernet1/0/“ ist zu lang für eine Bezeichnung: „TeGi1/0/“"""
    if len(prefix) <= PREFIX_MAX:
        return prefix
    words = re.sub(r"([A-Z][a-z])[a-z]+", r"\1", prefix)
    return words[:PREFIX_MAX].strip()


def _ports(sources: list[Source]) -> dict[tuple[str, str, str], Port]:
    """Name jedes Anschlusses in der Werkbank. Dort haben Gruppen eine Bezeichnung und Nummern ab
    1 ohne Lücken; wo das nicht passt („eth0“, 25 bis 28 als SFP), wird neu gezählt, und der Name
    aus NetBox steht in der Beschriftung."""
    devices: dict[str, dict[tuple[str, str, str], list[tuple[str, str, int | None]]]] = {}
    seen: set[tuple[str, str, str]] = set()
    for source in sources:
        for _, row in source.rows if source.kind in PORT_LISTS else ():
            device, name = row["device"].casefold(), row["name"]
            kind = _port_kind(source.kind, row["type"])
            if not kind or (source.kind, device, name) in seen:
                continue
            seen.add((source.kind, device, name))
            prefix, number = _split(name)
            group = _short(prefix).casefold(), kind, _side(source.kind)
            groups = devices.setdefault(device, {})
            groups.setdefault(group, []).append((source.kind, name, number))
    out: dict[tuple[str, str, str], Port] = {}
    for device, groups in devices.items():
        if len(groups) > GROUPS_MAX:
            groups = _joined(groups)
        taken: set[str] = set()
        for (_, kind, _), entries in groups.items():
            entries.sort(key=lambda entry: (entry[2] is None, entry[2] or 0))
            prefixes = {_split(name)[0] for _, name, _ in entries}
            prefix = _short(min(prefixes)) if len(prefixes) == 1 else kind
            base, at = prefix, 1
            while prefix.casefold() in taken:
                at += 1
                word = {"LWL": "SFP"}.get(kind, kind)
                prefix = f"{word} {chr(63 + at)}"
                if at == 2:
                    prefix = f"{base} {word}".strip()[:PREFIX_MAX].strip()
            taken.add(prefix.casefold())
            for number, (source_kind, name, _) in enumerate(entries, start=1):
                out[source_kind, device, name] = Port(prefix, number)
    return out


def _glass(sources: list[Source]) -> set[tuple[str, str, str]]:
    """LWL-Anschlüsse: Liste, Gerät und Name in NetBox"""
    return {
        (source.kind, row["device"].casefold(), row["name"])
        for source in sources
        if source.kind in PORT_LISTS
        for _, row in source.rows
        if _port_kind(source.kind, row["type"]) == "LWL"
    }


def _flows(
    sources: list[Source], ports: dict[tuple[str, str, str], Port]
) -> dict[tuple[str, str], str]:
    """Eingang oder Ausgang je Gerät und Bezeichnung. Nur bei Geräten mit Steckdosen: Verbraucher
    haben ohnehin nur Eingänge. Heißen Ein- und Ausgänge gleich, bleibt es offen."""
    found: dict[tuple[str, str], set[str]] = {}
    spread = set()
    for source in sources:
        for _, row in source.rows if source.kind in FLOW_OF else ():
            device = row["device"].casefold()
            if source.kind == "outlets":
                spread.add(device)
            prefix = ports[source.kind, device, row["name"]].prefix
            found.setdefault((device, prefix), set()).add(FLOW_OF[source.kind])
    return {
        key: next(iter(flows))
        for key, flows in found.items()
        if key[0] in spread and len(flows) == 1
    }


def _own_forms(ctx: Context) -> set[tuple[str, str]]:
    """Gerät und Bezeichnung der LWL-Anschlüsse, die in der Werkbank schon eine Form haben"""
    query = (
        select(RackDevice.name, RackPortGroup.prefix)
        .join(RackPortGroup, RackPortGroup.device_id == RackDevice.id)
        .where(RackPortGroup.kind == FIBER, RackPortGroup.plug != "")
    )
    return {(name.casefold(), prefix.casefold()) for name, prefix in ctx.db.execute(query)}


def _plugs(
    sources: list[Source], ports: dict[tuple[str, str, str], Port]
) -> dict[tuple[str, str], str]:
    """Steckerform je Gerät und Bezeichnung; bleibt offen, wenn eine Gruppe mehrere hat."""
    found: dict[tuple[str, str], set[str]] = defaultdict(set)
    for source in sources:
        for _, row in source.rows if source.kind in PLUG_LISTS else ():
            device = row["device"].casefold()
            # Virtuelle Schnittstellen haben keinen Anschluss
            if port := ports.get((source.kind, device, row["name"])):
                found[device, port.prefix].add(_plug(source.kind, row["type"]))
    return {key: next(iter(plugs)) for key, plugs in found.items() if len(plugs) == 1}


def _joined(
    groups: dict[tuple[str, str, str], list[tuple[str, str, int | None]]],
) -> dict[tuple[str, str, str], list[tuple[str, str, int | None]]]:
    """Zu viele Gruppen für ein Gerät: je Art und Seite eine"""
    out: dict[tuple[str, str, str], list[tuple[str, str, int | None]]] = {}
    for (_, kind, side), entries in groups.items():
        out.setdefault(("", kind, side), []).extend(entries)
    return out


PORT_LISTS = ("interfaces", "front", "power", "outlets", "console", "consoleserver")
# Listen, zu denen die Netz-Dateien werden; es genügt, eine davon zu pflegen
NETZ_KINDS: dict[str, tuple[Table, ...]] = {
    "prefixes": (SUBNETS, PARENTS, BLOCKS),
    "vlans": (VLANS,),
    "addresses": (HOSTS, PUBLIC),
    "zones": (ZONES,),
    "records": (RECORDS,),
}
RACK_TWICE = (
    "Das Rack „{}“ gibt es in NetBox mehrmals, und alle gehören zum selben Raum. Gib dort jedem "
    "einen eigenen Namen."
)
RACK_TAKEN = (
    "„{}“ heißt in diesem Raum schon ein anderes Rack aus NetBox. Gib einem von beiden einen "
    "anderen Namen."
)
NAME_TAKEN = (
    "„{}“ heißt in der Werkbank schon ein anderes Gerät aus NetBox. Gib einem von beiden einen "
    "anderen Namen."
)
TWICE = (
    "Das Gerät „{}“ gibt es in NetBox mehrmals. In der Werkbank braucht jedes einen eigenen Namen."
)

# --- Geräte -----------------------------------------------------------------------------------

# Reihenfolge zählt: „Core-Switch“ ist ein Switch, „Storage-Server“ ein Speicher
KIND_WORDS: tuple[tuple[str, str], ...] = (
    # Vor dem Patchfeld: „Blanking Panel“ ist eine Blende, „Rangierpanel“ eine Kabelführung
    ("Blende", r"\bblenden?\b|blind(platte|panel|abdeckung)|\bblank(ing)?\b|filler.?panel"),
    ("Kabelführung", r"kabel.?(führung|manage)|cable.?(manage|organi)|rangier(panel|bügel)"),
    # „Disk Shelf“ ist ein Speicher
    ("Fachboden", r"fachboden|einlegeboden|^\W*shelf\W*$|(rack|cantilever|sliding|fixed).?shelf"),
    ("Patchfeld", r"patch|panel|rangier"),
    ("Steckdosenleiste", r"\bpdu\b|steckdose|leiste|power dist"),
    ("USV", r"\busv\b|\bups\b"),
    ("Sonstiges", r"access.?point|\bap\b|wlan|kvm|kamera|camera"),
    ("Firewall", r"firewall|\bfw\b|fortigate"),
    ("NAS oder Speicher", r"\bnas\b|\bsan\b|netapp|storage|speicher|synology|qnap"),
    ("Switch", r"switch|\bsw\b|\bcore\b|\baccess\b|distribution|\bleaf\b|\bspine\b"),
    ("Router", r"router|gateway"),
    ("Server", r"server|\bsrv\b|host|esx|hyper|poweredge|proliant|\bnode\b"),
)


# Diese Arten haben keine Anschlüsse. „Server mit Blende“ und „Patch Panel mit Kabelführung“ sind
# keine: Geschätzt werden sie nur, wenn kein Wort für etwas anderes spricht
BARE_KINDS = ("Blende", "Kabelführung", "Fachboden")


def _kind_of_text(text: str, bare: bool) -> str:
    found = [kind for kind, words in KIND_WORDS if re.search(words, text, re.IGNORECASE)]
    other = [kind for kind in found if kind not in BARE_KINDS]
    # „Panel“ und „Rangier…“ stehen auch in „Blanking Panel“ und „Rangierpanel“
    doubt = [kind for kind in other if kind != "Patchfeld" or re.search("patch", text, re.I)]
    if bare and not doubt and len(found) > len(other):
        return found[0]
    return other[0] if other else ""


def _guess_kind(*texts: str, bare: bool = True) -> str:
    """`bare`: Kommen Blende, Kabelführung und Fachboden infrage?"""
    kinds = (_kind_of_text(text.replace("_", " "), bare) for text in texts)
    return next((kind for kind in kinds if kind), "Sonstiges")


def _device_kinds(sources: list[Source]) -> dict[str, str]:
    """Art je Gerät: aus Rolle, Modell und Name; mit Frontanschlüssen ist es ein Patchfeld"""
    fronts, active = set(), set()
    for source in sources:
        for _, row in source.rows:
            if source.kind in ("front", "rear"):
                fronts.add(row["device"].casefold())
            elif source.kind == "interfaces":
                active.add(row["device"].casefold())
    out = {}
    for source in sources:
        for _, row in source.rows if source.kind == "devices" else ():
            name = row["name"].casefold()
            guessed = _guess_kind(row["role"], row["type"], row["name"], bare=name not in active)
            if guessed == "Sonstiges" and row.get("vc"):
                guessed = "Switch"
            out[name] = "Patchfeld" if name in fronts - active else guessed
    return out


def _model_name(maker: str, model: str) -> str:
    starts = model.casefold().startswith(maker.casefold())
    return (model if starts else f"{maker} {model}")[:80].strip()


def _model_names(sources: list[Source]) -> dict[str, str]:
    """Modell → Hersteller, für Dateien ohne diese Spalte"""
    return {
        row["device_type"]: row["manufacturer"]
        for source in sources
        if source.kind == "device_types"
        for _, row in source.rows
    }


# --- Kleinigkeiten ----------------------------------------------------------------------------


def _file(source: Source, header: list[str]) -> CsvFile:
    return CsvFile(name=source.name, header=header, origin=TITLES[source.kind])


def _filled(*files: CsvFile) -> list[CsvFile]:
    """Ohne die leeren, aber mindestens eine: Jede Datei taucht in der Vorschau auf. Hinweise der
    leeren stehen dann an der ersten."""
    kept = [file for file in files if file.rows] or [files[0]]
    kept[0].notes[:0] = [note for file in files if file not in kept for note in file.notes]
    return kept


def _rack_name(row: Row) -> str:
    return row.get("own_name") or row["name"]


def _number_line(out: CsvFile, line: int, row: Row) -> None:
    if number := number_of(row.get("id", "")):
        out.numbers[line] = number


def _place_key(row: Row) -> str:
    return " / ".join(part for part in (row.get("site", ""), row.get("location", "")) if part)[:300]


def _number(text: str) -> str:
    """„12,0“ und „12.0“ → „12“; 0 heißt in NetBox „keine Angabe“"""
    clean = re.sub(r"[.,]0+$", "", text)
    return "" if clean == "0" else clean


def no_unit_note(names: Iterable[str]) -> str:
    """Im Rack, aber ohne Position: Wo es dort steckt, lässt sich nicht sagen"""
    return (
        f"In NetBox im Rack, aber ohne Höheneinheit („Position“): {some_names(names)}. Der Platz "
        "kommt deshalb nicht mit. Trag die Position in NetBox ein und hol das Gerät noch einmal, "
        "oder bau es hier selbst ein. Senkrechte Steckdosenleisten baust du seitlich ein."
    )


def _height(text: str) -> str:
    return _number(text) or "1"


def _vrf(row: Row) -> str:
    name = row.get("vrf", "")
    return "" if name.casefold() in ("", "global", "weltweit") else f"VRF: {name}"


def _network(text: str) -> Net | None:
    try:
        return ipaddress.ip_network(text, strict=False)
    except ValueError:
        return None


def _is_public(text: str) -> bool:
    try:
        return ipaddress.ip_address(text).is_global
    except ValueError:
        return False


def _parents(nets: list[Net]) -> set[Net]:
    """Netze, in denen andere aus der Liste liegen"""
    out: set[Net] = set()
    known = set(nets)
    for net in known:
        # Von eng nach weit: Sobald eines schon als übergeordnet gilt, sind es alle darüber
        for length in range(net.prefixlen - 1, -1, -1):
            above = net.supernet(new_prefix=length)
            if above in known:
                if above in out:
                    break
                out.add(above)
    return out


def _allowed(ctx: Context, kind: str) -> bool:
    return any(table.may_import(ctx) for table in NETZ_KINDS.get(kind, (DEVICES,)))


def _with_ports(source: Source) -> Iterable[str]:
    if source.kind not in PORT_LISTS:
        return ()
    return (row["device"] for _, row in source.rows if _port_kind(source.kind, row["type"]))


def translate(ctx: Context, files: list[CsvFile], rooms: dict[str, int]) -> Result:
    """Dateien aus NetBox durch eigene ersetzt; die übrigen bleiben, wie sie sind. Was die Person
    nicht pflegen darf, wird gar nicht erst übersetzt."""
    if all(kind_of(file.name, file.header) is None for file in files):
        return Result(files=files)
    found = [source_of(file) for file in files]
    allowed = {kind for kind in TITLES if _allowed(ctx, kind)}
    sources = [source for source in found if source and source.kind in allowed]
    translator = Translator(ctx, sources, rooms)
    ctx.own_ports = {
        plain_text(device, 80).lower() for source in sources for device in _with_ports(source)
    }
    out: list[CsvFile] = []
    for file, source in zip(files, found, strict=True):
        if source is None:
            out.append(file)
        elif source.kind in allowed:
            out += translator.translate(source)
        else:
            denied = _file(source, [])
            denied.error = f"Für „{TITLES[source.kind]}“ fehlt dir das Recht zum Pflegen."
            out.append(denied)
    return Result(files=out, places=sorted(translator.places.values(), key=lambda place: place.key))
