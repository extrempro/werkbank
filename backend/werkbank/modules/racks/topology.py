"""Netzplan: Switches, Router und Firewalls mit ihren Verbindungen (spec.md 8d).

Verbindungen kommen aus zwei Quellen: aus eingetragenen Kabeln, durch Patchfelder und feste
Leitungen hindurch, und aus den Nachbarn, die ein Switch selbst meldet (neighbor_readings.py).
Meldet er an einem Anschluss etwas anderes, als eingetragen ist, zeigt der Plan das Gelesene und
nennt beides. Geändert wird hier nichts.
"""

import re
from collections import defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import datetime
from functools import cached_property
from typing import Any, Literal

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import InventoryFloor, InventoryHardware
from werkbank.modules.monitoring.fortigate.models import FgDevice
from werkbank.modules.monitoring.zabbix.inventory import norm_serial
from werkbank.modules.racks import topology_graph as graphs
from werkbank.modules.racks.access_point_list import uplinks
from werkbank.modules.racks.cables import PATCH, PortRef, port_refs
from werkbank.modules.racks.common import NETZ_ROLES, RoomRef, _name_order, room_refs
from werkbank.modules.racks.models import (
    Rack,
    RackDevice,
    RackPort,
    RackPortGroup,
    RackStack,
)
from werkbank.modules.racks.neighbor_models import RackNeighborReading
from werkbank.modules.racks.neighbor_readings import CARRIES
from werkbank.modules.racks.plan_models import PlanPlace
from werkbank.modules.racks.port_vlans import WITH_VLANS, stored
from werkbank.modules.racks.supply import POWER
from werkbank.modules.racks.vlan_compare import Vlans, own_ports
from werkbank.modules.racks.vlan_links import visible_for
from werkbank.modules.racks.vlan_match import OwnPort, ReadPort, match_ports, members_of
from werkbank.modules.racks.vlan_models import (
    ZABBIX,
    RackVlanPortLink,
    RackVlanReading,
    RackVlanSource,
)
from werkbank.modules.racks.vlan_readings import FRESH_FOR

NODES = (WITH_VLANS, graphs.ROUTER, graphs.FIREWALL)
# So heißen Anschlüsse: „24“, „1/1/3“, „port24“. Alles andere kann Freitext sein
_PORT_NAME = re.compile(r"[A-Za-z]{0,24}[ -]?\d[\d/.:]*")
# „sw-1.example.com“: Rechnername mit Domain, kein Raum „1.OG“ und keine IP-Adresse
_HOST_NAME = re.compile(r"(?=[^.]*[a-z])([a-z0-9_-]+)(\.[a-z0-9-]+)+")

# eingetragen: nur Kabel; gelesen: nur gemeldet; beide: passt zusammen; unbestaetigt: Kabel, aber
# der Switch meldet dort niemanden; anders: gemeldet wird etwas anderes als eingetragen
Status = Literal["eingetragen", "gelesen", "beide", "unbestaetigt", "anders"]
IssueKind = Literal["anders", "unbekannt", "einseitig"]
RANK: tuple[Status, ...] = ("anders", "unbestaetigt", "gelesen", "eingetragen", "beide")


# --- Ausgabe ----------------------------------------------------------------------------------


class PlugOut(BaseModel):
    """Ein Paar Anschlüsse einer Verbindung, als Text"""

    a: str
    b: str
    status: Status


class LinkOut(BaseModel):
    id: int
    # Näher an der Firewall
    a: int
    b: int
    # Beide gleich weit von der Firewall, z. B. zwei Verteiler untereinander
    across: bool
    plugs: list[PlugOut]
    status: Status
    # Nummern der VLANs an den Anschlüssen; nur mit „Netz“
    vlans: list[int]
    all_vlans: bool


class IssueOut(BaseModel):
    """Zu klären: gemeldet wird etwas anderes als eingetragen, ein unbekanntes Gerät oder eins, das
    selbst nichts davon weiß (einseitig)"""

    kind: IssueKind
    unit_id: int
    device_id: int
    port: str
    # Was dort laut Kabel steckt; leer: nichts eingetragen
    entered: str
    # Was der Switch dort meldet; der Name eines unbekannten Geräts nur mit Recht im Monitoring
    found: str


class UnitOut(BaseModel):
    """Gerät im Plan; ein Stack trägt seine Nummer mit Minus, damit sich beide nie gleichen"""

    id: int
    name: str
    kind: str
    model: str
    # Seite, die sich öffnen lässt: das Gerät selbst, beim Stack sein Master
    device_id: int
    # Mitglieder eines Stacks, sonst 0
    members: int
    room: RoomRef | None
    # Lage der Etage im Haus, z. B. -1 für den Keller; None: ohne Raum
    level: int | None
    core: bool
    # Schritte bis zur Firewall; None: keine Verbindung bekannt
    depth: int | None
    # Verbindungen nach oben, wichtigste zuerst
    up: list[int]
    # Geräte ohne Netz, wenn dieses ausfällt
    lost: list[int]
    access_points: int
    # Weitere Rack-Geräte, die per Kabel hier stecken
    devices: int
    # Telefone und PCs, die sich am Switch melden; None: nicht gelesen
    end_devices: int | None
    read_at: datetime | None


class VlanRef(BaseModel):
    number: int
    name: str


class TopologyOut(BaseModel):
    units: list[UnitOut]
    links: list[LinkOut]
    issues: list[IssueOut]
    vlans: list[VlanRef]
    # Mindestens ein Switch hat seine Nachbarn gemeldet
    has_readings: bool
    # Gemeldete Nachbarn von Switches, die zu keinem Rack-Gerät gehören
    unplaced: int


# --- Geräte -----------------------------------------------------------------------------------


@dataclass
class _Unit:
    id: int
    name: str
    kind: str
    devices: list[RackDevice]
    main: RackDevice
    room_id: int | None
    serials: set[str] = field(default_factory=set)


def _units(db: Session) -> dict[int, _Unit]:
    out: dict[int, _Unit] = {}
    stacks = {row.id: row.name for row in db.scalars(select(RackStack))}
    rows = db.execute(
        select(RackDevice, Rack.room_id, InventoryHardware.serial)
        .outerjoin(Rack, Rack.id == RackDevice.rack_id)
        .outerjoin(InventoryHardware, InventoryHardware.id == RackDevice.hardware_id)
        .where(RackDevice.kind.in_(NODES))
        # Beim Stack zählt der Master, sonst das erste Mitglied
        .order_by(RackDevice.stack_master.desc(), RackDevice.stack_no, RackDevice.id)
    ).all()
    for device, room_id, serial in rows:
        stack = stacks.get(device.stack_id or 0)
        key = device.id if stack is None else -(device.stack_id or 0)
        unit = out.get(key)
        if unit is None:
            name = device.name if stack is None else stack
            unit = out[key] = _Unit(key, name, device.kind, [], device, room_id)
        unit.devices.append(device)
        if own := norm_serial(serial if device.hardware_id is not None else device.serial):
            unit.serials.add(own)
    return out


# --- Verbindungen aus Kabeln ------------------------------------------------------------------


@dataclass(frozen=True)
class _End:
    unit: int
    # Kennung des Anschlusses in der Werkbank; None: nur aus der Quelle bekannt
    port_id: int | None
    port: str


@dataclass
class _Plug:
    a: _End
    b: _End
    status: Status


@dataclass
class _Cabled:
    """Was laut Kabeln wohin führt"""

    plugs: list[_Plug] = field(default_factory=list)
    # Anschluss → Bezeichnung des anderen Endes
    far: dict[int, str] = field(default_factory=dict)
    # Anschluss → Gerät im Plan am anderen Ende
    far_unit: dict[int, int] = field(default_factory=dict)
    devices: dict[int, set[int]] = field(default_factory=lambda: defaultdict(set))
    points: dict[int, int] = field(default_factory=lambda: defaultdict(int))


def _cabled(db: Session, unit_of: dict[int, int]) -> _Cabled:
    out = _Cabled()
    own = {
        ref.id: ref
        for ref in port_refs(
            db,
            RackDevice.kind.in_(NODES),
            RackPortGroup.kind != POWER,
            RackPort.cable_id.is_not(None),
        )
        if ref.device_id in unit_of
    }
    places = set(db.scalars(select(PlanPlace.port_id).where(PlanPlace.port_id.is_not(None))))
    ends = uplinks(db, set(own) | {port_id for port_id in places if port_id is not None})
    for port_id, far in ends.items():
        if port_id in places:
            if (unit := unit_of.get(far.device_id)) is not None:
                out.points[unit] += 1
            continue
        near = own.get(port_id)
        if near is None:
            continue
        unit = unit_of[near.device_id]
        out.far[port_id] = far.title
        other = unit_of.get(far.device_id)
        if other is None:
            if far.device_kind != PATCH:
                out.devices[unit].add(far.device_id)
            continue
        out.far_unit[port_id] = other
        # Jede Verbindung kommt von beiden Enden, sie zählt einmal
        if other != unit and port_id < far.id:
            out.plugs.append(_Plug(_end(unit, near), _end(other, far), "eingetragen"))
    return out


def _end(unit: int, ref: PortRef) -> _End:
    return _End(unit, ref.id, ref.name)


# --- Gemeldete Nachbarn -----------------------------------------------------------------------


@dataclass
class _Reported:
    """Der gültige Stand eines Geräts, seine Anschlüsse schon zugeordnet"""

    unit: _Unit
    row: RackNeighborReading
    # Name des Anschlusses in der Quelle → Anschluss in der Werkbank
    ports: dict[str, OwnPort]

    @cached_property
    def port_ids(self) -> dict[str, str]:
        """Kennung eines Anschlusses → sein Name"""
        rows = (self.row.data or {}).get("ports") or []
        return {port_id: name for name, port_id in reversed(rows) if port_id}

    @cached_property
    def numbered(self) -> bool:
        """Kennungen und Namen unterscheiden sich"""
        return any(port_id != name for port_id, name in self.port_ids.items())

    def end(self, name: str) -> _End:
        port = self.ports.get(name)
        return _End(self.unit.id, port.id if port else None, name)

    def device(self, name: str) -> int:
        port = self.ports.get(name)
        return port.device_id if port else self.unit.main.id


def _names(row: RackNeighborReading) -> list[str]:
    """Alle Anschlüsse, die der Stand nennt, je einmal"""
    data = row.data or {}
    found = [str(port[0]) for port in data.get("ports") or []]
    return list(dict.fromkeys([*found, *(item["port"] for item in data.get("neighbors") or [])]))


def _reported(
    db: Session, units: dict[int, _Unit], unit_of: dict[int, int], now: datetime
) -> tuple[list[_Reported], int]:
    """Gültige Stände und wie viele davon zu keinem Rack-Gerät gehören"""
    rows = {
        (row.kind, row.key): row
        for row in db.scalars(select(RackNeighborReading))
        if row.read_at is not None and now - row.read_at <= FRESH_FOR
    }
    if not rows:
        return [], 0
    ports = own_ports(db, set(unit_of))
    by_hand: dict[int, dict[str, int]] = defaultdict(dict)
    for link in db.scalars(select(RackVlanPortLink)):
        by_hand[link.source_id][link.read_port] = link.port_id
    out = []
    # Zu welchem Gerät ein Stand gehört, sagt die Verknüpfung „VLANs lesen aus“
    for source, kind, key in db.execute(
        select(RackVlanSource, RackVlanReading.kind, RackVlanReading.key)
        .join(RackVlanReading, RackVlanReading.id == RackVlanSource.reading_id)
        .order_by(RackVlanSource.id)
    ).all():
        unit = units.get(
            -source.stack_id if source.stack_id else unit_of.get(source.device_id or 0, 0)
        )
        row = rows.pop((kind, key), None)
        if unit is None or row is None:
            continue
        group = [
            device for device in unit.devices if source.stack_id or device.id == source.device_id
        ]
        reads = [ReadPort(name) for name in _names(row)]
        members = {
            device.stack_no: device.id
            for device in group
            if device.stack_no is not None and (source.stack_id or members_of(reads) > 1)
        }
        own = [port for device in group for port in ports[device.id]]
        known = {port.id: port for port in own}
        pairs = match_ports(reads, own, members, by_hand[source.id]).pairs
        out.append(_Reported(unit, row, {read.name: known[pid] for pid, read in pairs.items()}))
    return out, len(rows)


def _full(name: str) -> str:
    return name.strip().casefold()


def _host(name: str) -> str:
    """Name ohne Domain; leer, wenn keine dran ist"""
    found = _HOST_NAME.fullmatch(_full(name))
    return found[1] if found else ""


class _Lookup:
    """Findet zu einem gemeldeten Nachbarn das Gerät: über die Kennung, sonst über den Namen,
    beides nur, wenn es genau eins gibt."""

    def __init__(self, db: Session, units: dict[int, _Unit], reported: list[_Reported]) -> None:
        self.chassis: dict[str, set[int]] = defaultdict(set)
        self.names: dict[str, set[int]] = defaultdict(set)
        self.hosts: dict[str, set[int]] = defaultdict(set)
        for unit in units.values():
            for name in (unit.name, *(device.name for device in unit.devices)):
                self._add(name, unit.id)
        serials = {serial: unit.id for unit in units.values() for serial in unit.serials}
        for name, runtime in db.execute(select(FgDevice.name, FgDevice.runtime)).all():
            known = runtime or {}
            found = serials.get(norm_serial(str(known.get("serial") or "")))
            if found is not None:
                for own_name in (name, str(known.get("hostname") or name)):
                    self._add(own_name, found)
        for item in reported:
            own = (item.row.data or {}).get("self") or {}
            if own.get("chassis"):
                self.chassis[own["chassis"]].add(item.unit.id)
            if own.get("name"):
                self._add(own["name"], item.unit.id)

    def _add(self, name: str, unit: int) -> None:
        self.names[_full(name)].add(unit)
        if host := _host(name):
            self.hosts[host].add(unit)

    def find(self, neighbor: dict[str, Any]) -> int | None:
        found = self.chassis.get(neighbor["chassis"]) if neighbor["chassis"] else None
        if not found and neighbor["name"]:
            # Die Domain darf auf einer Seite fehlen, aber nicht eine andere sein
            name = neighbor["name"]
            found = (
                self.names.get(_full(name))
                or self.names.get(_host(name))
                or self.hosts.get(_full(name))
            )
        return next(iter(found)) if found and len(found) == 1 else None


@dataclass
class _Read:
    plugs: list[_Plug] = field(default_factory=list)
    issues: list[IssueOut] = field(default_factory=list)
    points: dict[int, int] = field(default_factory=lambda: defaultdict(int))
    # Anschlüsse, an denen etwas anderes gemeldet wird als eingetragen
    wrong: set[int] = field(default_factory=set)
    # Anschlüsse, deren Kabel ein Switch bestätigt
    right: set[int] = field(default_factory=set)
    # Anschlüsse, an denen sich jemand meldet, den die Werkbank nicht zuordnen kann
    unsure: set[int] = field(default_factory=set)


def _far_end(neighbor: dict[str, Any], other: int, reads: list[_Reported], free: bool) -> _End:
    """Anschluss am anderen Ende. Das Gegenüber nennt ihn mit seiner Kennung; meldet es selbst
    auch, steht dort, wie der Anschluss heißt. `free`: Die Person darf auch Freitext sehen."""
    said = [neighbor["port_id"], neighbor["port_desc"]]
    if said[0].isdigit() or ":" in said[0]:
        # Manche Switches nennen als Kennung nur eine laufende Nummer oder eine MAC-Adresse
        said.reverse()
    for item in reads:
        if name := item.port_ids.get(neighbor["port_id"]):
            return item.end(name)
        # Kennt das Gegenüber seine Kennungen, ist eine laufende Nummer kein Name: 55 kann A1 sein
        for name in said:
            if name in item.ports and not (item.numbered and name == neighbor["port_id"]):
                return item.end(name)
    shown = (text for text in said if text and (free or _PORT_NAME.fullmatch(text)))
    return _End(other, None, next(shown, ""))


def _denied(item: _Reported, reads: list[_Reported], named: dict[int, set[int]]) -> bool:
    """Das Gegenüber hat seitdem alle seine Nachbarn gemeldet, dieses Gerät ist nicht dabei"""
    since = item.row.read_at
    return bool(reads) and all(
        read.row.kind == ZABBIX
        and read.row.complete
        and since is not None
        and read.row.read_at is not None
        and read.row.read_at >= since
        and item.unit.id not in named[read.unit.id]
        for read in reads
    )


def _once(found: dict[int, list[_Plug]]) -> list[_Plug]:
    """Verbindungen zwischen zwei Geräten, je Gerät, das sie meldet. Nennen beide Enden dasselbe
    Kabel verschieden, stünde es doppelt da: Dann gilt, wer mehr gemeldet hat."""
    merged = list({id(plug): plug for plugs in found.values() for plug in plugs}.values())
    best = max(found.values(), key=lambda rows: (len(rows), sum(p.status == "beide" for p in rows)))
    return merged if len(merged) == len(best) else best


def _read(
    reported: list[_Reported],
    lookup: _Lookup,
    cabled: _Cabled,
    units: dict[int, _Unit],
    sees: Callable[[RackNeighborReading], bool],
) -> _Read:
    out = _Read()
    by_unit: dict[int, list[_Reported]] = defaultdict(list)
    for item in reported:
        by_unit[item.unit.id].append(item)
    named: dict[int, set[int]] = defaultdict(set)
    for item in reported:
        for neighbor in (item.row.data or {}).get("neighbors") or []:
            if (known := lookup.find(neighbor)) is not None:
                named[item.unit.id].add(known)
    pairs: dict[frozenset[tuple[int, str]], _Plug] = {}
    said: dict[frozenset[int], dict[int, list[_Plug]]] = defaultdict(lambda: defaultdict(list))
    for item in reported:
        for neighbor in (item.row.data or {}).get("neighbors") or []:
            near = item.end(neighbor["port"])
            caps = set(neighbor["caps"])
            if "wlan" in caps:
                out.points[item.unit.id] += 1
                continue
            other = lookup.find(neighbor)
            entered = cabled.far.get(near.port_id or 0, "")
            if other is None:
                out.unsure.add(near.port_id or 0)
                # Steckt dort laut Kabel ein Gerät aus dem Rack, ist es bekannt
                if caps & CARRIES and not entered:
                    name = neighbor["name"] or neighbor["chassis"]
                    found = name if sees(item.row) else ""
                    out.issues.append(_issue("unbekannt", item, near, "", found))
                continue
            if other == item.unit.id:
                continue
            far = _far_end(neighbor, other, by_unit[other], sees(item.row))
            status: Status = "gelesen"
            if near.port_id is not None and entered:
                fits = cabled.far_unit.get(near.port_id) == other
                status = "beide" if fits else "anders"
                (out.right if fits else out.wrong).add(near.port_id)
                if not fits:
                    text = ", ".join(filter(None, (units[other].name, far.port)))
                    out.issues.append(_issue("anders", item, near, entered, text))
            elif _denied(item, by_unit[other], named):
                out.issues.append(_issue("einseitig", item, near, "", units[other].name))
            key = frozenset({(near.unit, near.port), (far.unit, far.port)})
            plug = pairs.setdefault(key, _Plug(near, far, status))
            if plug.status == "gelesen":
                plug.status = status
            said[frozenset({near.unit, other})][near.unit].append(plug)
    out.plugs = [plug for found in said.values() for plug in _once(found)]
    return out


def _issue(kind: IssueKind, item: _Reported, near: _End, entered: str, found: str) -> IssueOut:
    return IssueOut(
        kind=kind,
        unit_id=item.unit.id,
        device_id=item.device(near.port),
        port=near.port,
        entered=entered,
        found=found,
    )


def _plugs(cabled: _Cabled, read: _Read, reported: list[_Reported]) -> list[_Plug]:
    """Gemeldetes und Kabel zusammen. Ein bestätigtes Kabel steht einmal da, ein widerlegtes
    nur noch als Hinweis."""
    complete = {port.id for item in reported if item.row.complete for port in item.ports.values()}
    out = [plug for plug in read.plugs if plug.status != "beide"]
    for plug in cabled.plugs:
        ports = {plug.a.port_id or 0, plug.b.port_id or 0}
        if ports & read.right:
            out.append(_Plug(plug.a, plug.b, "beide"))
        elif not ports & read.wrong:
            silent = bool(ports & complete) and not ports & read.unsure
            out.append(_Plug(plug.a, plug.b, "unbestaetigt" if silent else "eingetragen"))
    return out


# --- VLANs ------------------------------------------------------------------------------------


class _PortVlans:
    """Eingetragene VLANs an den Anschlüssen der Verbindungen"""

    def __init__(self, db: Session, plugs: Iterable[_Plug], allowed: bool) -> None:
        ids = {end.port_id for plug in plugs for end in (plug.a, plug.b) if end.port_id is not None}
        self.vlans = Vlans(db) if allowed else None
        self.ports = stored(db, ids) if allowed and ids else {}

    def of(self, plugs: Iterable[_Plug]) -> tuple[list[int], bool]:
        numbers: set[int] = set()
        everything = False
        for plug in plugs:
            for end in (plug.a, plug.b):
                item = self.ports.get(end.port_id or 0)
                if item is None or self.vlans is None:
                    continue
                everything |= item.everything
                rows = self.vlans.rows
                ids = {*item.tagged, item.untagged or 0}
                numbers |= {rows[vlan_id].number for vlan_id in ids if vlan_id in rows}
        return sorted(numbers), everything

    def refs(self, links: Iterable[LinkOut]) -> list[VlanRef]:
        """Auswahl: VLANs, die auf mindestens einer Verbindung liegen. Heißt eine Nummer je
        Standort anders, stehen alle Namen da."""
        if self.vlans is None:
            return []
        rows = list(links)
        used = {number for link in rows for number in link.vlans}
        whole = any(link.all_vlans for link in rows)
        names: dict[int, list[str]] = defaultdict(list)
        for vlan in sorted(self.vlans.rows.values(), key=lambda vlan: (vlan.number, vlan.id)):
            if (whole or vlan.number in used) and vlan.name not in names[vlan.number]:
                names[vlan.number].append(vlan.name)
        return [
            VlanRef(number=number, name=" / ".join(texts))
            for number, texts in names.items()
            if texts
        ]


# --- Zusammen ---------------------------------------------------------------------------------


def _links(graph: graphs.Graph, plugs: list[_Plug], vlans: _PortVlans) -> list[LinkOut]:
    """Alle Kabel zwischen denselben zwei Geräten sind eine Verbindung"""
    groups: dict[tuple[int, int], list[_Plug]] = defaultdict(list)
    for plug in plugs:
        pair = (plug.a.unit, plug.b.unit)
        low, high = sorted(pair, key=lambda unit: (graph.depth.get(unit, 0), -unit))
        turned = plug if pair == (low, high) else _Plug(plug.b, plug.a, plug.status)
        groups[low, high].append(turned)
    out = []
    for number, ((a, b), rows) in enumerate(sorted(groups.items()), start=1):
        numbers, everything = vlans.of(rows)
        out.append(
            LinkOut(
                id=number,
                a=a,
                b=b,
                across=graph.depth.get(a) == graph.depth.get(b),
                plugs=[PlugOut(a=row.a.port, b=row.b.port, status=row.status) for row in rows],
                status=min((row.status for row in rows), key=RANK.index),
                vlans=numbers,
                all_vlans=everything,
            )
        )
    return out


def topology(db: Session, user: CurrentUser, now: datetime) -> TopologyOut:
    units = _units(db)
    unit_of = {device.id: unit.id for unit in units.values() for device in unit.devices}
    cabled = _cabled(db, unit_of)
    reported, unplaced = _reported(db, units, unit_of, now)
    visible = visible_for(db, user)
    read = _read(reported, _Lookup(db, units, reported), cabled, units, visible.sees)
    plugs = _plugs(cabled, read, reported)
    graph = graphs.build(
        {unit.id: unit.kind for unit in units.values()},
        {(plug.a.unit, plug.b.unit) for plug in plugs},
    )
    vlans = _PortVlans(db, plugs, user.has_any_role(*NETZ_ROLES))
    links = _links(graph, plugs, vlans)
    by_pair = {frozenset({link.a, link.b}): link.id for link in links}
    rooms = room_refs(db)
    floors = select(InventoryFloor.id, InventoryFloor.position)
    levels = {floor: position for floor, position in db.execute(floors)}
    ends: dict[int, int] = defaultdict(int)
    read_at: dict[int, datetime] = {}
    for item in reported:
        ends[item.unit.id] += int((item.row.data or {}).get("omitted") or 0)
        if item.row.read_at is not None:
            read_at[item.unit.id] = max(
                item.row.read_at, read_at.get(item.unit.id, item.row.read_at)
            )
    rows = [
        UnitOut(
            id=unit.id,
            name=unit.name,
            kind=unit.kind,
            model=unit.main.model,
            device_id=unit.main.id,
            members=len(unit.devices) if unit.id < 0 else 0,
            room=(room := rooms.get(unit.room_id or 0)),
            level=levels.get(room.floor_id) if room else None,
            core=unit.id in graph.cores,
            depth=graph.depth.get(unit.id),
            up=[by_pair[frozenset({unit.id, other})] for other in graph.above(unit.id)],
            lost=sorted(graph.lost(unit.id)),
            # Gemeldet und verkabelt sind oft dieselben: Die größere Zahl zählt
            access_points=max(cabled.points[unit.id], read.points[unit.id]),
            devices=len(cabled.devices[unit.id]),
            end_devices=ends.get(unit.id) if unit.id in read_at else None,
            read_at=read_at.get(unit.id),
        )
        for unit in units.values()
    ]
    order = {room_id: place for place, room_id in enumerate(rooms)}
    rows.sort(
        key=lambda row: (
            order.get(row.room.id, 0) if row.room else len(order),
            _name_order(row.name),
        )
    )
    return TopologyOut(
        units=rows,
        links=links,
        issues=read.issues,
        vlans=vlans.refs(links),
        has_readings=bool(reported),
        unplaced=unplaced,
    )
