"""Wem gehört eine genutzte Adresse? Gefunden über Zabbix, die FortiGates und das DNS.

Sicher ist ein Gerät nur über die Seriennummer (auf beiden Seiten genau einmal), über die
Zuordnung von Hand im IT-Monitoring oder als Interface einer FortiGate. Gleiche Namen sind nur
ein Vorschlag. Eingetragen wird nichts von selbst (used_api.py).

Namen von Hosts sieht nur, wer den Host im IT-Monitoring sieht, FortiGates nur mit „FortiGate
lesen“, Geräte nur mit „Racks & Kabel“ bzw. IT-Bestand. Was die Person nicht sehen darf, nennt ihr
auch kein Gerät; es verhindert nur, dass eine Zuordnung als sicher gilt.
"""

import ipaddress
from collections import Counter, defaultdict
from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING, Literal

from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import InventoryHardware
from werkbank.modules.network.behind import (
    INVENTORY_ROLES,
    BehindDevice,
    _hardware,
    _rack_devices,
    with_shared,
)
from werkbank.modules.network.device_links import may_read_racks
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.models import RackDevice

if TYPE_CHECKING:
    from werkbank.modules.monitoring.zabbix.models import ZbxHost
    from werkbank.modules.racks.bundles import Bundle

NAME_MAX = 120
OTHER = "Noch etwas anderes meldet diese Adresse"
SINGLE = "Der Name passt nur zu diesem Gerät, nicht zum ganzen Verbund"
OTHER_IN_DNS = "Das DNS nennt ein anderes Gerät"
HIDDEN = "Im IT-Monitoring, der Name ist für dich nicht sichtbar"
# Passen mehr Geräte, hilft die Auswahl nicht weiter
CHOICES_MAX = 10
FORTIGATE_ROLES = (Role.FORTIGATE_READER, Role.FORTIGATE_EDITOR)

# Gerät sicher, nur gleicher Name o. Ä., mehrere möglich, keins gefunden
Level = Literal["sicher", "vermutet", "mehrere", "ohne"]
# („rack“ oder „bestand“, Kennung); ein Gerät im Rack und im IT-Bestand zählt einmal, als „rack“
Key = tuple[Literal["rack", "bestand"], int]


class Finding(BaseModel):
    """Was über eine genutzte Adresse bekannt ist, soweit die Person es sehen darf"""

    level: Level
    # Vorschlag für den Namen, leer: keiner bekannt
    name: str
    reason: str
    device: BehindDevice | None = None
    # Bei „mehrere“ zur Auswahl
    choices: list[BehindDevice] = []
    # Adresse einer FortiGate im Netz
    gateway: bool = False


# --- FortiGates -------------------------------------------------------------------------------


@dataclass(frozen=True)
class GateAddress:
    gate_id: int
    gate: str
    interface: str


def gate_addresses(db: Session) -> dict[str, list[GateAddress]]:
    """Adressen der Interfaces aller abgerufenen FortiGates, aus dem letzten Stand"""
    from werkbank.modules.monitoring.fortigate.models import FgDevice, FgSnapshot

    # Nur die Interfaces: Die ganze Konfiguration ist groß
    latest = (
        select(FgSnapshot.data["interfaces"])
        .where(FgSnapshot.device_id == FgDevice.id)
        .order_by(FgSnapshot.taken_at.desc(), FgSnapshot.id.desc())
        .limit(1)
        .scalar_subquery()
    )
    out: dict[str, list[GateAddress]] = {}
    for gate_id, gate, interfaces in db.execute(
        select(FgDevice.id, FgDevice.name, latest)
        .where(FgDevice.enabled.is_(True))
        .order_by(FgDevice.position, FgDevice.id)
    ):
        for item in interfaces if isinstance(interfaces, list) else []:
            if not isinstance(item, dict):
                continue
            try:
                address = ipaddress.ip_interface(str(item.get("ip") or "")).ip
            except ValueError:
                continue
            found = GateAddress(gate_id, gate, plain_text(item.get("name"), 80))
            out.setdefault(str(address), []).append(found)
    return out


def _bundles(db: Session) -> dict[int, Bundle]:
    """Stacks und Cluster, denen Adressen gemeinsam gehören können: nur ohne ausgemusterte Geräte"""
    from werkbank.modules.racks.bundles import bundles

    retired = set(
        db.scalars(
            select(RackDevice.id)
            .join(InventoryHardware, InventoryHardware.id == RackDevice.hardware_id)
            .where(InventoryHardware.status != "aktiv")
        )
    )
    return {key: one for key, one in bundles(db).items() if not one.ids & retired}


def _gate_bundles(db: Session, bundles: Mapping[int, Bundle]) -> dict[int, Bundle]:
    """FortiGate → ihr Cluster. Nur wenn sie selbst genau diese Knoten meldet und jeder davon
    eingetragen ist: Eine andere FortiGate kann über dieselben Geräte Veraltetes sagen."""
    from werkbank.modules.racks.found_devices import all_firewalls, firewall_devices

    members = Counter(row.gate_id for row, _ in all_firewalls(db))
    out = {}
    for gate_id, devices in firewall_devices(db).items():
        bundle = bundles.get(min(devices, default=0))
        if bundle is None or bundle.kind != "cluster":
            continue
        if bundle.ids == devices and members[gate_id] == len(devices):
            out[gate_id] = bundle
    return out


@dataclass(frozen=True)
class SharedAddresses:
    """Welche Adressen einem Stack oder Cluster gemeinsam gehören"""

    bundles: Mapping[int, Bundle]
    # Adresse → Cluster, deren FortiGate sie an einem Interface hat; None: ohne Leserecht
    gates: dict[str, list[Bundle]] | None

    @classmethod
    def load(cls, db: Session, user: CurrentUser) -> SharedAddresses:
        rows = _bundles(db)
        if not user.has_any_role(*FORTIGATE_ROLES):
            return cls(rows, None)
        found = _gate_bundles(db, rows)
        return cls(
            rows,
            {
                address: [found[one.gate_id] for one in gates if one.gate_id in found]
                for address, gates in gate_addresses(db).items()
            }
            if found
            else {},
        )

    def holds(self, address: str, device_id: int) -> bool | None:
        bundle = self.bundles.get(device_id)
        if bundle is None:
            return False
        if bundle.kind == "stack":
            return device_id == bundle.main
        if self.gates is None:
            return None
        return any(device_id in one.ids for one in self.gates.get(address, ()))


# --- Geräte der Werkbank ----------------------------------------------------------------------


def _full(name: str) -> str:
    return name.strip().casefold().removesuffix(".")


def _short(name: str) -> str:
    return _full(name).split(".")[0]


def _serial(value: str) -> str:
    """Einheitlich geschrieben; leer bei Platzhaltern wie „N/A“, „Default string“ oder „0000“"""
    from werkbank.modules.monitoring.zabbix.inventory import norm_serial

    serial = norm_serial(value)
    real = any(char.isdigit() for char in serial) and len(set(serial)) > 1
    return serial if real else ""


@dataclass
class Catalog:
    """Alle aktiven Geräte zum Nachschlagen, ohne Rücksicht auf Rechte"""

    serials: dict[str, set[Key]] = field(default_factory=lambda: defaultdict(set))
    with_serial: set[Key] = field(default_factory=set)
    names: dict[str, set[Key]] = field(default_factory=lambda: defaultdict(set))
    # Nur Geräte, die selbst mit Domain heißen: Name ohne sie
    shorts: dict[str, set[Key]] = field(default_factory=lambda: defaultdict(set))
    # Gerät im IT-Bestand → dasselbe im Rack, und umgekehrt
    racked: dict[int, int] = field(default_factory=dict)
    stock: dict[int, int] = field(default_factory=dict)

    def add(self, key: Key, name: str, serial: str) -> None:
        if serial:
            self.serials[serial].add(key)
            self.with_serial.add(key)
        full = _full(name)
        if full:
            self.names[full].add(key)
            if "." in full:
                self.shorts[_short(full)].add(key)

    def of_hardware(self, hardware_id: int) -> Key:
        rack = self.racked.get(hardware_id)
        return ("bestand", hardware_id) if rack is None else ("rack", rack)

    def named(self, names: Iterable[str]) -> set[Key]:
        """Gleicher Name. Die Domain darf auf einer Seite fehlen, aber nicht verschieden sein."""
        out: set[Key] = set()
        for name in names:
            full = _full(name)
            if not full:
                continue
            found = self.names.get(full, set())
            if not found:
                found = (self.names if "." in full else self.shorts).get(_short(full), set())
            out |= found
        return out


def catalog(db: Session, bundles: Mapping[int, Bundle]) -> Catalog:
    from werkbank.modules.racks.activity import is_passive

    out = Catalog()
    hardware = {
        row.id: row
        for row in db.execute(
            select(
                InventoryHardware.id,
                InventoryHardware.serial,
                InventoryHardware.hostname,
                InventoryHardware.name,
            ).where(InventoryHardware.status == "aktiv")
        )
    }
    for rack_id, name, serial, hardware_id, stock_serial in db.execute(
        select(
            RackDevice.id,
            RackDevice.name,
            RackDevice.serial,
            RackDevice.hardware_id,
            InventoryHardware.serial,
        )
        .outerjoin(InventoryHardware, InventoryHardware.id == RackDevice.hardware_id)
        # Passive Geräte haben keine Adressen, ausgemusterte nutzen sie nicht mehr
        .where(
            ~is_passive(),
            or_(InventoryHardware.id.is_(None), InventoryHardware.status == "aktiv"),
        )
        .order_by(RackDevice.id)
    ):
        if hardware_id is not None:
            out.racked[hardware_id] = rack_id
            out.stock[rack_id] = hardware_id
        # Bei verknüpften Geräten gilt die Seriennummer aus dem IT-Bestand
        own = _serial(serial if hardware_id is None else stock_serial)
        out.add(("rack", rack_id), name, own)
    for row in hardware.values():
        out.add(out.of_hardware(row.id), row.hostname or row.name, _serial(row.serial))
    # Ein Stack heißt oft anders als seine Mitglieder; der Name eines Geräts geht vor
    stacks = {one.main: one for one in bundles.values() if one.kind == "stack"}
    for main, stack in stacks.items():
        if _full(stack.name) not in out.names:
            out.add(("rack", main), stack.name, "")
    return out


class Shown:
    """Geräte, wie die Person sie sehen darf"""

    def __init__(
        self, db: Session, user: CurrentUser, known: Catalog, keys: Collection[Key]
    ) -> None:
        racks = {row_id for source, row_id in keys if source == "rack"}
        stock = {row_id for source, row_id in keys if source == "bestand"}
        self._devices: dict[Key, BehindDevice] = {}
        if may_read_racks(user):
            rows = list(db.scalars(select(RackDevice).where(RackDevice.id.in_(racks))))
            self._devices = {("rack", key): one for key, one in _rack_devices(db, rows).items()}
        elif user.has_any_role(*INVENTORY_ROLES):
            # Das Rack-Gerät bleibt verborgen, sein Eintrag im IT-Bestand nicht
            stock |= {known.stock[row_id] for row_id in racks if row_id in known.stock}
        if user.has_any_role(*INVENTORY_ROLES):
            items = db.scalars(
                select(InventoryHardware).where(
                    InventoryHardware.id.in_(stock), InventoryHardware.status == "aktiv"
                )
            )
            for hardware_id, one in _hardware(db, list(items)).items():
                self._devices[known.of_hardware(hardware_id)] = one

    def get(self, key: Key) -> BehindDevice | None:
        return self._devices.get(key)


# --- Spuren je Adresse ------------------------------------------------------------------------


@dataclass(frozen=True)
class Trace:
    """Was eine Quelle über eine Adresse sagt"""

    keys: frozenset[Key]
    sure: bool
    reason: str
    # Grund, wenn die Person kein Gerät dazu sieht; verrät nicht, dass es eins gibt
    plain: str
    name: str
    # False: Die Person darf die Quelle nicht sehen
    visible: bool
    gateway: bool = False
    # Stack oder Cluster, dem die Adresse gemeinsam gehört
    bundle: Bundle | None = None
    # Alle Namen des Hosts in Zabbix
    names: tuple[str, ...] = ()


def _host_trace(
    host: ZbxHost, known: Catalog, serials: Counter[str], manual: dict[str, int], visible: bool
) -> Trace:
    name = plain_text(host.name or host.host, NAME_MAX)
    names = (host.host, host.name)
    named = known.named(names)

    def trace(keys: Collection[Key], reason: str, *, sure: bool = False) -> Trace:
        found = frozenset(keys) if len(keys) <= CHOICES_MAX else frozenset[Key]()
        sure = sure and host.monitored
        return Trace(found, sure, reason, "Name aus Zabbix", name, visible, names=names)

    off = "Der Host ist in Zabbix abgeschaltet"
    serial = _serial(host.serial)
    if serial and known.serials.get(serial):
        keys = known.serials[serial]
        if serials[serial] > 1 or len(keys) > 1:
            return trace(keys, "Das Gerät ist nicht eindeutig")
        text = "Gleiche Seriennummer in Zabbix und Werkbank"
        return trace(keys, text if host.monitored else off, sure=True)
    if not serial and host.hostid in manual:
        text = "Im IT-Monitoring von Hand diesem Gerät zugeordnet"
        keys = {known.of_hardware(manual[host.hostid])}
        return trace(keys, text if host.monitored else off, sure=True)
    # Beide mit Seriennummer, aber verschieden: nicht dasselbe Gerät
    return trace(named - known.with_serial if serial else named, "Gleicher Name in Zabbix")


def _zabbix_traces(
    db: Session,
    user: CurrentUser,
    known: Catalog,
    wanted: Collection[str],
    bundles: Mapping[int, Bundle],
) -> dict[str, list[Trace]]:
    from werkbank.modules.monitoring.zabbix.models import ZbxHost, ZbxHostLink
    from werkbank.modules.monitoring.zabbix.visible import visible_hosts

    scope = visible_hosts(db, user)
    hosts = list(db.scalars(select(ZbxHost).order_by(ZbxHost.hostid)))
    serials = Counter(_serial(host.serial) for host in hosts)
    active = set(
        db.scalars(select(InventoryHardware.id).where(InventoryHardware.status == "aktiv"))
    )
    manual = {
        row.hostid: row.hardware_id
        for row in db.scalars(select(ZbxHostLink))
        if row.hardware_id in active
    }
    traces = {
        host.hostid: _host_trace(
            host, known, serials, manual, scope is not None and scope.has(host.hostid)
        )
        for host in hosts
    }
    stacks = {key: one for key, one in bundles.items() if one.kind == "stack"}
    # Überwacht Zabbix einen Stack als einen Host, gehört dessen Adresse allen Mitgliedern. Gibt es
    # mehrere Hosts dazu, überwacht es sie einzeln. Wer nicht alle Hosts sieht, kann das nicht
    # unterscheiden und soll es auch nicht am Ergebnis merken.
    complete = scope is not None and scope.all_hosts
    hosts_of = Counter(one.main for trace in traces.values() if (one := _inside(trace, stacks)))
    out: dict[str, list[Trace]] = defaultdict(list)
    for host in hosts:
        trace = traces[host.hostid]
        stack = _inside(trace, stacks)
        if stack is not None and not complete:
            trace = replace(trace, sure=False)
        elif stack is not None and hosts_of[stack.main] == 1:
            trace = _shared(trace, stack)
        for address in host_addresses(host.interfaces) & set(wanted):
            out[address].append(trace)
    return out


def _inside(trace: Trace, bundles: Mapping[int, Bundle]) -> Bundle | None:
    """Der Stack oder Cluster, aus dem alle Geräte einer Spur sind"""
    found = [bundles.get(key) if source == "rack" else None for source, key in trace.keys]
    if not found or found[0] is None or any(one is not found[0] for one in found):
        return None
    return found[0]


def _shared(trace: Trace, bundle: Bundle) -> Trace:
    return replace(trace, keys=frozenset({("rack", bundle.main)}), bundle=bundle)


def _fold(traces: list[Trace], bundles: Mapping[int, Bundle]) -> list[Trace]:
    """Melden mehrere Mitglieder oder eine FortiGate für ihren Cluster dieselbe Adresse, gehört sie
    allen gemeinsam: Dann zählen sie als ein Gerät."""
    inside = [_inside(trace, bundles) for trace in traces]
    found = next((trace.bundle for trace in traces if trace.bundle), None)
    if found is None:
        several = {key for trace in traces for key in trace.keys}
        first = next(iter(inside), None)
        if first is None or len(several) < 2 or any(one is not first for one in inside):
            return traces
        found = first
    return [
        _shared(trace, found) if one is found else trace
        for trace, one in zip(traces, inside, strict=True)
    ]


def host_addresses(interfaces: object) -> set[str]:
    """IP-Adressen eines Hosts aus Zabbix, einheitlich geschrieben"""
    out = set()
    for item in interfaces if isinstance(interfaces, list) else []:
        if not isinstance(item, dict):
            continue
        try:
            address = ipaddress.ip_address(str(item.get("address") or "").strip())
        except ValueError:
            continue
        # „fe80::1%eth0“ gilt nur auf dem Host selbst
        if "%" not in str(address):
            out.add(str(address))
    return out


def _gate_traces(
    db: Session,
    user: CurrentUser,
    known: Catalog,
    gates: dict[str, list[GateAddress]],
    wanted: Collection[str],
    bundles: Mapping[int, Bundle],
) -> dict[str, list[Trace]]:
    from werkbank.modules.racks.found_devices import all_firewalls, firewall_devices

    rows = {address: gates[address] for address in wanted if address in gates}
    if not rows:
        return {}
    visible = user.has_any_role(*FORTIGATE_ROLES)
    devices = firewall_devices(db)
    # Im Cluster gehört die Adresse keinem Knoten allein, auch wenn nur einer eingetragen ist
    members = Counter(row.gate_id for row, _ in all_firewalls(db))
    clusters = _gate_bundles(db, bundles)
    out = {}
    for address, found in rows.items():
        out[address] = [
            _gate_trace(
                one,
                {("rack", key) for key in devices.get(one.gate_id, ())},
                known,
                members=members[one.gate_id],
                bundle=clusters.get(one.gate_id),
                visible=visible,
            )
            for one in found
        ]
    return out


def _gate_trace(
    one: GateAddress,
    keys: set[Key],
    known: Catalog,
    *,
    members: int,
    bundle: Bundle | None,
    visible: bool,
) -> Trace:
    where = f"Interface {one.interface}" if one.interface else "Interface"
    plain = f"{where} der FortiGate {one.gate}"
    if bundle is not None:
        # Erkannt an den Seriennummern der Knoten (racks/clusters.py)
        found = Trace(
            frozenset(keys),
            sure=True,
            reason=f"{where} dieses Clusters",
            plain=plain,
            name=one.gate[:NAME_MAX],
            visible=visible,
            gateway=True,
        )
        return _shared(found, bundle)
    sure = members <= 1 and len(keys) == 1 and keys <= known.with_serial
    if sure:
        reason = f"{where} dieser FortiGate"
    elif members > 1:
        missing = ", nicht alle Knoten sind eingetragen" if len(keys) < members else ""
        reason = f"{where} eines HA-Clusters{missing}"
    else:
        reason = f"{where} der FortiGate {one.gate}, gleicher Name"
    return Trace(frozenset(keys), sure, reason, plain, one.gate[:NAME_MAX], visible, gateway=True)


# --- Zusammenfassen ---------------------------------------------------------------------------


def _decide(traces: list[Trace], hidden: bool, dns: set[Key]) -> tuple[Level, set[Key], str]:
    """Stufe, Geräte und Grund. `hidden`: Auch eine verborgene Quelle meldet die Adresse"""
    sure = {key for trace in traces if trace.sure for key in trace.keys}
    if len(sure) > 1:
        return "mehrere", sure, "Mehrere Geräte melden diese Adresse"
    if sure:
        if dns and not sure <= dns:
            return "vermutet", sure, OTHER_IN_DNS
        if not hidden and all(trace.keys == sure for trace in traces):
            return "sicher", sure, next(trace.reason for trace in traces if trace.sure)
        return "vermutet", sure, OTHER
    guessed = {key for trace in traces for key in trace.keys}
    if guessed:
        reason = next(trace.reason for trace in traces if trace.keys)
        return "vermutet" if len(guessed) == 1 else "mehrere", guessed, reason
    if dns:
        return "vermutet" if len(dns) == 1 else "mehrere", dns, "Gleicher Name im DNS"
    return "ohne", set(), ""


def _nothing(traces: list[Trace], names: list[str]) -> Finding:
    """Kein Gerät, das die Person sehen darf: höchstens ein Name"""
    if traces:
        return Finding(level="ohne", name=traces[0].name, reason=traces[0].plain)
    if names:
        return Finding(level="ohne", name=_short(names[0])[:NAME_MAX], reason="Name aus dem DNS")
    return Finding(level="ohne", name="", reason=HIDDEN)


def _same(keys: set[Key], bundle: Bundle | None) -> set[Key]:
    """Nennt das DNS ein anderes Mitglied desselben Verbunds, ist das kein Widerspruch"""
    if bundle is None:
        return keys
    own: Key = ("rack", bundle.main)
    return {own if key[0] == "rack" and key[1] in bundle.ids else key for key in keys}


def _single(names: Iterable[str], bundle: Bundle | None) -> Key | None:
    """Heißt die Adresse in Zabbix oder im DNS wie genau ein Mitglied, auch mit Zusatz wie „-mgmt“,
    gehört sie eher ihm allein. Beim ersten ist das kein Widerspruch: Viele Stacks und Cluster
    heißen so wie er."""
    if bundle is None:
        return None
    # Längere zuerst: „sw-1-2-mgmt“ meint „sw-1-2“, nicht „sw-1“
    members = sorted(
        ((_short(member.name), member.id) for member in bundle.members),
        key=lambda item: (-len(item[0]), item[1]),
    )
    found = set()
    for name in names:
        short = _short(name)
        for own, device_id in members:
            if own and (short == own or short.startswith((f"{own}-", f"{own}_"))):
                found.add(device_id)
                break
    only = next(iter(found)) if len(found) == 1 else None
    return ("rack", only) if only is not None and only != bundle.main else None


def find(
    db: Session,
    user: CurrentUser,
    addresses: Collection[str],
    names: dict[str, list[str]],
    gates: dict[str, list[GateAddress]],
) -> dict[str, Finding]:
    """Adresse → Fund. `names`: Namen aus den DNS-Zonen je Adresse"""
    if not addresses:
        return {}
    # Ohne „Racks & Kabel“ sind Stacks und Cluster nicht zu sehen
    groups = _bundles(db) if may_read_racks(user) else {}
    known = catalog(db, groups)
    traces = _zabbix_traces(db, user, known, addresses, groups)
    for address, rows in _gate_traces(db, user, known, gates, addresses, groups).items():
        traces[address] = [*rows, *traces.get(address, [])]
    decided = {}
    shared: dict[str, Bundle | None] = {}
    for address in addresses:
        rows = traces.get(address, [])
        seen = _fold([trace for trace in rows if trace.visible], groups)
        bundle = next((trace.bundle for trace in seen if trace.bundle), None)
        in_dns = names.get(address, [])
        dns = _same(known.named(in_dns), bundle)
        level, keys, reason = _decide(seen, len(seen) < len(rows), dns)
        single = _single([*in_dns, *(name for trace in seen for name in trace.names)], bundle)
        if single and bundle and keys == {("rack", bundle.main)}:
            level, keys, reason, bundle = "vermutet", {single}, SINGLE, None
        shared[address] = bundle
        decided[address] = (
            seen,
            (level, keys, reason) if len(keys) <= CHOICES_MAX else ("ohne", set[Key](), ""),
            dns if len(dns) <= CHOICES_MAX else set[Key](),
        )
    wanted = {key for _, (_, keys, _), dns in decided.values() for key in keys | dns}
    shown = Shown(db, user, known, wanted)
    out = {}
    for address, (seen, (level, keys, reason), dns) in decided.items():
        devices = [one for key in sorted(keys) if (one := shown.get(key))]
        found = _nothing(seen, names.get(address, []))
        # Ein verborgenes Gerät macht die Zuordnung unsicher, genannt wird es nicht
        if level == "mehrere" and len(devices) == 1:
            level, reason = "vermutet", OTHER
        if reason == OTHER_IN_DNS and not any(shown.get(key) for key in dns - keys):
            reason = OTHER
        if devices and level == "mehrere":
            found = Finding(level=level, name=found.name, reason=reason, choices=devices)
        elif devices:
            device, name = devices[0], devices[0].name
            bundle = shared[address]
            if bundle is not None and keys == {("rack", bundle.main)}:
                device = with_shared(device, True)
                # Ein Cluster heißt wie die FortiGate im IT-Monitoring
                gate = next((trace.name for trace in seen if trace.gateway), "")
                name = gate or bundle.name
            found = Finding(level=level, name=name[:NAME_MAX], reason=reason, device=device)
        found.gateway = any(trace.gateway for trace in seen)
        out[address] = found
    return out
