"""CSV-Dateien aus NetBox in die eigenen Listen übersetzen; danach läuft der Import wie sonst.

NetBox exportiert, was die Tabelle zeigt („Aktuelle Ansicht“) oder alle Spalten („Alle Daten“); die
Überschriften sind auf Englisch oder Deutsch, je nach Sprache der Person. Erkannt wird eine Liste
an ihren Spalten. Übersetzt wird aus allen Dateien zusammen: Kabel brauchen die Namen aus den
Schnittstellen, Racks die Räume, die die Person in der Vorschau den Orten aus NetBox zuordnet.

Geprüft gegen den Quelltext von NetBox 3.7 bis 4.x (`*/tables/*.py`) und des Plugins NetBox DNS.
"""

import html
import ipaddress
import re
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field

from werkbank.modules.exchange.csvfile import CsvFile
from werkbank.modules.exchange.racks import MODELS, _rooms, room_path
from werkbank.modules.exchange.tables import Context
from werkbank.modules.network.subnets import _site_names
from werkbank.modules.racks.common import RACK_ROLES
from werkbank.modules.racks.models import KINDS, RackModel

Row = dict[str, str]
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
    "device_type": ("device type", "gerätetyp"),
    "dns_name": ("dns name", "dns-name"),
    "enabled": ("enabled", "aktiviert"),
    "face": ("rack face", "face", "rackseite"),
    "feed_leg": ("feed leg", "phasenlage"),
    "fqdn": ("fqdn",),
    "full_depth": ("full depth", "volle tiefe"),
    "height": ("height", "u height", "height (u)", "höhe", "höhe in he", "höhe (he)"),
    "id": ("id",),
    "label": ("label", "bezeichnung", "beschriftung"),
    "location": ("location", "lokation"),
    "manufacturer": ("manufacturer", "hersteller"),
    "mappings": ("mappings", "zuordnungen"),
    "maximum_draw": ("maximum draw (w)", "maximaler stromverbrauch (w)"),
    "name": ("name",),
    "parent": ("parent", "übergeordnet"),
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
    "tags": ("tags", "schlagwörter"),
    "ttl": ("ttl",),
    "default_ttl": ("default ttl",),
    "type": ("type", "typ"),
    "value": ("value", "wert"),
    "view": ("view", "ansicht"),
    "vlan": ("vlan",),
    "vrf": ("vrf",),
}
# Art der Liste → Spalten, an denen sie zu erkennen ist; die erste passende gilt
LISTS: tuple[tuple[str, tuple[str, ...], tuple[str, ...]], ...] = (
    # (Art, alle davon, mindestens eine davon)
    ("cables", ("a", "b"), ()),
    ("addresses", ("address", "dns_name", "status"), ()),
    ("prefixes", ("prefix", "status"), ()),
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
    ("console", ("name", "device", "type", "speed"), ()),
)
TITLES = {
    "cables": "Kabel",
    "addresses": "IP-Adressen",
    "prefixes": "Prefixe",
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
}
ALL_DATA = "Wähle in NetBox beim Export „Alle Daten“ („All Data“)."
EMPTY = {"\u2014", "-", "None"}
YES = {"true", "yes", "ja", "\u2714"}
# So viele Gruppen von Anschlüssen darf ein Gerät haben (racks/ports.py)
GROUPS_MAX = 12
PREFIX_MAX = 20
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
            # Verweise stehen in manchen Spalten als HTML-Text, z. B. „&amp;“
            text = html.unescape(cells[at]).strip() if at < len(cells) else ""
            row[column] = "" if text in EMPTY else text
        rows.append((line, row))
    return Source(name=file.name, kind=kind, columns=set(columns), rows=rows)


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
        # Räume sieht nur, wer Racks lesen darf
        self.rooms = _rooms(ctx) if ctx.user.has_any_role(*RACK_ROLES) else {}
        self.sites = set(_site_names(ctx.db).values())
        self.places: dict[str, Place] = {}
        self.ports = _ports(sources)
        self.models = _model_names(sources)
        self.kinds = _device_kinds(sources)
        self._find_places()

    def rows(self, kind: str) -> Iterable[tuple[int, Row]]:
        return (row for source in self.sources if source.kind == kind for row in source.rows)

    def translate(self, source: Source) -> list[CsvFile]:
        work: dict[str, Callable[[Source], list[CsvFile]]] = {
            "prefixes": self._prefixes,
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
                "dazu, Kabel zwischen Patchfeldern als Strecken zu erkennen."
            )
            return [out]
        return work.get(source.kind, self._device_ports)(source)

    # --- Orte ---

    def _find_places(self) -> None:
        for _, row in self.rows("racks"):
            key = _place_key(row)
            if key not in self.places:
                room_id = self.chosen.get(key)
                if room_id is None and key not in self.chosen:
                    room_id = self._guess(row)
                room = room_id if room_id in self.rooms else None
                self.places[key] = Place(key=key, racks=0, room_id=room)
            self.places[key].racks += 1

    def _guess(self, row: Row) -> int | None:
        """Raum, der wie die Lokation heißt, wenn es nur einen gibt; sonst wählt die Person"""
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
        place = self.places.get(_place_key(row))
        return room_path(self.rooms[place.room_id]) if place and place.room_id else ""

    def _site(self, name: str) -> str:
        """Standort wie in der Werkbank: gleicher Name, sonst der Ort der zugeordneten Räume"""
        same = {
            site
            for site in self.sites
            if name.casefold() in (site.casefold(), site.rsplit(", ", 1)[0].casefold())
        }
        mapped = {
            self.rooms[place.room_id].site
            for place in self.places.values()
            if place.room_id and place.key.split(" / ")[0] == name
        }
        found = same or mapped
        return next(iter(found)) if name and len(found) == 1 else ""

    # --- Netze und Adressen ---

    def _prefixes(self, source: Source) -> list[CsvFile]:
        nets = _file(source, ["Netz", "Name", "VLAN", "Standort", "Notiz"])
        blocks = _file(source, ["Block", "Bezeichnung", "Notiz"])
        parsed = [(line, row, _network(row["prefix"])) for line, row in source.rows]
        parents = _parents([net for _, _, net in parsed if net is not None])
        skipped = sites = 0
        for line, row, net in parsed:
            if net in parents or row["status"].casefold() == "container":
                skipped += 1
                continue
            vlan = re.search(r"\((\d{1,4})\)$", row.get("vlan", ""))
            vlan_name = row.get("vlan", "")[: vlan.start()].strip() if vlan else ""
            description = row.get("description", "")
            vrf = row.get("vrf", "")
            vrf = "" if vrf.casefold() in ("", "global", "weltweit") else f"VRF: {vrf}"
            name = description or vlan_name or row["prefix"]
            text = _note(description if len(name) > 120 else "", vrf, row.get("comments", ""))
            if net is not None and net.is_global:
                blocks.rows.append((line, [row["prefix"], name[:120], text]))
                continue
            where = row.get("scope") or row.get("site", "")
            site = self._site(where)
            sites += bool(where and not site)
            number = vlan[1] if vlan else ""
            nets.rows.append((line, [row["prefix"], name[:120], number, site, text]))
        if skipped:
            nets.notes.append(
                f"{skipped} übergeordnete {'Netz' if skipped == 1 else 'Netze'} ausgelassen: "
                "In der Werkbank überschneiden sich Netze nicht."
            )
        if sites:
            nets.notes.append(
                f"Bei {sites} {'Netz' if sites == 1 else 'Netzen'} fehlt der Standort: "
                "Den Namen aus NetBox gibt es unter „Standorte“ nicht."
            )
        return _filled(nets, blocks)

    def _addresses(self, source: Source) -> list[CsvFile]:
        inside = _file(source, ["Adresse", "Name", "Art", "Notiz"])
        outside = _file(source, ["Adresse", "Zweck", "Dienst", "Notiz"])
        for line, row in source.rows:
            address = row["address"].split("/")[0]
            description = row.get("description", "")
            name = row["dns_name"] or row.get("parent", "") or description
            text = _note("" if name == description else description, row.get("comments", ""))
            reserved = row["status"].casefold() in ("reserved", "reserviert")
            if _is_public(address):
                purpose = "reserviert" if reserved else "sonstiges"
                outside.rows.append((line, [address, purpose, name[:120], text]))
            else:
                kind = "reserviert" if reserved else "vergeben"
                inside.rows.append((line, [address, (name or "aus NetBox")[:120], kind, text]))
        if outside.rows:
            outside.notes.append(
                "Den Zweck kennt NetBox nicht, er steht erst einmal auf „sonstiges“."
            )
        return _filled(inside, outside)

    def _zones(self, source: Source) -> list[CsvFile]:
        out = _file(source, ["Zone", "Standard-TTL", "Notiz"])
        for line, row in source.rows:
            text = _note(row.get("description", ""), row.get("comments", ""))
            out.rows.append((line, [row["name"].rstrip("."), row.get("default_ttl", ""), text]))
        return [out]

    def _records(self, source: Source) -> list[CsvFile]:
        out = _file(source, ["Zone", "Name", "Typ", "Wert", "TTL", "Aktiv", "Notiz"])
        skipped = 0
        for line, row in source.rows:
            if row["type"].upper() == "SOA":
                skipped += 1
                continue
            value = row["value"]
            if value.endswith(CUT):
                out.problems[line] = (
                    "NetBox kürzt lange Werte beim Export. Lies für diese Zone die Zonendatei ein "
                    "oder trag den Eintrag von Hand ein."
                )
            # Andere Ansichten stehen als „[Ansicht] Zone“ in der Spalte
            zone = re.sub(r"^\[[^\]]*\] ", "", row["zone"]).rstrip(".")
            active = "nein" if row.get("active", "True").casefold() in ("false", "nein") else "ja"
            text = " ".join(row.get("description", "").split())[:300]
            cells = [zone, row["name"], row["type"], value, row.get("ttl", ""), active, text]
            out.rows.append((line, cells))
        if skipped:
            out.notes.append(f"{skipped} SOA-Einträge ausgelassen: Sie gehören zum DNS-Server.")
        return [out]

    # --- Racks und Geräte ---

    def _racks(self, source: Source) -> list[CsvFile]:
        out = _file(source, ["Rack", "Raum", "Höhe (HE)", "Notiz"])
        for line, row in source.rows:
            room = self._room(row)
            if not room:
                out.problems[line] = f"Wähl oben den Raum für „{_place_key(row)}“."
            text = _note(row.get("description", ""), row.get("comments", ""))
            height = re.sub(r"\s*(?:U|HE)$", "", row["height"])
            out.rows.append((line, [row["name"], room, height, text]))
        return [out]

    def _known(self, model: str) -> str:
        """Art eines vorhandenen Modells: Sie bleibt, aus NetBox kommt sie nur geschätzt"""
        found = self.ctx.db.get(RackModel, self.ctx.find(MODELS, model.lower()) or 0)
        return KINDS.get(found.kind, "") if found else ""

    def _types(self, source: Source) -> list[CsvFile]:
        out = _file(source, ["Modell", "Art", "Höhe (HE)", "Halbe Tiefe"])
        kinds = self._model_kinds()
        for line, row in source.rows:
            model = _model_name(row.get("manufacturer", ""), row["device_type"])
            kind = self._known(model) or kinds.get(model) or _guess_kind(model)
            depth = ""
            if "full_depth" in source.columns:
                depth = "nein" if _yes(row["full_depth"]) else "ja"
            out.rows.append((line, [model, kind, _height(row.get("height", "")), depth]))
        out.notes.append("Die Art ist aus den Namen geschätzt. Prüf sie in der Vorschau.")
        return [out]

    def _model_kinds(self) -> dict[str, str]:
        """Häufigste Art unter den Geräten eines Modells"""
        found: dict[str, Counter[str]] = defaultdict(Counter)
        for _, row in self.rows("devices"):
            found[self._model_of(row)][self.kinds.get(row["name"].casefold(), "Sonstiges")] += 1
        return {model: count.most_common(1)[0][0] for model, count in found.items()}

    def _model_of(self, row: Row) -> str:
        maker = row.get("manufacturer") or self.models.get(row["type"], "")
        return _model_name(maker, row["type"])

    def _devices(self, source: Source) -> list[CsvFile]:
        names = ["Gerät", "Modell", "Rack", "Raum", "Unterste HE", "Seite", "Seriennummer", "Notiz"]
        out = _file(source, names)
        models = _file(source, ["Modell", "Art", "Höhe (HE)"])
        typed = {
            _model_name(row.get("manufacturer", ""), row["device_type"])
            for _, row in self.rows("device_types")
        }
        kinds = self._model_kinds()
        loose = 0
        for line, row in source.rows:
            model = self._model_of(row)
            if model not in typed and not self._known(model):
                typed.add(model)
                height = _height(row.get("height", ""))
                models.rows.append((line, [model, kinds.get(model, "Sonstiges"), height]))
            if not row["name"]:
                out.problems[line] = "Das Gerät hat in NetBox keinen Namen."
            place = [row["rack"], self._room(row), _number(row.get("position", "")), ""]
            place[3] = (
                "hinten" if row.get("face", "").casefold() in ("rear", "rückseite") else "vorn"
            )
            if not row["rack"] or not place[2]:
                loose += bool(row["rack"])
                place = ["", "", "", ""]
            elif not place[1]:
                place[1] = self._room_of_rack(row)
            text = _note(row.get("description", ""), row.get("comments", ""))
            serial = row.get("serial", "")
            out.rows.append((line, [row["name"], model, *place, serial, text]))
        if "position" not in source.columns:
            out.notes.append(
                f"Die Spalte „Position“ fehlt, darum bleibt alles ohne Platz. {ALL_DATA}"
            )
        elif loose:
            out.notes.append(
                f"{loose} {'Gerät steht' if loose == 1 else 'Geräte stehen'} in NetBox im Rack, "
                "aber ohne Höheneinheit. Sie kommen ohne Platz in die Liste."
            )
        return _filled(models, out)

    def _room_of_rack(self, row: Row) -> str:
        """Steht am Gerät keine Lokation: der Raum des Racks mit diesem Namen am Standort"""
        rooms = {
            self._room(rack)
            for _, rack in self.rows("racks")
            if rack["name"] == row["rack"] and rack["site"] == row["site"]
        }
        return next(iter(rooms)) if len(rooms) == 1 else ""

    def _device_ports(self, source: Source) -> list[CsvFile]:
        names = ["Gerät", "Anschluss", "Art", "Seite", "Beschriftung", "PoE", "PoE-Standard"]
        out = _file(source, names)
        skipped = 0
        for line, row in source.rows:
            kind = _port_kind(source.kind, row["type"])
            if not kind:
                skipped += 1
                continue
            port = self.ports[source.kind, row["device"].casefold(), row["name"]]
            same = port.name.replace(" ", "").casefold() == row["name"].replace(" ", "").casefold()
            label = row.get("label") or row.get("description", "")
            if not same:
                label = f"{row['name']}: {label}" if label else row["name"]
            poe = {"pd": "braucht", "pse": "liefert"}.get(row.get("poe_mode", "").casefold(), "")
            found = re.search(r"802\.3(af|at|bt)", row.get("poe_type", ""))
            standard = found[1] if found and poe and kind == "Kupfer" else ""
            cells = [
                row["device"],
                port.name,
                kind,
                _side(source.kind),
                label[:80],
                poe if kind == "Kupfer" else "",
                standard,
            ]
            out.rows.append((line, cells))
        # Nummern haben keine Lücken: Die Zeilen eines Geräts müssen der Reihe nach kommen
        if skipped:
            out.notes.append(
                f"{skipped} virtuelle {'Schnittstelle' if skipped == 1 else 'Schnittstellen'} "
                "(auch WLAN und Bündel) ausgelassen: Dort steckt kein Kabel."
            )
        return [out]

    # --- Kabel ---

    def _cables(self, source: Source) -> list[CsvFile]:
        cables = _file(
            source, ["Von Gerät", "Von Anschluss", "Nach Gerät", "Nach Anschluss", "Bezeichnung"]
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
            cells = [ends[0][0], ends[0][1], ends[1][0], ends[1][1], name[:40]]
            if any("," in device or not device or not port for device, port in ends):
                cables.problems[line] = (
                    "Das Kabel hat mehr als ein Gerät je Ende oder endet an etwas anderem als "
                    "einem Gerät, z. B. einer Leitung des Anbieters."
                )
                cables.rows.append((line, cells))
                continue
            rear = [panels.is_rear(device, port, {name, number}) for device, port in ends]
            if all(rear):
                found = panels.pairs(line, name, ends)
                pairs += found
                if found:
                    continue
                cables.problems[line] = (
                    "Die Rückanschlüsse passen zu keinem Frontanschluss. Lies auch die Front- und "
                    "Rückanschlüsse aus NetBox ein."
                )
            elif any(rear):
                cables.problems[line] = (
                    "Das Kabel steckt hinten an einem Patchfeld. In der Werkbank verbindet hinten "
                    "eine Strecke zwei Patchfelder; trag sie unter „Strecken“ ein."
                )
            for at, (device, port) in enumerate(ends):
                cells[at * 2 + 1] = self.port_name(device, port)
            cables.rows.append((line, cells))
        runs = _file(
            source,
            [
                "Strecke",
                "Von Patchfeld",
                "Von Anschluss",
                "Nach Patchfeld",
                "Nach Anschluss",
                "Anzahl",
            ],
        )
        runs.rows = _runs(pairs)
        if runs.rows:
            runs.notes.append(
                "Kabel zwischen den Rückseiten zweier Patchfelder sind hier Strecken; "
                "nebeneinander liegende sind zusammengefasst."
            )
        return _filled(cables, runs)

    def port_name(self, device: str, name: str) -> str:
        for kind in ("interfaces", "front", "power", "outlets", "console"):
            if port := self.ports.get((kind, device.casefold(), name)):
                return port.name
        return name


@dataclass(frozen=True)
class Pair:
    """Zwei Anschlüsse vorn an Patchfeldern, die hinten verbunden sind"""

    line: int
    label: str
    a_device: str
    a: Port
    b_device: str
    b: Port


class Panels:
    """Patchfelder: welcher Rückanschluss zu welchen Frontanschlüssen gehört"""

    def __init__(self, translator: Translator) -> None:
        self.front: dict[tuple[str, str], str] = {}
        self.rear: dict[tuple[str, str], str] = {}
        # (Gerät, Rückanschluss) → Position → Frontanschluss
        self.behind: dict[tuple[str, str], dict[int, Port]] = defaultdict(dict)
        for _, row in translator.rows("rear"):
            self.rear[row["device"].casefold(), row["name"]] = row.get("cable", "")
        for _, row in translator.rows("front"):
            device = row["device"].casefold()
            self.front[device, row["name"]] = row.get("cable", "")
            port = translator.ports["front", device, row["name"]]
            for rear, position in _mapped(row):
                self.behind[device, rear][position] = port

    def is_rear(self, device: str, port: str, names: set[str]) -> bool:
        """Vorn und hinten dürfen gleich heißen; dann sagt die Spalte „Kabel“, welcher es ist"""
        key = device.casefold(), port
        if key not in self.rear:
            return False
        if key not in self.front:
            return True
        used = names - {""}
        return self.rear[key] in used and self.front[key] not in used

    def pairs(self, line: int, label: str, ends: list[tuple[str, str]]) -> list[Pair]:
        (a_device, a), (b_device, b) = sorted(ends)
        left = self.behind.get((a_device.casefold(), a), {})
        right = self.behind.get((b_device.casefold(), b), {})
        return [
            Pair(line, label, a_device, left[at], b_device, right[at])
            for at in sorted(left.keys() & right.keys())
        ]


def _mapped(row: Row) -> list[tuple[str, int]]:
    """Rückanschluss und Position eines Frontanschlusses, je nach Stand von NetBox"""
    if row.get("mappings"):
        found = [part.strip().rpartition(":") for part in row["mappings"].split(",")]
        return [(name, int(at)) for name, _, at in found if name and at.isdecimal()]
    if row.get("rear_port"):
        at = _number(row.get("rear_position", "")) or "1"
        return [(row["rear_port"], int(at) if at.isdecimal() else 1)]
    return [(row["name"], 1)]


def _runs(pairs: list[Pair]) -> list[tuple[int, list[str]]]:
    """Fasst Paare zusammen, die auf beiden Seiten der Reihe nach liegen"""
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
    for block in blocks:
        first = block[0]
        labels = {pair.label for pair in block}
        name = first.label if len(labels) == 1 and first.label else ""
        name = name or f"{first.a_device} \u2013 {first.b_device}"
        names[name.casefold()] += 1
        if names[name.casefold()] > 1:
            name = f"{name[:36]} {names[name.casefold()]}"
        # Jede Zeile der Vorschau braucht eine eigene Zeile der Datei
        line = next(
            (pair.line for pair in block if pair.line not in used), max(used, default=0) + 1
        )
        used.add(line)
        ends = [first.a_device, first.a.name, first.b_device, first.b.name]
        out.append((line, [name[:40], *ends, str(len(block))]))
    return sorted(out)


# --- Anschlüsse benennen ----------------------------------------------------------------------


def _port_kind(kind: str, text: str) -> str:
    """Art des Anschlusses; leer: Dort steckt kein Kabel"""
    lower = text.casefold()
    if kind in ("power", "outlets"):
        return "Strom"
    if kind == "console":
        return "Konsole"
    if kind == "front":
        copper = r"\d+p\d+c|gg45|tera|punch|bnc|connector|mrj|usb|other|andere"
        return "Kupfer" if not lower or re.search(copper, lower) else "LWL"
    if re.match(
        r"virtual|virtuell|bridge|brücke|link aggregation|channel|kanal|ieee 802|other \(w", lower
    ):
        return ""
    if re.search(r"base-t|base-cx", lower) or lower in ("", "other", "andere", "sonstige"):
        return "Kupfer"
    return "LWL"


def _side(kind: str) -> str:
    return "hinten" if kind in ("power", "outlets") else "vorn"


def _split(name: str) -> tuple[str, int | None]:
    found = re.fullmatch(r"(.*?)\s*(\d{1,3})", name)
    return (found[1].strip(), int(found[2])) if found else (name.strip(), None)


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


def _joined(
    groups: dict[tuple[str, str, str], list[tuple[str, str, int | None]]],
) -> dict[tuple[str, str, str], list[tuple[str, str, int | None]]]:
    """Zu viele Gruppen für ein Gerät: je Art und Seite eine"""
    out: dict[tuple[str, str, str], list[tuple[str, str, int | None]]] = {}
    for (_, kind, side), entries in groups.items():
        out.setdefault(("", kind, side), []).extend(entries)
    return out


PORT_LISTS = {"interfaces", "front", "power", "outlets", "console"}

# --- Geräte -----------------------------------------------------------------------------------

# Reihenfolge zählt: „Core-Switch“ ist ein Switch, „Storage-Server“ ein Speicher
KIND_WORDS: tuple[tuple[str, str], ...] = (
    ("Patchfeld", r"patch|panel|rangier"),
    ("Steckdosenleiste", r"\bpdu\b|steckdose|leiste|power dist"),
    ("USV", r"\busv\b|\bups\b"),
    ("Sonstiges", r"access.?point|\bap\b|wlan|kvm|kamera|camera"),
    ("Firewall", r"firewall|\bfw\b|fortigate"),
    ("NAS oder Speicher", r"\bnas\b|\bsan\b|storage|speicher|synology|qnap"),
    ("Switch", r"switch|\bsw\b|\bcore\b|\baccess\b|distribution|\bleaf\b|\bspine\b"),
    ("Router", r"router|gateway"),
    ("Server", r"server|\bsrv\b|host|esx|hyper|poweredge|proliant|\bnode\b"),
)


def _guess_kind(*texts: str) -> str:
    for text in texts:
        for kind, words in KIND_WORDS:
            if re.search(words, text.replace("_", " "), re.IGNORECASE):
                return kind
    return "Sonstiges"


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
            guessed = _guess_kind(row["role"], row["type"], row["name"])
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
    """Ohne die leeren, aber mindestens eine: Jede Datei taucht in der Vorschau auf"""
    return [file for file in files if file.rows] or [files[0]]


def _place_key(row: Row) -> str:
    return " / ".join(part for part in (row.get("site", ""), row.get("location", "")) if part)[:300]


def _number(text: str) -> str:
    """„12,0“ und „12.0“ → „12“; 0 heißt in NetBox „keine Angabe“"""
    clean = re.sub(r"[.,]0+$", "", text)
    return "" if clean == "0" else clean


def _height(text: str) -> str:
    return _number(text) or "1"


def _network(text: str) -> ipaddress.IPv4Network | ipaddress.IPv6Network | None:
    try:
        return ipaddress.ip_network(text, strict=False)
    except ValueError:
        return None


def _is_public(text: str) -> bool:
    try:
        return ipaddress.ip_address(text).is_global
    except ValueError:
        return False


def _parents(
    nets: list[ipaddress.IPv4Network | ipaddress.IPv6Network],
) -> set[ipaddress.IPv4Network | ipaddress.IPv6Network]:
    """Netze, in denen andere aus der Liste liegen"""
    out: set[ipaddress.IPv4Network | ipaddress.IPv6Network] = set()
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


def translate(ctx: Context, files: list[CsvFile], rooms: dict[str, int]) -> Result:
    """Dateien aus NetBox durch eigene ersetzt; die übrigen bleiben, wie sie sind"""
    found = [source_of(file) for file in files]
    sources = [source for source in found if source is not None]
    if not sources:
        return Result(files=files)
    translator = Translator(ctx, sources, rooms)
    out: list[CsvFile] = []
    for file, source in zip(files, found, strict=True):
        out += [file] if source is None else translator.translate(source)
    if not ctx.user.has_any_role(*RACK_ROLES):
        return Result(files=out)
    return Result(files=out, places=sorted(translator.places.values(), key=lambda place: place.key))
