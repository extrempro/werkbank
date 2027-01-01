"""Vorgänge aus dem Abgleich mit der Personalliste: Liste, Entscheidungen, Mehrfachaktion, Export.

Nur für den Lizenz-Verwalter. Ein Vorgang schließt sich selbst, wenn das Problem an der Stelle
weg ist (Person verknüpft, Stelle frei, Bezeichnung geändert); das prüft jede Abfrage der Liste.
Audit und Verlauf nennen nur, was entschieden wurde, keine Namen.
"""

from collections.abc import Collection
from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_DB_ID, MAX_IDS, BulkId, BulkPreview, BulkResult
from werkbank.core.bulk import Plan as BulkPlan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import XLSX_TYPE, Cell, Sheet, workbook
from werkbank.modules.inventory.departments import DepartmentRef, department_ref
from werkbank.modules.inventory.models import InventoryDepartment, InventoryPosition
from werkbank.modules.inventory.person_change import (
    DEVICES_OPEN,
    DeviceChoice,
    DeviceChoices,
    change_person,
    lock_changes,
    undecided,
)
from werkbank.modules.inventory.personnel_list import KEEP
from werkbank.modules.inventory.staff import position_state, record_changes
from werkbank.modules.licensing.api import CHANGED_HERE, PersonIn, _audit, _event, line
from werkbank.modules.licensing.models import LicCase, LicPosition
from werkbank.modules.licensing.name_links import remember

router = APIRouter(prefix="/api/licensing/cases")

# Arten aus dem früheren Abgleich der Lizenzverwaltung mit der Personalliste. Neue Vorgänge
# entstehen nicht mehr (der Abgleich ist jetzt der gemeinsame im IT-Bestand); offene bleiben
# zum Abarbeiten.
KIND_PERSON = "person"
KIND_TITLE = "bezeichnung"
KIND_MISSING = "nicht_in_liste"


def close_case(case: LicCase, user_name: str, resolution: str) -> None:
    case.status = "erledigt"
    case.closed_at = datetime.now(UTC)
    case.closed_by = user_name
    case.resolution = resolution[:300]


Manager = Annotated[CurrentUser, Depends(require_roles(Role.LICENSE_MANAGER))]
CaseId = Annotated[int, Path(ge=1, le=MAX_DB_ID)]

KIND_LABELS = {
    KIND_PERSON: "Person in Entra nicht eindeutig",
    KIND_TITLE: "Bezeichnung fehlt",
    KIND_MISSING: "Nicht in der Personalliste",
}


class CandidateOut(BaseModel):
    oid: str
    name: str
    upn: str
    enabled: bool
    reason: str = ""


class CaseOut(BaseModel):
    id: int
    kind: str
    kind_label: str
    status: str
    position_id: int
    number: str
    department: str
    # Farbe und Kürzel dazu
    department_ref: DepartmentRef | None
    title: str
    staff_group: str
    # Person auf der Stelle (aus Entra oder als Text)
    person_oid: str | None
    person_name: str
    person_text: str
    # Aus dem Abgleich: Name in der Liste, Ergebnis und Vorschläge aus Entra
    list_name: str
    match: str
    candidates: list[CandidateOut]
    provisional_title: str
    created_at: datetime
    closed_at: datetime | None
    closed_by: str
    resolution: str


class CaseListOut(BaseModel):
    cases: list[CaseOut]
    open_counts: dict[str, int]


def settle(db: Session) -> int:
    """Schließt offene Vorgänge, deren Problem an der Stelle schon weg ist."""
    closed = 0
    rows = db.execute(
        select(LicCase, LicPosition)
        .join(LicPosition, LicPosition.id == LicCase.position_id)
        .where(LicCase.status == "offen")
    ).all()
    for case, position in rows:
        if case.kind == KIND_PERSON and position.person_oid:
            close_case(case, "", "Person verknüpft")
        elif case.kind == KIND_MISSING and not (
            position.person_oid or position.person_text.strip()
        ):
            close_case(case, "", "Stelle ist frei")
        elif case.kind == KIND_TITLE and position.title != str(
            case.detail.get("provisional_title", "")
        ):
            close_case(case, "", "Bezeichnung geändert")
        else:
            continue
        closed += 1
    return closed


def _out(case: LicCase, position: LicPosition, department: DepartmentRef | None) -> CaseOut:
    detail = case.detail or {}
    raw = detail.get("candidates")
    candidates = [
        CandidateOut(
            oid=str(item.get("oid", "")),
            name=str(item.get("name", "")),
            upn=str(item.get("upn", "")),
            enabled=bool(item.get("enabled", True)),
            reason=str(item.get("reason", "")),
        )
        for item in (raw if isinstance(raw, list) else [])
        if isinstance(item, dict)
    ]
    return CaseOut(
        id=case.id,
        kind=case.kind,
        kind_label=KIND_LABELS.get(case.kind, case.kind),
        status=case.status,
        position_id=position.id,
        number=position.number,
        department=department.name if department else "",
        department_ref=department,
        title=position.title,
        staff_group=position.staff_group,
        person_oid=position.person_oid,
        person_name=position.person_name,
        person_text=position.person_text,
        list_name=str(detail.get("name", "")),
        match=str(detail.get("match", "")),
        candidates=candidates,
        provisional_title=str(detail.get("provisional_title", "")),
        created_at=case.created_at,
        closed_at=case.closed_at,
        closed_by=case.closed_by,
        resolution=case.resolution,
    )


def _query(db: Session, status: str, ids: list[int] | None = None) -> list[CaseOut]:
    query = (
        select(LicCase, LicPosition, InventoryDepartment)
        .join(LicPosition, LicPosition.id == LicCase.position_id)
        .join(InventoryPosition, InventoryPosition.id == LicPosition.inventory_position_id)
        .outerjoin(InventoryDepartment, InventoryDepartment.id == InventoryPosition.department_id)
        .order_by(LicCase.created_at.desc(), LicCase.id.desc())
    )
    if status != "alle":
        query = query.where(LicCase.status == status)
    if ids is not None:
        query = query.where(LicCase.id.in_(set(ids)))
    return [
        _out(case, position, department_ref(dept) if dept else None)
        for case, position, dept in db.execute(query).all()
    ]


@router.get("")
def list_cases(
    user: Manager,
    db: DbDep,
    status: Annotated[Literal["offen", "erledigt", "alle"], Query()] = "offen",
) -> CaseListOut:
    if settle(db):
        db.commit()
    counts: dict[str, int] = {}
    for kind in db.scalars(select(LicCase.kind).where(LicCase.status == "offen")):
        counts[kind] = counts.get(kind, 0) + 1
    return CaseListOut(cases=_query(db, status), open_counts=counts)


def _open(db: Session, case_id: int, kind: str | None = None) -> tuple[LicCase, LicPosition]:
    case = db.get(LicCase, case_id)
    if case is None:
        raise HTTPException(status_code=404, detail="Diesen Vorgang gibt es nicht.")
    if case.status != "offen":
        raise HTTPException(status_code=409, detail="Der Vorgang ist schon erledigt.")
    if kind is not None and case.kind != kind:
        raise HTTPException(status_code=422, detail="Das passt nicht zu diesem Vorgang.")
    position = db.get(LicPosition, case.position_id, with_for_update=KEEP)
    if position is None:  # pragma: no cover - Vorgang hängt an der Stelle (CASCADE)
        raise HTTPException(status_code=404, detail="Die Stelle gibt es nicht mehr.")
    return case, position


def _done(
    db: Session,
    request: Request,
    user: CurrentUser,
    case: LicCase,
    position: LicPosition,
    resolution: str,
    action: str,
) -> CaseOut:
    close_case(case, user.display_name, resolution)
    _event(db, position.id, user, f"Vorgang „{KIND_LABELS[case.kind]}“: {resolution}")
    _audit(db, request, user, f"vorgang_{action}", "vorgang", case.id, {"art": case.kind})
    db.commit()
    dept = db.get(InventoryDepartment, position.department_id) if position.department_id else None
    return _out(case, position, department_ref(dept) if dept else None)


@router.post("/{case_id}/person")
def link_person(
    request: Request, case_id: CaseId, body: PersonIn, user: Manager, db: DbDep
) -> CaseOut:
    """Person aus Entra mit der Stelle verknüpfen (der Name als Text entfällt)."""
    lock_changes(db)
    case, position = _open(db, case_id, KIND_PERSON)
    if position.person_oid and position.person_oid != body.oid:
        # Der Vorgang meint den Namen als Text; ein Konto wechselt man an der Stelle
        raise HTTPException(
            status_code=409,
            detail=f"Auf der Stelle steht inzwischen {position.person_name}. "
            "Ändere die Person direkt an der Stelle.",
        )
    other = db.scalar(
        select(InventoryPosition).where(
            InventoryPosition.person_oid == body.oid,
            InventoryPosition.id != position.inventory_position_id,
        )
    )
    if other is not None:
        raise HTTPException(
            status_code=409,
            detail=f"Die Person steht schon auf der Stelle „{other.number} {other.name}“.",
        )
    before = position_state(db, position.stelle)
    position.person_oid = body.oid
    position.person_name = body.name
    position.person_upn = body.upn
    position.person_text = ""
    record_changes(db, user, position.stelle, before, CHANGED_HERE)
    # Name aus der Liste merken: beim nächsten Abgleich ist er eindeutig
    remember(
        db,
        str((case.detail or {}).get("name", "")),
        body.oid,
        body.name,
        body.upn,
        user.display_name,
    )
    return _done(db, request, user, case, position, "Person aus Entra verknüpft", "person")


@router.post("/{case_id}/ohne-konto")
def without_account(request: Request, case_id: CaseId, user: Manager, db: DbDep) -> CaseOut:
    """Name bleibt als Text; die Person lässt sich später an der Stelle verknüpfen."""
    case, position = _open(db, case_id, KIND_PERSON)
    return _done(db, request, user, case, position, "Ohne Konto in Entra gelassen", "ohne_konto")


class TitleIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)

    @field_validator("title")
    @classmethod
    def plain(cls, value: str) -> str:
        value = line(value)
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value


@router.post("/{case_id}/bezeichnung")
def set_title(
    request: Request, case_id: CaseId, body: TitleIn, user: Manager, db: DbDep
) -> CaseOut:
    """Bezeichnung festlegen: die der Kostenstelle behalten oder von Hand eintragen."""
    case, position = _open(db, case_id, KIND_TITLE)
    kept = body.title == position.title
    before = position_state(db, position.stelle)
    position.title = body.title
    record_changes(db, user, position.stelle, before, CHANGED_HERE)
    return _done(
        db,
        request,
        user,
        case,
        position,
        "Bezeichnung der Kostenstelle behalten" if kept else "Bezeichnung von Hand eingetragen",
        "bezeichnung",
    )


class DevicesIn(BaseModel):
    # Was je Gerät der Person im IT-Bestand passiert (`person_change`)
    devices: DeviceChoices = []


def _free(
    db: Session,
    user: CurrentUser,
    position: LicPosition,
    devices: list[DeviceChoice],
    leaving: Collection[int] = (),
) -> None:
    change_person(db, user, position.stelle, None, "", devices, leaving=leaving)
    before = position_state(db, position.stelle)
    position.person_oid = None
    position.person_name = ""
    position.person_upn = ""
    position.person_text = ""
    record_changes(db, user, position.stelle, before, CHANGED_HERE)


@router.post("/{case_id}/austragen")
def free_position(
    request: Request,
    case_id: CaseId,
    user: Manager,
    db: DbDep,
    body: DevicesIn | None = None,
) -> CaseOut:
    """Person von der Stelle nehmen; die Stelle bleibt mit ihren Paketen (frei)."""
    lock_changes(db)
    case, position = _open(db, case_id, KIND_MISSING)
    _free(db, user, position, body.devices if body else [])
    return _done(db, request, user, case, position, "Person ausgetragen, Stelle frei", "austragen")


class KeepIn(BaseModel):
    reason: str = Field(default="", max_length=300)

    @field_validator("reason")
    @classmethod
    def plain(cls, value: str) -> str:
        return line(value)


@router.post("/{case_id}/lassen")
def keep_as_is(
    request: Request, case_id: CaseId, user: Manager, db: DbDep, body: KeepIn | None = None
) -> CaseOut:
    """Bewusst so lassen: die Person bleibt auf der Stelle; der Grund steht im Verlauf."""
    case, position = _open(db, case_id, KIND_MISSING)
    reason = body.reason if body else ""
    resolution = f"So gelassen: {reason}" if reason else "So gelassen"
    return _done(db, request, user, case, position, resolution, "lassen")


# --- Mehrfachaktion und Export ----------------------------------------------------------------

BULK_ACTIONS = {
    # Aktion → (Art des Vorgangs, Ergebnis)
    "bezeichnung_behalten": (KIND_TITLE, "Bezeichnung der Kostenstelle behalten"),
    "ohne_konto": (KIND_PERSON, "Ohne Konto in Entra gelassen"),
    "lassen": (KIND_MISSING, "So gelassen"),
    "austragen": (KIND_MISSING, "Person ausgetragen, Stelle frei"),
}


class CaseBulk(BaseModel):
    ids: list[BulkId] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["bezeichnung_behalten", "ohne_konto", "lassen", "austragen"]
    # bei „austragen“: was je Gerät der Person passiert
    devices: DeviceChoices = []


def _bulk_plan(db: Session, body: CaseBulk) -> tuple[BulkPlan, list[tuple[LicCase, LicPosition]]]:
    rows = db.execute(
        select(LicCase, LicPosition)
        .join(LicPosition, LicPosition.id == LicCase.position_id)
        .where(LicCase.id.in_(set(body.ids)))
        .order_by(LicCase.id)
    ).all()
    if len(rows) != len(set(body.ids)):
        raise HTTPException(status_code=422, detail="Nicht alle Vorgänge gibt es noch.")
    kind, after = BULK_ACTIONS[body.action]
    plan = BulkPlan()
    open_devices = (
        undecided(db, [position.stelle for _, position in rows], body.devices)
        if body.action == "austragen"
        else {}
    )
    chosen: list[tuple[LicCase, LicPosition]] = []
    for case, position in rows:
        if case.status != "offen":
            plan.same.append(case.id)
        elif case.kind != kind:
            plan.add_blocked(case.id, f"passt nicht zu „{KIND_LABELS.get(case.kind, '')}“")
        elif position.inventory_position_id in open_devices:
            plan.add_blocked(case.id, DEVICES_OPEN)
        else:
            plan.add_change(case.id, position.title, KIND_LABELS[case.kind], after)
            chosen.append((case, position))
    return plan, chosen


@router.post("/bulk/preview")
def bulk_preview(body: CaseBulk, user: Manager, db: DbDep) -> BulkPreview:
    plan, _ = _bulk_plan(db, body)
    return plan.preview(len(set(body.ids)))


@router.post("/bulk/apply")
def bulk_apply(
    request: Request, body: CaseBulk, user: Manager, db: DbDep, settings: SettingsDep
) -> BulkResult:
    if body.action == "austragen":
        lock_changes(db)
    plan, _ = _bulk_plan(db, body)
    ip = request.client.host if request.client else None
    return run_bulk(db, settings, "lizenzen.vorgaenge", user, body, ip, plan)


@register_bulk(
    "lizenzen.vorgaenge",
    CaseBulk,
    ("Vorgang", "Vorgänge"),
    "/m365/lizenzverwaltung/vorgaenge",
    (Role.LICENSE_MANAGER,),
)
def _bulk_run(
    db: Session, settings: Settings, user: CurrentUser, body: CaseBulk, ip: str | None
) -> BulkResult:
    if body.action == "austragen":
        lock_changes(db)
    plan, chosen = _bulk_plan(db, body)
    _, resolution = BULK_ACTIONS[body.action]
    leaving = {position.inventory_position_id for _, position in chosen}
    for case, position in chosen:
        if body.action == "austragen":
            _free(db, user, position, body.devices, leaving)
        close_case(case, user.display_name, resolution)
        _event(
            db,
            position.id,
            user,
            f"Vorgang „{KIND_LABELS[case.kind]}“: {resolution} (mehrere Vorgänge)",
        )
    result = plan.result()
    write_audit(
        db,
        module="lizenzen",
        action="lizenzen.vorgaenge_mehrfach",
        user_id=user.user_id,
        object_type="vorgang",
        object_id="mehrere",
        ip=ip,
        details={"aktion": body.action, "vorgaenge": result.affected},
    )
    db.commit()
    return result


class ExportIn(BaseModel):
    ids: list[BulkId] | None = Field(default=None, max_length=MAX_IDS)
    status: Literal["offen", "erledigt", "alle"] = "offen"


@router.post("/export")
def export_cases(body: ExportIn, user: Manager, db: DbDep) -> Response:
    """Vorgänge als Excel-Datei: alle Treffer des Status oder die gewählten."""
    rows = _query(db, "alle" if body.ids is not None else body.status, body.ids)
    table: list[list[Cell]] = [
        [
            "Art",
            "Status",
            "Nummer",
            "Stelle",
            "Abteilung",
            "Person auf der Stelle",
            "Name in der Liste",
            "Angelegt",
            "Erledigt",
            "Ergebnis",
        ]
    ]
    for row in rows:
        table.append(
            [
                row.kind_label,
                row.status,
                row.number,
                row.title,
                row.department,
                row.person_name or row.person_text or "frei",
                row.list_name,
                row.created_at.date(),
                row.closed_at.date() if row.closed_at else None,
                row.resolution,
            ]
        )
    write_audit(
        db,
        module="lizenzen",
        action="lizenzen.vorgaenge_exportiert",
        user_id=user.user_id,
        object_type="vorgang",
        object_id="mehrere",
        details={"vorgaenge": len(rows)},
    )
    db.commit()
    return Response(
        content=workbook([Sheet(name="Vorgänge", rows=table)]),
        media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="lizenz-vorgaenge.xlsx"'},
    )
