"""Nutzer, Entra-Gruppen, Abgleich und Kosten der Software; Excel-Export der Liste."""

from datetime import date, datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import Money, Sheet, as_cell, download
from werkbank.modules.inventory.models import InventoryDepartment, InventoryPosition
from werkbank.modules.licensing.entra import (
    DirectoryError,
    LicenseDirectory,
    get_directory,
)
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
    single_line,
    unprocessable,
)
from werkbank.modules.software.models import (
    GROUP_PURPOSES,
    Software,
    SoftwareDecision,
    SoftwareGroup,
    SoftwareGroupMember,
    SoftwareQuota,
    SoftwareUser,
)
from werkbank.modules.software.reconcile import KINDS as MISMATCH_KINDS
from werkbank.modules.software.reconcile import Mismatch, mismatches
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


class GroupIn(BaseModel):
    group_oid: str = Field(pattern=OID_PATTERN)
    purpose: Literal[GROUP_PURPOSES] = "lizenz"  # type: ignore[valid-type]
    quota_id: int | None = Field(default=None, ge=1)


class GroupUpdateIn(BaseModel):
    purpose: Literal[GROUP_PURPOSES] = "lizenz"  # type: ignore[valid-type]
    quota_id: int | None = Field(default=None, ge=1)


class GroupOut(BaseModel):
    id: int
    group_oid: str
    name: str
    purpose: str
    quota_id: int | None
    member_count: int | None
    synced_at: datetime | None
    sync_error: str


def groups_out(db: Session, software_id: int) -> list[GroupOut]:
    rows = db.scalars(
        select(SoftwareGroup)
        .where(SoftwareGroup.software_id == software_id)
        .order_by(SoftwareGroup.purpose, func.lower(SoftwareGroup.name))
    ).all()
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
        )
        for g in rows
    ]


@router.get("/choices/groups")
def search_groups(
    user: Manager,
    directory: DirectoryDep,
    q: Annotated[str, Query(min_length=2, max_length=60)],
) -> list[GroupHitOut]:
    """Gruppen in Entra nach Name (Anfang), zur Auswahl an der Software."""
    try:
        hits = directory.search_groups(q)
    except DirectoryError as exc:
        raise _unavailable(exc) from exc
    return [GroupHitOut(oid=h.oid, name=h.name) for h in hits]


@router.get("/{software_id}/groups")
def list_groups(software_id: SoftwareId, user: Reader, db: DbDep) -> list[GroupOut]:
    return groups_out(db, load_software(db, software_id).id)


def _check_group_quota(
    db: Session, row: Software, purpose: str, quota_id: int | None
) -> int | None:
    if purpose != "lizenz":
        return None
    if quota_id is None:
        quotas = quotas_of(db, row.id)
        if len(quotas) == 1:
            return quotas[0].id
        raise unprocessable("Bitte wähle das Kontingent, zu dem die Lizenzgruppe gehört.")
    _quota(db, row.id, quota_id)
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
    _audit(db, request, user, "gruppe_hinzugefuegt", row.id, {"gruppe": oid, "zweck": body.purpose})
    db.commit()
    return groups_out(db, row.id)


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
    group = _group(db, row.id, group_id)
    group.purpose = body.purpose
    group.quota_id = _check_group_quota(db, row, body.purpose, body.quota_id)
    _audit(db, request, user, "gruppe_geaendert", row.id, {"gruppe": group.group_oid})
    db.commit()
    return groups_out(db, row.id)


@router.delete("/{software_id}/groups/{group_id}")
def remove_group(
    request: Request, software_id: SoftwareId, group_id: ItemId, user: Manager, db: DbDep
) -> list[GroupOut]:
    """Nimmt die Gruppe aus der Software; in Entra bleibt sie unverändert."""
    row = load_software(db, software_id)
    group = _group(db, row.id, group_id)
    oid = group.group_oid
    db.delete(group)
    _audit(db, request, user, "gruppe_entfernt", row.id, {"gruppe": oid})
    db.commit()
    return groups_out(db, row.id)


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
    return groups_out(db, row.id)


# --- Nutzerliste --------------------------------------------------------------------------


class UserIn(BaseModel):
    oid: str = Field(pattern=OID_PATTERN)
    name: str = Field(min_length=1, max_length=256)
    upn: str = Field(default="", max_length=256)
    since: date | None = None
    note: str = Field(default="", max_length=300)

    @field_validator("name", "upn", "note")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)


class UserUpdateIn(BaseModel):
    since: date | None = None
    note: str = Field(default="", max_length=300)

    @field_validator("note")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)


class UserOut(BaseModel):
    id: int
    oid: str
    name: str
    upn: str
    since: date | None
    note: str
    entra_state: str
    missing_since: datetime | None
    position: str
    department: str
    # In einer Lizenzgruppe des Kontingents (None: keine abgerufene Lizenzgruppe)
    in_group: bool | None


class UsersOut(BaseModel):
    quota_id: int
    items: list[UserOut]


def _positions(db: Session, oids: set[str]) -> dict[str, tuple[str, str]]:
    """Stelle und Abteilung je Person (erste Stelle nach Nummer)."""
    if not oids:
        return {}
    result: dict[str, tuple[str, str]] = {}
    for position, department in db.execute(
        select(InventoryPosition, InventoryDepartment.name)
        .outerjoin(InventoryDepartment, InventoryDepartment.id == InventoryPosition.department_id)
        .where(func.lower(InventoryPosition.person_oid).in_(oids))
        .order_by(InventoryPosition.number)
    ).all():
        key = (position.person_oid or "").lower()
        result.setdefault(key, (position.name, department or ""))
    return result


def _group_members(db: Session, quota_id: int) -> set[str] | None:
    groups = db.scalars(
        select(SoftwareGroup).where(
            SoftwareGroup.quota_id == quota_id,
            SoftwareGroup.purpose == "lizenz",
            SoftwareGroup.synced_at.is_not(None),
            SoftwareGroup.sync_error == "",
        )
    ).all()
    if not groups:
        return None
    return set(
        db.scalars(
            select(SoftwareGroupMember.oid).where(
                SoftwareGroupMember.group_id.in_([g.id for g in groups])
            )
        ).all()
    )


def users_out(db: Session, quota_id: int) -> UsersOut:
    rows = db.scalars(
        select(SoftwareUser)
        .where(SoftwareUser.quota_id == quota_id)
        .order_by(func.lower(SoftwareUser.name), SoftwareUser.id)
    ).all()
    positions = _positions(db, {r.oid for r in rows})
    members = _group_members(db, quota_id)
    return UsersOut(
        quota_id=quota_id,
        items=[
            UserOut(
                id=r.id,
                oid=r.oid,
                name=r.name,
                upn=r.upn,
                since=r.since,
                note=r.note,
                entra_state=r.entra_state,
                missing_since=r.missing_since,
                position=positions.get(r.oid, ("", ""))[0],
                department=positions.get(r.oid, ("", ""))[1],
                in_group=None if members is None else r.oid in members,
            )
            for r in rows
        ],
    )


@router.get("/{software_id}/quotas/{quota_id}/users")
def list_users(software_id: SoftwareId, quota_id: ItemId, user: Reader, db: DbDep) -> UsersOut:
    row = load_software(db, software_id)
    return users_out(db, _quota(db, row.id, quota_id).id)


def _add_user(db: Session, quota: SoftwareQuota, body: UserIn) -> None:
    oid = body.oid.lower()
    if db.scalar(
        select(SoftwareUser.id).where(SoftwareUser.quota_id == quota.id, SoftwareUser.oid == oid)
    ):
        raise conflict(f"{body.name} steht schon in der Liste.")
    count = db.scalar(
        select(func.count()).select_from(SoftwareUser).where(SoftwareUser.quota_id == quota.id)
    )
    if (count or 0) >= USERS_MAX:
        raise unprocessable("Die Liste ist voll.")
    db.add(
        SoftwareUser(
            quota_id=quota.id,
            oid=oid,
            name=body.name,
            upn=body.upn,
            since=body.since or now_utc().date(),
            note=body.note,
        )
    )
    # Eine Entscheidung „bewusst so lassen“ für diese Person gilt nicht mehr
    db.execute(
        delete(SoftwareDecision).where(
            SoftwareDecision.quota_id == quota.id, SoftwareDecision.oid == oid
        )
    )


@router.post("/{software_id}/quotas/{quota_id}/users", status_code=status.HTTP_201_CREATED)
def add_user(
    request: Request,
    software_id: SoftwareId,
    quota_id: ItemId,
    body: UserIn,
    user: Manager,
    db: DbDep,
) -> UsersOut:
    row = load_software(db, software_id)
    quota = _quota(db, row.id, quota_id)
    _add_user(db, quota, body)
    _audit(db, request, user, "nutzer_hinzugefuegt", row.id, {"kontingent": quota.id})
    db.commit()
    return users_out(db, quota.id)


def _user(db: Session, quota_id: int, user_id: int) -> SoftwareUser:
    entry = db.get(SoftwareUser, user_id)
    if entry is None or entry.quota_id != quota_id:
        raise not_found()
    return entry


@router.put("/{software_id}/quotas/{quota_id}/users/{user_id}")
def update_user(
    request: Request,
    software_id: SoftwareId,
    quota_id: ItemId,
    user_id: ItemId,
    body: UserUpdateIn,
    user: Manager,
    db: DbDep,
) -> UsersOut:
    row = load_software(db, software_id)
    quota = _quota(db, row.id, quota_id)
    entry = _user(db, quota.id, user_id)
    entry.since = body.since
    entry.note = body.note
    _audit(db, request, user, "nutzer_geaendert", row.id, {"kontingent": quota.id})
    db.commit()
    return users_out(db, quota.id)


@router.delete("/{software_id}/quotas/{quota_id}/users/{user_id}")
def remove_user(
    request: Request,
    software_id: SoftwareId,
    quota_id: ItemId,
    user_id: ItemId,
    user: Manager,
    db: DbDep,
) -> UsersOut:
    row = load_software(db, software_id)
    quota = _quota(db, row.id, quota_id)
    entry = _user(db, quota.id, user_id)
    db.execute(
        delete(SoftwareDecision).where(
            SoftwareDecision.quota_id == quota.id, SoftwareDecision.oid == entry.oid
        )
    )
    db.delete(entry)
    _audit(db, request, user, "nutzer_entfernt", row.id, {"kontingent": quota.id})
    db.commit()
    return users_out(db, quota.id)


# --- Abgleich -----------------------------------------------------------------------------


class ActionOut(BaseModel):
    key: str
    label: str
    result: str


class MismatchOut(BaseModel):
    key: str
    kind: str
    kind_label: str
    quota_id: int
    quota_name: str
    oid: str
    name: str
    upn: str
    groups: list[str]
    in_list: bool
    in_group: bool
    decided: bool
    reason: str
    decided_by_oid: str
    decided_by_name: str
    decided_at: datetime | None
    actions: list[ActionOut]


def _actions(item: Mismatch) -> list[ActionOut]:
    if item.decided:
        return [
            ActionOut(
                key="wieder_oeffnen",
                label="Wieder öffnen",
                result="Die Abweichung ist wieder offen.",
            )
        ]
    actions: list[ActionOut] = []
    if item.kind == "nur_gruppe":
        actions.append(
            ActionOut(
                key="in_liste",
                label="In die Nutzerliste aufnehmen",
                result=f"{item.name} steht danach in der Nutzerliste von „{item.quota_name}“.",
            )
        )
    else:
        actions.append(
            ActionOut(
                key="aus_liste",
                label="Aus der Nutzerliste nehmen",
                result=(
                    f"{item.name} steht danach nicht mehr in der Nutzerliste "
                    f"von „{item.quota_name}“."
                ),
            )
        )
    actions.append(
        ActionOut(
            key="bewusst",
            label="Bewusst so lassen",
            result="Die Abweichung verschwindet aus den offenen, bis sich etwas ändert.",
        )
    )
    return actions


def mismatch_out(item: Mismatch) -> MismatchOut:
    return MismatchOut(
        key=item.key,
        kind=item.kind,
        kind_label=MISMATCH_KINDS[item.kind],
        quota_id=item.quota_id,
        quota_name=item.quota_name,
        oid=item.oid,
        name=item.name,
        upn=item.upn,
        groups=list(item.groups),
        in_list=item.kind != "nur_gruppe",
        in_group=item.kind not in ("nur_liste",),
        decided=item.decided,
        reason=item.reason,
        decided_by_oid=item.decided_by_oid,
        decided_by_name=item.decided_by_name,
        decided_at=item.decided_at,
        actions=_actions(item),
    )


@router.get("/{software_id}/mismatches")
def list_mismatches(software_id: SoftwareId, user: Reader, db: DbDep) -> list[MismatchOut]:
    row = load_software(db, software_id)
    return [mismatch_out(item) for item in mismatches(db, [row.id])]


class DecideIn(BaseModel):
    key: str = Field(min_length=5, max_length=80)
    action: Literal["in_liste", "aus_liste", "bewusst", "wieder_oeffnen"]
    reason: str = Field(default="", max_length=300)

    @field_validator("reason")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)


def _decider_oid(db: Session, user: CurrentUser) -> str:
    from werkbank.core.models import User

    return (db.scalar(select(User.entra_oid).where(User.id == user.user_id)) or "").lower()


@router.post("/{software_id}/mismatches/decide")
def decide(
    request: Request, software_id: SoftwareId, body: DecideIn, user: Manager, db: DbDep
) -> list[MismatchOut]:
    """Eine Entscheidung zu einer Abweichung; der Server prüft, ob sie für den Eintrag geht."""
    row = load_software(db, software_id)
    found = next((m for m in mismatches(db, [row.id]) if m.key == body.key), None)
    if found is None:
        raise not_found()
    allowed = {a.key for a in _actions(found)}
    if body.action not in allowed:
        raise conflict("Diese Entscheidung passt nicht (mehr) zu der Abweichung.")
    quota = _quota(db, row.id, found.quota_id)
    if body.action == "in_liste":
        _add_user(
            db,
            quota,
            UserIn(oid=found.oid, name=found.name or found.upn or found.oid, upn=found.upn),
        )
    elif body.action == "aus_liste":
        db.execute(
            delete(SoftwareUser).where(
                SoftwareUser.quota_id == quota.id, SoftwareUser.oid == found.oid
            )
        )
    elif body.action == "bewusst":
        if not body.reason:
            raise unprocessable("Bitte gib einen Grund an.")
        db.add(
            SoftwareDecision(
                quota_id=quota.id,
                oid=found.oid,
                kind=found.kind,
                reason=body.reason,
                decided_by_oid=_decider_oid(db, user),
                decided_by_name=user.display_name[:256],
            )
        )
    else:
        db.execute(
            delete(SoftwareDecision).where(
                SoftwareDecision.quota_id == quota.id,
                SoftwareDecision.oid == found.oid,
                SoftwareDecision.kind == found.kind,
            )
        )
    _audit(
        db,
        request,
        user,
        "abweichung_entschieden",
        row.id,
        {"kontingent": quota.id, "art": found.kind, "entscheidung": body.action},
    )
    db.commit()
    return [mismatch_out(item) for item in mismatches(db, [row.id])]


# --- Kosten je Abteilung ------------------------------------------------------------------


class CostRowOut(BaseModel):
    department: str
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
    positions = _positions(db, {u.oid for u in users})
    index = {q.id: i for i, q in enumerate(quotas)}
    table: dict[str, list[int]] = {}
    for entry in users:
        department = positions.get(entry.oid, ("", ""))[1] or NO_POSITION
        table.setdefault(department, [0] * len(quotas))[index[entry.quota_id]] += 1

    def cents_of(counts: list[int]) -> int:
        return sum(c * (p or 0) for c, p in zip(counts, prices, strict=True))

    rows = [
        CostRowOut(department=name, counts=counts, cents=cents_of(counts))
        for name, counts in sorted(
            table.items(), key=lambda kv: (kv[0] == NO_POSITION, -cents_of(kv[1]), kv[0])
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
                ", ".join(c.name for c in r.responsible),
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
