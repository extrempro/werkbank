"""Listen aus der Schnittstelle von NetBox lesen: Rechte, Grenzen, Werte und Filter nach Tenant.

Gelesen wird nur; NetBox zeigt jedem Token nur, was sein Benutzer sehen darf.
"""

import html
import re
from collections.abc import Iterable
from dataclasses import dataclass, field, replace
from time import monotonic
from typing import Any

from werkbank.core.hidden_chars import strip_direction
from werkbank.modules.exchange.csvfile import (
    CELL_MAX,
    FILE_MAX_BYTES,
    ROWS_MAX,
    TOTAL_MAX_BYTES,
    write_csv,
)
from werkbank.modules.monitoring.netbox import (
    API,
    Getter,
    NetboxConfig,
    NetboxDeniedError,
    NetboxError,
    list_all,
)

Item = dict[str, Any]
Params = list[tuple[str, str]]
Table = list[list[str]]

# So lange darf das Holen dauern, danach wartet niemand mehr vor dem Bildschirm
SECONDS_MAX = 45
# Mehrere Werte je Anfrage, die Adresse bleibt kurz: Kennungen bzw. Namen
CHUNK = 100
NAMES_CHUNK = 40
NAMED = {"name", "parent"}
SMALLER = "Wähl einen Standort, ein Rack oder einzelne Geräte."
# So viele Namen nennt ein Hinweis
NAMES_MAX = 10

# Liste → Pfad, Name für Menschen, Felder. `fields` kennt NetBox ab 4.0, ältere übergehen es
LISTS: dict[str, tuple[str, str, str]] = {
    "sites": ("dcim/sites/", "Standorte", "id,name"),
    "racks": ("dcim/racks/", "Racks", "id,name,site,location,tenant,u_height,description,comments"),
    "devices": (
        "dcim/devices/",
        "Geräte",
        "id,name,display,device_type,role,tenant,site,location,rack,position,face,serial,primary_ip,"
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
        "id,name,label,device,type,enabled,poe_mode,poe_type,description,cable,"
        "lag,mode,untagged_vlan,tagged_vlans",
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
    "cables": ("dcim/cables/", "Kabel", "id,label,type,a_terminations,b_terminations"),
    "addresses": (
        "ipam/ip-addresses/",
        "IP-Adressen",
        "id,address,vrf,tenant,status,role,dns_name,description,comments,assigned_object_type,"
        "assigned_object",
    ),
    "prefixes": (
        "ipam/prefixes/",
        "Prefixe",
        # `site` bis NetBox 4.1, `scope` ab 4.2
        "id,prefix,vrf,tenant,site,scope,vlan,status,description,comments",
    ),
    "vlans": (
        "ipam/vlans/",
        "VLANs",
        "id,vid,name,site,group,tenant,status,description,comments",
    ),
    "vlan_groups": ("ipam/vlan-groups/", "VLAN-Gruppen", "id,name,scope_type,scope"),
    "tenants": ("tenancy/tenants/", "Tenants", "id,name"),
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
# Listen des Plugins netbox-dns; ohne das Plugin kennt NetBox sie nicht
DNS_LISTS: dict[str, tuple[str, str, str]] = {
    "dns_zones": (
        f"{API}/zones/",
        "DNS-Zonen",
        "id,name,display,view,status,default_ttl,tenant,description,comments",
    ),
    "dns_records": (
        f"{API}/records/",
        "DNS-Einträge",
        "id,zone,type,name,value,status,ttl,description",
    ),
}
ALL_LISTS = {**LISTS, **DNS_LISTS}
TEMPLATES = tuple(kind for kind in LISTS if kind.endswith("_template"))
# Fehlt dem Token nur hier das Recht, kommt der Rest trotzdem
OPTIONAL = {"addresses", "prefixes", "vlans", "vlan_groups", *TEMPLATES}
# Steuerzeichen, die in keiner Liste stehen dürfen
BROKEN = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


@dataclass
class Fetched:
    """Dateien wie aus dem Export von NetBox, dazu, was wegblieb und warum"""

    files: dict[str, bytes] = field(default_factory=dict)
    counts: dict[str, int] = field(default_factory=dict)
    notes: list[str] = field(default_factory=list)
    # Wie viel davon in der Werkbank noch fehlt; für die Grenze der Vorschau
    fresh: int = 0


class Client:
    """Liest Listen aus NetBox, mit einer Frist für alles zusammen"""

    def __init__(self, get: Getter, config: NetboxConfig, smaller: str = SMALLER) -> None:
        self.get = get
        self.config = config
        # Was hilft, wenn es zu viel auf einmal ist
        self.smaller = smaller
        self.until = monotonic() + SECONDS_MAX

    def _page(self, config: NetboxConfig, path: str, params: Params) -> Any:
        page = self.once(config, path, params)
        count = page.get("count") if isinstance(page, dict) else None
        if isinstance(count, int) and count > ROWS_MAX:
            raise NetboxError(
                f"Das sind mehr als {ROWS_MAX} Einträge in einer Liste. {self.smaller}"
            )
        return page

    def once(self, config: NetboxConfig, path: str, params: Params) -> Any:
        """Eine Anfrage, egal wie lang die ganze Liste ist"""
        left = self.until - monotonic()
        if left <= 0:
            raise NetboxError(f"NetBox braucht zu lange für so viele Einträge. {self.smaller}")
        return self.get(replace(config, timeout=min(config.timeout, max(left, 1))), path, params)

    def all(self, kind: str, params: Params | None = None) -> list[Item]:
        path, title, fields = ALL_LISTS[kind]
        # Die Konfiguration je Gerät zu berechnen, macht ältere NetBox sehr langsam
        slow = [("exclude", "config_context")] if kind == "devices" else []
        try:
            rows = list_all(
                self._page, self.config, path, [*(params or []), ("fields", fields), *slow]
            )
        except NetboxDeniedError as error:
            raise NetboxError(denied([title])) from error
        # Ändert sich in NetBox etwas beim Blättern, kommt ein Eintrag womöglich zweimal
        return list({row["id"]: row for row in rows if is_id(row.get("id"))}.values())

    def count(self, kind: str, params: Params) -> int:
        """Zahl der Einträge, ohne sie zu lesen"""
        page = self.once(
            self.config, ALL_LISTS[kind][0], [*params, ("limit", "1"), ("fields", "id")]
        )
        count = page.get("count") if isinstance(page, dict) else None
        return count if isinstance(count, int) else 0

    def missing(self, kinds: Iterable[str]) -> list[str]:
        """Listen, die der Token nicht lesen darf; alle auf einmal statt eine nach der anderen"""
        out = []
        for path, title, _ in (ALL_LISTS[kind] for kind in kinds):
            try:
                self.once(self.config, path, [("limit", "1"), ("fields", "id")])
            except NetboxDeniedError:
                out.append(title)
        return out

    def by(
        self,
        kind: str,
        name: str,
        values: Iterable[int | str],
        also: str = "",
        more: Params | None = None,
    ) -> list[Item]:
        """Nur Einträge, bei denen der Filter `name` einen der Werte hat. `also`: So heißt der
        Filter in anderen Versionen von NetBox; einen unbekannten übergeht sie. `more`: weitere
        Filter, die auch passen müssen."""
        wanted = [str(value) for value in values]
        found: dict[int, Item] = {}
        size = NAMES_CHUNK if name in NAMED else CHUNK
        for start in range(0, len(wanted), size):
            part = wanted[start : start + size]
            chunk = [(key, value) for key in (name, also) if key for value in part]
            found.update((row["id"], row) for row in self.all(kind, [*chunk, *(more or [])]))
        return list(found.values())


def denied(titles: list[str]) -> str:
    return (
        f"Der Token darf in NetBox nicht lesen: {', '.join(titles)}. Gib seinem Benutzer dort das "
        "Recht „Ansehen“ (view) für diese Listen."
    )


def missing_rights(
    get: Getter, config: NetboxConfig, kinds: Iterable[str] = tuple(LISTS)
) -> list[str]:
    return Client(get, config).missing(kinds)


# --- Werte aus NetBox lesen -------------------------------------------------------------------


def is_id(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def text_of(value: object) -> str:
    if value is None or isinstance(value, (dict, list)):
        return ""
    # Halbe Zeichen (Surrogate) lassen sich nicht speichern
    text = str(value)[:CELL_MAX].encode("utf-8", "ignore").decode("utf-8")
    return BROKEN.sub("", text)


def name_of(value: object) -> str:
    return text_of(value.get("name")) if isinstance(value, dict) else ""


def id_of(value: object) -> int | None:
    found = value.get("id") if isinstance(value, dict) else None
    return found if isinstance(found, int) and not isinstance(found, bool) else None


def ids_of(rows: list[Item], column: str) -> list[int]:
    """Kennungen der Einträge, auf die eine Spalte verweist"""
    return sorted({number for row in rows if (number := id_of(row.get(column))) is not None})


def choice_of(value: object, part: str = "label") -> str:
    """Auswahlfelder kommen als {"value": …, "label": …}"""
    return text_of(value.get(part)) if isinstance(value, dict) else text_of(value)


def some_names(names: Iterable[str]) -> str:
    found = sorted({strip_direction(name) for name in names}, key=str.casefold)
    more = len(found) - NAMES_MAX
    return ", ".join(found[:NAMES_MAX]) + (f" und {more} weitere" if more > 0 else "")


# --- Filter nach Tenant -----------------------------------------------------------------------


@dataclass(frozen=True)
class Tenants:
    """Gewählte Tenants; `none`: auch, was keinen hat. Ist nichts gewählt, passt alles."""

    ids: frozenset[int] = frozenset()
    none: bool = False

    def __bool__(self) -> bool:
        return bool(self.ids) or self.none

    def fits(self, tenant: int | None) -> bool:
        return not self or (self.none if tenant is None else tenant in self.ids)

    def params(self) -> Params:
        """Als Filter für NetBox, die „null“ für „ohne“ versteht"""
        found = [("tenant_id", str(number)) for number in sorted(self.ids)]
        return [*found, *([("tenant_id", "null")] if self.none else [])]


EVERYONE = Tenants()


# --- Dateien wie aus dem Export ---------------------------------------------------------------


def pack(tables: dict[str, Table], notes: list[str], smaller: str = SMALLER) -> Fetched:
    """Listen als Dateien; was leer ist, bleibt weg"""
    out = Fetched(notes=notes)
    for title, rows in tables.items():
        if len(rows) > 1:
            out.files[f"netbox_{_file_name(title)}.csv"] = write_csv(map(_escaped, rows))
            out.counts[title] = len(rows) - 1
    _check_size(out, smaller)
    return out


def combine(first: Fetched, second: Fetched, smaller: str) -> Fetched:
    """Beides zusammen; zu viel ist es erst in der Summe"""
    out = Fetched(
        files={**first.files, **second.files},
        counts={**first.counts, **second.counts},
        notes=[*first.notes, *second.notes],
        fresh=first.fresh + second.fresh,
    )
    _check_size(out, smaller)
    return out


def _check_size(out: Fetched, smaller: str) -> None:
    total = sum(out.counts.values())
    size = max((len(data) for data in out.files.values()), default=0)
    if (
        total > ROWS_MAX
        or size > FILE_MAX_BYTES
        or sum(map(len, out.files.values())) > TOTAL_MAX_BYTES
    ):
        raise NetboxError(f"Das sind {total} Einträge, zu viele auf einmal. {smaller}")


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
