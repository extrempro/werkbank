"""Geräte auf dem Grundriss: was direkt in einem Raum oder Flur steht.

Zwei Quellen, je Gerät ein Eintrag: Geräte aus dem IT-Bestand mit eigenem Raum und Geräte der
Racks, die ohne Rack im Raum stehen. Was am Arbeitsplatz steht, gehört zu dessen Punkt, was im Rack
sitzt, zum Rack, und Access Points haben ihren eigenen Platz. Der Punkt steht in Prozent des Raums
(`point_x`, `point_y`) und wandert mit ihm; hier gehen Stellen in Prozent der Etage hin und her.
"""

from typing import Annotated, Literal, Self

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_DB_ID
from werkbank.core.deps import DbDep
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.api import (
    STATUS_ACTIVE,
    Editor,
    _audit,
    add_event,
    open_loan,
    place_label,
)
from werkbank.modules.inventory.models import (
    InventoryFloor,
    InventoryHardware,
    InventoryKind,
    InventoryLoanItem,
    InventoryRoom,
)
from werkbank.modules.inventory.places import room_place
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.access_point_view import sees_stock
from werkbank.modules.racks.access_points import Percent, PlanReader
from werkbank.modules.racks.activity import kind_label
from werkbank.modules.racks.cables import cables_leaving
from werkbank.modules.racks.common import (
    RACK_ROLES,
    DbId,
    Reader,
    conflict,
    may_care,
    rack_access,
)
from werkbank.modules.racks.devices import (
    RoomPlaceIn,
    device_values,
    own_device,
    relocate,
    save_device,
)
from werkbank.modules.racks.models import RackDevice
from werkbank.modules.racks.plan_models import PlanDevice, PlanPlace
from werkbank.modules.racks.room_lines import lines_leaving

router = APIRouter(prefix="/api/racks/grundriss")

Source = Literal["bestand", "infrastruktur"]
MOVED = "{} hat inzwischen jemand umgestellt. Schau dir den Platz neu an."
ROOMS_CHANGED = "An dieser Stelle ist der Raum nicht mehr. Lade die Seite neu."


class FloorDevice(BaseModel):
    source: Source
    # Nummer in der Quelle; erst zusammen mit ihr eindeutig
    id: int
    name: str
    kind: str
    # Schlüssel der Art für das Symbol; bei Geräten aus dem IT-Bestand leer
    kind_key: str
    model: str
    room_id: int
    # „Regal links“; nur an Geräten der Infrastruktur
    spot: str
    # In Prozent der Etage wie die Räume; None: nicht eingezeichnet
    x: float | None
    y: float | None
    can_edit: bool


# --- Lesen ------------------------------------------------------------------------------------


def _on_floor(room: InventoryRoom, x: float | None, y: float | None) -> dict[str, float | None]:
    if x is None or y is None:
        return {"x": None, "y": None}
    return {
        "x": round(room.x + room.w * x / 100, 2),
        "y": round(room.y + room.h * y / 100, 2),
    }


def _stock_devices(
    db: Session, user: CurrentUser, rooms: dict[int, InventoryRoom], racks: bool
) -> list[FloorDevice]:
    """Aus dem IT-Bestand, ohne verliehene, eingebaute und solche mit Platz als Access Point.
    `racks`: Was auch als Infrastruktur im Raum steht, kommt schon von dort."""
    lent = select(InventoryLoanItem.hardware_id).where(InventoryLoanItem.returned_on.is_(None))
    hung = (
        select(func.lower(PlanDevice.serial))
        .join(PlanPlace, PlanPlace.device_id == PlanDevice.id)
        .where(PlanDevice.serial != "")
    )
    found = db.execute(
        select(InventoryHardware, InventoryKind.name, RackDevice)
        .join(InventoryKind, InventoryKind.id == InventoryHardware.kind_id)
        .outerjoin(RackDevice, RackDevice.hardware_id == InventoryHardware.id)
        .where(
            InventoryHardware.room_id.in_(rooms),
            InventoryHardware.status == STATUS_ACTIVE,
            InventoryHardware.position_id.is_(None),
            InventoryHardware.workplace_id.is_(None),
            InventoryHardware.id.not_in(lent),
            func.lower(InventoryHardware.serial).not_in(hung),
        )
    ).all()
    out = []
    for row, kind, device in found:
        standing = device is not None and device.room_id is not None
        if device is not None and (device.rack_id is not None or (standing and racks)):
            continue
        # Steht es laut Infrastruktur im Raum, gilt deren Punkt; gepflegt wird er dort
        here = standing and device.room_id == row.room_id
        point = (device.point_x, device.point_y) if here else (row.point_x, row.point_y)
        room = rooms[row.room_id or 0]
        out.append(
            FloorDevice(
                source="bestand",
                id=row.id,
                name=row.label,
                kind=kind,
                kind_key="",
                model="" if row.label == row.name else row.name,
                room_id=room.id,
                spot="",
                can_edit=user.has_any_role(Role.INVENTORY_EDITOR) and not standing,
                **_on_floor(room, *point),
            )
        )
    return out


def _standing_devices(
    db: Session, user: CurrentUser, rooms: dict[int, InventoryRoom]
) -> list[FloorDevice]:
    access = rack_access(db, user)
    return [
        FloorDevice(
            source="infrastruktur",
            id=row.id,
            name=row.name,
            kind=kind_label(row.kind, row.passive),
            kind_key=row.kind,
            model=row.model,
            room_id=row.room_id or 0,
            spot=row.spot,
            can_edit=may_care(access, row),
            **_on_floor(rooms[row.room_id or 0], row.point_x, row.point_y),
        )
        for row in db.scalars(select(RackDevice).where(RackDevice.room_id.in_(rooms)))
    ]


@router.get("/etagen/{floor_id}")
def list_floor_devices(floor_id: DbId, user: PlanReader, db: DbDep) -> list[FloorDevice]:
    """Jede Quelle nur mit ihrem eigenen Recht."""
    if db.get(InventoryFloor, floor_id) is None:
        raise HTTPException(status_code=404, detail="Diese Etage gibt es nicht.")
    query = select(InventoryRoom).where(InventoryRoom.floor_id == floor_id)
    rooms = {room.id: room for room in db.scalars(query)}
    racks = user.has_any_role(*RACK_ROLES)
    found = _standing_devices(db, user, rooms) if racks else []
    if sees_stock(user):
        found += _stock_devices(db, user, rooms, racks)
    return sorted(found, key=lambda entry: (entry.name.lower(), entry.source, entry.id))


# --- Setzen, verschieben, wegnehmen -----------------------------------------------------------


class PointIn(BaseModel):
    room_id: DbId
    # Stelle in Prozent der Etage; beide None: vom Grundriss nehmen
    x: Percent | None
    y: Percent | None
    # Raum, von dem aus umgestellt wird: Hat es inzwischen jemand anderes getan, bleibt dessen Stand
    before_room_id: DbId

    @model_validator(mode="after")
    def both(self) -> Self:
        if (self.x is None) != (self.y is None):
            raise ValueError("Bitte beide Werte angeben oder keinen.")
        return self


class DevicePointIn(PointIn):
    # So viele Kabel und Leitungen werden beim Umstellen gelöst; die Person hat das bestätigt
    cables: Annotated[int, Field(ge=0, le=MAX_DB_ID)] = 0
    # Nur beim Wechsel des Raums, für „Rückgängig“
    spot: str = Field(default="", max_length=80)

    @field_validator("spot")
    @classmethod
    def clean_spot(cls, value: str) -> str:
        return plain_text(value, 80)


def _point(db: Session, body: PointIn) -> tuple[float | None, float | None]:
    """Stelle in Prozent des Raums. Er bleibt festgehalten, damit ihn niemand gleichzeitig löscht
    oder umformt (Gegenstück: inventory/locations.py)."""
    room = db.get(
        InventoryRoom, body.room_id, with_for_update={"read": True}, populate_existing=True
    )
    if room is None:
        raise conflict("Diesen Raum gibt es nicht mehr.")
    if body.x is None or body.y is None:
        return None, None
    x, y = (body.x - room.x) / room.w * 100, (body.y - room.y) / room.h * 100
    # Etwas Luft fürs Runden; die genaue Form prüft der Browser, hier geht es um alte Stände
    if not (-1 <= x <= 101 and -1 <= y <= 101):
        raise conflict(ROOMS_CHANGED)
    return round(x, 4), round(y, 4)


def _place_event(moved: bool, had: bool, has: bool) -> str:
    if not has:
        return "" if moved or not had else "Vom Grundriss genommen"
    return (
        "Auf dem Grundriss verschoben" if had and not moved else "Auf dem Grundriss eingezeichnet"
    )


@router.put("/bestand/{hardware_id}")
def place_hardware(
    request: Request, hardware_id: DbId, body: PointIn, user: Editor, db: DbDep
) -> dict[str, int]:
    from werkbank.modules.inventory.person_change import lock_changes

    # Wie überall im Bestand zuerst die Reihe; der Raum vor dem Gerät, wie beim Umformen
    lock_changes(db)
    x, y = _point(db, body)
    row = db.get(InventoryHardware, hardware_id, with_for_update=True, populate_existing=True)
    if row is None:
        raise HTTPException(status_code=404, detail="Dieses Gerät gibt es nicht.")
    if row.room_id != body.before_room_id:
        raise conflict(MOVED.format(row.label))
    if row.status != STATUS_ACTIVE or row.position_id or row.workplace_id or open_loan(db, row.id):
        raise conflict(f"{row.label} steht nicht mehr frei im Raum. Lade die Seite neu.")
    device = db.scalars(select(RackDevice).where(RackDevice.hardware_id == row.id)).first()
    if device is not None and (device.rack_id is not None or device.room_id is not None):
        raise conflict(f"Den Platz von {row.label} pflegst du unter „Infrastruktur“.")
    old = (row.room_id, row.point_x, row.point_y)
    if old == (body.room_id, x, y):
        return {"id": row.id}
    texts = []
    if row.room_id != body.room_id:
        before = place_label(room_place(db, row.room_id))
        row.room_id = body.room_id
        texts.append(f"Standort: {before} → {place_label(room_place(db, row.room_id))}")
    row.point_x, row.point_y = x, y
    if text := _place_event(bool(texts), old[1] is not None, x is not None):
        texts.append(text)
    add_event(db, row.id, user, ". ".join(texts))
    keys = ("raum", "x", "y")
    details: dict[str, object] = {
        "vorher": dict(zip(keys, old, strict=True)),
        "nachher": dict(zip(keys, (row.room_id, x, y), strict=True)),
    }
    _audit(db, request, user, "geraet_platz", "geraet", row.id, details)
    db.commit()
    return {"id": row.id}


def _leaving(db: Session, device_id: int, room_id: int) -> int:
    return cables_leaving(db, [device_id], room_id) + lines_leaving(db, [device_id], room_id)


class LeavingOut(BaseModel):
    cables: int


@router.get("/infrastruktur/{device_id}/umzug/{room_id}")
def preview_move(device_id: DbId, room_id: DbId, user: Reader, db: DbDep) -> LeavingOut:
    """Wie viele Kabel und Leitungen in dem anderen Raum nicht mehr stecken könnten"""
    if db.get(RackDevice, device_id) is None:
        raise HTTPException(status_code=404, detail="Dieses Gerät gibt es nicht.")
    if db.get(InventoryRoom, room_id) is None:
        raise HTTPException(status_code=404, detail="Diesen Raum gibt es nicht.")
    return LeavingOut(cables=_leaving(db, device_id, room_id))


@router.put("/infrastruktur/{device_id}")
def place_device(
    request: Request, device_id: DbId, body: DevicePointIn, user: Reader, db: DbDep
) -> dict[str, int]:
    row, _ = own_device(db, user, device_id)
    if row.room_id is None or row.room_id != body.before_room_id:
        raise conflict(MOVED.format(row.name))
    before = device_values(db, row)
    x, y = _point(db, body)
    moved = row.room_id != body.room_id
    if moved:
        if _leaving(db, row.id, body.room_id) != body.cables:
            raise conflict(f"Die Kabel von {row.name} haben sich geändert. Versuch es noch einmal.")
        relocate(db, request, user, row, RoomPlaceIn(room_id=body.room_id, spot=body.spot))
    row.point_x, row.point_y = x, y
    return save_device(db, request, user, row, before, "umgebaut" if moved else "geaendert")
