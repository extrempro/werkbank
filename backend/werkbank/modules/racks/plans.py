"""Standorte für „Racks & Kabel“ und „Standorte: Lesen“: Baum, Etagen und Grundrisse, ohne Bestand.

Die Antworten zählen ihre Felder selbst auf, statt die des IT-Bestands zu kürzen: Kommt dort eins
dazu, steht es hier nicht von allein. Von Räumen, die kein Technikraum sind, gibt es nur Nummer,
Lage und Art, weil Nutzung, Arbeitsplätze, Personen und Geräte zum Bestand gehören. Die Endpunkte
dazu stehen in racks.py.
"""

import re
from collections import defaultdict

from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.roles import Role
from werkbank.modules.inventory.models import (
    InventoryCity,
    InventoryFloor,
    InventoryFloorPlan,
    InventoryRoom,
    InventorySection,
    InventorySite,
)

LOCATION_ROLES = (Role.LOCATIONS_READER, Role.LOCATIONS_ADMIN)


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
    color: str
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


# „2.14“, „U.02“, „A2.19“, „16a“: höchstens zwei Buchstaben davor, einer dahinter. Buchstaben nach
# einem Bindestrich gehören zu einem Wort („Anna-Li-907“), lange Ziffernfolgen und Daten sind keine
# Raumnummer; von ihnen geht auch kein Teil hinaus.
_NUMBER = re.compile(
    r"(?<![^\W_])(?<!\d[.-])(?:(?<!\w-)[^\W\d_]{1,2}[.-]?)?"
    r"(?!\d{1,2}\.\d{1,2}\.\d{4})\d{1,4}(?:[.-]\d{1,4})*[^\W\d_]?(?![^\W_])(?![.-]\d)"
)
NO_NUMBER = "Raum ohne Nummer"


def open_name(name: str) -> str:
    """Nur die Raumnummer: Im Namen kann die Nutzung oder eine Person stehen.

    Anders als „Nummer und Nutzung trennen“ (``split_name``) lässt das im Zweifel weg: Was nicht
    als Nummer erkannt ist, geht nicht hinaus.
    """
    found = _NUMBER.search(name)
    return found.group(0) if found else NO_NUMBER


def tree_room(
    room_id: int, name: str, description: str, kind: str, *, full: bool = False
) -> TreeRoomOut:
    """``full``: nur für „Standorte: Verwalten“, dort sind Name und Nutzung zu sehen."""
    if not kind and not full:
        name, description = open_name(name), ""
    return TreeRoomOut(id=room_id, name=name, description=description, kind=kind)


def _shown_order(room: TreeRoomOut) -> tuple[str, int]:
    """Nach dem gezeigten Namen: Die Reihenfolge des ganzen Namens verriete seinen Anfang."""
    return room.name.casefold(), room.id


def tree_out(db: Session) -> TreeOut:
    """Eigene Abfragen statt des Baums aus dem Bestand: Der rechnet Plätze und Personen mit."""
    rooms: dict[int, list[TreeRoomOut]] = defaultdict(list)
    for room in db.scalars(select(InventoryRoom)):
        rooms[room.floor_id].append(tree_room(room.id, room.name, room.description, room.kind))
    for listed in rooms.values():
        listed.sort(key=_shown_order)
    planned = set(db.scalars(select(InventoryFloorPlan.floor_id)))
    floors: dict[int, list[TreeFloorOut]] = defaultdict(list)
    for floor in db.scalars(
        select(InventoryFloor).order_by(
            InventoryFloor.position, func.lower(InventoryFloor.name), InventoryFloor.id
        )
    ):
        floors[floor.section_id].append(
            TreeFloorOut(
                id=floor.id,
                name=floor.name,
                position=floor.position,
                has_plan=floor.id in planned,
                rooms=rooms[floor.id],
            )
        )
    sections: dict[int, list[TreeSectionOut]] = defaultdict(list)
    for section in db.scalars(
        select(InventorySection).order_by(func.lower(InventorySection.name), InventorySection.id)
    ):
        sections[section.site_id].append(
            TreeSectionOut(id=section.id, name=section.name, floors=floors[section.id])
        )
    sites: dict[int, list[TreeSiteOut]] = defaultdict(list)
    for site in db.scalars(
        select(InventorySite).order_by(func.lower(InventorySite.name), InventorySite.id)
    ):
        sites[site.city_id].append(
            TreeSiteOut(id=site.id, name=site.name, color=site.color, sections=sections[site.id])
        )
    return TreeOut(
        cities=[
            TreeCityOut(id=city.id, name=city.name, sites=sites[city.id])
            for city in db.scalars(
                select(InventoryCity).order_by(func.lower(InventoryCity.name), InventoryCity.id)
            )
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
    rooms = db.scalars(select(InventoryRoom).where(InventoryRoom.floor_id == floor_id))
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
        rooms=sorted(
            (
                PlanRoomOut(
                    **tree_room(room.id, room.name, room.description, room.kind).model_dump(),
                    x=room.x,
                    y=room.y,
                    w=room.w,
                    h=room.h,
                    corners=[(x, y) for x, y in room.corners] if room.corners else None,
                )
                for room in rooms
            ),
            key=_shown_order,
        ),
    )
