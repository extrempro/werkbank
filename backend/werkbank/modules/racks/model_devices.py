"""Ein Modell hat andere Anschlüsse bekommen: Welche Geräte ziehen mit?

Geräte haben eine Kopie der Anschlüsse. Ändert jemand das Modell, bleiben sie, wie sie sind, und
sind vorgemerkt (`ports_outdated`), wenn sie vorher genau dem Modell entsprachen. Wer an einem
Gerät bewusst andere Anschlüsse hat, wird also nicht gefragt. Die Vormerkung endet, sobald jemand
das Gerät anpasst, seine Anschlüsse selbst ändert oder es so lässt. Wer es so lässt, hat danach
bewusst andere Anschlüsse und wird auch bei der nächsten Änderung nicht gefragt.
"""

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.racks.activity import NETWORK
from werkbank.modules.racks.common import (
    DbId,
    Reader,
    audit,
    conflict,
    lock_racks,
    log,
    maintainer,
    may_care,
    rack_access,
    request_ip,
    touch,
)
from werkbank.modules.racks.devices import (
    device_values,
    own_device,
    port_values,
    replace_ports,
    save_device,
)
from werkbank.modules.racks.kind_change import loses_ports
from werkbank.modules.racks.model_change import MODEL_GONE, ModelChangeOut, model_change
from werkbank.modules.racks.models import Rack, RackDevice, RackModel
from werkbank.modules.racks.ports import PortGroupIn, check_groups
from werkbank.modules.racks.shared import locked_ids, locked_text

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
        return "ohne Rack" if row.room_id is not None else "nicht eingebaut"
    return f"{rack.name}, HE {row.unit:g}".replace(".", ",") if row.unit else rack.name


def _change(
    db: Session, access: NetAccess, row: RackDevice, model: RackModel
) -> tuple[ModelChangeOut, list[PortGroupIn] | None]:
    """Vorschau samt allem, was beim Speichern dagegen spräche"""
    change, wanted = model_change(db, row, model)
    if wanted is not None and not change.problem:
        if locked_ids(db, access, [row]):
            change.problem = locked_text(row.name)
        elif problem := loses_ports(db, row, any(item.kind in NETWORK for item in wanted)):
            change.problem = problem.text
        else:
            try:
                check_groups(wanted, row.kind)
            except HTTPException as error:
                change.problem = str(error.detail)
    return change, wanted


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
    own = [row for row in rows if may_care(access, row)]
    racks = {row.id: row for row in db.scalars(select(Rack))}
    return ModelDevicesOut(
        model=model.name,
        devices=[
            ModelDeviceOut(
                id=row.id,
                name=row.name,
                place=_place(racks.get(row.rack_id or 0), row),
                change=_change(db, access, row, model)[0],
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
    # Erst alle prüfen: Sind zwei davon verbunden, ändert das erste sonst die Vorschau des zweiten
    chosen = []
    for device_id, preview in {item.id: item.preview for item in body.devices}.items():
        row, access = own_device(db, user, device_id)
        if row.model.lower() != model.name.lower():
            raise conflict(f"„{row.name}“ hat inzwischen ein anderes Modell.")
        change, groups = _change(db, access, row, model)
        if change.token != preview:
            raise conflict(f"„{row.name}“ hat sich inzwischen geändert. Prüf die Liste neu.")
        if change.problem:
            raise conflict(f"„{row.name}“: {change.problem}")
        chosen.append((row, groups))
    for row, groups in chosen:
        before = {**device_values(db, row), **port_values(db, row.id)}
        if groups is not None:
            replace_ports(db, request, user, row, groups)
        save_device(db, request, user, row, before, ports=True, commit=False)
    db.commit()
    return {"count": len(chosen)}


@router.delete("/geraete/{device_id}/vormerkung")
def keep_ports(request: Request, device_id: DbId, user: Reader, db: DbDep) -> dict[str, int]:
    """Das Gerät behält seine Anschlüsse und folgt dem Modell nicht mehr"""
    row, _ = own_device(db, user, device_id)
    if row.ports_outdated:
        row.ports_outdated = False
        touch(row, user)
        changes = {"Neue Anschlüsse des Modells": "nicht übernommen"}
        log(db, user, row, {}, changes)
        ip = request_ip(request)
        audit(db, user, ip, "rack_geraet.geaendert", "rack_geraet", row.id, {"nachher": changes})
        db.commit()
    return {"id": row.id}
