"""Bereiche der internen Netze und der Racks: wer was pflegt (spec.md, „Interne Netze“).

Lesen darf jede Person mit dem Recht „Netz“ alles; Bereiche regeln nur das Pflegen:

- `Netz.Admin` (Stufe „Verwalten“) pflegt alle Netze, auch die ohne Bereich, und die Bereiche.
- Eine Freigabe (Person oder Berechtigungsprofil) lässt ab `Netz.Reader` die Netze und Adressen
  dieses Bereichs pflegen. DNS und öffentliche IPs gehören nicht dazu.
- Solange es keinen einzigen Bereich gibt, pflegt `Netz.Editor` alle Netze.
- Ab dem ersten Bereich ist er Pflicht: Neues und Bearbeitetes gehört in einen Bereich. Ältere
  Einträge ohne Bereich bleiben, bis jemand sie bearbeitet.

Dieselben Bereiche und Freigaben gelten für Racks und Geräte darin, dort mit den Stufen des Rechts
„Racks & Kabel“ (racks/common.py).

Am Bereich kann eine Abteilung stehen. Sie ist nur eine Vorauswahl für neue Einträge in der
Oberfläche: Vorhandene ändern sich nicht mit, und Rechte entstehen daraus nicht.

Bereiche anlegen, ändern und löschen verlangt `Netz.Admin` mit frischer Anmeldung.
"""

import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import InstrumentedAttribute, Session

from werkbank.core.admin_settings import client_ip
from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, require_recent_login, require_roles
from werkbank.core.models import PermissionProfile, User, UserPermissionProfile
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.inventory.departments import DepartmentRef, department_refs
from werkbank.modules.network.ips import ID_MAX, MODULE, ItemId, lock_nets
from werkbank.modules.network.models import NetArea, NetAreaGrant, NetParent, NetSubnet, NetVlan
from werkbank.modules.network.responsible import Ref, check_department
from werkbank.modules.network.service import plain_text

router = APIRouter(prefix="/api/netz")
GRANTS_MAX = 200

AreaAdmin = Annotated[CurrentUser, Depends(require_roles(Role.NETZ_ADMIN))]
AreaWriter = Annotated[CurrentUser, Depends(require_recent_login(Role.NETZ_ADMIN))]


class OwnAreaRef(Ref):
    """Bereich zur Auswahl für neue Einträge, mit dem, was die Oberfläche daraus vorauswählt."""

    # Für mich freigegeben (selbst oder über ein Profil), nicht nur über „Verwalten“ wählbar
    member: bool
    # Am Bereich hinterlegte Abteilung
    department_id: int | None


@dataclass(frozen=True)
class NetAccess:
    """Was eine Person an den internen Netzen ändern darf."""

    admin: bool
    editor: bool
    # Bereich → Name (alle)
    areas: dict[int, str] = field(default_factory=dict)
    # freigegebene Bereiche
    own: frozenset[int] = frozenset()
    # Bereich → hinterlegte Abteilung (nur Bereiche mit einer)
    departments: dict[int, int] = field(default_factory=dict)

    @property
    def legacy(self) -> bool:
        """Noch keine Bereiche: `Netz.Editor` pflegt alle Netze."""
        return not self.areas

    def may_edit(self, area_id: int | None) -> bool:
        if self.admin:
            return True
        if self.legacy:
            return self.editor
        return area_id is not None and area_id in self.own

    def may_place(self, area_id: int | None) -> bool:
        """Darf die Person einen Eintrag dort ablegen? Ohne Bereich nur, solange es keinen gibt."""
        if area_id is None and not self.legacy:
            return False
        return self.may_edit(area_id)

    @property
    def any(self) -> bool:
        """Darf die Person überhaupt ein Netz pflegen (oder anlegen)?"""
        return self.admin or (self.editor if self.legacy else bool(self.own))

    def choices(self) -> dict[int, str]:
        """Bereiche, in die die Person ein Netz legen darf."""
        return {key: name for key, name in self.areas.items() if self.may_edit(key)}

    def own_areas(self, names: dict[int, str] | None = None) -> list[OwnAreaRef]:
        """Die wählbaren Bereiche (oder `names`) für die Masken."""
        return [
            OwnAreaRef(
                id=key,
                name=name,
                member=key in self.own,
                department_id=self.departments.get(key),
            )
            for key, name in (self.choices() if names is None else names).items()
        ]


def access_of(
    db: Session,
    user: CurrentUser,
    *,
    admin: Role = Role.NETZ_ADMIN,
    editor: Role = Role.NETZ_EDITOR,
) -> NetAccess:
    """Bereiche und Freigaben gelten für Netze und für Racks; die Stufen kommen je aus dem
    eigenen Recht (Vorgabe: „Netz“)."""
    rows = db.execute(
        select(NetArea.id, NetArea.name, NetArea.department_id).order_by(func.lower(NetArea.name))
    ).all()
    profiles = select(UserPermissionProfile.profile_id).where(
        UserPermissionProfile.user_id == user.user_id
    )
    own = db.scalars(
        select(NetAreaGrant.area_id).where(
            or_(NetAreaGrant.user_id == user.user_id, NetAreaGrant.profile_id.in_(profiles))
        )
    )
    return NetAccess(
        admin=user.has_any_role(admin),
        editor=user.has_any_role(editor),
        areas={area_id: name for area_id, name, _ in rows},
        own=frozenset(own),
        departments={area_id: dept for area_id, _, dept in rows if dept is not None},
    )


# --- Pflege der Bereiche ----------------------------------------------------------------------


class GrantOut(BaseModel):
    kind: Literal["person", "profil"]
    user_id: uuid.UUID | None
    oid: str | None
    profile_id: int | None
    name: str
    # Ohne „Netz“ oder „Racks & Kabel“ wirkt die Freigabe nicht (nur bei Personen geprüft)
    effective: bool


class AreaOut(BaseModel):
    id: int
    name: str
    note: str
    department: DepartmentRef | None
    subnets: int
    parents: int
    vlans: int
    racks: int
    # Rack-Geräte, auch nicht eingebaute
    devices: int
    access_points: int
    grants: list[GrantOut]
    updated_at: datetime


class PersonOut(BaseModel):
    id: uuid.UUID
    oid: str
    name: str


class ProfileOut(BaseModel):
    id: int
    name: str


class AreasOut(BaseModel):
    areas: list[AreaOut]
    # Netze ohne Bereich: pflegt nur, wer verwalten darf
    unassigned: int
    unassigned_parents: int
    unassigned_vlans: int
    unassigned_racks: int
    unassigned_devices: int
    people: list[PersonOut]
    profiles: list[ProfileOut]
    # Zur Auswahl als zuständige Abteilung
    departments: list[DepartmentRef]


# Rechte, mit denen eine Freigabe wirkt
AREA_ROLES = {
    role.value
    for role in (
        Role.NETZ_READER,
        Role.NETZ_EDITOR,
        Role.NETZ_ADMIN,
        Role.RACKS_READER,
        Role.RACKS_EDITOR,
        Role.RACKS_ADMIN,
    )
}


def _counts(db: Session, column: InstrumentedAttribute[int | None]) -> dict[int | None, int]:
    """Einträge je Bereich, ohne Bereich unter None."""
    return {
        area_id: int(count)
        for area_id, count in db.execute(select(column, func.count()).group_by(column)).all()
    }


def _overview(db: Session) -> AreasOut:
    from werkbank.modules.racks.models import Rack, RackDevice
    from werkbank.modules.racks.plan_models import PlanPlace

    subnets = _counts(db, NetSubnet.area_id)
    parents = _counts(db, NetParent.area_id)
    vlans = _counts(db, NetVlan.area_id)
    racks = _counts(db, Rack.area_id)
    devices = _counts(db, RackDevice.area_id)
    # Gemeinsam genutzte haben absichtlich keinen Bereich
    common = db.scalar(select(func.count()).where(RackDevice.shared)) or 0
    access_points = _counts(db, PlanPlace.area_id)
    users = {row.id: row for row in db.scalars(select(User).order_by(User.display_name))}
    profiles = {
        row.id: row.name
        for row in db.scalars(
            select(PermissionProfile).order_by(func.lower(PermissionProfile.name))
        )
    }
    departments = department_refs(db)
    grants: dict[int, list[GrantOut]] = {}
    for grant in db.scalars(select(NetAreaGrant)):
        person = users.get(grant.user_id) if grant.user_id else None
        grants.setdefault(grant.area_id, []).append(
            GrantOut(
                kind="person" if grant.user_id else "profil",
                user_id=grant.user_id,
                oid=person.entra_oid.lower() if person else None,
                profile_id=grant.profile_id,
                name=(person.display_name if person else profiles.get(grant.profile_id or 0))
                or "-",
                effective=person is None or bool(AREA_ROLES & set(person.permissions or [])),
            )
        )
    for items in grants.values():
        items.sort(key=lambda item: (item.kind != "profil", item.name.lower()))
    return AreasOut(
        areas=[
            AreaOut(
                id=area.id,
                name=area.name,
                note=area.note,
                department=departments.get(area.department_id or 0),
                subnets=subnets.get(area.id, 0),
                parents=parents.get(area.id, 0),
                vlans=vlans.get(area.id, 0),
                racks=racks.get(area.id, 0),
                devices=devices.get(area.id, 0),
                access_points=access_points.get(area.id, 0),
                grants=grants.get(area.id, []),
                updated_at=area.updated_at,
            )
            for area in db.scalars(select(NetArea).order_by(func.lower(NetArea.name)))
        ],
        unassigned=subnets.get(None, 0),
        unassigned_parents=parents.get(None, 0),
        unassigned_vlans=vlans.get(None, 0),
        unassigned_racks=racks.get(None, 0),
        unassigned_devices=devices.get(None, 0) - common,
        people=[
            PersonOut(id=row.id, oid=row.entra_oid.lower(), name=row.display_name)
            for row in users.values()
        ],
        profiles=[ProfileOut(id=pid, name=name) for pid, name in profiles.items()],
        departments=list(departments.values()),
    )


@router.get("/bereiche")
def list_areas(user: AreaAdmin, db: DbDep) -> AreasOut:
    return _overview(db)


class GrantIn(BaseModel):
    user_id: uuid.UUID | None = None
    profile_id: int | None = Field(default=None, ge=1, le=ID_MAX)


class AreaIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    note: str = Field(default="", max_length=300)
    department_id: int | None = Field(default=None, ge=1, le=ID_MAX)
    grants: list[GrantIn] = Field(default_factory=list, max_length=GRANTS_MAX)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        text = plain_text(value, 80)
        if not text:
            raise ValueError("Der Bereich braucht einen Namen.")
        return text

    @field_validator("note")
    @classmethod
    def clean_note(cls, value: str) -> str:
        return plain_text(value, 300)


def _invalid(text: str) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, text)


def _apply(db: Session, area: NetArea, body: AreaIn) -> None:
    other = db.scalars(
        select(NetArea.id).where(
            func.lower(NetArea.name) == body.name.lower(), NetArea.id != area.id
        )
    ).first()
    if other is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Einen Bereich mit diesem Namen gibt es.")
    people: set[uuid.UUID] = set()
    profiles: set[int] = set()
    for grant in body.grants:
        if (grant.user_id is None) == (grant.profile_id is None):
            raise _invalid("Eine Freigabe gilt für eine Person oder ein Profil.")
        if grant.user_id is not None:
            if grant.user_id in people or db.get(User, grant.user_id) is None:
                raise _invalid("Unbekannte oder doppelte Person in den Freigaben.")
            people.add(grant.user_id)
        if grant.profile_id is not None:
            if grant.profile_id in profiles or db.get(PermissionProfile, grant.profile_id) is None:
                raise _invalid("Unbekanntes oder doppeltes Profil in den Freigaben.")
            profiles.add(grant.profile_id)
    # Eine vor dem Update geöffnete Seite kennt das Feld nicht und nimmt die Abteilung nicht heraus
    if "department_id" in body.model_fields_set and body.department_id != area.department_id:
        check_department(db, body.department_id)
        area.department_id = body.department_id
    area.name = body.name
    area.note = body.note
    area.updated_at = now_utc()
    db.add(area)
    db.flush()
    db.execute(delete(NetAreaGrant).where(NetAreaGrant.area_id == area.id))
    db.add_all(
        [
            NetAreaGrant(area_id=area.id, user_id=grant.user_id, profile_id=grant.profile_id)
            for grant in body.grants
        ]
    )
    db.flush()


def _audit(db: Session, request: Request, user: CurrentUser, action: str, area: NetArea) -> None:
    grants = list(db.scalars(select(NetAreaGrant).where(NetAreaGrant.area_id == area.id)))
    write_audit(
        db,
        module=MODULE,
        action=f"netz_bereich.{action}",
        user_id=user.user_id,
        object_type="netz_bereich",
        object_id=str(area.id),
        ip=client_ip(request),
        details={
            "name": area.name,
            "abteilung": area.department_id,
            "personen": sorted(str(g.user_id) for g in grants if g.user_id),
            "profile": sorted(g.profile_id for g in grants if g.profile_id),
        },
    )


@router.post("/bereiche", status_code=status.HTTP_201_CREATED)
def create_area(body: AreaIn, request: Request, user: AreaWriter, db: DbDep) -> AreasOut:
    lock_nets(db)
    area = NetArea(id=None)
    _apply(db, area, body)
    _audit(db, request, user, "angelegt", area)
    db.commit()
    return _overview(db)


def _area(db: Session, area_id: int) -> NetArea:
    area = db.get(NetArea, area_id)
    if area is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diesen Bereich gibt es nicht.")
    return area


@router.put("/bereiche/{area_id}")
def update_area(
    area_id: ItemId, body: AreaIn, request: Request, user: AreaWriter, db: DbDep
) -> AreasOut:
    lock_nets(db)
    area = _area(db, area_id)
    _apply(db, area, body)
    _audit(db, request, user, "geaendert", area)
    db.commit()
    return _overview(db)


def _used(db: Session, area_id: int) -> str:
    """Was noch zum Bereich gehört, z. B. „Netze (3) und Racks (1)“."""
    # Spät importiert: die Racks hängen selbst an den Bereichen
    from werkbank.modules.racks.models import Rack, RackDevice
    from werkbank.modules.racks.plan_models import PlanPlace

    parts = []
    for name, column in (
        ("Netze", NetSubnet.area_id),
        ("Übergeordnete Netze", NetParent.area_id),
        ("VLANs", NetVlan.area_id),
        ("Racks", Rack.area_id),
        ("Geräte in Racks", RackDevice.area_id),
        ("Access Points", PlanPlace.area_id),
    ):
        if count := db.scalar(select(func.count()).where(column == area_id)):
            parts.append(f"{name} ({count})")
    return " und ".join(parts)


@router.delete("/bereiche/{area_id}")
def delete_area(area_id: ItemId, request: Request, user: AreaWriter, db: DbDep) -> AreasOut:
    """Nur leere Bereiche: sonst verlören ihre Netze unbemerkt, wer sie pflegt."""
    lock_nets(db)
    area = _area(db, area_id)
    # Wer gleichzeitig ein Rack oder Gerät in den Bereich legt, ist schon gezählt oder wartet
    db.refresh(area, with_for_update=True)
    used = _used(db, area.id)
    if used:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"Zum Bereich gehören noch {used}. Ordne sie zuerst einem anderen Bereich zu.",
        )
    _audit(db, request, user, "geloescht", area)
    db.delete(area)
    db.commit()
    return _overview(db)
