"""Switches und Firewalls, die das IT-Monitoring kennt, für die aber ein Rack-Gerät fehlt
(spec.md 8d): FortiSwitches, die eine FortiGate verwaltet, und die FortiGates selbst.

Welches Modell ein FortiSwitch ist, meldet die FortiGate nicht. Die ersten sechs Zeichen seiner
Seriennummer sind je Modell gleich, daraus wird sein „Typ“; eine FortiGate nennt ihr Modell. Das
Modell der Werkbank wählt eine Person einmal je Typ, danach wird dasselbe vorgeschlagen.
"""

import re
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.orm import Session, defer

from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import InventoryHardware
from werkbank.modules.monitoring.fortigate.collector import latest_snapshot
from werkbank.modules.monitoring.fortigate.models import FgDevice
from werkbank.modules.monitoring.zabbix.inventory import norm_serial
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks import poe as power
from werkbank.modules.racks.models import PORTS_MAX, RackDevice, RackModel
from werkbank.modules.racks.ports import GROUPS_MAX, PortGroupIn
from werkbank.modules.racks.vlan_links import short_name
from werkbank.modules.racks.vlan_models import FORTIGATE, RackVlanReading, RackVlanSource

FORTIGATE_ROLES = (Role.FORTIGATE_READER, Role.FORTIGATE_EDITOR)
Kind = Literal["switch", "firewall"]
SWITCH: Kind = "switch"
FIREWALL: Kind = "firewall"
TYPE_LENGTH = 6
NAME_MAX = 80
FIBER_PREFIX = "SFP"
# Buchsen eines FortiSwitches; „internal“ und Bündel sind keine
_SOCKET = re.compile(r"port([0-9]{1,3})")
# Buchsen einer FortiGate: „port1“, „wan2“, „x1“ oder ohne Nummer „mgmt“
_INTERFACE = re.compile(r"([a-z]{1,12})([0-9]{0,3})")
# „x1“ und „sfp1“ sind an FortiGates Steckplätze für LWL
_LIGHT = re.compile(r"x|sfp[a-z]*")
_SERIAL = re.compile(r"[A-Za-z0-9._-]{1,80}")


@dataclass(frozen=True)
class Known:
    """Rack-Gerät, das wahrscheinlich schon dieses ist"""

    id: int
    name: str


@dataclass(frozen=True)
class Found:
    kind: Kind
    serial: str
    name: str
    # Je Modell gleich: Anfang der Seriennummer bzw. das gemeldete Modell
    type: str
    read_at: datetime | None
    # FortiGate, die den Switch verwaltet, bzw. bei HA der Cluster
    gate: str
    known: Known | None
    # Nur bei Switches
    reading_id: int | None = None
    # FortiGate im IT-Monitoring, zu der eine Firewall gehört
    gate_id: int | None = None

    @property
    def key(self) -> str:
        return norm_serial(self.serial)


@dataclass
class _Own:
    """Vorhandene Rack-Geräte, zum Nachschlagen"""

    serials: set[str] = field(default_factory=set)
    # Art und Name → Gerät, ganz und (nur mit Domain) ohne sie
    names: dict[tuple[str, str], RackDevice] = field(default_factory=dict)
    shorts: dict[tuple[str, str], RackDevice] = field(default_factory=dict)

    def match(self, kind: Kind, names: Iterable[str]) -> Known | None:
        """Gleicher Name. Die Domain darf auf einer Seite fehlen, aber nicht verschieden sein:
        „fw.standort-a“ und „fw.standort-b“ sind zwei Geräte."""
        for name in names:
            full = _full_name(name)
            found = self.names.get((kind, full))
            if found is None and "." in full:
                found = self.names.get((kind, short_name(full)))
            elif found is None:
                found = self.shorts.get((kind, full))
            if full and found is not None:
                return Known(found.id, found.name)
        return None


def _full_name(name: str) -> str:
    return name.strip().casefold()


def _serials(db: Session) -> list[tuple[RackDevice, str]]:
    """Alle Rack-Geräte mit ihrer Seriennummer; bei verknüpften gilt die aus dem IT-Bestand"""
    return [
        (row, norm_serial(serial if row.hardware_id is not None else row.serial))
        for row, serial in db.execute(
            select(RackDevice, InventoryHardware.serial)
            .outerjoin(InventoryHardware, InventoryHardware.id == RackDevice.hardware_id)
            .order_by(RackDevice.id)
        ).all()
    ]


def _own(rows: list[tuple[RackDevice, str]], linked: set[int | None]) -> _Own:
    out = _Own()
    for device, serial in rows:
        # Mit eigener Seriennummer oder anderer Quelle ist es ein anderes Gerät, auch wenn es
        # gleich heißt
        if serial:
            out.serials.add(serial)
        elif device.id not in linked:
            name = _full_name(device.name)
            out.names.setdefault((device.kind, name), device)
            if "." in name:
                out.shorts.setdefault((device.kind, short_name(name)), device)
    return out


def _switches(db: Session, own: _Own, gates: dict[int, str]) -> list[Found]:
    used = select(RackVlanSource.reading_id).where(RackVlanSource.reading_id.is_not(None))
    return [
        Found(
            kind=SWITCH,
            serial=row.serial,
            name=(row.name or row.serial)[:NAME_MAX],
            type=norm_serial(row.serial)[:TYPE_LENGTH],
            read_at=row.read_at,
            gate=gates.get(row.fortigate_id or 0, ""),
            known=own.match(SWITCH, [row.name]),
            reading_id=row.id,
        )
        for row in db.scalars(
            select(RackVlanReading)
            .options(defer(RackVlanReading.data))
            .where(RackVlanReading.kind == FORTIGATE, RackVlanReading.id.not_in(used))
        )
    ]


def all_firewalls(db: Session) -> list[tuple[Found, list[str]]]:
    """Jede FortiGate, bei HA jedes Mitglied des Clusters: Es sind zwei Geräte im Rack. Dazu alle
    Namen, unter denen es bekannt ist."""
    out = []
    # Nur einzelne Angaben: Der ganze Laufzeitstand ist groß
    fields = [FgDevice.runtime[key] for key in ("serial", "hostname", "model", "ha_peers")]
    for gate_id, gate, read_at, serial, hostname, model, peers in db.execute(
        select(FgDevice.id, FgDevice.name, FgDevice.runtime_at, *fields).order_by(FgDevice.id)
    ).all():
        members = {
            str(peer.get("serial")): str(peer.get("hostname") or "")
            for peer in (peers if isinstance(peers, list) else [])
            if isinstance(peer, dict) and peer.get("serial")
        }
        cluster = len(members) > 1
        if serial and str(serial) not in members:
            members[str(serial)] = str(hostname or gate)
        for own_serial, own_name in members.items():
            if not _SERIAL.fullmatch(own_serial):
                continue
            name = plain_text(own_name or own_serial, NAME_MAX)
            found = Found(
                kind=FIREWALL,
                serial=own_serial,
                name=name,
                type=plain_text(model, NAME_MAX) or norm_serial(own_serial)[:TYPE_LENGTH],
                read_at=read_at,
                gate=gate if cluster else "",
                known=None,
                gate_id=gate_id,
            )
            out.append((found, [name] if cluster else [name, gate, str(hostname or "")]))
    return out


def firewall_devices(db: Session) -> dict[int, set[int]]:
    """FortiGate im IT-Monitoring → ihre Rack-Geräte, nach Seriennummer, sonst nach Namen"""
    rows = [(device, serial) for device, serial in _serials(db) if device.kind == FIREWALL]
    by_serial: dict[str, set[int]] = defaultdict(set)
    for device, serial in rows:
        if serial:
            by_serial[serial].add(device.id)
    own = _own(rows, set())
    out: dict[int, set[int]] = defaultdict(set)
    for row, names in all_firewalls(db):
        if row.gate_id is None:
            continue
        found = by_serial.get(row.key)
        known = None if found else own.match(FIREWALL, names)
        out[row.gate_id] |= found or ({known.id} if known else set())
    return dict(out)


def found_devices(db: Session) -> list[Found]:
    """Alle, für die ein Rack-Gerät fehlt, nach Namen: Mit derselben Seriennummer ist es schon
    eingetragen. Heißt nur eins gleich, steht es dabei: Dann fehlt dort wahrscheinlich nur die
    Seriennummer, und ein zweiter Eintrag wäre falsch."""
    linked = set(db.scalars(select(RackVlanSource.device_id)))
    own = _own(_serials(db), linked)
    gates = {gate_id: name for gate_id, name in db.execute(select(FgDevice.id, FgDevice.name))}
    rows = {row.key: row for row in _switches(db, own, gates)}
    for row, names in all_firewalls(db):
        rows.setdefault(row.key, replace(row, known=own.match(FIREWALL, names)))
    for serial in own.serials:
        rows.pop(serial, None)
    return sorted(rows.values(), key=lambda row: (row.name.casefold(), row.key))


def may_see_found(user: CurrentUser) -> bool:
    """Namen und Seriennummern stammen aus der FortiGate und stehen nur offen, wer dort liest"""
    return user.has_any_role(*FORTIGATE_ROLES)


def open_count(db: Session) -> int:
    return sum(row.known is None for row in found_devices(db))


# --- Modelle ----------------------------------------------------------------------------------


def suggested_name(kind: Kind, key: str) -> str:
    """Name für ein neues Modell. Eine FortiGate nennt ihn selbst."""
    return key if kind == FIREWALL else f"FortiSwitch {key}"


def models_by_type(db: Session) -> dict[tuple[Kind, str], RackModel]:
    """Typ → Modell, das die meisten vorhandenen Geräte dieses Typs haben. Am Gerät steht nur der
    Name des Modells; wurde es umbenannt oder gelöscht, gibt es keinen Vorschlag."""
    models = {(row.kind, row.name): row for row in db.scalars(select(RackModel))}
    firewalls = {row.key: row.type for row, _ in all_firewalls(db)}
    counts: dict[tuple[Kind, str], Counter[str]] = defaultdict(Counter)
    for device, serial in _serials(db):
        if not serial or (device.kind, device.model) not in models:
            continue
        if device.kind == SWITCH:
            counts[SWITCH, serial[:TYPE_LENGTH]][device.model] += 1
        elif device.kind == FIREWALL and serial in firewalls:
            counts[FIREWALL, firewalls[serial]][device.model] += 1
    return {
        (kind, key): models[kind, min(names, key=lambda name: (-names[name], name))]
        for (kind, key), names in counts.items()
    }


@dataclass(frozen=True)
class Socket:
    """Buchse am Gerät, wie die FortiGate sie nennt"""

    name: str
    prefix: str
    number: int
    light: bool = False
    poe: bool = False


def switch_sockets(data: dict[str, Any]) -> list[Socket]:
    found = {
        int(match[1]): Socket(
            item["port"], "", int(match[1]), bool(item.get("fiber")), bool(item.get("poe"))
        )
        for item in data.get("ports") or []
        if (match := _SOCKET.fullmatch(str(item["port"])))
    }
    return [found[number] for number in sorted(found)]


def firewall_sockets(interfaces: Iterable[dict[str, Any]]) -> list[Socket]:
    """Physische Interfaces; der Rest (VLANs, Tunnel, Bündel) hat keine Buchse"""
    out = []
    for item in interfaces:
        match = _INTERFACE.fullmatch(str(item.get("name") or ""))
        if item.get("type") == "physical" and match and match[1] != "modem":
            light = _LIGHT.fullmatch(match[1]) is not None
            out.append(Socket(match[0], match[1], int(match[2] or 1), light))
    return sorted(out, key=lambda row: (row.light, row.prefix, row.number))


def sockets_of(db: Session, row: Found) -> list[Socket]:
    if row.reading_id is not None:
        reading = db.get(RackVlanReading, row.reading_id)
        return switch_sockets(reading.data if reading is not None else {})
    snapshot = latest_snapshot(db, row.gate_id) if row.gate_id is not None else None
    return firewall_sockets((snapshot.data.get("interfaces") or []) if snapshot else [])


def light_from(rows: list[Socket], count: int) -> list[Socket]:
    """Mit `count` Buchsen für LWL. Stimmt die Zahl mit der gemeldeten überein, gelten die
    gemeldeten, sonst die letzten: So sitzen sie an fast allen Switches."""
    if sum(row.light for row in rows) == count:
        return rows
    first = len(rows) - count
    return [
        Socket(row.name, row.prefix, row.number, index >= first, row.poe and index < first)
        for index, row in enumerate(rows)
    ]


def _by_group(rows: list[Socket]) -> dict[tuple[bool, str], list[Socket]]:
    out: dict[tuple[bool, str], list[Socket]] = defaultdict(list)
    for row in rows:
        out[row.light, row.prefix].append(row)
    return dict(sorted(out.items()))


def groups_from(rows: list[Socket]) -> list[PortGroupIn]:
    """Anschlüsse für ein neues Modell"""
    out = []
    for (light, prefix), group in _by_group(rows).items():
        gives = [index for index, row in enumerate(group, start=1) if row.poe and not light]
        out.append(
            PortGroupIn(
                kind="lwl" if light else "kupfer",
                prefix=prefix or (FIBER_PREFIX if light else ""),
                count=len(group),
                rows=2 if len(group) > 12 else 1,
                poe=power.PoeIn(role="liefert", ports=power.ports_text(gives)) if gives else None,
            )
        )
    return out


def fits_model(rows: list[Socket]) -> bool:
    """Lassen sich die Buchsen in ein Modell übernehmen?"""
    groups = _by_group(rows)
    return len(groups) <= GROUPS_MAX and all(len(row) <= PORTS_MAX for row in groups.values())


def port_labels(rows: list[Socket], own: list[tuple[int, str, str, int]]) -> dict[int, str]:
    """Anschluss → Name an der FortiGate, wo er sich nicht schon aus Bezeichnung und
    Nummer ergibt: „SFP 1“ heißt dort „port49“, ohne Beschriftung fände der Abgleich ihn nicht.
    Nur wenn Zahl und Art genau passen, sonst bliebe es geraten.
    `own`: (Kennung, Art, Bezeichnung, Nummer) in der Reihenfolge am Gerät."""
    copper = [port for port in own if port[1] == "kupfer"]
    light = [port for port in own if port[1] not in ("kupfer", "stacking", "strom")]
    if not rows or len(copper) + len(light) != len(rows):
        return {}
    rows = light_from(rows, len(light))
    ordered = [row for group in _by_group(rows).values() for row in group]
    return {
        port_id: row.name
        for (port_id, _, prefix, number), row in zip([*copper, *light], ordered, strict=True)
        if (prefix.casefold(), number) != (row.prefix, row.number)
    }
