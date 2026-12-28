"""Woraus die VLANs eines Switches gelesen werden (spec.md 8d).

Von selbst verknüpft die Werkbank nur bei gleicher, einmaliger Seriennummer. Passen bloß
Verwaltungsadresse oder Name, macht sie einen Vorschlag, den eine Person bestätigt. In einem Stack
gehört ein Host aus Zabbix zum ganzen Stack, ein Switch einer FortiGate immer zu einem Gerät.
"""

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import InventoryHardware
from werkbank.modules.monitoring.zabbix.areas import ROLE_READ, Scope, scope_for
from werkbank.modules.monitoring.zabbix.inventory import norm_serial
from werkbank.modules.monitoring.zabbix.models import ZbxHost
from werkbank.modules.network.models import NetHost
from werkbank.modules.racks.models import RackDevice, RackStack
from werkbank.modules.racks.port_vlans import WITH_VLANS
from werkbank.modules.racks.vlan_models import (
    FORTIGATE,
    ZABBIX,
    RackVlanReading,
    RackVlanSource,
)

SAME_ADDRESS = "gleiche Verwaltungsadresse"
SAME_NAME = "gleicher Name"


# --- Wer welche Quelle sehen darf -------------------------------------------------------------


@dataclass
class Visible:
    """Namen von Hosts und Switches der Quellen sieht nur, wer sie auch im IT-Monitoring sieht"""

    zabbix: Scope | None
    fortigate: bool

    @property
    def any(self) -> bool:
        return self.fortigate or self.zabbix is not None

    def sees(self, reading: RackVlanReading) -> bool:
        if reading.kind == FORTIGATE:
            return self.fortigate
        return self.zabbix is not None and self.zabbix.has(reading.key)


def visible_for(db: Session, user: CurrentUser) -> Visible:
    try:
        scope: Scope | None = scope_for(db, user, "", ROLE_READ)
    except HTTPException:
        scope = None
    return Visible(
        zabbix=scope, fortigate=user.has_any_role(Role.FORTIGATE_READER, Role.FORTIGATE_EDITOR)
    )


# --- Über die Seriennummer --------------------------------------------------------------------


# („geraet“ oder „stack“, Kennung)
Target = tuple[str, int]


def _switches(db: Session) -> list[tuple[RackDevice, str]]:
    """Alle Switches mit ihrer Seriennummer; bei verknüpften gilt die aus dem IT-Bestand"""
    return [
        (row, norm_serial(serial if row.hardware_id is not None else row.serial))
        for row, serial in db.execute(
            select(RackDevice, InventoryHardware.serial)
            .outerjoin(InventoryHardware, InventoryHardware.id == RackDevice.hardware_id)
            .where(RackDevice.kind == WITH_VLANS)
            .order_by(RackDevice.id)
        ).all()
    ]


def target_of(device: RackDevice, reading: RackVlanReading) -> Target:
    if reading.kind == ZABBIX and device.stack_id is not None:
        return "stack", device.stack_id
    return "geraet", device.id


def _target(source: RackVlanSource) -> Target:
    if source.stack_id is not None:
        return "stack", source.stack_id
    return "geraet", source.device_id or 0


def _by_serial(db: Session) -> dict[int, Target]:
    """Quelle → Switch oder Stack, wo die Seriennummer auf beiden Seiten genau einmal vorkommt"""
    devices: dict[str, list[RackDevice]] = defaultdict(list)
    for device, serial in _switches(db):
        devices[serial].append(device)
    readings: dict[str, list[RackVlanReading]] = defaultdict(list)
    for reading in db.scalars(select(RackVlanReading).order_by(RackVlanReading.id)):
        readings[norm_serial(reading.serial)].append(reading)
    found: dict[int, tuple[RackDevice, RackVlanReading]] = {}
    for serial, rows in readings.items():
        # Meldet eine FortiGate den Switch selbst, weiß sie es genauer als die Überwachung
        rows = [row for row in rows if row.kind == FORTIGATE] or rows
        if serial and len(rows) == 1 and len(devices.get(serial, [])) == 1:
            found[rows[0].id] = devices[serial][0], rows[0]
    out: dict[int, Target] = {}
    count: dict[Target, int] = defaultdict(int)
    for device, reading in found.values():
        count[target_of(device, reading)] += 1
    for reading_id, (device, reading) in found.items():
        target = target_of(device, reading)
        # Zabbix überwacht die Mitglieder einzeln: Dann gehört jeder Host zu seinem Gerät
        out[reading_id] = target if count[target] == 1 else ("geraet", device.id)
    return out


def link_by_serial(db: Session) -> int:
    """Verknüpft, was eindeutig ist, und löst eigene Verknüpfungen, die nicht mehr passen. Was
    eine Person gewählt hat, bleibt. `lock_racks` hält der Aufrufer."""
    wanted = _by_serial(db)
    sources = list(db.scalars(select(RackVlanSource)))
    stale = [
        row.id for row in sources if row.auto and wanted.get(row.reading_id or 0) != _target(row)
    ]
    if stale:
        db.execute(delete(RackVlanSource).where(RackVlanSource.id.in_(stale)))
    kept = [row for row in sources if row.id not in stale]
    taken = {_target(row) for row in kept}
    used = {row.reading_id for row in kept}
    count = 0
    for reading_id, target in wanted.items():
        if target in taken or reading_id in used:
            continue
        kind, key = target
        db.add(
            RackVlanSource(
                device_id=key if kind == "geraet" else None,
                stack_id=key if kind == "stack" else None,
                reading_id=reading_id,
                auto=True,
            )
        )
        taken.add(target)
        count += 1
    db.flush()
    return count + len(stale)


# --- Vorschläge -------------------------------------------------------------------------------


@dataclass
class Suggestions:
    """Freie Quellen und was an einem Gerät dazu passen könnte"""

    free: list[RackVlanReading]
    names: dict[int, set[str]] = field(default_factory=lambda: defaultdict(set))
    addresses: dict[int, set[str]] = field(default_factory=lambda: defaultdict(set))
    device_addresses: dict[int, str] = field(default_factory=dict)
    stacks: dict[int, str] = field(default_factory=dict)

    def match(self, devices: Iterable[RackDevice]) -> tuple[RackVlanReading, str] | None:
        """Der eine Vorschlag für ein Gerät oder die Mitglieder seines Stacks, mit dem Grund"""
        rows = list(devices)
        own = {address for row in rows if (address := self.device_addresses.get(row.id))}
        names = {_short(row.name) for row in rows}
        names |= {_short(self.stacks[row.stack_id]) for row in rows if row.stack_id in self.stacks}
        for reason, wanted, found in (
            (SAME_ADDRESS, own, self.addresses),
            (SAME_NAME, names, self.names),
        ):
            hits = [row for row in self.free if wanted & found[row.id]]
            if hits:
                return (hits[0], reason) if len(hits) == 1 else None
        return None


def _short(name: str) -> str:
    """Ohne Domäne, Groß- und Kleinschreibung egal"""
    return name.strip().split(".")[0].casefold()


def suggestions(db: Session, visible: Visible) -> Suggestions:
    used = select(RackVlanSource.reading_id).where(RackVlanSource.reading_id.is_not(None))
    out = Suggestions(
        free=[
            row
            for row in db.scalars(
                select(RackVlanReading)
                .where(RackVlanReading.id.not_in(used))
                .order_by(RackVlanReading.name, RackVlanReading.id)
            )
            if visible.sees(row)
        ]
    )
    if not out.free:
        return out
    hosts = {row.hostid: row for row in db.scalars(select(ZbxHost))}
    for row in out.free:
        out.names[row.id].add(_short(row.name))
        host = hosts.get(row.key) if row.kind == ZABBIX else None
        if host is not None:
            out.names[row.id].add(_short(host.host))
            out.addresses[row.id] = {
                str(item["address"])
                for item in host.interfaces or []
                if isinstance(item, dict) and item.get("address")
            }
        out.names[row.id].discard("")
    out.device_addresses = {
        device_id: str(address)
        for device_id, address in db.execute(
            select(RackDevice.id, NetHost.address)
            .join(NetHost, NetHost.id == RackDevice.host_id)
            .where(RackDevice.kind == WITH_VLANS)
        ).all()
    }
    out.stacks = {row.id: row.name for row in db.scalars(select(RackStack))}
    return out
