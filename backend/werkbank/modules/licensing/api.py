"""API der Lizenzverwaltung (spec.md, M365, Lizenzverwaltung).

Nur für den Lizenz-Verwalter (`Lizenzen.Verwaltung`). Die Werkbank plant hier und gleicht ab;
sie schreibt nichts in Entra. Personen auf Stellen sind personenbezogen: Audit und der
Lizenz-Teil des Verlaufs nennen nur, was sich geändert hat. Alte und neue Person stehen im
gemeinsamen Verlauf der Stelle, den auch der IT-Bestand zeigt.
"""

import re
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import InstrumentedAttribute, Session

from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_DB_ID, MAX_IDS, BulkId
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.models import User
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.inventory.departments import DepartmentRef, department_refs
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryEvent,
    InventoryHardware,
    InventoryPosition,
    InventoryWorkplacePosition,
)
from werkbank.modules.inventory.people import (
    PeopleError,
    PeopleFinder,
    get_people_finder,
)
from werkbank.modules.inventory.person_change import (
    DeviceChoices,
    PositionDevices,
    change_person,
    devices_of,
    lock_changes,
)
from werkbank.modules.inventory.personnel_list import KEEP, last_list_at, list_status, usage
from werkbank.modules.inventory.position_reviews import open_count
from werkbank.modules.inventory.staff import (
    add_staff_event,
    next_number,
    person_label,
    position_state,
    record_changes,
)
from werkbank.modules.inventory.successions import shared_positions
from werkbank.modules.licensing.accounts import accounts_todo, planned_accounts
from werkbank.modules.licensing.deviations import compute, record_seen
from werkbank.modules.licensing.entra import (
    DirectoryError,
    LicenseDirectory,
    get_directory,
    ordered_services,
    service_group,
)
from werkbank.modules.licensing.group_owners import software_of_groups
from werkbank.modules.licensing.models import (
    LicAccount,
    LicAccountEvent,
    LicCase,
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
PackageId = Annotated[int, Path(ge=1, le=MAX_DB_ID)]
PositionId = Annotated[int, Path(ge=1, le=MAX_DB_ID)]
_OID = re.compile(r"^[0-9a-fA-F-]{36}$")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
# Angaben der gemeinsamen Stelle, die auch die Lizenzverwaltung ändert
SHARED_FIELDS = ("title", "staff_group", "department_id", "note")
CHANGED_HERE = "In der Lizenzverwaltung geändert"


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


class PlannedSplitOut(BaseModel):
    """Woraus „Geplant“ besteht."""

    positions: int
    # Teil der Stellen: frei, das Paket bleibt vorgehalten
    free_positions: int
    # Volle Menge der Kontingente, auch bei freien Plätzen
    quotas: int
    # Konten ohne Stelle mit gewolltem Paket
    accounts: int
    # Teil der Stellen: doppelt gezählt, weil gerade zwei Personen daran sind (Übergabezeit)
    handovers: int = 0


class PackageUseOut(PlannedSplitOut):
    """Woraus „Geplant“ bei einem Paket besteht und was beim Löschen passiert."""

    # Teil der Stellen: planen daneben noch andere Pakete und behalten sie
    other_packages: int
    # Kontingente mit diesem Paket, z. B. „Aushilfen (Einkauf)“
    quota_names: list[str]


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
    use: PackageUseOut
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
    # Software, die diese Gruppe als Lizenzgruppe führt (Warnung: doppelt geführt)
    software: list[str] = []


def _sku_names(db: Session) -> dict[str, str]:
    rows = db.execute(select(TenantLicense.sku_id, TenantLicense.part_number)).all()
    return {sku: license_name(part) for sku, part in rows}


def _package_uses(db: Session) -> dict[int, PackageUseOut]:
    """Je Paket: Stellen, volle Menge der Kontingente und Konten ohne Stelle."""
    uses: dict[int, PackageUseOut] = {}

    def use(package_id: int) -> PackageUseOut:
        return uses.setdefault(
            package_id,
            PackageUseOut(
                positions=0,
                free_positions=0,
                quotas=0,
                accounts=0,
                other_packages=0,
                quota_names=[],
            ),
        )

    shared = shared_positions(db)
    for row in db.scalars(select(LicPosition)):
        for package_id in row.package_ids:
            entry = use(package_id)
            # In einer Übergabezeit brauchen beide Personen eine Lizenz
            entry.positions += 1 + (row.inventory_position_id in shared)
            entry.handovers += row.inventory_position_id in shared
            entry.free_positions += not (row.person_oid or row.person_text)
            entry.other_packages += len(row.package_ids) > 1
    quotas = db.execute(
        select(LicQuota.package_id, LicQuota.amount, LicQuota.name, InventoryDepartment.name)
        .join(InventoryDepartment, InventoryDepartment.id == LicQuota.department_id)
        .where(LicQuota.package_id.is_not(None))
        .order_by(InventoryDepartment.name, LicQuota.sort, LicQuota.name)
    ).all()
    for quota_package, amount, name, department in quotas:
        if quota_package is None:
            continue
        entry = use(quota_package)
        entry.quotas += amount
        entry.quota_names.append(f"{name} ({department})")
    for package_id, count in planned_accounts(db).items():
        use(package_id).accounts = count
    return uses


def _planned(use: PlannedSplitOut | None) -> int:
    return use.positions + use.quotas + use.accounts if use else 0


def package_out(
    row: LicPackage, names: dict[str, str], uses: dict[int, PackageUseOut]
) -> PackageOut:
    use = uses.get(row.id) or PackageUseOut(
        positions=0, free_positions=0, quotas=0, accounts=0, other_packages=0, quota_names=[]
    )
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
        planned=_planned(use),
        use=use,
        sort=row.sort,
        fetched_at=row.fetched_at,
        fetch_error=row.fetch_error,
    )


@router.get("/packages")
def list_packages(user: Reader, db: DbDep) -> list[PackageOut]:
    names = _sku_names(db)
    uses = _package_uses(db)
    return [package_out(row, names, uses) for row in packages(db)]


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
    software = software_of_groups(db, [hit.oid for hit in hits], user)
    hits.sort(key=lambda hit: (not hit.sku_ids, hit.name.lower()))
    return [
        GroupHitOut(
            oid=hit.oid,
            name=hit.name,
            sku_names=[names.get(sku, sku) for sku in hit.sku_ids],
            used=hit.oid in used,
            software=software.get(hit.oid.lower(), []),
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
    return package_out(row, _sku_names(db), _package_uses(db))


@router.put("/packages/{package_id}")
def update_package(
    request: Request, package_id: PackageId, body: PackageIn, user: Manager, db: DbDep
) -> PackageOut:
    # Festhalten: Ein gleichzeitiges Löschen wartet, danach gibt es 404 statt eines Fehlers
    row = db.get(LicPackage, package_id, with_for_update=KEEP)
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
    return package_out(row, _sku_names(db), _package_uses(db))


@router.delete("/packages/{package_id}")
def delete_package(
    request: Request, package_id: PackageId, user: Manager, db: DbDep
) -> dict[str, bool]:
    """Entfernt das Paket; Stellen damit planen danach keine Lizenz mehr."""
    row = db.get(LicPackage, package_id, with_for_update=True)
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
    # Kontingente und Konten in fester Reihenfolge sperren, bevor das Löschen sie ändert
    db.scalars(
        select(LicQuota.id)
        .where(LicQuota.package_id == row.id)
        .order_by(LicQuota.id)
        .with_for_update()
    ).all()
    accounts = list(
        db.scalars(
            select(LicAccount.id)
            .where(LicAccount.license_package_id == row.id)
            .order_by(LicAccount.id)
            .with_for_update()
        )
    )
    for account_id in accounts:
        db.add(
            LicAccountEvent(
                account_id=account_id,
                user_name=user.display_name[:200],
                user_id=user.user_id,
                text=f"Paket „{row.name}“ gelöscht, gewollte Lizenz offen",
            )
        )
    db.delete(row)
    _audit(
        db,
        request,
        user,
        "paket_geloescht",
        "paket",
        package_id,
        {"stellen": len(affected), "konten": len(accounts)},
    )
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


# --- Abteilungen ------------------------------------------------------------------------------


class DepartmentOut(DepartmentRef):
    positions: int
    quotas: int


def departments(db: Session) -> list[DepartmentOut]:
    """Abteilungen des gemeinsamen Stellenplans mit Zahl der Stellen und Kontingente."""
    counts = dict(
        db.execute(
            select(InventoryPosition.department_id, func.count()).group_by(
                InventoryPosition.department_id
            )
        ).all()
    )
    quotas = dict(
        db.execute(
            select(LicQuota.department_id, func.count()).group_by(LicQuota.department_id)
        ).all()
    )
    return [
        DepartmentOut(
            **ref.model_dump(), positions=counts.get(ref.id, 0), quotas=quotas.get(ref.id, 0)
        )
        for ref in department_refs(db).values()
    ]


@router.get("/departments")
def list_departments(user: Reader, db: DbDep) -> list[DepartmentOut]:
    """Abteilungen zum Filtern und Gruppieren; gepflegt werden sie im IT-Bestand (Stammdaten)."""
    return departments(db)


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
    title: str = Field(min_length=1, max_length=120)
    department_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    staff_group: str = Field(default="", max_length=120)
    group_label: str = Field(default="", max_length=40)
    person: PersonIn | None = None
    person_text: str = Field(default="", max_length=200)
    # Geplante Pakete: höchstens ein Basispaket, dazu Zusatzpakete; leer = keine Lizenz
    package_ids: list[BulkId] = Field(default=[], max_length=20)
    note: str = Field(default="", max_length=500)
    # Steht absichtlich nicht in der Personalliste; None: unverändert
    outside_list: bool | None = None
    # Beim Wechsel der Person: was je Gerät im IT-Bestand passiert (`person_change`)
    devices: DeviceChoices = []

    @field_validator("title", "staff_group", "group_label", "person_text", "note")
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
    # „lizenz“ oder „bestand“: aus welchem Bereich der Eintrag stammt
    source: str = "lizenz"


class PackageRefOut(BaseModel):
    id: int
    name: str
    kind: str
    sku_name: str


class PositionOut(BaseModel):
    id: int
    # Gemeinsame Stelle (IT-Bestand) und ihre Nummer
    stelle_id: int
    number: str
    # Frühere Nummern, mit Leerzeichen getrennt
    former_numbers: str = ""
    title: str
    department_id: int | None
    department_name: str
    # Dieselbe Abteilung mit Farbe und Kürzel für ihre Marke
    department_ref: DepartmentRef | None = None
    staff_group: str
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
    # Zur Personalliste: gelistet, fehlt, ausserhalb oder leer (noch kein Abgleich)
    list_status: str = ""


class InventoryPartOut(BaseModel):
    """Was der IT-Bestand an der Stelle hat (nur lesen)."""

    hardware: int
    workplaces: int


class PositionDetailOut(PositionOut):
    events: list[EventOut]
    inventory: InventoryPartOut
    # Abweichungen zu dieser Stelle (Titel und Einzelheiten)
    deviation_details: list[str] = []
    # Dieselben, für den Weg zum Abgleich (`?auswahl=`)
    deviation_keys: list[str] = []


def _event(db: Session, position_id: int, user: CurrentUser | None, text: str) -> None:
    db.add(
        LicPositionEvent(
            position_id=position_id,
            user_name=user.display_name if user else "",
            text=text[:300],
        )
    )


def positions_out(db: Session, rows: list[LicPosition]) -> list[PositionOut]:
    by_position: dict[int, list[str]] = {}
    for item in compute(db):
        if item.position_id is not None:
            by_position.setdefault(item.position_id, []).append(item.kind)
    departments_by_id = department_refs(db)
    pack_rows = {row.id: row for row in packages(db)}
    names = _sku_names(db)
    last = last_list_at(db)
    result: list[PositionOut] = []
    for row in rows:
        planned = sorted(
            (pack_rows[pid] for pid in row.package_ids if pid in pack_rows),
            key=lambda pack: (pack.kind != "basis", pack.sort, pack.name.lower()),
        )
        department = departments_by_id.get(row.department_id or 0)
        result.append(
            PositionOut(
                id=row.id,
                stelle_id=row.inventory_position_id,
                number=row.number,
                former_numbers=row.stelle.former_numbers,
                title=row.title,
                department_id=row.department_id,
                department_name=department.name if department else "",
                department_ref=department,
                staff_group=row.staff_group,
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
                list_status=list_status(row.stelle, last),
            )
        )
    return result


def license_events(db: Session, position_id: int) -> list[EventOut]:
    """Verlauf des Lizenz-Teils einer Stelle (neueste zuerst)."""
    rows = db.scalars(
        select(LicPositionEvent)
        .where(LicPositionEvent.position_id == position_id)
        .order_by(LicPositionEvent.at.desc(), LicPositionEvent.id.desc())
        .limit(100)
    ).all()
    return [EventOut(at=event.at, user_name=event.user_name, text=event.text) for event in rows]


def _inventory_events(db: Session, stelle_id: int) -> list[EventOut]:
    rows = db.execute(
        select(InventoryEvent.occurred_at, InventoryEvent.text, User.display_name)
        .outerjoin(User, User.id == InventoryEvent.user_id)
        .where(InventoryEvent.position_id == stelle_id)
        .order_by(InventoryEvent.occurred_at.desc(), InventoryEvent.id.desc())
        .limit(100)
    ).all()
    return [
        EventOut(at=at, user_name=name or "Werkbank", text=text, source="bestand")
        for at, text, name in rows
    ]


def _count(db: Session, column: InstrumentedAttribute[int | None], value: int) -> int:
    return int(db.scalar(select(func.count()).where(column == value)) or 0)


def inventory_part(db: Session, stelle_id: int) -> InventoryPartOut:
    return InventoryPartOut(
        hardware=_count(db, InventoryHardware.position_id, stelle_id),
        workplaces=_count(db, InventoryWorkplacePosition.position_id, stelle_id),
    )


def _detail(db: Session, row: LicPosition) -> PositionDetailOut:
    base = positions_out(db, [row])[0]
    found = [item for item in compute(db) if item.position_id == row.id]
    events = license_events(db, row.id) + _inventory_events(db, row.inventory_position_id)
    events.sort(key=lambda item: item.at, reverse=True)
    return PositionDetailOut(
        **base.model_dump(),
        deviation_details=[f"{item.title}: {item.detail}" for item in found],
        deviation_keys=[item.key for item in found],
        events=events[:100],
        inventory=inventory_part(db, row.inventory_position_id),
    )


def _check_refs(db: Session, body: PositionIn) -> None:
    if body.department_id is not None and db.get(InventoryDepartment, body.department_id) is None:
        raise HTTPException(status_code=422, detail="Diese Abteilung gibt es nicht.")
    planned_packages(db, body.package_ids)


def planned_packages(db: Session, package_ids: list[int]) -> list[LicPackage]:
    """Die Pakete zu den IDs; prüft, dass es sie gibt und höchstens eines ein Basispaket ist."""
    if not package_ids:
        return []
    # Bis zum Speichern festhalten, damit keins davon gleichzeitig gelöscht wird
    rows = list(
        db.scalars(
            select(LicPackage)
            .where(LicPackage.id.in_(set(package_ids)))
            .order_by(LicPackage.id)
            .with_for_update(read=True, key_share=True)
        )
    )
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


def _apply(db: Session, row: LicPosition, body: PositionIn) -> list[str]:
    """Übernimmt die Angaben und liefert die Texte für den Lizenz-Teil des Verlaufs.

    Was der gemeinsamen Stelle gehört (Bezeichnung, Abteilung, Person …), schreibt
    `record_changes` in deren Verlauf.
    """
    changes: list[str] = []
    for name in SHARED_FIELDS:
        setattr(row, name, getattr(body, name))
    if row.group_label != body.group_label:
        changes.append("Gruppe geändert")
        row.group_label = body.group_label
    new_oid = body.person.oid if body.person else None
    if row.person_oid != new_oid or (not new_oid and row.person_text != body.person_text):
        row.person_oid = new_oid
        row.person_name = body.person.name if body.person else ""
        row.person_upn = body.person.upn if body.person else ""
        row.person_text = "" if body.person else body.person_text
    if body.outside_list is not None:
        row.stelle.outside_list = body.outside_list
    if row.package_ids != body.package_ids:
        planned = planned_packages(db, body.package_ids)
        changes.append(f"Lizenz geplant: {packages_label(planned)}")
        row.packages = planned
    return changes


@router.get("/positions")
def list_positions(
    user: Reader, db: DbDep, department_id: Annotated[int | None, Query(ge=0)] = None
) -> list[PositionOut]:
    """Alle Stellen des gemeinsamen Stellenplans; department_id=0: ohne Abteilung."""
    query = (
        select(LicPosition)
        .join(LicPosition.stelle)
        .order_by(InventoryPosition.name, InventoryPosition.number, LicPosition.id)
    )
    if department_id == 0:
        query = query.where(InventoryPosition.department_id.is_(None))
    elif department_id is not None:
        query = query.where(InventoryPosition.department_id == department_id)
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
    stelle = InventoryPosition(number=next_number(db, "stelle", InventoryPosition), name=body.title)
    row = LicPosition(stelle=stelle)
    _apply(db, row, body)
    db.add(row)
    db.flush()
    _event(db, row.id, user, f"Stelle angelegt, Lizenz geplant: {packages_label(row.packages)}")
    add_staff_event(db, user, "In der Lizenzverwaltung angelegt", position_id=stelle.id)
    if stelle.person_oid or stelle.person_text:
        add_staff_event(db, user, f"Besetzt durch {person_label(stelle)}", position_id=stelle.id)
    _audit(db, request, user, "stelle_angelegt", "stelle", row.id, {"nummer": stelle.number})
    db.commit()
    return _detail(db, row)


class DevicesIn(BaseModel):
    ids: list[BulkId] = Field(min_length=1, max_length=MAX_IDS)


@router.post("/positions/devices")
def read_position_devices(body: DevicesIn, user: Manager, db: DbDep) -> list[PositionDevices]:
    """Geräte an diesen Stellen, über die ein Wechsel der Person entscheidet (nur mit Geräten)."""
    rows = db.scalars(
        select(InventoryPosition)
        .join(LicPosition, LicPosition.inventory_position_id == InventoryPosition.id)
        .where(LicPosition.id.in_(set(body.ids)))
        .order_by(InventoryPosition.number)
    )
    return devices_of(db, rows)


@router.put("/positions/{position_id}")
def update_position(
    request: Request, position_id: PositionId, body: PositionIn, user: Manager, db: DbDep
) -> PositionDetailOut:
    lock_changes(db)
    # Festhalten: Ein gleichzeitiges Löschen wartet und sieht danach, was hier geplant wurde
    row = db.get(LicPosition, position_id, with_for_update=KEEP)
    if row is None:
        raise _not_found()
    _check_refs(db, body)
    devices = change_person(
        db,
        user,
        row.stelle,
        body.person.oid if body.person else None,
        body.person.name if body.person else body.person_text,
        body.devices,
    )
    before = position_state(db, row.stelle)
    changes = _apply(db, row, body)
    for change in changes:
        _event(db, row.id, user, change)
    shared = record_changes(db, user, row.stelle, before, CHANGED_HERE)
    if changes or shared:
        # Audit ohne Namen: nur, welche Angaben sich geändert haben
        details: dict[str, object] = {
            "aenderungen": [f"{field} geändert" for field in shared] + changes,
            **({"geraete": devices} if devices else {}),
        }
        _audit(
            db,
            request,
            user,
            "stelle_geaendert",
            "stelle",
            row.id,
            details,
        )
    db.commit()
    return _detail(db, row)


@router.delete("/positions/{position_id}")
def delete_position(
    request: Request, position_id: PositionId, user: Manager, db: DbDep
) -> dict[str, bool]:
    row = db.get(LicPosition, position_id)
    if row is None:
        raise _not_found()
    stelle_id = row.inventory_position_id
    # Vorgänge der Prüfung zuerst (Sperr-Reihenfolge: Vorgänge vor Stellen); scheitert das
    # Löschen, rollt das mit zurück
    from werkbank.modules.inventory.position_reviews import forget_positions

    forget_positions(db, [stelle_id], user.display_name)
    used = usage(db, {stelle_id})[stelle_id]
    if used.blocker:
        raise HTTPException(status_code=409, detail=used.refusal)
    number = row.number
    db.delete(row.stelle)
    _audit(db, request, user, "stelle_geloescht", "stelle", position_id, {"nummer": number})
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


class LicensePackageOut(BaseModel):
    id: int
    name: str
    group_name: str
    planned: int
    # Mitglieder der Gruppe in Entra; None, solange nicht gelesen
    members: int | None


class LicenseSumOut(BaseModel):
    sku_id: str
    # Eintrag im Tenant (für den Verlauf); None, wenn die Lizenz dort fehlt
    license_id: int | None
    name: str
    planned: int
    planned_split: PlannedSplitOut
    # Aus dem Tenant (gekauft, zugewiesen); None, wenn die Lizenz dort fehlt
    bought: int | None
    assigned: int | None
    free_after_plan: int | None
    next_lifecycle: datetime | None
    # Leer: gekauft, aber noch kein Paket angelegt
    packages: list[LicensePackageOut]


class DepartmentRowOut(BaseModel):
    # Leer: Konten ohne Stelle; sie gehören zu keiner Abteilung
    department: str
    # Farbe und Kürzel dazu
    department_ref: DepartmentRef | None = None
    # Paket → geplante Lizenzen (Stellen und Kontingente)
    counts: dict[int, int]


class OverviewOut(BaseModel):
    # Letzter Abgleich der Lizenzgruppen
    fetched_at: datetime | None
    # Alles, was unter „Zu klären“ offen ist
    todo: int
    licenses: list[LicenseSumOut]
    departments: list[DepartmentRowOut]
    positions: int
    filled: int
    without_license: int


NO_DEPARTMENT = "Ohne Abteilung"


def _todo(db: Session, user: CurrentUser) -> int:
    """Summe der Reiter unter „Zu klären“, die die Person sieht."""
    total = sum(1 for item in compute(db) if item.level == "warnung") + accounts_todo(db)
    if user.has_any_role(Role.LICENSE_MANAGER):
        cases = select(func.count(LicCase.id)).where(LicCase.status == "offen")
        total += (db.scalar(cases) or 0) + open_count(db)
    return total


@router.get("/overview")
def overview(user: Reader, db: DbDep) -> OverviewOut:
    pack_rows = packages(db)
    names = _sku_names(db)
    tenant = {row.sku_id: row for row in db.scalars(select(TenantLicense))}
    rows = list(db.scalars(select(LicPosition)))
    quotas = list(db.scalars(select(LicQuota)))
    accounts = planned_accounts(db)
    dept_names = dict(db.execute(select(InventoryDepartment.id, InventoryDepartment.name)).all())
    free = [row for row in rows if not (row.person_oid or row.person_text)]
    uses = _package_uses(db)
    shared = shared_positions(db)

    def split_of(ids: set[int]) -> PlannedSplitOut:
        """Eine Stelle mit zwei Paketen derselben Lizenz braucht sie nur einmal."""
        planned = [row for row in rows if ids.intersection(row.package_ids)]
        handovers = sum(1 for row in planned if row.inventory_position_id in shared)
        return PlannedSplitOut(
            positions=len(planned) + handovers,
            handovers=handovers,
            free_positions=sum(1 for row in free if ids.intersection(row.package_ids)),
            quotas=sum(quota.amount for quota in quotas if quota.package_id in ids),
            accounts=sum(count for pid, count in accounts.items() if pid in ids),
        )

    # Mit Paket geplante Lizenzen, dazu gekaufte ohne Paket (nur mit Stichtag, also bezahlte)
    skus = {row.sku_id for row in pack_rows} | {
        lic.sku_id for lic in tenant.values() if lic.active and lic.next_lifecycle is not None
    }
    licenses: list[LicenseSumOut] = []
    for sku in skus:
        lic = tenant.get(sku)
        split = split_of({row.id for row in pack_rows if row.sku_id == sku})
        planned = _planned(split)
        licenses.append(
            LicenseSumOut(
                sku_id=sku,
                license_id=lic.id if lic else None,
                name=names.get(sku, sku) or "Pakete ohne erkannte Lizenz",
                planned=planned,
                planned_split=split,
                bought=lic.total if lic else None,
                assigned=lic.consumed if lic else None,
                free_after_plan=(lic.total - planned) if lic else None,
                next_lifecycle=lic.next_lifecycle if lic else None,
                packages=[
                    LicensePackageOut(
                        id=row.id,
                        name=row.name,
                        group_name=row.group_name,
                        planned=_planned(uses.get(row.id)),
                        members=row.members,
                    )
                    for row in pack_rows
                    if row.sku_id == sku
                ],
            )
        )
    licenses.sort(key=lambda row: (not row.packages, not row.sku_id, row.name.lower(), row.sku_id))

    counts: dict[str, dict[int, int]] = {}
    for position in rows:
        name = dept_names.get(position.department_id or 0, "") or NO_DEPARTMENT
        row_counts = counts.setdefault(name, {})
        for package_id in position.package_ids:
            row_counts[package_id] = row_counts.get(package_id, 0) + 1
    for quota in quotas:
        name = dept_names.get(quota.department_id, "") or NO_DEPARTMENT
        row_counts = counts.setdefault(name, {})
        if quota.package_id is not None:
            row_counts[quota.package_id] = row_counts.get(quota.package_id, 0) + quota.amount
    refs = {ref.name: ref for ref in department_refs(db).values()}
    departments = [
        DepartmentRowOut(department=name, department_ref=refs.get(name), counts=values)
        for name, values in sorted(
            counts.items(), key=lambda item: (item[0] == NO_DEPARTMENT, item[0].lower())
        )
        if values
    ]
    if accounts:
        departments.append(DepartmentRowOut(department="", counts=accounts))
    return OverviewOut(
        fetched_at=min((row.fetched_at for row in pack_rows if row.fetched_at), default=None),
        todo=_todo(db, user),
        licenses=licenses,
        departments=departments,
        positions=len(rows),
        filled=len(rows) - len(free),
        without_license=sum(1 for row in rows if not row.packages),
    )
