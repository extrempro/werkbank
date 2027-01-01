"""Racks: Übersicht, Raumansicht, anlegen und ändern."""

from datetime import datetime
from math import ceil
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_IDS
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.people import oid_of, user_oids
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.inventory.api import place_label
from werkbank.modules.inventory.departments import DepartmentRef
from werkbank.modules.inventory.locations import plan_response
from werkbank.modules.inventory.models import (
    InventoryFloorPlan,
    InventoryRoom,
)
from werkbank.modules.inventory.places import room_place
from werkbank.modules.inventory.room_kinds import is_tech
from werkbank.modules.inventory.staff import format_number
from werkbank.modules.network.areas import NetAccess, OwnAreaRef
from werkbank.modules.network.ips import HistoryOut, _note
from werkbank.modules.network.responsible import (
    DepartmentIn,
    Ref,
    ResponsibleOut,
    assign_department,
    check_department,
    require_department,
    responsible_cell,
    responsible_text,
)
from werkbank.modules.network.service import plain_text
from werkbank.modules.network.sites import SiteRef, site_refs
from werkbank.modules.racks.activity import panel_media, passive_ids
from werkbank.modules.racks.cable_view import WiringOut, wiring_of
from werkbank.modules.racks.cables import cables_leaving
from werkbank.modules.racks.common import (
    RACK_ROLES,
    ROOM_KINDS,
    DbId,
    Labels,
    Reader,
    RoomRef,
    area_name,
    audit,
    audit_values,
    check_area,
    conflict,
    device_rooms,
    forbidden,
    he_number,
    history,
    invalid,
    labels_for,
    lock_racks,
    log,
    maintainer,
    rack_access,
    refs,
    request_ip,
    room_refs,
    row_order,
    touch,
)
from werkbank.modules.racks.models import KINDS, UNITS_MAX, Rack, RackDevice
from werkbank.modules.racks.names import RACK_RANGES, next_rack_number, rack_prefix
from werkbank.modules.racks.photo_view import PhotosOut, photos_of_devices
from werkbank.modules.racks.places import (
    built_in,
    largest_gap,
    place_text,
    sorted_upright,
    sync_hardware_room,
    top_units,
    used_units,
)
from werkbank.modules.racks.plans import LOCATION_ROLES, FloorOut, TreeOut, floor_out, tree_out
from werkbank.modules.racks.room_lines import lines_leaving
from werkbank.modules.racks.runs import RunOut, list_of, run_ids_in
from werkbank.modules.racks.stack_view import StackRef, stack_refs

router = APIRouter(prefix="/api/racks")
# Standorte lesen: mit „Racks & Kabel“ oder dem eigenen Recht „Standorte“. Racks zeigt das nicht.
PlaceReader = Annotated[CurrentUser, Depends(require_roles(*RACK_ROLES, *LOCATION_ROLES))]


class RackOut(BaseModel):
    id: int
    name: str
    room: RoomRef
    units: int
    # Platz im Raum von links; None: noch nicht geordnet
    position: int | None
    # Höheneinheiten, in denen vorn oder hinten etwas sitzt
    used: float
    devices: int
    note: str
    area: Ref | None
    responsible: ResponsibleOut | None
    can_edit: bool
    created_at: datetime
    updated_at: datetime
    updated_by: str
    updated_by_oid: str | None


class SlotOut(BaseModel):
    """Belegter Platz für die kleine Zeichnung und die Suche der Übersicht"""

    id: int
    name: str
    # None: senkrecht an der Seite, ohne Höheneinheit
    unit: float | None
    units: float
    active: bool


class ListedRack(RackOut):
    # Größter freier Platz am Stück, vorn und hinten frei
    gap: float
    slots: list[SlotOut]


class RacksOut(BaseModel):
    racks: list[ListedRack]
    # Technikräume, in die ein Rack kann (auch ohne Rack)
    rooms: list[RoomRef]
    # Kurzname und Farbe der Standorte, an denen es solche Räume gibt
    sites: list[SiteRef]
    areas: list[Ref]
    own_areas: list[OwnAreaRef]
    # Zur Auswahl für „Zuständig“
    departments: list[DepartmentRef]
    without_area: bool
    can_create: bool
    can_manage: bool


def _devices(db: Session, rack_ids: list[int] | None = None) -> dict[int, list[RackDevice]]:
    query = select(RackDevice).where(RackDevice.rack_id.is_not(None))
    if rack_ids is not None:
        query = query.where(RackDevice.rack_id.in_(rack_ids))
    out: dict[int, list[RackDevice]] = {}
    for row in db.scalars(query.order_by(RackDevice.unit.desc(), RackDevice.id)):
        out.setdefault(row.rack_id or 0, []).append(row)
    return out


def _racks_out(
    db: Session,
    racks: list[Rack],
    rooms: dict[int, RoomRef],
    labels: Labels,
    devices: dict[int, list[RackDevice]],
) -> list[RackOut]:
    oids = user_oids(db, [row.updated_by_id for row in racks])
    order = {room_id: index for index, room_id in enumerate(rooms)}
    # Zwischen den Abfragen entstandene Räume fehlen in `rooms`; sie zeigt der nächste Abruf
    known = [row for row in racks if row.room_id in rooms]
    return [
        RackOut(
            id=row.id,
            name=row.name,
            room=rooms[row.room_id],
            units=row.units,
            position=row.position,
            used=used_units(devices.get(row.id, [])),
            devices=len(devices.get(row.id, [])),
            note=row.note,
            area=labels.area(row.area_id),
            responsible=labels.responsible(row),
            can_edit=labels.access.may_edit(row.area_id),
            created_at=row.created_at,
            updated_at=row.updated_at,
            updated_by=row.updated_by,
            updated_by_oid=oid_of(oids, row.updated_by_id),
        )
        for row in sorted(
            known,
            key=lambda r: (order[r.room_id], row_order(r)),
        )
    ]


def _listed(
    db: Session, racks: list[RackOut], inside: dict[int, list[RackDevice]]
) -> list[ListedRack]:
    passive = passive_ids(db, [device.id for devices in inside.values() for device in devices])
    return [
        ListedRack(
            **dict(rack),
            gap=largest_gap(rack.units, inside.get(rack.id, [])),
            slots=[
                SlotOut(
                    id=device.id,
                    name=device.name,
                    unit=None if device.edge else device.unit,
                    units=device.units,
                    active=device.id not in passive,
                )
                for device in inside.get(rack.id, [])
            ],
        )
        for rack in racks
    ]


@router.get("")
def list_racks(user: Reader, db: DbDep) -> RacksOut:
    rooms = room_refs(db)
    labels = labels_for(db, user)
    access = labels.access
    inside = _devices(db)
    used = {room.site_id for room in rooms.values()}
    racks = _racks_out(db, list(db.scalars(select(Rack))), rooms, labels, inside)
    return RacksOut(
        racks=_listed(db, racks, inside),
        rooms=list(rooms.values()),
        sites=[site for site in site_refs(db) if site.id in used],
        areas=refs(access.areas),
        own_areas=access.own_areas(),
        departments=list(labels.departments.values()),
        without_area=access.may_place(None),
        can_create=access.any,
        can_manage=access.admin,
    )


# --- Raum mit seinen Racks --------------------------------------------------------------------


class UprightOut(BaseModel):
    """Senkrechte Steckdosenleiste an der Seite eines Racks"""

    id: int
    name: str
    kind: str
    kind_text: str
    # Eine Leiste mit Netzwerkanschluss ist aktiv (activity.py)
    active: bool
    model: str
    # Seite des Racks und dort links oder rechts, wie man davorsteht
    side: str
    edge: str
    can_edit: bool


class MountedOut(BaseModel):
    """Gerät an seinem Platz, so viel wie die Rackansicht braucht."""

    id: int
    name: str
    kind: str
    kind_text: str
    active: bool
    model: str
    unit: float
    units: float
    side: str
    half_depth: bool
    can_edit: bool
    photos: PhotosOut
    stack: StackRef | None
    # Nur am Patchfeld: „kupfer“, „lwl“ oder beides, nach den eingetragenen Anschlüssen
    media: list[str]


class RackView(BaseModel):
    rack: RackOut
    devices: list[MountedOut]
    # Senkrecht neben den Höheneinheiten. Eigene Liste: Eine vor dem Update geöffnete Seite
    # zeichnete sie sonst an eine Höheneinheit
    upright: list[UprightOut]


class LooseOut(BaseModel):
    """Gerät, das ohne Rack im Raum steht"""

    id: int
    name: str
    kind_text: str
    model: str
    spot: str


class RoomViewOut(BaseModel):
    room: RoomRef
    racks: list[RackView]
    loose: list[LooseOut]
    # Hat die Etage einen Grundriss?
    has_plan: bool
    can_create: bool
    # „Racks ordnen“: nur, wer alle Racks hier pflegt
    can_order: bool
    # Feste Leitungen, die hier enden
    runs: list[RunOut]


# So viele Racks je Raum lassen sich ordnen: Solange das läuft, warten andere Änderungen an Racks
ORDER_MAX = 200


def _may_order(access: NetAccess, rows: list[Rack]) -> bool:
    """Ordnen verschiebt alle Racks des Raums, also auch die fremder Bereiche."""
    return all(access.may_edit(row.area_id) for row in rows)


@router.get("/raum/{room_id}")
def read_room(room_id: DbId, user: Reader, db: DbDep) -> RoomViewOut:
    rooms = room_refs(db)
    room = rooms.get(room_id)
    if room is None:
        raise HTTPException(status_code=404, detail="Diesen Technikraum gibt es nicht.")
    rows = list(db.scalars(select(Rack).where(Rack.room_id == room_id)))
    devices = _devices(db, [row.id for row in rows])
    labels = labels_for(db, user)
    mounted = [device for entries in devices.values() for device in entries]
    photos = photos_of_devices(db, mounted)
    stacks = stack_refs(db, mounted)
    passive = passive_ids(db, [device.id for device in mounted])
    media = panel_media(db, [device.id for device in mounted])
    return RoomViewOut(
        room=room,
        racks=[
            RackView(
                rack=rack,
                devices=[
                    MountedOut(
                        id=device.id,
                        name=device.name,
                        kind=device.kind,
                        kind_text=KINDS.get(device.kind, device.kind),
                        active=device.id not in passive,
                        model=device.model,
                        unit=device.unit or 1,
                        units=device.units,
                        side=device.side,
                        half_depth=device.half_depth,
                        can_edit=labels.access.may_edit(device.area_id),
                        photos=photos.get(device.id, PhotosOut()),
                        stack=stacks.get(device.id),
                        media=media.get(device.id, []),
                    )
                    for device in devices.get(rack.id, [])
                    if not device.edge
                ],
                upright=[
                    UprightOut(
                        id=device.id,
                        name=device.name,
                        kind=device.kind,
                        kind_text=KINDS.get(device.kind, device.kind),
                        active=device.id not in passive,
                        model=device.model,
                        side=device.side,
                        edge=device.edge,
                        can_edit=labels.access.may_edit(device.area_id),
                    )
                    for device in sorted_upright(devices.get(rack.id, []))
                ],
            )
            for rack in _racks_out(db, rows, rooms, labels, devices)
        ],
        loose=[
            LooseOut(
                id=device.id,
                name=device.name,
                kind_text=KINDS.get(device.kind, device.kind),
                model=device.model,
                spot=device.spot,
            )
            for device in db.scalars(
                select(RackDevice)
                .where(RackDevice.room_id == room_id)
                .order_by(func.lower(RackDevice.name))
            )
        ],
        has_plan=db.scalar(
            select(func.count())
            .select_from(InventoryFloorPlan)
            .where(InventoryFloorPlan.floor_id == room.floor_id)
        )
        == 1,
        can_create=labels.access.any,
        can_order=1 < len(rows) <= ORDER_MAX and _may_order(labels.access, rows),
        runs=[
            run
            for run in list_of(db, user, run_ids_in(db, room_id))
            if room_id in {end.room.id for end in (run.a, run.b) if end.room}
        ],
    )


def far_name(own: RoomRef, room: RoomRef) -> str:
    """Raumnummern gibt es mehrfach: mit Haus, an einem anderen Standort auch mit diesem."""
    # Ohne die Stadt: Das Schild in der Zeichnung ist schmal
    site = "" if room.site_id == own.site_id else room.site.rsplit(", ", 1)[0]
    return ", ".join(part for part in (room.name, site, room.section) if part)


@router.get("/raum/{room_id}/kabel")
def read_wiring(room_id: DbId, user: Reader, db: DbDep) -> WiringOut:
    rooms = device_rooms(db)
    own = rooms.get(room_id)
    if own is None or not own.kind:
        raise HTTPException(status_code=404, detail="Diesen Technikraum gibt es nicht.")
    return wiring_of(db, room_id, {key: far_name(own, room) for key, room in rooms.items()})


# --- Standorte zum Lesen ----------------------------------------------------------------------


@router.get("/standorte")
def read_locations(user: PlaceReader, db: DbDep) -> TreeOut:
    return tree_out(db)


@router.get("/etage/{floor_id}")
def read_floor(floor_id: DbId, user: PlaceReader, db: DbDep) -> FloorOut:
    return floor_out(db, floor_id)


@router.get("/etage/{floor_id}/plan")
def read_floor_plan(floor_id: DbId, user: PlaceReader, db: DbDep) -> Response:
    """Das Bild ist ganz zu sehen, auch was darin über Räume steht."""
    return plan_response(db, floor_id)


# --- Anlegen und ändern -----------------------------------------------------------------------


class RackIn(DepartmentIn):
    room_id: DbId
    name: str = Field(min_length=1, max_length=40)
    units: int = Field(ge=1, le=UNITS_MAX)
    note: str = Field(default="", max_length=1000)
    area_id: DbId | None = None

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        text = plain_text(value, 40)
        if not text:
            raise ValueError("Bitte einen Namen eintragen.")
        return text

    @field_validator("note")
    @classmethod
    def clean_note(cls, value: str) -> str:
        return _note(value, 1000)


NAME_TAKEN = "In diesem Raum gibt es schon ein Rack mit diesem Namen."


def _check_room(db: Session, room_id: int) -> InventoryRoom:
    # Festhalten: der Raum bleibt Technikraum, solange das Rack entsteht (Gegenstück: locations.py)
    room = db.get(InventoryRoom, room_id, with_for_update={"read": True})
    if room is None:
        raise invalid("Diesen Raum gibt es nicht.")
    if not is_tech(room.kind):
        raise invalid("Racks stehen nur in einem Serverraum oder Etagenverteiler.")
    return room


def rack_values(db: Session, row: Rack) -> dict[str, str]:
    return {
        "Name": row.name,
        "Raum": place_label(room_place(db, row.room_id)),
        "Höheneinheiten": str(row.units),
        "Bereich": area_name(db, row.area_id),
        "Zuständig": responsible_text(db, row),
        "Notiz": row.note,
    }


def _fill(row: Rack, body: RackIn, user: CurrentUser) -> None:
    if row.room_id != body.room_id:
        # Im neuen Raum ans Ende
        row.position = None
    row.room_id = body.room_id
    row.name = body.name
    row.units = body.units
    row.note = body.note
    row.area_id = body.area_id
    assign_department(row, body.department_id)
    touch(row, user)


def _flush(db: Session) -> None:
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise conflict(NAME_TAKEN) from None


class NameOut(BaseModel):
    name: str


@router.get("/raum/{room_id}/rackname")
def suggest_name(room_id: DbId, user: Reader, db: DbDep) -> NameOut:
    """Nächster freier Name für ein neues Rack in diesem Raum; nur ein Vorschlag."""
    maintainer(db, user)
    room = db.get(InventoryRoom, room_id)
    if room is None or room.kind not in RACK_RANGES:
        raise HTTPException(status_code=404, detail="Diesen Technikraum gibt es nicht.")
    prefix = rack_prefix(db, RACK_RANGES[room.kind])
    return NameOut(name=format_number(prefix, next_rack_number(db, prefix)))


@router.post("/rack")
def create_rack(request: Request, body: RackIn, user: Reader, db: DbDep) -> dict[str, int]:
    maintainer(db, user)
    lock_racks(db)
    check_area(db, rack_access(db, user), body.area_id)
    _check_room(db, body.room_id)
    require_department(db, body.department_id)
    row = Rack()
    _fill(row, body, user)
    db.add(row)
    _flush(db)
    values = rack_values(db, row)
    log(db, user, row, None, values)
    audit(db, user, request_ip(request), "rack.angelegt", "rack", row.id, audit_values(values))
    db.commit()
    return {"id": row.id}


def own_rack(db: Session, user: CurrentUser, rack_id: int) -> tuple[Rack, NetAccess]:
    def checked(row: Rack | None) -> tuple[Rack, NetAccess]:
        if row is None:
            raise HTTPException(status_code=404, detail="Dieses Rack gibt es nicht.")
        access = rack_access(db, user)
        if not access.may_edit(row.area_id):
            raise forbidden("Dieses Rack")
        return row, access

    # Vor und nach dem Warten: Bereich und Freigabe können sich inzwischen geändert haben
    checked(db.get(Rack, rack_id))
    lock_racks(db)
    return checked(db.get(Rack, rack_id, with_for_update=True, populate_existing=True))


@router.put("/rack/{rack_id}")
def update_rack(
    request: Request, rack_id: DbId, body: RackIn, user: Reader, db: DbDep
) -> dict[str, int]:
    own_rack(db, user, rack_id)
    require_department(db, body.department_id)
    return change_rack(request, rack_id, body, user, db)


def change_rack(
    request: Request, rack_id: int, body: RackIn, user: CurrentUser, db: Session
) -> dict[str, int]:
    """Auch für den Import: Dort behalten vorhandene Racks ihre Abteilung, auch keine."""
    row, access = own_rack(db, user, rack_id)
    if body.area_id is None or body.area_id != row.area_id:
        check_area(db, access, body.area_id)
    moved = body.room_id != row.room_id
    if moved:
        _check_room(db, body.room_id)
    check_department(db, body.department_id)
    devices = _devices(db, [row.id]).get(row.id, [])
    if body.units < top_units(devices):
        raise conflict(f"In Höheneinheit {ceil(top_units(devices))} sitzt noch ein Gerät.")
    ids = [device.id for device in devices]
    if moved and (count := lines_leaving(db, ids, body.room_id)):
        raise conflict(
            f"An Patchfeldern in diesem Rack {'endet' if count == 1 else 'enden'} noch {count} "
            f"{'Leitung' if count == 1 else 'Leitungen'} aus Räumen am bisherigen Standort. Lös "
            f"{'sie' if count == 1 else 'diese'} zuerst."
        )
    if moved and (count := cables_leaving(db, ids, body.room_id)):
        raise conflict(
            f"Von Geräten in diesem Rack {'führt' if count == 1 else 'führen'} noch {count} Kabel "
            "zu anderen Geräten. Trenn sie zuerst."
        )
    before = rack_values(db, row)
    places = {device.id: place_text(db, device) for device in devices}
    _fill(row, body, user)
    _flush(db)
    if moved:
        # Geräte ziehen mit um, auch fremde: Das steht in ihrem Verlauf
        for device in devices:
            ip = request_ip(request)
            sync_hardware_room(db, user, ip, device, row.room_id, built_in(row))
            old, new = {"Platz": places[device.id]}, {"Platz": place_text(db, device)}
            log(db, user, device, old, new)
    after = rack_values(db, row)
    log(db, user, row, before, after)
    details: dict[str, Any] = {"vorher": audit_values(before), "nachher": audit_values(after)}
    if moved:
        details["geraete"] = [f"{device.id}: {device.name}" for device in devices]
    audit(db, user, request_ip(request), "rack.geaendert", "rack", row.id, details)
    db.commit()
    return {"id": row.id}


@router.delete("/rack/{rack_id}")
def delete_rack(request: Request, rack_id: DbId, user: Reader, db: DbDep) -> dict[str, bool]:
    """Nur leere Racks: Geräte können zu anderen Bereichen gehören."""
    row, _ = own_rack(db, user, rack_id)
    count = len(_devices(db, [row.id]).get(row.id, []))
    if count:
        raise conflict(
            "Im Rack sitzt noch ein Gerät. Bau es zuerst aus."
            if count == 1
            else f"Im Rack sitzen noch {count} Geräte. Bau sie zuerst aus."
        )
    values = audit_values(rack_values(db, row))
    audit(db, user, request_ip(request), "rack.geloescht", "rack", row.id, values)
    db.delete(row)
    db.commit()
    return {"deleted": True}


class OrderIn(BaseModel):
    """Alle Racks des Raums von links nach rechts, dazu die Reihenfolge, die zu sehen war."""

    rack_ids: list[DbId] = Field(min_length=1, max_length=ORDER_MAX)
    before: list[DbId] = Field(min_length=1, max_length=ORDER_MAX)


ORDER_CHANGED = (
    "Die Racks in diesem Raum haben sich inzwischen geändert. Öffne „Racks ordnen“ noch einmal."
)


@router.put("/raum/{room_id}/reihenfolge")
def order_racks(
    request: Request, room_id: DbId, body: OrderIn, user: Reader, db: DbDep
) -> dict[str, int]:
    def checked(hold: bool) -> list[Rack]:
        access = maintainer(db, user)
        query = select(Rack).where(Rack.room_id == room_id).order_by(Rack.id)
        if hold:
            query = query.with_for_update()
        rows = sorted(db.scalars(query.execution_options(populate_existing=True)), key=row_order)
        if not _may_order(access, rows):
            raise HTTPException(
                status_code=403,
                detail="Ordnen kann nur, wer alle Racks in diesem Raum pflegt.",
            )
        return rows

    room = room_refs(db).get(room_id)
    if room is None:
        raise HTTPException(status_code=404, detail="Diesen Technikraum gibt es nicht.")
    # Vor und nach dem Warten, wie bei own_rack
    checked(hold=False)
    lock_racks(db)
    rows = checked(hold=True)
    old = [row.id for row in rows]
    if old != body.before:
        raise conflict(ORDER_CHANGED)
    if sorted(body.rack_ids) != sorted(old):
        raise invalid("Bitte jedes Rack des Raums genau einmal angeben.")
    if [row.position for row in rows] == list(range(1, len(rows) + 1)) and body.rack_ids == old:
        return {"id": room_id}
    by_id = {row.id: row for row in rows}
    for place, rack_id in enumerate(body.rack_ids, start=1):
        row = by_id[rack_id]
        was = old.index(rack_id) + 1
        # „Geändert“ am Rack zählt nur, wenn es wirklich an einem anderen Platz steht
        db.execute(
            update(Rack)
            .where(Rack.id == rack_id)
            .values(position=place, updated_at=Rack.updated_at if was == place else func.now())
            .execution_options(synchronize_session=False)
        )
        if was != place:
            touch(row, user)
            log(db, user, row, {"Platz im Raum": str(was)}, {"Platz im Raum": str(place)})
    details = {
        "raum": room.name,
        "vorher": [f"{rack_id}: {by_id[rack_id].name}" for rack_id in old],
        "nachher": [f"{rack_id}: {by_id[rack_id].name}" for rack_id in body.rack_ids],
    }
    audit(db, user, request_ip(request), "racks.geordnet", "raum", room_id, details)
    db.commit()
    return {"id": room_id}


@router.get("/rack/{rack_id}/verlauf")
def rack_history(rack_id: DbId, user: Reader, db: DbDep) -> list[HistoryOut]:
    row = db.get(Rack, rack_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Dieses Rack gibt es nicht.")
    return history(db, row)


# --- Excel ------------------------------------------------------------------------------------


class ExportIn(BaseModel):
    # None: alle
    ids: list[DbId] | None = Field(default=None, max_length=MAX_IDS)


@router.post("/export")
def export_racks(request: Request, body: ExportIn, user: Reader, db: DbDep) -> Response:
    query = select(Rack)
    if body.ids is not None:
        query = query.where(Rack.id.in_(set(body.ids)))
    labels = labels_for(db, user)
    inside = _devices(db)
    racks = _racks_out(db, list(db.scalars(query)), room_refs(db), labels, inside)
    rows: list[list[Cell]] = [
        [
            "Rack",
            "Raum",
            "Art des Raums",
            "Etage",
            "Standort",
            "Höheneinheiten",
            "Belegt",
            "Platz am Stück",
            "Geräte",
            "Bereich",
            "Zuständig",
            "Notiz",
        ]
    ]
    for rack in racks:
        rows.append(
            [
                rack.name,
                rack.room.name,
                ROOM_KINDS.get(rack.room.kind),
                rack.room.floor,
                rack.room.site,
                rack.units,
                he_number(rack.used),
                he_number(largest_gap(rack.units, inside.get(rack.id, []))),
                rack.devices,
                rack.area.name if rack.area else None,
                responsible_cell(rack.responsible),
                rack.note or None,
            ]
        )
    ip = request_ip(request)
    audit(db, user, ip, "racks.exportiert", "rack", "mehrere", {"racks": len(racks)})
    db.commit()
    return download([Sheet(name="Racks", rows=rows)], "racks.xlsx")
