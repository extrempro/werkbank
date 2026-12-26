"""Racks, Geräte, Anschlüsse und Kabel direkt aus der Schnittstelle von NetBox lesen.

Heraus kommen dieselben CSV-Listen, die NetBox exportiert (netbox.py übersetzt sie). Vorschau,
Rechte und Übernehmen bleiben damit ein einziger Weg. Gegenüber dem Export ist hier sicher, welches
Kabel an welchem Anschluss steckt, und was zu einer Auswahl gehört, kommt von selbst mit.

Geprüft gegen den Quelltext von NetBox 3.7 bis 4.5 (`dcim/api/serializers*`, `dcim/filtersets.py`).
Gelesen wird nur; NetBox zeigt jedem Token nur, was sein Benutzer sehen darf.
"""

import html
import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field, replace
from time import monotonic
from typing import Any, Literal

from werkbank.modules.exchange.csvfile import (
    CELL_MAX,
    FILE_MAX_BYTES,
    ROWS_MAX,
    TOTAL_MAX_BYTES,
    write_csv,
)
from werkbank.modules.exchange.netbox import Row, _port_kind
from werkbank.modules.exchange.numbers import Known
from werkbank.modules.exchange.templates import template_texts
from werkbank.modules.monitoring.netbox import (
    Getter,
    NetboxConfig,
    NetboxDeniedError,
    NetboxError,
    list_all,
)

Item = dict[str, Any]
Params = list[tuple[str, str]]
Choice = Literal["geraete", "racks", "standorte", "alles"]

# So lange darf das Holen dauern, danach wartet niemand mehr vor dem Bildschirm
SECONDS_MAX = 45
# Mehrere Werte je Anfrage, die Adresse bleibt kurz: Kennungen bzw. Namen
CHUNK = 100
NAMES_CHUNK = 40
SMALLER = "Wähl einen Standort, ein Rack oder einzelne Geräte."
# So viele Namen nennt ein Hinweis
NAMES_MAX = 10

# Liste → Pfad, Name für Menschen, Felder. `fields` kennt NetBox ab 4.0, ältere übergehen es
LISTS: dict[str, tuple[str, str, str]] = {
    "sites": ("dcim/sites/", "Standorte", "id,name"),
    "racks": ("dcim/racks/", "Racks", "id,name,site,location,u_height,description,comments"),
    "devices": (
        "dcim/devices/",
        "Geräte",
        "id,name,display,device_type,role,site,location,rack,position,face,serial,primary_ip,"
        "virtual_chassis,vc_position,description,comments",
    ),
    "types": (
        "dcim/device-types/",
        "Gerätetypen",
        "id,model,manufacturer,u_height,is_full_depth",
    ),
    "interfaces": (
        "dcim/interfaces/",
        "Schnittstellen",
        "id,name,label,device,type,enabled,poe_mode,poe_type,description,cable",
    ),
    "front": (
        "dcim/front-ports/",
        "Frontanschlüsse",
        "id,name,label,device,type,positions,rear_port,rear_port_position,rear_ports,"
        "description,cable",
    ),
    "rear": ("dcim/rear-ports/", "Rückanschlüsse", "id,name,device,type,positions,cable"),
    "power": (
        "dcim/power-ports/",
        "Stromanschlüsse",
        "id,name,label,device,type,maximum_draw,description,cable",
    ),
    "outlets": (
        "dcim/power-outlets/",
        "Steckdosen",
        "id,name,label,device,type,power_port,description,cable",
    ),
    "console": (
        "dcim/console-ports/",
        "Konsolenanschlüsse",
        "id,name,label,device,type,speed,description,cable",
    ),
    "consoleserver": (
        "dcim/console-server-ports/",
        "Konsolenserver-Anschlüsse",
        "id,name,label,device,type,speed,description,cable",
    ),
    "cables": ("dcim/cables/", "Kabel", "id,label,a_terminations,b_terminations"),
    "addresses": (
        "ipam/ip-addresses/",
        "IP-Adressen",
        "id,address,status,role,dns_name,description,comments,assigned_object_type,assigned_object",
    ),
    # Anschlüsse der Gerätetypen, für die Modelle
    "interfaces_template": (
        "dcim/interface-templates/",
        "Schnittstellen-Vorlagen",
        "id,name,device_type,type,poe_mode,poe_type",
    ),
    "front_template": (
        "dcim/front-port-templates/",
        "Frontanschluss-Vorlagen",
        "id,name,device_type,type",
    ),
    "power_template": (
        "dcim/power-port-templates/",
        "Stromanschluss-Vorlagen",
        "id,name,device_type,type",
    ),
    "outlets_template": (
        "dcim/power-outlet-templates/",
        "Steckdosen-Vorlagen",
        "id,name,device_type,type",
    ),
    "console_template": (
        "dcim/console-port-templates/",
        "Konsolenanschluss-Vorlagen",
        "id,name,device_type,type",
    ),
    "consoleserver_template": (
        "dcim/console-server-port-templates/",
        "Konsolenserver-Vorlagen",
        "id,name,device_type,type",
    ),
}
TEMPLATES = tuple(kind for kind in LISTS if kind.endswith("_template"))
# Fehlt dem Token nur hier das Recht, kommt der Rest trotzdem
OPTIONAL = {"addresses", *TEMPLATES}
PORTS = ("interfaces", "front", "rear", "power", "outlets", "console", "consoleserver")
# Auswahl → Filter für Geräte und Racks. Anschlüsse und Kabel nur über die Geräte: Rack und
# Standort merkt sich NetBox am Kabel und erneuert sie nicht, wenn ein Gerät umzieht
FILTERS: dict[Choice, tuple[str, str]] = {
    "geraete": ("id", ""),
    "racks": ("rack_id", "id"),
    "standorte": ("site_id", "site_id"),
}
# Zeichen, die in keiner Liste stehen dürfen: Steuerzeichen und halbe Zeichen (Surrogate)
BROKEN = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]")


@dataclass
class Fetched:
    """Dateien wie aus dem Export von NetBox, dazu, was wegblieb und warum"""

    files: dict[str, bytes] = field(default_factory=dict)
    counts: dict[str, int] = field(default_factory=dict)
    notes: list[str] = field(default_factory=list)


class Client:
    """Liest Listen aus NetBox, mit einer Frist für alles zusammen"""

    def __init__(self, get: Getter, config: NetboxConfig) -> None:
        self.get = get
        self.config = config
        self.until = monotonic() + SECONDS_MAX

    def _page(self, config: NetboxConfig, path: str, params: Params) -> Any:
        page = self.once(config, path, params)
        count = page.get("count") if isinstance(page, dict) else None
        if isinstance(count, int) and count > ROWS_MAX:
            raise NetboxError(f"Das sind mehr als {ROWS_MAX} Einträge in einer Liste. {SMALLER}")
        return page

    def once(self, config: NetboxConfig, path: str, params: Params) -> Any:
        """Eine Anfrage, egal wie lang die ganze Liste ist"""
        left = self.until - monotonic()
        if left <= 0:
            raise NetboxError(f"NetBox braucht zu lange für so viele Einträge. {SMALLER}")
        return self.get(replace(config, timeout=min(config.timeout, max(left, 1))), path, params)

    def all(self, kind: str, params: Params | None = None) -> list[Item]:
        path, title, fields = LISTS[kind]
        # Die Konfiguration je Gerät zu berechnen, macht ältere NetBox sehr langsam
        slow = [("exclude", "config_context")] if kind == "devices" else []
        try:
            rows = list_all(
                self._page, self.config, path, [*(params or []), ("fields", fields), *slow]
            )
        except NetboxDeniedError as error:
            raise NetboxError(denied([title])) from error
        # Ändert sich in NetBox etwas beim Blättern, kommt ein Eintrag womöglich zweimal
        return list({row["id"]: row for row in rows if _is_id(row.get("id"))}.values())

    def by(self, kind: str, name: str, values: Iterable[int | str], also: str = "") -> list[Item]:
        """Nur Einträge, bei denen der Filter `name` einen der Werte hat. `also`: So heißt der
        Filter in anderen Versionen von NetBox; einen unbekannten übergeht sie."""
        wanted = [str(value) for value in values]
        found: dict[int, Item] = {}
        size = NAMES_CHUNK if name == "name" else CHUNK
        for start in range(0, len(wanted), size):
            part = wanted[start : start + size]
            chunk = [(key, value) for key in (name, also) if key for value in part]
            found.update((row["id"], row) for row in self.all(kind, chunk))
        return list(found.values())


def denied(titles: list[str]) -> str:
    return (
        f"Der Token darf in NetBox nicht lesen: {', '.join(titles)}. Gib seinem Benutzer dort das "
        "Recht „Ansehen“ (view) für diese Listen."
    )


def missing_rights(get: Getter, config: NetboxConfig) -> list[str]:
    """Listen, die der Token nicht lesen darf; alle auf einmal statt eine nach der anderen"""
    client = Client(get, config)
    out = []
    for path, title, _ in LISTS.values():
        try:
            client.once(config, path, [("limit", "1"), ("fields", "id")])
        except NetboxDeniedError:
            out.append(title)
    return out


# --- Suchen -----------------------------------------------------------------------------------


@dataclass(frozen=True)
class Hit:
    id: int
    label: str
    detail: str
    # Stack in NetBox (Virtual Chassis): Nummer, Name und Zahl der Geräte
    stack: tuple[int, str, int] | None = None


def search(get: Getter, config: NetboxConfig, choice: Choice, text: str) -> tuple[list[Hit], int]:
    """Die ersten Treffer zum Auswählen und die Zahl aller"""
    kind = {"geraete": "devices", "racks": "racks", "standorte": "sites"}[choice]
    path, title, fields = LISTS[kind]
    params = [("q", text), ("limit", "20"), ("fields", fields), ("exclude", "config_context")]
    try:
        page = get(config, path, params if text else params[1:])
    except NetboxDeniedError as error:
        raise NetboxError(denied([title])) from error
    if not isinstance(page, dict) or not isinstance(page.get("results"), list):
        raise NetboxError("Die Antwort von NetBox hat ein unerwartetes Format.")
    hits = [
        Hit(
            id=row["id"],
            label=(_device_name(row) or _text(row.get("display")))[:200],
            detail=" \u00b7 ".join(
                part
                for part in (
                    _name(row.get("site")),
                    _name(row.get("location")),
                    _name(row.get("rack")),
                )
                if part
            )[:300],
            stack=_stack_hit(row.get("virtual_chassis")),
        )
        for row in page["results"][:20]
        if isinstance(row, dict) and _is_id(row.get("id"))
    ]
    count = page.get("count")
    return hits, count if isinstance(count, int) else len(hits)


# --- Werte aus NetBox lesen -------------------------------------------------------------------


def _is_id(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _text(value: object) -> str:
    if value is None or isinstance(value, (dict, list)):
        return ""
    return BROKEN.sub("", str(value)[:CELL_MAX])


def _name(value: object) -> str:
    return _text(value.get("name")) if isinstance(value, dict) else ""


def _device_name(value: object) -> str:
    """Name eines Geräts. Mitglieder eines Stacks ohne eigenen Namen zeigt NetBox als
    „Stack:2 (17)“; sie heißen hier „Stack:2“."""
    if not isinstance(value, dict):
        return ""
    if name := _text(value.get("name")):
        return name
    found = re.fullmatch(r"(.+:[0-9]+) \(([0-9]+)\)", _text(value.get("display")))
    return found[1] if found and found[2] == str(value.get("id")) else ""


def _stack_hit(value: object) -> tuple[int, str, int] | None:
    number = _id(value)
    if number is None or not isinstance(value, dict):
        return None
    count = value.get("member_count")
    return number, _name(value)[:200], count if isinstance(count, int) else 0


def _id(value: object) -> int | None:
    found = value.get("id") if isinstance(value, dict) else None
    return found if isinstance(found, int) and not isinstance(found, bool) else None


def _ids(rows: list[Item], column: str) -> list[int]:
    """Kennungen der Einträge, auf die eine Spalte verweist"""
    return sorted({number for row in rows if (number := _id(row.get(column))) is not None})


def _choice(value: object, part: str = "label") -> str:
    """Auswahlfelder kommen als {"value": …, "label": …}"""
    return _text(value.get(part)) if isinstance(value, dict) else _text(value)


def _cable(row: Item) -> str:
    number = _id(row.get("cable"))
    return f"#{number}" if number is not None else ""


def _names(names: Iterable[str]) -> str:
    found = sorted(set(names), key=str.casefold)
    more = len(found) - NAMES_MAX
    return ", ".join(found[:NAMES_MAX]) + (f" und {more} weitere" if more > 0 else "")


# --- Was zur Auswahl gehört -------------------------------------------------------------------


@dataclass(frozen=True)
class End:
    """Ein Ende eines Kabels; ohne Gerät endet es z. B. an einer Leitung des Anbieters"""

    device_id: int | None
    device: str
    port: str


def _ends(value: object) -> list[End]:
    out = []
    for entry in value if isinstance(value, list) else []:
        target = entry.get("object") if isinstance(entry, dict) else None
        if not isinstance(target, dict):
            out.append(End(None, "", ""))
            continue
        device = target.get("device")
        name = _device_name(device)
        if not name and isinstance(device, dict):
            name = _text(device.get("display"))
        out.append(End(_id(device), name, _name(target)))
    return out


class Selection:
    """Geräte der Auswahl mit allem, was dazugehört"""

    def __init__(
        self,
        client: Client,
        choice: Choice,
        ids: list[int],
        known: Known,
        *,
        only_new: bool = False,
        whole_stacks: bool = False,
    ) -> None:
        self.client = client
        self.choice = choice
        self.ids = ids
        self.known = known
        self.notes: list[str] = []
        everything = choice == "alles"
        device_filter, rack_filter = FILTERS.get(choice, ("", ""))
        self.devices = (
            client.all("devices") if everything else client.by("devices", device_filter, ids)
        )
        # Stack in NetBox → Stacks der Werkbank, in denen schon Geräte daraus stehen
        self.stacks: dict[int, set[str]] = {}
        self._members(whole_stacks)
        if everything:
            self.racks = client.all("racks")
        elif rack_filter:
            self.racks = client.by("racks", rack_filter, ids)
        else:
            self.racks = client.by("racks", "id", _ids(self.devices, "rack"))
        # Alle, auch was gleich wegfällt: Ob ein Name eindeutig ist, zeigen nur alle zusammen
        self.every = self.devices
        if only_new:
            self._drop_known()
        self.cables, self.neighbours = self._cables()
        self.ports = self._ports()

    def _members(self, whole: bool) -> None:
        """Sucht zu jedem Stack der Auswahl die übrigen Geräte; auf Wunsch kommen sie mit"""
        wanted = _ids(self.devices, "virtual_chassis")
        if not wanted:
            return
        rows = self.devices
        if self.choice != "alles":
            rows = self.client.by("devices", "virtual_chassis_id", wanted)
        for row in rows:
            stack = _id(row.get("virtual_chassis"))
            if stack is not None and (name := self.known.stack_by_number.get(row["id"])):
                self.stacks.setdefault(stack, set()).add(name)
        own = {row["id"] for row in self.devices}
        others = [row for row in rows if row["id"] not in own]
        if not others:
            return
        if whole and self.choice == "geraete":
            self.devices = [*self.devices, *others]
            return
        missing = [row for row in others if row["id"] not in self.known.devices]
        if missing:
            stacks = _names(_name(row.get("virtual_chassis")) for row in missing)
            self.notes.append(
                f"Nicht dabei sind Geräte aus diesen Stacks: {stacks}. Hol sie über „Geräte“ dazu: "
                f"{_names(_device_name(row) or _text(row.get('display')) for row in missing)}."
            )

    def _drop_known(self) -> None:
        """Lässt weg, was seine Nummer schon hat. Was die Werkbank nur am Namen erkennt, bleibt
        dabei: Beim Übernehmen merkt sie sich dann die Nummer."""
        kept = [row for row in self.devices if row["id"] not in self.known.devices]
        used = set(_ids(kept, "rack"))
        # Ein übernommenes Rack bleibt, wenn ein neues Gerät darin steckt
        racks = [
            row for row in self.racks if row["id"] in used or row["id"] not in self.known.racks
        ]
        if left := len(self.devices) - len(kept):
            self.notes.append(
                f"{left} {'Gerät ist' if left == 1 else 'Geräte sind'} schon übernommen und "
                f"{'bleibt' if left == 1 else 'bleiben'} weg."
            )
        self.devices, self.racks = kept, racks

    def _twice(self, names: dict[int, str]) -> set[str]:
        """Namen, die in NetBox mehrere Geräte tragen, auch außerhalb der Auswahl. In der Werkbank
        ist ein Name eindeutig; welches Gerät gemeint ist, bliebe geraten."""
        rows = (
            self.every
            if self.choice == "alles"
            else self.client.by("devices", "name", sorted(set(names.values()) - {""}))
        )
        owners: dict[str, set[int]] = {}
        for number, name in [
            *names.items(),
            *((row["id"], _device_name(row)) for row in rows),
        ]:
            if name:
                owners.setdefault(name.casefold(), set()).add(number)
        return {name for name, found in owners.items() if len(found) > 1}

    def _cables(self) -> tuple[list[tuple[Item, list[End], list[End]]], dict[int, str]]:
        """Kabel der Auswahl und die Geräte am anderen Ende, die es in der Werkbank schon gibt"""
        rows = (
            self.client.all("cables")
            if self.choice == "alles"
            else self.client.by("cables", "device_id", (row["id"] for row in self.devices))
        )
        own = {row["id"]: _device_name(row) for row in self.devices}
        cables = [
            (row, _ends(row.get("a_terminations")), _ends(row.get("b_terminations")))
            for row in rows
        ]
        if len(self.every) > len(self.devices):
            # Zwischen übernommenen Geräten: gehört nicht zu dem, was neu ist
            cables = [
                (row, a, b) for row, a, b in cables if any(end.device_id in own for end in (*a, *b))
            ]
        others = {
            end.device_id: end.device
            for _, a, b in cables
            for end in (*a, *b)
            if end.device_id is not None and end.device_id not in own
        }
        others = {n: name for n, name in others.items() if self.known.has_device(n, name)}
        twice = self._twice({**own, **others})
        doubled = {number for number, name in own.items() if name.casefold() in twice}
        if doubled:
            self.notes.append(
                "Diese Namen gibt es in NetBox mehrmals, die Geräte bleiben weg: "
                f"{_names(own[number] for number in doubled)}. Gib dort jedem Gerät einen eigenen "
                "Namen."
            )
            self.devices = [row for row in self.devices if row["id"] not in doubled]
        others = {n: name for n, name in others.items() if name.casefold() not in twice}
        fits = {number for number, name in own.items() if name and number not in doubled} | set(
            others
        )
        kept, outside, used = [], set(), set()
        for row, a, b in cables:
            ends = [end for end in (*a, *b) if end.device_id is not None]
            missing = [end for end in ends if end.device_id not in fits]
            if missing:
                outside |= {end.device or "Gerät ohne Namen" for end in missing}
                continue
            kept.append((row, a, b))
            used |= {end.device_id for end in ends}
        if left := len(cables) - len(kept):
            self.notes.append(
                f"{left} Kabel {'fehlt' if left == 1 else 'fehlen'}, weil ein Gerät am Ende nicht "
                f"dabei ist: {_names(outside)}. Holst du es später, kommen sie mit. Ohne Namen in "
                "NetBox geht das nicht."
            )
        return kept, {number: name for number, name in others.items() if number in used}

    def _ports(self) -> dict[str, list[Item]]:
        own = {row["id"] for row in self.devices if _device_name(row)}
        if self.neighbours:
            self.notes.append(
                "Kabel führen auch zu Geräten, die es in der Werkbank schon gibt. Ihre Anschlüsse "
                f"sind dabei: {_names(self.neighbours.values())}."
            )
        wanted = own | set(self.neighbours)
        out = {}
        for kind in PORTS:
            if self.choice == "alles":
                rows = self.client.all(kind)
            else:
                rows = self.client.by(kind, "device_id", sorted(wanted))
            out[kind] = [row for row in rows if _id(row.get("device")) in wanted]
        real = [
            row for row in out["interfaces"] if _port_kind("interfaces", _choice(row.get("type")))
        ]
        if skipped := len(out["interfaces"]) - len(real):
            self.notes.append(
                f"{skipped} virtuelle {'Schnittstelle' if skipped == 1 else 'Schnittstellen'} "
                "(auch WLAN und Bündel) ausgelassen: Dort steckt kein Kabel."
            )
        out["interfaces"] = real
        return out


# --- Listen wie aus dem Export ----------------------------------------------------------------

Table = list[list[str]]


def _racks(found: Selection) -> Table:
    return [
        ["ID", "Name", "Site", "Location", "Height", "Description", "Comments"],
        *(
            [
                _text(row["id"]),
                _text(row.get("name")),
                _name(row.get("site")),
                _name(row.get("location")),
                _text(row.get("u_height")),
                _text(row.get("description")),
                _text(row.get("comments")),
            ]
            for row in found.racks
        ),
    ]


def _types(found: Selection, templates: bool) -> Table:
    wanted = _ids(found.devices, "device_type")
    everything = found.choice == "alles"
    rows = found.client.all("types") if everything else found.client.by("types", "id", wanted)
    ports: dict[str, str] = {}
    if templates and wanted:
        try:
            ports = _type_ports(found, rows, set(wanted))
        except NetboxError as error:
            # Ohne Vorlagen ist alles andere trotzdem brauchbar
            found.notes.append(f"Neue Modelle kommen ohne Anschlüsse, die Geräte mit. {error}")
    return [
        ["ID", "Device Type", "Manufacturer", "U Height", "Full Depth", "Anschlüsse Werkbank"],
        *(
            [
                _text(row["id"]),
                _text(row.get("model")),
                _name(row.get("manufacturer")),
                _text(row.get("u_height")),
                _text(row.get("is_full_depth")),
                ports.get(str(row["id"]), ""),
            ]
            for row in rows
            if row["id"] in wanted
        ),
    ]


def _type_ports(found: Selection, types: list[Item], wanted: set[int]) -> dict[str, str]:
    """Anschlüsse je Gerätetyp, aus seinen Vorlagen. Gelesen erst hier: nur für die Typen, die
    gebraucht werden."""
    rows: dict[str, list[Row]] = {}
    for kind in TEMPLATES:
        # Bis NetBox 3.7 heißt der Filter „devicetype_id“
        items = found.client.by(kind, "device_type_id", sorted(wanted), also="devicetype_id")
        rows[kind.removesuffix("_template")] = [
            {
                "name": _text(row.get("name")),
                "device": str(number),
                "type": _choice(row.get("type")),
                "poe_mode": _choice(row.get("poe_mode"), "value"),
                "poe_type": _choice(row.get("poe_type")),
            }
            for row in items
            if (number := _id(row.get("device_type"))) in wanted
        ]
    out, unfit = template_texts(rows)
    if unfit:
        found.notes.append(
            "Zu viele Anschlüsse für eine Vorlage, die Modelle kommen ohne: "
            f"{_names(_text(row.get('model')) for row in types if str(row['id']) in unfit)}."
        )
    return out


def _devices(found: Selection, addresses: bool) -> Table:
    # Der Ort eines eingebauten Geräts ist der seines Racks, auch wenn am Gerät nichts steht
    places = {row["id"]: _name(row.get("location")) for row in found.racks}
    out = [
        [
            *("ID", "Name", "Site", "Location", "Rack", "Role", "Manufacturer", "Type"),
            *("Position", "Face", "Serial number", "IP Address", "Description", "Comments"),
            *("Virtual Chassis", "VC Position", "VC ID", "VC Master", "VC Werkbank"),
        ]
    ]
    for row in found.devices:
        kind = row.get("device_type")
        kind = kind if isinstance(kind, dict) else {}
        rack = _id(row.get("rack"))
        location = _name(row.get("location"))
        out.append(
            [
                _text(row["id"]),
                _device_name(row),
                _name(row.get("site")),
                places.get(rack, location) if rack is not None else location,
                _name(row.get("rack")),
                # Bis NetBox 3.5 hieß das Feld anders
                _name(row.get("role") or row.get("device_role")),
                _name(kind.get("manufacturer")),
                _text(kind.get("model")),
                _text(row.get("position")),
                _choice(row.get("face"), "value"),
                _text(row.get("serial")),
                # Nur für Personen, die Adressen auch hier sehen dürfen
                _address(row.get("primary_ip")) if addresses else "",
                _text(row.get("description")),
                _text(row.get("comments")),
                *_stack_cells(found, row),
            ]
        )
    return out


def _stack_cells(found: Selection, row: Item) -> list[str]:
    stack = row.get("virtual_chassis")
    number = _id(stack)
    if number is None or not isinstance(stack, dict):
        return ["", "", "", "", ""]
    return [
        _name(stack),
        _text(row.get("vc_position")),
        str(number),
        "true" if _id(stack.get("master")) == row["id"] else "",
        # Mehrere: Diesen Namen gibt es dann nicht, das Gerät kommt ohne Stack
        " / ".join(sorted(found.stacks.get(number, ()))),
    ]


def _mappings(row: Item, rear: dict[int, str]) -> str:
    """Rückanschlüsse eines Frontanschlusses, ab NetBox 4.5 als Liste, vorher genau einer"""
    entries = row.get("rear_ports")
    if isinstance(entries, list):
        found = [
            (rear.get(entry["rear_port"], ""), entry.get("rear_port_position"))
            for entry in entries
            if isinstance(entry, dict) and _is_id(entry.get("rear_port"))
        ]
    else:
        found = [(_name(row.get("rear_port")), row.get("rear_port_position") or 1)]
    # Ein Komma im Namen trennte beim Übersetzen zwei Rückanschlüsse
    parts = [f"{name}:{at}" for name, at in found if name and "," not in name]
    # Ohne Zuordnung steht hier ausdrücklich nichts; leer hieße „gleicher Name“
    return ", ".join(parts) or ":"


def _port_table(kind: str, rows: list[Item], rear: dict[int, str]) -> Table:
    extra: dict[str, tuple[list[str], Callable[[Item], list[str]]]] = {
        "interfaces": (
            ["Enabled", "PoE mode", "PoE type"],
            lambda row: [
                _text(row.get("enabled")),
                _choice(row.get("poe_mode"), "value"),
                _choice(row.get("poe_type")),
            ],
        ),
        "front": (
            ["Positions", "Mappings"],
            lambda row: [_text(row.get("positions")), _mappings(row, rear)],
        ),
        "rear": (["Positions"], lambda row: [_text(row.get("positions"))]),
        "power": (["Maximum draw (W)"], lambda row: [_text(row.get("maximum_draw"))]),
        "outlets": (["Power Port"], lambda row: [_name(row.get("power_port"))]),
        "console": (["Speed"], lambda row: [_choice(row.get("speed"))]),
    }
    head, cells = extra["console" if kind == "consoleserver" else kind]
    return [
        ["ID", "Name", "Label", "Device", "Device ID", "Type", "Description", "Cable", *head],
        *(
            [
                _text(row["id"]),
                _text(row.get("name")),
                _text(row.get("label")),
                _device_name(row.get("device")),
                _text(_id(row.get("device"))),
                _choice(row.get("type")),
                _text(row.get("description")),
                _cable(row),
                *cells(row),
            ]
            for row in rows
        ),
    ]


def _cable_table(found: Selection) -> Table:
    out = [["ID", "Label", "Device A", "Termination A", "Device B", "Termination B"]]
    for row, a, b in found.cables:
        cells = [_text(row["id"]), _text(row.get("label"))]
        for ends in (a, b):
            cells += [
                ", ".join(dict.fromkeys(end.device for end in ends)),
                ", ".join(end.port for end in ends),
            ]
        # Mehrere Anschlüsse desselben Geräts an einem Ende (z. B. Breakout) kennt die Werkbank
        # nicht. Ohne Komma beim Gerät suchte die Übersetzung nach einem Anschluss „1, 2“
        for at, ends in ((2, a), (4, b)):
            if len(ends) > 1 and "," not in cells[at]:
                cells[at] = f"{cells[at]}, {cells[at]}"
        out.append(cells)
    return out


def _address(value: object) -> str:
    return _text(value.get("address")) if isinstance(value, dict) else ""


def _address_table(found: Selection) -> Table:
    """Adressen an Schnittstellen der gewählten Geräte. Virtuelle Schnittstellen gibt es in der
    Werkbank nicht als Anschluss, darum bleibt ihr Name leer."""
    real = {row["id"] for row in found.ports["interfaces"]}
    own = {row["id"] for row in found.devices if _device_name(row)}
    if found.choice == "alles":
        rows = found.client.all("addresses")
    else:
        rows = found.client.by("addresses", "device_id", sorted(own))
    out = [
        [
            *("ID", "IP Address", "Status", "Role", "DNS Name", "Description", "Comments"),
            *("Parent", "Interface"),
        ]
    ]
    for row in rows:
        port = row.get("assigned_object")
        if row.get("assigned_object_type") != "dcim.interface" or not isinstance(port, dict):
            continue
        if _id(port.get("device")) not in own:
            continue
        out.append(
            [
                _text(row["id"]),
                _text(row.get("address")),
                _choice(row.get("status")),
                _choice(row.get("role")),
                _text(row.get("dns_name")),
                _text(row.get("description")),
                _text(row.get("comments")),
                _device_name(port.get("device")),
                _text(port.get("name")) if port.get("id") in real else "",
            ]
        )
    return out


def fetch(
    get: Getter,
    config: NetboxConfig,
    choice: Choice,
    ids: list[int],
    known: Known,
    *,
    addresses: bool = True,
    only_new: bool = False,
    whole_stacks: bool = False,
) -> Fetched:
    """Holt die Auswahl mit Modellen, Anschlüssen, Kabeln und auf Wunsch den IP-Adressen"""
    denied_lists = missing_rights(get, config)
    optional = {LISTS[kind][1] for kind in OPTIONAL}
    no_templates = [title for title in denied_lists if title in {LISTS[k][1] for k in TEMPLATES}]
    no_addresses = LISTS["addresses"][1] in denied_lists
    if any(title not in optional for title in denied_lists):
        if len(denied_lists) == len(LISTS):
            raise NetboxError(
                "NetBox lehnt den Token ab (ungültig, abgelaufen oder ohne Leserecht)."
            )
        # Wer es behebt, soll alles auf einmal sehen
        raise NetboxError(
            denied([t for t in denied_lists if addresses or t != LISTS["addresses"][1]])
        )
    found = Selection(
        Client(get, config), choice, ids, known, only_new=only_new, whole_stacks=whole_stacks
    )
    rear = {row["id"]: _text(row.get("name")) for row in found.ports["rear"]}
    address_rows = _address_table(found) if addresses and not no_addresses else []
    # Zuletzt, was freiwillig ist: Reicht die Zeit nicht, fehlt nur das
    types = _types(found, not no_templates)
    tables = {
        "Racks": _racks(found),
        "Gerätetypen": types,
        "Geräte": _devices(found, addresses),
        **{LISTS[kind][1]: _port_table(kind, found.ports[kind], rear) for kind in PORTS},
        "Kabel": _cable_table(found),
    }
    if no_templates:
        found.notes.append(
            f"Neue Modelle kommen ohne Anschlüsse, die Geräte mit. {denied(no_templates)}"
        )
    if address_rows:
        tables[LISTS["addresses"][1]] = address_rows
    elif addresses:
        found.notes.append(f"Die IP-Adressen fehlen. {denied([LISTS['addresses'][1]])}")
    out = Fetched(notes=found.notes)
    for title, rows in tables.items():
        if len(rows) > 1:
            out.files[f"netbox_{_file_name(title)}.csv"] = write_csv(map(_escaped, rows))
            out.counts[title] = len(rows) - 1
    total = sum(out.counts.values())
    size = max((len(data) for data in out.files.values()), default=0)
    if (
        total > ROWS_MAX
        or size > FILE_MAX_BYTES
        or sum(map(len, out.files.values())) > TOTAL_MAX_BYTES
    ):
        raise NetboxError(f"Das sind {total} Einträge, zu viele auf einmal. {SMALLER}")
    return out


def _escaped(cells: list[str]) -> list[str]:
    """Exporte von NetBox tragen Verweise als HTML-Text, die Übersetzung wandelt ihn zurück. Ein
    echtes „&amp;“ im Namen bliebe ohne das hier nicht, wie es ist."""
    out = [html.escape(cell, quote=False) for cell in cells]
    return [
        text if len(text) <= CELL_MAX else html.escape(cell[: CELL_MAX // 5], quote=False)
        for cell, text in zip(cells, out, strict=True)
    ]


def _file_name(title: str) -> str:
    for letter, plain in (("ä", "ae"), ("ü", "ue"), ("ö", "oe")):
        title = title.replace(letter, plain)
    return re.sub(r"[^a-z]+", "-", title.lower())
