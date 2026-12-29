"""IPsec-Tunnel zwischen den Firewalls im Netzplan.

Grundlage ist die gelesene Konfiguration der FortiGates; ob ein Tunnel gerade steht, sagt sie
nicht. Die Gegenseite ergibt sich aus der eingetragenen Adresse, wenn sie an genau einer anderen
FortiGate steht. Bei Einwahl, DynDNS oder NAT geht das nicht: Dann ordnet sie jemand einmal zu.
Tunnel sind keine Kabel und zählen nicht beim Ausfall. Sehen darf sie nur, wer auch die FortiGates
im IT-Monitoring sieht (`sees_tunnels`).
"""

from collections import defaultdict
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
from werkbank.modules.racks.neighbor_models import RackTunnelPeer

# erkannt: über die Adresse; zugeordnet: von Hand; fehlt: erkannt, aber nicht im Plan;
# fremd: gehört nicht zu uns; offen: Gegenseite unbekannt
State = Literal["erkannt", "zugeordnet", "fehlt", "fremd", "offen"]
# So steht „jede Adresse“ in der Konfiguration, also Einwahl
ANY = ("", "0.0.0.0")  # noqa: S104


def sees_tunnels(user: CurrentUser) -> bool:
    return user.has_any_role(Role.FORTIGATE_READER)


class TunnelOut(BaseModel):
    """Alle Tunnel zwischen zwei Firewalls"""

    a: int
    b: int
    # Namen der Tunnel auf beiden Seiten
    names_a: list[str]
    names_b: list[str]


@dataclass
class Gate:
    id: int
    name: str
    # Geräte im Plan, bei HA auch mehrere; das erste steht für die Firewall
    units: list[int]
    # (Interface, Adresse)
    addresses: list[tuple[str, str]]
    tunnels: list[dict[str, Any]]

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


@dataclass
class Tunnels:
    rows: list[Tunnel] = field(default_factory=list)

    def links(self) -> list[TunnelOut]:
        names: dict[tuple[int, int], tuple[set[str], set[str]]] = {}
        for row in self.rows:
            if row.gate.unit is None or row.unit is None or row.gate.unit == row.unit:
                continue
            low, high = sorted((row.gate.unit, row.unit))
            sides = names.setdefault((low, high), (set(), set()))
            sides[0 if row.gate.unit == low else 1].add(row.name)
        return [
            TunnelOut(a=a, b=b, names_a=sorted(one), names_b=sorted(two))
            for (a, b), (one, two) in sorted(names.items())
        ]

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
    """`serials`: Seriennummer → Gerät im Plan. Aus dem Stand kommen nur zwei Teile, der Rest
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
    for row in rows:
        found = owners.get(row.remote, []) if row.remote not in ANY else []
        # Dieselbe Adresse an zwei Geräten sagt nichts
        if len({gate.id for gate, _ in found}) == 1 and found[0][0].id != row.gate.id:
            row.peer = found[0][0]
            callers[row.peer.id, found[0][1]].append(row.gate)
    _dial_in(rows, callers)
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
    # Gegenseiten, die eine FortiGate schon hat
    fixed: dict[int, set[int]] = defaultdict(set)
    for row in rows:
        if row.peer is not None:
            fixed[row.gate.id].add(row.peer.id)
    for key, tunnels in waiting.items():
        found = {gate.id: gate for gate in callers.get(key, []) if gate.id not in fixed[key[0]]}
        if len(tunnels) == 1 and len(found) == 1:
            ((peer, tunnels[0].peer),) = found.items()
            fixed[key[0]].add(peer)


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
    return Tunnels(rows)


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
