"""Vorgänge „Zusammenführung prüfen“ aus dem Zusammenlegen der Stellenpläne (Migration 0139).

Für IT-Bestand und Lizenzverwaltung (Rollen Bestand.Editor oder Lizenzen.Verwaltung). Arten und
was man tun kann (der Server bietet je Vorgang nur die passenden Aktionen an):

- „gleiche_person“ und „verknuepfung“: zwei Stellen zu einer zusammenführen (eine bleibt, Geräte,
  Arbeitsplätze, Ausgaben, Pakete und Verlauf der anderen wandern mit) oder bewusst so lassen.
- „kostenstelle“: Abteilung wählen, auf Wunsch die Kostenstelle dafür merken.
- „kontingente“: die neu angelegte Abteilung umbenennen oder die Kontingente einer vorhandenen
  Abteilung geben.

„Bewusst so lassen“ braucht einen Grund. Gelöscht wird nur die Stelle, die beim Zusammenführen
in der anderen aufgeht.
"""

from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.tasks import TaskItem
from werkbank.core.xlsx import XLSX_TYPE, Cell, Sheet, workbook
from werkbank.modules.inventory.api import _audit, single_line
from werkbank.modules.inventory.duplicates import (
    KIND_DUPLICATE,
    REASON_ACCOUNTS,
    REASON_MIXED,
    REASON_SIMILAR,
    REASON_TEXT,
    create_reviews,
)
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryDepartmentAlias,
    InventoryEvent,
    InventoryHardware,
    InventoryIssue,
    InventoryPosition,
    InventoryPositionReview,
    InventoryReturnItem,
    InventoryWorkplacePosition,
)
from werkbank.modules.inventory.staff import add_staff_event
from werkbank.modules.licensing.importer import normalize
from werkbank.modules.licensing.models import (
    LicCase,
    LicPosition,
    LicPositionEvent,
    LicQuota,
)

router = APIRouter(prefix="/api/stellenplan/reviews")

Editor = Annotated[CurrentUser, Depends(require_roles(Role.INVENTORY_EDITOR, Role.LICENSE_MANAGER))]
ReviewId = Annotated[int, Path(ge=1)]

KIND_PERSON = "gleiche_person"
KIND_COST = "kostenstelle"
KIND_QUOTAS = "kontingente"
KIND_LINK = "verknuepfung"
KIND_LABELS = {
    KIND_DUPLICATE: "Doppelte Stelle",
    KIND_PERSON: "Gleiche Person auf mehreren Stellen",
    KIND_COST: "Kostenstelle ohne Abteilung",
    KIND_QUOTAS: "Kontingente ohne Abteilung",
    KIND_LINK: "Verknüpfung widerspricht der Person",
}
NOTE_MAX = 500


class PositionRef(BaseModel):
    id: int
    number: str
    name: str
    department: str
    person_oid: str | None
    person_name: str
    person_text: str
    staff_group: str
    hardware: int
    workplaces: int
    # Lizenz-Teil: ID in der Lizenzverwaltung und geplante Pakete
    license_id: int | None
    packages: list[str]


class ActionOut(BaseModel):
    # zusammenfuehren, abteilung, umbenennen, kontingente, lassen
    action: str
    label: str


class ReviewOut(BaseModel):
    id: int
    kind: str
    kind_label: str
    status: str
    # Was nicht stimmt, in einem Satz
    summary: str
    positions: list[PositionRef]
    department_id: int | None
    department: str
    detail: dict[str, object]
    actions: list[ActionOut]
    created_at: datetime
    closed_at: datetime | None
    closed_by: str
    resolution: str


class ReviewListOut(BaseModel):
    items: list[ReviewOut]
    open_counts: dict[str, int]


DUPLICATE_TEXTS = {
    REASON_MIXED: "einmal mit Konto in Entra, einmal nur als Name",
    REASON_TEXT: "als Name ohne Konto, auch mit vertauschtem Vor- und Nachnamen",
    REASON_ACCOUNTS: "mit verschiedenen Konten in Entra; beim Zusammenführen bleibt das Konto "
    "der Stelle, die du behältst",
}


def _summary(row: InventoryPositionReview, refs: list[PositionRef], dept: str) -> str:
    detail = row.detail or {}
    if row.kind == KIND_DUPLICATE and detail.get("grund") == REASON_SIMILAR:
        names = detail.get("namen")
        spelled = (
            " und ".join(f"„{name}“" for name in names)
            if isinstance(names, list) and len(names) >= 2
            else "Zwei Namen"
        )
        return (
            f"{spelled} sind vermutlich dieselbe Person: Ein Name enthält den anderen, "
            "etwa mit weiterem Vornamen oder Doppelnamen. Prüf, ob es wirklich dieselbe ist."
        )
    if row.kind == KIND_DUPLICATE:
        person = str(detail.get("person", "")) or "Eine Person"
        how = DUPLICATE_TEXTS.get(str(detail.get("grund", "")), "mit demselben Konto")
        return f"{person} steht vermutlich doppelt auf {len(refs)} Stellen, {how}."
    if row.kind == KIND_PERSON:
        person = str(detail.get("person", "")) or "Eine Person"
        return f"{person} steht auf {len(refs)} Stellen. Meist ist es eine Stelle."
    if row.kind == KIND_COST:
        cost = str(detail.get("kostenstelle") or detail.get("abteilung") or "")
        return f"Die Kostenstelle „{cost}“ passt zu keiner Abteilung."
    if row.kind == KIND_QUOTAS:
        org = str(detail.get("organisation", ""))
        return (
            f"Die Kontingente der früheren Organisation „{org}“ hängen jetzt an der neu "
            f"angelegten Abteilung „{dept}“."
        )
    if detail.get("grund") == "mehrfach":
        return "Mehrere Stellen der Lizenzverwaltung waren mit derselben Stelle verknüpft."
    return "Die verknüpften Stellen nennen verschiedene Personen."


def _actions(row: InventoryPositionReview, refs: list[PositionRef]) -> list[ActionOut]:
    if row.status != "offen":
        return []
    result: list[ActionOut] = []
    if row.kind in (KIND_PERSON, KIND_LINK, KIND_DUPLICATE) and len(refs) >= 2:
        result.append(ActionOut(action="zusammenfuehren", label="Zusammenführen"))
    if row.kind == KIND_COST and refs:
        result.append(ActionOut(action="abteilung", label="Abteilung wählen"))
    if row.kind == KIND_QUOTAS and row.department_id is not None:
        result.append(ActionOut(action="umbenennen", label="Abteilung umbenennen"))
        result.append(ActionOut(action="kontingente", label="Andere Abteilung wählen"))
    result.append(ActionOut(action="lassen", label="Bewusst so lassen"))
    return result


def _refs(db: Session, ids: set[int]) -> dict[int, PositionRef]:
    if not ids:
        return {}
    rows = list(db.scalars(select(InventoryPosition).where(InventoryPosition.id.in_(ids))))
    names = dict(db.execute(select(InventoryDepartment.id, InventoryDepartment.name)).all())
    lic = {
        row.inventory_position_id: row
        for row in db.scalars(select(LicPosition).where(LicPosition.inventory_position_id.in_(ids)))
    }

    def counts(column: object) -> dict[int, int]:
        return dict(
            db.execute(
                select(column, func.count())  # type: ignore[call-overload]
                .where(column.in_(ids))  # type: ignore[attr-defined]
                .group_by(column)
            ).all()
        )

    hardware = counts(InventoryHardware.position_id)
    workplaces = counts(InventoryWorkplacePosition.position_id)
    return {
        row.id: PositionRef(
            id=row.id,
            number=row.number,
            name=row.name,
            department=names.get(row.department_id or 0, ""),
            person_oid=row.person_oid,
            person_name=row.person_name,
            person_text=row.person_text,
            staff_group=row.staff_group,
            hardware=hardware.get(row.id, 0),
            workplaces=workplaces.get(row.id, 0),
            license_id=lic[row.id].id if row.id in lic else None,
            packages=[pack.name for pack in lic[row.id].packages] if row.id in lic else [],
        )
        for row in rows
    }


def reviews_out(db: Session, rows: list[InventoryPositionReview]) -> list[ReviewOut]:
    refs = _refs(db, {pid for row in rows for pid in row.position_ids or []})
    names = dict(db.execute(select(InventoryDepartment.id, InventoryDepartment.name)).all())
    result: list[ReviewOut] = []
    for row in rows:
        mine = [refs[pid] for pid in row.position_ids or [] if pid in refs]
        dept = names.get(row.department_id or 0, "")
        result.append(
            ReviewOut(
                id=row.id,
                kind=row.kind,
                kind_label=KIND_LABELS.get(row.kind, row.kind),
                status=row.status,
                summary=_summary(row, mine, dept),
                positions=mine,
                department_id=row.department_id,
                department=dept,
                detail=dict(row.detail or {}),
                actions=_actions(row, mine),
                created_at=row.created_at,
                closed_at=row.closed_at,
                closed_by=row.closed_by,
                resolution=row.resolution,
            )
        )
    return result


StatusQuery = Annotated[Literal["offen", "erledigt", "alle"], Query()]


def _query(db: Session, state: str, ids: list[int] | None = None) -> list[InventoryPositionReview]:
    query = select(InventoryPositionReview).order_by(
        InventoryPositionReview.kind, InventoryPositionReview.id
    )
    if state == "offen":
        query = query.where(InventoryPositionReview.status == "offen")
    elif state == "erledigt":
        query = query.where(InventoryPositionReview.status != "offen")
    if ids is not None:
        query = query.where(InventoryPositionReview.id.in_(set(ids)))
    return list(db.scalars(query))


def open_count(db: Session) -> int:
    return int(
        db.scalar(select(func.count()).where(InventoryPositionReview.status == "offen")) or 0
    )


class DepartmentRef(BaseModel):
    id: int
    name: str


@router.get("/departments")
def list_departments(user: Editor, db: DbDep) -> list[DepartmentRef]:
    """Abteilungen zur Auswahl im Vorgang (für beide Bereiche)."""
    return [
        DepartmentRef(id=row.id, name=row.name)
        for row in db.scalars(select(InventoryDepartment).order_by(InventoryDepartment.name))
    ]


class FoundOut(BaseModel):
    created: int


@router.post("/doppelte")
def search_duplicates(request: Request, user: Editor, db: DbDep) -> FoundOut:
    """Sucht doppelte Stellen und legt für neue Funde Vorgänge an."""
    created = create_reviews(db)
    _audit(db, request, user, "stellenplan_doppelte_gesucht", "pruefung", 0, {"neu": created})
    db.commit()
    return FoundOut(created=created)


@router.get("")
def list_reviews(user: Editor, db: DbDep, status: StatusQuery = "offen") -> ReviewListOut:
    counts: dict[str, int] = {}
    for kind in db.scalars(
        select(InventoryPositionReview.kind).where(InventoryPositionReview.status == "offen")
    ):
        counts[kind] = counts.get(kind, 0) + 1
    return ReviewListOut(items=reviews_out(db, _query(db, status)), open_counts=counts)


def _open(db: Session, review_id: int, action: str) -> tuple[InventoryPositionReview, ReviewOut]:
    row = db.get(InventoryPositionReview, review_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Diesen Vorgang gibt es nicht.")
    if row.status != "offen":
        raise HTTPException(status_code=409, detail="Der Vorgang ist schon entschieden.")
    out = reviews_out(db, [row])[0]
    if action not in {item.action for item in out.actions}:
        raise HTTPException(status_code=422, detail="Das passt nicht zu diesem Vorgang.")
    return row, out


def _close(
    db: Session,
    request: Request,
    user: CurrentUser,
    row: InventoryPositionReview,
    status_: str,
    resolution: str,
    action: str,
) -> ReviewOut:
    row.status = status_
    row.closed_at = datetime.now(UTC)
    row.closed_by = user.display_name[:200]
    row.resolution = resolution[:300]
    _audit(db, request, user, f"stellenplan_{action}", "pruefung", row.id, {"art": row.kind})
    db.commit()
    return reviews_out(db, [row])[0]


def _department(db: Session, department_id: int) -> InventoryDepartment:
    dept = db.get(InventoryDepartment, department_id)
    if dept is None:
        raise HTTPException(status_code=422, detail="Diese Abteilung gibt es nicht.")
    return dept


# --- Zusammenführen ---------------------------------------------------------------------------


class MergeIn(BaseModel):
    keep_id: int = Field(ge=1)
    merge_id: int = Field(ge=1)


def merge_positions(
    db: Session, user: CurrentUser, keep: InventoryPosition, other: InventoryPosition
) -> list[str]:
    """Führt ``other`` in ``keep`` zusammen und löscht ``other``. Liefert Hinweise."""
    hints: list[str] = []
    # Ein Konto in Entra geht vor einem Namen ohne Konto; zwei Konten: das der bleibenden Stelle
    if (not keep.person_oid and other.person_oid) or (not keep.person_oid and not keep.person_text):
        keep.person_oid, keep.person_name, keep.person_upn = (
            other.person_oid,
            other.person_name,
            other.person_upn,
        )
        keep.person_text = "" if other.person_oid else other.person_text
    elif keep.person_oid and other.person_oid and keep.person_oid != other.person_oid:
        hints.append(f"Das Konto {other.person_upn or other.person_name} entfällt an der Stelle.")
    keep.outside_list = keep.outside_list or other.outside_list
    if other.listed_at and (keep.listed_at is None or other.listed_at > keep.listed_at):
        keep.listed_at = other.listed_at
    if keep.department_id is None:
        keep.department_id = other.department_id
    if not keep.staff_group:
        keep.staff_group = other.staff_group
    if other.note.strip() and other.note.strip() != keep.note.strip():
        keep.note = f"{keep.note} · {other.note}".strip(" ·")[:NOTE_MAX]
    # IT-Bestand: Geräte, Ausgaben, Rückgaben, Verlauf und Arbeitsplätze wandern mit
    for model in (InventoryHardware, InventoryIssue, InventoryReturnItem, InventoryEvent):
        db.execute(update(model).where(model.position_id == other.id).values(position_id=keep.id))
    shared = set(
        db.scalars(
            select(InventoryWorkplacePosition.workplace_id).where(
                InventoryWorkplacePosition.position_id == keep.id
            )
        )
    )
    db.execute(
        delete(InventoryWorkplacePosition).where(
            InventoryWorkplacePosition.position_id == other.id,
            InventoryWorkplacePosition.workplace_id.in_(shared),
        )
    )
    db.execute(
        update(InventoryWorkplacePosition)
        .where(InventoryWorkplacePosition.position_id == other.id)
        .values(position_id=keep.id)
    )
    # Lizenzverwaltung: Pakete vereinen (ein Basispaket bleibt), Gruppe, Vorgänge, Verlauf
    keep_lic = db.scalar(select(LicPosition).where(LicPosition.inventory_position_id == keep.id))
    other_lic = db.scalar(select(LicPosition).where(LicPosition.inventory_position_id == other.id))
    if keep_lic is not None and other_lic is not None:
        packs = {pack.id: pack for pack in keep_lic.packages}
        has_basis = any(pack.kind == "basis" for pack in packs.values())
        for pack in other_lic.packages:
            if pack.id in packs:
                continue
            if pack.kind == "basis" and has_basis:
                hints.append(f"Basispaket „{pack.name}“ der anderen Stelle entfällt.")
                continue
            packs[pack.id] = pack
            has_basis = has_basis or pack.kind == "basis"
        keep_lic.packages = sorted(packs.values(), key=lambda pack: pack.id)
        if not keep_lic.group_label:
            keep_lic.group_label = other_lic.group_label
        db.execute(
            update(LicCase)
            .where(LicCase.position_id == other_lic.id, LicCase.status != "offen")
            .values(position_id=keep_lic.id)
        )
        db.execute(
            update(LicPositionEvent)
            .where(LicPositionEvent.position_id == other_lic.id)
            .values(position_id=keep_lic.id)
        )
        db.add(
            LicPositionEvent(
                position_id=keep_lic.id,
                user_name=user.display_name[:200],
                text=f"Mit Stelle {other.number} zusammengeführt",
            )
        )
    # Zuständigkeiten wandern mit (Doppelte in derselben Rolle fallen weg)
    from werkbank.modules.responsibilities.service import move_position

    move_position(db, other.id, keep.id)
    add_staff_event(db, user, f"Mit Stelle {other.number} zusammengeführt", position_id=keep.id)
    db.flush()
    db.delete(other)
    return hints


@router.post("/{review_id}/zusammenfuehren")
def merge(
    request: Request, review_id: ReviewId, body: MergeIn, user: Editor, db: DbDep
) -> ReviewOut:
    """Zwei Stellen des Vorgangs zu einer machen: ``keep_id`` bleibt, ``merge_id`` geht auf."""
    row, out = _open(db, review_id, "zusammenfuehren")
    ids = {ref.id for ref in out.positions}
    if body.keep_id == body.merge_id or not {body.keep_id, body.merge_id} <= ids:
        raise HTTPException(status_code=422, detail="Wähle zwei Stellen aus diesem Vorgang.")
    keep = db.get(InventoryPosition, body.keep_id)
    other = db.get(InventoryPosition, body.merge_id)
    if keep is None or other is None:  # pragma: no cover - oben geprüft
        raise HTTPException(status_code=404, detail="Die Stelle gibt es nicht mehr.")
    different = keep.person_oid and other.person_oid and keep.person_oid != other.person_oid
    if different and row.kind == KIND_PERSON:
        raise HTTPException(status_code=422, detail="Die Stellen nennen verschiedene Personen.")
    number = other.number
    hints = merge_positions(db, user, keep, other)
    # Andere Vorgänge, die die aufgelöste Stelle nennen, zeigen auf die bleibende
    for item in db.scalars(
        select(InventoryPositionReview).where(InventoryPositionReview.id != row.id)
    ):
        if other.id in (item.position_ids or []):
            item.position_ids = list(
                dict.fromkeys(keep.id if pid == other.id else pid for pid in item.position_ids)
            )
    resolution = f"{number} in {keep.number} zusammengeführt"
    if hints:
        resolution += ". " + " ".join(hints)
    remaining = [pid for pid in row.position_ids if pid != other.id]
    row.position_ids = remaining
    return _close(db, request, user, row, "erledigt", resolution, "zusammengefuehrt")


# --- Abteilung --------------------------------------------------------------------------------


class DepartmentIn(BaseModel):
    department_id: int = Field(ge=1)
    # Kostenstelle für den Abgleich mit der Personalliste merken
    remember: bool = True


@router.post("/{review_id}/abteilung")
def set_department(
    request: Request, review_id: ReviewId, body: DepartmentIn, user: Editor, db: DbDep
) -> ReviewOut:
    row, out = _open(db, review_id, "abteilung")
    dept = _department(db, body.department_id)
    for ref in out.positions:
        position = db.get(InventoryPosition, ref.id)
        if position is not None and position.department_id != dept.id:
            position.department_id = dept.id
            add_staff_event(
                db, user, f"Abteilung: {dept.name} (Zusammenführung)", position_id=ref.id
            )
    cost = str((row.detail or {}).get("kostenstelle") or (row.detail or {}).get("abteilung") or "")
    key = normalize(cost)[:200]
    if body.remember and key and key != normalize(dept.name):
        alias = db.scalar(
            select(InventoryDepartmentAlias).where(InventoryDepartmentAlias.key == key)
        )
        if alias is None:
            alias = InventoryDepartmentAlias(key=key)
            db.add(alias)
        alias.list_name = cost[:200]
        alias.department_id = dept.id
        alias.created_by = user.display_name[:200]
    text = f"Abteilung „{dept.name}“ gesetzt" + (
        " und Kostenstelle gemerkt" if body.remember else ""
    )
    return _close(db, request, user, row, "erledigt", text, "abteilung")


class RenameIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)

    @field_validator("name")
    @classmethod
    def plain(cls, value: str) -> str:
        value = single_line(value)
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value


@router.post("/{review_id}/umbenennen")
def rename_department(
    request: Request, review_id: ReviewId, body: RenameIn, user: Editor, db: DbDep
) -> ReviewOut:
    row, _ = _open(db, review_id, "umbenennen")
    dept = _department(db, row.department_id or 0)
    clash = db.scalar(
        select(InventoryDepartment.id).where(
            func.lower(InventoryDepartment.name) == body.name.lower(),
            InventoryDepartment.id != dept.id,
        )
    )
    if clash:
        raise HTTPException(
            status_code=409,
            detail="Diese Abteilung gibt es schon. Wähle „Andere Abteilung wählen“.",
        )
    old = dept.name
    dept.name = body.name
    return _close(
        db,
        request,
        user,
        row,
        "erledigt",
        f"Abteilung „{old}“ in „{body.name}“ umbenannt",
        "umbenannt",
    )


@router.post("/{review_id}/kontingente")
def move_quotas(
    request: Request, review_id: ReviewId, body: DepartmentIn, user: Editor, db: DbDep
) -> ReviewOut:
    """Kontingente der neu angelegten Abteilung einer vorhandenen geben (die Abteilung bleibt)."""
    row, _ = _open(db, review_id, "kontingente")
    dept = _department(db, body.department_id)
    if dept.id == row.department_id:
        raise HTTPException(status_code=422, detail="Wähle eine andere Abteilung.")
    quotas = list(db.scalars(select(LicQuota).where(LicQuota.department_id == row.department_id)))
    for quota in quotas:
        quota.department_id = dept.id
    moved = len(quotas)
    return _close(
        db,
        request,
        user,
        row,
        "erledigt",
        f"{moved} Kontingent(e) an „{dept.name}“ gegeben",
        "kontingente",
    )


# --- Bewusst so lassen ------------------------------------------------------------------------


class ReasonIn(BaseModel):
    reason: str = Field(min_length=3, max_length=300)

    @field_validator("reason")
    @classmethod
    def plain(cls, value: str) -> str:
        value = single_line(value)
        if len(value) < 3:
            raise ValueError("Bitte einen Grund angeben")
        return value


@router.post("/{review_id}/lassen")
def keep_as_is(
    request: Request, review_id: ReviewId, body: ReasonIn, user: Editor, db: DbDep
) -> ReviewOut:
    row, _ = _open(db, review_id, "lassen")
    return _close(db, request, user, row, "gelassen", body.reason, "gelassen")


@router.post("/{review_id}/oeffnen")
def reopen(request: Request, review_id: ReviewId, user: Editor, db: DbDep) -> ReviewOut:
    row = db.get(InventoryPositionReview, review_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Diesen Vorgang gibt es nicht.")
    if row.status != "gelassen":
        raise HTTPException(status_code=409, detail="Nur bewusst gelassene Vorgänge.")
    row.status = "offen"
    row.closed_at = None
    row.closed_by = ""
    row.resolution = ""
    _audit(db, request, user, "stellenplan_geoeffnet", "pruefung", row.id, {"art": row.kind})
    db.commit()
    return reviews_out(db, [row])[0]


class BulkKeep(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=MAX_IDS)
    reason: str = Field(min_length=3, max_length=300)

    @field_validator("reason")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)


def _bulk_plan(db: Session, body: BulkKeep) -> tuple[Plan, list[InventoryPositionReview]]:
    rows = _query(db, "alle", body.ids)
    if len(rows) != len(set(body.ids)):
        raise HTTPException(status_code=422, detail="Nicht alle Vorgänge gibt es noch.")
    plan = Plan()
    for row in rows:
        label = KIND_LABELS.get(row.kind, row.kind)
        if row.status == "gelassen":
            plan.same.append(row.id)
        elif row.status != "offen":
            plan.add_blocked(row.id, "schon entschieden")
        else:
            plan.add_change(row.id, label, "offen", "bewusst so gelassen")
    return plan, rows


@router.post("/bulk/preview")
def bulk_preview(body: BulkKeep, user: Editor, db: DbDep) -> BulkPreview:
    plan, rows = _bulk_plan(db, body)
    return plan.preview(len(rows))


@router.post("/bulk/apply")
def bulk_apply(request: Request, body: BulkKeep, user: Editor, db: DbDep) -> BulkResult:
    plan, rows = _bulk_plan(db, body)
    chosen = set(plan.change)
    now = datetime.now(UTC)
    for row in rows:
        if row.id in chosen:
            row.status = "gelassen"
            row.closed_at = now
            row.closed_by = user.display_name[:200]
            row.resolution = body.reason[:300]
    _audit(
        db,
        request,
        user,
        "stellenplan_mehrfach_gelassen",
        "pruefung",
        0,
        {"vorgaenge": len(chosen)},
    )
    db.commit()
    return plan.result()


# --- Export -----------------------------------------------------------------------------------


class ExportIn(BaseModel):
    status: Literal["offen", "erledigt", "alle"] = "offen"
    ids: list[int] | None = Field(default=None, max_length=MAX_IDS)


@router.post("/export")
def export_reviews(request: Request, body: ExportIn, user: Editor, db: DbDep) -> Response:
    rows = reviews_out(db, _query(db, "alle" if body.ids is not None else body.status, body.ids))
    table: list[list[Cell]] = [
        ["Art", "Status", "Was nicht stimmt", "Stellen", "Abteilung", "Angelegt", "Ergebnis"]
    ]
    for row in rows:
        table.append(
            [
                row.kind_label,
                row.status,
                row.summary,
                ", ".join(f"{ref.number} {ref.name}" for ref in row.positions) or None,
                row.department or None,
                row.created_at.date(),
                row.resolution or None,
            ]
        )
    _audit(db, request, user, "stellenplan_exportiert", "pruefung", 0, {"vorgaenge": len(rows)})
    db.commit()
    return Response(
        content=workbook([Sheet(name="Zusammenführung prüfen", rows=table)]),
        media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="zusammenfuehrung.xlsx"'},
    )


def review_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Aufgabe, solange Vorgänge „Zusammenführung prüfen“ offen sind."""
    if not user.has_any_role(Role.INVENTORY_EDITOR, Role.LICENSE_MANAGER):
        return []
    count = open_count(db)
    if not count:
        return []
    inventory = user.has_any_role(Role.INVENTORY_EDITOR)
    return [
        TaskItem(
            module="IT-Bestand" if inventory else "Microsoft 365",
            area="Stellen" if inventory else "Lizenzverwaltung",
            title="Zusammenführung prüfen",
            subtitle="Stellen zusammenführen, Abteilung wählen oder so lassen",
            link="/bestand/stellen/zusammenfuehrung"
            if inventory
            else "/m365/lizenzverwaltung/zusammenfuehrung",
            count=count,
        )
    ]
