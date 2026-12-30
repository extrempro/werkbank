"""Welche Fotos ein Modell hat und welches Gerät sie zeigt.

Ein Gerät zeigt die Fotos des Modells, dessen Namen es trägt; gibt es keins, die des Modells, das
zu seiner Hardware im IT-Bestand gehört.
"""

from collections.abc import Collection
from typing import Any

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.inventory.models import InventoryHardware
from werkbank.modules.racks.model_names import former_inventory, former_names
from werkbank.modules.racks.models import RackDevice, RackModel, RackModelPhoto
from werkbank.modules.racks.photo_layout import LayoutOut, at_device, fitting
from werkbank.modules.racks.ports import PortGroupOut


class PhotoOut(BaseModel):
    url: str
    width: int
    height: int
    # Wo welcher Anschluss sitzt; nur, was noch zu den Anschlüssen des Modells passt
    layout: list[LayoutOut] = []
    # Am Gerät: Auf dem Foto ist etwas eingezeichnet, das zu keinem seiner Anschlüsse passt
    unused: bool = False


class PhotosOut(BaseModel):
    vorn: PhotoOut | None = None
    hinten: PhotoOut | None = None


def photos_of_models(
    db: Session, ports: dict[int, list[dict[str, Any]]] | None = None
) -> dict[int, PhotosOut]:
    """Kennung des Modells → Fotos, ohne die Bilder selbst zu laden. Mit `ports` (Anschlüsse je
    Modell) kommt auch mit, wo sie auf dem Foto sitzen."""
    query = select(
        RackModelPhoto.model_id,
        RackModelPhoto.side,
        RackModelPhoto.etag,
        RackModelPhoto.width,
        RackModelPhoto.height,
        RackModelPhoto.layout,
    )
    out: dict[int, PhotosOut] = {}
    for model_id, side, etag, width, height, layout in db.execute(query).all():
        photo = PhotoOut(
            url=f"/api/racks/modelle/{model_id}/foto/{side}?v={etag}",
            width=width,
            height=height,
            layout=fitting(layout, ports.get(model_id, []), side) if ports is not None else [],
        )
        setattr(out.setdefault(model_id, PhotosOut()), side, photo)
    return out


def _models_of(db: Session, devices: Collection[RackDevice]) -> dict[int, int]:
    """Kennung des Geräts → Kennung seines Modells"""
    by_name: dict[str, int] = {}
    by_inventory = former_inventory(db)
    for model_id, name, inventory_id in db.execute(
        select(RackModel.id, RackModel.name, RackModel.inventory_model_id)
    ).all():
        by_name[name.lower()] = model_id
        if inventory_id is not None:
            by_inventory[inventory_id] = model_id
    for old, name in former_names(db).items():
        by_name[old] = by_name[name.lower()]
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
        if found is not None:
            out[row.id] = found
    return out


def photos_of_devices(db: Session, devices: Collection[RackDevice]) -> dict[int, PhotosOut]:
    """Kennung des Geräts → Fotos seines Modells"""
    photos = photos_of_models(db)
    if not photos or not devices:
        return {}
    models = _models_of(db, devices)
    return {device: photos[model] for device, model in models.items() if model in photos}


def photos_of_device(
    db: Session, device: RackDevice, groups: Collection[PortGroupOut]
) -> PhotosOut:
    """Fotos für die Seite eines Geräts, mit der Lage seiner eigenen Anschlüsse, soweit sie noch
    denen des Modells entsprechen"""
    model = _models_of(db, [device]).get(device.id)
    if model is None:
        return PhotosOut()
    ports = [{**group.model_dump(exclude={"ports"}), "count": len(group.ports)} for group in groups]
    out = photos_of_models(db).get(model, PhotosOut())
    rows = db.execute(
        select(RackModelPhoto.side, RackModelPhoto.layout, RackModel.ports)
        .join(RackModel, RackModel.id == RackModelPhoto.model_id)
        .where(RackModel.id == model)
    ).all()
    for side, layout, model_ports in rows:
        photo: PhotoOut | None = getattr(out, side)
        if photo is not None:
            photo.layout, photo.unused = at_device(layout, ports, model_ports, side)
    return out
