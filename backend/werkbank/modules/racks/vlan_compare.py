"""Vergleicht die eingetragenen VLANs der Switches mit den gelesenen (spec.md 8d).

Gerechnet wird bei jeder Anzeige neu. Abweichungen gibt es nur bei einem vollständigen, höchstens
einen Tag alten Stand. Ein Anschluss ohne Eintrag weicht nicht ab, sondern ist ein Angebot: VLANs
einzutragen ist freiwillig.
"""

import hashlib
from collections import defaultdict
from collections.abc import Collection, Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime
from functools import cached_property, lru_cache

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from werkbank.modules.network.models import NetVlan
from werkbank.modules.network.vlans import same_place
from werkbank.modules.racks.models import RackDevice, RackPort, RackPortGroup, RackStack
from werkbank.modules.racks.poe import ports_text
from werkbank.modules.racks.port_vlans import WITH_VLANS, PortVlans, sites_of, stored
from werkbank.modules.racks.ports import port_name
from werkbank.modules.racks.supply import POWER
from werkbank.modules.racks.vlan_match import (
    Matched,
    OwnPort,
    ReadPort,
    match_ports,
    members_of,
    read_ports,
)
from werkbank.modules.racks.vlan_models import (
    HELD,
    RackVlanDecision,
    RackVlanPort,
    RackVlanPortLink,
    RackVlanReading,
    RackVlanSource,
)
from werkbank.modules.racks.vlan_readings import State, state_of

# Ab Werk steht jeder Anschluss darin; dafür muss niemand etwas eintragen
DEFAULT_VLAN = 1
KEPT = "gelassen"
SAID_MAX = 300


@lru_cache(maxsize=256)
def _ranges(numbers: frozenset[int]) -> str:
    """Dieselbe Liste steht oft an Hunderten Anschlüssen"""
    return ports_text(numbers)


@dataclass(frozen=True)
class Side:
    """VLANs eines Anschlusses als Nummern"""

    untagged: int | None = None
    tagged: frozenset[int] = frozenset()
    everything: bool = False
    # Am Switch steht VLAN 1, über den Uplink ist es dieses (vlan_uplink.py)
    via: int | None = None

    @property
    def net(self) -> int | None:
        """Das VLAN, in dem Geräte ohne Kennzeichnung wirklich sind"""
        return self.untagged if self.via is None else self.via

    @property
    def empty(self) -> bool:
        return self.untagged is None and not self.tagged and not self.everything

    def text(self) -> str:
        """„untagged 20, tagged 30, 40-42“"""
        parts = []
        if self.untagged is not None:
            behind = f" (über Uplink {self.via})" if self.via is not None else ""
            parts.append(f"untagged {self.untagged}{behind}")
        if self.everything:
            parts.append("alle VLANs")
        elif self.tagged:
            parts.append(f"tagged {_ranges(self.tagged)}")
        return ", ".join(parts) or "kein VLAN"


@dataclass
class PortState:
    """Ein Anschluss, zu dem es etwas Gelesenes gibt"""

    port: OwnPort
    entered: Side
    found: Side
    read: ReadPort
    differs: bool = False
    # VLAN 1, und niemand weiß, wohin es führt: Der Eintrag bleibt untagged, wie er ist
    unclear: bool = False
    # Beim Umstellen wird aus dem eingetragenen VLAN 1 das VLAN hinter dem Uplink
    replaced: bool = False
    # Wie `entered`, mit den Kennungen der VLANs
    stored: PortVlans = field(default_factory=PortVlans)
    # Bewusst so gelassen, und seitdem hat sich nichts geändert
    kept: RackVlanDecision | None = None
    # „fest“, „radius“ oder leer; zählt nur an umgestellten Switches
    mode: str = ""

    @property
    def held(self) -> bool:
        return self.mode == HELD

    @property
    def name(self) -> str:
        return port_name(self.port.prefix, self.port.number)

    @property
    def offered(self) -> bool:
        """Nur gelesen; wer den Anschluss bewusst so lässt, will es nicht mehr angeboten haben"""
        return self.entered.empty and self.kept is None

    @cached_property
    def value(self) -> str:
        """Fingerabdruck: Ändert sich eine Seite, zählt die Abweichung als neu"""
        text = f"{self.entered.text()}|{self.found.text()}"
        return hashlib.sha256(text.encode()).hexdigest()


def source_key(reading: RackVlanReading) -> str:
    return f"{reading.kind}:{reading.key}"


@dataclass(frozen=True)
class UplinkWay:
    """Ein Anschluss mit VLAN 1, dessen anderes Ende ein anderes VLAN hat"""

    port_id: int
    device_id: int
    device: str
    port: str
    # „sw-1, SFP 2“
    to: str
    number: int
    # Am anderen Ende nur eingetragen, nicht gelesen: zählt nur für diesen Pflegebereich
    entered: bool = False
    area_id: int | None = None


@dataclass(frozen=True)
class Uplink:
    """Wohin VLAN 1 an einem Switch führt"""

    ways: tuple[UplinkWay, ...] = ()
    # Es gibt einen Weg, der nicht zählt, weil er in einem anderen Pflegebereich nur eingetragen ist
    foreign: bool = False
    # Ein Switch ist verbunden, sein VLAN dort aber weder gelesen noch eingetragen
    silent: bool = False
    # Eine Firewall oder ein Router nimmt es als VLAN 1 entgegen, und nichts spricht dagegen
    real: bool = False

    @property
    def number(self) -> int | None:
        numbers = {way.number for way in self.ways}
        return numbers.pop() if len(numbers) == 1 else None


@dataclass
class SwitchState:
    device: RackDevice
    site_id: int | None
    source: RackVlanSource | None = None
    reading: RackVlanReading | None = None
    state: State = "keine_daten"
    ports: list[PortState] = field(default_factory=list)
    # Gelesen, aber keinem Anschluss zugeordnet; bei einem Stack für alle Mitglieder gleich
    loose: list[ReadPort] = field(default_factory=list)
    # An mindestens einem Anschluss steht schon ein VLAN
    entered: bool = False
    own_ports: list[OwnPort] = field(default_factory=list)
    # Nummern aus der VLAN-Liste des Switches
    on_switch: frozenset[int] = frozenset()
    # Anschluss → was dort vom Üblichen abweicht (vlan_auto.py)
    marks: dict[int, RackVlanPort] = field(default_factory=dict)
    # None: An keinem Anschluss ist VLAN 1 gelesen
    uplink: Uplink | None = None

    @property
    def on_default(self) -> list[PortState]:
        """Anschlüsse, an denen untagged VLAN 1 gelesen ist"""
        if not self.usable:
            return []
        return [
            port
            for port in self.ports
            if port.found.untagged == DEFAULT_VLAN and not port.read.skip
        ]

    @property
    def open_uplink(self) -> bool:
        """An einem Anschluss steht ein VLAN, und niemand weiß (mehr), ob VLAN 1 dorthin führt"""
        return any(port.unclear for port in self.ports)

    @property
    def lost(self) -> bool:
        """Niemand weiß, wohin VLAN 1 führt: Die Enden nennen verschiedene VLANs, oder der größte
        Teil des Switches steht darin, und es fehlt das Kabel nach oben. Bei einzelnen Anschlüssen
        ohne Kabel nach oben zählt dagegen, was gelesen ist."""
        if self.uplink is None or self.uplink.number is not None:
            return False
        if self.uplink.ways:
            return True
        read = sum(not port.read.skip for port in self.ports)
        return not self.uplink.real and 2 * len(self.on_default) > read

    @property
    def why_unclear(self) -> str:
        """Woran es liegt, dass niemand weiß, wohin VLAN 1 führt"""
        if self.uplink is None or self.uplink_state != "unklar":
            return ""
        if self.uplink.ways:
            return "wege"
        if self.uplink.foreign:
            return "bereich"
        if self.uplink.real:
            return "firewall"
        return "stand" if self.uplink.silent else "kabel"

    @property
    def uplink_state(self) -> str:
        """„vlan1“: Es führt eindeutig in ein anderes VLAN. „unklar“: Das muss jemand klären."""
        if self.uplink is not None and self.uplink.number is not None:
            return "vlan1"
        return "unklar" if self.lost or self.open_uplink else ""

    @property
    def auto(self) -> bool:
        """Gelesenes steht von selbst am Anschluss. Ohne Quelle oder mit einer anderen als beim
        Umstellen pflegt man wieder von Hand."""
        return (
            self.device.vlans_auto
            and self.reading is not None
            and self.device.vlans_source == source_key(self.reading)
        )

    @property
    def fed(self) -> list[PortState]:
        """Anschlüsse, deren VLANs vom Switch kommen. Was er nicht meldet, bleibt von Hand."""
        if not self.auto:
            return []
        return [port for port in self.ports if not port.held and not port.read.skip]

    @property
    def usable(self) -> bool:
        return self.reading is not None and self.state == "aktuell"

    @property
    def deviations(self) -> list[PortState]:
        """Wo etwas anderes eingetragen ist, auch die bewusst so gelassenen. Kommen die VLANs vom
        Switch, weichen nur festgehaltene Anschlüsse ab."""
        if self.auto:
            return [port for port in self._differing if port.held]
        return [port for port in self._differing if not port.offered]

    @property
    def to_decide(self) -> list[PortState]:
        """Beim Umstellen zu entscheiden: Dort steht danach etwas anderes als jetzt"""
        return [
            port
            for port in self.ports
            if self.usable and (port.replaced or (port.differs and not port.offered))
        ]

    @property
    def offer(self) -> list[PortState]:
        """Gelesen, aber an diesem Anschluss steht noch nichts"""
        return [] if self.auto else [port for port in self._differing if port.offered]

    @property
    def _differing(self) -> list[PortState]:
        return [port for port in self.ports if port.differs] if self.usable else []


@dataclass(frozen=True)
class Looked:
    """Nummern an einem Standort nachgeschlagen: Einträge, unbekannte und mehrdeutige Nummern"""

    ids: set[int]
    missing: list[int]
    unclear: list[int]


class Vlans:
    """Die VLAN-Liste: Nummer am Standort → Eintrag"""

    def __init__(self, db: Session) -> None:
        self.rows: dict[int, NetVlan] = {row.id: row for row in db.scalars(select(NetVlan))}
        self._numbers: dict[int, list[NetVlan]] = defaultdict(list)
        for row in self.rows.values():
            self._numbers[row.number].append(row)
        self._looked: dict[tuple[frozenset[int], int | None], Looked] = {}

    def at(self, number: int, site_id: int | None) -> list[NetVlan]:
        """Mehr als eins nur bei einem Switch ohne Standort"""
        return [row for row in self._numbers[number] if same_place(row.site_id, site_id)]

    def look_up(self, numbers: frozenset[int], site_id: int | None) -> Looked:
        """Gemerkt: Dieselbe Liste steht oft an vielen Anschlüssen"""
        key = numbers, site_id
        if key not in self._looked:
            out = Looked(set(), [], [])
            for number in sorted(numbers):
                rows = self.at(number, site_id)
                if len(rows) == 1:
                    out.ids.add(rows[0].id)
                elif rows:
                    out.unclear.append(number)
                elif number != DEFAULT_VLAN:
                    out.missing.append(number)
            self._looked[key] = out
        return self._looked[key]


def _same(entered: Side, found: Side, on_switch: frozenset[int]) -> bool:
    untagged = found.net
    if found.via in found.tagged:
        # Was untagged ankommt, geht nicht zugleich tagged
        found = replace(found, tagged=found.tagged - {found.via})
    if entered.untagged is None and untagged == DEFAULT_VLAN:
        untagged = None
    if entered.untagged != untagged:
        return False
    if entered.everything != covers(entered, found, on_switch):
        return False
    # Auch tagged muss niemand das VLAN ab Werk eintragen
    return entered.everything or entered.tagged in (found.tagged, found.tagged - {DEFAULT_VLAN})


def _judge(state: SwitchState, kept: Mapping[int, RackVlanDecision]) -> None:
    """Vergleicht jeden Anschluss, sobald feststeht, wohin VLAN 1 führt"""
    uplink, lost = state.uplink or Uplink(), state.lost
    for item in state.ports:
        found, entered = item.found, item.entered
        if state.usable and found.untagged == DEFAULT_VLAN and not item.read.skip:
            held = state.auto and item.held
            opened = item.stored.open_untagged is not None and not held
            if uplink.number is not None:
                item.found = found = replace(found, via=uplink.number)
                # Wer VLAN 1 so eingetragen hat, wie es am Switch steht, muss nichts ändern. Ein
                # festgehaltener Anschluss ohne Eintrag war vorher schon in Ordnung.
                fine = (DEFAULT_VLAN, None) if held else () if state.auto else (DEFAULT_VLAN,)
                item.replaced = not state.auto and entered.untagged == DEFAULT_VLAN
                if entered.untagged in fine:
                    found = replace(found, untagged=entered.untagged, via=None)
            elif (lost or item.stored.uplink) and (
                entered.untagged not in (None, DEFAULT_VLAN) or opened
            ):
                # Was über den Uplink kam, bleibt auch dann, wenn nur der Weg gerade fehlt
                item.unclear = True
                found = replace(found, untagged=entered.untagged)
        item.differs = not item.read.skip and not _same(entered, found, state.on_switch)
        decision = kept.get(item.port.id)
        if item.differs and decision is not None and decision.value == item.value:
            item.kept = decision


def covers(entered: Side, found: Side, on_switch: frozenset[int]) -> bool:
    """Gibt der Anschluss alle VLANs weiter? Zabbix meldet das nur als Liste: Dann gilt ein
    eingetragenes „alle“, wenn die Liste jedes VLAN des Switches enthält."""
    if found.everything:
        return True
    needed = on_switch - {DEFAULT_VLAN}
    return entered.everything and bool(needed) and needed <= found.tagged | {found.untagged}


def _sources(
    db: Session, devices: Collection[RackDevice]
) -> Mapping[int, tuple[RackVlanSource, RackVlanReading | None]]:
    """Gerät → Quelle; die eigene geht der des Stacks vor"""
    stack_ids = {row.stack_id for row in devices if row.stack_id is not None}
    rows = db.execute(
        select(RackVlanSource, RackVlanReading)
        .outerjoin(RackVlanReading, RackVlanReading.id == RackVlanSource.reading_id)
        .where(
            or_(
                RackVlanSource.device_id.in_({row.id for row in devices}),
                RackVlanSource.stack_id.in_(stack_ids),
            )
        )
    ).all()
    own: dict[int, tuple[RackVlanSource, RackVlanReading | None]] = {}
    stacks: dict[int, tuple[RackVlanSource, RackVlanReading | None]] = {}
    for source, reading in rows:
        if source.device_id is not None:
            own[source.device_id] = (source, reading)
        elif source.stack_id is not None:
            stacks[source.stack_id] = (source, reading)
    out = {}
    for device in devices:
        pair = own.get(device.id) or stacks.get(device.stack_id or 0)
        if pair is not None:
            out[device.id] = pair
    return out


def own_ports(db: Session, device_ids: Collection[int]) -> dict[int, list[OwnPort]]:
    out: dict[int, list[OwnPort]] = defaultdict(list)
    for port_id, device_id, prefix, number, label in db.execute(
        select(
            RackPort.id,
            RackPortGroup.device_id,
            RackPortGroup.prefix,
            RackPort.number,
            RackPort.label,
        )
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .where(RackPortGroup.device_id.in_(device_ids), RackPortGroup.kind != POWER)
        .order_by(RackPortGroup.sort, RackPortGroup.id, RackPort.number)
    ).all():
        out[device_id].append(OwnPort(port_id, device_id, prefix, number, label))
    return out


def _side(item: PortVlans, vlans: Vlans) -> Side:
    def number(vlan_id: int) -> int:
        return vlans.rows[vlan_id].number

    return Side(
        number(item.untagged) if item.untagged in vlans.rows else None,
        frozenset(number(vlan_id) for vlan_id in item.tagged if vlan_id in vlans.rows),
        item.everything,
    )


def switch_states(
    db: Session,
    vlans: Vlans,
    now: datetime,
    device_ids: Collection[int] | None = None,
    trial: tuple[RackVlanSource, RackVlanReading] | None = None,
) -> list[SwitchState]:
    """Alle Switches mit ihrem Vergleich, nach Namen. `device_ids`: nur diese. `trial`: So sähe es
    mit dieser Quelle aus, ohne sie zu speichern."""
    # Erst hier: vlan_uplink.py braucht seinerseits dieses Modul
    from werkbank.modules.racks.vlan_uplink import find_uplinks

    out = read_states(db, vlans, now, device_ids, trial)
    find_uplinks(db, vlans, now, out)
    kept = {
        row.port_id: row
        for row in db.scalars(select(RackVlanDecision).where(RackVlanDecision.active.is_(True)))
    }
    for state in out:
        _judge(state, kept)
    return out


def read_states(
    db: Session,
    vlans: Vlans,
    now: datetime,
    device_ids: Collection[int] | None = None,
    trial: tuple[RackVlanSource, RackVlanReading] | None = None,
) -> list[SwitchState]:
    """Eingetragenes und Gelesenes je Anschluss, noch ohne Vergleich"""
    query = select(RackDevice).where(RackDevice.kind == WITH_VLANS)
    if device_ids is not None:
        query = query.where(RackDevice.id.in_(device_ids))
    switches = list(db.scalars(query.order_by(RackDevice.name)))
    sources: Mapping[int, tuple[RackVlanSource, RackVlanReading | None]] = (
        _sources(db, switches) if trial is None else {device.id: trial for device in switches}
    )
    sites = sites_of(db, [row.id for row in switches])
    # Auch die übrigen Mitglieder eines Stacks: Zuordnen lässt er sich nur als Ganzes
    stack_ids = {row.stack_id for row in switches if row.stack_id is not None}
    mates = list(
        db.scalars(
            select(RackDevice).where(
                RackDevice.stack_id.in_(stack_ids), RackDevice.kind == WITH_VLANS
            )
        )
    )
    shown = {row.id for row in switches} | {row.id for row in mates}
    ports = own_ports(db, shown)
    entered = stored(db, {port.id for rows in ports.values() for port in rows})
    by_hand: dict[int, dict[str, int]] = defaultdict(dict)
    for link in db.scalars(select(RackVlanPortLink)):
        by_hand[link.source_id][link.read_port] = link.port_id
    marks = {
        row.port_id: row
        for row in db.scalars(select(RackVlanPort).where(RackVlanPort.port_id.in_(entered)))
    }
    matched: dict[int, Matched] = {}
    out = []
    for device in switches:
        state = SwitchState(device=device, site_id=sites.get(device.id))
        state.own_ports = ports[device.id]
        state.marks = {port.id: marks[port.id] for port in state.own_ports if port.id in marks}
        # Fehlt einer, hat ihn gerade jemand gelöscht
        sides = {
            port.id: _side(entered.get(port.id, PortVlans()), vlans) for port in state.own_ports
        }
        state.entered = any(not side.empty for side in sides.values())
        out.append(state)
        pair = sources.get(device.id)
        if pair is None:
            continue
        state.source, state.reading = pair
        if state.reading is None:
            continue
        state.state = state_of(state.reading, now)
        source, data = state.source, state.reading.data or {}
        if source.id not in matched:
            reads = read_ports(data)
            group = [row for row in mates if row.stack_id == source.stack_id]
            if source.stack_id is None:
                # Eigene Quelle: Nur wenn sie mehrere Mitglieder meldet, zählt die Nummer im Stack
                group = [device]
            members = {
                row.stack_no: row.id
                for row in group
                if row.stack_no is not None
                and (source.stack_id is not None or members_of(reads) > 1)
            }
            matched[source.id] = match_ports(
                reads,
                [port for row in group for port in ports[row.id]],
                members,
                by_hand[source.id],
            )
        found = matched[source.id]
        state.loose = found.loose
        on_switch = frozenset(vlan[0] for vlan in data.get("vlans") or [])
        state.on_switch = on_switch
        for port in state.own_ports:
            read = found.pairs.get(port.id)
            if read is None:
                continue
            side = Side(read.untagged, read.tagged, read.everything)
            item = PortState(
                port=port,
                entered=sides[port.id],
                found=side,
                read=read,
                stored=entered.get(port.id, PortVlans()),
                mode=marks[port.id].mode if port.id in marks else "",
            )
            state.ports.append(item)
    return out


def read_vlans(db: Session) -> list[tuple[str, int, str]]:
    """Gemeldete VLANs verknüpfter Switches: Switch oder Stack, Nummer, Name"""
    return [
        (device or stack or "", vlan[0], vlan[1] or "")
        for data, device, stack in db.execute(
            select(RackVlanReading.data, RackDevice.name, RackStack.name)
            .join(RackVlanSource, RackVlanSource.reading_id == RackVlanReading.id)
            .outerjoin(RackDevice, RackDevice.id == RackVlanSource.device_id)
            .outerjoin(RackStack, RackStack.id == RackVlanSource.stack_id)
            .order_by(func.lower(func.coalesce(RackDevice.name, RackStack.name)))
        ).all()
        for vlan in data.get("vlans") or []
    ]


# --- Übernehmen -------------------------------------------------------------------------------


@dataclass
class Taken:
    """Was am Anschluss stünde, wenn man das Gelesene übernimmt"""

    wanted: PortVlans
    # Nummern, zu denen es hier noch kein VLAN gibt
    missing: list[int]
    # Nummern, zu denen es mehrere gibt (Switch ohne Standort)
    unclear: list[int]

    @property
    def problem(self) -> str:
        if self.missing:
            return f"VLAN {ports_text(set(self.missing))} ist noch nicht angelegt"
        if self.unclear:
            numbers = ports_text(set(self.unclear))
            return f"VLAN {numbers} gibt es an mehreren Standorten, der Switch hat keinen"
        return ""


def taken(port: PortState, state: SwitchState, vlans: Vlans) -> Taken:
    wanted = PortVlans(everything=covers(port.entered, port.found, state.on_switch))
    wanted.uplink = port.found.via is not None
    # Ist der Weg unklar, bleibt der Eintrag; seine Nummer kann inzwischen angelegt sein
    number = port.stored.open_untagged if port.unclear else port.found.net
    untagged = frozenset() if number is None else frozenset({number})
    own = vlans.look_up(untagged, state.site_id)
    wanted.untagged = next(iter(own.ids), port.stored.untagged if port.unclear else None)
    tagged = port.found.tagged - {port.found.via}
    rest = vlans.look_up(frozenset() if wanted.everything else tagged, state.site_id)
    wanted.tagged = set(rest.ids)
    return Taken(wanted, own.missing + rest.missing, own.unclear + rest.unclear)
