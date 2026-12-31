"""Woraus die VLANs eines Switches gelesen werden (spec.md 8d).

Von selbst verknüpft die Werkbank nur bei gleicher, einmaliger Seriennummer. Passen bloß
Verwaltungsadresse oder Name, macht sie einen Vorschlag, den eine Person bestätigt. In einem Stack
gehört ein Host aus Zabbix zum ganzen Stack, ein Switch einer FortiGate immer zu einem Gerät.
"""

from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field

from fastapi import HTTPException
from sqlalchemy import delete, or_, select
from sqlalchemy.orm import Session, defer

from werkbank.core.audit import write_audit
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import InventoryHardware
from werkbank.modules.monitoring.zabbix.areas import ROLE_READ, Scope, scope_for
from werkbank.modules.monitoring.zabbix.inventory import norm_serial
from werkbank.modules.monitoring.zabbix.models import ZbxHost
from werkbank.modules.network.models import NetHost
from werkbank.modules.racks.common import MODULE
from werkbank.modules.racks.models import RackDevice, RackPort, RackPortGroup, RackStack
from werkbank.modules.racks.neighbor_models import RackNeighborReading
from werkbank.modules.racks.port_vlans import WITH_VLANS
from werkbank.modules.racks.vlan_match import member_of, read_ports
from werkbank.modules.racks.vlan_models import (
    FORTIGATE,
    ZABBIX,
    RackVlanPortLink,
    RackVlanReading,
    RackVlanSource,
)
from werkbank.modules.racks.vlan_readings import hold_reading

SAME_ADDRESS = "gleiche Verwaltungsadresse"
SAME_NAME = "gleicher Name"
# So viele Zeilen stehen in einem Audit-Eintrag
LINES_MAX = 200


# --- Wer welche Quelle sehen darf -------------------------------------------------------------


@dataclass
class Visible:
    """Namen von Hosts und Switches der Quellen sieht nur, wer sie auch im IT-Monitoring sieht"""

    zabbix: Scope | None
    fortigate: bool

    @property
    def any(self) -> bool:
        return self.fortigate or self.zabbix is not None

    def sees(self, reading: RackVlanReading | RackNeighborReading) -> bool:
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


def target_of(device: RackDevice, reading_kind: str) -> Target:
    if reading_kind == ZABBIX and device.stack_id is not None:
        return "stack", device.stack_id
    return "geraet", device.id


def _target(source: RackVlanSource) -> Target:
    if source.stack_id is not None:
        return "stack", source.stack_id
    return "geraet", source.device_id or 0


def _by_serial(
    switches: list[tuple[RackDevice, str]], serials: list[tuple[int, str, str]]
) -> dict[int, Target]:
    """Quelle → Switch oder Stack, wo die Seriennummer auf beiden Seiten genau einmal vorkommt"""
    devices: dict[str, list[RackDevice]] = defaultdict(list)
    for device, serial in switches:
        devices[serial].append(device)
    readings: dict[str, list[tuple[int, str]]] = defaultdict(list)
    for reading_id, kind, serial in serials:
        readings[serial].append((reading_id, kind))
    found: dict[int, tuple[RackDevice, str]] = {}
    for serial, rows in readings.items():
        # Meldet eine FortiGate den Switch selbst, weiß sie es genauer als die Überwachung
        rows = [row for row in rows if row[1] == FORTIGATE] or rows
        if serial and len(rows) == 1 and len(devices.get(serial, [])) == 1:
            found[rows[0][0]] = devices[serial][0], rows[0][1]
    out: dict[int, Target] = {}
    count: dict[Target, int] = defaultdict(int)
    for device, kind in found.values():
        count[target_of(device, kind)] += 1
    for reading_id, (device, kind) in found.items():
        target = target_of(device, kind)
        # Zabbix überwacht die Mitglieder einzeln: Dann gehört jeder Host zu seinem Gerät
        out[reading_id] = target if count[target] == 1 else ("geraet", device.id)
    return out


def _stale(
    sources: list[RackVlanSource],
    wanted: dict[int, Target],
    switches: list[tuple[RackDevice, str]],
    serials: dict[int, str],
) -> list[RackVlanSource]:
    """Eigene Verknüpfungen, die sicher nicht mehr passen. Ist die Seriennummer bloß nicht mehr
    einmalig oder meldet die Quelle gerade keine, bleiben sie: Sonst könnte ein zweiter Eintrag
    mit derselben Nummer einen fremden Switch von seiner Quelle trennen."""
    own: dict[Target, set[str]] = defaultdict(set)
    for device, serial in switches:
        own["geraet", device.id].add(serial)
        if device.stack_id is not None:
            own["stack", device.stack_id].add(serial)
    better = {target: reading_id for reading_id, target in wanted.items()}
    out = []
    for row in sources:
        reading_id, target = row.reading_id or 0, _target(row)
        serial = serials.get(reading_id, "")
        if row.auto and (
            wanted.get(reading_id, target) != target
            or better.get(target, reading_id) != reading_id
            or target not in own
            or (serial and serial not in own[target])
        ):
            out.append(row)
    return out


def _links_of(
    db: Session, rows: list[RackVlanSource], switches: list[tuple[RackDevice, str]]
) -> dict[int, list[tuple[str, int, set[Target]]]]:
    """Quelle → von Hand zugeordnete Anschlüsse und wozu sie gehören. Wechselt eine Quelle vom
    Stack zum Gerät oder zurück, ziehen sie mit um."""
    stacks = {device.id: device.stack_id for device, _ in switches}
    out: dict[int, list[tuple[str, int, set[Target]]]] = defaultdict(list)
    for reading_id, read_port, port_id, device_id in db.execute(
        select(
            RackVlanSource.reading_id,
            RackVlanPortLink.read_port,
            RackVlanPortLink.port_id,
            RackPortGroup.device_id,
        )
        .join(RackVlanPortLink, RackVlanPortLink.source_id == RackVlanSource.id)
        .join(RackPort, RackPort.id == RackVlanPortLink.port_id)
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .where(RackVlanSource.id.in_({row.id for row in rows}))
    ).all():
        targets: set[Target] = {("geraet", device_id)}
        if stack_id := stacks.get(device_id):
            targets.add(("stack", stack_id))
        out[reading_id or 0].append((read_port, port_id, targets))
    return out


def link_by_serial(db: Session) -> int:
    """Verknüpft, was eindeutig ist, und löst eigene Verknüpfungen, die nicht mehr passen. Was
    eine Person gewählt hat, bleibt. `lock_racks` hält der Aufrufer."""
    switches = _switches(db)
    serials = [
        (reading_id, kind, norm_serial(serial))
        for reading_id, kind, serial in db.execute(
            select(RackVlanReading.id, RackVlanReading.kind, RackVlanReading.serial).order_by(
                RackVlanReading.id
            )
        ).all()
    ]
    kinds = {reading_id: kind for reading_id, kind, _ in serials}
    wanted = _by_serial(switches, serials)
    sources = list(db.scalars(select(RackVlanSource)))
    stale = _stale(sources, wanted, switches, {row[0]: row[2] for row in serials})
    links = _links_of(db, stale, switches) if stale else {}
    lines = [f"gelöst: {_said(_target(row), kinds.get(row.reading_id or 0, ''))}" for row in stale]
    if stale:
        db.execute(delete(RackVlanSource).where(RackVlanSource.id.in_({row.id for row in stale})))
    kept = [row for row in sources if row not in stale]
    taken = {_target(row) for row in kept}
    used = {row.reading_id for row in kept}
    for reading_id, target in wanted.items():
        if target in taken or reading_id in used or not hold_reading(db, reading_id):
            continue
        kind, key = target
        source = RackVlanSource(
            device_id=key if kind == "geraet" else None,
            stack_id=key if kind == "stack" else None,
            reading_id=reading_id,
            auto=True,
        )
        db.add(source)
        db.flush()
        db.add_all(
            RackVlanPortLink(source_id=source.id, read_port=read_port, port_id=port_id)
            for read_port, port_id, targets in links.get(reading_id, [])
            if target in targets
        )
        taken.add(target)
        lines.append(f"verknüpft: {_said(target, kinds[reading_id])}")
    db.flush()
    for start in range(0, len(lines), LINES_MAX):
        write_audit(
            db,
            module=MODULE,
            action="rack_vlans.quelle_automatisch",
            object_type="rack_geraet",
            object_id="mehrere",
            details={"anzahl": len(lines), "liste": lines[start : start + LINES_MAX]},
        )
    return len(lines)


def _said(target: Target, kind: str) -> str:
    """Fürs Audit-Log ohne Namen der Quelle"""
    return f"{target[0]} {target[1]}, {kind}"


def names_slots(db: Session, device_id: int) -> bool:
    """Tragen die Anschlüsse hier mehrere Nummern davor („1/“, „2/“), in der Bezeichnung oder der
    Beschriftung? Dann sind es Einschübe des Switches und keine Mitglieder."""
    rows = db.execute(
        select(RackPortGroup.prefix, RackPort.number, RackPort.label)
        .join(RackPort, RackPort.group_id == RackPortGroup.id)
        .where(RackPortGroup.device_id == device_id)
    ).all()
    names = {name for prefix, number, label in rows for name in (f"{prefix}{number}", label or "")}
    return len({member_of(name) for name in names} - {None}) > 1


def stack_to_share(db: Session, stack_id: int) -> tuple[RackVlanSource, RackVlanReading] | None:
    """Die Zabbix-Quelle eines Mitglieds, die den ganzen Stack meldet und deshalb für alle gelten
    kann. Nicht, wenn mehrere Mitglieder eine eigene Wahl haben oder der Stack schon eine Quelle."""
    numbers = {
        row.id: row.stack_no
        for row in db.scalars(select(RackDevice).where(RackDevice.stack_id == stack_id))
    }
    sources = list(
        db.scalars(
            select(RackVlanSource).where(
                or_(RackVlanSource.stack_id == stack_id, RackVlanSource.device_id.in_(numbers))
            )
        )
    )
    if len(sources) != 1 or sources[0].device_id is None or sources[0].reading_id is None:
        return None
    source, reading = sources[0], db.get(RackVlanReading, sources[0].reading_id)
    if reading is None or reading.kind != ZABBIX or names_slots(db, sources[0].device_id):
        return None
    reported = {member_of(read.name) for read in read_ports(reading.data or {})}
    # Nennt sie nur einen von ihnen, überwacht Zabbix die Mitglieder einzeln
    return (source, reading) if len(reported & set(numbers.values())) > 1 else None


def hand_back(db: Session, stack_id: int, rows: list[RackDevice]) -> RackDevice | None:
    """Vor dem Ende eines Stacks: Die von Hand gewählte Quelle bleibt an einem Mitglied, samt der
    Zuordnungen seiner Anschlüsse. Was über die Seriennummer kam, findet der Abgleich selbst.
    `rows`: die bisherigen Mitglieder. Es bekommt sie, wer am meisten daran hängen hat (von selbst
    übernommene VLANs, dann Zuordnungen), sonst der Master."""
    source = db.scalars(
        select(RackVlanSource).where(
            RackVlanSource.stack_id == stack_id,
            RackVlanSource.reading_id.is_not(None),
            RackVlanSource.auto.is_(False),
        )
    ).first()
    ids = {row.id for row in rows}
    own = set(db.scalars(select(RackVlanSource.device_id).where(RackVlanSource.device_id.in_(ids))))
    free = [row for row in rows if row.id not in own]
    if source is None or not free:
        return None
    links = Counter(
        db.scalars(
            select(RackPortGroup.device_id)
            .join(RackPort, RackPort.group_id == RackPortGroup.id)
            .join(RackVlanPortLink, RackVlanPortLink.port_id == RackPort.id)
            .where(RackVlanPortLink.source_id == source.id)
        )
    )
    keeper = min(
        free,
        key=lambda row: (
            not row.vlans_auto,
            -links[row.id],
            not row.stack_master,
            row.stack_no or 0,
        ),
    )
    ports = (
        select(RackPort.id)
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .where(RackPortGroup.device_id == keeper.id)
    )
    db.execute(
        delete(RackVlanPortLink).where(
            RackVlanPortLink.source_id == source.id, RackVlanPortLink.port_id.not_in(ports)
        )
    )
    source.device_id, source.stack_id = keeper.id, None
    db.flush()
    return keeper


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
        names = {short_name(row.name) for row in rows}
        names |= {
            short_name(self.stacks[row.stack_id]) for row in rows if row.stack_id in self.stacks
        }
        for reason, wanted, found in (
            (SAME_ADDRESS, own, self.addresses),
            (SAME_NAME, names, self.names),
        ):
            hits = [row for row in self.free if wanted & found[row.id]]
            if hits:
                return (hits[0], reason) if len(hits) == 1 else None
        return None


def short_name(name: str) -> str:
    """Ohne Domäne, Groß- und Kleinschreibung egal"""
    return name.strip().split(".")[0].casefold()


def suggestions(db: Session, visible: Visible) -> Suggestions:
    used = select(RackVlanSource.reading_id).where(RackVlanSource.reading_id.is_not(None))
    out = Suggestions(
        free=[
            row
            for row in db.scalars(
                select(RackVlanReading)
                .options(defer(RackVlanReading.data))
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
        out.names[row.id].add(short_name(row.name))
        host = hosts.get(row.key) if row.kind == ZABBIX else None
        if host is not None:
            out.names[row.id].add(short_name(host.host))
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
