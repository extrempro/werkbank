"""Statistik im IT-Bestand, Reiter „Planung“: drei Fragen, die keine Liste beantwortet.

- Welches Netz läuft voll? Aus dem Verlauf der Adressen: eingetragene minus freigegebene.
- Wo passt es hin? Größter freier Platz am Stück und freie Anschlüsse je Raum.
- Was fällt aus? Geräte ohne zweiten Stromweg je USV, Access Points je Switch.
"""

import ipaddress
from collections import Counter, defaultdict
from datetime import datetime, timedelta

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.inventory.overview_parts import Scope
from werkbank.modules.network.ips import usable
from werkbank.modules.network.models import NetHost, NetIpHistory, NetSubnet
from werkbank.modules.network.subnets import Dhcp, NetIndex, free_count
from werkbank.modules.racks import supply
from werkbank.modules.racks.access_point_view import access_points_out
from werkbank.modules.racks.common import RoomRef, device_rooms, room_refs
from werkbank.modules.racks.models import Rack, RackDevice, device_room
from werkbank.modules.racks.places import largest_gap
from werkbank.modules.racks.port_use import SWITCH, port_use
from werkbank.modules.racks.way_ends import uplinks

# So weit schaut „neu in 6 Monaten“ zurück, und so viel Verlauf braucht eine Aussage
WINDOW_DAYS = 182
MIN_DAYS = 90
MONTH_DAYS = 30.4
HORIZON_MONTHS = 24
# So viele an einem Tag trägt niemand einzeln ein: Übernahme oder Liste, kein Wachstum
BULK_PER_DAY = 20
TOP = 10
NAMES = 3


class FillRow(BaseModel):
    id: int
    name: str
    cidr: str
    free: int
    plus: int
    # Volle Monate, bis keine Adresse mehr frei ist; 0: schon jetzt
    months: int


class FillOut(BaseModel):
    # Voll in höchstens zwei Jahren, das nächste zuerst
    rows: list[FillRow]
    # Reichen länger
    later: int
    # Noch zu wenig Verlauf
    early: int


class RoomSpace(BaseModel):
    id: int
    name: str
    place: str
    # Rack mit dem größten Platz
    rack: str
    gap: float
    free: int
    poe: int


class OutageRow(BaseModel):
    id: int
    name: str
    place: str
    # Die ersten, der Rest als Zahl
    names: list[str]
    count: int


class OutageOut(BaseModel):
    # Gibt es überhaupt eine USV?
    has_ups: bool
    ups: list[OutageRow]
    switches: list[OutageRow]


# --- Netze ------------------------------------------------------------------------------------


def _growth(db: Session, nets: dict[int, NetSubnet], since: datetime) -> dict[int, int]:
    """Je Netz: neue Adressen minus freigegebene seit `since`, ohne DHCP-Bereich und ohne Tage mit
    einer Übernahme."""
    index = NetIndex()
    for row in nets.values():
        index.add(ipaddress.ip_network(row.cidr), "", row.id)
    ranges = {key: Dhcp.of(row) for key, row in nets.items()}
    days: defaultdict[int, Counter[tuple[str, str]]] = defaultdict(Counter)
    for text, at, action in db.execute(
        select(NetIpHistory.address, NetIpHistory.at, NetIpHistory.action).where(
            NetIpHistory.at >= since, NetIpHistory.action.in_(("eingetragen", "freigegeben"))
        )
    ):
        address = ipaddress.ip_address(text)
        span = index.of(address)
        if (
            span is not None
            and span.subnet_id is not None
            and address not in ranges[span.subnet_id]
            # Verlauf von vor dem Anlegen gehört zu einem früheren Netz an dieser Stelle
            and at >= nets[span.subnet_id].created_at
        ):
            days[span.subnet_id][(f"{at:%Y-%m-%d}", action)] += 1
    return {
        subnet_id: sum(
            number if action == "eingetragen" else -number
            for (_, action), number in counts.items()
            if number <= BULK_PER_DAY
        )
        for subnet_id, counts in days.items()
    }


def fill(db: Session, scope: Scope) -> FillOut:
    """Nur IPv4-Netze, in denen Adressen vor allem von Hand vergeben werden."""
    now = now_utc()
    since = now - timedelta(days=WINDOW_DAYS)
    nets = {
        row.id: row
        for row in db.scalars(select(NetSubnet).where(NetSubnet.version == 4))
        if scope.fits(row.site_id, row.area_id)
    }
    hosts: defaultdict[int, list[NetHost]] = defaultdict(list)
    for host in db.scalars(select(NetHost).where(NetHost.subnet_id.in_(nets))):
        hosts[host.subnet_id].append(host)
    growth = _growth(db, nets, since)
    out = FillOut(rows=[], later=0, early=0)
    for key, row in nets.items():
        network = ipaddress.ip_network(row.cidr)
        size, free = usable(network), free_count(network, Dhcp.of(row), hosts[key])
        if size <= 2 or len(hosts[key]) + free <= size / 2:
            continue
        plus, watched = growth.get(key, 0), min(WINDOW_DAYS, (now - row.created_at).days)
        if free > 0 and watched < MIN_DAYS:
            out.early += 1
            continue
        months = int(free * watched / plus / MONTH_DAYS) if plus > 0 else None
        if free == 0:
            months = 0
        if months is None or months > HORIZON_MONTHS:
            out.later += 1
            continue
        out.rows.append(
            FillRow(id=key, name=row.name, cidr=row.cidr, free=free, plus=plus, months=months)
        )
    out.rows.sort(key=lambda one: (one.months, one.name.casefold()))
    return out


# --- Platz ------------------------------------------------------------------------------------


def _place(room: RoomRef | None) -> str:
    return f"{room.name}, {room.site}" if room else ""


def room_space(db: Session, scope: Scope) -> list[RoomSpace]:
    rooms = room_refs(db)
    racks = {row.id: row for row in db.scalars(select(Rack)) if row.room_id in rooms}
    inside: defaultdict[int, list[RackDevice]] = defaultdict(list)
    for device in db.scalars(select(RackDevice).where(RackDevice.rack_id.is_not(None))):
        inside[device.rack_id or 0].append(device)
    out: dict[int, RoomSpace] = {}
    for rack in sorted(racks.values(), key=lambda row: row.name.casefold()):
        room = rooms[rack.room_id]
        if not scope.fits(room.site_id, rack.area_id):
            continue
        gap = largest_gap(rack.units, inside[rack.id])
        known = out.setdefault(
            room.id,
            RoomSpace(
                id=room.id, name=room.name, place=room.site, rack=rack.name, gap=gap, free=0, poe=0
            ),
        )
        if gap > known.gap:
            known.gap, known.rack = gap, rack.name
    use = port_use(db)
    for rack_id, devices in inside.items():
        room_id = racks[rack_id].room_id if rack_id in racks else 0
        for device in devices:
            if device.id in use and room_id in out and scope.cares(device.area_id):
                out[room_id].free += use[device.id].free
                out[room_id].poe += use[device.id].free_poe
    return sorted(out.values(), key=lambda one: (-one.gap, -one.free, one.name.casefold()))


# --- Ausfall ----------------------------------------------------------------------------------


def _row(row_id: int, name: str, place: str, found: list[str]) -> OutageRow:
    names = sorted(found, key=str.casefold)
    return OutageRow(id=row_id, name=name, place=place, names=names[:NAMES], count=len(names))


def _top(rows: list[OutageRow]) -> list[OutageRow]:
    return sorted(rows, key=lambda one: (-one.count, one.name.casefold()))[:TOP]


def _by_ups(db: Session, scope: Scope) -> tuple[bool, list[OutageRow]]:
    """Was laut den Kabeln nur an dieser USV hängt."""
    rooms = device_rooms(db)
    found = [
        (device, room_id)
        for device, room_id in db.execute(
            select(RackDevice, device_room)
            .outerjoin(Rack, Rack.id == RackDevice.rack_id)
            .where(RackDevice.kind == supply.UPS)
        ).all()
        if room_id in rooms and scope.fits(rooms[room_id].site_id, device.area_id)
    ]
    names = dict(db.execute(select(RackDevice.id, RackDevice.name)).all())
    nets = {room_id: supply.net_of_room(db, room_id) for room_id in {room for _, room in found}}
    reaches = {room_id: net.reach() for room_id, net in nets.items()}
    out = []
    for device, room_id in found:
        net, reach = nets[room_id], reaches[room_id]
        loads, _ = net.below(device.id)
        alone = [
            names[one]
            for one in loads
            if one in names and supply.safety(net.inputs(one, reach), device.id) == "nur"
        ]
        if alone:
            out.append(_row(device.id, device.name, _place(rooms[room_id]), alone))
    return bool(found), _top(out)


def _by_switch(db: Session, user: CurrentUser, scope: Scope) -> list[OutageRow]:
    places = [row for row in access_points_out(db, user).places if row.port]
    ends = uplinks(db, {row.port.id for row in places if row.port})
    rooms = device_rooms(db)
    found: defaultdict[int, list[str]] = defaultdict(list)
    switches = {}
    for row in places:
        end = ends.get(row.port.id) if row.port else None
        if end is not None and end.device_kind == SWITCH:
            room = rooms.get(end.room_id or 0)
            if scope.fits(room.site_id if room else None, end.area_id):
                found[end.device_id].append(row.name)
                switches[end.device_id] = (end.device, _place(room))
    return _top([_row(key, *switches[key], names) for key, names in found.items()])


def outages(db: Session, user: CurrentUser, scope: Scope) -> OutageOut:
    has_ups, ups = _by_ups(db, scope)
    return OutageOut(has_ups=has_ups, ups=ups, switches=_by_switch(db, user, scope))
