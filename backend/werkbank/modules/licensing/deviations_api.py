"""API des Abgleichs Plan gegen Entra: Abweichungen mit Zusammenhang, Korrekturen, „so lassen“.

Je Abweichung liefert die Liste, was geplant ist und in welchen Lizenzgruppen die Person in
Entra ist, dazu die Stelle bzw. das Kontingent und die möglichen Korrekturen. Korrigieren lässt
sich nur der Plan in der Werkbank; in Entra schreibt die Werkbank nichts (dafür gibt es Gruppe
und Anmeldename zum Kopieren). „Bewusst so lassen“ blendet eine Abweichung aus, bis sich ihre
Einzelheiten ändern.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_DB_ID
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.inventory.models import InventoryDepartment
from werkbank.modules.inventory.personnel_list import KEEP
from werkbank.modules.licensing.api import _audit, _event, line, packages_label
from werkbank.modules.licensing.deviations import KINDS, Deviation, compute, is_accepted
from werkbank.modules.licensing.models import (
    LicDeviationSeen,
    LicGroupMember,
    LicPackage,
    LicPosition,
    LicQuota,
    LicQuotaMember,
)
from werkbank.modules.licensing.sync import packages

router = APIRouter(prefix="/api/licensing/deviations")

Manager = Annotated[CurrentUser, Depends(require_roles(Role.LICENSE_MANAGER))]
Reader = Annotated[CurrentUser, Depends(require_roles(Role.LICENSE_READER, Role.LICENSE_MANAGER))]

# Korrekturen am Plan: Aktion → Beschriftung
FIX_LABELS = {
    "paket_tauschen": "Plan an Entra anpassen",
    "paket_entfernen": "Paket aus dem Plan nehmen",
    "gruppen_uebernehmen": "Gruppen aus Entra in den Plan übernehmen",
    "zusatz_uebernehmen": "Gruppe aus Entra in den Plan übernehmen",
    "aus_kontingent": "Person aus dem Kontingent nehmen",
}


class GroupOut(BaseModel):
    package_id: int
    package_name: str
    group_oid: str
    group_name: str


class PlaceOut(BaseModel):
    id: int
    number: str
    title: str
    department: str


class FixOut(BaseModel):
    action: str
    label: str
    # Was danach gilt, z. B. „E3 limited“
    after: str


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
    person_oid: str | None
    person_upn: str
    first_seen: datetime | None
    # Nach dem ersten Abgleich dazugekommen
    new: bool
    # Geplant (Stelle bzw. Kontingent) und in Entra (Lizenzgruppen der Person)
    planned: list[GroupOut]
    in_entra: list[GroupOut]
    position: PlaceOut | None
    quota_name: str
    fixes: list[FixOut]
    accepted: bool
    accepted_at: datetime | None
    accepted_by: str
    accepted_reason: str


class DeviationListOut(BaseModel):
    entries: list[DeviationOut]
    kinds: dict[str, str]
    # Ältester Stand der Paketgruppen; None, solange nichts gelesen wurde
    fetched_at: datetime | None


@dataclass
class _Context:
    packs: dict[int, LicPackage]
    groups_of: dict[str, set[int]]
    upn_of: dict[str, str]
    positions: dict[int, LicPosition]
    departments: dict[int, str]
    quotas: dict[int, LicQuota]


def _context(db: Session) -> _Context:
    packs = {row.id: row for row in db.scalars(select(LicPackage))}
    groups_of: dict[str, set[int]] = {}
    upn_of: dict[str, str] = {}
    for member in db.scalars(select(LicGroupMember)):
        groups_of.setdefault(member.oid, set()).add(member.package_id)
        upn_of.setdefault(member.oid, member.upn)
    return _Context(
        packs=packs,
        groups_of=groups_of,
        upn_of=upn_of,
        positions={row.id: row for row in db.scalars(select(LicPosition))},
        departments={row.id: row.name for row in db.scalars(select(InventoryDepartment))},
        quotas={row.id: row for row in db.scalars(select(LicQuota))},
    )


def _group(ctx: _Context, package_id: int) -> GroupOut | None:
    pack = ctx.packs.get(package_id)
    if pack is None:
        return None
    return GroupOut(
        package_id=pack.id,
        package_name=pack.name,
        group_oid=pack.group_oid,
        group_name=pack.group_name,
    )


def _groups(ctx: _Context, ids: set[int] | list[int]) -> list[GroupOut]:
    found = [_group(ctx, pid) for pid in sorted(ids)]
    return [item for item in found if item is not None]


def _after(ctx: _Context, item: Deviation, action: str, packs: list[int]) -> str:
    """Was nach der Korrektur gilt; die Seite zeigt es und schickt es zum Vergleich zurück."""
    quota = ctx.quotas.get(item.quota_id) if item.quota_id else None
    if action == "aus_kontingent" and quota:
        return f"nicht mehr in „{quota.name}“"
    return packages_label([ctx.packs[pid] for pid in packs]) or "keine Lizenz"


def _fixes(ctx: _Context, item: Deviation) -> list[tuple[str, list[int]]]:
    """Mögliche Korrekturen am Plan der Stelle: (Aktion, Pakete danach)."""
    position = ctx.positions.get(item.position_id) if item.position_id else None
    if item.quota_id is not None and item.person_oid is not None:
        return [("aus_kontingent", position.package_ids if position else [])]
    if position is None:
        return []
    planned = position.package_ids
    groups = ctx.groups_of.get(position.person_oid or "", set())

    def one_basis(ids: list[int]) -> bool:
        return sum(1 for pid in ids if ctx.packs[pid].kind == "basis") <= 1

    if item.kind == "nicht_in_gruppe" and item.package_id in planned:
        return [("paket_entfernen", [pid for pid in planned if pid != item.package_id])]
    if item.kind == "anderes_paket" and item.package_id in planned:
        # Die Gruppen, in denen die Person ist, ohne Plan: statt des geplanten Pakets
        extra = sorted(groups - set(planned))
        after = sorted({*[pid for pid in planned if pid != item.package_id], *extra})
        if extra and all(pid in ctx.packs for pid in after) and one_basis(after):
            return [("paket_tauschen", after)]
        return []
    if item.kind == "ohne_plan" and not planned and groups:
        after = sorted(groups)
        return [("gruppen_uebernehmen", after)] if one_basis(after) else []
    if item.kind == "ungeplant":
        extra = sorted(groups - set(planned))
        after = sorted({*planned, *extra})
        if extra and one_basis(after):
            return [("zusatz_uebernehmen", after)]
    return []


def _out(
    ctx: _Context, item: Deviation, seen: dict[str, LicDeviationSeen], accepted: bool
) -> DeviationOut:
    position = ctx.positions.get(item.position_id) if item.position_id else None
    quota = ctx.quotas.get(item.quota_id) if item.quota_id else None
    if position is not None:
        planned = _groups(ctx, position.package_ids)
    elif quota is not None and quota.package_id is not None:
        planned = _groups(ctx, [quota.package_id])
    else:
        planned = []
    oid = item.person_oid or (position.person_oid if position else None)
    row = seen.get(item.key)
    return DeviationOut(
        key=item.key,
        kind=item.kind,
        level=item.level,
        title=item.title,
        subject=item.subject,
        detail=item.detail,
        position_id=item.position_id,
        package_id=item.package_id,
        quota_id=item.quota_id,
        person_oid=oid,
        person_upn=(ctx.upn_of.get(oid, "") if oid else "")
        or (position.person_upn if position else ""),
        first_seen=row.first_seen if row else None,
        new=row is not None and not row.baseline,
        planned=planned,
        in_entra=_groups(ctx, ctx.groups_of.get(oid, set())) if oid else [],
        position=PlaceOut(
            id=position.id,
            number=position.number,
            title=position.title,
            department=ctx.departments.get(position.department_id or 0, ""),
        )
        if position
        else None,
        quota_name=quota.name if quota else "",
        fixes=[
            FixOut(
                action=action,
                label=FIX_LABELS[action],
                after=_after(ctx, item, action, after),
            )
            for action, after in _fixes(ctx, item)
        ],
        accepted=accepted,
        accepted_at=row.accepted_at if accepted and row else None,
        accepted_by=row.accepted_by if accepted and row else "",
        accepted_reason=row.accepted_reason if accepted and row else "",
    )


@router.get("")
def list_deviations(user: Reader, db: DbDep) -> DeviationListOut:
    seen = {row.key: row for row in db.scalars(select(LicDeviationSeen))}
    stamps = [row.fetched_at for row in packages(db) if row.fetched_at is not None]
    ctx = _context(db)
    return DeviationListOut(
        entries=[
            _out(ctx, item, seen, is_accepted(item, seen))
            for item in compute(db, include_accepted=True)
        ],
        kinds={kind: title for kind, (_, title) in KINDS.items()},
        fetched_at=min(stamps) if stamps else None,
    )


def _find(db: Session, key: str) -> Deviation:
    for item in compute(db, include_accepted=True):
        if item.key == key:
            return item
    raise HTTPException(
        status_code=404, detail="Diese Abweichung gibt es nicht mehr. Lade die Liste neu."
    )


class FixIn(BaseModel):
    key: str = Field(min_length=1, max_length=200)
    # Was die Liste angekündigt hat (`after` und `quota_id`): Nur das wird ausgeführt
    after: str = Field(max_length=1000)
    quota_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    action: Literal[
        "paket_tauschen",
        "paket_entfernen",
        "gruppen_uebernehmen",
        "zusatz_uebernehmen",
        "aus_kontingent",
    ]


def _leave_quota(request: Request, user: CurrentUser, db: Session, item: Deviation) -> DeviationOut:
    """Person aus dem Kontingent nehmen; in Entra ändert sich nichts."""
    member = db.scalar(
        select(LicQuotaMember)
        .where(
            LicQuotaMember.quota_id == item.quota_id, LicQuotaMember.person_oid == item.person_oid
        )
        .with_for_update()
    )
    if member is None:
        raise HTTPException(status_code=409, detail="Die Person ist nicht mehr im Kontingent.")
    ctx = _context(db)
    seen = {row.key: row for row in db.scalars(select(LicDeviationSeen))}
    result = _out(ctx, item, seen, False)
    db.delete(member)
    _audit(
        db,
        request,
        user,
        "kontingent_person_entfernt",
        "kontingent",
        item.quota_id,
        {"art": item.kind},
    )
    db.commit()
    return result


@router.post("/fix")
def fix(request: Request, body: FixIn, user: Manager, db: DbDep) -> DeviationOut:
    """Korrigiert den Plan der Stelle, wie in der Liste angeboten."""
    item = _find(db, body.key)
    ctx = _context(db)
    chosen = dict(_fixes(ctx, item)).get(body.action)
    if chosen is not None and (
        body.after != _after(ctx, item, body.action, chosen)
        or (body.action == "aus_kontingent" and body.quota_id != item.quota_id)
    ):
        raise HTTPException(
            status_code=409,
            detail="Der Stand hat sich inzwischen geändert. Lade die Liste neu und prüfe noch mal.",
        )
    if chosen is not None and body.action == "aus_kontingent":
        return _leave_quota(request, user, db, item)
    if chosen is None or item.position_id is None:
        raise HTTPException(status_code=422, detail="Diese Korrektur passt nicht zur Abweichung.")
    # Festhalten, damit die Stelle nicht gleichzeitig gelöscht wird
    position = db.get(LicPosition, item.position_id, with_for_update=KEEP, populate_existing=True)
    if position is None:
        raise HTTPException(status_code=404, detail="Die Stelle gibt es nicht mehr.")
    before = packages_label(position.packages) or "keine Lizenz"
    position.packages = [ctx.packs[pid] for pid in chosen]
    after = packages_label(position.packages) or "keine Lizenz"
    _event(db, position.id, user, f"Lizenz geplant (Abgleich): {before} → {after}")
    _audit(
        db,
        request,
        user,
        "abweichung_korrigiert",
        "stelle",
        position.id,
        {"art": item.kind, "aktion": body.action},
    )
    db.commit()
    seen = {row.key: row for row in db.scalars(select(LicDeviationSeen))}
    return _out(_context(db), item, seen, False)


class AcceptIn(BaseModel):
    key: str = Field(min_length=1, max_length=200)
    reason: str = Field(min_length=1, max_length=300)

    @field_validator("reason")
    @classmethod
    def plain(cls, value: str) -> str:
        value = line(value)
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value


def _seen(db: Session, item: Deviation) -> LicDeviationSeen:
    row = db.get(LicDeviationSeen, item.key)
    if row is None:
        now = now_utc()
        row = LicDeviationSeen(key=item.key, first_seen=now, last_seen=now, baseline=False)
        db.add(row)
    return row


@router.post("/accept")
def accept(request: Request, body: AcceptIn, user: Manager, db: DbDep) -> DeviationOut:
    """Bewusst so lassen: ausgeblendet, bis sich die Einzelheiten ändern."""
    item = _find(db, body.key)
    row = _seen(db, item)
    row.accepted_at = now_utc()
    row.accepted_by = user.display_name
    row.accepted_reason = body.reason
    row.accepted_detail = item.detail[:500]
    _audit(db, request, user, "abweichung_so_gelassen", "abweichung", item.kind, None)
    db.commit()
    seen = {entry.key: entry for entry in db.scalars(select(LicDeviationSeen))}
    return _out(_context(db), item, seen, True)


class ReopenIn(BaseModel):
    key: str = Field(min_length=1, max_length=200)


@router.post("/reopen")
def reopen(request: Request, body: ReopenIn, user: Manager, db: DbDep) -> DeviationOut:
    """„So lassen“ zurücknehmen."""
    item = _find(db, body.key)
    row = _seen(db, item)
    row.accepted_at = None
    row.accepted_by = ""
    row.accepted_reason = ""
    row.accepted_detail = ""
    _audit(db, request, user, "abweichung_wieder_offen", "abweichung", item.kind, None)
    db.commit()
    seen = {entry.key: entry for entry in db.scalars(select(LicDeviationSeen))}
    return _out(_context(db), item, seen, False)
