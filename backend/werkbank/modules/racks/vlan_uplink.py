"""Wohin führt VLAN 1 an einem Switch? (spec.md 8d)

Viele Switches auf den Etagen führen alles ohne Kennzeichnung in VLAN 1, und erst der Switch
darüber steckt es in ein anderes: Der Uplink ist hier untagged 1, dort untagged 20. Die Geräte sind
dann in VLAN 20, obwohl der Switch „1“ meldet. Die Werkbank folgt dafür den eingetragenen Kabeln.

Gesucht wird immer von allen Switches mit VLAN 1 aus. Sonst hinge die Antwort davon ab, wer fragt.

Trifft VLAN 1 am anderen Ende wieder auf VLAN 1, geht es dort weiter; die Mitglieder eines Stacks
gehören zusammen. Alles, was so verbunden ist, bildet einen Verbund mit derselben Antwort. Nennen
seine Enden verschiedene VLANs, rät die Werkbank nicht.
"""

from collections import defaultdict
from collections.abc import Iterable
from datetime import datetime

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from werkbank.core.sessions import now_utc
from werkbank.modules.racks.cables import PortRef
from werkbank.modules.racks.models import RackDevice, RackPort
from werkbank.modules.racks.port_vlans import WITH_VLANS, stored
from werkbank.modules.racks.vlan_compare import (
    DEFAULT_VLAN,
    PortState,
    SwitchState,
    Uplink,
    UplinkWay,
    Vlans,
    read_states,
    switch_states,
)
from werkbank.modules.racks.way_ends import uplinks

# Dahinter gibt es keine gelesenen VLANs mehr
GATEWAYS = ("router", "firewall")

# Ein Stack oder ein einzelner Switch
Node = tuple[str, int]


def _node(device: RackDevice) -> Node:
    return ("geraet", device.id) if device.stack_id is None else ("stack", device.stack_id)


class _Groups:
    """Verbundene Switches: Jeder zeigt auf einen Vertreter seines Verbunds"""

    def __init__(self) -> None:
        self._parent: dict[Node, Node] = {}

    def of(self, node: Node) -> Node:
        while (up := self._parent.get(node, node)) != node:
            node = up
        return node

    def join(self, left: Node, right: Node) -> None:
        self._parent[self.of(left)] = self.of(right)


def _passes_tagged(port: PortState) -> bool:
    """Gibt VLAN 1 mit Kennzeichnung weiter"""
    found = port.found
    return found.untagged != DEFAULT_VLAN and (found.everything or DEFAULT_VLAN in found.tagged)


class _Search:
    def __init__(self, db: Session, vlans: Vlans, now: datetime) -> None:
        self.db, self.vlans, self.now = db, vlans, now
        self.states: dict[int, SwitchState] = {}
        self.groups = _Groups()
        self.ways: dict[Node, dict[int, UplinkWay]] = defaultdict(dict)
        self.real: set[Node] = set()
        self.silent: set[Node] = set()

    def run(self, start: Iterable[SwitchState]) -> None:
        todo = [state for state in start if state.on_default]
        for state in start:
            self.states[state.device.id] = state
        done: set[int] = set()
        # Jeder Switch kommt nur einmal dran, auch wenn die Kabel im Kreis führen
        while todo := [row for row in self._with_mates(todo) if row.device.id not in done]:
            done |= {state.device.id for state in todo}
            todo = self._step(todo)

    def _load(self, device_ids: set[int]) -> None:
        missing = device_ids - self.states.keys()
        if missing:
            for state in read_states(self.db, self.vlans, self.now, missing):
                self.states[state.device.id] = state

    def _with_mates(self, states: list[SwitchState]) -> list[SwitchState]:
        stacks = {state.device.stack_id for state in states} - {None}
        if not stacks:
            return states
        ids = {state.device.id for state in states} | set(
            self.db.scalars(
                select(RackDevice.id).where(
                    RackDevice.stack_id.in_(stacks), RackDevice.kind == WITH_VLANS
                )
            )
        )
        self._load(ids)
        return [self.states[key] for key in sorted(ids) if key in self.states]

    def _step(self, states: list[SwitchState]) -> list[SwitchState]:
        """Sieht nach, was an den anderen Enden steht; liefert, wo VLAN 1 weitergeht"""
        plain = {port.port.id: (state, port) for state in states for port in state.on_default}
        tagged = {
            port.port.id: state
            for state in states
            if state.usable
            for port in state.ports
            if not port.read.skip and _passes_tagged(port)
        }
        cabled = set(
            self.db.scalars(
                select(RackPort.id).where(
                    RackPort.id.in_({*plain, *tagged}),
                    or_(RackPort.cable_id.is_not(None), RackPort.panel_port_id.is_not(None)),
                )
            )
        )
        ends = uplinks(self.db, cabled)
        self._load({end.device_id for end in ends.values() if end.device_kind == WITH_VLANS})
        numbers, entered = self._numbers(end for key, end in ends.items() if key in plain)
        further = []
        for port_id, end in ends.items():
            if port_id in tagged:
                if end.device_kind in GATEWAYS:
                    self.real.add(_node(tagged[port_id].device))
                continue
            state, port = plain[port_id]
            node = _node(state.device)
            if end.device_kind in GATEWAYS:
                self.real.add(node)
            number = numbers.get(end.id)
            if number is None and end.device_kind == WITH_VLANS:
                self.silent.add(node)
            if number == DEFAULT_VLAN:
                far = self.states[end.device_id]
                self.groups.join(node, _node(far.device))
                further.append(far)
            elif number is not None:
                self.ways[node][port_id] = UplinkWay(
                    port_id,
                    state.device.id,
                    state.device.name,
                    port.name,
                    end.title,
                    number,
                    end.id in entered,
                    self.states[end.device_id].device.area_id,
                )
        return further

    def _numbers(self, ends: Iterable[PortRef]) -> tuple[dict[int, int], set[int]]:
        """Anschluss am anderen Ende → VLAN untagged: gelesen, sonst eingetragen; dazu, wo es nur
        eingetragen ist"""
        out, rest = dict[int, int](), set[int]()
        for end in ends:
            far = self.states.get(end.device_id)
            if far is None:
                continue
            read = next((row for row in far.ports if row.port.id == end.id), None)
            if far.usable and read is not None and not read.read.skip:
                if read.found.untagged is not None:
                    out[end.id] = read.found.untagged
            elif read is not None and read.found.untagged == DEFAULT_VLAN:
                # Zuletzt stand auch dort VLAN 1: Was eingetragen ist, kam von weiter oben
                out[end.id] = DEFAULT_VLAN
            else:
                rest.add(end.id)
        for port_id, item in stored(self.db, rest).items() if rest else ():
            row = self.vlans.rows.get(item.untagged or 0)
            number = row.number if row is not None else item.open_untagged
            if item.uplink:
                # Das kam selbst nur über einen Uplink und belegt nichts
                number = DEFAULT_VLAN
            if number is not None:
                out[port_id] = number
        return out, rest

    def result(self, state: SwitchState) -> Uplink:
        group = self.groups.of(_node(state.device))
        ways = [
            way
            for node, found in self.ways.items()
            if self.groups.of(node) == group
            for way in found.values()
        ]
        # Eingetragenes zählt nur im eigenen Pflegebereich: So ändert niemand fremde Anschlüsse
        own = [way for way in ways if not way.entered or way.area_id == state.device.area_id]
        return Uplink(
            # Die eigenen zuerst
            tuple(sorted(own, key=lambda way: (way.device_id != state.device.id, way.port_id))),
            len(own) < len(ways),
            any(self.groups.of(node) == group for node in self.silent),
            any(self.groups.of(node) == group for node in self.real),
        )


def find_uplinks(db: Session, vlans: Vlans, now: datetime, states: list[SwitchState]) -> None:
    """Trägt an jedem Switch mit VLAN 1 ein, wohin es führt"""
    if not any(state.on_default for state in states):
        return
    known = {state.device.id for state in states}
    others = [row for row in read_states(db, vlans, now) if row.device.id not in known]
    search = _Search(db, vlans, now)
    search.run([*states, *others])
    for state in states:
        if state.on_default:
            state.uplink = search.result(state)


def over_uplink(db: Session, number: int, device_ids: set[int]) -> set[int]:
    """Anschlüsse dieser Switches, die nur über den Uplink in diesem VLAN sind"""
    if not device_ids:
        return set()
    return {
        port.port.id
        for state in switch_states(db, Vlans(db), now_utc(), device_ids)
        for port in state.on_default
        if port.found.via == number
    }
