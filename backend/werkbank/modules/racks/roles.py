"""Rolle eines Rack-Geräts: seine Aufgabe im Netz, z. B. „Core-Switch“ oder „Backup-Server“.

Freiwillig und eine reine Angabe, mit Zugriffsrechten hat sie nichts zu tun. Alle Bereiche teilen
sich eine Liste. Anlegen darf, wer einen Bereich pflegt; die Rolle merkt sich ihn. Bei solchen
eigenen Rollen darf der Bereich die Farbe ändern und sie löschen, solange kein Gerät sie trägt.
Umbenennen wirkt auf die Geräte aller und auf die Übernahme aus NetBox (dort zählt der Name), darum
nur „Racks & Kabel: Verwalten“ und „Bestand: Bearbeiten“; sie ändern und löschen auch Rollen anderer
(dort auch in den Stammdaten, inventory/api.py).
"""

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.palette import PaletteColor
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import InventoryRackRole
from werkbank.modules.inventory.personnel_list import KEEP
from werkbank.modules.inventory.rack_roles import (
    NAME_MAX,
    change_role,
    clean_role_name,
    free_role_color,
    rack_role_free,
)
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.network.responsible import Ref
from werkbank.modules.racks.common import (
    DbId,
    Reader,
    area_name,
    audit,
    check_area,
    conflict,
    forbidden,
    invalid,
    lock_racks,
    rack_access,
    request_ip,
)
from werkbank.modules.racks.models import RackDevice

router = APIRouter(prefix="/api/racks/rollen")


class RoleRef(Ref):
    color: str


def role_refs(db: Session) -> dict[int, RoleRef]:
    """Alle Rollen, nach Name."""
    rows = db.scalars(
        select(InventoryRackRole).order_by(func.lower(InventoryRackRole.name), InventoryRackRole.id)
    )
    return {row.id: RoleRef(id=row.id, name=row.name, color=row.color) for row in rows}


def role_name(db: Session, role_id: int | None) -> str:
    row = db.get(InventoryRackRole, role_id) if role_id is not None else None
    return row.name if row else ""


def check_role(db: Session, role_id: int | None) -> None:
    # Festhalten, damit die Rolle nicht gleichzeitig gelöscht wird
    if role_id is not None and db.get(InventoryRackRole, role_id, with_for_update=KEEP) is None:
        raise invalid("Diese Rolle gibt es nicht mehr.")


# --- Pflege durch die Bereiche ----------------------------------------------------------------


class RoleOut(RoleRef):
    # Geräte mit dieser Rolle
    used: int
    # Bereich, der sie angelegt hat; None: über „Verwalten“ oder die Stammdaten
    area: Ref | None
    can_rename: bool
    # Farbe ändern und löschen; verwendete lassen sich trotzdem nicht löschen
    can_edit: bool


def may_rename_roles(user: CurrentUser, access: NetAccess) -> bool:
    return access.admin or user.has_any_role(Role.INVENTORY_EDITOR)


def _may_edit(user: CurrentUser, access: NetAccess, area_id: int | None) -> bool:
    return may_rename_roles(user, access) or (access.any and access.may_edit(area_id))


def may_create_roles(user: CurrentUser, access: NetAccess) -> bool:
    return access.any or may_rename_roles(user, access)


def _used(db: Session) -> dict[int | None, int]:
    """Rolle → Zahl der Geräte."""
    return {
        role_id: int(count)
        for role_id, count in db.execute(
            select(RackDevice.role_id, func.count()).group_by(RackDevice.role_id)
        ).all()
    }


def roles_out(db: Session, user: CurrentUser, access: NetAccess) -> list[RoleOut]:
    used = _used(db)
    can_rename = may_rename_roles(user, access)
    rows = db.scalars(
        select(InventoryRackRole).order_by(func.lower(InventoryRackRole.name), InventoryRackRole.id)
    )
    return [
        RoleOut(
            id=row.id,
            name=row.name,
            color=row.color,
            used=used.get(row.id, 0),
            area=Ref(id=row.area_id, name=access.areas[row.area_id])
            if row.area_id in access.areas
            else None,
            can_rename=can_rename,
            can_edit=_may_edit(user, access, row.area_id),
        )
        for row in rows
    ]


class RoleIn(BaseModel):
    name: str = Field(min_length=1, max_length=NAME_MAX)

    _clean = field_validator("name")(clean_role_name)


class RoleNew(RoleIn):
    # Ohne Angabe die am seltensten genutzte
    color: PaletteColor | None = None
    # Pflicht für alle, die nur Bereiche pflegen, sobald es welche gibt
    area_id: DbId | None = None


class RoleChange(BaseModel):
    # Weglassen heißt unverändert: Ein Bereich schickt nur die Farbe
    name: str | None = Field(default=None, min_length=1, max_length=NAME_MAX)
    color: PaletteColor | None = None

    @field_validator("name")
    @classmethod
    def _clean(cls, value: str | None) -> str | None:
        return None if value is None else clean_role_name(value)


def new_role(
    db: Session,
    request: Request,
    user: CurrentUser,
    name: str,
    area_id: int | None,
    color: PaletteColor | None = None,
) -> int:
    """Rolle anlegen (ohne Commit), nach `lock_racks`. Mit „Verwalten“ gehört sie keinem Bereich."""
    access = rack_access(db, user)
    if not may_create_roles(user, access):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")
    if may_rename_roles(user, access):
        area_id = None
    else:
        check_area(db, access, area_id)
    rack_role_free(db, name, None)
    row = InventoryRackRole(name=name, area_id=area_id, color=color or free_role_color(db))
    db.add(row)
    db.flush()
    details = {"name": row.name, "farbe": row.color, "bereich": area_name(db, area_id)}
    audit(db, user, request_ip(request), "rack_rolle.angelegt", "rackrolle", row.id, details)
    return row.id


@router.post("")
def create_role(request: Request, body: RoleNew, user: Reader, db: DbDep) -> dict[str, int]:
    if not may_create_roles(user, rack_access(db, user)):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")
    lock_racks(db)
    role_id = new_role(db, request, user, body.name, body.area_id, body.color)
    db.commit()
    return {"id": role_id}


def _role(db: Session, role_id: int) -> InventoryRackRole:
    """Rolle zum Ändern, gesperrt gegen gleichzeitiges Zuordnen."""
    lock_racks(db)
    row = db.get(InventoryRackRole, role_id, with_for_update=True)
    if row is None:
        raise HTTPException(status_code=404, detail="Diese Rolle gibt es nicht mehr.")
    return row


@router.put("/{role_id}")
def update_role(
    request: Request, role_id: DbId, body: RoleChange, user: Reader, db: DbDep
) -> dict[str, int]:
    if not may_create_roles(user, rack_access(db, user)):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")
    row = _role(db, role_id)
    # Erst nach dem Warten auf die Sperre: Die Freigabe kann inzwischen entzogen sein
    access = rack_access(db, user)
    if not _may_edit(user, access, row.area_id):
        raise forbidden("Die Rolle")
    if body.name is not None and not may_rename_roles(user, access):
        raise HTTPException(status_code=403, detail="Umbenennen darfst du die Rolle nicht.")
    if body.name is not None:
        rack_role_free(db, body.name, row.id)
    details = change_role(row, body.name or row.name, body.color)
    if details:
        audit(db, user, request_ip(request), "rack_rolle.geaendert", "rackrolle", row.id, details)
    db.commit()
    return {"id": row.id}


@router.delete("/{role_id}")
def delete_role(request: Request, role_id: DbId, user: Reader, db: DbDep) -> dict[str, bool]:
    if not may_create_roles(user, rack_access(db, user)):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")
    row = _role(db, role_id)
    # Erst nach dem Warten auf die Sperre: Die Freigabe kann inzwischen entzogen sein
    access = rack_access(db, user)
    if not _may_edit(user, access, row.area_id):
        raise forbidden("Die Rolle")
    if _used(db).get(row.id):
        raise conflict("Diese Rolle ist noch bei Geräten unter „Infrastruktur“ eingetragen.")
    details = {"name": row.name, "bereich": area_name(db, row.area_id)}
    audit(db, user, request_ip(request), "rack_rolle.geloescht", "rackrolle", row.id, details)
    db.delete(row)
    db.commit()
    return {"deleted": True}
