"""Wo ein Raum liegt (Stadt, Standort, Abschnitt, Etage), etwa für die Anzeige am Gerät."""

from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.modules.inventory.models import (
    InventoryCity,
    InventoryFloor,
    InventoryRoom,
    InventorySection,
    InventorySite,
)


@dataclass(frozen=True)
class RoomPlace:
    """Wo ein Raum liegt, zum Anzeigen am Gerät."""

    room_id: int
    room: str
    floor_id: int
    floor: str
    section: str
    site: str
    city: str
    site_id: int


def room_place(db: Session, room_id: int | None) -> RoomPlace | None:
    if room_id is None:
        return None
    row = db.execute(
        select(
            InventoryRoom.id,
            InventoryRoom.name,
            InventoryFloor.id,
            InventoryFloor.name,
            InventorySection.name,
            InventorySite.name,
            InventoryCity.name,
            InventorySite.id,
        )
        .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
        .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
        .join(InventorySite, InventorySite.id == InventorySection.site_id)
        .join(InventoryCity, InventoryCity.id == InventorySite.city_id)
        .where(InventoryRoom.id == room_id)
    ).first()
    if row is None:
        return None
    return RoomPlace(*row)


def site_of_room(db: Session) -> dict[int, int]:
    """Raum → Standort."""
    return dict(
        db.execute(
            select(InventoryRoom.id, InventorySection.site_id)
            .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
            .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
        ).all()
    )


@dataclass(frozen=True)
class RoomSpot:
    """Ein Raum in einer Liste, je Angabe einzeln: Der Standort steht dort als Marke."""

    # Name mit Beschreibung, z. B. „1.12 Besprechung“
    room: str
    floor: str
    site_id: int


def room_spots(db: Session) -> dict[int, RoomSpot]:
    rows = db.execute(
        select(
            InventoryRoom.id,
            InventoryRoom.name,
            InventoryRoom.description,
            InventoryFloor.name,
            InventorySection.site_id,
        )
        .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
        .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
    ).all()
    return {
        room_id: RoomSpot(room=f"{name} {description}".strip(), floor=floor, site_id=site_id)
        for room_id, name, description, floor, site_id in rows
    }


def site_names(db: Session) -> dict[int, str]:
    """Standorte mit Stadt, nach Namen; so heißen sie in jeder Auswahl."""
    rows = db.execute(
        select(InventorySite.id, InventorySite.name, InventoryCity.name)
        .join(InventoryCity, InventoryCity.id == InventorySite.city_id)
        .order_by(func.lower(InventorySite.name), InventorySite.id)
    )
    return {site_id: f"{name}, {city}" for site_id, name, city in rows}
