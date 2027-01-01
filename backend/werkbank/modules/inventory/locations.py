"""Standorte im IT-Bestand: Stadt, Standort, Gebäudeabschnitt, Etage und Raum.

Grundrisse sind Bilder (PNG, JPEG, WebP) je Etage. Räume liegen als Rechteck in Prozent des
Grundrisses darauf, damit sie bei jeder Bildgröße passen.

Ändern darf nur, wer „Standorte“ verwaltet; der IT-Bestand liest hier mit. Arbeitsplätze, Personen
und Geräte gehören zum Bestand: Ohne dessen Rechte fehlen sie in jeder Antwort, auch nach dem
Speichern (``sees_stock``).
"""

import hashlib
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response, status
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import Select, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from werkbank.core.blobs import blob_response
from werkbank.core.branding import ImageError
from werkbank.core.bulk import BulkPreview, BulkResult
from werkbank.core.deps import DbDep, SettingsDep, require_roles
from werkbank.core.locks import named_lock
from werkbank.core.palette import PaletteColor, least_used
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.uploads import receive_file
from werkbank.modules.inventory.api import STATUS_ACTIVE, _audit, single_line
from werkbank.modules.inventory.hardware_usage import PersonRef
from werkbank.modules.inventory.models import (
    InventoryCity,
    InventoryFloor,
    InventoryFloorPlan,
    InventoryHardware,
    InventoryKind,
    InventoryPosition,
    InventoryRoom,
    InventorySection,
    InventorySite,
    InventoryWorkplace,
    InventoryWorkplacePosition,
)
from werkbank.modules.inventory.plans import inspect_plan
from werkbank.modules.inventory.room_kinds import is_tech
from werkbank.modules.inventory.room_shape import (
    MAX_CORNERS,
    Rect,
    bounds,
    check_corners,
    fit,
    keep_spot,
)
from werkbank.modules.inventory.rooms_split import SplitPlan, split_plan

router = APIRouter(prefix="/api/inventory")

STOCK_ROLES = (Role.INVENTORY_READER, Role.INVENTORY_EDITOR)
Reader = Annotated[CurrentUser, Depends(require_roles(*STOCK_ROLES, Role.LOCATIONS_ADMIN))]
Keeper = Annotated[CurrentUser, Depends(require_roles(Role.LOCATIONS_ADMIN))]

# Obergrenze wie die Spalte (INTEGER), sonst scheitert erst die Datenbank
MAX_ID = 2_147_483_647
ObjectId = Annotated[int, Path(ge=1, le=MAX_ID)]
# Kleinstes Rechteck eines Raums in Prozent. Technikräume sind auf großen Grundrissen oft unter 1 %
ROOM_MIN = 0.3


def _not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")


def _conflict(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)


# --- Schemas ------------------------------------------------------------------------------


class NameIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)

    @field_validator("name")
    @classmethod
    def plain(cls, value: str) -> str:
        value = single_line(value)
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value


class SiteChange(NameIn):
    # Fehlt sie, bleibt die Farbe; beim Anlegen nimmt der Server die am wenigsten genutzte
    color: PaletteColor | None = None


class SiteIn(SiteChange):
    city_id: int = Field(ge=1, le=MAX_ID)


class SectionIn(NameIn):
    site_id: int = Field(ge=1, le=MAX_ID)


class FloorIn(NameIn):
    section_id: int = Field(ge=1, le=MAX_ID)
    position: int = Field(default=0, ge=-20, le=200)


Percent = Annotated[float, Field(ge=0, le=100, allow_inf_nan=False)]
Corner = tuple[Percent, Percent]


class RoomIn(NameIn):
    # None: Beschreibung bleibt (z. B. beim Verschieben im Grundriss); leer: löschen
    description: str | None = Field(default=None, max_length=120)
    x: float = Field(ge=0, le=100)
    y: float = Field(ge=0, le=100)
    w: float = Field(ge=ROOM_MIN, le=100)
    h: float = Field(ge=ROOM_MIN, le=100)
    # Technikraum: Serverraum oder Etagenverteiler, dort stehen Racks. None: Art bleibt
    kind: Literal["", "flur", "serverraum", "verteiler"] | None = None
    # None: Form bleibt (Ecken wandern mit dem Rechteck); leer: Rechteck; sonst Ecken der Reihe
    # nach, x bis h ergeben sich dann daraus
    corners: list[Corner] | None = Field(default=None, max_length=MAX_CORNERS)

    @field_validator("description")
    @classmethod
    def plain_description(cls, value: str | None) -> str | None:
        return None if value is None else single_line(value)

    @model_validator(mode="after")
    def inside(self) -> RoomIn:
        if self.corners:
            self.corners = [(round(x, 2), round(y, 2)) for x, y in self.corners]
            check_corners(self.corners)
            self.x, self.y, self.w, self.h = bounds(self.corners)
            if self.w < ROOM_MIN or self.h < ROOM_MIN:
                raise ValueError("Der Raum ist zu klein")
        # Kleine Rundungsfehler der Oberfläche zulassen
        if self.x + self.w > 100.01 or self.y + self.h > 100.01:
            raise ValueError("Der Raum muss ganz auf dem Grundriss liegen")
        return self


class RoomBrief(BaseModel):
    id: int
    name: str
    # Nutzung, damit die Suche im Baum sie findet
    description: str
    # serverraum, verteiler, flur oder leer
    kind: str


class FloorBrief(BaseModel):
    id: int
    name: str
    position: int
    has_plan: bool
    rooms: list[RoomBrief]
    # Freie Arbeitsplätze auf der Etage (ohne Stelle, kein Pool), für die ausführliche Ansicht
    workplaces_free: int


class SectionNode(BaseModel):
    id: int
    name: str
    floors: list[FloorBrief]


class SiteNode(BaseModel):
    id: int
    name: str
    color: str
    sections: list[SectionNode]


class CityNode(BaseModel):
    id: int
    name: str
    sites: list[SiteNode]


class LocationsOut(BaseModel):
    cities: list[CityNode]


class PlanOut(BaseModel):
    url: str
    width: int
    height: int
    # Drehung beim Anzeigen im Uhrzeigersinn
    rotation: int = 0


class RotationIn(BaseModel):
    rotation: Literal[0, 90, 180, 270]


class RoomOut(BaseModel):
    id: int
    name: str
    description: str
    # serverraum, verteiler, flur oder leer
    kind: str
    x: float
    y: float
    w: float
    h: float
    # Ecken der Reihe nach; None: Rechteck
    corners: list[tuple[float, float]] | None
    hardware: int
    # Arbeitsplätze im Raum, davon ohne Stelle; Personen der Stellen an diesen Plätzen
    workplaces: int
    workplaces_free: int
    people: list[PersonRef]


class SpotPosition(BaseModel):
    number: str
    name: str
    # leer = unbesetzt
    person_name: str
    person_oid: str


class SpotDevice(BaseModel):
    name: str
    kind: str


class SpotOut(BaseModel):
    """Arbeitsplatz mit gesetztem Platz; x und y in Prozent der Etage wie die Räume.

    Dazu, was das Info-Fenster im Grundriss zeigt: Stellen mit Person und die Hardware am
    Arbeitsplatz und an seinen Stellen (höchstens ``SPOT_DEVICES``, der Rest als Zahl).
    """

    id: int
    number: str
    room_id: int
    x: float
    y: float
    shared: bool
    # Pool: gehört absichtlich keiner Stelle, zählt nie als frei
    pool: bool
    positions: list[SpotPosition]
    hardware: list[SpotDevice]
    hardware_more: int


SPOT_DEVICES = 6


class FloorOut(BaseModel):
    id: int
    name: str
    position: int
    section_id: int
    section: str
    site_id: int
    site: str
    city_id: int
    city: str
    plan: PlanOut | None
    rooms: list[RoomOut]
    workplaces: list[SpotOut]


# --- Lesen -------------------------------------------------------------------------------


def plan_url(floor_id: int, etag: str) -> str:
    return f"/api/inventory/floors/{floor_id}/plan?v={etag}"


def sees_stock(user: CurrentUser) -> bool:
    """Arbeitsplätze, Personen und Geräte an den Räumen zeigt nur das Recht „IT-Bestand“."""
    return user.has_any_role(*STOCK_ROLES)


def locations(db: Session, user: CurrentUser) -> LocationsOut:
    """Der ganze Baum mit Räumen (Name und Beschreibung), sortiert nach Name bzw. Reihenfolge."""
    rooms: dict[int, list[RoomBrief]] = {}
    all_rooms = db.scalars(
        select(InventoryRoom).order_by(func.lower(InventoryRoom.name), InventoryRoom.id)
    ).all()
    free: dict[int, int] = {}
    occupancy = room_occupancy(db, [room.id for room in all_rooms]) if sees_stock(user) else {}
    for room in all_rooms:
        rooms.setdefault(room.floor_id, []).append(
            RoomBrief(id=room.id, name=room.name, description=room.description, kind=room.kind)
        )
        free[room.floor_id] = free.get(room.floor_id, 0) + occupancy.get(room.id, (0, 0, []))[1]
    planned = set(db.scalars(select(InventoryFloorPlan.floor_id)).all())
    floors: dict[int, list[FloorBrief]] = {}
    for floor in db.scalars(
        select(InventoryFloor).order_by(
            InventoryFloor.position, func.lower(InventoryFloor.name), InventoryFloor.id
        )
    ).all():
        floors.setdefault(floor.section_id, []).append(
            FloorBrief(
                id=floor.id,
                name=floor.name,
                position=floor.position,
                has_plan=floor.id in planned,
                rooms=rooms.get(floor.id, []),
                workplaces_free=free.get(floor.id, 0),
            )
        )
    sections: dict[int, list[SectionNode]] = {}
    for section in db.scalars(
        select(InventorySection).order_by(func.lower(InventorySection.name), InventorySection.id)
    ).all():
        sections.setdefault(section.site_id, []).append(
            SectionNode(id=section.id, name=section.name, floors=floors.get(section.id, []))
        )
    sites: dict[int, list[SiteNode]] = {}
    for site in db.scalars(
        select(InventorySite).order_by(func.lower(InventorySite.name), InventorySite.id)
    ).all():
        sites.setdefault(site.city_id, []).append(
            SiteNode(
                id=site.id,
                name=site.name,
                color=site.color,
                sections=sections.get(site.id, []),
            )
        )
    return LocationsOut(
        cities=[
            CityNode(id=city.id, name=city.name, sites=sites.get(city.id, []))
            for city in db.scalars(
                select(InventoryCity).order_by(func.lower(InventoryCity.name), InventoryCity.id)
            ).all()
        ]
    )


def floor_out(db: Session, user: CurrentUser, floor: InventoryFloor) -> FloorOut:
    section = db.get(InventorySection, floor.section_id)
    site = db.get(InventorySite, section.site_id) if section else None
    city = db.get(InventoryCity, site.city_id) if site else None
    if section is None or site is None or city is None:
        raise _not_found()
    plan = db.execute(
        select(
            InventoryFloorPlan.etag,
            InventoryFloorPlan.width,
            InventoryFloorPlan.height,
            InventoryFloorPlan.rotation,
        ).where(InventoryFloorPlan.floor_id == floor.id)
    ).first()
    stock = sees_stock(user)
    counts: dict[int | None, int] = {}
    if stock:
        rows = db.execute(
            select(InventoryHardware.room_id, func.count())
            .join(InventoryRoom, InventoryRoom.id == InventoryHardware.room_id)
            .where(InventoryRoom.floor_id == floor.id)
            .group_by(InventoryHardware.room_id)
        ).all()
        counts = {room_id: count for room_id, count in rows}
    rooms = db.scalars(
        select(InventoryRoom)
        .where(InventoryRoom.floor_id == floor.id)
        .order_by(func.lower(InventoryRoom.name), InventoryRoom.id)
    ).all()
    occupancy = room_occupancy(db, [room.id for room in rooms]) if stock else {}
    return FloorOut(
        id=floor.id,
        name=floor.name,
        position=floor.position,
        section_id=section.id,
        section=section.name,
        site_id=site.id,
        site=site.name,
        city_id=city.id,
        city=city.name,
        plan=PlanOut(
            url=plan_url(floor.id, plan[0]), width=plan[1], height=plan[2], rotation=plan[3]
        )
        if plan
        else None,
        rooms=[
            RoomOut(
                id=room.id,
                name=room.name,
                description=room.description,
                kind=room.kind,
                x=room.x,
                y=room.y,
                w=room.w,
                h=room.h,
                corners=[(x, y) for x, y in room.corners] if room.corners else None,
                hardware=counts.get(room.id, 0),
                workplaces=occupancy.get(room.id, (0, 0, []))[0],
                workplaces_free=occupancy.get(room.id, (0, 0, []))[1],
                people=occupancy.get(room.id, (0, 0, []))[2],
            )
            for room in rooms
        ],
        workplaces=floor_spots(db, list(rooms)) if stock else [],
    )


# höchstens so viele Personen je Raum in der Liste (für Anzeige und Suche)
ROOM_PEOPLE = 100


def room_occupancy(db: Session, room_ids: list[int]) -> dict[int, tuple[int, int, list[PersonRef]]]:
    """Je Raum: Zahl der Arbeitsplätze, davon frei (ohne Stelle, kein Pool), und Personen."""
    if not room_ids:
        return {}
    places = db.execute(
        select(InventoryWorkplace.id, InventoryWorkplace.room_id, InventoryWorkplace.pool).where(
            InventoryWorkplace.room_id.in_(room_ids)
        )
    ).all()
    if not places:
        return {}
    room_of: dict[int, int] = {
        place_id: room_id for place_id, room_id, _ in places if room_id is not None
    }
    # Pool-Arbeitsplätze haben absichtlich keine Stelle: nie „frei“
    pooled = {place_id for place_id, _, pool in places if pool}
    staffed: set[int] = set()
    people: dict[int, list[PersonRef]] = {}
    for place_id, name, oid in db.execute(
        select(
            InventoryWorkplacePosition.workplace_id,
            InventoryPosition.person_name,
            InventoryPosition.person_oid,
        )
        .join(InventoryPosition, InventoryPosition.id == InventoryWorkplacePosition.position_id)
        .where(InventoryWorkplacePosition.workplace_id.in_(list(room_of)))
        .order_by(InventoryPosition.person_name, InventoryPosition.person_oid)
    ).all():
        staffed.add(place_id)
        listed = people.setdefault(room_of[place_id], [])
        if not name or len(listed) >= ROOM_PEOPLE:
            continue
        person = PersonRef(name=name, oid=oid or None)
        if person not in listed:
            listed.append(person)
    result: dict[int, tuple[int, int, list[PersonRef]]] = {}
    for place_id, room_id in room_of.items():
        total, free, _ = result.get(room_id, (0, 0, []))
        unstaffed = place_id not in staffed and place_id not in pooled
        result[room_id] = (total + 1, free + unstaffed, people.get(room_id, []))
    return result


def floor_spots(db: Session, rooms: list[InventoryRoom]) -> list[SpotOut]:
    """Plätze der Arbeitsplätze in diesen Räumen, umgerechnet auf die Etage, mit Inhalt."""
    by_id = {room.id: room for room in rooms}
    if not by_id:
        return []
    places = [
        row
        for row in db.scalars(
            select(InventoryWorkplace)
            .where(
                InventoryWorkplace.room_id.in_(list(by_id)),
                InventoryWorkplace.spot_x.is_not(None),
                InventoryWorkplace.spot_y.is_not(None),
            )
            .order_by(InventoryWorkplace.number)
        ).all()
    ]
    if not places:
        return []
    ids = [row.id for row in places]
    links = db.execute(
        select(InventoryWorkplacePosition.workplace_id, InventoryPosition)
        .join(InventoryPosition, InventoryPosition.id == InventoryWorkplacePosition.position_id)
        .where(InventoryWorkplacePosition.workplace_id.in_(ids))
        .order_by(InventoryPosition.number)
    ).all()
    positions: dict[int, list[InventoryPosition]] = {}
    for workplace_id, position in links:
        positions.setdefault(workplace_id, []).append(position)
    position_ids = {position.id for _, position in links}
    kinds = dict(db.execute(select(InventoryKind.id, InventoryKind.name)).all())
    devices = db.scalars(
        select(InventoryHardware)
        .where(
            InventoryHardware.status == STATUS_ACTIVE,
            or_(
                InventoryHardware.workplace_id.in_(ids),
                InventoryHardware.position_id.in_(list(position_ids) or [0]),
            ),
        )
        .order_by(InventoryHardware.label, InventoryHardware.id)
    ).all()
    spots = []
    for row in places:
        room = by_id.get(row.room_id or 0)
        if room is None or row.spot_x is None or row.spot_y is None:
            continue
        own = {position.id for position in positions.get(row.id, [])}
        mine = [
            device
            for device in devices
            if device.workplace_id == row.id
            or (device.position_id is not None and device.position_id in own)
        ]
        spots.append(
            SpotOut(
                id=row.id,
                number=row.number,
                room_id=room.id,
                x=round(room.x + room.w * row.spot_x / 100, 2),
                y=round(room.y + room.h * row.spot_y / 100, 2),
                shared=row.shared,
                pool=row.pool,
                positions=[
                    SpotPosition(
                        number=position.number,
                        name=position.name,
                        person_name=position.person_name if position.person_oid else "",
                        person_oid=position.person_oid or "",
                    )
                    for position in positions.get(row.id, [])
                ],
                hardware=[
                    SpotDevice(name=device.label, kind=kinds.get(device.kind_id, ""))
                    for device in mine[:SPOT_DEVICES]
                ],
                hardware_more=max(0, len(mine) - SPOT_DEVICES),
            )
        )
    return spots


@router.get("/locations")
def read_locations(user: Reader, db: DbDep) -> LocationsOut:
    return locations(db, user)


def _floor(db: Session, floor_id: int) -> InventoryFloor:
    row = db.get(InventoryFloor, floor_id)
    if row is None:
        raise _not_found()
    return row


@router.get("/floors/{floor_id}")
def read_floor(floor_id: ObjectId, user: Reader, db: DbDep) -> FloorOut:
    return floor_out(db, user, _floor(db, floor_id))


@router.get("/floors/{floor_id}/plan")
def read_plan(floor_id: ObjectId, user: Reader, db: DbDep) -> Response:
    return plan_response(db, floor_id)


def plan_response(db: Session, floor_id: int) -> Response:
    """Das Bild des Grundrisses. Das Recht prüft der Aufrufer."""
    plan = db.execute(
        select(InventoryFloorPlan.content_type, InventoryFloorPlan.etag).where(
            InventoryFloorPlan.floor_id == floor_id
        )
    ).one_or_none()
    if plan is None:
        raise _not_found()
    return blob_response(
        db,
        InventoryFloorPlan.data,
        InventoryFloorPlan.floor_id == floor_id,
        InventoryFloorPlan.etag == plan.etag,
        media_type=plan.content_type,
        headers={
            # Grundrisse sind intern: nicht im Browser-Speicher ablegen.
            "Cache-Control": "no-store",
            "ETag": f'"{plan.etag}"',
            "Content-Disposition": "inline",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )


# --- Struktur pflegen ---------------------------------------------------------------------


NAME_TAKEN = "Diesen Namen gibt es hier schon."


def _taken(db: Session, query: Select[Any]) -> None:
    if db.scalars(query.limit(1)).first() is not None:
        raise _conflict(NAME_TAKEN)


@contextmanager
def _name_guard(db: Session, detail: str) -> Iterator[None]:
    """Gleichzeitig vergebener Name: 409 statt Fehler aus der Datenbank."""
    try:
        yield
    except IntegrityError as exc:
        db.rollback()
        raise _conflict(detail) from exc


@router.post("/cities", status_code=status.HTTP_201_CREATED)
def create_city(request: Request, body: NameIn, user: Keeper, db: DbDep) -> LocationsOut:
    _taken(db, select(InventoryCity).where(func.lower(InventoryCity.name) == body.name.lower()))
    row = InventoryCity(name=body.name)
    db.add(row)
    with _name_guard(db, NAME_TAKEN):
        db.flush()
    _audit(db, request, user, "stadt_angelegt", "stadt", row.id, {"name": row.name})
    db.commit()
    return locations(db, user)


@router.put("/cities/{city_id}")
def update_city(
    request: Request, city_id: ObjectId, body: NameIn, user: Keeper, db: DbDep
) -> LocationsOut:
    # Gesperrt, damit gleichzeitiges Löschen 404 ergibt statt eines Fehlers beim Speichern
    row = db.get(InventoryCity, city_id, with_for_update={"key_share": True})
    if row is None:
        raise _not_found()
    _taken(
        db,
        select(InventoryCity).where(
            func.lower(InventoryCity.name) == body.name.lower(), InventoryCity.id != row.id
        ),
    )
    before, row.name = row.name, body.name
    with _name_guard(db, NAME_TAKEN):
        db.flush()
    _audit(
        db,
        request,
        user,
        "stadt_geaendert",
        "stadt",
        row.id,
        {"vorher": before, "nachher": row.name},
    )
    db.commit()
    return locations(db, user)


@router.delete("/cities/{city_id}")
def delete_city(request: Request, city_id: ObjectId, user: Keeper, db: DbDep) -> LocationsOut:
    row = db.get(InventoryCity, city_id)
    if row is None:
        raise _not_found()
    if db.scalar(
        select(func.count()).select_from(InventorySite).where(InventorySite.city_id == row.id)
    ):
        raise _conflict("In dieser Stadt gibt es noch Standorte.")
    name = row.name
    db.delete(row)
    _audit(db, request, user, "stadt_geloescht", "stadt", city_id, {"name": name})
    db.commit()
    return locations(db, user)


@router.post("/sites", status_code=status.HTTP_201_CREATED)
def create_site(request: Request, body: SiteIn, user: Keeper, db: DbDep) -> LocationsOut:
    if db.get(InventoryCity, body.city_id) is None:
        raise _not_found()
    _taken(
        db,
        select(InventorySite).where(
            InventorySite.city_id == body.city_id,
            func.lower(InventorySite.name) == body.name.lower(),
        ),
    )
    color = body.color or least_used(db.scalars(select(InventorySite.color)))
    row = InventorySite(city_id=body.city_id, name=body.name, color=color)
    db.add(row)
    with _name_guard(db, NAME_TAKEN):
        db.flush()
    _audit(
        db,
        request,
        user,
        "standort_angelegt",
        "standort",
        row.id,
        {"name": row.name, "farbe": row.color},
    )
    db.commit()
    return locations(db, user)


@router.put("/sites/{site_id}")
def update_site(
    request: Request, site_id: ObjectId, body: SiteChange, user: Keeper, db: DbDep
) -> LocationsOut:
    row = db.get(InventorySite, site_id, with_for_update={"key_share": True})
    if row is None:
        raise _not_found()
    _taken(
        db,
        select(InventorySite).where(
            InventorySite.city_id == row.city_id,
            func.lower(InventorySite.name) == body.name.lower(),
            InventorySite.id != row.id,
        ),
    )
    before, color_before = row.name, row.color
    row.name, row.color = body.name, body.color or row.color
    with _name_guard(db, NAME_TAKEN):
        db.flush()
    details: dict[str, object] = {"vorher": before, "nachher": row.name}
    if row.color != color_before:
        details |= {"farbe_vorher": color_before, "farbe_nachher": row.color}
    _audit(db, request, user, "standort_geaendert", "standort", row.id, details)
    db.commit()
    return locations(db, user)


@router.delete("/sites/{site_id}")
def delete_site(request: Request, site_id: ObjectId, user: Keeper, db: DbDep) -> LocationsOut:
    # Gesperrt, damit nicht gleichzeitig ein Netz dem Standort zugeordnet wird
    row = db.get(InventorySite, site_id, with_for_update=True)
    if row is None:
        raise _not_found()
    if db.scalar(
        select(func.count()).select_from(InventorySection).where(InventorySection.site_id == row.id)
    ):
        raise _conflict("An diesem Standort gibt es noch Gebäudeabschnitte.")
    # Spät importiert: das Netz hängt selbst am Standort
    from werkbank.modules.network.models import NetIpBlock, NetParent, NetSubnet, NetVlan

    if db.scalar(select(func.count()).select_from(NetSubnet).where(NetSubnet.site_id == row.id)):
        raise _conflict("Diesem Standort sind noch Netze zugeordnet (im Netz unter IP-Adressen).")
    if db.scalar(select(func.count()).select_from(NetParent).where(NetParent.site_id == row.id)):
        raise _conflict(
            "Diesem Standort sind noch übergeordnete Netze zugeordnet (im Netz unter IP-Adressen)."
        )
    if db.scalar(select(func.count()).select_from(NetVlan).where(NetVlan.site_id == row.id)):
        raise _conflict("Diesem Standort sind noch VLANs zugeordnet (im Netz unter VLANs).")
    if db.scalar(select(func.count()).select_from(NetIpBlock).where(NetIpBlock.site_id == row.id)):
        raise _conflict(
            "Diesem Standort sind noch öffentliche IP-Blöcke zugeordnet"
            " (im Netz unter Öffentliche IPs)."
        )
    name = row.name
    db.delete(row)
    _audit(db, request, user, "standort_geloescht", "standort", site_id, {"name": name})
    db.commit()
    return locations(db, user)


@router.post("/sections", status_code=status.HTTP_201_CREATED)
def create_section(request: Request, body: SectionIn, user: Keeper, db: DbDep) -> LocationsOut:
    if db.get(InventorySite, body.site_id) is None:
        raise _not_found()
    _taken(
        db,
        select(InventorySection).where(
            InventorySection.site_id == body.site_id,
            func.lower(InventorySection.name) == body.name.lower(),
        ),
    )
    row = InventorySection(site_id=body.site_id, name=body.name)
    db.add(row)
    with _name_guard(db, NAME_TAKEN):
        db.flush()
    _audit(db, request, user, "abschnitt_angelegt", "abschnitt", row.id, {"name": row.name})
    db.commit()
    return locations(db, user)


@router.put("/sections/{section_id}")
def update_section(
    request: Request, section_id: ObjectId, body: NameIn, user: Keeper, db: DbDep
) -> LocationsOut:
    row = db.get(InventorySection, section_id, with_for_update={"key_share": True})
    if row is None:
        raise _not_found()
    _taken(
        db,
        select(InventorySection).where(
            InventorySection.site_id == row.site_id,
            func.lower(InventorySection.name) == body.name.lower(),
            InventorySection.id != row.id,
        ),
    )
    before, row.name = row.name, body.name
    with _name_guard(db, NAME_TAKEN):
        db.flush()
    _audit(
        db,
        request,
        user,
        "abschnitt_geaendert",
        "abschnitt",
        row.id,
        {"vorher": before, "nachher": row.name},
    )
    db.commit()
    return locations(db, user)


@router.delete("/sections/{section_id}")
def delete_section(request: Request, section_id: ObjectId, user: Keeper, db: DbDep) -> LocationsOut:
    row = db.get(InventorySection, section_id)
    if row is None:
        raise _not_found()
    if db.scalar(
        select(func.count()).select_from(InventoryFloor).where(InventoryFloor.section_id == row.id)
    ):
        raise _conflict("In diesem Gebäudeabschnitt gibt es noch Etagen.")
    name = row.name
    db.delete(row)
    _audit(db, request, user, "abschnitt_geloescht", "abschnitt", section_id, {"name": name})
    db.commit()
    return locations(db, user)


@router.post("/floors", status_code=status.HTTP_201_CREATED)
def create_floor(request: Request, body: FloorIn, user: Keeper, db: DbDep) -> FloorOut:
    if db.get(InventorySection, body.section_id) is None:
        raise _not_found()
    _taken(
        db,
        select(InventoryFloor).where(
            InventoryFloor.section_id == body.section_id,
            func.lower(InventoryFloor.name) == body.name.lower(),
        ),
    )
    row = InventoryFloor(section_id=body.section_id, name=body.name, position=body.position)
    db.add(row)
    with _name_guard(db, NAME_TAKEN):
        db.flush()
    _audit(db, request, user, "etage_angelegt", "etage", row.id, {"name": row.name})
    db.commit()
    return floor_out(db, user, row)


class FloorUpdate(NameIn):
    position: int = Field(default=0, ge=-20, le=200)


@router.put("/floors/{floor_id}")
def update_floor(
    request: Request, floor_id: ObjectId, body: FloorUpdate, user: Keeper, db: DbDep
) -> FloorOut:
    row = _floor(db, floor_id)
    _taken(
        db,
        select(InventoryFloor).where(
            InventoryFloor.section_id == row.section_id,
            func.lower(InventoryFloor.name) == body.name.lower(),
            InventoryFloor.id != row.id,
        ),
    )
    before = {"name": row.name, "reihenfolge": row.position}
    row.name = body.name
    row.position = body.position
    with _name_guard(db, NAME_TAKEN):
        db.flush()
    _audit(
        db,
        request,
        user,
        "etage_geaendert",
        "etage",
        row.id,
        {"vorher": before, "nachher": {"name": row.name, "reihenfolge": row.position}},
    )
    db.commit()
    return floor_out(db, user, row)


@router.delete("/floors/{floor_id}")
def delete_floor(request: Request, floor_id: ObjectId, user: Keeper, db: DbDep) -> LocationsOut:
    """Löscht eine Etage samt Grundriss, solange sie keine Räume mehr hat."""
    # Festhalten: Sonst entsteht zwischen Prüfen und Löschen noch ein Access Point
    row = db.get(InventoryFloor, floor_id, with_for_update=True)
    if row is None:
        raise _not_found()
    if db.scalar(
        select(func.count()).select_from(InventoryRoom).where(InventoryRoom.floor_id == row.id)
    ):
        raise _conflict("Auf dieser Etage gibt es noch Räume.")
    if _access_points_on(db, row.id):
        raise _conflict("Auf dieser Etage sind noch Access Points eingetragen.")
    name = row.name
    db.delete(row)
    _audit(db, request, user, "etage_geloescht", "etage", floor_id, {"name": name})
    db.commit()
    return locations(db, user)


# --- Grundriss ----------------------------------------------------------------------------


@router.put("/floors/{floor_id}/plan")
async def upload_plan(
    request: Request, floor_id: ObjectId, user: Keeper, db: DbDep, settings: SettingsDep
) -> FloorOut:
    """Nimmt den Grundriss an. Der Inhalt der Anfrage ist das Bild selbst."""

    def load() -> InventoryFloor:
        named_lock(db, f"grundriss-{floor_id}")
        return _floor(db, floor_id)

    def save(row: InventoryFloor, data: bytes) -> FloorOut:
        try:
            info = inspect_plan(data)
        except ImageError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        plan = db.get(InventoryFloorPlan, row.id)
        if plan is None:
            plan = InventoryFloorPlan(floor_id=row.id)
            db.add(plan)
        plan.content_type = info.content_type
        plan.data = data
        plan.etag = hashlib.sha256(data).hexdigest()[:32]
        plan.width = info.width
        plan.height = info.height
        plan.updated_at = now_utc()
        plan.updated_by = user.user_id
        _audit(
            db,
            request,
            user,
            "grundriss_gesetzt",
            "etage",
            row.id,
            {
                "format": info.content_type,
                "breite": info.width,
                "hoehe": info.height,
                "bytes": len(data),
            },
        )
        db.commit()
        return floor_out(db, user, row)

    return await receive_file(
        request,
        db,
        user,
        load=load,
        save=save,
        max_bytes=settings.inventory_plan_max_mb * 1024 * 1024,
    )


@router.put("/floors/{floor_id}/plan/rotation")
def rotate_plan(
    request: Request, floor_id: ObjectId, body: RotationIn, user: Keeper, db: DbDep
) -> FloorOut:
    """Dreht den Grundriss beim Anzeigen; Bild, Räume und Plätze bleiben gespeichert."""
    row = _floor(db, floor_id)
    plan = db.get(InventoryFloorPlan, row.id)
    if plan is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Die Etage hat noch keinen Grundriss."
        )
    if plan.rotation != body.rotation:
        before = plan.rotation
        plan.rotation = body.rotation
        _audit(
            db,
            request,
            user,
            "grundriss_gedreht",
            "etage",
            row.id,
            {"vorher": before, "nachher": body.rotation},
        )
        db.commit()
    return floor_out(db, user, row)


@router.delete("/floors/{floor_id}/plan")
def delete_plan(request: Request, floor_id: ObjectId, user: Keeper, db: DbDep) -> FloorOut:
    """Entfernt den Grundriss; die Räume bleiben mit ihrer Lage erhalten."""
    row = _floor(db, floor_id)
    plan = db.get(InventoryFloorPlan, row.id)
    if plan is not None:
        db.delete(plan)
        _audit(db, request, user, "grundriss_entfernt", "etage", row.id)
        db.commit()
    return floor_out(db, user, row)


# --- Räume --------------------------------------------------------------------------------


ROOM_TAKEN = "Diesen Raum gibt es auf dieser Etage schon."


def _room_name_free(db: Session, floor_id: int, name: str, own_id: int | None) -> None:
    query = select(InventoryRoom).where(
        InventoryRoom.floor_id == floor_id, func.lower(InventoryRoom.name) == name.lower()
    )
    if own_id is not None:
        query = query.where(InventoryRoom.id != own_id)
    if db.scalars(query.limit(1)).first() is not None:
        raise _conflict(ROOM_TAKEN)


def _access_points_on(db: Session, floor_id: int) -> int:
    # Spät importiert: die Racks hängen selbst am IT-Bestand
    from werkbank.modules.racks.plan_models import PlanPlace

    query = select(func.count()).select_from(PlanPlace).where(PlanPlace.floor_id == floor_id)
    return int(db.scalar(query) or 0)


def _racks_in(db: Session, room_id: int) -> int:
    # Spät importiert: die Racks hängen selbst am Raum
    from werkbank.modules.racks.models import Rack

    return db.scalar(select(func.count()).select_from(Rack).where(Rack.room_id == room_id)) or 0


def _loose_devices_in(db: Session, room_id: int) -> int:
    """Rack-Geräte, die ohne Rack in diesem Raum stehen"""
    from werkbank.modules.racks.models import RackDevice

    query = select(func.count()).select_from(RackDevice).where(RackDevice.room_id == room_id)
    return db.scalar(query) or 0


def _rect(body: RoomIn) -> dict[str, float]:
    return {key: round(getattr(body, key), 2) for key in ("x", "y", "w", "h")}


@router.post("/floors/{floor_id}/rooms", status_code=status.HTTP_201_CREATED)
def create_room(
    request: Request, floor_id: ObjectId, body: RoomIn, user: Keeper, db: DbDep
) -> FloorOut:
    floor = _floor(db, floor_id)
    _room_name_free(db, floor.id, body.name, None)
    row = InventoryRoom(
        floor_id=floor.id,
        name=body.name,
        description=body.description or "",
        kind=body.kind or "",
        corners=[list(corner) for corner in body.corners] if body.corners else None,
        **_rect(body),
    )
    db.add(row)
    with _name_guard(db, ROOM_TAKEN):
        db.flush()
    _audit(
        db,
        request,
        user,
        "raum_angelegt",
        "raum",
        row.id,
        {
            "name": row.name,
            "etage": floor.id,
            "art": row.kind,
            **_rect(body),
            "ecken": row.corners,
        },
    )
    db.commit()
    return floor_out(db, user, floor)


def _split(db: Session, floor_id: int, *, lock: bool) -> tuple[list[InventoryRoom], SplitPlan]:
    query = (
        select(InventoryRoom)
        .where(InventoryRoom.floor_id == floor_id)
        .order_by(func.lower(InventoryRoom.name), InventoryRoom.id)
    )
    rooms = list(db.scalars(query.with_for_update() if lock else query))
    return rooms, split_plan(rooms)


@router.get("/floors/{floor_id}/rooms/split")
def preview_split(floor_id: ObjectId, user: Keeper, db: DbDep) -> BulkPreview:
    """Vorschau: Welche Räume bekämen die Nummer als Namen und den Rest als Beschreibung?"""
    rooms, split = _split(db, _floor(db, floor_id).id, lock=False)
    return split.plan.preview(len(rooms))


@router.post("/floors/{floor_id}/rooms/split")
def split_rooms(request: Request, floor_id: ObjectId, user: Keeper, db: DbDep) -> BulkResult:
    """Trennt Nummer und Nutzung bei allen Räumen der Etage, bei denen es eindeutig geht."""
    floor = _floor(db, floor_id)
    rooms, split = _split(db, floor.id, lock=True)
    result = split.plan.result()
    if not split.parts:
        return result
    changes = []
    for room in rooms:
        if pair := split.parts.get(room.id):
            changes.append({"raum": room.id, "vorher": room.name, "nachher": pair[0]})
            room.name, room.description = pair
    with _name_guard(db, "Die Räume wurden gerade geändert. Bitte versuch es noch einmal."):
        db.flush()
    _audit(
        db,
        request,
        user,
        "raeume_getrennt",
        "etage",
        floor.id,
        {"eintraege": result.affected, "uebersprungen": result.skipped, "raeume": changes},
    )
    db.commit()
    return result


def _keep_spots(db: Session, room_id: int, old: Rect, new: Rect) -> None:
    """Neue Größe: Plätze und Geräte bleiben im Grundriss, wo sie sind. Sonst wandern sie mit."""
    # Spät importiert: die Racks hängen selbst am Raum
    from werkbank.modules.racks.models import RackDevice

    if abs(old[2] - new[2]) <= 0.02 and abs(old[3] - new[3]) <= 0.02:
        return
    rows = db.scalars(
        select(InventoryWorkplace)
        .where(InventoryWorkplace.room_id == room_id, InventoryWorkplace.spot_x.is_not(None))
        .order_by(InventoryWorkplace.id)
        .with_for_update(key_share=True)
        .execution_options(populate_existing=True)
    )
    for place in rows:
        if place.spot_x is not None and place.spot_y is not None:
            place.spot_x, place.spot_y = keep_spot((place.spot_x, place.spot_y), old, new)
    devices: list[InventoryHardware | RackDevice] = [
        *db.scalars(
            select(InventoryHardware)
            .where(InventoryHardware.room_id == room_id, InventoryHardware.point_x.is_not(None))
            .order_by(InventoryHardware.id)
            .with_for_update(key_share=True, of=InventoryHardware)
            .execution_options(populate_existing=True)
        ),
        *db.scalars(
            select(RackDevice)
            .where(RackDevice.room_id == room_id, RackDevice.point_x.is_not(None))
            .order_by(RackDevice.id)
            .with_for_update(key_share=True)
            .execution_options(populate_existing=True)
        ),
    ]
    for device in devices:
        if device.point_x is not None and device.point_y is not None:
            point = keep_spot((device.point_x, device.point_y), old, new)
            device.point_x, device.point_y = point


@router.put("/rooms/{room_id}")
def update_room(
    request: Request, room_id: ObjectId, body: RoomIn, user: Keeper, db: DbDep
) -> FloorOut:
    # Spät importiert: die Racks hängen selbst am Raum
    from werkbank.modules.inventory.person_change import lock_changes
    from werkbank.modules.racks.common import lock_racks

    # Erst die Reihen von Bestand und Racks, in dieser Reihenfolge: Sonst hielten sich dies und
    # das Umstellen eines Geräts gegenseitig auf
    lock_changes(db)
    lock_racks(db)
    # Gesperrt lesen: Form und Plätze werden aus dem alten Stand berechnet. Mit „key_share“ dürfen
    # andere dem Raum derweil Geräte zuordnen
    row = db.get(
        InventoryRoom, room_id, with_for_update={"key_share": True}, populate_existing=True
    )
    if row is None:
        raise _not_found()
    _room_name_free(db, row.floor_id, body.name, row.id)
    before = {
        "name": row.name,
        "beschreibung": row.description,
        "art": row.kind,
        "x": row.x,
        "y": row.y,
        "w": row.w,
        "h": row.h,
        "ecken": row.corners,
    }
    old: Rect = (row.x, row.y, row.w, row.h)
    row.name = body.name
    if body.description is not None:
        row.description = body.description
    if body.kind is not None and body.kind != row.kind:
        if not is_tech(body.kind) and _racks_in(db, row.id):
            raise _conflict("In diesem Raum stehen noch Racks. Räum sie zuerst um.")
        row.kind = body.kind
    for key, value in _rect(body).items():
        setattr(row, key, value)
    new: Rect = (row.x, row.y, row.w, row.h)
    if body.corners:
        row.corners = [list(corner) for corner in body.corners]
    elif body.corners is not None:
        row.corners = None
    elif row.corners and new != old:
        moved = fit([(x, y) for x, y in row.corners], old, new)
        try:
            check_corners(moved)
        except ValueError as exc:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="So klein lässt sich die Form des Raums nicht darstellen.",
            ) from exc
        row.corners = [list(corner) for corner in moved]
    _keep_spots(db, row.id, old, new)
    with _name_guard(db, ROOM_TAKEN):
        db.flush()
    _audit(
        db,
        request,
        user,
        "raum_geaendert",
        "raum",
        row.id,
        {
            "vorher": before,
            "nachher": {
                "name": row.name,
                "beschreibung": row.description,
                "art": row.kind,
                **_rect(body),
                "ecken": row.corners,
            },
        },
    )
    db.commit()
    return floor_out(db, user, _floor(db, row.floor_id))


@router.delete("/rooms/{room_id}")
def delete_room(request: Request, room_id: ObjectId, user: Keeper, db: DbDep) -> FloorOut:
    # Spät importiert: die Racks hängen selbst am Raum
    from werkbank.modules.inventory.person_change import lock_changes
    from werkbank.modules.racks.common import lock_racks

    # Gesperrt, damit nicht gleichzeitig ein Gerät oder Rack in den Raum kommt
    lock_changes(db)
    lock_racks(db)
    row = db.get(InventoryRoom, room_id, with_for_update=True)
    if row is None:
        raise _not_found()
    if db.scalar(
        select(func.count())
        .select_from(InventoryHardware)
        .where(InventoryHardware.room_id == row.id)
    ):
        raise _conflict("In diesem Raum steht noch Hardware.")
    if db.scalar(
        select(func.count())
        .select_from(InventoryWorkplace)
        .where(InventoryWorkplace.room_id == row.id)
    ):
        raise _conflict("In diesem Raum gibt es noch Arbeitsplätze.")
    if _racks_in(db, row.id):
        raise _conflict("In diesem Raum stehen noch Racks.")
    if _loose_devices_in(db, row.id):
        raise _conflict("In diesem Raum stehen noch Rack-Geräte ohne Rack.")
    floor_id = row.floor_id
    details = {
        "name": row.name,
        "etage": floor_id,
        "x": row.x,
        "y": row.y,
        "w": row.w,
        "h": row.h,
        "ecken": row.corners,
    }
    db.delete(row)
    _audit(db, request, user, "raum_geloescht", "raum", room_id, details)
    db.commit()
    return floor_out(db, user, _floor(db, floor_id))
