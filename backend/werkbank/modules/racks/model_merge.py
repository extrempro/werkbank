"""Gleiche Rack-Modelle zusammenlegen und wieder trennen.

Am Gerät steht nur der Name seines Modells; Größe, Anschlüsse und Kabel gehören dem Gerät selbst.
Zusammenlegen ändert dort also nur den Namen. Unter den alten Namen ist das bleibende Modell weiter
zu finden (`RackModelName`), damit „Aus NetBox holen“ und CSV-Dateien sie nicht wieder anlegen.
Nur mit „Verwalten“, weil alle Bereiche dieselben Modelle nutzen.
"""

from collections.abc import Collection, Iterable
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.sessions import CurrentUser
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.catalog import MODEL_TAKEN, Admin, _model
from werkbank.modules.racks.common import (
    DbId,
    area_name,
    audit,
    conflict,
    invalid,
    lock_racks,
    log,
    request_ip,
    touch,
)
from werkbank.modules.racks.model_names import build_key, worn_names
from werkbank.modules.racks.models import (
    RackDevice,
    RackModel,
    RackModelName,
    RackModelNamePhoto,
    RackModelPhoto,
    RackPort,
    RackPortGroup,
)
from werkbank.modules.racks.places import place_text
from werkbank.modules.racks.ports import summary

router = APIRouter(prefix="/api/racks")
MODELS_MAX = 100
LINES = 200


class DevicePreview(BaseModel):
    id: int
    name: str
    place: str
    area: str
    ports_text: str
    # Gleich wie am Modell, wenn das Gerät dieselben Anschlüsse hat
    build: str
    cables: int


class PreviewOut(BaseModel):
    # Kennung des Modells → Geräte, die seinen Namen tragen
    devices: dict[int, list[DevicePreview]]


class PreviewIn(BaseModel):
    ids: list[DbId] = Field(min_length=1, max_length=MODELS_MAX)


def _wearing(db: Session, models: Iterable[RackModel]) -> list[tuple[RackDevice, int]]:
    """Geräte mit dem Namen eines dieser Modelle, dazu dessen Kennung. Klein schreibt nur die
    Datenbank: Python macht es bei manchen Buchstaben anders."""
    rows = db.execute(
        select(RackDevice, RackModel.id)
        .join(RackModel, func.lower(RackDevice.model) == func.lower(RackModel.name))
        .where(RackModel.id.in_([row.id for row in models]))
        .order_by(func.lower(RackDevice.name), RackDevice.id)
    )
    return [(device, model_id) for device, model_id in rows]


def _ports_of(db: Session, ids: Collection[int]) -> dict[int, tuple[str, str, int]]:
    """Gerät → Anschlüsse in Worten, ihre Bauart und die Zahl der Kabel daran"""
    rows = db.execute(
        select(
            RackPortGroup.device_id,
            RackPortGroup.kind,
            RackPortGroup.prefix,
            RackPortGroup.side,
            RackPortGroup.flow,
            RackPortGroup.plug,
            func.count(RackPort.id),
            func.count(func.coalesce(RackPort.cable_id, RackPort.panel_port_id)),
        )
        .join(RackPort, RackPort.group_id == RackPortGroup.id)
        .where(RackPortGroup.device_id.in_(ids))
        .group_by(RackPortGroup.id)
        .order_by(RackPortGroup.device_id, RackPortGroup.sort, RackPortGroup.id)
    ).all()
    groups: dict[int, list[dict[str, Any]]] = {}
    cables: dict[int, int] = {}
    for device_id, kind, prefix, side, flow, plug, count, used in rows:
        groups.setdefault(device_id, []).append(
            {
                "kind": kind,
                "prefix": prefix,
                "side": side,
                "flow": flow,
                "plug": plug,
                "count": count,
            }
        )
        cables[device_id] = cables.get(device_id, 0) + used
    return {
        device_id: (
            summary([(item["kind"], item["prefix"], item["count"], "") for item in items]),
            build_key(items),
            cables[device_id],
        )
        for device_id, items in groups.items()
    }


@router.post("/modelle/zusammenlegen/vorschau")
def merge_preview(body: PreviewIn, user: Admin, db: DbDep) -> PreviewOut:
    """Welche Geräte betroffen sind und welche Anschlüsse sie behalten"""
    models = _chosen(db, body.ids)
    devices = _wearing(db, models)
    ports = _ports_of(db, [row.id for row, _ in devices])
    found: dict[int, list[DevicePreview]] = {row.id: [] for row in models}
    for row, model_id in devices:
        text, build, cables = ports.get(row.id, ("", "", 0))
        found[model_id].append(
            DevicePreview(
                id=row.id,
                name=row.name,
                place=place_text(db, row),
                area=area_name(db, row.area_id),
                ports_text=text,
                build=build,
                cables=cables,
            )
        )
    return PreviewOut(devices=found)


class MergeIn(BaseModel):
    # Das Modell, das bleibt, und die übrigen
    keep: DbId
    ids: list[DbId] = Field(min_length=1, max_length=MODELS_MAX)
    name: str = Field(min_length=1, max_length=80)
    # Von welchem Modell die Fotos kommen; None: vom bleibenden
    photos_from: DbId | None = None

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        text = plain_text(value, 80)
        if not text:
            raise ValueError("Bitte einen Namen eintragen.")
        return text


def _chosen(db: Session, ids: Iterable[int]) -> list[RackModel]:
    wanted = list(dict.fromkeys(ids))
    rows = {row.id: row for row in db.scalars(select(RackModel).where(RackModel.id.in_(wanted)))}
    if len(rows) < len(wanted):
        raise conflict("Eins der Modelle gibt es nicht mehr. Lade die Seite neu.")
    return [rows[model_id] for model_id in wanted]


def _check(db: Session, keep: RackModel, others: list[RackModel], name: str) -> None:
    for row in others:
        if (row.kind, row.passive) != (keep.kind, keep.passive):
            raise invalid(f"„{row.name}“ ist eine andere Art als „{keep.name}“.")
        if row.units != keep.units:
            raise invalid(f"„{row.name}“ ist nicht so hoch wie „{keep.name}“.")
    here = {keep.id, *(row.id for row in others)}
    taken = select(RackModel.id).where(
        func.lower(RackModel.name) == func.lower(name), RackModel.id.not_in(here)
    )
    former = select(RackModelName.id).where(
        func.lower(RackModelName.name) == func.lower(name), RackModelName.model_id.not_in(here)
    )
    if db.scalar(taken.limit(1)) is not None or db.scalar(former.limit(1)) is not None:
        raise conflict(MODEL_TAKEN)


def _copy_photo(source: Any, target: Any) -> None:
    for field in ("side", "content_type", "data", "etag", "width", "height", "layout"):
        setattr(target, field, getattr(source, field))


def _photos(db: Session, model_id: int) -> list[RackModelPhoto]:
    return list(db.scalars(select(RackModelPhoto).where(RackModelPhoto.model_id == model_id)))


def _take_photos(db: Session, keep: RackModel, source: RackModel) -> bool:
    """Fotos eines anderen Modells übernehmen; die eigenen gehen dabei verloren"""
    found = _photos(db, source.id)
    if source.id == keep.id or not found:
        return False
    db.execute(delete(RackModelPhoto).where(RackModelPhoto.model_id == keep.id))
    for photo in found:
        copy = RackModelPhoto(model_id=keep.id)
        _copy_photo(photo, copy)
        db.add(copy)
    return True


def _remember(db: Session, keep: RackModel, row: RackModel, devices: list[int], name: str) -> None:
    """Alles, was zum Trennen nötig ist, und die Namen, die das Modell selbst schon gesammelt hat"""
    former = RackModelName(
        model_id=keep.id,
        name=row.name,
        merged_as=name,
        kind=row.kind,
        passive=row.passive,
        units=row.units,
        half_depth=row.half_depth,
        ports=row.ports,
        inventory_model_id=row.inventory_model_id,
        devices=devices,
    )
    db.add(former)
    db.flush()
    for photo in _photos(db, row.id):
        copy = RackModelNamePhoto(name_id=former.id)
        _copy_photo(photo, copy)
        db.add(copy)
    for older in db.scalars(select(RackModelName).where(RackModelName.model_id == row.id)):
        older.model_id = keep.id
        if older.part_of_id is None:
            older.part_of_id = former.id
    # Vor dem Löschen: Sonst nähme das Modell seine früheren Namen mit
    db.flush()
    db.delete(row)
    db.flush()


def _forget_moved(db: Session, models: list[RackModel], worn: dict[int, int]) -> None:
    """Ein Gerät, das inzwischen ein anderes dieser Modelle hat, kommt beim Trennen zu diesem
    zurück und nicht zu seinem ersten."""
    ids = [row.id for row in models]
    for former in db.scalars(select(RackModelName).where(RackModelName.model_id.in_(ids))):
        former.devices = [
            key for key in former.devices if worn.get(key, former.model_id) == former.model_id
        ]


def _rename_devices(db: Session, user: CurrentUser, rows: list[RackDevice], name: str) -> list[str]:
    lines = []
    for row in rows:
        if row.model == name:
            continue
        before = {"Modell": row.model}
        lines.append(f"{row.id}: {row.name} (vorher {row.model})")
        row.model = name
        # Gehörte zum alten Modell; die Anschlüsse bleiben beim Zusammenlegen, wie sie sind
        row.ports_outdated = False
        touch(row, user)
        log(db, user, row, before, {"Modell": name})
    return lines


def _audit(
    db: Session,
    user: CurrentUser,
    request: Request,
    action: str,
    model_id: int,
    details: dict[str, object],
    lines: list[str],
) -> None:
    parts = [lines[start : start + LINES] for start in range(0, len(lines), LINES)] or [[]]
    for number, part in enumerate(parts, start=1):
        more = {"geraete": len(lines), "teil": f"{number} von {len(parts)}", "liste": part}
        values = {**details, **more}
        audit(db, user, request_ip(request), action, "rack_modell", model_id, values)


@router.post("/modelle/zusammenlegen")
def merge_models(request: Request, body: MergeIn, user: Admin, db: DbDep) -> dict[str, int]:
    lock_racks(db)
    keep, *others = _chosen(db, [body.keep, *body.ids])
    if not others:
        raise invalid("Wähl mindestens zwei Modelle.")
    _check(db, keep, others, body.name)
    source = next((row for row in (keep, *others) if row.id == (body.photos_from or keep.id)), None)
    if source is None:
        raise invalid("Die Fotos kommen von einem Modell, das nicht dabei ist.")
    models = [keep, *others]
    names = [f"{row.id}: {row.name}" for row in models]
    devices = _wearing(db, models)
    worn = {device.id: model_id for device, model_id in devices}
    _forget_moved(db, models, worn)
    replaced = source.id != keep.id and bool(_photos(db, keep.id))
    photos = _take_photos(db, keep, source)
    old_name = keep.name
    for row in others:
        mine = [key for key, model_id in worn.items() if model_id == row.id]
        _remember(db, keep, row, mine, body.name)
    if body.name.lower() != old_name.lower():
        db.add(RackModelName(model_id=keep.id, name=old_name, merged_as=body.name))
    keep.name = body.name
    db.flush()
    lines = _rename_devices(db, user, [device for device, _ in devices], body.name)
    details: dict[str, object] = {
        "name": body.name,
        "aus": names,
        **({"fotos_von": source.name, "fotos_ersetzt": replaced} if photos else {}),
    }
    _audit(db, user, request, "rack_modell.zusammengelegt", keep.id, details, lines)
    db.commit()
    return {"id": keep.id, "devices": len(lines)}


def _family(db: Session, former: RackModelName) -> list[RackModelName]:
    """Namen, die das Modell mitgebracht hat, auch über mehrere Stufen"""
    rows = db.scalars(select(RackModelName).where(RackModelName.model_id == former.model_id)).all()
    out, wanted = [], {former.id}
    while found := [row for row in rows if row.part_of_id in wanted and row not in out]:
        out += found
        wanted = {row.id for row in found}
    return out


def _restore(db: Session, former: RackModelName) -> RackModel:
    taken = former.inventory_model_id is not None and db.scalar(
        select(RackModel.id).where(RackModel.inventory_model_id == former.inventory_model_id)
    )
    row = RackModel(
        name=former.name,
        kind=former.kind,
        passive=former.passive,
        units=former.units,
        half_depth=former.half_depth,
        ports=former.ports,
        # Hat das Modell im IT-Bestand inzwischen ein anderes Rack-Modell, bleibt es dort
        inventory_model_id=None if taken else former.inventory_model_id,
    )
    db.add(row)
    db.flush()
    for photo in db.scalars(
        select(RackModelNamePhoto).where(RackModelNamePhoto.name_id == former.id)
    ):
        copy = RackModelPhoto(model_id=row.id)
        _copy_photo(photo, copy)
        db.add(copy)
    return row


@router.post("/modelle/{model_id}/trennen/{name_id}")
def split_model(
    request: Request, model_id: DbId, name_id: DbId, user: Admin, db: DbDep
) -> dict[str, int]:
    """Bringt ein altes Modell zurück. Geräte, die inzwischen ein anderes Modell haben, bleiben."""
    keep = _model(db, model_id)
    former = db.get(RackModelName, name_id)
    if former is None or former.model_id != keep.id or former.kind is None:
        raise HTTPException(status_code=404, detail="Dieses Modell ist hier nicht mehr dabei.")
    if db.scalar(select(RackModel.id).where(func.lower(RackModel.name) == func.lower(former.name))):
        raise conflict(f"„{former.name}“ heißt inzwischen ein anderes Modell. Benenne es erst um.")
    current = worn_names(db)[keep.id]
    devices = [
        row
        for row in db.scalars(select(RackDevice).where(RackDevice.id.in_(former.devices)))
        if row.model.lower() in current
    ]
    row = _restore(db, former)
    for older in _family(db, former):
        older.model_id = row.id
        if older.part_of_id == former.id:
            older.part_of_id = None
    db.flush()
    db.delete(former)
    db.flush()
    lines = _rename_devices(db, user, devices, row.name)
    details: dict[str, object] = {"name": row.name, "aus": keep.name}
    _audit(db, user, request, "rack_modell.getrennt", row.id, details, lines)
    db.commit()
    return {"id": row.id, "devices": len(lines)}
