"""Racks, Geräte, Anschlüsse und Kabel direkt aus der Schnittstelle von NetBox lesen.

Heraus kommen dieselben CSV-Listen, die NetBox exportiert (netbox.py übersetzt sie). Vorschau,
Rechte und Übernehmen bleiben damit ein einziger Weg. Gegenüber dem Export ist hier sicher, welches
Kabel an welchem Anschluss steckt, und was zu einer Auswahl gehört, kommt von selbst mit.

Geprüft gegen den Quelltext von NetBox 3.7 bis 4.5 (`dcim/api/serializers*`, `dcim/filtersets.py`).
Gelesen wird nur; NetBox zeigt jedem Token nur, was sein Benutzer sehen darf.
"""

import re
from collections.abc import Callable
from dataclasses import dataclass, replace
from time import monotonic
from typing import Any, Literal

from werkbank.modules.exchange.netbox import Row, _number, _port_kind, no_unit_note
from werkbank.modules.exchange.netbox_client import (
    ALL_LISTS,
    EVERYONE,
    LISTS,
    OPTIONAL,
    TEMPLATES,
    Client,
    Fetched,
    Item,
    Table,
    Tenants,
    choice_of,
    denied,
    id_of,
    ids_of,
    is_id,
    missing_rights,
    name_of,
    pack,
    some_names,
    text_of,
)
from werkbank.modules.exchange.netbox_dns import view_params, zone_detail
from werkbank.modules.exchange.netbox_nets import Here, address_text, missing_nets, net_detail
from werkbank.modules.exchange.netbox_vlans import vlan_label
from werkbank.modules.exchange.numbers import Known
from werkbank.modules.exchange.templates import template_texts
from werkbank.modules.monitoring.netbox import (
    Getter,
    NetboxConfig,
    NetboxDeniedError,
    NetboxError,
)

Choice = Literal["geraete", "racks", "standorte", "alles"]
# Was sich suchen lässt: zum Auswählen und zum Filtern
Wanted = Literal["geraete", "racks", "standorte", "netze", "dns_zonen", "tenants"]
SEARCHED: dict[Wanted, str] = {
    "geraete": "devices",
    "racks": "racks",
    "standorte": "sites",
    "netze": "prefixes",
    "dns_zonen": "dns_zones",
    "tenants": "tenants",
}

PORTS = ("interfaces", "front", "rear", "power", "outlets", "console", "consoleserver")
# Auswahl → Filter für Geräte und Racks. Anschlüsse und Kabel nur über die Geräte: Rack und
# Standort merkt sich NetBox am Kabel und erneuert sie nicht, wenn ein Gerät umzieht
FILTERS: dict[Choice, tuple[str, str]] = {
    "geraete": ("id", ""),
    "racks": ("rack_id", "id"),
    "standorte": ("site_id", "site_id"),
}
# --- Suchen -----------------------------------------------------------------------------------


@dataclass(frozen=True)
class Hit:
    id: int
    label: str
    detail: str
    # Stack in NetBox (Virtual Chassis): Nummer, Name und Zahl der Geräte
    stack: tuple[int, str, int] | None = None
    # Steht in NetBox an einer Höheneinheit in einem Rack
    in_rack: bool = False


# Treffer zum Auswählen
HITS = 20
# Sucht jemand nur, was fehlt: so viele Einträge auf einmal, höchstens so viele Seiten
SCAN_ROWS = 200
SCAN_PAGES = 10


@dataclass(frozen=True)
class Found:
    hits: list[Hit]
    # Zahl aller Treffer; fehlen welche und nicht `complete`, nur die der gelesenen
    total: int
    # Schon übernommene, die deshalb fehlen
    hidden: int = 0
    # Falsch: Weiter hinten in NetBox kann noch mehr stehen
    complete: bool = True


def _search_page(
    get: Getter, config: NetboxConfig, choice: Wanted, params: list[tuple[str, str]]
) -> dict[str, Any]:
    path, title, fields = ALL_LISTS[SEARCHED[choice]]
    try:
        page = get(config, path, [*params, ("fields", fields), ("exclude", "config_context")])
    except NetboxDeniedError as error:
        raise NetboxError(denied([title])) from error
    if not isinstance(page, dict) or not isinstance(page.get("results"), list):
        raise NetboxError("Die Antwort von NetBox hat ein unerwartetes Format.")
    return page


def _hit(choice: Wanted, row: Item) -> Hit:
    label = _device_name(row) or text_of(row.get("prefix")) or text_of(row.get("display"))
    if choice == "netze":
        detail = net_detail(row)
    elif choice == "dns_zonen":
        detail = zone_detail(row)
    else:
        places = (name_of(row.get(field)) for field in ("site", "location", "rack"))
        detail = " \u00b7 ".join(place for place in places if place)[:300]
    return Hit(
        id=row["id"],
        label=label[:200],
        detail=detail,
        stack=_stack_hit(row.get("virtual_chassis")),
        in_rack=choice == "geraete" and _has_unit(row),
    )


def _has_unit(row: Item) -> bool:
    """Steht in NetBox an einer Höheneinheit im Rack: Nur dann bringt das Holen den Platz mit"""
    return id_of(row.get("rack")) is not None and bool(_number(text_of(row.get("position"))))


def search(
    get: Getter,
    config: NetboxConfig,
    choice: Wanted,
    text: str,
    tenants: Tenants = EVERYONE,
    view_id: int | None = None,
) -> Found:
    """Die ersten Treffer zum Auswählen und die Zahl aller. Der Filter nach Tenant gilt nur, wo
    die Treffer selbst kommen; bei Racks und Standorten gilt er für die Geräte darin."""
    params = [("q", text)] if text else []
    params.append(("limit", str(HITS)))
    if choice in ("geraete", "netze", "dns_zonen"):
        params += tenants.params()
    if choice == "dns_zonen":
        params += view_params(view_id)
    page = _search_page(get, config, choice, params)
    hits = [
        _hit(choice, row)
        for row in page["results"][:HITS]
        if isinstance(row, dict) and is_id(row.get("id"))
    ]
    count = page.get("count")
    return Found(hits, count if isinstance(count, int) else len(hits))


def search_missing(
    get: Getter,
    config: NetboxConfig,
    text: str,
    tenants: Tenants,
    known: Known,
    outdated: Callable[[], bool] = lambda: False,
) -> Found:
    """Geräte, die nicht aus NetBox übernommen sind oder hier noch keinen Platz im Rack haben.
    NetBox weiß davon nichts: Gelesen wird weiter, bis genug Treffer da sind, die Frist um ist
    oder niemand mehr auf die Antwort wartet (`outdated`)."""
    until = monotonic() + config.timeout
    params = [*([("q", text)] if text else []), *tenants.params(), ("limit", str(SCAN_ROWS))]
    open_hits: list[Hit] = []
    # Ändert sich in NetBox etwas beim Blättern, kommt ein Eintrag womöglich zweimal
    seen: set[int] = set()
    offset = 0
    count: object = None
    complete = False
    for number in range(SCAN_PAGES):
        left = until - monotonic()
        if number and (left <= 0 or outdated()):
            break
        try:
            page = _search_page(
                get,
                replace(config, timeout=left if number else config.timeout),
                "geraete",
                [*params, ("offset", str(offset))],
            )
        except NetboxError:
            # Was schon da ist, hilft mehr als eine Fehlermeldung
            if not number:
                raise
            break
        rows = page["results"][:SCAN_ROWS]
        before = len(seen)
        for row in rows:
            if not isinstance(row, dict) or not is_id(row.get("id")) or row["id"] in seen:
                continue
            seen.add(row["id"])
            hit = _hit("geraete", row)
            if hit.id not in known.devices or lacks_place(hit, known):
                open_hits.append(hit)
        # NetBox kann weniger liefern als verlangt (MAX_PAGE_SIZE)
        offset += len(rows)
        count = page.get("count")
        at_end = offset >= count if isinstance(count, int) else len(rows) == len(page["results"])
        complete = not rows or (not page.get("next") and at_end)
        if complete or len(open_hits) >= HITS or len(seen) == before:
            break
    hidden = len(seen) - len(open_hits)
    # Fehlt nichts, stimmt die Zahl aus NetBox, auch wenn nicht alles gelesen ist
    total = count if not hidden and isinstance(count, int) else len(open_hits)
    return Found(open_hits[:HITS], total, hidden, complete)


def lacks_place(hit: Hit, known: Known) -> bool:
    """Schon übernommen, steht hier aber in keinem Rack und in NetBox schon"""
    return hit.in_rack and known.has_no_rack(hit.id, hit.label)


# --- Werte aus NetBox lesen -------------------------------------------------------------------


def _device_name(value: object) -> str:
    """Name eines Geräts. Mitglieder eines Stacks ohne eigenen Namen zeigt NetBox als
    „Stack:2 (17)“; sie heißen hier „Stack:2“."""
    if not isinstance(value, dict):
        return ""
    if name := text_of(value.get("name")):
        return name
    found = re.fullmatch(r"(.+:[0-9]+) \(([0-9]+)\)", text_of(value.get("display")))
    return found[1] if found and found[2] == str(value.get("id")) else ""


def _stack_hit(value: object) -> tuple[int, str, int] | None:
    number = id_of(value)
    if number is None or not isinstance(value, dict):
        return None
    count = value.get("member_count")
    return number, name_of(value)[:200], count if isinstance(count, int) else 0


def _cable(row: Item) -> str:
    number = id_of(row.get("cable"))
    return f"#{number}" if number is not None else ""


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
            name = text_of(device.get("display"))
        out.append(End(id_of(device), name, name_of(target)))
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
        tenants: Tenants = EVERYONE,
    ) -> None:
        self.client = client
        self.choice = choice
        self.ids = ids
        self.known = known
        self.notes: list[str] = []
        # Einzelne Geräte sind ausdrücklich gewählt, der Filter galt schon bei der Suche
        self.tenants = EVERYONE if choice == "geraete" else tenants
        # Wirklich alles: Dann muss nichts einzeln nachgelesen werden
        self.everything = choice == "alles" and not self.tenants
        device_filter, rack_filter = FILTERS.get(choice, ("", ""))
        self.devices = self._chosen_devices(device_filter)
        # Stack in NetBox → Stacks der Werkbank, in denen schon Geräte daraus stehen
        self.stacks: dict[int, set[str]] = {}
        self._members(whole_stacks)
        if choice == "alles":
            self.racks = client.all("racks")
        elif rack_filter:
            self.racks = client.by("racks", rack_filter, ids)
        else:
            self.racks = client.by("racks", "id", ids_of(self.devices, "rack"))
        self._drop_racks()
        # Alle, auch was gleich wegfällt: Ob ein Name eindeutig ist, zeigen nur alle zusammen
        self.every = self.devices
        # Schon übernommen und darum weggelassen
        self.dropped: dict[int, Item] = {}
        # Davon hier noch in keinem Rack: Von ihnen kommt nur der Platz
        self.seats: list[Item] = []
        if only_new:
            self._drop_known()
        self.cables, self.neighbours = self._cables()
        self.ports = self._ports()

    def _chosen_devices(self, name: str) -> list[Item]:
        wanted = self.tenants.params()
        if self.choice == "alles":
            rows, chosen = self.client.all("devices", wanted), []
        else:
            rows = self.client.by("devices", name, self.ids, more=wanted)
            chosen = [(name, str(number)) for number in self.ids]
        if self.tenants and (left := self.client.count("devices", chosen) - len(rows)) > 0:
            self.notes.append(
                f"{left} {'Gerät passt' if left == 1 else 'Geräte passen'} nicht zum gewählten "
                f"Tenant und {'bleibt' if left == 1 else 'bleiben'} weg."
            )
        return rows

    def _drop_racks(self) -> None:
        """Von Standorten und „Alles“ bleiben die Racks des Tenants und die seiner Geräte. Ein
        gewähltes Rack bleibt immer."""
        if not self.tenants or self.choice == "racks":
            return
        used = set(ids_of(self.devices, "rack"))
        self.racks = [
            row
            for row in self.racks
            if row["id"] in used or self.tenants.fits(id_of(row.get("tenant")))
        ]

    def _members(self, whole: bool) -> None:
        """Sucht zu jedem Stack der Auswahl die übrigen Geräte; auf Wunsch kommen sie mit"""
        wanted = ids_of(self.devices, "virtual_chassis")
        if not wanted:
            return
        rows = self.devices
        if not self.everything:
            rows = self.client.by("devices", "virtual_chassis_id", wanted)
        for row in rows:
            stack = id_of(row.get("virtual_chassis"))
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
            stacks = some_names(name_of(row.get("virtual_chassis")) for row in missing)
            devices = some_names(
                _device_name(row) or text_of(row.get("display")) for row in missing
            )
            self.notes.append(
                f"Nicht dabei sind Geräte aus diesen Stacks: {stacks}. Hol sie über „Geräte“ dazu: "
                f"{devices}."
            )

    def _drop_known(self) -> None:
        """Lässt weg, was seine Nummer schon hat. Was die Werkbank nur am Namen erkennt, bleibt
        dabei: Beim Übernehmen merkt sie sich dann die Nummer."""
        kept = [row for row in self.devices if row["id"] not in self.known.devices]
        self._find_seats()
        used = set(ids_of([*kept, *self.seats], "rack"))
        # Ein übernommenes Rack bleibt, wenn ein Gerät dort seinen Platz bekommt
        racks = [
            row for row in self.racks if row["id"] in used or row["id"] not in self.known.racks
        ]
        if left := len(self.devices) - len(kept) - len(self.seats):
            self.notes.append(
                f"{left} {'Gerät ist' if left == 1 else 'Geräte sind'} schon übernommen und "
                f"{'bleibt' if left == 1 else 'bleiben'} weg."
            )
        self.dropped = {row["id"]: row for row in self.devices if row["id"] in self.known.devices}
        self.devices, self.racks = kept, racks

    def _find_seats(self) -> None:
        """Übernommene Geräte, die in NetBox im Rack stehen und hier in keinem"""
        rows = [
            row
            for row in self.devices
            if id_of(row.get("rack")) is not None and self.known.is_unplaced(row["id"])
        ]
        self.seats = [row for row in rows if _has_unit(row)]
        if self.seats:
            self.notes.append(
                "Schon übernommen, aber hier noch in keinem Rack: "
                f"{some_names(self.known.devices[row['id']] for row in self.seats)}. "
                "Der Platz aus NetBox kommt mit."
            )
        if no_unit := [self.known.devices[row["id"]] for row in rows if row not in self.seats]:
            self.notes.append(no_unit_note(no_unit))

    def _twice(self, names: dict[int, str]) -> set[str]:
        """Namen, die in NetBox mehrere Geräte tragen, auch außerhalb der Auswahl. In der Werkbank
        ist ein Name eindeutig; welches Gerät gemeint ist, bliebe geraten."""
        rows = (
            self.every
            if self.everything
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
            if self.everything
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
                f"{some_names(own[number] for number in doubled)}. Gib dort jedem Gerät einen "
                "eigenen Namen."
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
                f"dabei ist: {some_names(outside)}. Holst du es später, kommen sie mit. Ohne Namen "
                "in NetBox geht das nicht."
            )
        return kept, {number: name for number, name in others.items() if number in used}

    def _ports(self) -> dict[str, list[Item]]:
        own = {row["id"] for row in self.devices if _device_name(row)}
        if self.neighbours:
            self.notes.append(
                "Kabel führen auch zu Geräten, die es in der Werkbank schon gibt. Ihre Anschlüsse "
                f"sind dabei: {some_names(self.neighbours.values())}."
            )
        wanted = own | set(self.neighbours)
        out = {}
        for kind in PORTS:
            if self.everything:
                rows = self.client.all(kind)
            else:
                rows = self.client.by(kind, "device_id", sorted(wanted))
            out[kind] = [row for row in rows if id_of(row.get("device")) in wanted]
        real = [
            row for row in out["interfaces"] if _port_kind("interfaces", choice_of(row.get("type")))
        ]
        if skipped := len(out["interfaces"]) - len(real):
            self.notes.append(
                f"{skipped} virtuelle {'Schnittstelle' if skipped == 1 else 'Schnittstellen'} "
                "(auch WLAN und Bündel) ausgelassen: Dort steckt kein Kabel."
            )
        out["interfaces"] = real
        return out


# --- Listen wie aus dem Export ----------------------------------------------------------------


def _racks(found: Selection) -> Table:
    return [
        ["ID", "Name", "Site", "Location", "Height", "Description", "Comments"],
        *(
            [
                text_of(row["id"]),
                text_of(row.get("name")),
                name_of(row.get("site")),
                name_of(row.get("location")),
                text_of(row.get("u_height")),
                text_of(row.get("description")),
                text_of(row.get("comments")),
            ]
            for row in found.racks
        ),
    ]


def _types(found: Selection, templates: bool) -> Table:
    wanted = ids_of(found.devices, "device_type")
    everything = found.everything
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
                text_of(row["id"]),
                text_of(row.get("model")),
                name_of(row.get("manufacturer")),
                text_of(row.get("u_height")),
                text_of(row.get("is_full_depth")),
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
                "name": text_of(row.get("name")),
                "device": str(number),
                "type": choice_of(row.get("type")),
                "poe_mode": choice_of(row.get("poe_mode"), "value"),
                "poe_type": choice_of(row.get("poe_type")),
            }
            for row in items
            if (number := id_of(row.get("device_type"))) in wanted
        ]
    out, unfit = template_texts(rows)
    if unfit:
        found.notes.append(
            "Zu viele Anschlüsse für eine Vorlage, die Modelle kommen ohne: "
            f"{some_names(text_of(row.get('model')) for row in types if str(row['id']) in unfit)}."
        )
    return out


def _devices(found: Selection, addresses: bool) -> Table:
    # Der Ort eines eingebauten Geräts ist der seines Racks, auch wenn am Gerät nichts steht
    places = {row["id"]: name_of(row.get("location")) for row in found.racks}
    out = [
        [
            *("ID", "Name", "Site", "Location", "Rack", "Role", "Manufacturer", "Type"),
            *("Position", "Face", "Serial number", "IP Address", "Description", "Comments"),
            *("Virtual Chassis", "VC Position", "VC ID", "VC Master", "VC Werkbank"),
        ]
    ]
    for row in [*found.devices, *found.seats]:
        kind = row.get("device_type")
        kind = kind if isinstance(kind, dict) else {}
        rack = id_of(row.get("rack"))
        location = name_of(row.get("location"))
        out.append(
            [
                text_of(row["id"]),
                _device_name(row),
                name_of(row.get("site")),
                places.get(rack, location) if rack is not None else location,
                name_of(row.get("rack")),
                # Bis NetBox 3.5 hieß das Feld anders
                name_of(row.get("role") or row.get("device_role")),
                name_of(kind.get("manufacturer")),
                text_of(kind.get("model")),
                text_of(row.get("position")),
                choice_of(row.get("face"), "value"),
                text_of(row.get("serial")),
                # Nur für Personen, die Adressen auch hier sehen dürfen
                _address(row.get("primary_ip")) if addresses else "",
                text_of(row.get("description")),
                text_of(row.get("comments")),
                *_stack_cells(found, row),
            ]
        )
    return out


def _stack_cells(found: Selection, row: Item) -> list[str]:
    stack = row.get("virtual_chassis")
    number = id_of(stack)
    if number is None or not isinstance(stack, dict):
        return ["", "", "", "", ""]
    return [
        name_of(stack),
        text_of(row.get("vc_position")),
        str(number),
        "true" if id_of(stack.get("master")) == row["id"] else "",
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
            if isinstance(entry, dict) and is_id(entry.get("rear_port"))
        ]
    else:
        found = [(name_of(row.get("rear_port")), row.get("rear_port_position") or 1)]
    # Ein Komma im Namen trennte beim Übersetzen zwei Rückanschlüsse
    parts = [f"{name}:{at}" for name, at in found if name and "," not in name]
    # Ohne Zuordnung steht hier ausdrücklich nichts; leer hieße „gleicher Name“
    return ", ".join(parts) or ":"


def _vlan_cells(row: Item, bundles: dict[int, Item]) -> list[str]:
    """Betriebsart und VLANs. An Anschlüssen in einem Bündel stehen sie in NetBox am Bündel, das
    es hier nicht gibt; darum bekommt sie der Anschluss."""
    if not choice_of(row.get("mode"), "value"):
        row = bundles.get(id_of(row.get("lag")) or 0, row)
    tagged = row.get("tagged_vlans")
    return [
        choice_of(row.get("mode"), "value"),
        vlan_label(row.get("untagged_vlan")),
        # Ein Komma im Namen trennte beim Übersetzen zwei VLANs
        ", ".join(
            vlan_label(vlan).replace(",", " ")
            for vlan in (tagged if isinstance(tagged, list) else [])
        ),
    ]


def _port_table(kind: str, rows: list[Item], rear: dict[int, str], *, vlans: bool) -> Table:
    bundles = {row["id"]: row for row in rows} if vlans else {}
    extra: dict[str, tuple[list[str], Callable[[Item], list[str]]]] = {
        "interfaces": (
            [
                *("Enabled", "PoE mode", "PoE type"),
                # Nur für Personen, die Netze auch hier sehen dürfen
                *(("Mode", "Untagged VLAN", "Tagged VLANs") if vlans else ()),
            ],
            lambda row: [
                text_of(row.get("enabled")),
                choice_of(row.get("poe_mode"), "value"),
                choice_of(row.get("poe_type")),
                *(_vlan_cells(row, bundles) if vlans else []),
            ],
        ),
        "front": (
            ["Positions", "Mappings"],
            lambda row: [text_of(row.get("positions")), _mappings(row, rear)],
        ),
        "rear": (["Positions"], lambda row: [text_of(row.get("positions"))]),
        "power": (["Maximum draw (W)"], lambda row: [text_of(row.get("maximum_draw"))]),
        "outlets": (["Power Port"], lambda row: [name_of(row.get("power_port"))]),
        "console": (["Speed"], lambda row: [choice_of(row.get("speed"))]),
    }
    head, cells = extra["console" if kind == "consoleserver" else kind]
    return [
        ["ID", "Name", "Label", "Device", "Device ID", "Type", "Description", "Cable", *head],
        *(
            [
                text_of(row["id"]),
                text_of(row.get("name")),
                text_of(row.get("label")),
                _device_name(row.get("device")),
                text_of(id_of(row.get("device"))),
                choice_of(row.get("type")),
                text_of(row.get("description")),
                _cable(row),
                *cells(row),
            ]
            for row in rows
        ),
    ]


def _cable_table(found: Selection) -> Table:
    out = [["ID", "Label", "Device A", "Termination A", "Device B", "Termination B", "Type"]]
    for row, a, b in found.cables:
        cells = [text_of(row["id"]), text_of(row.get("label"))]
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
        out.append([*cells, choice_of(row.get("type"), "value")])
    return out


def _address(value: object) -> str:
    return text_of(value.get("address")) if isinstance(value, dict) else ""


def _own_addresses(found: Selection, own: set[int]) -> list[Item]:
    """Adressen an Schnittstellen dieser Geräte, gleich zu welchem Tenant sie gehören"""
    if found.everything:
        rows = found.client.all("addresses")
    else:
        rows = found.client.by("addresses", "device_id", sorted(own))
    return [
        row
        for row in rows
        if row.get("assigned_object_type") == "dcim.interface"
        and isinstance(port := row.get("assigned_object"), dict)
        and id_of(port.get("device")) in own
    ]


def _addresses(found: Selection, here: Here) -> list[Item]:
    """Adressen der Auswahl. Bei schon übernommenen Geräten nur die, die ihnen hier fehlen."""
    own = {row["id"] for row in found.devices if _device_name(row)}
    rows = _own_addresses(found, own | found.dropped.keys())
    rows = [
        row
        for row in rows
        if _owner(row) not in found.dropped or address_text(row) not in here.linked
    ]
    late = {_owner(row) for row in rows if _owner(row) in found.dropped}
    if late:
        count = sum(_owner(row) in late for row in rows)
        found.notes.append(
            f"{count} IP-{'Adresse' if count == 1 else 'Adressen'} von schon übernommenen Geräten "
            f"{'fehlt' if count == 1 else 'fehlen'} hier noch und "
            f"{'kommt' if count == 1 else 'kommen'} mit: "
            f"{some_names(found.known.devices[number] for number in sorted(late))}."
        )
    elif found.dropped:
        found.notes.append("Von ihren IP-Adressen in NetBox fehlt hier keine.")
    if found.choice == "geraete":
        _name_bare(found, {_owner(row) for row in rows})
    return rows


def _owner(row: Item) -> int:
    return id_of(row["assigned_object"].get("device")) or 0


def _name_bare(found: Selection, having: set[int]) -> None:
    """Sagt, warum ein gewähltes Gerät ohne IP-Adresse kommt"""
    ports = {id_of(row.get("device")) for row in found.ports["interfaces"]}
    bare = [row for row in found.devices if row["id"] in ports and row["id"] not in having]
    if not bare:
        return
    stack = any(id_of(row.get("virtual_chassis")) is not None for row in bare)
    found.notes.append(
        "In NetBox hängt an keiner Schnittstelle dieser Geräte eine IP-Adresse: "
        f"{some_names(_device_name(row) or text_of(row.get('display')) for row in bare)}."
        + (" Bei einem Stack hängt sie oft nur am Master." if stack else "")
    )


def _address_table(found: Selection, rows: list[Item], here: Here) -> Table:
    """Virtuelle Schnittstellen gibt es in der Werkbank nicht als Anschluss, darum bleibt ihr Name
    leer. Ebenso bei schon übernommenen Geräten: Ihre Anschlüsse kommen nicht mit."""
    real = {row["id"] for row in found.ports["interfaces"]}
    dropped = found.dropped

    def primary(row: Item) -> bool:
        number = _owner(row)
        return (
            number in dropped
            and number in here.own_devices
            and id_of(dropped[number].get("primary_ip")) == row["id"]
        )

    return [
        [
            *("ID", "IP Address", "Status", "Role", "DNS Name", "Description", "Comments"),
            *("Parent", "Interface", "Primary"),
        ],
        *(
            [
                text_of(row["id"]),
                text_of(row.get("address")),
                choice_of(row.get("status")),
                choice_of(row.get("role")),
                text_of(row.get("dns_name")),
                text_of(row.get("description")),
                text_of(row.get("comments")),
                found.known.devices[_owner(row)]
                if _owner(row) in dropped
                else _device_name(port.get("device")),
                text_of(port.get("name"))
                if port.get("id") in real and _owner(row) not in dropped
                else "",
                "ja" if primary(row) else "",
            ]
            for row in rows
            for port in [row["assigned_object"]]
        ),
    ]


def fetch(
    get: Getter,
    config: NetboxConfig,
    choice: Choice,
    ids: list[int],
    known: Known,
    *,
    here: Here | None = None,
    only_new: bool = False,
    whole_stacks: bool = False,
    tenants: Tenants = EVERYONE,
) -> Fetched:
    """Holt die Auswahl mit Modellen, Anschlüssen, Kabeln und den IP-Adressen samt Netzen, die es
    in der Werkbank noch nicht gibt. `here` fehlt, wenn die Person keine Netze lesen darf."""
    # VLANs fehlender Netze stehen mit Nummer und Namen schon am Netz
    skipped = {"tenants", "vlans", "vlan_groups"}
    if here is None:
        skipped |= {"addresses", "prefixes"}
    kinds = [kind for kind in LISTS if kind not in skipped]
    denied_lists = missing_rights(get, config, kinds)
    optional = {LISTS[kind][1] for kind in OPTIONAL}
    no_templates = [title for title in denied_lists if title in {LISTS[k][1] for k in TEMPLATES}]
    if any(title not in optional for title in denied_lists):
        if len(denied_lists) == len(kinds):
            raise NetboxError(
                "NetBox lehnt den Token ab (ungültig, abgelaufen oder ohne Leserecht)."
            )
        # Wer es behebt, soll alles auf einmal sehen
        raise NetboxError(denied(denied_lists))
    found = Selection(
        Client(get, config),
        choice,
        ids,
        known,
        only_new=only_new,
        whole_stacks=whole_stacks,
        tenants=tenants,
    )
    rear = {row["id"]: text_of(row.get("name")) for row in found.ports["rear"]}
    with_addresses = here is not None and LISTS["addresses"][1] not in denied_lists
    addresses = _addresses(found, here) if here is not None and with_addresses else []
    # Zuletzt, was freiwillig ist: Reicht die Zeit nicht, fehlt nur das
    nets: Table = []
    if here is not None and addresses:
        if LISTS["prefixes"][1] in denied_lists:
            found.notes.append(f"Fehlende Netze kommen nicht mit. {denied([LISTS['prefixes'][1]])}")
        else:
            nets, note = missing_nets(found.client, addresses, here)
            found.notes += [note] if note else []
    types = _types(found, not no_templates)
    tables = {
        "Racks": _racks(found),
        "Gerätetypen": types,
        "Geräte": _devices(found, here is not None),
        **{
            LISTS[kind][1]: _port_table(kind, found.ports[kind], rear, vlans=here is not None)
            for kind in PORTS
        },
        "Kabel": _cable_table(found),
        LISTS["prefixes"][1]: nets,
        LISTS["addresses"][1]: _address_table(found, addresses, here or Here()),
    }
    if no_templates:
        found.notes.append(
            f"Neue Modelle kommen ohne Anschlüsse, die Geräte mit. {denied(no_templates)}"
        )
    if here is None and found.every:
        found.notes.append("IP-Adressen fehlen: Dafür brauchst du das Recht „Netz“.")
    if here is not None and not with_addresses:
        found.notes.append(f"Die IP-Adressen fehlen. {denied([LISTS['addresses'][1]])}")
    return pack(tables, found.notes)
