"""Plätze im Rack: was belegt ist, was noch passt, und der Raum im IT-Bestand."""

from collections.abc import Iterable

from sqlalchemy import func, select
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
from werkbank.modules.racks.common import conflict, he_text
from werkbank.modules.racks.models import (
    EDGES,
    SIDES,
    UPRIGHT,
    UPRIGHT_MAX,
    Rack,
    RackDevice,
)
from werkbank.modules.racks.room_names import room_title, shown_name


def edge_text(side: str, edge: str) -> str:
    """Mit Blickrichtung: „links“ allein wäre von vorn und von hinten verschieden"""
    return f"seitlich {side} {edge} (von {side} gesehen)"


def seat_text(rack: str, unit: float | None, side: str, edge: str, *, facing: bool = True) -> str:
    """„Rack A1, HE 12 vorn“ oder seitlich (`edge_text`). `facing`: in Höheneinheiten
    auch die Seite nennen; seitlich gehört sie immer dazu, sonst wäre „links“ offen."""
    if edge:
        return f"Rack {rack}, {edge_text(SIDES[side], EDGES[edge])}"
    return f"Rack {rack}, HE {he_text(unit or 0)}{f' {SIDES[side]}' if facing else ''}"


def standing_text(room: InventoryRoom | None, spot: str = "") -> str:
    """„Raum 2.14, ohne Rack (Regal links)“; von Büros nur die Nummer"""
    title = room_title(shown_name(room.name, room.kind)) if room else "Raum unbekannt"
    return f"{title}, ohne Rack{f' ({spot})' if spot else ''}"


def place_text(db: Session, row: RackDevice) -> str:
    if row.room_id is not None:
        return standing_text(db.get(InventoryRoom, row.room_id), row.spot)
    rack = db.get(Rack, row.rack_id) if row.rack_id is not None else None
    if rack is None:
        return "nicht eingebaut"
    room = db.get(InventoryRoom, rack.room_id)
    where = f"{room.name}, " if room else ""
    return f"{where}{seat_text(rack.name, row.unit, row.side, row.edge)}"


def _in_units(devices: Iterable[RackDevice]) -> Iterable[RackDevice]:
    """Ohne die seitlichen: Sie belegen keine Höheneinheit."""
    return (device for device in devices if not device.edge)


def _span(device: RackDevice) -> tuple[float, float]:
    """Von (einschließlich) bis (ausschließlich): HE 12 reicht von 12 bis 13."""
    start = device.unit or 0
    return start, start + device.units


def sorted_upright(devices: Iterable[RackDevice]) -> list[RackDevice]:
    """Die seitlichen, in fester Reihenfolge von außen nach innen"""
    return sorted(
        (device for device in devices if device.edge),
        key=lambda device: (device.side, device.edge, device.name.lower(), device.id),
    )


def used_units(devices: Iterable[RackDevice]) -> float:
    """Belegte Höheneinheiten; Geräte vorn und hinten auf gleicher Höhe zählen einmal."""
    halves: set[int] = set()
    for device in _in_units(devices):
        start, end = _span(device)
        halves.update(range(int(start * 2), int(end * 2)))
    return len(halves) / 2


def largest_gap(units: int, devices: Iterable[RackDevice]) -> float:
    """Größter freier Platz am Stück, vorn und hinten frei"""
    best = run = 0
    taken: set[int] = set()
    for device in _in_units(devices):
        start, end = _span(device)
        taken.update(range(int(start * 2), int(end * 2)))
    for half in range(2, units * 2 + 2):
        run = 0 if half in taken else run + 1
        best = max(best, run)
    return best / 2


def top_units(devices: Iterable[RackDevice]) -> float:
    """So hoch ist das Rack belegt (0: leer)."""
    return max((_span(device)[1] - 1 for device in _in_units(devices)), default=0)


def in_the_way(
    devices: Iterable[RackDevice], unit: float, units: float, side: str, half: bool
) -> RackDevice | None:
    """Gerät, das den Platz ganz oder zum Teil belegt. Zwei Geräte halber Tiefe teilen sich eine
    Höheneinheit, wenn eins vorn und eins hinten sitzt."""
    for device in _in_units(devices):
        start, end = _span(device)
        if unit >= end or start >= unit + units:
            continue
        if half and device.half_depth and device.side != side:
            continue
        return device
    return None


def check_place(db: Session, rack: Rack, unit: float, device: RackDevice, side: str) -> None:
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
        raise conflict(f"Kein Platz: Dort sitzt {other.name} (ab HE {he_text(other.unit or 0)}).")


def check_edge(db: Session, rack: Rack, device: RackDevice, side: str, edge: str) -> None:
    """Passt die Leiste an diese Seite? `lock_racks` hält der Aufrufer."""
    if device.kind != UPRIGHT:
        raise conflict("Seitlich lassen sich nur Steckdosenleisten einbauen.")
    others = db.scalar(
        select(func.count())
        .select_from(RackDevice)
        .where(
            RackDevice.rack_id == rack.id,
            RackDevice.side == side,
            RackDevice.edge == edge,
            RackDevice.id != (device.id or 0),
        )
    )
    if (others or 0) >= UPRIGHT_MAX:
        raise conflict(
            f"Kein Platz: {SIDES[side].capitalize()} {EDGES[edge]} sitzen in Rack {rack.name} "
            f"schon {UPRIGHT_MAX} Leisten."
        )


def take_out(device: RackDevice) -> None:
    """Ausbauen; die Seite bleibt als Vorschlag für das nächste Mal."""
    device.rack_id, device.unit, device.edge = None, None, ""
    device.room_id, device.spot = None, ""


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


def built_in(rack: Rack) -> str:
    """Grund für `sync_hardware_room`"""
    return f"In Rack {rack.name} eingebaut"


STANDS_FREE = "Als Rack-Gerät ohne Rack in den Raum gestellt"


def sync_hardware_room(
    db: Session,
    user: CurrentUser,
    ip: str | None,
    device: RackDevice,
    room_id: int,
    reason: str,
) -> None:
    """Steht das Gerät auch im IT-Bestand, gilt dort derselbe Raum (mit Verlauf), wenn die Person
    den Bestand bearbeiten darf. Sonst, und wenn es dort inzwischen jemandem zugeordnet oder
    ausgemustert ist, bleibt der Eintrag dort, wie er ist; am Gerät steht dann ein Hinweis."""
    if device.hardware_id is None or not user.has_any_role(Role.INVENTORY_EDITOR):
        return
    row = db.get(InventoryHardware, device.hardware_id)
    if row is None or row.room_id == room_id:
        return
    row = free_hardware(db, device.hardware_id)
    if row is None or row.room_id == room_id:
        return
    before = place_label(room_place(db, row.room_id))
    row.room_id = room_id
    after = place_label(room_place(db, room_id))
    add_event(db, row.id, user, f"{reason}. Standort: {before} → {after}")
    details = {"name": row.name, "vorher": {"standort": before}, "nachher": {"standort": after}}
    write_audit(
        db,
        module=INVENTORY,
        action="bestand.geraet_geaendert",
        user_id=user.user_id,
        object_type="geraet",
        object_id=str(row.id),
        ip=ip,
        details={**details, "grund": reason},
    )
