"""Suche in „Racks & Kabel“: Racks, Geräte, Modelle, Kabel, Räume und Access Points."""

from typing import Any

from sqlalchemy import case, cast, func, or_, select
from sqlalchemy.orm import aliased
from sqlalchemy.types import String

from werkbank.core.roles import Role
from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.inventory.models import (
    InventoryFloor,
    InventoryRackRole,
    InventoryRoom,
    InventorySection,
    InventorySite,
)
from werkbank.modules.monitoring.fortigate.models import FgDevice
from werkbank.modules.racks.access_point_view import sees_new, sees_stock
from werkbank.modules.racks.cables import PATCH, cable_ends
from werkbank.modules.racks.common import RACK_ROLES, he_text
from werkbank.modules.racks.fiber import FIBERS, fiber_text
from werkbank.modules.racks.models import (
    KINDS,
    Rack,
    RackCable,
    RackCassette,
    RackDevice,
    RackField,
    RackModel,
    RackModelName,
    RackRun,
    RackStack,
    device_room,
)
from werkbank.modules.racks.places import seat_text, standing_text
from werkbank.modules.racks.plan_models import MISSING, PlanDevice, PlanPlace
from werkbank.modules.racks.plans import LOCATION_ROLES, tree_room
from werkbank.modules.racks.room_names import room_title

MODULE = "Racks & Kabel"
# So lang muss ein Wort sein, damit die Suche auch im Fasertyp nachsieht
FIBER_MIN = 3


def racks_search(ctx: SearchContext) -> list[SearchHit]:
    """Nur mit einer Rolle für Racks. Verknüpfte Hardware sucht der IT-Bestand mit seinen Rechten,
    IP-Adressen das Netz."""
    if not ctx.user.has_any_role(*RACK_ROLES):
        # Access Points sieht auch, wer Standorte über den IT-Bestand liest; mit dem Recht
        # „Standorte“ allein gibt es nur die Räume
        points = _access_points(ctx) if sees_stock(ctx.user) else []
        return [*_rooms(ctx), *points] if ctx.user.has_any_role(*LOCATION_ROLES) else points
    return [
        *_racks(ctx),
        *_devices(ctx),
        *_models(ctx),
        *_cables(ctx),
        *_cassettes(ctx),
        *_runs(ctx),
        *_rooms(ctx),
        *_access_points(ctx),
    ]


def _access_points(ctx: SearchContext) -> list[SearchHit]:
    """Plätze auf dem Grundriss und, nur für die IT, neue Geräte aus der FortiGate."""
    columns = [
        PlanPlace.name,
        PlanDevice.name,
        PlanDevice.model,
        PlanDevice.serial,
        InventoryFloor.name,
        InventorySite.name,
    ]
    if sees_stock(ctx.user):
        columns.append(PlanPlace.note)
    rows = ctx.db.execute(
        select(PlanPlace, PlanDevice, InventoryFloor.name, InventorySite.name)
        .join(InventoryFloor, InventoryFloor.id == PlanPlace.floor_id)
        .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
        .join(InventorySite, InventorySite.id == InventorySection.site_id)
        .outerjoin(PlanDevice, PlanDevice.id == PlanPlace.device_id)
        .where(ctx.where(*columns))
        .order_by(ctx.order(PlanPlace.name), func.lower(PlanPlace.name), PlanPlace.id)
        .limit(FETCH_PER_KIND)
    ).all()
    hits = [
        SearchHit(
            module=MODULE,
            kind="Access Point",
            title=place.name,
            subtitle=" · ".join(
                part for part in (site, floor, device.model if device else "ohne Gerät") if part
            ),
            link=f"/bestand/standorte/etage/{place.floor_id}?ap={place.id}",
        )
        for place, device, floor, site in rows
    ]
    if not sees_new(ctx.user):
        return hits
    drawn = select(PlanPlace.device_id).where(PlanPlace.device_id.is_not(None))
    fresh = ctx.db.scalars(
        select(PlanDevice)
        .join(FgDevice, FgDevice.id == PlanDevice.fortigate_id)
        .where(
            FgDevice.enabled.is_(True),
            PlanDevice.id.not_in(drawn),
            PlanDevice.state != MISSING,
            ctx.where(PlanDevice.name, PlanDevice.model, PlanDevice.serial),
        )
        .order_by(ctx.order(PlanDevice.name), func.lower(PlanDevice.name), PlanDevice.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return hits + [
        SearchHit(
            module=MODULE,
            kind="Access Point",
            title=device.name or device.serial,
            subtitle=f"{device.model} · noch nicht eingezeichnet",
            link="/bestand/standorte",
        )
        for device in fresh
    ]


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
        select(RackDevice, Rack.name, InventoryRoom, InventoryRackRole.name)
        .outerjoin(Rack, Rack.id == RackDevice.rack_id)
        .outerjoin(InventoryRoom, InventoryRoom.id == device_room)
        .outerjoin(RackStack, RackStack.id == RackDevice.stack_id)
        .outerjoin(InventoryRackRole, InventoryRackRole.id == RackDevice.role_id)
        .where(
            ctx.where(
                RackDevice.name,
                RackDevice.model,
                RackDevice.serial,
                RackDevice.note,
                RackDevice.spot,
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
            kind="Infrastruktur-Gerät",
            title=device.name,
            subtitle=" · ".join(
                part
                for part in (
                    KINDS.get(device.kind, device.kind),
                    role,
                    device.model,
                    f"Raum {room.name}, "
                    + seat_text(rack, device.unit, device.side, device.edge, facing=False)
                    if rack and room
                    else standing_text(room)
                    if room
                    else "nicht eingebaut",
                )
                if part
            ),
            link=f"/bestand/racks/geraete/{device.id}",
        )
        for device, rack, room, role in rows
    ]


def _models(ctx: SearchContext) -> list[SearchHit]:
    kind = case(*((RackModel.kind == key, label) for key, label in KINDS.items()), else_="")
    # Auch unter dem Namen von vor dem Zusammenlegen
    former = select(RackModelName.model_id).where(ctx.where(RackModelName.name))
    rows = ctx.db.scalars(
        select(RackModel)
        .where(or_(ctx.where(RackModel.name, kind), RackModel.id.in_(former)))
        .order_by(ctx.order(RackModel.name), func.lower(RackModel.name), RackModel.id)
        .limit(FETCH_PER_KIND)
    )
    return [
        SearchHit(
            module=MODULE,
            kind="Rack-Modell",
            title=row.name,
            subtitle=f"{KINDS.get(row.kind, row.kind)} · {he_text(row.units)} HE",
            link=f"/bestand/racks/modelle?auswahl=modell-{row.id}",
        )
        for row in rows
    ]


def _fiber_column(ctx: SearchContext, key: Any) -> list[Any]:
    """Fasertyp als Text wie in der Oberfläche. Bei „1“ oder „om“ zählt er nicht, sonst stünde
    jedes Kabel mit OM1 in der Liste."""
    if all(len(word) < FIBER_MIN for word in ctx.words):
        return []
    return [case(FIBERS, value=key, else_="")]


def _with_fiber(text: str, fiber: str) -> str:
    return " · ".join(part for part in (text, fiber_text(fiber)) if part)


def _cables(ctx: SearchContext) -> list[SearchHit]:
    """An Bezeichnung und Fasertyp, nicht an den Geräten: Sonst stünde jedes Kabel daran in der
    Liste."""
    # Der Schlüssel einer Kassette fängt mit dem Fasertyp an (cassette_link.fiber_in)
    fiber = func.coalesce(func.split_part(RackCassette.cable, "-", 1), RackCable.fiber)
    rows = ctx.db.execute(
        select(RackCable.id, RackCable.label, fiber.label("fiber"))
        .outerjoin(RackCassette, RackCassette.cable_id == RackCable.id)
        .where(ctx.where(RackCable.label, *_fiber_column(ctx, fiber)))
        .order_by(ctx.order(RackCable.label), func.lower(RackCable.label), RackCable.id)
        .limit(FETCH_PER_KIND)
    ).all()
    ends = cable_ends(ctx.db, [row.id for row in rows])
    return [
        SearchHit(
            module=MODULE,
            kind="Patchkabel",
            title=row.label or "Ohne Bezeichnung",
            subtitle=_with_fiber(
                " nach ".join(
                    ref.title
                    for ref in sorted(
                        ends.get(row.id, []), key=lambda ref: ref.device_kind == PATCH
                    )
                ),
                row.fiber,
            ),
            link=f"/bestand/racks/kabel?reiter=liste&auswahl={row.id}",
        )
        for row in rows
    ]


def _cassettes(ctx: SearchContext) -> list[SearchHit]:
    """Freie Kassetten an ihrer Nummer; steckt eine, steht sie schon als Patchkabel da."""
    rows = ctx.db.execute(
        select(RackCassette, RackDevice.name)
        .join(RackDevice, RackDevice.id == RackCassette.device_id)
        .where(RackCassette.cable_id.is_(None), ctx.where(RackCassette.label))
        .order_by(ctx.order(RackCassette.label), func.lower(RackCassette.label), RackCassette.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Kassette",
            title=row.label,
            subtitle=f"{frame}, Kassette {row.slot}, {'defekt' if row.defect else 'frei'}",
            link=f"/bestand/racks/geraete/{row.device_id}?kassette={row.slot}",
        )
        for row, frame in rows
    ]


def _runs(ctx: SearchContext) -> list[SearchHit]:
    start, end = aliased(RackDevice), aliased(RackDevice)
    rows = ctx.db.execute(
        select(RackRun, start.name, end.name)
        .join(start, start.id == RackRun.a_device_id)
        .join(end, end.id == RackRun.b_device_id)
        .where(ctx.where(RackRun.name, start.name, end.name, *_fiber_column(ctx, RackRun.fiber)))
        .order_by(ctx.order(RackRun.name), func.lower(RackRun.name), RackRun.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Feste Leitung",
            title=run.name,
            subtitle=_with_fiber(f"von {a} nach {b}", run.fiber),
            link=f"/bestand/racks/kabel/fest/{run.id}",
        )
        for run, a, b in rows
    ]


def _rooms(ctx: SearchContext) -> list[SearchHit]:
    """Räume unter „Standorte“, für Personen ohne Rechte am IT-Bestand; mit ihnen sucht der Bestand.

    Verglichen wird erst nach ``tree_room`` und nicht in der Datenbank: Sonst verriete ein Treffer
    die Nutzung eines Büros. Sie sieht nur, wer den IT-Bestand liest oder Standorte verwaltet.
    """
    if ctx.user.has_any_role(Role.INVENTORY_READER, Role.INVENTORY_EDITOR):
        return []
    full = ctx.user.has_any_role(Role.LOCATIONS_ADMIN)
    rows = ctx.db.execute(
        select(InventoryRoom.id, InventoryRoom.name, InventoryRoom.description, InventoryRoom.kind)
        .add_columns(InventoryFloor.id, InventoryFloor.name, InventorySite.name)
        .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
        .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
        .join(InventorySite, InventorySite.id == InventorySection.site_id)
    ).all()
    found = []
    for room_id, name, description, kind, floor_id, floor, site in rows:
        room = tree_room(room_id, name, description, kind, full=full)
        if ctx.found((room.name, room.description, floor, site)):
            found.append((room, floor_id, floor, site))
    found.sort(key=lambda hit: (ctx.rank(hit[0].name), hit[0].name.casefold(), hit[0].id))
    return [
        SearchHit(
            module="IT-Bestand",
            kind="Raum",
            title=room_title(room.name),
            subtitle=" · ".join(part for part in (room.description, site, floor) if part),
            link=f"/bestand/standorte/etage/{floor_id}/raum/{room.id}",
        )
        for room, floor_id, floor, site in found[:FETCH_PER_KIND]
    ]
