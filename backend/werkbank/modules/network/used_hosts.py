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
from collections.abc import Collection, Iterable
from contextlib import suppress
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Literal

from fastapi import HTTPException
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
)
from werkbank.modules.network.device_links import may_read_racks
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.models import RackDevice

if TYPE_CHECKING:
    from werkbank.modules.monitoring.zabbix.models import ZbxHost

NAME_MAX = 120
HIDDEN = "Im IT-Monitoring, der Name ist für dich nicht sichtbar"
# Passen mehr Geräte, hilft die Auswahl nicht weiter
CHOICES_MAX = 10
MONITORING_ROLES = (Role.MONITORING_READER, Role.MONITORING_ADMIN)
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


def catalog(db: Session) -> Catalog:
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


def _host_trace(
    host: ZbxHost, known: Catalog, serials: Counter[str], manual: dict[str, int], visible: bool
) -> Trace:
    name = plain_text(host.name or host.host, NAME_MAX)

    def trace(keys: Collection[Key], reason: str, *, sure: bool = False) -> Trace:
        found = frozenset(keys) if len(keys) <= CHOICES_MAX else frozenset[Key]()
        return Trace(found, sure and host.monitored, reason, "Name aus Zabbix", name, visible)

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
    keys = known.named([host.host, host.name])
    if serial:
        # Beide mit Seriennummer, aber verschieden: nicht dasselbe Gerät
        keys = keys - known.with_serial
    return trace(keys, "Gleicher Name in Zabbix")


def _zabbix_traces(
    db: Session, user: CurrentUser, known: Catalog, wanted: Collection[str]
) -> dict[str, list[Trace]]:
    from werkbank.modules.monitoring.zabbix.areas import ROLE_READ, scope_for
    from werkbank.modules.monitoring.zabbix.models import ZbxHost, ZbxHostLink

    scope = None
    # Freigaben für Bereiche zählen nur zusammen mit dem Recht
    if user.has_any_role(*MONITORING_ROLES):
        with suppress(HTTPException):
            scope = scope_for(db, user, "", ROLE_READ)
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
    out: dict[str, list[Trace]] = defaultdict(list)
    for host in hosts:
        found = host_addresses(host.interfaces) & set(wanted)
        if not found:
            continue
        visible = scope is not None and scope.has(host.hostid)
        trace = _host_trace(host, known, serials, manual, visible)
        for address in found:
            out[address].append(trace)
    return out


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
) -> dict[str, list[Trace]]:
    from werkbank.modules.racks.found_devices import all_firewalls, firewall_devices

    rows = {address: gates[address] for address in wanted if address in gates}
    if not rows:
        return {}
    visible = user.has_any_role(*FORTIGATE_ROLES)
    devices = firewall_devices(db)
    # Im HA-Verbund gehört die Adresse keinem Mitglied allein, auch wenn nur eins eingetragen ist
    members = Counter(row.gate_id for row, _ in all_firewalls(db))
    out = {}
    for address, found in rows.items():
        out[address] = [
            _gate_trace(
                one,
                {("rack", key) for key in devices.get(one.gate_id, ())},
                known,
                cluster=members[one.gate_id] > 1,
                visible=visible,
            )
            for one in found
        ]
    return out


def _gate_trace(
    one: GateAddress, keys: set[Key], known: Catalog, *, cluster: bool, visible: bool
) -> Trace:
    where = f"Interface {one.interface}" if one.interface else "Interface"
    sure = not cluster and len(keys) == 1 and keys <= known.with_serial
    if sure:
        reason = f"{where} dieser FortiGate"
    elif cluster:
        reason = f"{where} eines HA-Verbunds"
    else:
        reason = f"{where} der FortiGate {one.gate}, gleicher Name"
    plain = f"{where} der FortiGate {one.gate}"
    return Trace(frozenset(keys), sure, reason, plain, one.gate[:NAME_MAX], visible, gateway=True)


# --- Zusammenfassen ---------------------------------------------------------------------------


def _decide(traces: list[Trace], hidden: bool, dns: set[Key]) -> tuple[Level, set[Key], str]:
    """Stufe, Geräte und Grund. `hidden`: Auch eine verborgene Quelle meldet die Adresse"""
    sure = {key for trace in traces if trace.sure for key in trace.keys}
    if len(sure) > 1:
        return "mehrere", sure, "Mehrere Geräte melden diese Adresse"
    if sure:
        if dns and not sure <= dns:
            return "vermutet", sure, "Das DNS nennt ein anderes Gerät"
        if not hidden and all(trace.keys == sure for trace in traces):
            return "sicher", sure, next(trace.reason for trace in traces if trace.sure)
        return "vermutet", sure, "Noch etwas anderes meldet diese Adresse"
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
    known = catalog(db)
    traces = _zabbix_traces(db, user, known, addresses)
    for address, rows in _gate_traces(db, user, known, gates, addresses).items():
        traces[address] = [*rows, *traces.get(address, [])]
    decided = {}
    for address in addresses:
        rows = traces.get(address, [])
        seen = [trace for trace in rows if trace.visible]
        dns = known.named(names.get(address, []))
        level, keys, reason = _decide(seen, len(seen) < len(rows), dns)
        decided[address] = (
            seen,
            (level, keys, reason) if len(keys) <= CHOICES_MAX else ("ohne", set[Key](), ""),
        )
    wanted = {key for _, (_, keys, _) in decided.values() for key in keys}
    shown = Shown(db, user, known, wanted)
    out = {}
    for address, (seen, (level, keys, reason)) in decided.items():
        devices = [one for key in sorted(keys) if (one := shown.get(key))]
        found = _nothing(seen, names.get(address, []))
        if devices and level == "mehrere":
            found = Finding(level=level, name=found.name, reason=reason, choices=devices)
        elif devices:
            name = devices[0].name[:NAME_MAX]
            found = Finding(level=level, name=name, reason=reason, device=devices[0])
        found.gateway = any(trace.gateway for trace in seen)
        out[address] = found
    return out
