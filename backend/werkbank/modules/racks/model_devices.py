"""Ein Modell hat andere Anschlüsse bekommen: Welche Geräte ziehen mit?

Geräte haben eine Kopie der Anschlüsse. Ändert jemand das Modell, bleiben sie, wie sie sind, und
sind vorgemerkt (`ports_outdated`), wenn sie vorher genau dem Modell entsprachen. Wer an einem
Gerät bewusst andere Anschlüsse hat, wird also nicht gefragt. Die Vormerkung endet, sobald jemand
das Gerät anpasst, seine Anschlüsse selbst ändert oder es so lässt.
"""

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.modules.racks.common import (
    DbId,
    Reader,
    lock_racks,
    maintainer,
    rack_access,
)
from werkbank.modules.racks.devices import (
    device_values,
    own_device,
    port_values,
    replace_ports,
    save_device,
)
from werkbank.modules.racks.model_change import (
    MODEL_GONE,
    ModelChangeOut,
    checked_groups,
    model_change,
)
from werkbank.modules.racks.models import Rack, RackDevice, RackModel

router = APIRouter(prefix="/api/racks")
# So viele auf einmal; der Rest steht nach dem Anpassen da
DEVICES_MAX = 100


class ModelDeviceOut(BaseModel):
    id: int
    name: str
    place: str
    change: ModelChangeOut


class ModelDevicesOut(BaseModel):
    model: str
    devices: list[ModelDeviceOut]
    # Insgesamt, die die Person pflegt
    total: int
    # Weitere, die jemand anderes pflegt
    foreign: int


def _place(rack: Rack | None, row: RackDevice) -> str:
    if rack is None:
        return "nicht eingebaut"
    return f"{rack.name}, HE {row.unit:g}".replace(".", ",") if row.unit else rack.name


@router.get("/modelle/{model_id}/geraete")
def read_model_devices(
    model_id: DbId, user: Reader, db: DbDep, device_id: DbId | None = None
) -> ModelDevicesOut:
    """Vorgemerkte Geräte des Modells mit dem, was sich an ihnen ändern würde"""
    maintainer(db, user)
    model = db.get(RackModel, model_id)
    if model is None:
        raise HTTPException(status_code=404, detail=MODEL_GONE)
    query = select(RackDevice).where(
        RackDevice.ports_outdated, func.lower(RackDevice.model) == func.lower(model.name)
    )
    if device_id is not None:
        query = query.where(RackDevice.id == device_id)
    rows = list(db.scalars(query.order_by(func.lower(RackDevice.name))))
    access = rack_access(db, user)
    own = [row for row in rows if access.may_edit(row.area_id)]
    racks = {row.id: row for row in db.scalars(select(Rack))}
    return ModelDevicesOut(
        model=model.name,
        devices=[
            ModelDeviceOut(
                id=row.id,
                name=row.name,
                place=_place(racks.get(row.rack_id or 0), row),
                change=model_change(db, row, model)[0],
            )
            for row in own[:DEVICES_MAX]
        ],
        total=len(own),
        foreign=len(rows) - len(own),
    )


class TakeDevice(BaseModel):
    id: DbId
    # Prüfwert der gezeigten Vorschau
    preview: str = Field(max_length=64)


class TakeIn(BaseModel):
    devices: list[TakeDevice] = Field(min_length=1, max_length=DEVICES_MAX)


@router.post("/modelle/{model_id}/geraete")
def adapt_devices(
    request: Request, model_id: DbId, body: TakeIn, user: Reader, db: DbDep
) -> dict[str, int]:
    """Gewählte Geräte bekommen die Anschlüsse des Modells: alle oder keins"""
    maintainer(db, user)
    lock_racks(db)
    model = db.get(RackModel, model_id, populate_existing=True)
    if model is None:
        raise HTTPException(status_code=404, detail=MODEL_GONE)
    wanted = {item.id: item.preview for item in body.devices}
    for device_id, preview in wanted.items():
        row, _ = own_device(db, user, device_id)
        if row.model.lower() != model.name.lower():
            raise HTTPException(
                status_code=409, detail=f"„{row.name}“ hat inzwischen ein anderes Modell."
            )
        groups = checked_groups(db, row, model, preview)
        before = {**device_values(db, row), **port_values(db, row.id)}
        if groups is not None:
            replace_ports(db, request, user, row, groups)
        save_device(db, request, user, row, before, ports=True, commit=False)
    db.commit()
    return {"count": len(wanted)}


@router.delete("/geraete/{device_id}/vormerkung")
def keep_ports(request: Request, device_id: DbId, user: Reader, db: DbDep) -> dict[str, int]:
    """Das Gerät behält seine Anschlüsse, der Hinweis kommt erst mit der nächsten Änderung wieder"""
    row, _ = own_device(db, user, device_id)
    _forget(db, row)
    return {"id": row.id}


def _forget(db: Session, row: RackDevice) -> None:
    row.ports_outdated = False
    db.commit()
