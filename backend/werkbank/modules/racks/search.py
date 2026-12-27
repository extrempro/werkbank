"""Suche in „Racks & Kabel“: Racks, Rack-Geräte und Strecken."""

from sqlalchemy import case, cast, func, select
from sqlalchemy.orm import aliased
from sqlalchemy.types import String

from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.inventory.models import (
    InventoryFloor,
    InventoryRackRole,
    InventoryRoom,
    InventorySection,
    InventorySite,
)
from werkbank.modules.racks.common import RACK_ROLES, he_text
from werkbank.modules.racks.models import KINDS, Rack, RackDevice, RackField, RackRun, RackStack

MODULE = "Racks & Kabel"


def racks_search(ctx: SearchContext) -> list[SearchHit]:
    """Nur mit einer Rolle für Racks. Verknüpfte Hardware sucht der IT-Bestand mit seinen Rechten,
    IP-Adressen das Netz."""
    if not ctx.user.has_any_role(*RACK_ROLES):
        return []
    return [*_racks(ctx), *_devices(ctx), *_runs(ctx)]


def _racks(ctx: SearchContext) -> list[SearchHit]:
    rows = ctx.db.execute(
        select(Rack, InventoryRoom.name, InventorySite.name)
        .join(InventoryRoom, InventoryRoom.id == Rack.room_id)
        .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
        .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
        .join(InventorySite, InventorySite.id == InventorySection.site_id)
        .where(
            ctx.where(
                Rack.name,
                Rack.note,
                InventoryRoom.name,
                InventoryRoom.description,
                InventorySite.name,
            )
        )
        .order_by(ctx.order(Rack.name), func.lower(Rack.name), Rack.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Rack",
            title=rack.name,
            subtitle=f"{site} · Raum {room} · {rack.units} HE",
            link=f"/bestand/racks/raum/{rack.room_id}?rack={rack.id}",
        )
        for rack, room, site in rows
    ]


def _devices(ctx: SearchContext) -> list[SearchHit]:
    # Werte der eigenen Felder, die es für die Art des Geräts gibt (wie fields_for)
    fields = (
        select(func.string_agg(RackDevice.fields.op("->>")(cast(RackField.id, String)), " "))
        .where(RackField.kinds.has_key(RackDevice.kind))
        .correlate(RackDevice)
        .scalar_subquery()
    )
    rows = ctx.db.execute(
        select(RackDevice, Rack.name, InventoryRoom.name, InventoryRackRole.name)
        .outerjoin(Rack, Rack.id == RackDevice.rack_id)
        .outerjoin(InventoryRoom, InventoryRoom.id == Rack.room_id)
        .outerjoin(RackStack, RackStack.id == RackDevice.stack_id)
        .outerjoin(InventoryRackRole, InventoryRackRole.id == RackDevice.role_id)
        .where(
            ctx.where(
                RackDevice.name,
                RackDevice.model,
                RackDevice.serial,
                RackDevice.note,
                case(KINDS, value=RackDevice.kind, else_=""),
                fields,
                RackStack.name,
                InventoryRackRole.name,
                Rack.name,
            )
        )
        .order_by(ctx.order(RackDevice.name), func.lower(RackDevice.name), RackDevice.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Rack-Gerät",
            title=device.name,
            subtitle=" · ".join(
                part
                for part in (
                    KINDS.get(device.kind, device.kind),
                    role,
                    device.model,
                    f"Raum {room}, Rack {rack}, HE {he_text(device.unit or 0)}"
                    if rack
                    else "nicht eingebaut",
                )
                if part
            ),
            link=f"/bestand/racks/geraete/{device.id}",
        )
        for device, rack, room, role in rows
    ]


def _runs(ctx: SearchContext) -> list[SearchHit]:
    start, end = aliased(RackDevice), aliased(RackDevice)
    rows = ctx.db.execute(
        select(RackRun, start.name, end.name)
        .join(start, start.id == RackRun.a_device_id)
        .join(end, end.id == RackRun.b_device_id)
        .where(ctx.where(RackRun.name, start.name, end.name))
        .order_by(ctx.order(RackRun.name), func.lower(RackRun.name), RackRun.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Strecke",
            title=run.name,
            subtitle=f"von {a} nach {b}",
            link=f"/bestand/racks/strecken/{run.id}",
        )
        for run, a, b in rows
    ]
