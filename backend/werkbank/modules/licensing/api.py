"""API der Lizenzverwaltung (spec.md, M365, Lizenzverwaltung).

Nur für den Lizenz-Verwalter (`Lizenzen.Verwaltung`). Die Werkbank plant hier und gleicht ab;
sie schreibt nichts in Entra. Personen auf Stellen sind personenbezogen: Audit und Verlauf
nennen nur, was sich geändert hat, nicht die Namen.
"""

import re
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.inventory.people import (
    PeopleError,
    PeopleFinder,
    get_people_finder,
)
from werkbank.modules.licensing.deviations import KINDS as DEVIATION_KINDS
from werkbank.modules.licensing.deviations import compute, record_seen
from werkbank.modules.licensing.deviations import planned_by_sku as planned_by_sku_of
from werkbank.modules.licensing.entra import (
    DirectoryError,
    LicenseDirectory,
    get_directory,
    ordered_services,
    service_group,
)
from werkbank.modules.licensing.models import (
    LicDeviationSeen,
    LicOrg,
    LicPackage,
    LicPosition,
    LicPositionEvent,
    LicQuota,
    lic_position_packages,
)
from werkbank.modules.licensing.sync import packages, refresh_package, refresh_packages
from werkbank.modules.tenant.models import TenantLicense
from werkbank.modules.tenant.names import license_name

router = APIRouter(prefix="/api/licensing")

MODULE = "lizenzen"
Manager = Annotated[CurrentUser, Depends(require_roles(Role.LICENSE_MANAGER))]
# Lesen: Lizenz-Leser und Lizenz-Verwalter
Reader = Annotated[CurrentUser, Depends(require_roles(Role.LICENSE_READER, Role.LICENSE_MANAGER))]
DirectoryDep = Annotated[LicenseDirectory, Depends(get_directory)]
PackageId = Annotated[int, Path(ge=1)]
OrgId = Annotated[int, Path(ge=1)]
PositionId = Annotated[int, Path(ge=1)]
_OID = re.compile(r"^[0-9a-fA-F-]{36}$")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
# Felder einer Stelle, deren Änderung im Verlauf steht (ohne Werte bei Personen)
FIELD_LABELS = {
    "title": "Stelle",
    "staff_group": "Beschäftigungsgruppe",
    "cost_center": "Kostenstelle",
    "department": "Abteilung",
    "group_label": "Gruppe",
    "org_id": "Organisation",
    "note": "Notiz",
    "inventory_position_id": "Verknüpfung mit dem IT-Bestand",
}


def line(value: str) -> str:
    """Eine Zeile ohne Steuerzeichen, Leerraum zusammengefasst."""
    if _CONTROL.search(value):
        raise ValueError("Nur eine Zeile ohne Steuerzeichen")
    return " ".join(value.split())


def _ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def _audit(
    db: Session,
    request: Request,
    user: CurrentUser,
    action: str,
    object_type: str,
    object_id: object,
    details: dict[str, object] | None = None,
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"lizenzen.{action}",
        user_id=user.user_id,
        object_type=object_type,
        object_id=str(object_id),
        ip=_ip(request),
        details=details,
    )


def _not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")


def _directory_error(exc: DirectoryError) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail=f"Entra ist gerade nicht erreichbar. {exc}",
    )


# --- Pakete -----------------------------------------------------------------------------------


class ServiceOut(BaseModel):
    name: str
    on: bool
    # Gruppe für die Anzeige (z. B. „Sicherheit und Verwaltung“)
    group: str = ""


PackageKind = Literal["basis", "zusatz"]


class PackageOut(BaseModel):
    id: int
    name: str
    note: str
    # „basis“ (höchstens eines je Stelle, z. B. E3) oder „zusatz“ (z. B. Entra ID P2)
    kind: str
    group_oid: str
    group_name: str
    sku_id: str
    sku_name: str
    services: list[ServiceOut]
    members: int | None
    planned: int
    sort: int
    fetched_at: datetime | None
    fetch_error: str


class PackageIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    note: str = Field(default="", max_length=300)
    kind: PackageKind = "basis"
    sort: int = Field(default=0, ge=0, le=999)

    @field_validator("name", "note")
    @classmethod
    def plain(cls, value: str) -> str:
        return line(value)

    @field_validator("name")
    @classmethod
    def not_empty(cls, value: str) -> str:
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value


class PackageCreate(PackageIn):
    group_oid: str = Field(min_length=36, max_length=36)

    @field_validator("group_oid")
    @classmethod
    def oid(cls, value: str) -> str:
        if not _OID.match(value):
            raise ValueError("Keine gültige Objekt-ID")
        return value.lower()


class GroupHitOut(BaseModel):
    oid: str
    name: str
    sku_names: list[str]
    # Schon als Paket eingetragen
    used: bool


def _sku_names(db: Session) -> dict[str, str]:
    rows = db.execute(select(TenantLicense.sku_id, TenantLicense.part_number)).all()
    return {sku: license_name(part) for sku, part in rows}


def _planned_by_package(db: Session) -> dict[int, int]:
    rows = db.execute(
        select(lic_position_packages.c.package_id, func.count()).group_by(
            lic_position_packages.c.package_id
        )
    ).all()
    planned = {package_id: count for package_id, count in rows}
    # Kontingente planen ihre ganze Menge
    for package_id, amount in db.execute(
        select(LicQuota.package_id, func.sum(LicQuota.amount))
        .where(LicQuota.package_id.is_not(None))
        .group_by(LicQuota.package_id)
    ).all():
        if package_id is not None:
            planned[package_id] = planned.get(package_id, 0) + int(amount or 0)
    return planned


def package_out(row: LicPackage, names: dict[str, str], planned: dict[int, int]) -> PackageOut:
    return PackageOut(
        id=row.id,
        name=row.name,
        note=row.note,
        kind=row.kind,
        group_oid=row.group_oid,
        group_name=row.group_name,
        sku_id=row.sku_id,
        sku_name=names.get(row.sku_id, row.sku_id) if row.sku_id else "",
        services=[
            ServiceOut(
                name=str(item.get("name", "")),
                on=bool(item.get("on")),
                group=service_group(str(item.get("name", ""))),
            )
            for item in ordered_services(row.services or [])
        ],
        members=row.members,
        planned=planned.get(row.id, 0),
        sort=row.sort,
        fetched_at=row.fetched_at,
        fetch_error=row.fetch_error,
    )


@router.get("/packages")
def list_packages(user: Reader, db: DbDep) -> list[PackageOut]:
    names = _sku_names(db)
    planned = _planned_by_package(db)
    return [package_out(row, names, planned) for row in packages(db)]


@router.get("/groups")
def search_groups(
    user: Manager,
    db: DbDep,
    directory: DirectoryDep,
    q: Annotated[str, Query(min_length=2, max_length=60)],
) -> list[GroupHitOut]:
    """Gruppen aus Entra für ein neues Paket; Lizenzgruppen zuerst."""
    try:
        hits = directory.search_groups(q)
    except DirectoryError as exc:
        raise _directory_error(exc) from exc
    names = _sku_names(db)
    used = set(db.scalars(select(LicPackage.group_oid)))
    hits.sort(key=lambda hit: (not hit.sku_ids, hit.name.lower()))
    return [
        GroupHitOut(
            oid=hit.oid,
            name=hit.name,
            sku_names=[names.get(sku, sku) for sku in hit.sku_ids],
            used=hit.oid in used,
        )
        for hit in hits
    ]


@router.post("/packages", status_code=status.HTTP_201_CREATED)
def create_package(
    request: Request, body: PackageCreate, user: Manager, db: DbDep, directory: DirectoryDep
) -> PackageOut:
    if db.scalar(select(LicPackage.id).where(LicPackage.group_oid == body.group_oid)):
        raise HTTPException(status_code=409, detail="Diese Gruppe ist schon ein Paket.")
    if db.scalar(select(LicPackage.id).where(func.lower(LicPackage.name) == body.name.lower())):
        raise HTTPException(status_code=409, detail="Ein Paket mit diesem Namen gibt es schon.")
    try:
        info = directory.group(body.group_oid)
        plans = directory.sku_plans()
    except DirectoryError as exc:
        raise _directory_error(exc) from exc
    if info is None:
        raise HTTPException(status_code=422, detail="Diese Gruppe gibt es in Entra nicht.")
    row = LicPackage(
        name=body.name,
        note=body.note,
        kind=body.kind,
        sort=body.sort,
        group_oid=body.group_oid,
        group_name=info.name,
    )
    db.add(row)
    refresh_package(db, row, directory, plans)
    db.flush()
    _audit(db, request, user, "paket_angelegt", "paket", row.id, {"gruppe": body.group_oid})
    db.commit()
    return package_out(row, _sku_names(db), _planned_by_package(db))


@router.put("/packages/{package_id}")
def update_package(
    request: Request, package_id: PackageId, body: PackageIn, user: Manager, db: DbDep
) -> PackageOut:
    row = db.get(LicPackage, package_id)
    if row is None:
        raise _not_found()
    clash = db.scalar(
        select(LicPackage.id).where(
            func.lower(LicPackage.name) == body.name.lower(), LicPackage.id != row.id
        )
    )
    if clash:
        raise HTTPException(status_code=409, detail="Ein Paket mit diesem Namen gibt es schon.")
    if body.kind == "basis" and row.kind != "basis":
        # Wird es Basispaket, darf keine Stelle damit schon ein anderes Basispaket planen
        both = [
            position
            for position in db.scalars(
                select(LicPosition).where(
                    LicPosition.id.in_(
                        select(lic_position_packages.c.position_id).where(
                            lic_position_packages.c.package_id == row.id
                        )
                    )
                )
            )
            if any(pack.kind == "basis" and pack.id != row.id for pack in position.packages)
        ]
        if both:
            raise HTTPException(
                status_code=409,
                detail=f"{len(both)} Stellen planen mit diesem Paket schon ein Basispaket. "
                "Eine Stelle kann nur ein Basispaket haben.",
            )
    row.name, row.note, row.sort, row.kind = body.name, body.note, body.sort, body.kind
    _audit(db, request, user, "paket_geaendert", "paket", row.id)
    db.commit()
    return package_out(row, _sku_names(db), _planned_by_package(db))


@router.delete("/packages/{package_id}")
def delete_package(
    request: Request, package_id: PackageId, user: Manager, db: DbDep
) -> dict[str, bool]:
    """Entfernt das Paket; Stellen damit planen danach keine Lizenz mehr."""
    row = db.get(LicPackage, package_id)
    if row is None:
        raise _not_found()
    affected = list(
        db.scalars(
            select(lic_position_packages.c.position_id).where(
                lic_position_packages.c.package_id == row.id
            )
        )
    )
    for position_id in affected:
        _event(db, position_id, user, f"Paket „{row.name}“ gelöscht, nicht mehr geplant")
    db.delete(row)
    _audit(db, request, user, "paket_geloescht", "paket", package_id, {"stellen": len(affected)})
    db.commit()
    return {"ok": True}


@router.post("/packages/refresh")
def refresh_all_packages(
    request: Request, user: Manager, db: DbDep, directory: DirectoryDep
) -> list[PackageOut]:
    count = refresh_packages(db, directory)
    record_seen(db, now_utc())
    _audit(db, request, user, "pakete_abgerufen", "paket", "alle", {"pakete": count})
    db.commit()
    return list_packages(user, db)


# --- Organisationen ---------------------------------------------------------------------------


class OrgIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    mode: Literal["stellen", "kontingente"] = "stellen"
    sort: int = Field(default=0, ge=0, le=999)

    @field_validator("name")
    @classmethod
    def plain(cls, value: str) -> str:
        value = line(value)
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value


class OrgOut(BaseModel):
    id: int
    name: str
    mode: str
    sort: int
    positions: int


def orgs(db: Session) -> list[OrgOut]:
    counts = dict(
        db.execute(select(LicPosition.org_id, func.count()).group_by(LicPosition.org_id)).all()
    )
    return [
        OrgOut(
            id=row.id, name=row.name, mode=row.mode, sort=row.sort, positions=counts.get(row.id, 0)
        )
        for row in db.scalars(select(LicOrg).order_by(LicOrg.sort, LicOrg.name))
    ]


@router.get("/orgs")
def list_orgs(user: Reader, db: DbDep) -> list[OrgOut]:
    return orgs(db)


@router.post("/orgs", status_code=status.HTTP_201_CREATED)
def create_org(request: Request, body: OrgIn, user: Manager, db: DbDep) -> list[OrgOut]:
    if db.scalar(select(LicOrg.id).where(func.lower(LicOrg.name) == body.name.lower())):
        raise HTTPException(status_code=409, detail="Diese Organisation gibt es schon.")
    row = LicOrg(name=body.name, mode=body.mode, sort=body.sort)
    db.add(row)
    db.flush()
    _audit(db, request, user, "organisation_angelegt", "organisation", row.id)
    db.commit()
    return orgs(db)


@router.put("/orgs/{org_id}")
def update_org(
    request: Request, org_id: OrgId, body: OrgIn, user: Manager, db: DbDep
) -> list[OrgOut]:
    row = db.get(LicOrg, org_id)
    if row is None:
        raise _not_found()
    clash = db.scalar(
        select(LicOrg.id).where(func.lower(LicOrg.name) == body.name.lower(), LicOrg.id != row.id)
    )
    if clash:
        raise HTTPException(status_code=409, detail="Diese Organisation gibt es schon.")
    row.name, row.mode, row.sort = body.name, body.mode, body.sort
    _audit(db, request, user, "organisation_geaendert", "organisation", row.id)
    db.commit()
    return orgs(db)


@router.delete("/orgs/{org_id}")
def delete_org(request: Request, org_id: OrgId, user: Manager, db: DbDep) -> dict[str, bool]:
    row = db.get(LicOrg, org_id)
    if row is None:
        raise _not_found()
    if db.scalar(select(LicQuota.id).where(LicQuota.org_id == row.id).limit(1)):
        raise HTTPException(
            status_code=409,
            detail="Die Organisation hat noch Kontingente. Lösch sie zuerst.",
        )
    if db.scalar(select(LicPosition.id).where(LicPosition.org_id == row.id).limit(1)):
        raise HTTPException(
            status_code=409,
            detail="Die Organisation hat noch Stellen. Verschieb oder lösch sie zuerst.",
        )
    db.delete(row)
    _audit(db, request, user, "organisation_geloescht", "organisation", org_id)
    db.commit()
    return {"ok": True}


# --- Stellen ----------------------------------------------------------------------------------


class PersonIn(BaseModel):
    oid: str = Field(min_length=36, max_length=36)
    name: str = Field(default="", max_length=200)
    upn: str = Field(default="", max_length=200)

    @field_validator("oid")
    @classmethod
    def valid_oid(cls, value: str) -> str:
        if not _OID.match(value):
            raise ValueError("Keine gültige Objekt-ID")
        return value.lower()

    @field_validator("name", "upn")
    @classmethod
    def plain(cls, value: str) -> str:
        return line(value)


class PositionIn(BaseModel):
    org_id: int = Field(ge=1)
    title: str = Field(min_length=1, max_length=160)
    staff_group: str = Field(default="", max_length=120)
    cost_center: str = Field(default="", max_length=120)
    department: str = Field(default="", max_length=120)
    group_label: str = Field(default="", max_length=40)
    person: PersonIn | None = None
    person_text: str = Field(default="", max_length=200)
    # Geplante Pakete: höchstens ein Basispaket, dazu Zusatzpakete; leer = keine Lizenz
    package_ids: list[int] = Field(default=[], max_length=20)
    note: str = Field(default="", max_length=500)
    inventory_position_id: int | None = Field(default=None, ge=1)

    @field_validator(
        "title", "staff_group", "cost_center", "department", "group_label", "person_text", "note"
    )
    @classmethod
    def plain(cls, value: str) -> str:
        return line(value)

    @field_validator("title")
    @classmethod
    def not_empty(cls, value: str) -> str:
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value

    @field_validator("package_ids")
    @classmethod
    def unique_ids(cls, value: list[int]) -> list[int]:
        if any(item < 1 for item in value):
            raise ValueError("Ungültiges Paket")
        return sorted(set(value))


class EventOut(BaseModel):
    at: datetime
    user_name: str
    text: str


class PackageRefOut(BaseModel):
    id: int
    name: str
    kind: str
    sku_name: str


class PositionOut(BaseModel):
    id: int
    org_id: int
    org_name: str
    title: str
    staff_group: str
    cost_center: str
    department: str
    group_label: str
    person_oid: str | None
    person_name: str
    person_upn: str
    person_text: str
    # Geplante Pakete, Basispaket zuerst
    package_ids: list[int]
    packages: list[PackageRefOut]
    note: str
    created_at: datetime
    updated_at: datetime
    # Arten der Abweichungen aus dem Abgleich (siehe /deviations)
    deviations: list[str] = []
    # Verknüpfte Stelle im IT-Bestand: von Hand oder über die Person
    inventory_position_id: int | None = None
    inventory_label: str | None = None
    inventory_via: str | None = None


class PositionDetailOut(PositionOut):
    events: list[EventOut]
    # Abweichungen zu dieser Stelle (Titel und Einzelheiten)
    deviation_details: list[str] = []


def _event(db: Session, position_id: int, user: CurrentUser | None, text: str) -> None:
    db.add(
        LicPositionEvent(
            position_id=position_id,
            user_name=user.display_name if user else "",
            text=text[:300],
        )
    )


def _inventory_links(db: Session, rows: list[LicPosition]) -> dict[int, tuple[int, str, str]]:
    """Stelle im IT-Bestand je Stelle: (ID, „Nummer Bezeichnung“, „manuell“ oder „person“)."""
    manual = {row.inventory_position_id for row in rows if row.inventory_position_id}
    oids = {row.person_oid for row in rows if row.person_oid and not row.inventory_position_id}
    found: dict[int, tuple[int, str, str]] = {}
    if not manual and not oids:
        return found
    inv_rows = list(
        db.scalars(
            select(InventoryPosition).where(
                InventoryPosition.id.in_(manual) | InventoryPosition.person_oid.in_(oids)
            )
        )
    )
    by_id = {row.id: row for row in inv_rows}
    by_oid = {row.person_oid: row for row in inv_rows if row.person_oid}
    for row in rows:
        inv = by_id.get(row.inventory_position_id) if row.inventory_position_id else None
        via = "manuell"
        if inv is None and row.person_oid:
            inv = by_oid.get(row.person_oid)
            via = "person"
        if inv is not None:
            found[row.id] = (inv.id, f"{inv.number} {inv.name}", via)
    return found


def positions_out(db: Session, rows: list[LicPosition]) -> list[PositionOut]:
    links = _inventory_links(db, rows)
    by_position: dict[int, list[str]] = {}
    for item in compute(db):
        if item.position_id is not None:
            by_position.setdefault(item.position_id, []).append(item.kind)
    org_names = dict(db.execute(select(LicOrg.id, LicOrg.name)).all())
    pack_rows = {row.id: row for row in packages(db)}
    names = _sku_names(db)
    result: list[PositionOut] = []
    for row in rows:
        planned = sorted(
            (pack_rows[pid] for pid in row.package_ids if pid in pack_rows),
            key=lambda pack: (pack.kind != "basis", pack.sort, pack.name.lower()),
        )
        result.append(
            PositionOut(
                id=row.id,
                org_id=row.org_id,
                org_name=org_names.get(row.org_id, ""),
                title=row.title,
                staff_group=row.staff_group,
                cost_center=row.cost_center,
                department=row.department,
                group_label=row.group_label,
                person_oid=row.person_oid,
                person_name=row.person_name,
                person_upn=row.person_upn,
                person_text=row.person_text,
                package_ids=[pack.id for pack in planned],
                packages=[
                    PackageRefOut(
                        id=pack.id,
                        name=pack.name,
                        kind=pack.kind,
                        sku_name=names.get(pack.sku_id, pack.sku_id) if pack.sku_id else "",
                    )
                    for pack in planned
                ],
                note=row.note,
                created_at=row.created_at,
                updated_at=row.updated_at,
                deviations=by_position.get(row.id, []),
                inventory_position_id=links[row.id][0] if row.id in links else None,
                inventory_label=links[row.id][1] if row.id in links else None,
                inventory_via=links[row.id][2] if row.id in links else None,
            )
        )
    return result


def _detail(db: Session, row: LicPosition) -> PositionDetailOut:
    events = db.scalars(
        select(LicPositionEvent)
        .where(LicPositionEvent.position_id == row.id)
        .order_by(LicPositionEvent.at.desc(), LicPositionEvent.id.desc())
        .limit(100)
    ).all()
    base = positions_out(db, [row])[0]
    return PositionDetailOut(
        **base.model_dump(),
        deviation_details=[
            f"{item.title}: {item.detail}" for item in compute(db) if item.position_id == row.id
        ],
        events=[
            EventOut(at=event.at, user_name=event.user_name, text=event.text) for event in events
        ],
    )


def _check_refs(db: Session, body: PositionIn) -> None:
    if db.get(LicOrg, body.org_id) is None:
        raise HTTPException(status_code=422, detail="Diese Organisation gibt es nicht.")
    if (
        body.inventory_position_id is not None
        and db.get(InventoryPosition, body.inventory_position_id) is None
    ):
        raise HTTPException(status_code=422, detail="Diese Stelle im IT-Bestand gibt es nicht.")
    planned_packages(db, body.package_ids)


def planned_packages(db: Session, package_ids: list[int]) -> list[LicPackage]:
    """Die Pakete zu den IDs; prüft, dass es sie gibt und höchstens eines ein Basispaket ist."""
    if not package_ids:
        return []
    rows = list(db.scalars(select(LicPackage).where(LicPackage.id.in_(set(package_ids)))))
    if len(rows) != len(set(package_ids)):
        raise HTTPException(status_code=422, detail="Dieses Paket gibt es nicht.")
    if sum(1 for row in rows if row.kind == "basis") > 1:
        raise HTTPException(
            status_code=422,
            detail="Eine Stelle kann nur ein Basispaket haben (z. B. E3 oder F3), "
            "dazu beliebig viele Zusatzpakete.",
        )
    return sorted(rows, key=lambda row: row.id)


def packages_label(rows: list[LicPackage]) -> str:
    """Text für den Verlauf, z. B. „E3 full, Entra ID P2“ oder „keine Lizenz“."""
    if not rows:
        return "keine Lizenz"
    ordered = sorted(rows, key=lambda row: (row.kind != "basis", row.name.lower()))
    return ", ".join(row.name for row in ordered)


def _apply(db: Session, row: LicPosition, body: PositionIn, user: CurrentUser) -> list[str]:
    """Übernimmt die Angaben und liefert die Texte für den Verlauf."""
    changes: list[str] = []
    for name, label in FIELD_LABELS.items():
        new = getattr(body, name)
        if getattr(row, name) != new:
            if row.id is not None:
                changes.append(f"{label} geändert")
            setattr(row, name, new)
    new_oid = body.person.oid if body.person else None
    if row.person_oid != new_oid or (not new_oid and row.person_text != body.person_text):
        if row.id is not None:
            changes.append("Person zugeordnet" if new_oid else "Person entfernt")
        row.person_oid = new_oid
        row.person_name = body.person.name if body.person else ""
        row.person_upn = body.person.upn if body.person else ""
        row.person_text = "" if body.person else body.person_text
    if row.package_ids != body.package_ids:
        planned = planned_packages(db, body.package_ids)
        if row.id is not None:
            changes.append(f"Lizenz geplant: {packages_label(planned)}")
        row.packages = planned
    return changes


@router.get("/positions")
def list_positions(
    user: Reader, db: DbDep, org_id: Annotated[int | None, Query(ge=1)] = None
) -> list[PositionOut]:
    query = select(LicPosition).order_by(LicPosition.title, LicPosition.id)
    if org_id is not None:
        query = query.where(LicPosition.org_id == org_id)
    return positions_out(db, list(db.scalars(query)))


@router.get("/positions/{position_id}")
def get_position(position_id: PositionId, user: Reader, db: DbDep) -> PositionDetailOut:
    row = db.get(LicPosition, position_id)
    if row is None:
        raise _not_found()
    return _detail(db, row)


@router.post("/positions", status_code=status.HTTP_201_CREATED)
def create_position(
    request: Request, body: PositionIn, user: Manager, db: DbDep
) -> PositionDetailOut:
    _check_refs(db, body)
    row = LicPosition(org_id=body.org_id, title=body.title)
    _apply(db, row, body, user)
    db.add(row)
    db.flush()
    _event(db, row.id, user, f"Stelle angelegt, Lizenz geplant: {packages_label(row.packages)}")
    _audit(db, request, user, "stelle_angelegt", "stelle", row.id)
    db.commit()
    return _detail(db, row)


@router.put("/positions/{position_id}")
def update_position(
    request: Request, position_id: PositionId, body: PositionIn, user: Manager, db: DbDep
) -> PositionDetailOut:
    row = db.get(LicPosition, position_id)
    if row is None:
        raise _not_found()
    _check_refs(db, body)
    changes = _apply(db, row, body, user)
    for change in changes:
        _event(db, row.id, user, change)
    if changes:
        _audit(db, request, user, "stelle_geaendert", "stelle", row.id, {"aenderungen": changes})
    db.commit()
    return _detail(db, row)


@router.delete("/positions/{position_id}")
def delete_position(
    request: Request, position_id: PositionId, user: Manager, db: DbDep
) -> dict[str, bool]:
    row = db.get(LicPosition, position_id)
    if row is None:
        raise _not_found()
    db.delete(row)
    _audit(db, request, user, "stelle_geloescht", "stelle", position_id)
    db.commit()
    return {"ok": True}


@router.get("/people")
def search_people(
    user: Manager,
    finder: Annotated[PeopleFinder, Depends(get_people_finder)],
    q: Annotated[str, Query(min_length=2, max_length=60)],
) -> list[dict[str, object]]:
    """Personen aus Entra für eine Stelle."""
    try:
        people = finder(q)
    except PeopleError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Die Suche in Entra ist gerade nicht möglich. {exc}",
        ) from exc
    return [vars(person) for person in people]


# --- Übersicht --------------------------------------------------------------------------------


class LicenseSumOut(BaseModel):
    sku_id: str
    name: str
    planned: int
    # Aus dem Tenant (gekauft, zugewiesen); None, wenn die Lizenz dort fehlt
    bought: int | None
    assigned: int | None
    free_after_plan: int | None
    next_lifecycle: datetime | None
    packages: list[str]


class CostRowOut(BaseModel):
    cost_center: str
    # Gruppe → Lizenzname → Anzahl
    counts: dict[str, dict[str, int]]
    total: int


class PackageSumOut(BaseModel):
    id: int
    name: str
    sku_name: str
    planned: int
    # Mitglieder der Gruppe in Entra; None, solange nicht gelesen
    members: int | None


class OverviewOut(BaseModel):
    licenses: list[LicenseSumOut]
    packages: list[PackageSumOut]
    warnings: int
    hints: int
    groups: list[str]
    license_names: list[str]
    cost_centers: list[CostRowOut]
    positions: int
    filled: int
    without_license: int


@router.get("/overview")
def overview(user: Reader, db: DbDep) -> OverviewOut:
    pack_rows = packages(db)
    names = _sku_names(db)
    pack_sku = {row.id: row.sku_id for row in pack_rows}
    tenant = {row.sku_id: row for row in db.scalars(select(TenantLicense))}
    rows = list(db.scalars(select(LicPosition)))
    planned_by_sku: dict[str, int] = dict(
        planned_by_sku_of(rows, list(db.scalars(select(LicQuota))), {p.id: p for p in pack_rows})
    )
    cost: dict[str, dict[str, dict[str, int]]] = {}
    cost_total: dict[str, int] = {}
    groups: set[str] = set()
    for row in rows:
        center = row.cost_center or "Ohne Kostenstelle"
        group = row.group_label or "-"
        groups.add(group)
        cost_total[center] = cost_total.get(center, 0) + 1
        for sku in {pack_sku.get(pid, "") for pid in row.package_ids}:
            if not sku:
                continue
            label = names.get(sku, sku)
            bucket = cost.setdefault(center, {}).setdefault(group, {})
            bucket[label] = bucket.get(label, 0) + 1
    skus = sorted({sku for sku in pack_sku.values() if sku}, key=lambda sku: names.get(sku, sku))
    licenses: list[LicenseSumOut] = []
    for sku in skus:
        lic = tenant.get(sku)
        planned = planned_by_sku.get(sku, 0)
        licenses.append(
            LicenseSumOut(
                sku_id=sku,
                name=names.get(sku, sku),
                planned=planned,
                bought=lic.total if lic else None,
                assigned=lic.consumed if lic else None,
                free_after_plan=(lic.total - planned) if lic else None,
                next_lifecycle=lic.next_lifecycle if lic else None,
                packages=[row.name for row in pack_rows if row.sku_id == sku],
            )
        )
    planned_packs = _planned_by_package(db)
    found = compute(db)
    return OverviewOut(
        licenses=licenses,
        packages=[
            PackageSumOut(
                id=row.id,
                name=row.name,
                sku_name=names.get(row.sku_id, row.sku_id),
                planned=planned_packs.get(row.id, 0),
                members=row.members,
            )
            for row in pack_rows
        ],
        warnings=sum(1 for item in found if item.level == "warnung"),
        hints=sum(1 for item in found if item.level == "hinweis"),
        groups=sorted(groups, key=lambda value: (value == "-", value)),
        license_names=[names.get(sku, sku) for sku in skus],
        cost_centers=[
            CostRowOut(cost_center=center, counts=cost.get(center, {}), total=total)
            for center, total in sorted(cost_total.items(), key=lambda item: item[0].lower())
        ],
        positions=len(rows),
        filled=sum(1 for row in rows if row.person_oid or row.person_text),
        without_license=sum(1 for row in rows if not row.packages),
    )


# --- Abgleich ---------------------------------------------------------------------------------


class DeviationOut(BaseModel):
    key: str
    kind: str
    level: str
    title: str
    subject: str
    detail: str
    position_id: int | None
    package_id: int | None
    quota_id: int | None
    first_seen: datetime | None
    # Nach dem ersten Abgleich dazugekommen
    new: bool


class DeviationListOut(BaseModel):
    entries: list[DeviationOut]
    kinds: dict[str, str]
    # Ältester Stand der Paketgruppen; None, solange nichts gelesen wurde
    fetched_at: datetime | None


@router.get("/deviations")
def list_deviations(user: Reader, db: DbDep) -> DeviationListOut:
    seen = {row.key: row for row in db.scalars(select(LicDeviationSeen))}
    stamps = [row.fetched_at for row in packages(db) if row.fetched_at is not None]
    return DeviationListOut(
        entries=[
            DeviationOut(
                key=item.key,
                kind=item.kind,
                level=item.level,
                title=item.title,
                subject=item.subject,
                detail=item.detail,
                position_id=item.position_id,
                package_id=item.package_id,
                quota_id=item.quota_id,
                first_seen=seen[item.key].first_seen if item.key in seen else None,
                new=item.key in seen and not seen[item.key].baseline,
            )
            for item in compute(db)
        ],
        kinds={kind: title for kind, (_, title) in DEVIATION_KINDS.items()},
        fetched_at=min(stamps) if stamps else None,
    )


class InventoryHitOut(BaseModel):
    id: int
    number: str
    name: str
    person_name: str


@router.get("/inventory-positions")
def search_inventory_positions(
    user: Manager, db: DbDep, q: Annotated[str, Query(min_length=1, max_length=60)]
) -> list[InventoryHitOut]:
    """Stellen im IT-Bestand zum Verknüpfen (Nummer, Bezeichnung, Person); höchstens 20."""
    needle = f"%{q.replace('\\', '').replace('%', '').replace('_', '')}%"
    rows = db.scalars(
        select(InventoryPosition)
        .where(
            InventoryPosition.number.ilike(needle)
            | InventoryPosition.name.ilike(needle)
            | InventoryPosition.person_name.ilike(needle)
        )
        .order_by(InventoryPosition.number)
        .limit(20)
    )
    return [
        InventoryHitOut(id=row.id, number=row.number, name=row.name, person_name=row.person_name)
        for row in rows
    ]
