"""Welche Fotos ein Modell hat und welches Gerät sie zeigt.

Ein Gerät zeigt die Fotos des Modells, dessen Namen es trägt; gibt es keins, die des Modells, das
zu seiner Hardware im IT-Bestand gehört.
"""

from collections.abc import Collection

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.inventory.models import InventoryHardware
from werkbank.modules.racks.models import RackDevice, RackModel, RackModelPhoto


class PhotoOut(BaseModel):
    url: str
    width: int
    height: int


class PhotosOut(BaseModel):
    vorn: PhotoOut | None = None
    hinten: PhotoOut | None = None


def photos_of_models(db: Session) -> dict[int, PhotosOut]:
    """Kennung des Modells → Fotos, ohne die Bilder selbst zu laden"""
    query = select(
        RackModelPhoto.model_id,
        RackModelPhoto.side,
        RackModelPhoto.etag,
        RackModelPhoto.width,
        RackModelPhoto.height,
    )
    out: dict[int, PhotosOut] = {}
    for model_id, side, etag, width, height in db.execute(query).all():
        photo = PhotoOut(
            url=f"/api/racks/modelle/{model_id}/foto/{side}?v={etag}", width=width, height=height
        )
        setattr(out.setdefault(model_id, PhotosOut()), side, photo)
    return out


def photos_of_devices(db: Session, devices: Collection[RackDevice]) -> dict[int, PhotosOut]:
    """Kennung des Geräts → Fotos seines Modells"""
    photos = photos_of_models(db)
    if not photos or not devices:
        return {}
    by_name: dict[str, int] = {}
    by_inventory: dict[int, int] = {}
    for model_id, name, inventory_id in db.execute(
        select(RackModel.id, RackModel.name, RackModel.inventory_model_id)
    ).all():
        by_name[name.lower()] = model_id
        if inventory_id is not None:
            by_inventory[inventory_id] = model_id
    linked = {row.hardware_id for row in devices if row.hardware_id is not None}
    hardware = {
        hardware_id: inventory_id
        for hardware_id, inventory_id in db.execute(
            select(InventoryHardware.id, InventoryHardware.model_id).where(
                InventoryHardware.id.in_(linked)
            )
        ).all()
    }
    out = {}
    for row in devices:
        found = by_name.get(row.model.lower())
        if found is None:
            found = by_inventory.get(hardware.get(row.hardware_id or 0) or 0)
        if found is not None and found in photos:
            out[row.id] = photos[found]
    return out
