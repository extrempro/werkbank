"""Was ein Access Point ausstrahlt und ob an seinem Switch-Anschluss die nötigen VLANs anliegen.

Nötig sind das VLAN seiner Verwaltung und die der SSIDs im Bridge-Modus; SSIDs im Tunnel laufen
über die FortiGate. Verglichen wird mit dem, was am Switch gelesen wurde (vlan_compare.py), und nur
an diesem einen Anschluss. Lässt sich das nicht sicher sagen, steht der Grund da statt eines
Ergebnisses. Gerechnet wird bei jeder Anzeige neu, an der FortiGate und am Switch ändert sich nie
etwas.
"""

from collections import defaultdict
from collections.abc import Collection, Iterable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.racks.cables import PortRef
from werkbank.modules.racks.models import RackDevice, RackStack
from werkbank.modules.racks.plan_models import (
    BY_HAND,
    MISSING,
    OFFLINE,
    ONLINE,
    PlanDevice,
    PlanSsid,
)
from werkbank.modules.racks.port_vlans import WITH_VLANS
from werkbank.modules.racks.vlan_compare import (
    DEFAULT_VLAN,
    Side,
    SwitchState,
    Vlans,
    own_ports,
    switch_states,
)
from werkbank.modules.racks.vlan_match import ReadPort, match_ports
from werkbank.modules.racks.vlan_models import RackVlanPortLink

# Leer: Die FortiGate kennt das Gerät nicht, es gibt nichts zu prüfen
CheckState = Literal["", "liegt_an", "fehlt", "teilweise", "nicht_pruefbar"]
Present = Literal["liegt_an", "fehlt", "nur_untagged"]
Neighbour = Literal["", "passt", "weicht_ab"]
MANAGEMENT = "Verwaltung des Access Points"


@dataclass
class Need:
    # 0: ohne Kennzeichnung, also das VLAN, das am Anschluss untagged liegt
    vlan: int
    why: list[str]
    # None: nicht zu prüfen
    present: Present | None = None


@dataclass
class Check:
    state: CheckState = ""
    reason: str = ""
    needs: list[Need] = field(default_factory=list)
    # Liegt an, braucht hier aber keine SSID
    more: list[int] = field(default_factory=list)
    # SSIDs, bei denen offen ist, welche VLANs RADIUS vergibt
    unclear: list[str] = field(default_factory=list)
    # VLAN, das untagged anliegt
    untagged: int | None = None
    read_at: datetime | None = None
    site_id: int | None = None
    neighbour: Neighbour = ""

    @property
    def missing(self) -> list[int]:
        return [need.vlan for need in self.needs if need.present not in (None, "liegt_an")]


@dataclass(frozen=True)
class Seat:
    """Ein Gerät und was über seinen Weg bekannt ist"""

    device: PlanDevice
    # Stand wie in der Liste: auch „unbekannt“, wenn die FortiGate nicht mehr abgefragt wird
    state: str
    placed: bool
    # Anschluss am Patchfeld eingetragen
    patched: bool
    end: PortRef | None


def ssids_of(device: PlanDevice, known: dict[str, PlanSsid]) -> list[PlanSsid] | None:
    """None: nicht gelesen"""
    listed = (device.wlan or {}).get("ssids")
    if listed is None or any(item["name"] not in known for item in listed):
        return None
    return [known[item["name"]] for item in listed]


def known_ssids(db: Session, gate_ids: Collection[int | None]) -> dict[int, dict[str, PlanSsid]]:
    out: dict[int, dict[str, PlanSsid]] = defaultdict(dict)
    for row in db.scalars(select(PlanSsid).where(PlanSsid.fortigate_id.in_(gate_ids))):
        out[row.fortigate_id][row.name] = row
    return out


def _needs(device: PlanDevice, ssids: Iterable[PlanSsid]) -> tuple[list[Need], list[str]]:
    found: dict[int, list[str]] = defaultdict(list)
    found[int((device.wlan or {}).get("mgmt_vlan") or 0)].append(MANAGEMENT)
    unclear = []
    for row in ssids:
        if not row.bridge:
            continue
        name = f"SSID {row.ssid}"
        for vlan in row.pool or [row.vlan]:
            found[vlan].append(name)
        if not row.radius:
            continue
        if row.radius_vlans is None:
            unclear.append(row.ssid)
        for vlan in row.named if row.radius_vlans is None else row.radius_vlans:
            if name not in found[vlan]:
                found[vlan].append(f"{name}, über RADIUS")
    return [Need(vlan, why) for vlan, why in sorted(found.items())], unclear


def _present(vlan: int, side: Side) -> Present:
    if vlan == 0:
        return "fehlt" if side.untagged is None else "liegt_an"
    if side.everything or vlan in side.tagged:
        return "liegt_an"
    return "nur_untagged" if side.untagged == vlan else "fehlt"


def _short(name: str) -> str:
    """„SW-1.example.com“ → „sw-1“"""
    return name.strip().split(".")[0].casefold()


class Neighbours:
    """An welchem Switch und Anschluss meldet sich ein Access Point (LLDP)?

    Nur ein eindeutiger Treffer zählt: Hersteller nennen Anschlüsse sehr verschieden."""

    def __init__(self, db: Session, states: Iterable[SwitchState]) -> None:
        self.states = {state.device.id: state for state in states}
        self.switches = list(db.scalars(select(RackDevice).where(RackDevice.kind == WITH_VLANS)))
        self.stacks = {row.id: row.name for row in db.scalars(select(RackStack))}
        self.by_hand: dict[int, dict[str, int]] = defaultdict(dict)
        for link in db.scalars(select(RackVlanPortLink)):
            self.by_hand[link.source_id][link.read_port] = link.port_id
        stack_ids = {state.device.stack_id for state in self.states.values()} - {None}
        near = {row.id for row in self.switches if row.stack_id in stack_ids} | set(self.states)
        self.ports = own_ports(db, near)

    def _names(self, row: RackDevice) -> set[str]:
        return {_short(row.name), _short(self.stacks.get(row.stack_id or 0, ""))} - {""}

    def verdict(self, end: PortRef, lldp: dict[str, Any] | None) -> Neighbour:
        state = self.states.get(end.device_id)
        said = _short((lldp or {}).get("switch") or "")
        if state is None or lldp is None or not said:
            return ""
        own = state.device
        group = [
            row
            for row in self.switches
            if row.id == own.id or (own.stack_id is not None and row.stack_id == own.stack_id)
        ]
        names = {name for row in group for name in self._names(row)}
        if state.reading is not None and state.reading.name:
            names.add(_short(state.reading.name))
        if said not in names:
            other = any(said in self._names(row) for row in self.switches)
            return "weicht_ab" if other else ""
        found = {
            port_id
            for text in (lldp.get("port"), lldp.get("text"))
            if text and (port_id := self._port(state, group, str(text))) is not None
        }
        if len(found) != 1:
            return ""
        return "passt" if found == {end.id} else "weicht_ab"

    def _port(self, state: SwitchState, group: list[RackDevice], name: str) -> int | None:
        members = {row.stack_no: row.id for row in group if row.stack_no is not None}
        ports = [port for row in group for port in self.ports.get(row.id, [])]
        links = self.by_hand.get(state.source.id, {}) if state.source is not None else {}
        pairs = match_ports([ReadPort(name)], ports, members, links).pairs
        return next(iter(pairs), None)


def _no_way(seat: Seat) -> str:
    """Warum es keinen Anschluss am Switch gibt, den man ansehen könnte; leer: es gibt einen"""
    if (seat.device.wlan or {}).get("mesh"):
        return "Der Access Point hängt über Funk am Netz (Mesh), nicht an einem Kabel."
    if not seat.placed:
        return "Der Access Point hat noch keinen Platz und damit keinen Weg zum Switch."
    if not seat.patched:
        return "Es ist noch kein Anschluss am Patchfeld eingetragen."
    if seat.end is None:
        return "Der Weg endet am Patchfeld, es steckt noch kein Kabel zum Switch."
    if seat.end.device_kind != WITH_VLANS:
        return f"Der Weg endet an {seat.end.title}, das ist kein Switch."
    return ""


def _no_reading(state: SwitchState | None, end: PortRef) -> str:
    """Warum das am Switch Gelesene nicht zählt; leer: es zählt"""
    if state is None or state.reading is None or state.state == "keine_daten":
        return f"Für {end.device} werden keine VLANs gelesen."
    if state.state == "veraltet":
        return f"Die VLANs von {end.device} wurden vor mehr als einem Tag gelesen."
    if state.state == "unvollstaendig":
        return f"Die VLANs von {end.device} ließen sich zuletzt nicht vollständig lesen."
    port = next((row for row in state.ports if row.port.id == end.id), None)
    if port is None:
        return f"Zu {end.title} gibt es keinen gelesenen Anschluss. Ordne ihn am Switch zu."
    return f"{end.title}: {port.read.skip}." if port.read.skip else ""


def _judge(check: Check, seat: Seat, states: dict[int, SwitchState], near: Neighbours) -> None:
    reason, end = _no_way(seat), seat.end
    if reason or end is None:
        check.state, check.reason = "nicht_pruefbar", reason
        return
    state = states.get(end.device_id)
    check.neighbour = near.verdict(end, (seat.device.wlan or {}).get("lldp"))
    if check.neighbour == "weicht_ab":
        check.state = "nicht_pruefbar"
        check.reason = (
            f"Der Access Point meldet sich an einem anderen Anschluss als {end.title}. "
            "Stell zuerst den Weg richtig."
        )
        return
    reason = _no_reading(state, end)
    if reason or state is None or state.reading is None:
        check.state, check.reason = "nicht_pruefbar", reason
        return
    side = next(row.found for row in state.ports if row.port.id == end.id)
    for need in check.needs:
        need.present = _present(need.vlan, side)
    needed = {need.vlan for need in check.needs}
    check.more = [] if side.everything else sorted(side.tagged - needed - {DEFAULT_VLAN})
    check.untagged = side.untagged
    check.read_at, check.site_id = state.reading.read_at, state.site_id
    check.state = "fehlt" if check.missing else "teilweise" if check.unclear else "liegt_an"


def check_all(db: Session, vlans: Vlans, seats: Iterable[Seat], now: datetime) -> dict[int, Check]:
    """Gerät → Ergebnis, für alle zugleich"""
    seats = list(seats)
    known = known_ssids(db, {seat.device.fortigate_id for seat in seats})
    ids = {
        seat.end.device_id
        for seat in seats
        if seat.end is not None and seat.end.device_kind == WITH_VLANS
    }
    found = switch_states(db, vlans, now, ids) if ids else []
    states, near = {state.device.id: state for state in found}, Neighbours(db, found)
    out: dict[int, Check] = {}
    for seat in seats:
        device, check = seat.device, Check()
        out[device.id] = check
        if device.source == BY_HAND or device.wlan is None:
            continue
        ssids = ssids_of(device, known.get(device.fortigate_id or 0, {}))
        if seat.state not in (ONLINE, OFFLINE):
            check.state = "nicht_pruefbar"
            check.reason = (
                "Die FortiGate kennt dieses Gerät nicht mehr."
                if seat.state == MISSING
                else "Die FortiGate ließ sich zuletzt nicht lesen."
            )
        elif ssids is None:
            check.state = "nicht_pruefbar"
            check.reason = "Die SSIDs ließen sich nicht aus der FortiGate lesen."
        else:
            check.needs, check.unclear = _needs(device, ssids)
            _judge(check, seat, states, near)
    return out
