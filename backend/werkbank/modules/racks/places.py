"""Plätze im Rack: was belegt ist, was noch passt, und der Raum im IT-Bestand."""

from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.api import MODULE as INVENTORY
from werkbank.modules.inventory.api import (
    STATUS_ACTIVE,
    active_issue,
    add_event,
    open_loan,
    place_label,
)
from werkbank.modules.inventory.models import InventoryHardware, InventoryRoom
from werkbank.modules.inventory.places import room_place
from werkbank.modules.racks.common import conflict
from werkbank.modules.racks.models import SIDES, Rack, RackDevice


def place_text(db: Session, row: RackDevice) -> str:
    rack = db.get(Rack, row.rack_id) if row.rack_id is not None else None
    if rack is None:
        return "nicht eingebaut"
    room = db.get(InventoryRoom, rack.room_id)
    where = f"{room.name}, " if room else ""
    return f"{where}Rack {rack.name}, HE {row.unit} {SIDES[row.side]}"


def _span(device: RackDevice) -> range:
    start = device.unit or 0
    return range(start, start + device.units)


def used_units(devices: Iterable[RackDevice]) -> int:
    return len({unit for device in devices for unit in _span(device)})


def top_units(devices: Iterable[RackDevice]) -> int:
    """Höchste belegte Höheneinheit (0: leer)."""
    return max((_span(device).stop - 1 for device in devices), default=0)


def in_the_way(
    devices: Iterable[RackDevice], unit: int, units: int, side: str, half: bool
) -> RackDevice | None:
    """Gerät, das den Platz ganz oder zum Teil belegt. Zwei Geräte halber Tiefe teilen sich eine
    Höheneinheit, wenn eins vorn und eins hinten sitzt."""
    for device in devices:
        if unit > _span(device).stop - 1 or _span(device).start > unit + units - 1:
            continue
        if half and device.half_depth and device.side != side:
            continue
        return device
    return None


def check_place(db: Session, rack: Rack, unit: int, device: RackDevice, side: str) -> None:
    """Passt das Gerät an diesen Platz? `lock_racks` hält der Aufrufer."""
    if unit < 1 or unit + device.units - 1 > rack.units:
        raise conflict(
            f"Das Gerät passt dort nicht: Rack {rack.name} hat {rack.units} Höheneinheiten."
        )
    others = db.scalars(
        select(RackDevice).where(RackDevice.rack_id == rack.id, RackDevice.id != (device.id or 0))
    )
    other = in_the_way(others, unit, device.units, side, device.half_depth)
    if other is not None:
        raise conflict(f"Kein Platz: Dort sitzt {other.name} (ab HE {other.unit}).")


def unassigned(db: Session, row: InventoryHardware) -> bool:
    """Frei im Bestand: aktiv, weder Stelle noch Arbeitsplatz, nicht verliehen oder reserviert."""
    return (
        row.status == STATUS_ACTIVE
        and row.position_id is None
        and row.workplace_id is None
        and open_loan(db, row.id) is None
        and active_issue(db, row.id) is None
    )


def free_hardware(db: Session, hardware_id: int) -> InventoryHardware | None:
    """Freies Gerät, gesperrt; None, wenn es das nicht gibt oder es vergeben ist. Vergebene werden
    gar nicht erst gesperrt: Sonst wartete das Zusammenführen von Stellen auf diese Anfrage."""
    row = db.get(InventoryHardware, hardware_id, populate_existing=True)
    if row is None or not unassigned(db, row):
        return None
    row = db.get(InventoryHardware, hardware_id, with_for_update=True, populate_existing=True)
    return row if row is not None and unassigned(db, row) else None


def sync_hardware_room(
    db: Session, user: CurrentUser, ip: str | None, device: RackDevice, rack: Rack
) -> None:
    """Steht das Gerät auch im IT-Bestand, gilt dort derselbe Raum (mit Verlauf), wenn die Person
    den Bestand bearbeiten darf. Sonst, und wenn es dort inzwischen jemandem zugeordnet oder
    ausgemustert ist, bleibt der Eintrag dort, wie er ist; am Gerät steht dann ein Hinweis."""
    if device.hardware_id is None or not user.has_any_role(Role.INVENTORY_EDITOR):
        return
    row = db.get(InventoryHardware, device.hardware_id)
    if row is None or row.room_id == rack.room_id:
        return
    row = free_hardware(db, device.hardware_id)
    if row is None or row.room_id == rack.room_id:
        return
    before = place_label(room_place(db, row.room_id))
    row.room_id = rack.room_id
    after = place_label(room_place(db, rack.room_id))
    add_event(db, row.id, user, f"In Rack {rack.name} eingebaut. Standort: {before} → {after}")
    details = {"name": row.name, "vorher": {"standort": before}, "nachher": {"standort": after}}
    write_audit(
        db,
        module=INVENTORY,
        action="bestand.geraet_geaendert",
        user_id=user.user_id,
        object_type="geraet",
        object_id=str(row.id),
        ip=ip,
        details={**details, "grund": f"In Rack {rack.name} eingebaut"},
    )
