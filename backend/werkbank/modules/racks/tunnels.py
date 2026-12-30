"""IPsec-Tunnel zwischen den Firewalls im Netzplan.

Grundlage ist die gelesene Konfiguration der FortiGates; ob ein Tunnel gerade steht, sagt sie
nicht. Die Gegenseite ergibt sich aus der eingetragenen Adresse, wenn sie an genau einer anderen
FortiGate steht. Bei Einwahl, DynDNS oder NAT geht das nicht: Dann ordnet sie jemand einmal zu.
Worüber ein Tunnel läuft, sagt dieselbe Adresse: privat heißt eigene Leitung, sonst Internet.
Tunnel sind keine Kabel und zählen nicht beim Ausfall. Sehen darf sie nur, wer auch die FortiGates
im IT-Monitoring sieht (`sees_tunnels`).
"""

import ipaddress
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgSnapshot
from werkbank.modules.monitoring.fortigate.path import interface_nets
from werkbank.modules.monitoring.zabbix.inventory import norm_serial
from werkbank.modules.racks.clusters import Clusters, dicts
from werkbank.modules.racks.neighbor_models import RackTunnelPeer, RackTunnelWay

# erkannt: über die Adresse; zugeordnet: von Hand; fehlt: erkannt, aber nicht im Plan;
# fremd: gehört nicht zu uns; offen: Gegenseite unbekannt
State = Literal["erkannt", "zugeordnet", "fehlt", "fremd", "offen"]
# So steht „jede Adresse“ in der Konfiguration, also Einwahl
ANY = ("", "0.0.0.0")  # noqa: S104
# internet; eigen: eigene Leitung zwischen den Standorten; leer: nicht zu erkennen
Way = Literal["internet", "eigen", ""]
# Diese Adressen gibt es im Internet nicht
PRIVATE = [
    ipaddress.IPv4Network(net)
    for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "169.254.0.0/16")
]


# Was außer Schnittstellen und Tunneln für den Weg ins Internet nötig ist
ROUTING = ("static_routes", "zones", "sdwan_zones")


def way_to(address: str) -> Way:
    if address in ANY:
        return ""
    try:
        found = ipaddress.IPv4Address(address)
    except ValueError:
        return ""
    return "eigen" if any(found in net for net in PRIVATE) else "internet"


def sees_tunnels(user: CurrentUser) -> bool:
    return user.has_any_role(Role.FORTIGATE_READER)


class TunnelOut(BaseModel):
    """Alle Tunnel zwischen zwei Firewalls auf demselben Weg"""

    a: int
    b: int
    # Namen der Tunnel auf beiden Seiten
    names_a: list[str]
    names_b: list[str]
    way: Way
    # Bezeichnung der Leitung (Alias der Schnittstelle), nur bei „eigen“; leer: keine
    way_name: str


@dataclass
class Gate:
    id: int
    name: str
    # Geräte im Plan, bei HA auch mehrere; das erste steht für die Firewall
    units: list[int]
    # (Interface, Adresse)
    addresses: list[tuple[str, str]]
    tunnels: list[dict[str, Any]]
    # Interface → Alias, soweit eingetragen
    aliases: dict[str, str] = field(default_factory=dict)
    # Für den Weg ins Internet (exits.py): Schnittstellen, Zonen und Standardrouten
    config: dict[str, Any] = field(default_factory=dict)
    # Routingtabelle des letzten Abrufs; leer: nicht gelesen
    routes: list[dict[str, Any]] = field(default_factory=list)

    @property
    def unit(self) -> int | None:
        return self.units[0] if self.units else None


@dataclass
class Tunnel:
    gate: Gate
    name: str
    interface: str
    remote: str
    state: State = "offen"
    peer: Gate | None = None
    # Gerät im Plan am anderen Ende
    unit: int | None = None
    by: RackTunnelPeer | None = None
    # Derselbe Tunnel an der Gegenseite, wenn er eindeutig ist
    partner: Tunnel | None = None
    # Laut Adressen
    seen_way: Way = ""
    way_by: RackTunnelWay | None = None

    @property
    def way(self) -> Way:
        if self.way_by is None:
            return self.seen_way
        return "internet" if self.way_by.way == "internet" else "eigen"

    @property
    def way_name(self) -> str:
        """Alias der Schnittstelle, außer er behauptet das Gegenteil des Wegs"""
        alias = self.gate.aliases.get(self.interface, "") if self.way == "eigen" else ""
        return "" if "internet" in alias.casefold() else alias


@dataclass
class Tunnels:
    rows: list[Tunnel] = field(default_factory=list)
    gates: list[Gate] = field(default_factory=list)

    def links(self) -> list[TunnelOut]:
        pairs: dict[tuple[int, int], dict[Way, list[Tunnel]]] = {}
        for row in self.rows:
            if row.gate.unit is None or row.unit is None or row.gate.unit == row.unit:
                continue
            low, high = sorted((row.gate.unit, row.unit))
            pairs.setdefault((low, high), {}).setdefault(row.way, []).append(row)
        # An der Firewall mit den meisten Tunneln heißt eine Leitung für alle Standorte gleich
        count = Counter(row.gate.unit for row in self.rows if row.way == "eigen")
        out = []
        for (a, b), ways in sorted(pairs.items()):
            # Weiß nur ein Ende den Weg, gilt er für das andere mit
            if len(ways) == 2 and "" in ways:
                rest = ways.pop("")
                next(iter(ways.values())).extend(rest)
            for way, rows in sorted(ways.items()):
                sides = [[row for row in rows if row.gate.unit == end] for end in (a, b)]
                called = [sorted({row.way_name for row in side} - {""}) for side in sides]
                if count[b] > count[a]:
                    called.reverse()
                out.append(
                    TunnelOut(
                        a=a,
                        b=b,
                        names_a=sorted({row.name for row in sides[0]}),
                        names_b=sorted({row.name for row in sides[1]}),
                        way=way,
                        way_name=", ".join(called[0] or called[1]),
                    )
                )
        return out

    def open(self) -> int:
        """Tunnel von Geräten im Plan, deren Gegenseite niemand kennt"""
        return sum(row.state == "offen" and row.gate.unit is not None for row in self.rows)


def _serials(row: FgDevice) -> Iterable[str]:
    """Seriennummer des Geräts, bei HA danach die der Mitglieder"""
    runtime = row.runtime if isinstance(row.runtime, dict) else {}
    yield str(runtime.get("serial") or "")
    for peer in dicts(runtime.get("ha_peers")):
        yield str(peer.get("serial") or "")


def read_gates(db: Session, serials: dict[str, int]) -> list[Gate]:
    """`serials`: Seriennummer → Gerät im Plan. Aus dem Stand kommen nur wenige Teile, der Rest
    (Policies, Adressen) ist groß."""
    # Erst die jüngsten Stände suchen: Sonst packt die Datenbank jeden gespeicherten aus
    newest = (
        select(FgSnapshot.id)
        .distinct(FgSnapshot.device_id)
        .order_by(FgSnapshot.device_id, FgSnapshot.taken_at.desc(), FgSnapshot.id.desc())
        .subquery()
    )
    latest = select(
        FgSnapshot.device_id,
        FgSnapshot.data["interfaces"].label("interfaces"),
        FgSnapshot.data["vpn_tunnels"].label("tunnels"),
        *(FgSnapshot.data[key].label(key) for key in ROUTING),
    ).where(FgSnapshot.id.in_(select(newest.c.id)))
    parts = {row.device_id: row for row in db.execute(latest)}
    out = []
    for row in db.scalars(select(FgDevice).order_by(FgDevice.position, FgDevice.id)):
        part = parts.get(row.id)
        if part is None:
            continue
        keys = (norm_serial(serial) for serial in _serials(row) if serial)
        nets = interface_nets({"interfaces": dicts(part.interfaces)})
        out.append(
            Gate(
                id=row.id,
                name=row.name,
                units=list(dict.fromkeys(serials[key] for key in keys if key in serials)),
                addresses=[(name, str(own)) for name, own, _ in nets],
                tunnels=[item for item in dicts(part.tunnels) if item.get("name")],
                aliases={
                    str(item.get("name")): str(item["alias"])
                    for item in dicts(part.interfaces)
                    if item.get("alias")
                },
                config={
                    "interfaces": dicts(part.interfaces),
                    "static_routes": dicts(part.static_routes),
                    "zones": dicts(part.zones),
                    "sdwan_zones": {
                        name: members
                        for name, members in (
                            part.sdwan_zones if isinstance(part.sdwan_zones, dict) else {}
                        ).items()
                        if isinstance(members, list)
                    },
                },
                routes=dicts(row.runtime.get("routes") if isinstance(row.runtime, dict) else None),
            )
        )
    return out


def match(gates: list[Gate]) -> list[Tunnel]:
    """Tunnel mit der Gegenseite, soweit die Adressen sie hergeben"""
    owners: dict[str, list[tuple[Gate, str]]] = defaultdict(list)
    for gate in gates:
        for name, own in gate.addresses:
            owners[own].append((gate, name))
    rows = [
        Tunnel(
            gate,
            str(item["name"]),
            str(item.get("interface") or ""),
            str(item.get("remote_gw") or ""),
        )
        for gate in gates
        for item in gate.tunnels
    ]
    # Wer sich an welchem Interface einwählt
    callers: dict[tuple[int, str], list[Gate]] = defaultdict(list)
    doors: dict[int, str] = {}
    for index, row in enumerate(rows):
        found = owners.get(row.remote, []) if row.remote not in ANY else []
        # Dieselbe Adresse an zwei Geräten sagt nichts
        if len({gate.id for gate, _ in found}) == 1 and found[0][0].id != row.gate.id:
            row.peer = found[0][0]
            doors[index] = found[0][1]
            callers[row.peer.id, doors[index]].append(row.gate)
    _dial_in(rows, callers)
    _ways(rows, doors)
    for row in rows:
        if row.peer is not None:
            row.unit = row.peer.unit
            row.state = "fehlt" if row.unit is None else "erkannt"
    return rows


def _dial_in(rows: list[Tunnel], callers: dict[tuple[int, str], list[Gate]]) -> None:
    """Ein Einwahl-Tunnel nennt keine Adresse. Gibt es an dem Interface genau einen und wählt sich
    dort genau eine FortiGate ein, gehören sie zusammen."""
    waiting: dict[tuple[int, str], list[Tunnel]] = defaultdict(list)
    for row in rows:
        if row.peer is None and row.remote in ANY:
            waiting[row.gate.id, row.interface].append(row)
    # Gegenseiten, die eine FortiGate an diesem Interface schon hat. Über ein anderes darf dieselbe
    # noch einmal kommen: So sieht ein zweiter Weg für den Ausfall aus.
    fixed: dict[tuple[int, str], set[int]] = defaultdict(set)
    for row in rows:
        if row.peer is not None:
            fixed[row.gate.id, row.interface].add(row.peer.id)
    for key, tunnels in waiting.items():
        found = {gate.id: gate for gate in callers.get(key, []) if gate.id not in fixed[key]}
        if len(tunnels) == 1 and len(found) == 1:
            ((peer, tunnels[0].peer),) = found.items()
            fixed[key].add(peer)


def _ways(rows: list[Tunnel], doors: dict[int, str]) -> None:
    """Sucht zu jedem Tunnel sein anderes Ende und worüber er läuft. `doors`: Nummer des Tunnels →
    Interface der Gegenseite, zu dem er sich verbindet."""
    ends: dict[tuple[int, str, int], list[Tunnel]] = defaultdict(list)
    for row in rows:
        if row.peer is not None:
            ends[row.gate.id, row.interface, row.peer.id].append(row)
    for index, door in doors.items():
        row = rows[index]
        if row.peer is None or row.partner is not None:
            continue
        own = {address for name, address in row.gate.addresses if name == row.interface}
        found = ends.get((row.peer.id, door, row.gate.id), [])
        found = [end for end in found if end.remote in own] or [
            end for end in found if end.remote in ANY
        ]
        if len(found) == 1 and found[0].partner is None:
            row.partner, found[0].partner = found[0], row
    for row in rows:
        ways = {way_to(row.remote), way_to(row.partner.remote) if row.partner else ""}
        if ways == {""}:
            # Einwahl ohne bekannte Gegenseite: Nur eine öffentliche eigene Adresse ist eindeutig,
            # hinter einer privaten kann auch ein Router ins Internet stehen
            own = {address for name, address in row.gate.addresses if name == row.interface}
            ways = {"internet"} if "internet" in {way_to(address) for address in own} else {""}
        row.seen_way = "eigen" if "eigen" in ways else "internet" if "internet" in ways else ""


def read_tunnels(
    db: Session, serials: dict[str, int], unit_of: dict[int, int], ha: Clusters
) -> Tunnels:
    """`unit_of`: Rack-Gerät → Gerät im Plan, `ha`: Ein Tunnel gehört dem ganzen
    Verbund. Von Hand Zugeordnetes geht vor."""
    gates = read_gates(db, serials)
    clusters, anchors = ha.of, ha.anchors
    for gate in gates:
        # Immer alle Mitglieder, auch wenn dieser Eintrag nur eins nennt; vorn das Gerät, das für
        # den Verbund steht: Es wechselt bei einem Failover nicht
        every = [clusters[unit].units if unit in clusters else (unit,) for unit in gate.units]
        gate.units = list(dict.fromkeys(unit for units in every for unit in units))
    rows = match(gates)
    chosen = {(row.fortigate_id, row.tunnel): row for row in db.scalars(select(RackTunnelPeer))}
    for tunnel in rows:
        own = chosen.get((tunnel.gate.id, tunnel.name))
        if own is None:
            continue
        unit = unit_of.get(own.peer_id) if own.peer_id is not None else None
        if own.peer_id is not None and unit is None:
            # Das Gerät ist keine Firewall mehr: Die Zuordnung gilt nicht
            continue
        unit = anchors.get(unit, unit) if unit is not None else None
        tunnel.by, tunnel.unit, tunnel.peer = own, unit, None
        tunnel.state = "fremd" if unit is None else "zugeordnet"
        other = tunnel.partner
        if other is not None and other.gate.unit != unit:
            tunnel.partner = other.partner = None
    _pair_assigned(rows)
    _chosen_ways(db, rows)
    return Tunnels(rows, gates)


def _pair_assigned(rows: list[Tunnel]) -> None:
    """Zwei Enden, die erst eine Zuordnung von Hand zusammenbringt, etwa hinter NAT: Bleibt
    zwischen zwei Firewalls auf einem Weg je Seite genau ein Tunnel übrig, ist es derselbe."""
    left: dict[tuple[int, int], list[Tunnel]] = defaultdict(list)
    for row in rows:
        if row.partner is None and row.gate.unit is not None and row.unit is not None:
            left[row.gate.unit, row.unit].append(row)
    for (a, b), ours in left.items():
        theirs = left.get((b, a), [])
        if a >= b or not any(row.by for row in (*ours, *theirs)):
            continue
        for way in ("internet", "eigen", None):
            # Zuletzt, was übrig ist, wenn ein Ende seinen Weg nicht kennt
            one, two = (
                [row for row in side if row.partner is None and way in (None, row.seen_way)]
                for side in (ours, theirs)
            )
            if len(one) == len(two) == 1 and (way or "" in (one[0].seen_way, two[0].seen_way)):
                one[0].partner, two[0].partner = two[0], one[0]
                known = one[0].seen_way or two[0].seen_way
                one[0].seen_way = two[0].seen_way = known


def _chosen_ways(db: Session, rows: list[Tunnel]) -> None:
    """Von Hand Festgelegtes, an welchem Ende auch immer"""
    chosen = {(row.fortigate_id, row.tunnel): row for row in db.scalars(select(RackTunnelWay))}
    for row in rows:
        both = [row] if row.partner is None else [row, row.partner]
        found = [own for end in both if (own := chosen.get((end.gate.id, end.name)))]
        row.way_by = max(found, key=lambda own: (own.at, own.id), default=None)


class TunnelRow(BaseModel):
    """Ein Tunnel zum Ansehen und Zuordnen"""

    gate_id: int
    unit_id: int
    name: str
    interface: str
    # leer: Einwahl
    remote: str
    state: State
    peer_id: int | None
    # Name der Gegenseite; bei „fehlt“ die FortiGate aus dem Monitoring
    peer: str
    by: str
    by_oid: str | None
    at: datetime | None
    can_edit: bool
    way: Way
    way_name: str
    # Was die Adressen sagen
    seen_way: Way
    # Von Hand festgelegt; sonst leer
    way_by: str
    way_by_oid: str | None
    way_at: datetime | None
