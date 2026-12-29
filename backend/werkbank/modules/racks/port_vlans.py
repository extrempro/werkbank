"""VLANs an den Anschlüssen eines Switches (spec.md 8d).

Je Anschluss höchstens eins untagged, dazu einzelne tagged oder „alle“. Alles freiwillig. Lesen
darf das nur, wer „Netz“ lesen darf; eintragen, wer außerdem das Gerät pflegt.

Hat das Gerät einen Standort, passt ein VLAN nur, wenn es dort oder überall gilt. Zieht das Gerät
später um, bleiben seine VLANs stehen, und die Seite des Geräts weist darauf hin.

Wer hier schreibt, hält `lock_nets` und `lock_racks`, in dieser Reihenfolge.
"""

from collections import defaultdict
from collections.abc import Collection, Iterable
from dataclasses import dataclass, field

from pydantic import BaseModel
from sqlalchemy import delete, func, insert, or_, select, update
from sqlalchemy.orm import Session

from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import InventoryFloor, InventoryRoom, InventorySection
from werkbank.modules.network.models import NetVlan
from werkbank.modules.network.vlans import place_text, same_place, vlan_text
from werkbank.modules.racks.common import conflict, invalid, log, rack_access, touch
from werkbank.modules.racks.models import (
    Rack,
    RackDevice,
    RackPort,
    RackPortGroup,
    RackPortVlan,
)
from werkbank.modules.racks.poe import ports_text
from werkbank.modules.racks.ports import PortGroupOut, PortOut, groups_of, port_name
from werkbank.modules.racks.supply import POWER

# Nur diese Art hat VLANs an ihren Anschlüssen
WITH_VLANS = "switch"
ONLY_SWITCH = "VLANs an Anschlüssen gibt es nur bei Switches."
# Anfang des Namens im Verlauf eines Geräts; sehen darf ihn nur, wer „Netz“ lesen darf
HISTORY_PREFIX = "VLANs an "
TAGGED_MAX = 1000
# Einträge, die eine Anfrage schreiben darf; so lange sind Netze und Racks für andere gesperrt
ROWS_MAX = 50_000


class VlanRef(BaseModel):
    id: int
    number: int
    name: str
    color: str
    # Gilt am Standort des Geräts nicht (das Gerät ist umgezogen)
    elsewhere: bool = False


@dataclass
class PortVlans:
    """Was an einem Anschluss gelten soll"""

    untagged: int | None = None
    tagged: set[int] = field(default_factory=set)
    everything: bool = False


def sites_of(db: Session, device_ids: Collection[int]) -> dict[int, int]:
    """Gerät → Standort seines Racks; ohne Rack fehlt es"""
    return {
        device_id: site_id
        for device_id, site_id in db.execute(
            select(RackDevice.id, InventorySection.site_id)
            .join(Rack, Rack.id == RackDevice.rack_id)
            .join(InventoryRoom, InventoryRoom.id == Rack.room_id)
            .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
            .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
            .where(RackDevice.id.in_(device_ids))
        ).all()
    }


# --- Lesen ------------------------------------------------------------------------------------


def _tagged(db: Session, port_ids: Collection[int]) -> dict[int, list[int]]:
    """Anschluss → seine tagged VLANs, nach Nummer"""
    out: dict[int, list[int]] = defaultdict(list)
    for port_id, vlan_id in db.execute(
        select(RackPortVlan.port_id, RackPortVlan.vlan_id)
        .join(NetVlan, NetVlan.id == RackPortVlan.vlan_id)
        .where(RackPortVlan.port_id.in_(port_ids))
        .order_by(NetVlan.number, NetVlan.id)
    ).all():
        out[port_id].append(vlan_id)
    return out


def mark_vlans(db: Session, device_id: int, groups: list[PortGroupOut]) -> list[VlanRef]:
    """Trägt die VLANs an den Anschlüssen ein und liefert alle, die dort vorkommen"""
    ports = {port.id: port for group in groups for port in group.ports}
    for port_id, vlan_id, everything in db.execute(
        select(RackPort.id, RackPort.vlan_id, RackPort.vlan_all).where(RackPort.id.in_(ports))
    ).all():
        ports[port_id].vlan, ports[port_id].vlan_all = vlan_id, everything
    for port_id, vlan_ids in _tagged(db, ports).items():
        ports[port_id].tagged = vlan_ids
    used = {port.vlan for port in ports.values() if port.vlan is not None}
    used.update(vlan_id for port in ports.values() for vlan_id in port.tagged)
    if not used:
        return []
    site_id = sites_of(db, [device_id]).get(device_id)
    return [
        VlanRef(
            id=row.id,
            number=row.number,
            name=row.name,
            color=row.color,
            elsewhere=not same_place(row.site_id, site_id),
        )
        for row in db.scalars(
            select(NetVlan).where(NetVlan.id.in_(used)).order_by(NetVlan.number, NetVlan.id)
        )
    ]


def _labels(db: Session, vlans: list[VlanRef]) -> dict[int, str]:
    """VLANs, deren Nummer es an mehreren Standorten gibt, mit ihrem Standort"""
    if not vlans:
        return {}
    twice = select(NetVlan.number).group_by(NetVlan.number).having(func.count() > 1)
    return {
        row.id: f"{row.number} ({place_text(db, row.site_id)})"
        for row in db.scalars(
            select(NetVlan).where(
                NetVlan.id.in_({vlan.id for vlan in vlans}), NetVlan.number.in_(twice)
            )
        )
    }


def port_text(port: PortOut, numbers: dict[int, int], labels: dict[int, str]) -> str:
    """„untagged 20, tagged 30, 40-42“; leer ohne VLANs"""
    parts = []
    if port.vlan is not None:
        parts.append(f"untagged {labels.get(port.vlan, numbers[port.vlan])}")
    if port.vlan_all:
        parts.append("alle VLANs")
    elif port.tagged:
        plain = ports_text({numbers[key] for key in port.tagged if key not in labels})
        named = [labels[key] for key in port.tagged if key in labels]
        parts.append(f"tagged {', '.join(filter(None, [plain, *named]))}")
    return ", ".join(parts)


def vlan_details(db: Session, device_id: int) -> dict[str, str]:
    """Für den Verlauf, je Gruppe: „untagged 20 an 1-24; untagged 30 an 25“"""
    groups = groups_of(db, device_id)
    vlans = mark_vlans(db, device_id, groups)
    numbers, labels = {row.id: row.number for row in vlans}, _labels(db, vlans)
    out: dict[str, str] = {}
    for group in groups:
        by_text: dict[str, list[int]] = defaultdict(list)
        for port in group.ports:
            if text := port_text(port, numbers, labels):
                by_text[text].append(port.number)
        if by_text:
            name = f"{HISTORY_PREFIX}{group.prefix or group.kind_text}"
            # Eine Bezeichnung kann so lauten wie die Art einer anderen Gruppe
            found = [out[name]] if name in out else []
            found += [f"{text} an {ports_text(nos)}" for text, nos in by_text.items()]
            out[name] = "; ".join(found)
    return out


def stored(db: Session, port_ids: Collection[int]) -> dict[int, PortVlans]:
    """Was an den Anschlüssen eingetragen ist"""
    out = {
        port_id: PortVlans(vlan_id, everything=everything)
        for port_id, vlan_id, everything in db.execute(
            select(RackPort.id, RackPort.vlan_id, RackPort.vlan_all).where(
                RackPort.id.in_(port_ids)
            )
        ).all()
    }
    for port_id, vlan_ids in _tagged(db, port_ids).items():
        out[port_id].tagged = set(vlan_ids)
    return out


def far_vlans(db: Session) -> dict[int, tuple[int | None, set[int]]]:
    """Anschluss → Standort des Geräts und die Nummern, deren VLAN dort nicht gilt"""
    device_of = select(RackPort.id, RackPortGroup.device_id, NetVlan.number, NetVlan.site_id).join(
        RackPortGroup, RackPortGroup.id == RackPort.group_id
    )
    found = [
        *db.execute(
            device_of.join(NetVlan, NetVlan.id == RackPort.vlan_id).where(
                NetVlan.site_id.is_not(None)
            )
        ).all(),
        *db.execute(
            device_of.join(RackPortVlan, RackPortVlan.port_id == RackPort.id)
            .join(NetVlan, NetVlan.id == RackPortVlan.vlan_id)
            .where(NetVlan.site_id.is_not(None))
        ).all(),
    ]
    sites = sites_of(db, {device_id for _, device_id, _, _ in found})
    out: dict[int, tuple[int | None, set[int]]] = {}
    for port_id, device_id, number, site_id in found:
        site = sites.get(device_id)
        if not same_place(site_id, site):
            out.setdefault(port_id, (site, set()))[1].add(number)
    return out


# --- Eintragen --------------------------------------------------------------------------------


def check_vlans(db: Session, device: RackDevice, vlan_ids: Collection[int]) -> None:
    """Gibt es die VLANs, und passen sie zum Standort des Geräts? Hält sie fest."""
    if device.kind != WITH_VLANS:
        raise invalid(ONLY_SWITCH)
    rows = list(db.scalars(select(NetVlan).where(NetVlan.id.in_(vlan_ids))))
    if len(rows) != len(set(vlan_ids)):
        raise conflict("Ein gewähltes VLAN gibt es nicht mehr. Bitte neu laden.")
    site_id = sites_of(db, [device.id]).get(device.id)
    for row in rows:
        if not same_place(row.site_id, site_id):
            raise invalid(
                f"Das VLAN {vlan_text(row)} gehört zum Standort {place_text(db, row.site_id)}, "
                "das Gerät nicht."
            )


def write_vlans(db: Session, wanted: dict[int, PortVlans]) -> None:
    """Schreibt den Stand je Anschluss; geprüft hat der Aufrufer"""
    if not wanted:
        return
    db.flush()
    db.execute(delete(RackPortVlan).where(RackPortVlan.port_id.in_(wanted)))
    same: dict[tuple[int | None, bool], list[int]] = defaultdict(list)
    rows = []
    for port_id, item in wanted.items():
        same[item.untagged, item.everything].append(port_id)
        if not item.everything:
            # Was untagged ankommt, geht nicht zugleich tagged
            rows += [
                {"port_id": port_id, "vlan_id": vlan_id}
                for vlan_id in sorted(item.tagged - {item.untagged})
            ]
    for (untagged, everything), port_ids in same.items():
        db.execute(
            update(RackPort)
            .where(RackPort.id.in_(port_ids))
            .values(vlan_id=untagged, vlan_all=everything)
        )
    if rows:
        db.execute(insert(RackPortVlan), rows)


def clear_vlans(db: Session, device_id: int, *, only_power: bool = False) -> None:
    """Das Gerät ist kein Switch mehr, oder Anschlüsse sind jetzt Stromanschlüsse"""
    ports = (
        select(RackPort.id)
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .where(RackPortGroup.device_id == device_id)
    )
    if only_power:
        ports = ports.where(RackPortGroup.kind == POWER)
    write_vlans(db, {port_id: PortVlans() for port_id in db.scalars(ports)})


def has_port_vlans(db: Session, device_ids: Collection[int]) -> bool:
    """Ist an einem Anschluss dieser Geräte ein VLAN eingetragen?"""
    tagged = select(RackPortVlan.port_id).where(RackPortVlan.port_id == RackPort.id).exists()
    return bool(
        db.scalar(
            select(RackPort.id)
            .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
            .where(
                RackPortGroup.device_id.in_(device_ids),
                or_(RackPort.vlan_id.is_not(None), RackPort.vlan_all, tagged),
            )
            .limit(1)
        )
    )


# --- Von der Seite der VLANs ------------------------------------------------------------------


@dataclass
class VlanPort:
    device_id: int
    port_id: int
    name: str
    untagged: bool


def ports_with(db: Session, vlan_ids: Collection[int]) -> dict[int, list[VlanPort]]:
    """VLAN → Anschlüsse, an denen es einzeln eingetragen ist"""
    out: dict[int, list[VlanPort]] = defaultdict(list)
    columns = (RackPortGroup.device_id, RackPort.id, RackPortGroup.prefix, RackPort.number)
    joined = RackPort.group_id == RackPortGroup.id
    order = (RackPortGroup.device_id, RackPortGroup.sort, RackPortGroup.id, RackPort.number)
    for vlan_id, device_id, port_id, prefix, number in db.execute(
        select(RackPort.vlan_id, *columns)
        .select_from(RackPortGroup)
        .join(RackPort, joined)
        .where(RackPort.vlan_id.in_(vlan_ids))
        .order_by(*order)
    ).all():
        if vlan_id is not None:
            out[vlan_id].append(VlanPort(device_id, port_id, port_name(prefix, number), True))
    for vlan_id, device_id, port_id, prefix, number in db.execute(
        select(RackPortVlan.vlan_id, *columns)
        .select_from(RackPortGroup)
        .join(RackPort, joined)
        .join(RackPortVlan, RackPortVlan.port_id == RackPort.id)
        .where(RackPortVlan.vlan_id.in_(vlan_ids))
        .order_by(*order)
    ).all():
        out[vlan_id].append(VlanPort(device_id, port_id, port_name(prefix, number), False))
    return out


def devices_with_all(db: Session) -> dict[int, list[str]]:
    """Gerät → seine Anschlüsse, die alle VLANs weitergeben"""
    out: dict[int, list[str]] = defaultdict(list)
    for device_id, prefix, number in db.execute(
        select(RackPortGroup.device_id, RackPortGroup.prefix, RackPort.number)
        .join(RackPort, RackPort.group_id == RackPortGroup.id)
        .where(RackPort.vlan_all.is_(True))
        .order_by(RackPortGroup.device_id, RackPortGroup.sort, RackPortGroup.id, RackPort.number)
    ).all():
        out[device_id].append(port_name(prefix, number))
    return out


def names_text(names: Iterable[str]) -> str:
    """„1-24, SFP 1-2“ aus Namen in der Reihenfolge am Gerät"""
    groups: dict[str, list[int]] = {}
    for name in names:
        prefix, _, number = name.rpartition(" ")
        groups.setdefault(prefix, []).append(int(number))
    return ", ".join(
        f"{prefix} {ports_text(numbers)}" if prefix else ports_text(numbers)
        for prefix, numbers in groups.items()
    )


def foreign_devices(db: Session, user: CurrentUser, device_ids: Collection[int]) -> set[int]:
    """Geräte daraus, die die Person nicht pflegt"""
    if not device_ids:
        return set()
    access = rack_access(db, user)
    return {
        device_id
        for device_id, area_id in db.execute(
            select(RackDevice.id, RackDevice.area_id).where(RackDevice.id.in_(device_ids))
        ).all()
        if not access.may_edit(area_id)
    }


def release_vlans(db: Session, user: CurrentUser, vlan_ids: Collection[int]) -> int:
    """Nimmt VLANs, die gleich gelöscht werden, von allen Anschlüssen; das steht dann auch im
    Verlauf der Geräte. Liefert die Zahl der Anschlüsse."""
    ports = [port for found in ports_with(db, vlan_ids).values() for port in found]
    if not ports:
        return 0
    devices = list(
        db.scalars(
            select(RackDevice)
            .where(RackDevice.id.in_({port.device_id for port in ports}))
            .order_by(RackDevice.id)
        )
    )
    before = {device.id: vlan_details(db, device.id) for device in devices}
    db.execute(update(RackPort).where(RackPort.vlan_id.in_(vlan_ids)).values(vlan_id=None))
    db.execute(delete(RackPortVlan).where(RackPortVlan.vlan_id.in_(vlan_ids)))
    for device in devices:
        touch(device, user)
        log(db, user, device, before[device.id], vlan_details(db, device.id))
    return len({port.port_id for port in ports})


def far_port(db: Session, vlan_id: int, site_id: int | None) -> str:
    """Name eines Geräts mit diesem VLAN, das nicht zum neuen Standort passte"""
    if site_id is None:
        return ""
    device_ids = {port.device_id for port in ports_with(db, [vlan_id])[vlan_id]}
    sites = sites_of(db, device_ids)
    for device_id in sorted(device_ids):
        if not same_place(sites.get(device_id), site_id):
            return db.get_one(RackDevice, device_id).name
    return ""


def names_of(db: Session, device_ids: Collection[int]) -> dict[int, str]:
    return {
        device_id: name
        for device_id, name in db.execute(
            select(RackDevice.id, RackDevice.name).where(RackDevice.id.in_(device_ids))
        ).all()
    }


def choices_for(db: Session, device_id: int) -> list[VlanRef]:
    """VLANs, die am Standort des Geräts gelten; ohne Standort alle"""
    site_id = sites_of(db, [device_id]).get(device_id)
    query = select(NetVlan).order_by(NetVlan.number, NetVlan.id)
    if site_id is not None:
        query = query.where(or_(NetVlan.site_id.is_(None), NetVlan.site_id == site_id))
    return [
        VlanRef(id=row.id, number=row.number, name=row.name, color=row.color)
        for row in db.scalars(query)
    ]
