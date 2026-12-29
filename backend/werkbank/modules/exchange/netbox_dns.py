"""DNS-Zonen mit ihren Einträgen aus dem Plugin netbox-dns lesen.

Heraus kommen dieselben Listen wie aus dem Export von NetBox, nur mit vollen Werten: In den Tabellen
kürzt das Plugin sie. Eine Zone kann es dort in mehreren Views geben, in der Werkbank nur einmal.

Geprüft gegen den Quelltext von netbox-dns 1.0 bis 1.7 (`filtersets`, `api/serializers_`).
"""

import html
from collections import defaultdict
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.exchange.csvfile import CELL_MAX
from werkbank.modules.exchange.dns_match import value_key
from werkbank.modules.exchange.netbox_client import (
    DNS_LISTS,
    EVERYONE,
    Client,
    Fetched,
    Item,
    Params,
    Table,
    Tenants,
    choice_of,
    denied,
    id_of,
    name_of,
    pack,
    some_names,
    text_of,
)
from werkbank.modules.monitoring.netbox import NetboxError
from werkbank.modules.network.models import NetRecord, NetZone
from werkbank.modules.network.service import zone_name
from werkbank.modules.network.zonefile import TYPES, relative_name

# So behandelt sie auch das Plugin; „dynamic“: Server tragen selbst dort ein
ZONE_ACTIVE = ("", "active", "dynamic")
SMALLER = "Wähl einzelne DNS-Zonen."
ZONE_HEADER = ["ID", "Name", "View", "Status", "Default TTL", "Description", "Comments"]
RECORD_HEADER = ["ID", "Zone", "Type", "Name", "Value", "TTL", "Active", "Description"]
# Name, Typ, Wert
Identity = tuple[str, str, str]


class ZonesHere(dict[str, set[Identity]]):
    """Zonen der Werkbank mit ihren Einträgen"""


def load_zones_here(db: Session) -> ZonesHere:
    out = ZonesHere({name: set() for name in db.scalars(select(NetZone.name))})
    query = select(NetZone.name, NetRecord.name, NetRecord.type, NetRecord.value)
    for zone, name, kind, value in db.execute(query.join(NetZone, NetZone.id == NetRecord.zone_id)):
        out.setdefault(zone, set()).add((name.lower(), kind, value_key(kind, value, zone)))
    return out


def view_params(view_id: int | None) -> Params:
    return [] if view_id is None else [("view_id", str(view_id))]


def zone_detail(row: Item) -> str:
    status = choice_of(row.get("status"), "value")
    parts = (
        text_of(row.get("description")),
        f"View {view}" if (view := name_of(row.get("view"))) else "",
        "" if status in ZONE_ACTIVE else "nicht aktiv",
        name_of(row.get("tenant")),
    )
    return " \u00b7 ".join(part for part in parts if part)[:300]


@dataclass
class Zone:
    row: Item
    name: str
    records: dict[Identity, Item] = field(default_factory=dict)


def _active(row: Item) -> bool:
    return choice_of(row.get("status"), "value").casefold() in ("", "active")


def _read_zones(
    client: Client, ids: list[int], view_id: int | None, tenants: Tenants, notes: list[str]
) -> list[Zone]:
    if ids:
        rows = client.by("dns_zones", "id", ids)
        if len(rows) < len(ids):
            raise NetboxError("Eine der gewählten DNS-Zonen gibt es in NetBox nicht mehr.")
    else:
        view = view_params(view_id)
        rows = client.all("dns_zones", [*view, *tenants.params()])
        rows = [row for row in rows if tenants.fits(id_of(row.get("tenant")))]
        if tenants and (left := client.count("dns_zones", view) - len(rows)) > 0:
            notes.append(
                f"{left} DNS-Zone passt nicht zum gewählten Tenant und bleibt weg."
                if left == 1
                else f"{left} DNS-Zonen passen nicht zum gewählten Tenant und bleiben weg."
            )
    out: dict[str, Zone] = {}
    wrong, twice = [], []
    for row in sorted(rows, key=lambda row: row["id"]):
        text = text_of(row.get("name"))
        name = zone_name(text)
        if name is None:
            wrong.append(text[:80])
        elif name in out:
            twice.append(name)
        else:
            out[name] = Zone(row, name)
    if wrong:
        notes.append(f"Diese DNS-Zonen haben keinen gültigen Namen: {some_names(wrong)}.")
    if twice:
        notes.append(
            f"Mehrmals in NetBox, etwa in verschiedenen Views: {some_names(twice)}. Es kommt je "
            "nur die zuerst angelegte Zone. Welche View gilt, legt ein Admin an der Verbindung zu "
            "NetBox fest."
        )
    return [out[name] for name in sorted(out)]


def _read_records(client: Client, zones: list[Zone], notes: list[str]) -> None:
    by_id = {zone.row["id"]: zone for zone in zones}
    long: list[str] = []
    other: set[str] = set()
    for row in client.by("dns_records", "zone_id", sorted(by_id)):
        zone = by_id.get(id_of(row.get("zone")) or 0)
        if zone is None:
            continue
        name = relative_name(text_of(row.get("name")) or "@", zone.name)
        kind = choice_of(row.get("type"), "value").upper()
        if kind == "SOA":
            # Gehört zum DNS-Server
            continue
        if kind not in TYPES:
            other.add(kind[:20])
            continue
        # Gekürzt wäre der Wert falsch, ohne dass es auffällt
        if len(html.escape(str(row.get("value") or ""), quote=False)) >= CELL_MAX:
            long.append(f"{name} ({kind}, {zone.name})")
            continue
        identity = (name, kind, value_key(kind, text_of(row.get("value")), zone.name))
        known = zone.records.get(identity)
        if known is None or (_active(row) and not _active(known)):
            zone.records[identity] = row
    if other:
        notes.append(f"Diese Typen kennt die Werkbank nicht: {some_names(other)}.")
    if long:
        notes.append(f"Zu lang für die Werkbank und darum nicht dabei: {some_names(long)}.")


def _only_missing(zones: list[Zone], here: ZonesHere, notes: list[str]) -> list[Zone]:
    kept = [
        zone for zone in zones if zone.name not in here or zone.records.keys() - here[zone.name]
    ]
    if left := len(zones) - len(kept):
        notes.append(
            "1 DNS-Zone steht schon vollständig in der Werkbank und bleibt weg."
            if left == 1
            else f"{left} DNS-Zonen stehen schon vollständig in der Werkbank und bleiben weg."
        )
    return kept


def _limit(
    zones: list[Zone], here: ZonesHere, limit: int, notes: list[str]
) -> tuple[list[Zone], int]:
    """Lässt weg, was über die Grenze geht: die übrigen Zonen und die Zahl des Neuen darin. Was
    unter einem Namen und Typ steht, bleibt zusammen, sonst sähe der Rest nach Abweichung aus."""
    kept: list[Zone] = []
    fresh = left = 0
    for zone in zones:
        known = here.get(zone.name)
        groups: dict[tuple[str, str], list[Identity]] = defaultdict(list)
        for key in sorted(zone.records):
            if key not in (known or ()):
                groups[key[:2]].append(key)
        # Eine neue Zone zählt selbst mit
        count = int(known is None)
        for keys in groups.values():
            if fresh + count + len(keys) > limit:
                left += len(keys)
                for key in keys:
                    del zone.records[key]
            else:
                count += len(keys)
        # Neue Zonen kommen erst mit ihren Einträgen
        if known is None and (fresh + count > limit or (groups and not zone.records)):
            left += 1
            continue
        fresh += count
        kept.append(zone)
    if left:
        notes.append(
            f"Mehr Neues geht nicht auf einmal, {left} DNS-Zonen und Einträge fehlen noch. "
            "Übernimm erst diese und hol dann noch einmal, mit „Nur, was noch nicht übernommen "
            "ist“."
        )
    return kept, fresh


def fetch_zones(
    client: Client,
    ids: list[int],
    here: ZonesHere,
    view_id: int | None = None,
    *,
    only_new: bool = False,
    tenants: Tenants = EVERYONE,
    limit: int,
) -> Fetched:
    """Holt die gewählten Zonen mit allen Einträgen, ohne Auswahl alle. In vorhandenen Zonen
    ergänzt der Import, was fehlt. `limit`: So viele neue Einträge schafft die Vorschau noch."""
    if missing := client.missing(DNS_LISTS):
        raise NetboxError(denied(missing))
    notes: list[str] = []
    zones = _read_zones(client, ids, view_id, tenants, notes)
    _read_records(client, zones, notes)
    if only_new:
        zones = _only_missing(zones, here, notes)
    zones, fresh = _limit(zones, here, limit, notes)
    zone_rows: Table = [ZONE_HEADER]
    record_rows: Table = [RECORD_HEADER]
    for zone in zones:
        row, known = zone.row, here.get(zone.name)
        # „Nur Neues“: Vorhandenes geht nur mit, damit Abweichungen zu erkennen sind
        bare = only_new and known is not None
        zone_rows.append(
            [
                text_of(row["id"]),
                zone.name,
                name_of(row.get("view")),
                *(
                    ["active", "", "", ""]
                    if bare
                    else [
                        choice_of(row.get("status"), "value"),
                        text_of(row.get("default_ttl")),
                        text_of(row.get("description")),
                        text_of(row.get("comments")),
                    ]
                ),
            ]
        )
        for key, record in sorted(zone.records.items()):
            name, kind, _ = key
            same = bare and known is not None and key in known
            record_rows.append(
                [
                    text_of(record["id"]),
                    zone.name,
                    kind,
                    name,
                    text_of(record.get("value")).strip(),
                    "" if same else text_of(record.get("ttl")),
                    "" if same else "ja" if _active(record) else "nein",
                    "" if same else text_of(record.get("description")),
                ]
            )
    tables = {DNS_LISTS["dns_zones"][1]: zone_rows, DNS_LISTS["dns_records"][1]: record_rows}
    out = pack(tables, notes, SMALLER)
    out.fresh = fresh
    return out
