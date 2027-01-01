"""API des Abgleichs Plan gegen Entra: Abweichungen mit Zusammenhang, Korrekturen, „so lassen“.

Je Abweichung liefert die Liste, was geplant ist und in welchen Lizenzgruppen die Person in
Entra ist, dazu die Stelle bzw. das Kontingent und die möglichen Korrekturen. Korrigieren lässt
sich nur der Plan in der Werkbank; in Entra schreibt die Werkbank nichts (dafür gibt es Gruppe
und Anmeldename zum Kopieren). „Bewusst so lassen“ blendet eine Abweichung aus, bis sich ihre
Einzelheiten ändern.
"""

from collections import Counter
from collections.abc import Collection, Iterable
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_DB_ID, BulkId, BulkResult
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import XLSX_TYPE, Cell, Sheet, workbook
from werkbank.modules.inventory.departments import DepartmentRef, department_refs
from werkbank.modules.inventory.person_change import lock_changes
from werkbank.modules.inventory.successions import by_account, shared_positions
from werkbank.modules.licensing.accounts import planned_accounts
from werkbank.modules.licensing.api import _audit, _event, line, packages_label
from werkbank.modules.licensing.deviations import (
    KINDS,
    Deviation,
    compute,
    is_accepted,
    planned_by_sku,
)
from werkbank.modules.licensing.models import (
    LicDeviationSeen,
    LicGroupMember,
    LicPackage,
    LicPosition,
    LicQuota,
    LicQuotaMember,
)
from werkbank.modules.licensing.sync import packages
from werkbank.modules.tenant.models import TenantLicense
from werkbank.modules.tenant.names import license_name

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
    # Farbe und Kürzel dazu
    department_ref: DepartmentRef | None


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
class Context:
    packs: dict[int, LicPackage]
    groups_of: dict[str, set[int]]
    upn_of: dict[str, str]
    positions: dict[int, LicPosition]
    departments: dict[int, DepartmentRef]
    quotas: dict[int, LicQuota]
    # Was für eine Person insgesamt geplant ist: alle Stellen und Kontingente
    planned_of: dict[str, set[int]]
    # Personen, deren Konto in Entra deaktiviert ist
    disabled: set[str]


def context(db: Session) -> Context:
    packs = {row.id: row for row in db.scalars(select(LicPackage))}
    groups_of: dict[str, set[int]] = {}
    upn_of: dict[str, str] = {}
    disabled: set[str] = set()
    for member in db.scalars(select(LicGroupMember)):
        groups_of.setdefault(member.oid, set()).add(member.package_id)
        upn_of.setdefault(member.oid, member.upn)
        if not member.enabled:
            disabled.add(member.oid)
    positions = {row.id: row for row in db.scalars(select(LicPosition))}
    quotas = {row.id: row for row in db.scalars(select(LicQuota))}
    planned_of: dict[str, set[int]] = {}
    for row in positions.values():
        if row.person_oid:
            planned_of.setdefault(row.person_oid, set()).update(row.package_ids)
    packages_at = {row.inventory_position_id: row.package_ids for row in positions.values()}
    for oid, position_id in by_account(db).items():
        planned_of.setdefault(oid, set()).update(packages_at.get(position_id, []))
    for entry in db.scalars(select(LicQuotaMember)):
        quota = quotas.get(entry.quota_id)
        if quota is not None and quota.package_id is not None:
            planned_of.setdefault(entry.person_oid, set()).add(quota.package_id)
    return Context(
        packs=packs,
        groups_of=groups_of,
        upn_of=upn_of,
        positions=positions,
        departments=department_refs(db),
        quotas=quotas,
        planned_of=planned_of,
        disabled=disabled,
    )


def _group(ctx: Context, package_id: int) -> GroupOut | None:
    pack = ctx.packs.get(package_id)
    if pack is None:
        return None
    return GroupOut(
        package_id=pack.id,
        package_name=pack.name,
        group_oid=pack.group_oid,
        group_name=pack.group_name,
    )


def _groups(ctx: Context, ids: set[int] | list[int]) -> list[GroupOut]:
    found = [_group(ctx, pid) for pid in sorted(ids)]
    return [item for item in found if item is not None]


def _after(ctx: Context, item: Deviation, action: str, packs: list[int]) -> str:
    """Was nach der Korrektur gilt; die Seite zeigt es und schickt es zum Vergleich zurück."""
    quota = ctx.quotas.get(item.quota_id) if item.quota_id else None
    if action == "aus_kontingent" and quota:
        return f"nicht mehr in „{quota.name}“"
    return packages_label([ctx.packs[pid] for pid in packs]) or "keine Lizenz"


def one_basis(ctx: Context, ids: Iterable[int]) -> bool:
    """Geplant sein darf höchstens ein Basispaket."""
    return sum(1 for pid in ids if ctx.packs[pid].kind == "basis") <= 1


def extra_groups(ctx: Context, person_oid: str | None) -> set[int]:
    """Lizenzgruppen der Person, die für sie nirgends geplant sind, weder auf einer anderen
    Stelle noch in einem Kontingent."""
    oid = person_oid or ""
    return ctx.groups_of.get(oid, set()) - ctx.planned_of.get(oid, set())


def _fixes(ctx: Context, item: Deviation) -> list[tuple[str, list[int]]]:
    """Mögliche Korrekturen am Plan der Stelle: (Aktion, Pakete danach)."""
    position = ctx.positions.get(item.position_id) if item.position_id else None
    if item.quota_id is not None and item.person_oid is not None:
        return [("aus_kontingent", position.package_ids if position else [])]
    if position is None:
        return []
    planned = position.package_ids
    groups = ctx.groups_of.get(position.person_oid or "", set())
    extra = extra_groups(ctx, position.person_oid)

    if item.kind == "nicht_in_gruppe" and item.package_id in planned:
        return [("paket_entfernen", [pid for pid in planned if pid != item.package_id])]
    if item.kind == "anderes_paket" and item.package_id in planned:
        # Die Gruppen, in denen die Person ist, ohne Plan: statt des geplanten Pakets
        after = sorted({*[pid for pid in planned if pid != item.package_id], *extra})
        if extra and all(pid in ctx.packs for pid in after) and one_basis(ctx, after):
            return [("paket_tauschen", after)]
        return []
    if item.kind == "ohne_plan" and not planned and groups:
        after = sorted(groups)
        return [("gruppen_uebernehmen", after)] if one_basis(ctx, after) else []
    if item.kind == "ungeplant":
        after = sorted({*planned, *extra})
        if extra and one_basis(ctx, after):
            return [("zusatz_uebernehmen", after)]
    return []


def _out(
    ctx: Context, item: Deviation, seen: dict[str, LicDeviationSeen], accepted: bool
) -> DeviationOut:
    position = ctx.positions.get(item.position_id) if item.position_id else None
    quota = ctx.quotas.get(item.quota_id) if item.quota_id else None
    department = ctx.departments.get(position.department_id or 0) if position else None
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
            department=department.name if department else "",
            department_ref=department,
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
    ctx = context(db)
    return DeviationListOut(
        entries=[
            _out(ctx, item, seen, is_accepted(item, seen))
            for item in compute(db, include_accepted=True)
        ],
        kinds={kind: title for kind, (_, title) in KINDS.items()},
        fetched_at=min(stamps) if stamps else None,
    )


def _hold(db: Session) -> None:
    """Zuerst aufrufen, vor jedem Lesen: Ein gleichzeitiger Personenwechsel, eine zweite Korrektur
    oder das Löschen eines Pakets ist danach fertig und zu sehen, oder wartet auf diese."""
    lock_changes(db)
    db.scalars(
        select(LicPackage).order_by(LicPackage.id).with_for_update(read=True, key_share=True)
    ).all()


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
    ctx = context(db)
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


# Höchstzahl gewählter Zeilen beim Excel-Export
MAX_EXPORT = 20_000
DeviationKey = Annotated[str, Field(min_length=1, max_length=200)]


class DeviationExportIn(BaseModel):
    # None: alle offenen bzw. alle bewusst so gelassenen
    keys: list[DeviationKey] | None = Field(default=None, max_length=MAX_EXPORT)
    accepted: bool = False


LEVEL_LABELS = {"warnung": "Warnung", "hinweis": "Hinweis"}


@router.post("/export")
def export_deviations(
    request: Request, body: DeviationExportIn, user: Reader, db: DbDep
) -> Response:
    """Abweichungen als Excel-Datei: alle offenen, alle gelassenen oder die gewählten."""
    seen = {row.key: row for row in db.scalars(select(LicDeviationSeen))}
    ctx = context(db)
    wanted = None if body.keys is None else set(body.keys)
    table: list[list[Cell]] = [
        [
            "Stufe",
            "Art",
            "Betrifft",
            "Anmeldename",
            "Einzelheiten",
            "Geplant",
            "In Entra",
            "Stelle",
            "Abteilung",
            "Kontingent",
            "Seit",
            "Grund für „so lassen“",
        ]
    ]
    for item in compute(db, include_accepted=True):
        accepted = is_accepted(item, seen)
        chosen = accepted == body.accepted if wanted is None else item.key in wanted
        if not chosen:
            continue
        row = _out(ctx, item, seen, accepted)
        table.append(
            [
                LEVEL_LABELS.get(row.level, row.level),
                row.title,
                row.subject,
                row.person_upn,
                row.detail,
                ", ".join(group.package_name for group in row.planned),
                ", ".join(group.package_name for group in row.in_entra),
                f"{row.position.number} {row.position.title}" if row.position else "",
                row.position.department if row.position else "",
                row.quota_name,
                row.first_seen.date() if row.first_seen else None,
                row.accepted_reason,
            ]
        )
    count = len(table) - 1
    _audit(db, request, user, "abweichungen_exportiert", "abweichung", "mehrere", {"zeilen": count})
    db.commit()
    return Response(
        content=workbook([Sheet(name="Abgleich mit Entra", rows=table)]),
        media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="lizenz-abgleich.xlsx"'},
    )


@router.post("/fix")
def fix(request: Request, body: FixIn, user: Manager, db: DbDep) -> DeviationOut:
    """Korrigiert den Plan der Stelle, wie in der Liste angeboten."""
    _hold(db)
    item = _find(db, body.key)
    if item.position_id is not None:
        # Auch die Stelle selbst: Eine Mehrfachänderung der Pakete ist danach fertig und zu sehen
        db.scalar(
            select(LicPosition.id)
            .where(LicPosition.id == item.position_id)
            .with_for_update(key_share=True)
        )
        db.expire_all()
        item = _find(db, body.key)
    ctx = context(db)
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
    position = db.get(LicPosition, item.position_id)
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
    return _out(context(db), item, seen, False)


class AcceptIn(BaseModel):
    key: str = Field(min_length=1, max_length=200)
    # Einzelheiten, die die Person vor sich hatte: Nur dieser Stand wird so gelassen
    detail: str = Field(max_length=5000)
    reason: str = Field(min_length=1, max_length=300)

    @field_validator("reason")
    @classmethod
    def plain(cls, value: str) -> str:
        value = line(value)
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value


def _seen(db: Session, item: Deviation) -> LicDeviationSeen:
    now = now_utc()
    # Der stündliche Abgleich kann denselben Eintrag gerade anlegen
    db.execute(
        pg_insert(LicDeviationSeen)
        .values(key=item.key, first_seen=now, last_seen=now, baseline=False)
        .on_conflict_do_nothing()
    )
    return db.scalars(
        select(LicDeviationSeen)
        .where(LicDeviationSeen.key == item.key)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one()


def _trace(item: Deviation) -> dict[str, object]:
    """Worum es im Protokoll geht: nur Nummern, keine Namen."""
    found = {
        "art": item.kind,
        "stelle": item.position_id,
        "kontingent": item.quota_id,
        "paket": item.package_id,
    }
    return {key: value for key, value in found.items() if value is not None}


@router.post("/accept")
def accept(request: Request, body: AcceptIn, user: Manager, db: DbDep) -> DeviationOut:
    """Bewusst so lassen: ausgeblendet, bis sich die Einzelheiten ändern."""
    _hold(db)
    item = _find(db, body.key)
    if body.detail != item.detail:
        raise HTTPException(
            status_code=409,
            detail="Der Stand hat sich inzwischen geändert. Lade die Liste neu und prüfe noch mal.",
        )
    row = _seen(db, item)
    row.accepted_at = now_utc()
    row.accepted_by = user.display_name
    row.accepted_reason = body.reason
    row.accepted_detail = item.detail[:500]
    _audit(db, request, user, "abweichung_so_gelassen", "abweichung", item.kind, _trace(item))
    db.commit()
    seen = {entry.key: entry for entry in db.scalars(select(LicDeviationSeen))}
    return _out(context(db), item, seen, True)


class ReopenIn(BaseModel):
    key: str = Field(min_length=1, max_length=200)


@router.post("/reopen")
def reopen(request: Request, body: ReopenIn, user: Manager, db: DbDep) -> DeviationOut:
    """„So lassen“ zurücknehmen."""
    _hold(db)
    item = _find(db, body.key)
    row = _seen(db, item)
    row.accepted_at = None
    row.accepted_by = ""
    row.accepted_reason = ""
    row.accepted_detail = ""
    _audit(db, request, user, "abweichung_wieder_offen", "abweichung", item.kind, _trace(item))
    db.commit()
    seen = {entry.key: entry for entry in db.scalars(select(LicDeviationSeen))}
    return _out(context(db), item, seen, False)


# --- Mehrfach: Gruppen aus Entra in den Plan übernehmen ----------------------------------------

# Höchstzahl je Anfrage; das Fenster zeigt jede Stelle einzeln
MAX_ADOPT = 500
# Abweichungen, bei denen die Person in Gruppen ist, die der Plan nicht kennt
ADOPTABLE = {"anderes_paket", "ohne_plan", "ungeplant"}
SEVERAL_BASIS = "In Entra in mehreren Basispaketen, geplant sein darf nur eines"
PARTLY_ACCEPTED = "An dieser Stelle ist etwas bewusst so gelassen"
SEVERAL_PLACES = "Steht auf mehreren Stellen oder Kontingenten"
NOT_ADOPTABLE = {
    "nicht_in_gruppe": "In keiner weiteren Lizenzgruppe, es gibt nichts zu übernehmen",
    "ohne_stelle": "Hat keine Stelle",
    "kontingent_voll": "Betrifft ein Kontingent, keine einzelne Person",
    "deaktiviert": "Das Konto ist deaktiviert",
    "mehrere_pakete": SEVERAL_BASIS,
    "doppelte_stelle": SEVERAL_PLACES,
    "ueberplant": "Betrifft eine Lizenz, keine einzelne Person",
}

PackageIds = Annotated[list[Annotated[int, Field(ge=1, le=MAX_DB_ID)]], Field(max_length=100)]


class AdoptPreviewIn(BaseModel):
    keys: list[DeviationKey] = Field(min_length=1, max_length=MAX_ADOPT)
    # Im Fenster abgewählte Stellen: stehen weiter in der Liste, zählen aber nicht mit
    skip: list[BulkId] = Field(default=[], max_length=MAX_ADOPT)


class AdoptLine(BaseModel):
    position: PlaceOut
    person_oid: str
    person_name: str
    before: str
    after: str
    # Pakete davor und danach; das Fenster schickt sie zurück, nur dieser Stand wird geändert
    before_ids: list[int]
    after_ids: list[int]


class AdoptBlocked(BaseModel):
    subject: str
    reason: str


class AdoptLicense(BaseModel):
    name: str
    before: int
    after: int
    total: int


class AdoptPreview(BaseModel):
    lines: list[AdoptLine]
    blocked: list[AdoptBlocked]
    # Nur Lizenzen, deren geplante Zahl sich ändert
    licenses: list[AdoptLicense]
    # Abweichungen, die es seit dem Laden der Liste nicht mehr gibt
    gone: int


class AdoptItem(BaseModel):
    position_id: BulkId
    person_oid: str = Field(min_length=1, max_length=36)
    before_ids: PackageIds
    after_ids: PackageIds


class AdoptIn(BaseModel):
    items: list[AdoptItem] = Field(min_length=1, max_length=MAX_ADOPT)


def _adopted(ctx: Context, position: LicPosition) -> list[int]:
    """Plan der Stelle nach dem Übernehmen: ohne Pakete, deren Gruppe der Person fehlt, dafür mit
    ihren ungeplanten Gruppen. Noch nie gelesene Paketgruppen bleiben, über sie weiß man nichts."""
    groups = ctx.groups_of.get(position.person_oid or "", set())
    kept = {
        pid
        for pid in position.package_ids
        if pid in groups or ctx.packs[pid].fetched_at is None or ctx.packs[pid].members is None
    }
    return sorted(kept | extra_groups(ctx, position.person_oid))


def _adopt_blocker(
    ctx: Context, item: Deviation, places: dict[str, int], accepted: bool
) -> str | None:
    """Warum sich zu dieser Abweichung nichts übernehmen lässt; None: es geht."""
    if accepted:
        return "Ist bewusst so gelassen"
    if item.quota_id is not None and item.kind in ADOPTABLE:
        return "Geplant über ein Kontingent, nicht über eine Stelle"
    if item.kind not in ADOPTABLE:
        return NOT_ADOPTABLE.get(item.kind, "Hier gibt es nichts zu übernehmen")
    position = ctx.positions.get(item.position_id or 0)
    if position is None or not position.person_oid:
        return "Hat keine Stelle"
    if position.person_oid in ctx.disabled:
        return NOT_ADOPTABLE["deaktiviert"]
    if places.get(position.person_oid, 0) > 1:
        # Welche Stelle das Paket bekommt, kann nur ein Mensch entscheiden
        return SEVERAL_PLACES
    if not one_basis(ctx, _adopted(ctx, position)):
        return SEVERAL_BASIS
    return None


def _places(db: Session, ctx: Context) -> dict[str, int]:
    """Auf wie vielen Stellen und Kontingenten eine Person steht."""
    counts: Counter[str] = Counter(
        row.person_oid for row in ctx.positions.values() if row.person_oid
    )
    counts.update(db.scalars(select(LicQuotaMember.person_oid)))
    return counts


def _adoptable(
    db: Session, ctx: Context, deviations: list[Deviation], wanted: Collection[str] | None = None
) -> tuple[dict[int, LicPosition], list[AdoptBlocked]]:
    """Stellen, deren Plan sich anpassen lässt (je Stelle einmal, auch bei mehreren
    Abweichungen), und was nicht geht mit Grund. `deviations` sind alle, `wanted` die gewählten."""
    seen = {row.key: row for row in db.scalars(select(LicDeviationSeen))}
    # Übernommen wird der ganze Plan einer Stelle; eine begründete Ausnahme ginge dabei verloren
    kept = {item.position_id for item in deviations if is_accepted(item, seen)} - {None}
    places = _places(db, ctx)
    found: dict[int, LicPosition] = {}
    blocked: dict[tuple[str, str], AdoptBlocked] = {}
    for item in deviations:
        if wanted is not None and item.key not in wanted:
            continue
        reason = _adopt_blocker(ctx, item, places, is_accepted(item, seen))
        if reason is None and item.position_id in kept:
            reason = PARTLY_ACCEPTED
        if reason is None and item.position_id is not None:
            found[item.position_id] = ctx.positions[item.position_id]
        elif reason is not None:
            who = item.person_oid or item.key
            blocked[(who, reason)] = AdoptBlocked(subject=item.subject, reason=reason)
    return found, list(blocked.values())


def _license_change(db: Session, ctx: Context, positions: list[LicPosition]) -> list[AdoptLicense]:
    """Geplante Lizenzen davor und danach, gezählt wie in der Übersicht."""

    def skus(ids: Iterable[int]) -> set[str]:
        return {ctx.packs[pid].sku_id for pid in ids if ctx.packs[pid].sku_id}

    shared = shared_positions(db)
    delta: Counter[str] = Counter()
    for position in positions:
        count = 1 + (position.inventory_position_id in shared)
        delta.update(dict.fromkeys(skus(_adopted(ctx, position)), count))
        delta.subtract(dict.fromkeys(skus(position.package_ids), count))
    changed = {sku: count for sku, count in delta.items() if count}
    if not changed:
        return []
    planned = planned_by_sku(
        list(ctx.positions.values()),
        list(ctx.quotas.values()),
        ctx.packs,
        planned_accounts(db),
        shared,
    )
    rows = [
        AdoptLicense(
            name=license_name(lic.part_number),
            before=planned.get(lic.sku_id, 0),
            after=planned.get(lic.sku_id, 0) + changed[lic.sku_id],
            total=lic.total,
        )
        for lic in db.scalars(select(TenantLicense).where(TenantLicense.sku_id.in_(changed)))
    ]
    return sorted(rows, key=lambda row: row.name.lower())


@router.post("/adopt/preview")
def adopt_preview(body: AdoptPreviewIn, user: Manager, db: DbDep) -> AdoptPreview:
    """Was das Übernehmen der Gruppen aus Entra ändern würde, je Stelle; ändert nichts."""
    wanted = set(body.keys)
    deviations = compute(db, include_accepted=True)
    ctx = context(db)
    found, blocked = _adoptable(db, ctx, deviations, wanted)
    lines = []
    for position in found.values():
        after = _adopted(ctx, position)
        department = ctx.departments.get(position.department_id or 0)
        lines.append(
            AdoptLine(
                position=PlaceOut(
                    id=position.id,
                    number=position.number,
                    title=position.title,
                    department=department.name if department else "",
                    department_ref=department,
                ),
                person_oid=position.person_oid or "",
                person_name=position.person_name or position.person_upn,
                before=packages_label(position.packages),
                after=packages_label([ctx.packs[pid] for pid in after]),
                before_ids=sorted(position.package_ids),
                after_ids=after,
            )
        )
    lines.sort(key=lambda row: (row.person_name.lower(), row.position.id))
    skip = set(body.skip)
    return AdoptPreview(
        lines=lines,
        blocked=sorted(blocked, key=lambda row: (row.reason, row.subject.lower())),
        licenses=_license_change(db, ctx, [row for row in found.values() if row.id not in skip]),
        gone=len(wanted - {item.key for item in deviations}),
    )


@router.post("/adopt")
def adopt(request: Request, body: AdoptIn, user: Manager, db: DbDep) -> BulkResult:
    """Übernimmt die Gruppen aus Entra in den Plan der gewählten Stellen. Geändert wird nur, was
    noch genau so ist wie in der Vorschau; der Rest wird übersprungen und gezählt."""
    wanted = {item.position_id: item for item in body.items}
    # Festhalten, bevor gerechnet wird: Zwei gleichzeitige Übernahmen laufen nacheinander
    _hold(db)
    db.scalars(
        select(LicPosition)
        .where(LicPosition.id.in_(wanted))
        .order_by(LicPosition.id)
        .with_for_update(key_share=True)
        .execution_options(populate_existing=True)
    ).all()
    items = [item for item in compute(db, include_accepted=True) if item.position_id in wanted]
    ctx = context(db)
    found, _ = _adoptable(db, ctx, items)
    changed: list[int] = []
    for position_id, item in sorted(wanted.items()):
        position = found.get(position_id)
        if position is None or position.person_oid != item.person_oid:
            continue
        after = _adopted(ctx, position)
        if sorted(position.package_ids) != sorted(item.before_ids) or after != sorted(
            item.after_ids
        ):
            continue
        before = packages_label(position.packages)
        position.packages = [ctx.packs[pid] for pid in after]
        _event(
            db,
            position.id,
            user,
            f"Lizenz geplant (Abgleich, mehrere Stellen): {before} → "
            f"{packages_label(position.packages)}",
        )
        changed.append(position_id)
    skipped = len(wanted) - len(changed)
    _audit(
        db,
        request,
        user,
        "abweichungen_uebernommen",
        "stelle",
        "mehrere",
        {"stellen": len(changed), "uebersprungen": skipped, "stellen_ids": changed},
    )
    db.commit()
    return BulkResult(affected=len(changed), unchanged=0, skipped=skipped)
