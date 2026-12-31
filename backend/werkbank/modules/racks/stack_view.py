"""Switch-Stacks zum Anzeigen: an Gerät, Rack und Liste. Geändert werden sie in stacks.py."""

from collections.abc import Iterable

from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import InventoryRoom
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.network.models import NetHost
from werkbank.modules.racks.common import audit
from werkbank.modules.racks.models import Rack, RackDevice, RackStack, device_room
from werkbank.modules.racks.room_names import shown_name

# Nur diese Art bildet einen Stack
STACKABLE = "switch"


class StackRef(BaseModel):
    """Stack an einem Gerät, mit seiner Nummer darin"""

    id: int
    name: str
    number: int
    master: bool
    # Zahl der Mitglieder
    count: int


class StackMemberOut(BaseModel):
    device_id: int
    name: str
    number: int
    master: bool
    rack: str
    unit: float | None
    side: str
    room_id: int | None
    room: str
    # Verwaltungsadresse, nur mit „Netz“
    address: str
    can_edit: bool


class StackOut(BaseModel):
    id: int
    name: str
    members: list[StackMemberOut]


def stack_refs(db: Session, rows: Iterable[RackDevice]) -> dict[int, StackRef]:
    """Gerät → sein Stack"""
    found = [row for row in rows if row.stack_id is not None]
    if not found:
        return {}
    ids = {row.stack_id for row in found}
    stacks = {
        stack_id: (name, count)
        for stack_id, name, count in db.execute(
            select(RackStack.id, RackStack.name, func.count(RackDevice.id))
            .join(RackDevice, RackDevice.stack_id == RackStack.id)
            .where(RackStack.id.in_(ids))
            .group_by(RackStack.id)
        ).all()
    }
    return {
        row.id: StackRef(
            id=row.stack_id,
            name=stacks[row.stack_id][0],
            number=row.stack_no or 0,
            master=row.stack_master,
            count=stacks[row.stack_id][1],
        )
        for row in found
        if row.stack_id in stacks
    }


def stack_of(
    db: Session, stack_id: int | None, access: NetAccess, *, addresses: bool
) -> StackOut | None:
    """Ein Stack mit allen Mitgliedern, nach ihrer Nummer"""
    stack = db.get(RackStack, stack_id) if stack_id is not None else None
    if stack is None:
        return None
    rows = db.execute(
        select(RackDevice, Rack.name, InventoryRoom, NetHost.address)
        .outerjoin(Rack, Rack.id == RackDevice.rack_id)
        .outerjoin(InventoryRoom, InventoryRoom.id == device_room)
        .outerjoin(NetHost, NetHost.id == RackDevice.host_id)
        .where(RackDevice.stack_id == stack.id)
        .order_by(RackDevice.stack_no)
    ).all()
    return StackOut(
        id=stack.id,
        name=stack.name,
        members=[
            StackMemberOut(
                device_id=row.id,
                name=row.name,
                number=row.stack_no or 0,
                master=row.stack_master,
                rack=rack or "",
                unit=row.unit,
                side=row.side,
                room_id=room.id if room else None,
                room=shown_name(room.name, room.kind) if room else "",
                address=(address or "") if addresses else "",
                can_edit=access.may_edit(row.area_id),
            )
            for row, rack, room, address in rows
        ],
    )


def member_text(name: str, number: int | None, master: bool) -> str:
    """„Stack A, Mitglied 2, Master“, so steht es im Verlauf"""
    return f"{name}, Mitglied {number}{', Master' if master else ''}"


def stack_text(db: Session, row: RackDevice) -> str:
    stack = db.get(RackStack, row.stack_id) if row.stack_id is not None else None
    return member_text(stack.name, row.stack_no, row.stack_master) if stack else ""


def drop_empty_stacks(db: Session, user: CurrentUser, ip: str | None) -> None:
    """Nach dem letzten Mitglied geht auch der Stack. `lock_racks` hält der Aufrufer."""
    db.flush()
    used = select(RackDevice.stack_id).where(RackDevice.stack_id.is_not(None))
    for stack in db.scalars(select(RackStack).where(RackStack.id.not_in(used))).all():
        details = {"name": stack.name, "grund": "kein Mitglied mehr"}
        audit(db, user, ip, "rack_stack.aufgeloest", "rack_stack", stack.id, details)
        db.delete(stack)
    db.flush()
