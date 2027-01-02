"""Modelle mit Anschlüssen (Vorlagen) und eigene Felder der Geräte.

Modelle legt an, wer Geräte pflegt; ändern und löschen kann sie nur, wer verwaltet, weil alle
Bereiche dieselben nutzen. Eigene Felder pflegt nur, wer verwaltet.
"""

import re
import unicodedata
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import InventoryMaker, InventoryModel
from werkbank.modules.network.responsible import Ref
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.activity import CHOICE, Rule, rule_of
from werkbank.modules.racks.common import (
    DbId,
    HalfUnits,
    Reader,
    audit,
    conflict,
    invalid,
    lock_racks,
    maintainer,
    may_care,
    rack_access,
    refs,
    request_ip,
)
from werkbank.modules.racks.model_change import followers, mark_outdated
from werkbank.modules.racks.model_names import build_key, former_names, worn_names
from werkbank.modules.racks.models import KINDS, RackDevice, RackField, RackModel, RackModelName
from werkbank.modules.racks.photo_view import PhotosOut, photos_of_models
from werkbank.modules.racks.port_vlans import HISTORY_ORIGIN, HISTORY_PREFIX
from werkbank.modules.racks.ports import GROUPS_MAX, PortGroupIn, check_groups, model_summary
from werkbank.modules.racks.roles import RoleOut, may_create_roles, may_rename_roles, roles_out

router = APIRouter(prefix="/api/racks")
Admin = Annotated[CurrentUser, Depends(require_roles(Role.RACKS_ADMIN))]
Kind = Literal[
    "server",
    "switch",
    "router",
    "firewall",
    "speicher",
    "usv",
    "leiste",
    "patchfeld",
    "kassettenrahmen",
    "kabelfuehrung",
    "fachboden",
    "blende",
    "sonstiges",
]
FIELDS_MAX = 40
# Zugangsdaten gehören in den Passwort-Tresor; das Feld gäbe es sonst für alle, die lesen
SECRET = re.compile(
    r"passw|kennwort|passphrase|\bpin\b|\bpuk\b|secret|geheim|token|community|api.?key|"
    r"schlüssel|zugang|\bpwd?\d*\b|\bpsk\b|\bkey\b|\blogin\b|\bcode\b",
    re.IGNORECASE,
)


class KindOut(BaseModel):
    key: str
    name: str
    # Aktiv oder passiv: fest, aus den Anschlüssen oder zur Wahl
    rule: Rule


def kinds_out() -> list[KindOut]:
    return [KindOut(key=key, name=name, rule=rule_of(key)) for key, name in KINDS.items()]


class FormerOut(BaseModel):
    """Modell, das in diesem aufgegangen ist und sich wieder trennen lässt"""

    id: int
    name: str
    ports_text: str
    devices: int


class ModelOut(BaseModel):
    id: int
    name: str
    kind: str
    kind_text: str
    # Gewählt bei „Sonstiges“; Vorgabe für neue Geräte
    passive: bool
    units: float
    half_depth: bool
    ports: list[PortGroupIn]
    ports_text: str
    # Modell im IT-Bestand („Hersteller Modell“)
    inventory_model: Ref | None
    photos: PhotosOut
    # Gleich bei gleicher Zahl, Art und Seite der Anschlüsse
    build: str
    # Geräte, die seinen Namen tragen
    devices: int
    former: list[FormerOut]
    # Alle früheren Namen (klein geschrieben), auch vom Umbenennen: Geräte können sie noch tragen
    old_names: list[str]


class FieldOut(BaseModel):
    id: int
    name: str
    type: str
    kinds: list[str]
    # Geräte, bei denen etwas eingetragen ist
    used: int


class CatalogOut(BaseModel):
    models: list[ModelOut]
    fields: list[FieldOut]
    kinds: list[KindOut]
    inventory_models: list[Ref]
    # Rollen der Geräte, eine Liste für alle Bereiche
    roles: list[RoleOut]
    can_create_roles: bool
    # Bereiche zur Wahl beim Anlegen einer Rolle; leer, wenn sie keinem gehören soll
    role_areas: list[Ref]
    can_create: bool
    can_manage: bool


def _inventory_models(db: Session) -> dict[int, str]:
    return {
        model_id: f"{maker} {name}"
        for model_id, name, maker in db.execute(
            select(InventoryModel.id, InventoryModel.name, InventoryMaker.name)
            .join(InventoryMaker, InventoryMaker.id == InventoryModel.maker_id)
            .order_by(func.lower(InventoryMaker.name), func.lower(InventoryModel.name))
        ).all()
    }


def fields_for(db: Session, kind: str | None = None) -> list[RackField]:
    rows = db.scalars(select(RackField).order_by(func.lower(RackField.name)))
    return [row for row in rows if kind is None or kind in row.kinds]


def _devices_per_model(db: Session) -> dict[int, int]:
    # Kleinschreibung nur in der Datenbank: Python schreibt manche Buchstaben anders klein
    rows = db.execute(
        select(RackModel.id, func.count(RackDevice.id))
        .join(RackDevice, func.lower(RackDevice.model) == func.lower(RackModel.name))
        .group_by(RackModel.id)
    )
    return {model_id: count for model_id, count in rows}


def _former(db: Session) -> dict[int, list[FormerOut]]:
    out: dict[int, list[FormerOut]] = {}
    names = worn_names(db)
    models = {
        device_id: name.lower()
        for device_id, name in db.execute(select(RackDevice.id, RackDevice.model)).all()
    }
    for row in db.scalars(
        select(RackModelName)
        .where(RackModelName.kind.is_not(None))
        .order_by(func.lower(RackModelName.name), RackModelName.id)
    ):
        out.setdefault(row.model_id, []).append(
            FormerOut(
                id=row.id,
                name=row.name,
                ports_text=model_summary(row.ports),
                # Nur, wer beim Trennen auch zurückkommt
                devices=sum(
                    models.get(key) in names.get(row.model_id, set()) for key in row.devices
                ),
            )
        )
    return out


@router.get("/modelle")
def catalog(user: Reader, db: DbDep) -> CatalogOut:
    names = _inventory_models(db)
    access = rack_access(db, user)
    used: dict[str, int] = {}
    for values in db.scalars(select(RackDevice.fields)):
        for key, value in (values or {}).items():
            used[key] = used.get(key, 0) + bool(value)
    rows = db.scalars(select(RackModel).order_by(func.lower(RackModel.name))).all()
    photos = photos_of_models(db, {row.id: row.ports for row in rows})
    devices, former = _devices_per_model(db), _former(db)
    old_names: dict[str, list[str]] = {}
    for old, name in former_names(db).items():
        old_names.setdefault(name, []).append(old)
    return CatalogOut(
        models=[
            ModelOut(
                id=row.id,
                name=row.name,
                kind=row.kind,
                kind_text=KINDS.get(row.kind, row.kind),
                passive=row.passive,
                units=row.units,
                half_depth=row.half_depth,
                ports=[PortGroupIn(**item) for item in row.ports],
                ports_text=model_summary(row.ports),
                inventory_model=Ref(
                    id=row.inventory_model_id, name=names.get(row.inventory_model_id, "")
                )
                if row.inventory_model_id is not None
                else None,
                photos=photos.get(row.id, PhotosOut()),
                build=build_key(row.ports),
                devices=devices.get(row.id, 0),
                former=former.get(row.id, []),
                old_names=old_names.get(row.name, []),
            )
            for row in rows
        ],
        fields=[
            FieldOut(
                id=row.id,
                name=row.name,
                type=row.type,
                kinds=row.kinds,
                used=used.get(str(row.id), 0),
            )
            for row in fields_for(db)
        ],
        kinds=kinds_out(),
        inventory_models=refs(names),
        roles=roles_out(db, user, access),
        can_create_roles=may_create_roles(user, access),
        role_areas=refs({} if may_rename_roles(user, access) else access.choices()),
        can_create=access.any,
        can_manage=access.admin,
    )


class ModelIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    kind: Kind
    # Nur bei „Sonstiges“; None (vor dem Update geöffnete Seite): bleibt
    passive: bool | None = None
    units: HalfUnits = 1
    half_depth: bool = False
    ports: list[PortGroupIn] = Field(default_factory=list, max_length=GROUPS_MAX)
    inventory_model_id: DbId | None = None

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        text = plain_text(value, 80)
        if not text:
            raise ValueError("Bitte einen Namen eintragen.")
        return text


MODEL_TAKEN = "Ein Modell mit diesem Namen gibt es schon."


def fill_model(db: Session, row: RackModel, body: ModelIn) -> None:
    """Werte prüfen und setzen; Name und Modell im Bestand bleiben eindeutig."""
    check_groups(body.ports, body.kind)
    other = db.scalars(
        select(RackModel.id).where(
            func.lower(RackModel.name) == func.lower(body.name), RackModel.id != (row.id or 0)
        )
    ).first()
    if other is not None:
        raise conflict(MODEL_TAKEN)
    # Unter einem früheren Namen findet der Import das zusammengelegte Modell
    owner = db.scalars(
        select(RackModel.name)
        .join(RackModelName, RackModelName.model_id == RackModel.id)
        .where(
            func.lower(RackModelName.name) == func.lower(body.name), RackModel.id != (row.id or 0)
        )
    ).first()
    if owner is not None and (row.name or "").lower() != body.name.lower():
        raise conflict(f"Ein Modell mit diesem Namen ist in „{owner}“ aufgegangen. Trenn es dort.")
    if body.inventory_model_id is not None:
        if db.get(InventoryModel, body.inventory_model_id) is None:
            raise invalid("Dieses Modell gibt es im IT-Bestand nicht.")
        taken = db.scalars(
            select(RackModel.name).where(
                RackModel.inventory_model_id == body.inventory_model_id,
                RackModel.id != (row.id or 0),
            )
        ).first()
        if taken is not None:
            raise conflict(f"Dieses Modell aus dem IT-Bestand gehört schon zu „{taken}“.")
    row.name = body.name
    if body.kind != CHOICE:
        row.passive = False
    elif body.passive is not None or row.kind != CHOICE:
        row.passive = bool(body.passive)
    row.kind = body.kind
    row.units = body.units
    row.half_depth = body.half_depth
    row.ports = [item.model_dump(exclude={"id"}) for item in body.ports]
    row.inventory_model_id = body.inventory_model_id
    db.add(row)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise conflict(MODEL_TAKEN) from None


def new_model(db: Session, user: CurrentUser, ip: str | None, body: ModelIn) -> RackModel:
    """Legt ein Modell an, ohne Commit. `lock_racks` hält der Aufrufer."""
    row = RackModel()
    fill_model(db, row, body)
    audit(db, user, ip, "rack_modell.angelegt", "rack_modell", row.id, model_audit(row))
    return row


def model_audit(row: RackModel) -> dict[str, object]:
    ports = model_summary(row.ports)
    return {
        "name": row.name,
        "art": row.kind,
        **({"passiv": row.passive} if row.kind == CHOICE else {}),
        "hoehe": row.units,
        "anschluesse": ports,
    }


@router.post("/modelle")
def create_model(request: Request, body: ModelIn, user: Reader, db: DbDep) -> dict[str, int]:
    maintainer(db, user)
    lock_racks(db)
    row = new_model(db, user, request_ip(request), body)
    db.commit()
    return {"id": row.id}


def _model(db: Session, model_id: int) -> RackModel:
    lock_racks(db)
    row = db.get(RackModel, model_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Dieses Modell gibt es nicht.")
    return row


def _keep_plugs(row: RackModel, ports: list[PortGroupIn]) -> None:
    """Eine vor dem Update geöffnete Seite schickt keine Steckerform: Sie bleibt, solange Art und
    Richtung noch dazu passen. Wer sie wegnimmt, schickt sie leer."""
    known = {item["prefix"].lower(): item for item in row.ports}
    for group in ports:
        old = known.get(group.prefix.lower(), {})
        same = (group.kind, group.flow or "") == (old.get("kind"), old.get("flow") or "")
        if group.plug is None and same:
            group.plug = old.get("plug")


@router.put("/modelle/{model_id}")
def update_model(
    request: Request, model_id: DbId, body: ModelIn, user: Admin, db: DbDep
) -> dict[str, int]:
    row = _model(db, model_id)
    before = model_audit(row)
    _keep_plugs(row, body.ports)
    ports = row.ports
    # Umbenannt gehören die Geräte nicht mehr dazu: Sie kennen nur den Namen
    same = followers(db, row) if row.name.lower() == body.name.lower() else []
    fill_model(db, row, body)
    if row.ports != ports:
        mark_outdated(db, row, same)
    details = {"vorher": before, "nachher": model_audit(row)}
    audit(db, user, request_ip(request), "rack_modell.geaendert", "rack_modell", row.id, details)
    # Wie viele Geräte die Person jetzt anpassen kann
    access = rack_access(db, user)
    count = sum(item.ports_outdated and may_care(access, item) for item in same)
    db.commit()
    return {"id": row.id, "outdated": count if row.ports != ports else 0}


@router.delete("/modelle/{model_id}")
def delete_model(request: Request, model_id: DbId, user: Admin, db: DbDep) -> dict[str, bool]:
    row = _model(db, model_id)
    details = model_audit(row)
    merged = select(RackModelName.name).where(
        RackModelName.model_id == row.id, RackModelName.kind.is_not(None)
    )
    if former := list(db.scalars(merged.order_by(RackModelName.id))):
        details["zusammengelegt_aus"] = former
    audit(db, user, request_ip(request), "rack_modell.geloescht", "rack_modell", row.id, details)
    db.delete(row)
    db.commit()
    return {"deleted": True}


# --- Eigene Felder ----------------------------------------------------------------------------


class FieldIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    type: Literal["text", "datum"] = "text"
    kinds: list[Kind] = Field(min_length=1, max_length=len(KINDS))

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        text = plain_text(value, 60)
        if not text:
            raise ValueError("Bitte einen Namen eintragen.")
        return text


FIELD_TAKEN = "Ein Feld mit diesem Namen gibt es schon."


def _looks_secret(name: str) -> bool:
    """Hilfe gegen Versehen, kein Schutz. Unsichtbare Zeichen sind hier schon Leerzeichen."""
    text = unicodedata.normalize("NFKC", name)
    return bool(SECRET.search(text) or SECRET.search(text.replace(" ", "")))


def _fill_field(db: Session, row: RackField, body: FieldIn) -> None:
    if _looks_secret(body.name):
        raise invalid("Zugangsdaten gehören in den Passwort-Tresor, nicht ans Gerät.")
    if body.name.lower().startswith(HISTORY_PREFIX.lower()):
        # Im Verlauf wäre es sonst nicht von den VLANs der Anschlüsse zu unterscheiden
        raise invalid(f"Mit „{HISTORY_PREFIX.strip()}“ darf der Name nicht anfangen.")
    if body.name.lower() == HISTORY_ORIGIN.lower():
        raise invalid(f"„{HISTORY_ORIGIN}“ steht im Verlauf schon für etwas anderes.")
    other = db.scalars(
        select(RackField.id).where(
            func.lower(RackField.name) == body.name.lower(), RackField.id != (row.id or 0)
        )
    ).first()
    if other is not None:
        raise conflict(FIELD_TAKEN)
    row.name = body.name
    row.type = body.type
    row.kinds = [key for key in KINDS if key in body.kinds]
    db.add(row)
    try:
        db.flush()
    except IntegrityError:
        # Seltene Buchstaben schreibt die Datenbank anders klein als Python
        db.rollback()
        raise conflict(FIELD_TAKEN) from None


def _field_audit(row: RackField) -> dict[str, object]:
    return {"name": row.name, "typ": row.type, "arten": row.kinds}


@router.post("/felder")
def create_field(request: Request, body: FieldIn, user: Admin, db: DbDep) -> dict[str, int]:
    lock_racks(db)
    if (db.scalar(select(func.count()).select_from(RackField)) or 0) >= FIELDS_MAX:
        raise conflict(f"Es gibt schon {FIELDS_MAX} eigene Felder.")
    row = RackField()
    _fill_field(db, row, body)
    details = _field_audit(row)
    audit(db, user, request_ip(request), "rack_feld.angelegt", "rack_feld", row.id, details)
    db.commit()
    return {"id": row.id}


def _field(db: Session, field_id: int) -> RackField:
    lock_racks(db)
    row = db.get(RackField, field_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Dieses Feld gibt es nicht.")
    return row


def _devices_with(db: Session, field_id: int) -> list[RackDevice]:
    return list(db.scalars(select(RackDevice).where(RackDevice.fields.has_key(str(field_id)))))


@router.put("/felder/{field_id}")
def update_field(
    request: Request, field_id: DbId, body: FieldIn, user: Admin, db: DbDep
) -> dict[str, int]:
    row = _field(db, field_id)
    if body.type != row.type and _devices_with(db, row.id):
        raise conflict("Im Feld ist schon etwas eingetragen; Text oder Datum bleibt deshalb so.")
    before = _field_audit(row)
    _fill_field(db, row, body)
    details = {"vorher": before, "nachher": _field_audit(row)}
    audit(db, user, request_ip(request), "rack_feld.geaendert", "rack_feld", row.id, details)
    db.commit()
    return {"id": row.id}


@router.delete("/felder/{field_id}")
def delete_field(request: Request, field_id: DbId, user: Admin, db: DbDep) -> dict[str, bool]:
    """Mit dem Feld verschwinden seine Werte an den Geräten."""
    row = _field(db, field_id)
    devices = _devices_with(db, row.id)
    for device in devices:
        device.fields = {key: value for key, value in device.fields.items() if key != str(row.id)}
    details = {**_field_audit(row), "geraete": len(devices)}
    audit(db, user, request_ip(request), "rack_feld.geloescht", "rack_feld", row.id, details)
    db.delete(row)
    db.commit()
    return {"deleted": True}
