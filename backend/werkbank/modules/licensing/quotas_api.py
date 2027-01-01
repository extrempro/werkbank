"""API der Kontingente.

Ein Kontingent ist eine feste Menge eines Pakets für eine Abteilung, z. B. für Aushilfen ohne
eigene Stelle. Personen werden aus Entra
zugeordnet; die Prüfung (in der Gruppe, Konto aktiv, doppelt) kommt aus dem Abgleich.
"""

from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_DB_ID, MAX_IDS, BulkId, BulkPreview, BulkResult, Plan
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import XLSX_TYPE, Cell, Sheet, workbook
from werkbank.modules.inventory.departments import DepartmentRef, department_refs
from werkbank.modules.inventory.models import InventoryDepartment, InventoryPosition
from werkbank.modules.inventory.personnel_list import KEEP
from werkbank.modules.licensing.accounts import DELETED_KEEP
from werkbank.modules.licensing.api import PersonIn, _audit, line
from werkbank.modules.licensing.deviations import compute
from werkbank.modules.licensing.models import (
    LicGroupMember,
    LicPackage,
    LicPosition,
    LicQuota,
    LicQuotaMember,
)

router = APIRouter(prefix="/api/licensing")

Manager = Annotated[CurrentUser, Depends(require_roles(Role.LICENSE_MANAGER))]
# Lesen: Lizenz-Leser und Lizenz-Verwalter
Reader = Annotated[CurrentUser, Depends(require_roles(Role.LICENSE_READER, Role.LICENSE_MANAGER))]
QuotaId = Annotated[int, Path(ge=1, le=MAX_DB_ID)]
DepartmentFilter = Annotated[int | None, Query(ge=1, le=MAX_DB_ID)]


class QuotaIn(BaseModel):
    department_id: int = Field(ge=1, le=MAX_DB_ID)
    name: str = Field(min_length=1, max_length=120)
    package_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    amount: int = Field(ge=0, le=100000)
    note: str = Field(default="", max_length=300)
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


class QuotaMemberOut(BaseModel):
    # Kennung der Zuordnung (für die Mehrfachauswahl)
    id: int
    oid: str
    name: str
    upn: str
    added_at: datetime
    added_by: str
    # Ergebnis des Abgleichs: in der Gruppe des Pakets? Konto aktiv?
    in_group: bool | None
    enabled: bool | None
    # In Entra gelöscht: seit wann es fehlt und wann der Eintrag von selbst wegfällt
    missing_since: datetime | None = None
    removed_on: date | None = None
    # In Entra jetzt Gast statt Mitglied: bleibt, bis jemand entscheidet
    guest: bool = False
    # Weitere Hinweise (z. B. doppelt, andere Gruppe)
    hints: list[str]


class QuotaOut(BaseModel):
    id: int
    department_id: int
    department_name: str
    # Dieselbe Abteilung mit Farbe und Kürzel für ihre Marke
    department_ref: DepartmentRef | None = None
    name: str
    package_id: int | None
    package_name: str | None
    amount: int
    note: str
    sort: int
    # Offene Abweichungen zu Personen dieses Kontingents (ohne bewusst so gelassene)
    issues: int
    members: list[QuotaMemberOut]


def _quota_out(db: Session, rows: list[LicQuota]) -> list[QuotaOut]:
    packs = {row.id: row for row in db.scalars(select(LicPackage))}
    departments = department_refs(db)
    synced = {pid for pid, row in packs.items() if row.members is not None}
    group_rows = list(db.scalars(select(LicGroupMember)))
    in_group = {(row.package_id, row.oid) for row in group_rows}
    enabled = {row.oid: row.enabled for row in group_rows}
    # Abweichungen je Person: die dieses Kontingents und die, die an keinem hängen
    found = [item for item in compute(db) if item.person_oid is not None]
    members: dict[int, list[LicQuotaMember]] = {}
    for member in db.scalars(
        select(LicQuotaMember)
        .where(LicQuotaMember.quota_id.in_([row.id for row in rows]))
        .order_by(func.lower(LicQuotaMember.person_name), LicQuotaMember.id)
    ):
        members.setdefault(member.quota_id, []).append(member)
    result: list[QuotaOut] = []
    for row in rows:
        pack = packs.get(row.package_id) if row.package_id else None
        department = departments.get(row.department_id)
        result.append(
            QuotaOut(
                id=row.id,
                department_id=row.department_id,
                department_name=department.name if department else "",
                department_ref=department,
                name=row.name,
                package_id=row.package_id,
                package_name=pack.name if pack else None,
                amount=row.amount,
                note=row.note,
                sort=row.sort,
                issues=sum(1 for item in found if item.quota_id == row.id),
                members=[
                    QuotaMemberOut(
                        id=member.id,
                        oid=member.person_oid,
                        name=member.person_name,
                        upn=member.person_upn,
                        added_at=member.added_at,
                        added_by=member.added_by,
                        in_group=(
                            (row.package_id, member.person_oid) in in_group
                            if row.package_id in synced
                            else None
                        ),
                        enabled=enabled.get(member.person_oid),
                        missing_since=member.missing_since,
                        removed_on=(
                            (member.missing_since + DELETED_KEEP).date()
                            if member.missing_since
                            else None
                        ),
                        guest=member.is_guest and member.missing_since is None,
                        hints=sorted(
                            {
                                f"{item.title}: {item.detail}"
                                for item in found
                                if item.person_oid == member.person_oid
                                and (
                                    item.quota_id in (row.id, None)
                                    or item.kind == "doppelte_stelle"
                                )
                                and item.kind not in ("nicht_in_gruppe", "jetzt_gast")
                            }
                        ),
                    )
                    for member in members.get(row.id, [])
                ],
            )
        )
    return result


def _check_refs(db: Session, body: QuotaIn) -> None:
    # Festhalten, damit Abteilung und Paket nicht gleichzeitig gelöscht werden
    if db.get(InventoryDepartment, body.department_id, with_for_update=KEEP) is None:
        raise HTTPException(status_code=422, detail="Diese Abteilung gibt es nicht.")
    if (
        body.package_id is not None
        and db.get(LicPackage, body.package_id, with_for_update=KEEP) is None
    ):
        raise HTTPException(status_code=422, detail="Dieses Paket gibt es nicht.")


def quota_rows(db: Session, department_id: int | None) -> list[LicQuota]:
    query = (
        select(LicQuota)
        .join(InventoryDepartment, InventoryDepartment.id == LicQuota.department_id)
        .order_by(InventoryDepartment.name, LicQuota.sort, LicQuota.name, LicQuota.id)
    )
    if department_id is not None:
        query = query.where(LicQuota.department_id == department_id)
    return list(db.scalars(query))


@router.get("/quotas")
def list_quotas(user: Reader, db: DbDep, department_id: DepartmentFilter = None) -> list[QuotaOut]:
    """Kontingente aller Abteilungen (oder einer), nach Abteilung sortiert."""
    return _quota_out(db, quota_rows(db, department_id))


class PlaceRef(BaseModel):
    id: int
    name: str


class PlacesOut(BaseModel):
    """Wo eine Person schon steht, für die Warnung beim Zuordnen."""

    positions: list[PlaceRef]
    quotas: list[PlaceRef]


@router.get("/people/{oid}/places")
def person_places(
    oid: Annotated[str, Path(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")],
    user: Manager,
    db: DbDep,
) -> PlacesOut:
    positions = db.scalars(
        select(LicPosition)
        .join(InventoryPosition, InventoryPosition.id == LicPosition.inventory_position_id)
        .where(func.lower(InventoryPosition.person_oid) == oid.lower())
        .order_by(InventoryPosition.number)
    )
    quotas = db.scalars(
        select(LicQuota)
        .join(LicQuotaMember, LicQuotaMember.quota_id == LicQuota.id)
        .where(func.lower(LicQuotaMember.person_oid) == oid.lower())
        .order_by(LicQuota.name, LicQuota.id)
    )
    return PlacesOut(
        positions=[PlaceRef(id=row.id, name=f"{row.number} {row.title}") for row in positions],
        quotas=[PlaceRef(id=row.id, name=row.name) for row in quotas],
    )


@router.post("/quotas", status_code=status.HTTP_201_CREATED)
def create_quota(request: Request, body: QuotaIn, user: Manager, db: DbDep) -> QuotaOut:
    _check_refs(db, body)
    row = LicQuota(**body.model_dump())
    db.add(row)
    db.flush()
    _audit(db, request, user, "kontingent_angelegt", "kontingent", row.id)
    db.commit()
    return _quota_out(db, [row])[0]


def _locked(db: Session, quota_id: int) -> LicQuota:
    """Kontingent, bis zum Speichern gesperrt: Änderungen an ihm laufen nacheinander."""
    row = db.get(LicQuota, quota_id, with_for_update=True, populate_existing=True)
    if row is None:
        raise HTTPException(status_code=404, detail="Nicht gefunden")
    return row


@router.put("/quotas/{quota_id}")
def update_quota(
    request: Request, quota_id: QuotaId, body: QuotaIn, user: Manager, db: DbDep
) -> QuotaOut:
    if db.get(LicQuota, quota_id) is None:
        raise HTTPException(status_code=404, detail="Nicht gefunden")
    # Erst Abteilung und Paket, dann das Kontingent: gleiche Reihenfolge wie beim Löschen dort
    _check_refs(db, body)
    row = _locked(db, quota_id)
    for key, value in body.model_dump().items():
        setattr(row, key, value)
    _audit(db, request, user, "kontingent_geaendert", "kontingent", row.id)
    db.commit()
    return _quota_out(db, [row])[0]


@router.delete("/quotas/{quota_id}")
def delete_quota(request: Request, quota_id: QuotaId, user: Manager, db: DbDep) -> dict[str, bool]:
    row = _locked(db, quota_id)
    db.delete(row)
    _audit(db, request, user, "kontingent_geloescht", "kontingent", quota_id)
    db.commit()
    return {"ok": True}


@router.post("/quotas/{quota_id}/members", status_code=status.HTTP_201_CREATED)
def add_member(
    request: Request, quota_id: QuotaId, body: PersonIn, user: Manager, db: DbDep
) -> QuotaOut:
    row = _locked(db, quota_id)
    exists = db.scalar(
        select(LicQuotaMember.id).where(
            LicQuotaMember.quota_id == row.id, LicQuotaMember.person_oid == body.oid
        )
    )
    if exists:
        raise HTTPException(status_code=409, detail="Die Person ist schon in diesem Kontingent.")
    db.add(
        LicQuotaMember(
            quota_id=row.id,
            person_oid=body.oid,
            person_name=body.name,
            person_upn=body.upn,
            added_by=user.display_name[:200],
        )
    )
    _audit(db, request, user, "kontingent_person_zugeordnet", "kontingent", row.id)
    db.commit()
    return _quota_out(db, [row])[0]


@router.delete("/quotas/{quota_id}/members/{oid}")
def remove_member(
    request: Request,
    quota_id: QuotaId,
    oid: Annotated[str, Path(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")],
    user: Manager,
    db: DbDep,
) -> QuotaOut:
    row = _locked(db, quota_id)
    member = db.scalar(
        select(LicQuotaMember)
        .where(LicQuotaMember.quota_id == row.id, LicQuotaMember.person_oid == oid.lower())
        .with_for_update()
    )
    if member is None:
        raise HTTPException(status_code=404, detail="Nicht gefunden")
    db.delete(member)
    _audit(db, request, user, "kontingent_person_entfernt", "kontingent", row.id)
    db.commit()
    return _quota_out(db, [row])[0]


# --- Mehrere Personen eines Kontingents auf einmal (design.md „Mehrfachbearbeitung und Export“)


class MemberBulk(BaseModel):
    # Kennungen der Zuordnungen (QuotaMemberOut.id) in diesem Kontingent
    ids: list[BulkId] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["entfernen", "verschieben"]
    target_quota_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)


def _member_plan(
    db: Session, quota_id: int, body: MemberBulk, lock: bool = False
) -> tuple[LicQuota, LicQuota | None, Plan, dict[int, LicQuotaMember]]:
    chosen = select(LicQuotaMember).where(
        LicQuotaMember.quota_id == quota_id, LicQuotaMember.id.in_(set(body.ids))
    )
    if lock:
        # Beide Kontingente in fester Reihenfolge, dann die Personen: Was gleich gilt, steht fest
        ids = {quota_id, body.target_quota_id or quota_id}
        db.scalars(
            select(LicQuota).where(LicQuota.id.in_(ids)).order_by(LicQuota.id).with_for_update()
        ).all()
        chosen = chosen.order_by(LicQuotaMember.id).with_for_update()
    quota = db.get(LicQuota, quota_id)
    if quota is None:
        raise HTTPException(status_code=404, detail="Nicht gefunden")
    target: LicQuota | None = None
    if body.action == "verschieben":
        target = db.get(LicQuota, body.target_quota_id) if body.target_quota_id else None
        if target is None:
            raise HTTPException(status_code=422, detail="Wähle ein anderes Kontingent.")
        if target.id == quota.id:
            raise HTTPException(
                status_code=422, detail="Die Personen sind schon in diesem Kontingent."
            )
    members = {member.id: member for member in db.scalars(chosen)}
    in_target = (
        set(
            db.scalars(
                select(LicQuotaMember.person_oid).where(LicQuotaMember.quota_id == target.id)
            )
        )
        if target
        else set()
    )
    plan = Plan(delete=body.action == "entfernen")
    for member_id in dict.fromkeys(body.ids):
        member = members.get(member_id)
        if member is None:
            plan.add_blocked(member_id, "nicht (mehr) in diesem Kontingent")
        elif target is not None and member.person_oid in in_target:
            plan.add_blocked(member_id, f"schon in {target.name}")
        else:
            plan.add_change(
                member.id,
                member.person_name or member.person_upn,
                quota.name,
                target.name if target else "entfernt",
            )
    return quota, target, plan, members


@router.post("/quotas/{quota_id}/members/bulk/preview")
def preview_member_bulk(
    quota_id: QuotaId, body: MemberBulk, user: Manager, db: DbDep
) -> BulkPreview:
    _quota, _target, plan, _members = _member_plan(db, quota_id, body)
    return plan.preview(len(set(body.ids)))


@router.post("/quotas/{quota_id}/members/bulk/apply")
def apply_member_bulk(
    request: Request, quota_id: QuotaId, body: MemberBulk, user: Manager, db: DbDep
) -> BulkResult:
    quota, target, plan, members = _member_plan(db, quota_id, body, lock=True)
    for member_id in plan.change:
        member = members[member_id]
        if target is None:
            db.delete(member)
        else:
            member.quota_id = target.id
    if plan.change:
        details: dict[str, object] = {"personen": len(plan.change)}
        if target is not None:
            details["ziel"] = target.id
        _audit(
            db,
            request,
            user,
            "kontingent_personen_verschoben" if target else "kontingent_personen_entfernt",
            "kontingent",
            quota.id,
            details,
        )
    db.commit()
    return plan.result()


def _yes_no(value: bool | None) -> str:
    if value is None:
        return "unbekannt"
    return "ja" if value else "nein"


@router.post("/quotas/export")
def export_quotas(
    request: Request, user: Reader, db: DbDep, department_id: DepartmentFilter = None
) -> Response:
    """Kontingente als Excel: ein Blatt Kontingente, ein Blatt Personen."""
    rows = list_quotas(user, db, department_id)
    quotas: list[list[Cell]] = [
        ["Abteilung", "Kontingent", "Paket", "Menge", "Zugeordnet", "Frei", "Überbucht", "Notiz"]
    ]
    people: list[list[Cell]] = [
        [
            "Abteilung",
            "Kontingent",
            "Paket",
            "Person",
            "Anmeldename",
            "In der Paketgruppe",
            "Konto aktiv",
            "Hinweise",
            "Zugeordnet am",
            "Zugeordnet von",
        ]
    ]
    for row in rows:
        assigned = len(row.members)
        quotas.append(
            [
                row.department_name,
                row.name,
                row.package_name or "kein Paket",
                row.amount,
                assigned,
                max(row.amount - assigned, 0),
                assigned - row.amount if assigned > row.amount else None,
                row.note or None,
            ]
        )
        for member in row.members:
            people.append(
                [
                    row.department_name,
                    row.name,
                    row.package_name or "kein Paket",
                    member.name or None,
                    member.upn or None,
                    _yes_no(member.in_group),
                    "gelöscht"
                    if member.missing_since
                    else "jetzt Gast"
                    if member.guest
                    else _yes_no(member.enabled),
                    "; ".join(member.hints) or None,
                    member.added_at.date(),
                    member.added_by or None,
                ]
            )
    _audit(
        db,
        request,
        user,
        "kontingente_exportiert",
        "abteilung",
        department_id or "alle",
        {"kontingente": len(rows), "personen": len(people) - 1},
    )
    db.commit()
    return Response(
        content=workbook(
            [Sheet(name="Kontingente", rows=quotas), Sheet(name="Personen", rows=people)]
        ),
        media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="kontingente.xlsx"'},
    )
