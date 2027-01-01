"""Entra-Gruppen, Abgleich und Kosten der Software; Excel-Export der Liste."""

from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import Money, Sheet, as_cell, download
from werkbank.modules.inventory.departments import DepartmentRef
from werkbank.modules.licensing.entra import (
    DirectoryError,
    LicenseDirectory,
    get_directory,
)
from werkbank.modules.licensing.group_owners import packages_of_groups
from werkbank.modules.projects.team_api import OID_PATTERN
from werkbank.modules.software.api import (
    MODEL_LABELS,
    contract_price,
    list_software,
    quotas_of,
)
from werkbank.modules.software.common import (
    MODULE,
    ItemId,
    Manager,
    Reader,
    SoftwareId,
    client_ip,
    conflict,
    load_software,
    not_found,
    unprocessable,
)
from werkbank.modules.software.counting import by_number, check_counts_persons
from werkbank.modules.software.follow import LEADER_GROUP, follow_groups, lock_groups
from werkbank.modules.software.models import (
    GROUP_PURPOSES,
    Software,
    SoftwareGroup,
    SoftwareQuota,
    SoftwareUser,
)
from werkbank.modules.software.persons_api import positions_of
from werkbank.modules.software.sync import refresh

router = APIRouter(prefix="/api/software")

GROUPS_MAX = 30
USERS_MAX = 20_000
DirectoryDep = Annotated[LicenseDirectory, Depends(get_directory)]


def _audit(
    db: Session,
    request: Request,
    user: CurrentUser,
    action: str,
    software_id: int,
    details: dict[str, object] | None = None,
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"software.{action}",
        user_id=user.user_id,
        object_type="software",
        object_id=str(software_id),
        ip=client_ip(request),
        details=details,
    )


def _unavailable(exc: DirectoryError) -> HTTPException:
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc))


def _quota(db: Session, software_id: int, quota_id: int) -> SoftwareQuota:
    quota = db.get(SoftwareQuota, quota_id)
    if quota is None or quota.software_id != software_id:
        raise not_found()
    return quota


# --- Entra-Gruppen ------------------------------------------------------------------------


class GroupHitOut(BaseModel):
    oid: str
    name: str
    # Schon Paket in der M365-Lizenzverwaltung: Name, leer ohne Leserecht dort; None: nein
    m365_package: str | None = None


class GroupIn(BaseModel):
    group_oid: str = Field(pattern=OID_PATTERN)
    purpose: Literal[GROUP_PURPOSES] = "lizenz"  # type: ignore[valid-type]
    quota_id: int | None = Field(default=None, ge=1, le=2_000_000_000)


class GroupUpdateIn(BaseModel):
    purpose: Literal[GROUP_PURPOSES] = "lizenz"  # type: ignore[valid-type]
    quota_id: int | None = Field(default=None, ge=1, le=2_000_000_000)


class GroupOut(BaseModel):
    id: int
    group_oid: str
    name: str
    purpose: str
    quota_id: int | None
    member_count: int | None
    synced_at: datetime | None
    sync_error: str
    # Schon Paket in der M365-Lizenzverwaltung (nur bei Lizenzgruppen), wie bei der Suche
    m365_package: str | None = None


def groups_out(db: Session, software_id: int, user: CurrentUser) -> list[GroupOut]:
    rows = db.scalars(
        select(SoftwareGroup)
        .where(SoftwareGroup.software_id == software_id)
        .order_by(SoftwareGroup.purpose, func.lower(SoftwareGroup.name))
    ).all()
    packages = packages_of_groups(db, [g.group_oid for g in rows if g.purpose == "lizenz"], user)
    return [
        GroupOut(
            id=g.id,
            group_oid=g.group_oid,
            name=g.name,
            purpose=g.purpose,
            quota_id=g.quota_id,
            member_count=g.member_count,
            synced_at=g.synced_at,
            sync_error=g.sync_error,
            m365_package=(packages.get(g.group_oid.lower()) if g.purpose == "lizenz" else None),
        )
        for g in rows
    ]


@router.get("/choices/groups")
def search_groups(
    user: Manager,
    db: DbDep,
    directory: DirectoryDep,
    q: Annotated[str, Query(min_length=2, max_length=60)],
) -> list[GroupHitOut]:
    """Gruppen in Entra nach Name (Anfang), zur Auswahl an der Software."""
    try:
        hits = directory.search_groups(q)
    except DirectoryError as exc:
        raise _unavailable(exc) from exc
    packages = packages_of_groups(db, [h.oid for h in hits], user)
    return [
        GroupHitOut(oid=h.oid, name=h.name, m365_package=packages.get(h.oid.lower())) for h in hits
    ]


@router.get("/{software_id}/groups")
def list_groups(software_id: SoftwareId, user: Reader, db: DbDep) -> list[GroupOut]:
    return groups_out(db, load_software(db, software_id).id, user)


def _check_group_quota(
    db: Session, row: Software, purpose: str, quota_id: int | None
) -> int | None:
    if purpose != "lizenz":
        return None
    if quota_id is None:
        quotas = quotas_of(db, row.id)
        if len(quotas) == 1:
            check_counts_persons(db, quotas[0])
            return quotas[0].id
        raise unprocessable("Bitte wähle das Kontingent, zu dem die Lizenzgruppe gehört.")
    check_counts_persons(db, _quota(db, row.id, quota_id))
    return quota_id


@router.post("/{software_id}/groups", status_code=status.HTTP_201_CREATED)
def add_group(
    request: Request,
    software_id: SoftwareId,
    body: GroupIn,
    user: Manager,
    db: DbDep,
    directory: DirectoryDep,
) -> list[GroupOut]:
    row = load_software(db, software_id)
    oid = body.group_oid.lower()
    existing = db.scalars(select(SoftwareGroup).where(SoftwareGroup.software_id == row.id)).all()
    if any(g.group_oid == oid for g in existing):
        raise conflict("Die Gruppe ist schon eingetragen.")
    if len(existing) >= GROUPS_MAX:
        raise unprocessable(f"Eine Software hat höchstens {GROUPS_MAX} Gruppen.")
    quota_id = _check_group_quota(db, row, body.purpose, body.quota_id)
    try:
        info = directory.group(oid)
    except DirectoryError as exc:
        raise _unavailable(exc) from exc
    if info is None:
        raise not_found()
    group = SoftwareGroup(
        software_id=row.id, group_oid=oid, name=info.name, purpose=body.purpose, quota_id=quota_id
    )
    db.add(group)
    db.flush()
    # Mitglieder gleich lesen, damit der Abgleich sofort etwas zeigt
    from werkbank.modules.software.sync import refresh_group

    refresh_group(db, group, directory)
    follow_groups(db, now_utc(), [row.id])
    _audit(db, request, user, "gruppe_hinzugefuegt", row.id, {"gruppe": oid, "zweck": body.purpose})
    db.commit()
    return groups_out(db, row.id, user)


def _check_last_group(db: Session, group: SoftwareGroup) -> None:
    """Ein Kontingent, das der Gruppe folgt, braucht mindestens eine Lizenzgruppe."""
    if group.quota_id is None:
        return
    quota = db.get(SoftwareQuota, group.quota_id, with_for_update=True, populate_existing=True)
    if quota is None or group.purpose != "lizenz" or quota.leader != LEADER_GROUP:
        return
    others = db.scalar(
        select(SoftwareGroup.id)
        .where(
            SoftwareGroup.quota_id == quota.id,
            SoftwareGroup.purpose == "lizenz",
            SoftwareGroup.id != group.id,
        )
        .limit(1)
    )
    if others is None:
        raise conflict(
            f"„{quota.name}“ folgt dieser Gruppe. Stell das Kontingent erst auf „von Hand“ um."
        )


def _group(db: Session, software_id: int, group_id: int) -> SoftwareGroup:
    group = db.get(SoftwareGroup, group_id)
    if group is None or group.software_id != software_id:
        raise not_found()
    return group


@router.put("/{software_id}/groups/{group_id}")
def update_group(
    request: Request,
    software_id: SoftwareId,
    group_id: ItemId,
    body: GroupUpdateIn,
    user: Manager,
    db: DbDep,
) -> list[GroupOut]:
    row = load_software(db, software_id)
    lock_groups(db, row.id)
    group = _group(db, row.id, group_id)
    quota_id = _check_group_quota(db, row, body.purpose, body.quota_id)
    if (body.purpose, quota_id) != (group.purpose, group.quota_id):
        _check_last_group(db, group)
    group.purpose = body.purpose
    group.quota_id = quota_id
    follow_groups(db, now_utc(), [row.id])
    _audit(db, request, user, "gruppe_geaendert", row.id, {"gruppe": group.group_oid})
    db.commit()
    return groups_out(db, row.id, user)


@router.delete("/{software_id}/groups/{group_id}")
def remove_group(
    request: Request, software_id: SoftwareId, group_id: ItemId, user: Manager, db: DbDep
) -> list[GroupOut]:
    """Nimmt die Gruppe aus der Software; in Entra bleibt sie unverändert."""
    row = load_software(db, software_id)
    lock_groups(db, row.id)
    group = _group(db, row.id, group_id)
    oid = group.group_oid
    _check_last_group(db, group)
    db.delete(group)
    follow_groups(db, now_utc(), [row.id])
    _audit(db, request, user, "gruppe_entfernt", row.id, {"gruppe": oid})
    db.commit()
    return groups_out(db, row.id, user)


@router.post("/{software_id}/sync")
def sync_now(
    request: Request,
    software_id: SoftwareId,
    user: Manager,
    db: DbDep,
    directory: DirectoryDep,
) -> list[GroupOut]:
    """„Jetzt abgleichen“: Gruppen und Konten der Nutzerlisten dieser Software neu lesen."""
    row = load_software(db, software_id)
    try:
        # Ohne Verbindung zu Entra meldet schon dieser Aufruf den Grund
        directory.group("00000000-0000-0000-0000-000000000000")
        refresh(db, directory, [row.id])
    except DirectoryError as exc:
        raise _unavailable(exc) from exc
    _audit(db, request, user, "abgeglichen", row.id)
    db.commit()
    return groups_out(db, row.id, user)


# --- Kosten je Abteilung ------------------------------------------------------------------


class CostRowOut(BaseModel):
    department: str
    # Leer bei Zeilen ohne Abteilung („ohne Stelle“, „frei“)
    department_ref: DepartmentRef | None = None
    # Anzahl je Kontingent (gleiche Reihenfolge wie quotas)
    counts: list[int]
    cents: int


class CostsOut(BaseModel):
    quotas: list[dict[str, Any]]
    rows: list[CostRowOut]
    free: CostRowOut | None
    total_cents: int
    # Kontingente ohne Preis zählen nicht mit
    missing_price: list[str]


NO_POSITION = "ohne Stelle"
WITHOUT_PERSONS = "nicht je Person"
FREE = "frei (nicht vergeben)"


@router.get("/{software_id}/costs")
def costs(software_id: SoftwareId, user: Reader, db: DbDep) -> CostsOut:
    """Kosten je Abteilung: Preis je Lizenz des Kontingents mal Personen der Abteilung."""
    row = load_software(db, software_id)
    quotas = quotas_of(db, row.id)
    derived = contract_price(db, row, quotas)
    prices = [q.price_cents if q.price_cents is not None else derived for q in quotas]
    users = db.scalars(
        select(SoftwareUser).where(SoftwareUser.quota_id.in_([q.id for q in quotas]))
    ).all()
    positions = positions_of(db, {u.oid for u in users})
    index = {q.id: i for i, q in enumerate(quotas)}
    table: dict[str, list[int]] = {}
    refs: dict[str, DepartmentRef] = {}
    # Lizenzen ohne Personen lassen sich keiner Abteilung zuordnen
    numbers = by_number(db, quotas)
    for quota in quotas:
        if quota.id in numbers and quota.used:
            table.setdefault(WITHOUT_PERSONS, [0] * len(quotas))[index[quota.id]] = quota.used
    for entry in users:
        found = positions.get(entry.oid, ("", None))[1]
        department = found.name if found else NO_POSITION
        if found:
            refs[department] = found
        table.setdefault(department, [0] * len(quotas))[index[entry.quota_id]] += 1

    def cents_of(counts: list[int]) -> int:
        return sum(c * (p or 0) for c, p in zip(counts, prices, strict=True))

    rows = [
        CostRowOut(
            department=name, department_ref=refs.get(name), counts=counts, cents=cents_of(counts)
        )
        for name, counts in sorted(
            table.items(),
            key=lambda kv: (kv[0] in (NO_POSITION, WITHOUT_PERSONS), -cents_of(kv[1]), kv[0]),
        )
    ]
    free_counts = [
        max((q.quantity or 0) - sum(t[i] for t in table.values()), 0) if q.quantity else 0
        for i, q in enumerate(quotas)
    ]
    free = (
        CostRowOut(department=FREE, counts=free_counts, cents=cents_of(free_counts))
        if any(free_counts)
        else None
    )
    total = sum(r.cents for r in rows) + (free.cents if free else 0)
    return CostsOut(
        quotas=[
            {"id": q.id, "name": q.name, "price_cents": p}
            for q, p in zip(quotas, prices, strict=True)
        ],
        rows=rows,
        free=free,
        total_cents=total,
        missing_price=[q.name for q, p in zip(quotas, prices, strict=True) if p is None],
    )


@router.post("/{software_id}/costs/export")
def export_costs(software_id: SoftwareId, user: Reader, db: DbDep) -> Response:
    data = costs(software_id, user, db)
    row = load_software(db, software_id)
    header: list[Any] = ["Abteilung", *[q["name"] for q in data.quotas], "netto im Jahr"]
    lines: list[list[Any]] = [header]
    for entry in [*data.rows, *([data.free] if data.free else [])]:
        lines.append([entry.department, *entry.counts, Money(entry.cents)])
    lines.append(["Summe", *[None for _ in data.quotas], Money(data.total_cents)])
    write_audit(
        db,
        module=MODULE,
        action="software.kosten_exportiert",
        user_id=user.user_id,
        object_type="software",
        object_id=str(row.id),
        details={"zeilen": len(lines) - 1},
    )
    db.commit()
    return download(
        [Sheet("Kosten je Abteilung", [[as_cell(v) for v in r] for r in lines])],
        "kosten-je-abteilung.xlsx",
    )


# --- Excel-Export der Liste ---------------------------------------------------------------


class ExportIn(BaseModel):
    ids: list[int] | None = Field(default=None, max_length=10_000)


@router.post("/export")
def export_list(body: ExportIn, user: Reader, db: DbDep) -> Response:
    """Die Liste der Software als Excel-Datei (alle oder die genannten)."""
    rows = list_software(user, db)
    if body.ids is not None:
        wanted = set(body.ids)
        rows = [r for r in rows if r.id in wanted]
    lines: list[list[Any]] = [
        [
            "Software",
            "Art",
            "Status",
            "Hersteller",
            "Lizenzmodell",
            "Vergeben",
            "Menge",
            "IT-Budget",
            "Vertrag bzw. Posten",
            "Kündigung bis",
            "Entra-Gruppen",
            "Offene Abweichungen",
            "Zuständig",
        ]
    ]
    for r in rows:
        lines.append(
            [
                r.name,
                "Paket" if r.is_package else "Software",
                r.status,
                r.partner_name,
                MODEL_LABELS.get(r.model, r.model) if r.model else f"{r.quotas} Kontingente",
                r.assigned,
                r.quantity,
                r.budget_link or "nicht verknüpft",
                r.budget_title,
                r.notice_deadline,
                r.groups,
                r.mismatches,
                ", ".join(c.name or f"{c.position_label} (unbesetzt)" for c in r.responsible),
            ]
        )
    write_audit(
        db,
        module=MODULE,
        action="software.liste_exportiert",
        user_id=user.user_id,
        object_type="software",
        details={"zeilen": len(lines) - 1},
    )
    db.commit()
    return download([Sheet("Software", [[as_cell(v) for v in r] for r in lines])], "software.xlsx")
