"""Standorte für „Racks & Kabel“: Baum, Etagen und Grundrisse zum Lesen, ohne Bestand.

Die Antworten zählen ihre Felder selbst auf, statt die des IT-Bestands zu kürzen: Kommt dort eins
dazu, steht es hier nicht von allein. Von Räumen, die kein Technikraum sind, gibt es nur Nummer,
Lage und Art, weil Nutzung, Arbeitsplätze, Personen und Geräte zum Bestand gehören. Die Endpunkte
dazu stehen in racks.py.
"""

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.modules.inventory.locations import locations
from werkbank.modules.inventory.models import (
    InventoryCity,
    InventoryFloor,
    InventoryFloorPlan,
    InventoryRoom,
    InventorySection,
    InventorySite,
)
from werkbank.modules.inventory.rooms_split import split_name


class TreeRoomOut(BaseModel):
    id: int
    name: str
    # Nur bei Technikräumen, sonst leer
    description: str
    # serverraum, verteiler oder leer
    kind: str


class TreeFloorOut(BaseModel):
    id: int
    name: str
    position: int
    has_plan: bool
    rooms: list[TreeRoomOut]


class TreeSectionOut(BaseModel):
    id: int
    name: str
    floors: list[TreeFloorOut]


class TreeSiteOut(BaseModel):
    id: int
    name: str
    sections: list[TreeSectionOut]


class TreeCityOut(BaseModel):
    id: int
    name: str
    sites: list[TreeSiteOut]


class TreeOut(BaseModel):
    cities: list[TreeCityOut]


class PlanRoomOut(TreeRoomOut):
    x: float
    y: float
    w: float
    h: float
    corners: list[tuple[float, float]] | None


class PlanOut(BaseModel):
    url: str
    width: int
    height: int
    rotation: int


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
    rooms: list[PlanRoomOut]


def tree_room(room_id: int, name: str, description: str, kind: str) -> TreeRoomOut:
    """Bei anderen Räumen fällt die Nutzung weg, auch wenn sie noch im Namen steht."""
    if not kind:
        parts = split_name(name)
        name, description = (parts[0] if parts else name), ""
    return TreeRoomOut(id=room_id, name=name, description=description, kind=kind)


def tree_out(db: Session) -> TreeOut:
    return TreeOut(
        cities=[
            TreeCityOut(
                id=city.id,
                name=city.name,
                sites=[
                    TreeSiteOut(
                        id=site.id,
                        name=site.name,
                        sections=[
                            TreeSectionOut(
                                id=section.id,
                                name=section.name,
                                floors=[
                                    TreeFloorOut(
                                        id=floor.id,
                                        name=floor.name,
                                        position=floor.position,
                                        has_plan=floor.has_plan,
                                        rooms=[
                                            tree_room(
                                                room.id, room.name, room.description, room.kind
                                            )
                                            for room in floor.rooms
                                        ],
                                    )
                                    for floor in section.floors
                                ],
                            )
                            for section in site.sections
                        ],
                    )
                    for site in city.sites
                ],
            )
            for city in locations(db).cities
        ]
    )


def floor_out(db: Session, floor_id: int) -> FloorOut:
    found = db.execute(
        select(InventoryFloor, InventorySection, InventorySite, InventoryCity)
        .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
        .join(InventorySite, InventorySite.id == InventorySection.site_id)
        .join(InventoryCity, InventoryCity.id == InventorySite.city_id)
        .where(InventoryFloor.id == floor_id)
    ).one_or_none()
    if found is None:
        raise HTTPException(status_code=404, detail="Diese Etage gibt es nicht.")
    floor, section, site, city = found
    plan = db.execute(
        select(
            InventoryFloorPlan.etag,
            InventoryFloorPlan.width,
            InventoryFloorPlan.height,
            InventoryFloorPlan.rotation,
        ).where(InventoryFloorPlan.floor_id == floor_id)
    ).one_or_none()
    rooms = db.scalars(
        select(InventoryRoom)
        .where(InventoryRoom.floor_id == floor_id)
        .order_by(func.lower(InventoryRoom.name), InventoryRoom.id)
    )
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
            url=f"/api/racks/etage/{floor_id}/plan?v={plan.etag}",
            width=plan.width,
            height=plan.height,
            rotation=plan.rotation,
        )
        if plan
        else None,
        rooms=[
            PlanRoomOut(
                **tree_room(room.id, room.name, room.description, room.kind).model_dump(),
                x=room.x,
                y=room.y,
                w=room.w,
                h=room.h,
                corners=[(x, y) for x, y in room.corners] if room.corners else None,
            )
            for room in rooms
        ],
    )
