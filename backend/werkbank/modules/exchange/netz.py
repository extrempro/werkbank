"""Listen des Bereichs Netz: DNS-Zonen und Einträge, interne Netze, IP-Adressen, öffentliche IPs."""

import ipaddress
from collections.abc import Collection, Hashable
from typing import Any, cast

from sqlalchemy import select

from werkbank.core.roles import Role
from werkbank.modules.exchange.cabling import find_port, split_port
from werkbank.modules.exchange.racks import DEVICES
from werkbank.modules.exchange.tables import (
    ChoiceMissingError,
    Column,
    Context,
    Item,
    RowError,
    Scope,
    Table,
    Values,
    area_id_of,
    choice,
    clean_area,
    default_choices,
    department_of,
    key_for,
    line,
    merged,
    need_department,
    note,
    number,
    unique,
    yes_no,
)
from werkbank.modules.network import api as dns
from werkbank.modules.network import ips, parent_api, subnets, vlan_api
from werkbank.modules.network.areas import NetAccess, access_of
from werkbank.modules.network.device_links import PURPOSE_MAX, device_refs, may_read_racks
from werkbank.modules.network.ips import parse_address, parse_block
from werkbank.modules.network.models import (
    PURPOSE_TEXT,
    VLAN_MAX,
    NetHost,
    NetIpAddress,
    NetIpBlock,
    NetParent,
    NetRecord,
    NetSubnet,
    NetVlan,
    NetZone,
)
from werkbank.modules.network.service import relative_record_name, zone_kind_for, zone_name
from werkbank.modules.network.sites import site_names
from werkbank.modules.network.vlans import Numbers, same_place, vlan_text
from werkbank.modules.network.zonefile import TTL_MAX
from werkbank.modules.racks import addresses as device_addresses
from werkbank.modules.racks.models import RackDevice
from werkbank.modules.racks.ports import port_name

NOTE = Column("Notiz")
AREA = Column(
    "Bereich",
    "Name des Bereichs, der den Eintrag pflegt; leer: bleibt, neue nach der Auswahl beim Import",
    keep_empty=True,
)
PARENT = "Übergeordnetes Netz"
KIND = {"oeffentlich": "öffentlich", "intern": "intern"}
CHECK = {**KIND, "keine": "keine"}
READERS = tuple(subnets.READ_ROLES)


def _where(query: Any, column: Any, ids: Collection[int] | None) -> Any:
    return query if ids is None else query.where(column.in_(ids))


def _text(value: int | None) -> str:
    return "" if value is None else str(value)


def _int(text: str) -> int | None:
    return int(text) if text else None


# --- Rack-Gerät einer Adresse -----------------------------------------------------------------

DEVICE = "Gerät"
PORT = "Anschluss"
MANAGEMENT = "Verwaltungsadresse"
DEVICE_COLUMNS = (
    Column(DEVICE, "Name des Infrastruktur-Geräts, zu dem die Adresse gehört"),
    Column(PORT, "Anschluss am Gerät, z. B. 5 oder SFP 1"),
)


def _clean_link(ctx: Context, column: str, text: str) -> str:
    if text and not may_read_racks(ctx.user):
        raise RowError(f"Für die Spalte „{column}“ fehlt dir das Recht „Racks & Kabel“.")
    if column == PORT:
        return port_name(*split_port(line(text, 40, column))) if text else ""
    if not text:
        return ""
    device_id = ctx.find(DEVICES, line(text, 80, column).lower())
    if device_id is None:
        raise RowError(f"Das Gerät „{text[:80]}“ gibt es nicht.")
    return ctx.db.get_one(RackDevice, device_id).name


def _prepare_link(ctx: Context, item: Item) -> None:
    """Wechselt das Gerät, gilt der alte Anschluss nicht mehr"""
    values, before = item.values, item.before or {}
    if DEVICE in values and values[DEVICE] != before.get(DEVICE, ""):
        values.setdefault(PORT, "")
        if MANAGEMENT in before:
            values.setdefault(MANAGEMENT, "nein" if may_read_racks(ctx.user) else "")
    now = {**before, **values}
    if not now.get(DEVICE):
        if values.get(PORT) or values.get(MANAGEMENT) == "ja":
            raise RowError("Zum Anschluss oder zur Verwaltungsadresse fehlt das Gerät.")
    elif values.get(PORT):
        find_port(ctx, now[DEVICE], values[PORT])


def _link_ids(ctx: Context, values: Values) -> dict[str, int | None]:
    """Gerät und Anschluss für das Speichern; ohne Recht bleibt die Zuordnung von selbst"""
    if not values.get(DEVICE):
        return {}
    port = find_port(ctx, values[DEVICE], values[PORT]).id if values.get(PORT) else None
    return {"rack_device_id": ctx.find(DEVICES, values[DEVICE].lower()), "rack_port_id": port}


class Zones(Table):
    key = "zonen"
    title = "DNS-Zonen"
    prefix = "Z"
    readers = READERS
    writers = (Role.NETZ_EDITOR,)
    scoped = False
    columns = (
        Column("Zone", "Name der Zone, z. B. example.com", required=True),
        Column("Art", "öffentlich oder intern", keep_empty=True),
        Column("Prüfung", "öffentlich, intern oder keine", keep_empty=True),
        Column("Anbieter"),
        Column("Standard-TTL", "Sekunden"),
        NOTE,
    )

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        query = _where(select(NetZone).order_by(NetZone.name), NetZone.id, ids)
        return {
            row.id: {
                "Zone": row.name,
                "Art": KIND[row.kind],
                "Prüfung": CHECK[row.check],
                "Anbieter": row.provider,
                "Standard-TTL": _text(row.default_ttl),
                "Notiz": row.note,
            }
            for row in ctx.db.scalars(query)
        }

    def key_of(self, values: Values) -> Hashable:
        return values["Zone"]

    def title_of(self, values: Values) -> str:
        return values["Zone"]

    def clean(self, ctx: Context, column: str, text: str) -> str:
        if column == "Zone":
            name = zone_name(text)
            if name is None:
                raise RowError("Der Name der Zone ist nicht gültig.")
            return name
        if column in ("Art", "Prüfung"):
            return choice(text, KIND if column == "Art" else CHECK, column)
        if column == "Standard-TTL":
            return number(text, 0, TTL_MAX, column) if text else ""
        return note(text, 2000) if column == "Notiz" else line(text, 120, column)

    def prepare(self, ctx: Context, item: Item) -> None:
        if item.id is not None:
            return
        need_department(ctx, item)
        kind, check = zone_kind_for(item.values["Zone"])
        if wanted := item.values.get("Art"):
            kind = key_for(wanted, KIND)
            check = "keine" if kind == "intern" else "oeffentlich"
        item.values["Art"] = KIND[kind]
        item.values.setdefault("Prüfung", CHECK[check])

    def save_one(self, ctx: Context, item: Item) -> int:
        values = merged(item)
        current = ctx.db.get(NetZone, item.id) if item.id is not None else None
        body = dns.ZoneIn.model_validate(
            {
                "name": values["Zone"],
                "kind": key_for(values["Art"], KIND),
                "check": key_for(values["Prüfung"], CHECK),
                "provider": values.get("Anbieter", ""),
                "department_id": department_of(ctx, current),
                "contract_id": current.contract_id if current else None,
                "default_ttl": _int(values.get("Standard-TTL", "")),
                "note": values.get("Notiz", ""),
            }
        )
        ip = ips._ip(ctx.request)
        if item.id is None:
            return dns.add_zone(ctx.db, ctx.user, body, ip).id
        return dns.change_zone(ctx.db, ctx.user, item.id, body, ip).id


ZONES = Zones()


class Records(Table):
    key = "dns-eintraege"
    title = "DNS-Einträge"
    prefix = "D"
    readers = READERS
    writers = (Role.NETZ_EDITOR,)
    scoped = False
    columns = (
        Column("Zone", "Zone, zu der der Eintrag gehört", required=True),
        Column("Name", "ohne Zone, z. B. www; @ für die Zone selbst", required=True),
        Column("Typ", "A, AAAA, CNAME, MX, TXT …", required=True),
        Column("Wert", "", required=True),
        Column("TTL", "Sekunden; leer: Standard der Zone"),
        Column("Aktiv", "ja oder nein", keep_empty=True),
        Column("Prüfen", "ja oder nein: Abgleich mit dem DNS", keep_empty=True),
        NOTE,
    )

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        query = (
            select(NetRecord, NetZone.name)
            .join(NetZone, NetZone.id == NetRecord.zone_id)
            .order_by(NetZone.name, NetRecord.name, NetRecord.type, NetRecord.id)
        )
        return {
            row.id: {
                "Zone": zone,
                "Name": row.name,
                "Typ": row.type,
                "Wert": row.value,
                "TTL": _text(row.ttl),
                "Aktiv": "ja" if row.active else "nein",
                "Prüfen": "ja" if row.checked else "nein",
                "Notiz": row.note,
            }
            for row, zone in ctx.db.execute(_where(query, NetRecord.id, ids)).all()
        }

    def key_of(self, values: Values) -> Hashable:
        value = " ".join(values["Wert"].split())
        return values["Zone"], values["Name"].lower(), values["Typ"], value

    def title_of(self, values: Values) -> str:
        return f"{values['Typ']} {values['Name']} ({values['Zone']})"

    def clean(self, ctx: Context, column: str, text: str) -> str:
        if column == "Zone":
            name = zone_name(text)
            found = ctx.find(ZONES, name) if name else None
            row = ctx.db.get(NetZone, found) if found is not None else None
            if row is None:
                raise RowError(f"Die Zone „{text[:80]}“ gibt es nicht.")
            return row.name
        if column == "TTL":
            return number(text, 0, TTL_MAX, column) if text else ""
        if column in ("Aktiv", "Prüfen"):
            return yes_no(text, column)
        if column == "Notiz":
            return line(text, 300, "Die Notiz")
        if column == "Name":
            return text.lower()
        return text.upper() if column == "Typ" else text

    def prepare(self, ctx: Context, item: Item) -> None:
        zone, name = merged(item)["Zone"], item.values.get("Name", "")
        if name.endswith("."):
            # Voller Name mit Punkt am Ende, wie in Zonendateien
            relative = relative_record_name(name, zone)
            if relative is None:
                raise RowError(f"„{name[:80]}“ liegt nicht in der Zone {zone}.")
            item.values["Name"] = relative
        if item.before is not None and zone != item.before["Zone"]:
            raise RowError("Ein Eintrag bleibt in seiner Zone. Leg ihn in der anderen neu an.")

    def save_one(self, ctx: Context, item: Item) -> int:
        values = merged(item)
        body = dns.RecordIn(
            name=values["Name"],
            type=values["Typ"],
            value=values["Wert"],
            ttl=_int(values.get("TTL", "")),
            active=values.get("Aktiv", "ja") == "ja",
            checked=values.get("Prüfen", "ja") == "ja",
            note=values.get("Notiz", ""),
        )
        ip = ips._ip(ctx.request)
        if item.id is None:
            zone_id = ctx.find(ZONES, values["Zone"])
            zone = dns._zone(ctx.db, zone_id or 0, lock=True)
            return dns.add_record(ctx.db, ctx.user, zone, body, ip).id
        return dns.change_record(ctx.db, ctx.user, item.id, body, ip)[0].id


class AreaTable(Table):
    """Interne Netze: lesen mit jedem Recht „Netz“, importieren nur, wer einen Bereich pflegt"""

    readers = READERS
    writers = READERS

    def may_import(self, ctx: Context) -> bool:
        return super().may_import(ctx) and access_of(ctx.db, ctx.user).any


class Vlans(AreaTable):
    key = "vlans"
    title = "VLANs"
    prefix = "V"
    columns = (
        Column("Nummer", "1 bis 4094, je Standort nur einmal", required=True),
        Column("Name", "", required=True),
        Column("Standort", "Name wie unter „Standorte“; leer: überall"),
        AREA,
        NOTE,
    )

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        sites = site_names(ctx.db)
        areas = access_of(ctx.db, ctx.user).areas
        query = select(NetVlan).order_by(NetVlan.number, NetVlan.id)
        return {
            row.id: {
                "Nummer": str(row.number),
                "Name": row.name,
                "Standort": sites.get(row.site_id or 0, ""),
                "Bereich": areas.get(row.area_id or 0, ""),
                "Notiz": row.note,
            }
            for row in ctx.db.scalars(_where(query, NetVlan.id, ids))
        }

    def in_scope(self, ctx: Context, scope: Scope) -> set[int] | None:
        if scope.all:
            return None
        query = select(NetVlan.id)
        if scope.area_id is not None:
            query = query.where(NetVlan.area_id == scope.area_id)
        if scope.site_id is not None:
            query = query.where(NetVlan.site_id == scope.site_id)
        return set(ctx.db.scalars(query))

    def key_of(self, values: Values) -> Hashable:
        return values["Nummer"], values.get("Standort", "")

    def title_of(self, values: Values) -> str:
        return f"VLAN {values['Nummer']} {values.get('Name', '')}".strip()

    def clean(self, ctx: Context, column: str, text: str) -> str:
        if column == "Nummer":
            return number(text, 1, VLAN_MAX, column)
        if column == "Bereich":
            return clean_area(access_for(ctx), text) if text else ""
        if column == "Standort":
            everywhere = text.casefold() in ("", "überall")
            return "" if everywhere else site_name(ctx, text)
        return note(text, 2000) if column == "Notiz" else line(text, 120, column)

    def prepare(self, ctx: Context, item: Item) -> None:
        default_choices(ctx, access_for(ctx), item)

    def save_one(self, ctx: Context, item: Item) -> int:
        values = merged(item)
        current = ctx.db.get(NetVlan, item.id) if item.id is not None else None
        body = vlan_api.VlanIn(
            number=int(values["Nummer"]),
            name=values["Name"],
            note=values.get("Notiz", ""),
            area_id=area_id_of(access_for(ctx), item, current),
            site_id=_site_id(ctx, item, current),
            department_id=department_of(ctx, current),
        )
        if item.id is None:
            return vlan_api.create_vlan(ctx.request, body, ctx.user, ctx.db)["id"]
        vlan_api.change_vlan(ctx.request, item.id, body, ctx.user, ctx.db)
        return item.id


class Parents(AreaTable):
    key = "uebergeordnete-netze"
    title = "Übergeordnete Netze"
    prefix = "U"
    columns = (
        Column(PARENT, "mit Präfix, z. B. 10.0.0.0/16; gliedert die Netze darin", required=True),
        Column("Name", "", required=True),
        Column("Standort", "Name wie unter „Standorte“"),
        AREA,
        NOTE,
    )

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        sites = site_names(ctx.db)
        areas = access_of(ctx.db, ctx.user).areas
        rows = ctx.db.scalars(_where(select(NetParent), NetParent.id, ids)).all()
        return {
            row.id: {
                PARENT: row.cidr,
                "Name": row.name,
                "Standort": sites.get(row.site_id or 0, ""),
                "Bereich": areas.get(row.area_id or 0, ""),
                "Notiz": row.note,
            }
            for row in sorted(rows, key=lambda row: ips._sort_key(row.cidr.split("/")[0]))
        }

    def in_scope(self, ctx: Context, scope: Scope) -> set[int] | None:
        if scope.all:
            return None
        query = select(NetParent.id)
        if scope.area_id is not None:
            query = query.where(NetParent.area_id == scope.area_id)
        if scope.site_id is not None:
            query = query.where(NetParent.site_id == scope.site_id)
        return set(ctx.db.scalars(query))

    def key_of(self, values: Values) -> Hashable:
        return values[PARENT]

    def title_of(self, values: Values) -> str:
        return f"{values[PARENT]} {values.get('Name', '')}".strip()

    def clean(self, ctx: Context, column: str, text: str) -> str:
        if column == PARENT:
            return str(parent_api.parent_network(text))
        if column == "Bereich":
            return clean_area(access_for(ctx), text) if text else ""
        if column == "Standort":
            return site_name(ctx, text) if text else ""
        return note(text, 2000) if column == "Notiz" else line(text, 120, column)

    def prepare(self, ctx: Context, item: Item) -> None:
        default_choices(ctx, access_for(ctx), item)

    def save_one(self, ctx: Context, item: Item) -> int:
        values = merged(item)
        current = ctx.db.get(NetParent, item.id) if item.id is not None else None
        body = parent_api.ParentIn(
            cidr=values[PARENT],
            name=values["Name"],
            note=values.get("Notiz", ""),
            area_id=area_id_of(access_for(ctx), item, current),
            site_id=_site_id(ctx, item, current),
            department_id=department_of(ctx, current),
        )
        if item.id is None:
            return parent_api.create_parent(ctx.request, body, ctx.user, ctx.db)["id"]
        parent_api.change_parent(ctx.request, item.id, body, ctx.user, ctx.db)
        return item.id


class Subnets(AreaTable):
    key = "netze"
    title = "Interne Netze"
    prefix = "N"
    columns = (
        Column("Netz", "mit Präfix, z. B. 10.0.0.0/24", required=True),
        Column("Name", "", required=True),
        Column("VLAN", "Nummer; fehlt es am Standort noch, wird es angelegt"),
        Column("DHCP von", "erste Adresse"),
        Column("DHCP bis", "letzte Adresse"),
        Column("Standort", "Name wie unter „Standorte“"),
        AREA,
        NOTE,
    )

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        sites = site_names(ctx.db)
        areas = access_of(ctx.db, ctx.user).areas
        vlans = {key: nr for key, nr in ctx.db.execute(select(NetVlan.id, NetVlan.number)).all()}
        rows = ctx.db.scalars(_where(select(NetSubnet), NetSubnet.id, ids)).all()
        return {
            row.id: {
                "Netz": row.cidr,
                "Name": row.name,
                "VLAN": _text(vlans.get(row.vlan_id or 0)),
                "DHCP von": row.dhcp_from,
                "DHCP bis": row.dhcp_to,
                "Standort": sites.get(row.site_id or 0, ""),
                "Bereich": areas.get(row.area_id or 0, ""),
                "Notiz": row.note,
            }
            for row in sorted(rows, key=lambda row: ips._sort_key(row.cidr.split("/")[0]))
        }

    def in_scope(self, ctx: Context, scope: Scope) -> set[int] | None:
        if scope.all:
            return None
        query = select(NetSubnet.id)
        if scope.area_id is not None:
            query = query.where(NetSubnet.area_id == scope.area_id)
        if scope.site_id is not None:
            query = query.where(NetSubnet.site_id == scope.site_id)
        return set(ctx.db.scalars(query))

    def key_of(self, values: Values) -> Hashable:
        return values["Netz"]

    def title_of(self, values: Values) -> str:
        return f"{values['Netz']} {values.get('Name', '')}".strip()

    def clean(self, ctx: Context, column: str, text: str) -> str:
        if column == "Netz":
            return str(parse_block(text, "Das Netz"))
        if column == "VLAN":
            return number(text, 1, VLAN_MAX, column) if text else ""
        if column in ("DHCP von", "DHCP bis"):
            return str(parse_address(text)) if text else ""
        if column == "Bereich":
            return clean_area(access_for(ctx), text) if text else ""
        if column == "Standort":
            return site_name(ctx, text) if text else ""
        return note(text, 2000) if column == "Notiz" else line(text, 120, column)

    def prepare(self, ctx: Context, item: Item) -> None:
        default_choices(ctx, access_for(ctx), item)
        # Kommt das VLAN aus einer eigenen Zeile, gehört sie dazu. Ohne sie entstünde es noch
        # einmal am Netz, ohne seinen Namen
        values = merged(item)
        wanted, site = _int(values.get("VLAN", "")), values.get("Standort", "")
        if wanted is None or not {"VLAN", "Standort"} & item.values.keys():
            return
        sites = site_names(ctx.db)
        for vlan_id, site_id in ctx.db.execute(
            select(NetVlan.id, NetVlan.site_id).where(NetVlan.number == wanted)
        ):
            row = ctx.written.get((VLANS.key, vlan_id))
            if row and (site_id is None or not site or sites.get(site_id) == site):
                ctx.needs.add(row)

    def save_one(self, ctx: Context, item: Item) -> int:
        values = merged(item)
        current = ctx.db.get(NetSubnet, item.id) if item.id is not None else None
        area_id = area_id_of(access_for(ctx), item, current)
        site_id = _site_id(ctx, item, current)
        numbers = Numbers(ctx.db, ctx.user)
        wanted = _int(values.get("VLAN", ""))
        vlan = ctx.db.get(NetVlan, current.vlan_id) if current and current.vlan_id else None
        keep = vlan and vlan.number == wanted and same_place(vlan.site_id, site_id)
        vlan_id = (
            vlan.id
            if vlan and keep
            else numbers.get(wanted, site_id, area_id, department_of(ctx, None))
        )
        if numbers.added and ctx.departments and department_of(ctx, None) is None:
            raise ChoiceMissingError(area=False, department=True)
        subnets._audit_vlans(ctx.db, ctx.user, ips._ip(ctx.request), numbers)
        body = subnets.SubnetIn(
            cidr=values["Netz"],
            name=values["Name"],
            vlan_id=vlan_id,
            dhcp_from=values.get("DHCP von", ""),
            dhcp_to=values.get("DHCP bis", ""),
            note=values.get("Notiz", ""),
            area_id=area_id,
            site_id=site_id,
            department_id=department_of(ctx, current),
        )
        entry_id = item.id
        if entry_id is None:
            entry_id = subnets.create_subnet(ctx.request, body, ctx.user, ctx.db)["id"]
        else:
            subnets.change_subnet(ctx.request, entry_id, body, ctx.user, ctx.db)
        for row in numbers.added:
            # Für die Vorschau: Das VLAN entsteht mit
            text = vlan_text(row)
            ctx.cache.setdefault("vlan_neu", {})[entry_id] = (
                text if text.startswith("VLAN ") else f"VLAN {text}"
            )
        return entry_id


def access_for(ctx: Context) -> NetAccess:
    """Bereiche der Person, zum Nachschlagen; geprüft wird beim Speichern jeder Zeile"""
    found = ctx.cache.get("bereiche")
    if found is None:
        found = ctx.cache["bereiche"] = access_of(ctx.db, ctx.user)
    return cast("NetAccess", found)


def _site_id(
    ctx: Context, item: Item, current: NetSubnet | NetParent | NetVlan | NetIpBlock | None
) -> int | None:
    if "Standort" not in item.values:
        return current.site_id if current else None
    site = item.values["Standort"]
    return unique(site_names(ctx.db).items(), site, "Den Standort") if site else None


def site_name(ctx: Context, text: str) -> str:
    """„Standort, Stadt“ oder nur der Standort, wenn es ihn einmal gibt"""
    sites = site_names(ctx.db)
    clean = line(text, 300)
    full = [name for name in sites.values() if name.casefold() == clean.casefold()]
    if len(full) == 1:
        return full[0]
    short = [(key, name.rsplit(", ", 1)[0]) for key, name in sites.items()]
    return sites[unique(short, clean, "Den Standort")]


class Hosts(AreaTable):
    key = "ip-adressen"
    title = "IP-Adressen (intern)"
    prefix = "A"
    columns = (
        Column("Adresse", "z. B. 10.0.0.10; das Netz dazu muss es geben", required=True),
        Column("Netz", "nur zum Nachlesen", info=True),
        Column("Name", "", required=True),
        Column("Zweck", "frei wählbar, z. B. Verwaltung oder Backup"),
        *DEVICE_COLUMNS,
        Column(
            MANAGEMENT,
            "ja: Über diese Adresse wird das Gerät verwaltet, höchstens eine je Gerät",
            keep_empty=True,
        ),
        Column("Art", "vergeben, Gateway oder reserviert", keep_empty=True),
        NOTE,
    )

    def __init__(self) -> None:
        self.kinds = subnets.KIND_TEXT

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        query = select(NetHost, NetSubnet.cidr).join(NetSubnet, NetSubnet.id == NetHost.subnet_id)
        rows = ctx.db.execute(_where(query, NetHost.id, ids)).all()
        devices = device_refs(ctx.db, ctx.user, [row for row, _ in rows])
        return {
            row.id: {
                "Adresse": row.address,
                "Netz": cidr,
                "Name": row.name,
                "Zweck": row.purpose,
                DEVICE: device.name if (device := devices.get(row.id)) else "",
                PORT: device.port if device else "",
                MANAGEMENT: ("ja" if device.management else "nein") if device else "",
                "Art": self.kinds.get(row.kind, row.kind),
                "Notiz": row.note,
            }
            for row, cidr in sorted(rows, key=lambda found: ips._sort_key(found[0].address))
        }

    def in_scope(self, ctx: Context, scope: Scope) -> set[int] | None:
        nets = SUBNETS.in_scope(ctx, scope)
        if nets is None:
            return None
        return set(ctx.db.scalars(select(NetHost.id).where(NetHost.subnet_id.in_(nets))))

    def key_of(self, values: Values) -> Hashable:
        return values["Adresse"]

    def title_of(self, values: Values) -> str:
        return f"{values['Adresse']} {values.get('Name', '')}".strip()

    def clean(self, ctx: Context, column: str, text: str) -> str:
        if column == "Adresse":
            return str(parse_address(text))
        if column == "Art":
            return choice(text, self.kinds, column)
        if column in (DEVICE, PORT):
            return _clean_link(ctx, column, text)
        if column == MANAGEMENT:
            return _clean_management(ctx, text)
        if column == "Zweck":
            return line(text, PURPOSE_MAX, column)
        return note(text, 1000) if column == "Notiz" else line(text, 120, column)

    def _subnet(self, ctx: Context, address: str) -> int:
        """Das Netz, in dem die Adresse liegt; Netze überschneiden sich nie"""
        found = ctx.cache.get("netze")
        if found is None:
            found = ctx.cache["netze"] = subnets.net_index(ctx.db, public=False)
        span = found.of(ipaddress.ip_address(address))
        if span is None or span.subnet_id is None:
            if above := found.parent_of(ipaddress.ip_address(address)):
                raise RowError(
                    f"Liegt direkt im übergeordneten Netz {above}, und das nimmt keine Adressen "
                    "auf. Leg darin ein Netz für sie an."
                )
            raise RowError("Für diese Adresse ist kein Netz eingetragen.")
        if row := ctx.written.get((SUBNETS.key, span.subnet_id)):
            ctx.needs.add(row)
        return int(span.subnet_id)

    def prepare(self, ctx: Context, item: Item) -> None:
        if item.id is None:
            self._subnet(ctx, item.values["Adresse"])
        _prepare_link(ctx, item)
        # Ohne Gerät ist die Angabe leer, nicht „nein“
        if not merged(item).get(DEVICE):
            item.values.pop(MANAGEMENT, None)
            if item.before and item.before[MANAGEMENT]:
                item.values[MANAGEMENT] = ""
        elif item.id is None:
            item.values.setdefault(MANAGEMENT, "nein")

    def save_one(self, ctx: Context, item: Item) -> int:
        values = merged(item)
        current = ctx.db.get(NetHost, item.id) if item.id is not None else None
        inventory = ctx.user.has_any_role(*subnets.INVENTORY_ROLES)
        body = subnets.HostIn.model_validate(
            {
                "address": values["Adresse"],
                "name": values["Name"],
                "kind": key_for(values.get("Art") or "vergeben", self.kinds),
                # Ohne Recht im IT-Bestand bleibt die Verknüpfung von selbst
                "hardware_id": current.hardware_id if current and inventory else None,
                "purpose": values.get("Zweck", ""),
                "note": values.get("Notiz", ""),
                **_link_ids(ctx, values),
            }
        )
        host_id = item.id
        if host_id is None:
            net = self._subnet(ctx, values["Adresse"])
            host_id = subnets.create_host(ctx.request, net, body, ctx.user, ctx.db)["id"]
        elif item.values.keys() - {MANAGEMENT}:
            subnets.update_host(ctx.request, host_id, body, ctx.user, ctx.db)
        if body.rack_device_id is not None:
            self._manage(ctx, host_id, body, values.get(MANAGEMENT) == "ja")
        return host_id

    def _manage(self, ctx: Context, host_id: int, body: subnets.HostIn, wanted: bool) -> None:
        """Verwaltungsadresse eines Geräts: Das ändert nur, wer das Gerät pflegt"""
        device_id = body.rack_device_id or 0
        if wanted:
            chosen = ctx.cache.setdefault("verwaltung", {})
            if chosen.setdefault(device_id, host_id) != host_id:
                raise RowError("Das Gerät hat in dieser Datei schon eine Verwaltungsadresse.")
        ctx.db.expire_all()
        if (ctx.db.get_one(RackDevice, device_id).host_id == host_id) == wanted:
            return
        before = ctx.db.get_one(RackDevice, device_id).host_id
        if wanted and before is not None:
            # Für die Vorschau: Das Gerät hat schon eine andere
            old = ctx.db.get_one(NetHost, before).address
            ctx.cache.setdefault("ersetzt", {})[host_id] = old
        link = device_addresses.AddressLink(port_id=body.rack_port_id, management=wanted)
        device_addresses.link_address(
            ctx.request, device_id, "intern", host_id, link, ctx.user, ctx.db
        )


def _clean_management(ctx: Context, text: str) -> str:
    wanted = yes_no(text, MANAGEMENT)
    if wanted == "ja" and not may_read_racks(ctx.user):
        raise RowError(f"Für die Spalte „{MANAGEMENT}“ fehlt dir das Recht „Racks & Kabel“.")
    return wanted


RECORDS = Records()
VLANS = Vlans()
PARENTS = Parents()
SUBNETS = Subnets()
HOSTS = Hosts()


class Blocks(Table):
    key = "oeffentliche-bloecke"
    title = "Öffentliche IP-Blöcke"
    prefix = "B"
    readers = READERS
    writers = (Role.NETZ_EDITOR,)
    scoped = False
    columns = (
        Column("Block", "mit Präfix, z. B. 192.0.2.0/28", required=True),
        Column("Bezeichnung"),
        Column("Anbieter"),
        Column("Standort", "Name wie unter „Standorte“; leer: keiner"),
        NOTE,
    )

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        rows = ctx.db.scalars(_where(select(NetIpBlock), NetIpBlock.id, ids)).all()
        sites = site_names(ctx.db)
        return {
            row.id: {
                "Block": row.cidr,
                "Bezeichnung": row.label,
                "Anbieter": row.provider,
                "Standort": sites.get(row.site_id or 0, ""),
                "Notiz": row.note,
            }
            for row in sorted(rows, key=lambda row: ips._sort_key(row.cidr.split("/")[0]))
        }

    def key_of(self, values: Values) -> Hashable:
        return values["Block"]

    def title_of(self, values: Values) -> str:
        return f"{values['Block']} {values.get('Bezeichnung', '')}".strip()

    def clean(self, ctx: Context, column: str, text: str) -> str:
        if column == "Block":
            return str(parse_block(text))
        if column == "Standort":
            return site_name(ctx, text) if text else ""
        return note(text, 2000) if column == "Notiz" else line(text, 120, column)

    def prepare(self, ctx: Context, item: Item) -> None:
        need_department(ctx, item)

    def save_one(self, ctx: Context, item: Item) -> int:
        values = merged(item)
        current = ctx.db.get(NetIpBlock, item.id) if item.id is not None else None
        body = ips.BlockIn(
            cidr=values["Block"],
            label=values.get("Bezeichnung", ""),
            provider=values.get("Anbieter", ""),
            contract_id=current.contract_id if current else None,
            site_id=_site_id(ctx, item, current),
            department_id=department_of(ctx, current),
            note=values.get("Notiz", ""),
        )
        if item.id is None:
            return ips.add_block(ctx.request, body, ctx.user, ctx.db)["id"]
        ips.change_block(ctx.request, item.id, body, ctx.user, ctx.db)
        return item.id


BLOCKS = Blocks()


class Addresses(Table):
    key = "oeffentliche-ips"
    title = "Öffentliche IP-Adressen"
    prefix = "O"
    readers = READERS
    writers = (Role.NETZ_EDITOR,)
    scoped = False
    columns = (
        Column("Adresse", "z. B. 192.0.2.10; den Block dazu muss es geben", required=True),
        Column("Zweck", ", ".join(PURPOSE_TEXT.values()), required=True),
        Column("Dienst"),
        Column("Ziel intern"),
        *DEVICE_COLUMNS,
        NOTE,
    )

    def load(self, ctx: Context, ids: Collection[int] | None) -> dict[int, Values]:
        rows = ctx.db.scalars(_where(select(NetIpAddress), NetIpAddress.id, ids)).all()
        devices = device_refs(ctx.db, ctx.user, rows)
        return {
            row.id: {
                "Adresse": row.address,
                "Zweck": PURPOSE_TEXT.get(row.purpose, row.purpose),
                "Dienst": row.service,
                "Ziel intern": row.target,
                DEVICE: device.name if (device := devices.get(row.id)) else "",
                PORT: device.port if device else "",
                "Notiz": row.note,
            }
            for row in sorted(rows, key=lambda row: ips._sort_key(row.address))
        }

    def key_of(self, values: Values) -> Hashable:
        return values["Adresse"]

    def title_of(self, values: Values) -> str:
        return f"{values['Adresse']} {values.get('Dienst', '')}".strip()

    def clean(self, ctx: Context, column: str, text: str) -> str:
        if column == "Adresse":
            return str(parse_address(text))
        if column == "Zweck":
            return choice(text, PURPOSE_TEXT, column)
        if column == "Notiz":
            return note(text, 1000)
        if column in (DEVICE, PORT):
            return _clean_link(ctx, column, text)
        return line(text, 120 if column == "Dienst" else 200, column)

    def prepare(self, ctx: Context, item: Item) -> None:
        _prepare_link(ctx, item)
        if "Adresse" not in item.values:
            return
        _, block = ips._place(ctx.db, item.values["Adresse"])
        if row := ctx.written.get((BLOCKS.key, block.id)):
            ctx.needs.add(row)

    def save_one(self, ctx: Context, item: Item) -> int:
        values = merged(item)
        current = ctx.db.get(NetIpAddress, item.id) if item.id is not None else None
        body = ips.AddressIn.model_validate(
            {
                "address": values["Adresse"],
                "purpose": key_for(values["Zweck"], PURPOSE_TEXT),
                "service": values.get("Dienst", ""),
                "target": values.get("Ziel intern", ""),
                "software_id": current.software_id if current else None,
                "note": values.get("Notiz", ""),
                **_link_ids(ctx, values),
            }
        )
        if item.id is None:
            return ips.create_address(ctx.request, body, ctx.user, ctx.db)["id"]
        ips.update_address(ctx.request, item.id, body, ctx.user, ctx.db)
        return item.id


PUBLIC = Addresses()
NETZ_TABLES: tuple[Table, ...] = (
    ZONES,
    RECORDS,
    VLANS,
    PARENTS,
    SUBNETS,
    HOSTS,
    BLOCKS,
    PUBLIC,
)
