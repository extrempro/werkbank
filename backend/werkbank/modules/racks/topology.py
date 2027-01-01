"""Netzplan: Switches, Router und Firewalls mit ihren Verbindungen (spec.md 8d).

Verbindungen kommen aus zwei Quellen: aus eingetragenen Kabeln, durch Patchfelder und feste
Leitungen hindurch, und aus den Nachbarn, die ein Switch selbst meldet (neighbor_readings.py).
Meldet er an einem Anschluss etwas anderes, als eingetragen ist, zeigt der Plan das Gelesene und
nennt beides. Geändert wird hier nichts; entschieden wird in topology_decide.py.
"""

import hashlib
import re
from collections import defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import datetime
from functools import cached_property
from typing import Any, Literal

from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from werkbank.core.people import oid_of, user_oids
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import InventoryFloor, InventoryHardware
from werkbank.modules.monitoring.zabbix.inventory import norm_serial
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.racks import topology_graph as graphs
from werkbank.modules.racks.cables import PATCH, PortRef, port_refs
from werkbank.modules.racks.clusters import Clusters, clusters_of, read_members
from werkbank.modules.racks.common import (
    NETZ_ROLES,
    RoomRef,
    _name_order,
    device_rooms,
    rack_access,
)
from werkbank.modules.racks.exits import ExitOut, exits_of
from werkbank.modules.racks.models import (
    KINDS,
    RACK_ONLY,
    Rack,
    RackDevice,
    RackPort,
    RackPortGroup,
    RackStack,
    device_room,
)
from werkbank.modules.racks.neighbor_models import (
    RackNeighborDecision,
    RackNeighborReading,
    RackPlanOffset,
)
from werkbank.modules.racks.neighbor_readings import CARRIES
from werkbank.modules.racks.plan_models import PlanPlace
from werkbank.modules.racks.port_vlans import WITH_VLANS, stored
from werkbank.modules.racks.supply import POWER
from werkbank.modules.racks.tunnels import TunnelOut, Tunnels, read_tunnels, sees_tunnels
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
from werkbank.modules.racks.way_ends import uplinks

NODES = (WITH_VLANS, graphs.ROUTER, graphs.FIREWALL)
GATES = (graphs.ROUTER, graphs.FIREWALL)
# So heißen Anschlüsse: „24“, „1/1/3“, „port24“. Alles andere kann Freitext sein
_PORT_NAME = re.compile(r"[A-Za-z]{0,24}[ -]?\d[\d/.:]*")
# „sw-1.example.com“: Rechnername mit Domain, kein Raum „1.OG“ und keine IP-Adresse
_HOST_NAME = re.compile(r"(?=[^.]*[a-z])([a-z0-9_-]+)(\.[a-z0-9-]+)+")

# eingetragen: nur Kabel; gelesen: nur gemeldet; beide: passt zusammen; unbestaetigt: Kabel, aber
# der Switch meldet dort niemanden; anders: gemeldet wird etwas anderes als eingetragen
Status = Literal["eingetragen", "gelesen", "beide", "unbestaetigt", "anders"]
IssueKind = Literal["anders", "unbekannt", "einseitig", "entfernt"]
# Entscheidung: Die Leitung zwischen zwei Standorten ist direkt
DIRECT = "direkt"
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


class KeptOut(BaseModel):
    """Bewusst so gelassen; `direct`: als direkte Leitung zwischen zwei Standorten bestätigt"""

    direct: bool = False
    reason: str
    by: str
    by_oid: str | None
    at: datetime


class NamesakeOut(BaseModel):
    """Ein Rack-Gerät, das so heißt wie das gemeldete, aber wegen seiner Art nicht im Plan steht"""

    device_id: int
    name: str
    kind_text: str
    # Darf die Person seine Art ändern?
    can_edit: bool


class IssueOut(BaseModel):
    """Zu klären: gemeldet wird etwas anderes als eingetragen, ein unbekanntes Gerät oder eins, das
    selbst nichts davon weiß (einseitig). entfernt: Es steht an einem anderen Standort, ob die
    Leitung direkt ist, muss jemand sagen."""

    # Aus dem, was die Person sieht; ändert es sich, ist es ein anderer Punkt
    key: str
    kind: IssueKind
    unit_id: int
    device_id: int
    port: str
    # Was dort laut Kabel steckt; leer: nichts eingetragen
    entered: str
    # Was der Switch dort meldet; der Name eines unbekannten Geräts nur mit Recht im Monitoring
    found: str
    # Das gemeldete Gerät, wenn es im Plan steht
    found_id: int | None
    # Nur bei einem unbekannten Gerät, dessen Namen die Person sieht
    namesake: NamesakeOut | None = None
    # Woraus gelesen und wann: zabbix oder fortigate
    source: str
    read_at: datetime | None
    kept: KeptOut | None = None
    can_edit: bool = False


class MemberOut(BaseModel):
    """Eine Firewall im HA-Verbund"""

    device_id: int
    # Gerät im Plan: im selben Raum für alle Mitglieder dasselbe
    unit_id: int
    name: str
    room: str
    # Beim letzten Abruf; ohne Leserecht für die FortiGates immer falsch
    active: bool
    # Mindestens eine Verbindung ist bekannt
    linked: bool
    # Geräte ohne Netz, wenn nur dieses Mitglied ausfällt
    lost: list[int]


class HaOut(BaseModel):
    # Das Gerät, an dem die VPN-Tunnel des Verbunds hängen
    unit_id: int
    name: str
    members: list[MemberOut]
    # Geräte ohne Netz, wenn alle Mitglieder zugleich ausfallen
    lost: list[int]
    # Die Mitglieder hängen an verschiedenen Geräten: Dann zählt, ob der Verbund umschaltet
    uneven: bool
    # Von wann die Angaben sind; None: unbekannt oder nicht mehr abgerufen
    read_at: datetime | None
    # So alt, dass der Verbund inzwischen anders laufen kann
    old: bool


class RoomLoss(BaseModel):
    """Was außerhalb eines Raums ohne Netz ist, wenn alle Geräte darin ausfallen"""

    id: int
    lost: list[int]
    # Stacks, von denen nur ein Teil hier steht; gerechnet sind sie als ganz ausgefallen
    parts: list[int]


class UnitOut(BaseModel):
    """Gerät im Plan; ein Stack trägt seine Nummer mit Minus, damit sich beide nie gleichen. Ein
    HA-Verbund in einem Raum ist ein Gerät, in zwei Räumen bleibt jedes Mitglied eins."""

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
    # Von Hand verschoben, gegenüber der automatischen Anordnung; gilt für alle
    x: int
    y: int
    can_move: bool
    # VPN-Tunnel dieser Firewall oder ihres Verbunds; ohne Leserecht für die FortiGates 0
    tunnels: int
    # Leitungen dieser Firewall ins Internet; leer: keine eigene. None: Es ist nicht zu erkennen,
    # die Person darf die FortiGates nicht lesen, oder es ist keine Firewall
    exits: list[ExitOut] | None
    ha: HaOut | None


class VlanRef(BaseModel):
    number: int
    name: str


class TopologyOut(BaseModel):
    units: list[UnitOut]
    links: list[LinkOut]
    issues: list[IssueOut]
    rooms: list[RoomLoss]
    vlans: list[VlanRef]
    # Mindestens ein Switch hat seine Nachbarn gemeldet
    has_readings: bool
    # Gemeldete Nachbarn von Switches, die zu keinem Rack-Gerät gehören
    unplaced: int
    # Gelesene Verbindungen, für die kein Kabel eingetragen ist
    without_cable: int
    # IPsec-Tunnel zwischen Firewalls, nur mit Leserecht für die FortiGates
    tunnels: list[TunnelOut]
    # Tunnel, deren Gegenseite niemand kennt
    tunnels_open: int
    # Pflegt die Person überhaupt etwas unter „Racks & Kabel“?
    can_edit: bool


# --- Geräte -----------------------------------------------------------------------------------


@dataclass
class Unit:
    id: int
    name: str
    kind: str
    devices: list[RackDevice]
    main: RackDevice
    room_id: int | None
    serials: set[str] = field(default_factory=set)
    # Ein Stack kann sich über mehrere Räume verteilen
    rooms: set[int | None] = field(default_factory=set)


def may_move(access: NetAccess, unit: Unit) -> bool:
    """Beim Stack genügt ein Mitglied: Er ist im Plan ein Gerät"""
    return any(access.may_edit(device.area_id) for device in unit.devices)


def units_of(db: Session) -> dict[int, Unit]:
    out: dict[int, Unit] = {}
    stacks = {row.id: row.name for row in db.scalars(select(RackStack))}
    rows = db.execute(
        select(RackDevice, device_room, InventoryHardware.serial)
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
            unit = out[key] = Unit(key, name, device.kind, [], device, room_id)
        unit.devices.append(device)
        unit.rooms.add(room_id)
        if own := norm_serial(serial if device.hardware_id is not None else device.serial):
            unit.serials.add(own)
    return out


def unit_by_serial(units: Iterable[Unit]) -> dict[str, int]:
    """Nur eindeutige Nummern: Eine doppelt eingetragene sagt nicht, welches Gerät gemeint ist"""
    found: dict[str, set[int]] = defaultdict(set)
    for unit in units:
        for serial in unit.serials:
            found[serial].add(unit.id)
    return {serial: next(iter(ids)) for serial, ids in found.items() if len(ids) == 1}


def ha_of(db: Session, units: dict[int, Unit]) -> Clusters:
    """Firewalls, die im HA-Verbund laufen. Dass sie zusammengehören, sieht jede Person: Ohne das
    wäre der Ausfall falsch gerechnet."""
    # Verschiedene Bereiche bleiben getrennte Geräte: Sonst verschöbe jemand ein fremdes mit
    walls = {
        unit.id: None if unit.room_id is None else (unit.room_id, unit.main.area_id)
        for unit in units.values()
        if unit.kind == graphs.FIREWALL
    }
    # Doppelt zählt über alle Geräte
    serials = {key: id_ for key, id_ in unit_by_serial(units.values()).items() if id_ in walls}
    return clusters_of((found for _, found in read_members(db)), serials, walls)


def tunnels_of(db: Session, units: dict[int, Unit], ha: Clusters) -> Tunnels:
    """Nur Firewalls und Router können ein Ende sein"""
    walls = [unit for unit in units.values() if unit.kind in GATES]
    ends = {unit.id for unit in walls}
    # Doppelt zählt über alle Geräte, auch über Switches
    serials = {key: id_ for key, id_ in unit_by_serial(units.values()).items() if id_ in ends}
    unit_of = {device.id: unit.id for unit in walls for device in unit.devices}
    return read_tunnels(db, serials, unit_of, ha)


# --- Verbindungen aus Kabeln ------------------------------------------------------------------


@dataclass(frozen=True)
class End:
    """Ein Ende einer Verbindung"""

    unit: int
    # Kennung des Anschlusses in der Werkbank; None: nur aus der Quelle bekannt
    port_id: int | None
    port: str


@dataclass
class Plug:
    a: End
    b: End
    status: Status
    # Das Gegenüber weiß nichts davon: erst zu klären
    denied: bool = False


@dataclass
class _Cabled:
    """Was laut Kabeln wohin führt"""

    plugs: list[Plug] = field(default_factory=list)
    # Anschluss → Bezeichnung des anderen Endes
    far: dict[int, str] = field(default_factory=dict)
    # Anschluss → Gerät im Plan am anderen Ende
    far_unit: dict[int, int] = field(default_factory=dict)
    devices: dict[int, set[int]] = field(default_factory=lambda: defaultdict(set))
    points: dict[int, int] = field(default_factory=lambda: defaultdict(int))
    # Anschlüsse, deren Weg an einem Patchfeld aufhört: Wohin er führt, ist offen
    ending: set[int] = field(default_factory=set)

    def join(self, a: int, b: int) -> bool:
        return any({plug.a.unit, plug.b.unit} == {a, b} for plug in self.plugs)


def _cabled(db: Session, unit_of: dict[int, int]) -> _Cabled:
    out = _Cabled()
    own = {
        ref.id: ref
        for ref in port_refs(
            db,
            RackDevice.kind.in_(NODES),
            RackPortGroup.kind != POWER,
            or_(RackPort.cable_id.is_not(None), RackPort.panel_port_id.is_not(None)),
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
            else:
                out.ending.add(port_id)
            continue
        out.far_unit[port_id] = other
        # Jede Verbindung kommt von beiden Enden, sie zählt einmal
        if other != unit and port_id < far.id:
            out.plugs.append(Plug(_end(unit, near), _end(other, far), "eingetragen"))
    return out


def _end(unit: int, ref: PortRef) -> End:
    return End(unit, ref.id, ref.name)


# --- Gemeldete Nachbarn -----------------------------------------------------------------------


@dataclass
class _Reported:
    """Der gültige Stand eines Geräts, seine Anschlüsse schon zugeordnet"""

    unit: Unit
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

    def end(self, name: str) -> End:
        port = self.ports.get(name)
        return End(self.unit.id, port.id if port else None, name)

    def device(self, name: str) -> int:
        port = self.ports.get(name)
        return port.device_id if port else self.unit.main.id


def _names(row: RackNeighborReading) -> list[str]:
    """Alle Anschlüsse, die der Stand nennt, je einmal"""
    data = row.data or {}
    found = [str(port[0]) for port in data.get("ports") or []]
    return list(dict.fromkeys([*found, *(item["port"] for item in data.get("neighbors") or [])]))


def _reported(
    db: Session, units: dict[int, Unit], unit_of: dict[int, int], now: datetime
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


class _Names:
    """Geräte nach Namen; die Domain darf auf einer Seite fehlen, aber nicht eine andere sein"""

    def __init__(self) -> None:
        self.full: dict[str, set[int]] = defaultdict(set)
        self.hosts: dict[str, set[int]] = defaultdict(set)

    def add(self, name: str, key: int) -> None:
        self.full[_full(name)].add(key)
        if host := _host(name):
            self.hosts[host].add(key)

    def find(self, name: str) -> set[int]:
        if not name:
            return set()
        return (
            self.full.get(_full(name))
            or self.full.get(_host(name))
            or self.hosts.get(_full(name))
            or set()
        )


class _Lookup:
    """Findet zu einem gemeldeten Nachbarn das Gerät: über die Kennung, sonst über den Namen,
    beides nur, wenn es genau eins gibt."""

    def __init__(self, db: Session, units: dict[int, Unit], reported: list[_Reported]) -> None:
        self.chassis: dict[str, set[int]] = defaultdict(set)
        self.names = _Names()
        for unit in units.values():
            for name in (unit.name, *(device.name for device in unit.devices)):
                self.names.add(name, unit.id)
        serials = unit_by_serial(units.values())
        for name, found in read_members(db):
            for serial, host in found.hosts.items():
                if serial in serials:
                    self.names.add(host, serials[serial])
            # Trägt der Verbund den Namen eines Mitglieds, meint der Name nur dieses
            known = {_full(host) for host in found.hosts.values()} | self.names.full.keys()
            if found.active in serials and (len(found.serials) < 2 or _full(name) not in known):
                self.names.add(name, serials[found.active])
        for item in reported:
            own = (item.row.data or {}).get("self") or {}
            if own.get("chassis"):
                self.chassis[own["chassis"]].add(item.unit.id)
            if own.get("name"):
                self.names.add(own["name"], item.unit.id)

    def find(self, neighbor: dict[str, Any]) -> int | None:
        found = self.chassis.get(neighbor["chassis"]) if neighbor["chassis"] else None
        found = found or self.names.find(neighbor["name"])
        return next(iter(found)) if found and len(found) == 1 else None


def _mark_namesakes(db: Session, points: list[Point], lookup: _Lookup, access: NetAccess) -> None:
    """Steht das unbekannte Gerät schon unter den Rack-Geräten, nur mit einer Art, die nicht in den
    Plan gehört? Genannt wird es nur, wenn es mit der richtigen Art auch gefunden würde."""
    # Spricht im Plan schon etwas für mehrere Geräte, änderte die Art daran nichts
    unknown = [
        point
        for point in points
        if point.out.kind == "unbekannt"
        and point.out.found
        and not lookup.chassis.get(point.neighbor["chassis"])
        and not lookup.names.find(point.neighbor["name"])
    ]
    if not unknown:
        return
    names = _Names()
    rows = {}
    # Ein Patchfeld oder Einbauteil meldet sich nie: Dort ist der gleiche Name Zufall
    wrong = RackDevice.kind.not_in((*NODES, PATCH, *RACK_ONLY))
    for row in db.execute(
        select(RackDevice.id, RackDevice.name, RackDevice.kind, RackDevice.area_id).where(wrong)
    ):
        rows[row.id] = row
        names.add(row.name, row.id)
    for point in unknown:
        found = names.find(point.neighbor["name"])
        if len(found) == 1:
            row = rows[next(iter(found))]
            point.out.namesake = NamesakeOut(
                device_id=row.id,
                name=row.name,
                kind_text=KINDS.get(row.kind, row.kind),
                can_edit=access.may_edit(row.area_id),
            )


@dataclass
class Point:
    """Ein Punkt zu klären, mit allem, was eine Entscheidung braucht"""

    out: IssueOut
    near: End
    # None: unbekanntes Gerät
    far: End | None
    row: RackNeighborReading
    neighbor: dict[str, Any]
    # Fingerabdruck aus allem, auch was die Person nicht sieht
    value: str
    # Anderer Standort: welches Kabel der direkten Leitung widerspricht, und das andere Ende
    clash: str = ""
    twins: list[Point] = field(default_factory=list)

    @property
    def key(self) -> tuple[int, str, str]:
        return (self.out.device_id, self.out.port, self.value)


@dataclass
class _Read:
    plugs: list[Plug] = field(default_factory=list)
    points: list[Point] = field(default_factory=list)
    # Access Points je Gerät
    access_points: dict[int, int] = field(default_factory=lambda: defaultdict(int))
    # Anschlüsse, an denen etwas anderes gemeldet wird als eingetragen
    wrong: set[int] = field(default_factory=set)
    # Anschlüsse, deren Kabel ein Switch bestätigt
    right: set[int] = field(default_factory=set)
    # Anschlüsse, an denen sich jemand meldet, der nicht direkt daran stecken muss
    unsure: set[int] = field(default_factory=set)


def _far_end(neighbor: dict[str, Any], other: int, reads: list[_Reported], free: bool) -> End:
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
    return End(other, None, next(shown, ""))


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


def _once(found: dict[int, list[Plug]]) -> list[Plug]:
    """Verbindungen zwischen zwei Geräten, je Gerät, das sie meldet. Nennen beide Enden dasselbe
    Kabel verschieden, stünde es doppelt da: Dann gilt, wer mehr gemeldet hat."""
    merged = list({id(plug): plug for plugs in found.values() for plug in plugs}.values())
    best = max(found.values(), key=lambda rows: (len(rows), sum(p.status == "beide" for p in rows)))
    return merged if len(merged) == len(best) else best


@dataclass
class _Sites:
    """Meldungen von Standort zu Standort. Über eine Strecke des Anbieters oder ein Netz, das die
    Firewalls verlängern, sehen sich Switches als Nachbarn, die kein Kabel verbindet."""

    # Raum → Standort
    of: dict[int, int]
    # Was entschieden ist: Gerät, Anschluss und Fingerabdruck → Aktion
    decided: dict[tuple[int, str, str], str]

    def far(self, a: Unit, b: Unit) -> bool:
        """Beide Standorte sind bekannt und verschieden"""
        one, two = ({self.of.get(room or 0) for room in unit.rooms} - {None} for unit in (a, b))
        return bool(one and two) and not one & two


@dataclass
class _Distant:
    """Meldung von einem anderen Standort"""

    plug: Plug
    point: Point
    # direkt, gelassen oder leer
    action: str
    # Dort steckt laut Kabel schon die Firewall: nichts mehr zu klären
    through: bool


def _lines(rows: list[_Distant]) -> list[list[_Distant]]:
    """Meldungen je Leitung. Meldet jedes Ende eine und fehlt einem der Anschluss des anderen, ist
    es dieselbe; sonst entscheiden die Anschlüsse."""
    pairs: dict[frozenset[int], list[_Distant]] = defaultdict(list)
    for row in rows:
        pairs[frozenset({row.plug.a.unit, row.plug.b.unit})].append(row)
    out: list[list[_Distant]] = []
    for found in pairs.values():
        open_end = any(None in (row.plug.a.port_id, row.plug.b.port_id) for row in found)
        if len(found) == 2 and found[0].plug.a.unit != found[1].plug.a.unit and open_end:
            out.append(found)
            continue
        lines: dict[frozenset[tuple[int, str]], list[_Distant]] = defaultdict(list)
        for row in found:
            a, b = row.plug.a, row.plug.b
            lines[frozenset({(a.unit, a.port), (b.unit, b.port)})].append(row)
        out += lines.values()
    return out


def _settle(
    rows: list[_Distant], cabled: _Cabled, units: dict[int, Unit]
) -> tuple[list[Plug], list[Point]]:
    """Bestätigte Leitungen und was noch zu klären ist. Ein Ende zu bestätigen genügt. Steckt an
    einem Ende laut Werkbank etwas anderes, gilt das Kabel, und der Punkt ist wieder offen."""

    def clash(plug: Plug) -> str:
        for end, other in ((plug.a, plug.b), (plug.b, plug.a)):
            port = end.port_id or 0
            entered = "" if port in cabled.ending else cabled.far.get(port, "")
            if entered and cabled.far_unit.get(port) != other.unit:
                at = f"{units[end.unit].name}, Anschluss {end.port}"
                return f"An „{at}“ steckt laut Werkbank ein Kabel zu „{entered}“."
        return ""

    plugs: list[Plug] = []
    points: list[Point] = []
    for line in _lines(rows):
        problem = next(filter(None, (clash(row.plug) for row in line)), "")
        direct = [row.plug for row in line if row.action == DIRECT and not problem]
        if direct:
            plugs.append(max(direct, key=lambda p: None not in (p.a.port_id, p.b.port_id)))
        shown = [row.point for row in line if not row.through and (row.action or not direct)]
        for point in shown:
            point.clash = problem
            point.twins = [row.point for row in line if row.point is not point and not row.through]
        points += shown
    return plugs, points


def _read(
    reported: list[_Reported],
    lookup: _Lookup,
    cabled: _Cabled,
    units: dict[int, Unit],
    sees: Callable[[RackNeighborReading], bool],
    sites: _Sites,
) -> _Read:
    """Bleibt trotz der Länge zusammen: Jede Meldung geht genau einen der Wege."""
    out = _Read()
    distant: list[_Distant] = []
    by_unit: dict[int, list[_Reported]] = defaultdict(list)
    for item in reported:
        by_unit[item.unit.id].append(item)
    named: dict[int, set[int]] = defaultdict(set)
    for item in reported:
        for neighbor in (item.row.data or {}).get("neighbors") or []:
            if (known := lookup.find(neighbor)) is not None:
                named[item.unit.id].add(known)
    pairs: dict[frozenset[tuple[int, str]], Plug] = {}
    said: dict[frozenset[int], dict[int, list[Plug]]] = defaultdict(lambda: defaultdict(list))
    for item in reported:
        for neighbor in (item.row.data or {}).get("neighbors") or []:
            near = item.end(neighbor["port"])
            caps = set(neighbor["caps"])
            if "wlan" in caps:
                out.access_points[item.unit.id] += 1
                continue
            other = lookup.find(neighbor)
            entered = cabled.far.get(near.port_id or 0, "")
            if other is None:
                out.unsure.add(near.port_id or 0)
                # Steckt dort laut Kabel ein Gerät aus dem Rack, ist es bekannt
                if caps & CARRIES and not entered:
                    name = neighbor["name"] or neighbor["chassis"]
                    found = name if sees(item.row) else ""
                    out.points.append(_point("unbekannt", item, near, None, "", found, neighbor))
                continue
            if other == item.unit.id:
                continue
            far = _far_end(neighbor, other, by_unit[other], sees(item.row))
            fits = cabled.far_unit.get(near.port_id or 0) == other
            # Den Weg nennt schon das Kabel, nur dieses Ende lässt sich keinem Anschluss zuordnen
            known_way = near.port_id is None and (
                cabled.far_unit.get(far.port_id) == item.unit.id
                if far.port_id is not None
                else cabled.join(item.unit.id, other)
            )
            if not fits and not known_way and sites.far(item.unit, units[other]):
                out.unsure.add(near.port_id or 0)
                # Steckt dort laut Kabel die Firewall, ist geklärt, worüber die Meldung kommt
                through = units.get(cabled.far_unit.get(near.port_id or 0, 0))
                gate = through is not None and through.kind in GATES
                text = ", ".join(filter(None, (units[other].name, far.port)))
                point = _point("entfernt", item, near, far, entered, text, neighbor)
                action = sites.decided.get(point.key, "")
                distant.append(_Distant(Plug(near, far, "gelesen"), point, action, gate))
                continue
            status: Status = "gelesen"
            denied = False
            if near.port_id is not None and entered:
                status = "beide" if fits else "anders"
                (out.right if fits else out.wrong).add(near.port_id)
                if not fits:
                    text = ", ".join(filter(None, (units[other].name, far.port)))
                    out.points.append(_point("anders", item, near, far, entered, text, neighbor))
            elif _denied(item, by_unit[other], named):
                denied, name = True, units[other].name
                out.points.append(_point("einseitig", item, near, far, "", name, neighbor))
            key = frozenset({(near.unit, near.port), (far.unit, far.port)})
            plug = pairs.setdefault(key, Plug(near, far, status))
            if plug.status == "gelesen":
                plug.status = status
            plug.denied |= denied
            said[frozenset({near.unit, other})][near.unit].append(plug)
    direct, points = _settle(distant, cabled, units)
    out.plugs = [plug for found in said.values() for plug in _once(found)] + direct
    out.points += points
    return out


def digest(*parts: object) -> str:
    return hashlib.sha256("\n".join(str(part) for part in parts).encode()).hexdigest()


def _point(
    kind: IssueKind,
    item: _Reported,
    near: End,
    far: End | None,
    entered: str,
    found: str,
    neighbor: dict[str, Any],
) -> Point:
    device_id = item.device(near.port)
    other = far.unit if far else neighbor["chassis"] or neighbor["name"]
    return Point(
        out=IssueOut(
            key="",
            kind=kind,
            unit_id=item.unit.id,
            device_id=device_id,
            port=near.port,
            entered=entered,
            found=found,
            found_id=far.unit if far else None,
            source=item.row.kind,
            read_at=item.row.read_at,
        ),
        near=near,
        far=far,
        row=item.row,
        neighbor=neighbor,
        value=digest(kind, device_id, near.port, entered, other, neighbor["port_id"]),
    )


def _with_keys(points: list[Point]) -> list[Point]:
    """Zwei unbekannte Geräte am selben Anschluss sehen ohne Namen gleich aus: Sie zählen durch"""
    seen: dict[str, int] = defaultdict(int)
    for point in points:
        out = point.out
        base = digest(out.kind, out.device_id, out.port, out.entered, out.found)
        seen[base] += 1
        out.key = digest(base, seen[base])[:32]
    return points


def _plugs(cabled: _Cabled, read: _Read, reported: list[_Reported]) -> list[Plug]:
    """Gemeldetes und Kabel zusammen. Ein bestätigtes Kabel steht einmal da, ein widerlegtes
    nur noch als Hinweis."""
    complete = {port.id for item in reported if item.row.complete for port in item.ports.values()}
    out = [plug for plug in read.plugs if plug.status != "beide"]
    for plug in cabled.plugs:
        ports = {plug.a.port_id or 0, plug.b.port_id or 0}
        if ports & read.right:
            out.append(Plug(plug.a, plug.b, "beide"))
        elif not ports & read.wrong:
            silent = bool(ports & complete) and not ports & read.unsure
            out.append(Plug(plug.a, plug.b, "unbestaetigt" if silent else "eingetragen"))
    return out


# --- VLANs ------------------------------------------------------------------------------------


class _PortVlans:
    """Eingetragene VLANs an den Anschlüssen der Verbindungen"""

    def __init__(self, db: Session, plugs: Iterable[Plug], allowed: bool) -> None:
        ids = {end.port_id for plug in plugs for end in (plug.a, plug.b) if end.port_id is not None}
        self.vlans = Vlans(db) if allowed else None
        self.ports = stored(db, ids) if allowed and ids else {}

    def of(self, plugs: Iterable[Plug]) -> tuple[list[int], bool]:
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


def _links(graph: graphs.Graph, plugs: list[Plug], vlans: _PortVlans) -> list[LinkOut]:
    """Alle Kabel zwischen denselben zwei Geräten sind eine Verbindung"""
    groups: dict[tuple[int, int], list[Plug]] = defaultdict(list)
    for plug in plugs:
        pair = (plug.a.unit, plug.b.unit)
        low, high = sorted(pair, key=lambda unit: (graph.depth.get(unit, 0), -unit))
        turned = plug if pair == (low, high) else Plug(plug.b, plug.a, plug.status)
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


@dataclass
class State:
    """Alle Geräte, Verbindungen und Punkte zu klären, so wie die Person sie sieht"""

    units: dict[int, Unit]
    cabled: _Cabled
    reported: list[_Reported]
    unplaced: int
    read: _Read
    plugs: list[Plug]

    @property
    def points(self) -> list[Point]:
        return self.read.points

    @property
    def without_cable(self) -> list[Plug]:
        """Was selbst noch zu klären ist, steht nur dort"""
        return [plug for plug in self.plugs if plug.status == "gelesen" and not plug.denied]


def read_state(db: Session, user: CurrentUser, now: datetime) -> State:
    units = units_of(db)
    unit_of = {device.id: unit.id for unit in units.values() for device in unit.devices}
    cabled = _cabled(db, unit_of)
    reported, unplaced = _reported(db, units, unit_of, now)
    visible = visible_for(db, user)
    decided = _decided(db)
    sites = _Sites(
        {key: room.site_id for key, room in device_rooms(db).items()},
        {key: row.action for key, row in decided.items()},
    )
    lookup = _Lookup(db, units, reported)
    access = rack_access(db, user)
    read = _read(reported, lookup, cabled, units, visible.sees, sites)
    _with_keys(read.points)
    _mark(db, read.points, units, access, decided)
    _mark_namesakes(db, read.points, lookup, access)
    return State(units, cabled, reported, unplaced, read, _plugs(cabled, read, reported))


type _Decided = dict[tuple[int, str, str], RackNeighborDecision]


def _decided(db: Session) -> _Decided:
    rows = db.scalars(select(RackNeighborDecision).where(RackNeighborDecision.active.is_(True)))
    return {(row.device_id, row.port, row.value): row for row in rows}


def _mark(
    db: Session, points: list[Point], units: dict[int, Unit], access: NetAccess, kept: _Decided
) -> None:
    """Was schon entschieden ist und was die Person entscheiden darf"""
    if not points:
        return
    oids = user_oids(db, [row.by_id for row in kept.values()])
    areas = {device.id: device.area_id for unit in units.values() for device in unit.devices}
    for point in points:
        out = point.out
        out.can_edit = access.may_edit(areas[out.device_id])
        row = kept.get(point.key)
        # Eine bestätigte Leitung, der inzwischen ein Kabel widerspricht, ist wieder offen
        if row is not None and not (row.action == DIRECT and point.clash):
            oid = oid_of(oids, row.by_id)
            out.kept = KeptOut(
                direct=row.action == DIRECT, reason=row.reason, by=row.by, by_oid=oid, at=row.at
            )


def _offsets(db: Session) -> dict[int, tuple[int, int]]:
    """Von Hand verschobene Geräte, ein Stack mit Minus"""
    return {
        row.device_id or -(row.stack_id or 0): (row.x, row.y)
        for row in db.scalars(select(RackPlanOffset))
    }


class _Fold:
    """Fasst die Mitglieder eines HA-Verbunds in einem Raum zu einem Gerät zusammen. Verglichen und
    entschieden wird je Rack-Gerät, erst die Ausgabe zeigt sie als eins."""

    def __init__(self, units: dict[int, Unit], ha: Clusters, plugs: list[Plug]) -> None:
        self.units, self.ha = units, ha
        self.merged = ha.merged
        self.plugs = [
            Plug(self._end(plug.a), self._end(plug.b), plug.status)
            for plug in plugs
            if self.of(plug.a.unit) != self.of(plug.b.unit)
        ]
        # Gerät → woran es steckt; das Kabel zwischen zwei Mitgliedern führt nirgendwohin
        self.beside: dict[int, set[int]] = defaultdict(set)
        anchors = ha.anchors
        for plug in plugs:
            a, b = plug.a.unit, plug.b.unit
            if anchors.get(a, a) != anchors.get(b, b):
                self.beside[a].add(b)
                self.beside[b].add(a)
        # Beide halten einander am Netz, sobald von einem eine Leitung weggeht
        pairs = {
            (row.anchor, unit)
            for row in ha.rows
            if self.beside.keys() & set(row.units)
            for unit in row.units[1:]
        }
        self.groups: dict[int, list[Unit]] = defaultdict(list)
        for unit in units.values():
            self.groups[self.of(unit.id)].append(unit)
        self.graph = graphs.build(
            {key: units[key].kind for key in self.groups},
            {(plug.a.unit, plug.b.unit) for plug in self.plugs}
            | {(self.of(a), self.of(b)) for a, b in pairs},
        )
        # Fällt nur ein Mitglied aus, zählt, was am anderen steckt
        self.single = (
            graphs.build(
                {unit.id: unit.kind for unit in units.values()},
                {(plug.a.unit, plug.b.unit) for plug in plugs} | pairs,
            )
            if self.merged
            else self.graph
        )

    def of(self, unit: int) -> int:
        return self.merged.get(unit, unit)

    def _end(self, end: End) -> End:
        if end.unit not in self.merged:
            return end
        # Beide Mitglieder haben dieselben Anschlüsse: Es muss dabeistehen, welches gemeint ist
        port = f"{end.port or 'unbekannt'} ({self.units[end.unit].name})"
        return End(self.of(end.unit), end.port_id, port)

    def name(self, unit: int) -> str:
        return " / ".join(member.name for member in self.groups[unit])

    def ha_out(
        self, rooms: dict[int, RoomRef], show_active: bool, now: datetime
    ) -> dict[int, HaOut]:
        out: dict[int, HaOut] = {}
        for row in self.ha.rows:
            old = row.read_at is None or now - row.read_at > FRESH_FOR
            members = []
            for key in row.units:
                unit = self.units[key]
                room = rooms.get(unit.room_id or 0)
                lost = {self.of(other) for other in self.single.lost(key)}
                members.append(
                    MemberOut(
                        device_id=unit.main.id,
                        unit_id=self.of(key),
                        name=unit.name,
                        room=room.name if room else "",
                        active=show_active and not old and row.active == key,
                        linked=key in self.beside,
                        lost=sorted(lost - {self.of(key)}),
                    )
                )
            shown = {self.of(key) for key in row.units}
            whole = HaOut(
                unit_id=row.anchor,
                name=" / ".join(member.name for member in members),
                members=members,
                lost=sorted(self.graph.lost_with(shown)),
                uneven=len({frozenset(self.beside[k]) for k in row.units if k in self.beside}) > 1,
                read_at=row.read_at,
                old=old,
            )
            out |= dict.fromkeys(shown, whole)
        return out

    def room_losses(self) -> list[RoomLoss]:
        inside: dict[int, set[int]] = defaultdict(set)
        for key, group in self.groups.items():
            for room in group[0].rooms:
                if room is not None:
                    inside[room].add(key)
        return [
            RoomLoss(
                id=room,
                lost=sorted(self.graph.lost_with(units)),
                parts=sorted(key for key in units if len(self.groups[key][0].rooms) > 1),
            )
            for room, units in sorted(inside.items())
        ]


def _unit_rows(
    db: Session, user: CurrentUser, state: State, fold: _Fold, now: datetime
) -> list[UnitOut]:
    """Geräte ohne Verbindungen nach oben und Tunnel; beides trägt `topology` ein"""
    access, offsets, graph = rack_access(db, user), _offsets(db), fold.graph
    rooms = device_rooms(db)
    floors = select(InventoryFloor.id, InventoryFloor.position)
    levels = {floor: position for floor, position in db.execute(floors)}
    ha = fold.ha_out(rooms, sees_tunnels(user), now)
    ends: dict[int, int] = defaultdict(int)
    read_at: dict[int, datetime] = {}
    for item in state.reported:
        key = fold.of(item.unit.id)
        ends[key] += int((item.row.data or {}).get("omitted") or 0)
        if item.row.read_at is not None:
            read_at[key] = max(item.row.read_at, read_at.get(key, item.row.read_at))
    rows = []
    for key, group in fold.groups.items():
        unit = state.units[key]
        room = rooms.get(unit.room_id or 0)
        x, y = offsets.get(key, (0, 0))
        rows.append(
            UnitOut(
                id=key,
                name=fold.name(key),
                kind=unit.kind,
                model=unit.main.model,
                device_id=unit.main.id,
                members=len(unit.devices) if key < 0 else 0,
                room=room,
                level=levels.get(room.floor_id) if room else None,
                core=key in graph.cores,
                depth=graph.depth.get(key),
                up=[],
                lost=sorted(graph.lost(key)),
                # Gemeldet und verkabelt sind oft dieselben: Die größere Zahl zählt
                access_points=sum(
                    max(state.cabled.points[one.id], state.read.access_points[one.id])
                    for one in group
                ),
                devices=len(set().union(*(state.cabled.devices[one.id] for one in group))),
                end_devices=ends.get(key) if key in read_at else None,
                read_at=read_at.get(key),
                x=x,
                y=y,
                can_move=may_move(access, unit),
                tunnels=0,
                exits=None,
                ha=ha.get(key),
            )
        )
    order = {room_id: place for place, room_id in enumerate(rooms)}
    rows.sort(
        key=lambda row: (
            order.get(row.room.id, 0) if row.room else len(order),
            _name_order(row.name),
        )
    )
    return rows


def topology(db: Session, user: CurrentUser, now: datetime) -> TopologyOut:
    state = read_state(db, user, now)
    ha = ha_of(db, state.units)
    fold = _Fold(state.units, ha, state.plugs)
    vlans = _PortVlans(db, fold.plugs, user.has_any_role(*NETZ_ROLES))
    links = _links(fold.graph, fold.plugs, vlans)
    by_pair = {frozenset({link.a, link.b}): link.id for link in links}
    tunnels = tunnels_of(db, state.units, ha) if sees_tunnels(user) else Tunnels()
    exits: dict[int, list[ExitOut] | None] = {}
    for gate in tunnels.gates:
        # Mehrere Stände für dasselbe Gerät: Der erste mit einer Aussage gilt
        if gate.unit is not None and exits.get(gate.unit) is None:
            exits[gate.unit] = exits_of(gate, tunnels.gates, tunnels.rows)
    rows = _unit_rows(db, user, state, fold, now)
    for row in rows:
        ways = (frozenset({row.id, other}) for other in fold.graph.above(row.id))
        row.up = [by_pair[way] for way in ways if way in by_pair]
        anchor = row.ha.unit_id if row.ha else row.id
        row.tunnels = sum(tunnel.gate.unit == anchor for tunnel in tunnels.rows)
        if row.kind == "firewall":
            row.exits = exits.get(anchor)
    for point in state.points:
        point.out.unit_id = fold.of(point.out.unit_id)
        if point.out.found_id is not None:
            point.out.found_id = fold.of(point.out.found_id)
    return TopologyOut(
        units=rows,
        links=links,
        issues=[point.out for point in state.points],
        rooms=fold.room_losses(),
        vlans=vlans.refs(links),
        has_readings=bool(state.reported),
        unplaced=state.unplaced,
        without_cable=len(state.without_cable),
        tunnels=tunnels.links(),
        tunnels_open=tunnels.open(),
        can_edit=rack_access(db, user).any,
    )
