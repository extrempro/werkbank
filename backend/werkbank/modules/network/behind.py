"""Welches Gerät hinter einer Adresse oder einem DNS-Eintrag steht, für Listen und Blätter.

Ein DNS-Eintrag kennt kein Gerät: Es ergibt sich über die Adresse, auf die er am Ende zeigt, und
die Verknüpfung dort. Geraten wird nie. Heißt genau ein Gerät wie die eingetragene Adresse, ohne
verknüpft zu sein, ist das nur ein Vorschlag. Namen und Orte der Geräte sieht, wer „Racks & Kabel“
bzw. den IT-Bestand lesen darf; alle anderen sehen, dass eines verknüpft ist.
"""

import ipaddress
import re
from collections.abc import Collection, Iterable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Literal

from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import InventoryHardware, InventoryRoom, InventoryWorkplace
from werkbank.modules.inventory.places import room_spots
from werkbank.modules.network.device_links import device_refs, may_read_racks
from werkbank.modules.network.models import (
    NetHost,
    NetIpAddress,
    NetIpBlock,
    NetRecord,
    NetSubnet,
    NetZone,
)
from werkbank.modules.network.service import address_from_reverse, fqdn_of
from werkbank.modules.racks.activity import passive_ids
from werkbank.modules.racks.models import KINDS, Rack, RackDevice
from werkbank.modules.racks.room_names import room_title, shown_name

if TYPE_CHECKING:
    from werkbank.modules.network.used_hosts import SharedAddresses

INVENTORY_ROLES = (Role.INVENTORY_READER, Role.INVENTORY_EDITOR)
ADDRESS_TYPES = ("A", "AAAA")
# So vielen Verweisen hintereinander folgt die Anzeige, auch im Kreis
DEPTH_MAX = 8
_IPV4 = re.compile(r"(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?![\w/]|\.\d)")

# Verknüpft, verknüpft ohne Leserecht, eingetragen ohne Gerät, nicht eingetragen, fremde Adresse
State = Literal["geraet", "verdeckt", "ohne", "frei", "fremd"]
Source = Literal["rack", "bestand"]


class DeviceGroup(BaseModel):
    """Stack oder HA-Cluster, zu dem ein Gerät gehört (racks/bundles.py)"""

    kind: Literal["stack", "cluster"]
    name: str
    # Die Adresse gehört allen gemeinsam, nicht nur diesem Gerät; None: Die Person darf nicht
    # sehen, woran das zu erkennen ist
    shared: bool | None = False


class BehindDevice(BaseModel):
    source: Source
    id: int
    name: str
    # Rack: Schlüssel der Art für das Symbol; IT-Bestand: Name der Art
    kind: str
    kind_text: str
    model: str
    # z. B. „Serverraum · Rack A1“, leer: unbekannt
    place: str
    link: str
    port: str = ""
    # Verwaltungsadresse des Geräts
    management: bool = False
    group: DeviceGroup | None = None


class BehindStep(BaseModel):
    """Station auf dem Weg vom Eintrag zum Gerät"""

    label: str
    text: str
    link: str | None = None


class BehindOut(BaseModel):
    # Adresse, an der das Gerät hängt
    address: str
    way: list[BehindStep]
    state: State
    device: BehindDevice | None = None
    # Name, unter dem die Adresse eingetragen ist
    entry: str = ""
    # Nur bei internen Adressen: Kennung zum Verknüpfen
    host_id: int | None = None
    # Genau ein Gerät heißt so, ist aber nicht verknüpft
    hint: BehindDevice | None = None
    can_link: bool = False
    # Zeigt ein Name auf mehrere Adressen: weitere Geräte daran
    more: int = 0


Row = NetHost | NetIpAddress


@dataclass
class Trace:
    """Wohin eine Adresse führt, noch ohne die Angaben zum Gerät"""

    address: str
    way: list[BehindStep]
    row: Row | None = None
    # Die Adresse liegt in einem eigenen Netz oder Block
    ours: bool = False

    def after(self, *steps: BehindStep) -> Trace:
        return Trace(self.address, [*steps, *self.way], self.row, self.ours)


def _linked(row: Row | None) -> bool:
    if row is None:
        return False
    return row.rack_device_id is not None or (
        isinstance(row, NetHost) and row.hardware_id is not None
    )


def _plain_address(value: str) -> str | None:
    try:
        return str(ipaddress.ip_address(value.strip()))
    except ValueError:
        return None


def target_address(text: str) -> str | None:
    """Interne Adresse aus dem frei geschriebenen „Ziel intern“, nur wenn genau eine dasteht"""
    if (whole := _plain_address(text)) is not None:
        return whole
    found = {address for part in _IPV4.findall(text) if (address := _plain_address(part))}
    return found.pop() if len(found) == 1 else None


def _candidates(value: str, zone: str) -> list[str]:
    """Mögliche volle Namen eines Ziels; wie `nameCandidates` in der Oberfläche"""
    name = value.strip().lower()
    if name == "@":
        return [zone]
    if name.endswith("."):
        return [name.removesuffix(".")]
    relative = f"{name}.{zone}"
    return [name, relative] if "." in name else [relative]


@dataclass
class Addresses:
    """Alle eingetragenen Adressen und die eigenen Netze"""

    hosts: dict[str, NetHost]
    public: dict[str, NetIpAddress]
    subnets: dict[int, NetSubnet]
    nets: list[ipaddress.IPv4Network | ipaddress.IPv6Network]
    ours: dict[str, bool] = field(default_factory=dict)

    @classmethod
    def load(cls, db: Session) -> Addresses:
        subnets = {row.id: row for row in db.scalars(select(NetSubnet))}
        blocks = db.scalars(select(NetIpBlock.cidr))
        return cls(
            hosts={row.address: row for row in db.scalars(select(NetHost))},
            public={row.address: row for row in db.scalars(select(NetIpAddress))},
            subnets=subnets,
            nets=[
                ipaddress.ip_network(cidr)
                for cidr in (*(row.cidr for row in subnets.values()), *blocks)
            ],
        )

    def is_ours(self, address: str) -> bool:
        if address not in self.ours:
            found = ipaddress.ip_address(address)
            self.ours[address] = any(
                net.version == found.version and found in net for net in self.nets
            )
        return self.ours[address]

    def inside(self, address: str) -> Trace:
        """Interne oder nicht eingetragene Adresse"""
        host = self.hosts.get(address)
        if host is None:
            ours = self.is_ours(address)
            label = "nicht eingetragen" if ours else ""
            return Trace(address, [BehindStep(label=label, text=address)], ours=ours)
        net = self.subnets.get(host.subnet_id)
        step = BehindStep(
            label=f"{net.name}, {net.cidr}" if net else "",
            text=address,
            link=f"/bestand/netz/netze/{host.subnet_id}?auswahl={address}",
        )
        return Trace(address, [step], host, ours=True)

    def trace(self, address: str) -> Trace:
        """Eine öffentliche Adresse führt weiter zu ihrem Ziel im eigenen Netz. Ist dort kein
        Gerät verknüpft, zählt das Gerät an der öffentlichen Adresse selbst."""
        item = self.public.get(address)
        if item is None:
            return self.inside(address)
        step = BehindStep(
            label="öffentliche IP", text=address, link=f"/bestand/netz/ips?auswahl=ip-{item.id}"
        )
        target = target_address(item.target)
        if target is not None and target not in self.public:
            inner = self.inside(target)
            if inner.row is not None and (_linked(inner.row) or not _linked(item)):
                return inner.after(step)
        return Trace(address, [step], item, ours=True)


@dataclass
class Names:
    """Aktive Einträge aller Zonen, denen ein Verweis folgen kann"""

    addresses: dict[str, list[str]] = field(default_factory=dict)
    aliases: dict[str, tuple[str, str]] = field(default_factory=dict)

    @classmethod
    def load(cls, db: Session) -> Names:
        names = cls()
        rows = db.execute(
            select(NetRecord.name, NetRecord.type, NetRecord.value, NetZone.name)
            .join(NetZone, NetZone.id == NetRecord.zone_id)
            .where(NetRecord.active.is_(True), NetRecord.type.in_((*ADDRESS_TYPES, "CNAME")))
            .order_by(NetRecord.type, NetRecord.id)
        )
        for name, type_name, value, zone in rows:
            full = fqdn_of(name, zone).lower()
            if type_name == "CNAME":
                names.aliases.setdefault(full, (value, zone))
            elif (address := _plain_address(value)) is not None:
                names.addresses.setdefault(full, []).append(address)
        return names

    def resolve(self, value: str, zone: str, depth: int = 0) -> tuple[list[str], list[str]] | None:
        """(Namen auf dem Weg, Adressen am Ende); None, wenn die Werkbank den Namen nicht führt"""
        if depth >= DEPTH_MAX:
            return None
        for name in _candidates(value, zone):
            if name in self.addresses:
                return [name], self.addresses[name]
            if name in self.aliases and (found := self.resolve(*self.aliases[name], depth + 1)):
                return [name, *found[0]], found[1]
        return None


def _record_traces(
    record: NetRecord, zone: str, names: Names, addresses: Addresses
) -> list[Trace] | None:
    """None: Der Eintrag zeigt auf keine Adresse, die die Werkbank kennt"""
    if record.type in ADDRESS_TYPES:
        address = _plain_address(record.value)
        return None if address is None else [addresses.trace(address)]
    if record.type == "PTR":
        # Der Name des Eintrags ist die Adresse
        address = address_from_reverse(fqdn_of(record.name, zone).lower())
        return None if address is None else [addresses.trace(address)]
    if record.type not in ("CNAME", "MX"):
        return None
    parts = record.value.split()
    found = names.resolve(parts[-1], zone) if parts else None
    if found is None:
        return None
    labels = ["Mailserver" if record.type == "MX" else "Name", *["Name"] * len(found[0])]
    steps = [
        BehindStep(label=label, text=name) for label, name in zip(labels, found[0], strict=False)
    ]
    return [addresses.trace(address).after(*steps) for address in found[1]]


# --- Angaben zu den Geräten -------------------------------------------------------------------


def _groups(db: Session, rows: Collection[RackDevice]) -> dict[int, DeviceGroup]:
    from werkbank.modules.racks.bundles import FIREWALL, bundles

    if not any(row.stack_id is not None or row.kind == FIREWALL for row in rows):
        return {}
    return {key: DeviceGroup(kind=one.kind, name=one.name) for key, one in bundles(db).items()}


def _rack_devices(db: Session, rows: Collection[RackDevice]) -> dict[int, BehindDevice]:
    groups = _groups(db, rows)
    racks = {
        rack_id: f"{shown_name(room, kind)} · Rack {name}"
        for rack_id, name, room, kind in db.execute(
            select(Rack.id, Rack.name, InventoryRoom.name, InventoryRoom.kind)
            .join(InventoryRoom, InventoryRoom.id == Rack.room_id)
            .where(Rack.id.in_({row.rack_id for row in rows}))
        )
    }
    rooms = {
        room_id: room_title(shown_name(name, kind))
        for room_id, name, kind in db.execute(
            select(InventoryRoom.id, InventoryRoom.name, InventoryRoom.kind).where(
                InventoryRoom.id.in_({row.room_id for row in rows})
            )
        )
    }
    return {
        row.id: BehindDevice(
            source="rack",
            id=row.id,
            name=row.name,
            kind=row.kind,
            kind_text=KINDS.get(row.kind, row.kind),
            model=row.model,
            place=racks.get(row.rack_id or 0) or rooms.get(row.room_id or 0) or "nicht eingebaut",
            link=f"/bestand/racks/geraete/{row.id}",
            group=groups.get(row.id),
        )
        for row in rows
    }


def with_shared(device: BehindDevice, shared: bool | None) -> BehindDevice:
    group = device.group and device.group.model_copy(update={"shared": shared})
    return device.model_copy(update={"group": group})


def _hardware(db: Session, rows: Collection[InventoryHardware]) -> dict[int, BehindDevice]:
    """Ort ist der Raum, auch über den Arbeitsplatz; nie, wem das Gerät zugeordnet ist"""
    if not rows:
        return {}
    spots = room_spots(db)
    desks = {
        desk_id: room_id
        for desk_id, room_id in db.execute(
            select(InventoryWorkplace.id, InventoryWorkplace.room_id).where(
                InventoryWorkplace.id.in_({row.workplace_id for row in rows})
            )
        )
    }
    out = {}
    for row in rows:
        spot = spots.get(row.room_id or desks.get(row.workplace_id or 0) or 0)
        out[row.id] = BehindDevice(
            source="bestand",
            id=row.id,
            name=row.hostname or row.name,
            kind=row.kind_name or "",
            kind_text=row.kind_name or "",
            model=row.name if row.hostname else "",
            place=f"{spot.room} · {spot.floor}" if spot else "",
            link=f"/bestand/hardware/{row.id}",
        )
    return out


def _suggestions(db: Session, user: CurrentUser, names: Collection[str]) -> dict[str, BehindDevice]:
    """Kleingeschriebener Name → das einzige sichtbare Gerät, das genau so heißt"""
    found: dict[str, list[BehindDevice]] = {}
    twins: set[int] = set()
    if not names:
        return {}
    if may_read_racks(user):
        racks = list(db.scalars(select(RackDevice).where(func.lower(RackDevice.name).in_(names))))
        passive = passive_ids(db, [row.id for row in racks])
        racks = [row for row in racks if row.id not in passive]
        # Dasselbe Gerät steht oft auch im IT-Bestand; es zählt einmal
        twins = {row.hardware_id for row in racks if row.hardware_id is not None}
        for device in _rack_devices(db, racks).values():
            found.setdefault(device.name.lower(), []).append(device)
    if user.has_any_role(*INVENTORY_ROLES):
        shown = func.lower(
            func.coalesce(func.nullif(InventoryHardware.hostname, ""), InventoryHardware.name)
        )
        rows = db.scalars(
            select(InventoryHardware).where(InventoryHardware.status == "aktiv", shown.in_(names))
        )
        for device in _hardware(db, [row for row in rows if row.id not in twins]).values():
            found.setdefault(device.name.lower(), []).append(device)
    return {name: devices[0] for name, devices in found.items() if len(devices) == 1}


def _may_hint(row: Row | None) -> bool:
    return isinstance(row, NetHost) and not _linked(row) and row.kind != "reserviert"


class Devices:
    """Geräte zu einer Menge von Adressen, auf einmal gelesen"""

    def __init__(self, db: Session, user: CurrentUser, rows: Iterable[Row | None]) -> None:
        # areas.py baut auf ips.py auf, und das auf diesem Modul
        from werkbank.modules.network.areas import access_of

        self._db, self._user = db, user
        self._sharing: SharedAddresses | None = None
        # Interne und öffentliche Adressen zählen ihre Kennungen getrennt
        hosts = {row.id: row for row in rows if isinstance(row, NetHost)}
        public = {row.id: row for row in rows if isinstance(row, NetIpAddress)}
        self._refs = {
            **{("host", key): ref for key, ref in device_refs(db, user, hosts.values()).items()},
            **{("ip", key): ref for key, ref in device_refs(db, user, public.values()).items()},
        }
        self._racks = _rack_devices(
            db,
            list(
                db.scalars(
                    select(RackDevice).where(
                        RackDevice.id.in_({ref.id for ref in self._refs.values()})
                    )
                )
            ),
        )
        self._hardware: dict[int, BehindDevice] = {}
        if user.has_any_role(*INVENTORY_ROLES):
            wanted = {row.hardware_id for row in hosts.values() if row.hardware_id is not None}
            found = db.scalars(select(InventoryHardware).where(InventoryHardware.id.in_(wanted)))
            self._hardware = _hardware(db, list(found))
        unlinked = {row.name.lower() for row in hosts.values() if _may_hint(row)}
        self._hints = _suggestions(db, user, unlinked)
        access = access_of(db, user) if self._hints else None
        self._editable = {
            subnet_id
            for subnet_id, area_id in db.execute(
                select(NetSubnet.id, NetSubnet.area_id).where(
                    NetSubnet.id.in_({row.subnet_id for row in hosts.values()})
                )
            )
            if access is not None and access.may_edit(area_id)
        }

    def device(self, row: Row | None) -> BehindDevice | None:
        """Das Rack-Gerät geht vor: Dort hängt die Adresse am Anschluss"""
        if row is None:
            return None
        ref = self._refs.get(("host" if isinstance(row, NetHost) else "ip", row.id))
        if ref is not None and ref.id in self._racks:
            found = self._racks[ref.id]
            if found.group is not None:
                found = with_shared(found, self._shared(row.address, found))
            return found.model_copy(update={"port": ref.port, "management": ref.management})
        return self._hardware.get(row.hardware_id or 0) if isinstance(row, NetHost) else None

    def _shared(self, address: str, device: BehindDevice) -> bool | None:
        """Beim Stack hängt die gemeinsame Adresse am Master, beim Cluster sagt es die FortiGate"""
        from werkbank.modules.network.used_hosts import SharedAddresses

        if self._sharing is None:
            self._sharing = SharedAddresses.load(self._db, self._user)
        return self._sharing.holds(address, device.id)

    def hint(self, row: Row | None) -> BehindDevice | None:
        if not isinstance(row, NetHost) or not _may_hint(row):
            return None
        return self._hints.get(row.name.lower())

    def out(self, trace: Trace) -> BehindOut:
        row = trace.row
        device = self.device(row)
        hint = self.hint(row)
        host = row if isinstance(row, NetHost) else None
        state: State = "fremd"
        if device is not None:
            state = "geraet"
        elif _linked(row):
            state = "verdeckt"
        elif row is not None:
            state = "ohne"
        elif trace.ours:
            state = "frei"
        return BehindOut(
            address=trace.address,
            way=trace.way,
            state=state,
            device=device,
            entry=host.name if host else row.service if isinstance(row, NetIpAddress) else "",
            host_id=host.id if host else None,
            hint=hint,
            can_link=hint is not None and host is not None and host.subnet_id in self._editable,
        )


def _merge(found: list[BehindOut]) -> BehindOut:
    """Mehrere Adressen eines Namens (auch IPv4 und IPv6): die erste mit Gerät, und wie viele
    andere Geräte es noch gibt"""
    first = next((one for one in found if one.device is not None), found[0])
    others = {(one.device.source, one.device.id) for one in found if one.device is not None}
    return first.model_copy(update={"more": max(len(others) - 1, 0)})


def behind_hosts(
    db: Session, user: CurrentUser, hosts: Collection[NetHost]
) -> dict[int, BehindOut]:
    devices = Devices(db, user, hosts)
    return {host.id: devices.out(Trace(host.address, [], host, ours=True)) for host in hosts}


def behind_public(
    db: Session, user: CurrentUser, items: Collection[NetIpAddress]
) -> dict[int, BehindOut]:
    addresses = Addresses.load(db)
    traces = {item.id: addresses.trace(item.address) for item in items}
    devices = Devices(db, user, [trace.row for trace in traces.values()])
    return {
        # Die öffentliche Adresse selbst steht schon in der Zeile
        key: devices.out(Trace(trace.address, trace.way[1:], trace.row, trace.ours))
        for key, trace in traces.items()
    }


def behind_records(
    db: Session, user: CurrentUser, zone: NetZone, records: Collection[NetRecord]
) -> dict[int, BehindOut]:
    """Nur Einträge, die über die Werkbank zu einer Adresse führen"""
    addresses = Addresses.load(db)
    names = Names.load(db)
    traces = {
        record.id: found
        for record in records
        if (found := _record_traces(record, zone.name, names, addresses))
    }
    devices = Devices(db, user, [trace.row for found in traces.values() for trace in found])
    return {key: _merge([devices.out(one) for one in found]) for key, found in traces.items()}


def suggested(
    db: Session, user: CurrentUser, hosts: Collection[NetHost]
) -> dict[int, BehindDevice]:
    """Kennung der Adresse → Gerät mit genau diesem Namen, für „Verknüpfen“"""
    devices = Devices(db, user, hosts)
    return {host.id: hint for host in hosts if (hint := devices.hint(host)) is not None}


def device_cells(behind: BehindOut | None) -> list[str | None]:
    """Spalten „Gerät“, „Geräteart“ und „Ort“ im Excel-Export"""
    if behind is None or behind.device is None:
        hidden = behind is not None and behind.state == "verdeckt"
        return ["(kein Zugriff)" if hidden else None, None, None]
    device = behind.device
    name = device.name
    if device.group is not None:
        kind = "Stack" if device.group.kind == "stack" else "Cluster"
        name = f"{name} ({kind} {device.group.name})"
    return [name, device.kind_text or None, device.place or None]
