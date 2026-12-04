"""Vorgänge aus dem Abgleich mit der Personalliste: Liste, Entscheidungen, Mehrfachaktion, Export.

Nur für den Lizenz-Verwalter. Ein Vorgang schließt sich selbst, wenn das Problem an der Stelle
weg ist (Person verknüpft, Stelle frei, Bezeichnung geändert); das prüft jede Abfrage der Liste.
Audit und Verlauf nennen nur, was entschieden wurde, keine Namen.
"""

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult
from werkbank.core.bulk import Plan as BulkPlan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import XLSX_TYPE, Cell, Sheet, workbook
from werkbank.modules.licensing.api import PersonIn, _audit, _event, line
from werkbank.modules.licensing.models import LicCase, LicOrg, LicPosition
from werkbank.modules.licensing.name_links import remember
from werkbank.modules.licensing.reconcile import (
    KIND_MISSING,
    KIND_PERSON,
    KIND_TITLE,
    close_case,
)

router = APIRouter(prefix="/api/licensing/cases")

Manager = Annotated[CurrentUser, Depends(require_roles(Role.LICENSE_MANAGER))]
CaseId = Annotated[int, Path(ge=1)]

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
    org_name: str
    title: str
    cost_center: str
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


def _out(case: LicCase, position: LicPosition, org_name: str) -> CaseOut:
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
        org_name=org_name,
        title=position.title,
        cost_center=position.cost_center,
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
        select(LicCase, LicPosition, LicOrg.name)
        .join(LicPosition, LicPosition.id == LicCase.position_id)
        .join(LicOrg, LicOrg.id == LicPosition.org_id)
        .order_by(LicCase.created_at.desc(), LicCase.id.desc())
    )
    if status != "alle":
        query = query.where(LicCase.status == status)
    if ids is not None:
        query = query.where(LicCase.id.in_(set(ids)))
    return [_out(case, position, org) for case, position, org in db.execute(query).all()]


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
    position = db.get(LicPosition, case.position_id)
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
    org = db.get(LicOrg, position.org_id)
    return _out(case, position, org.name if org else "")


@router.post("/{case_id}/person")
def link_person(
    request: Request, case_id: CaseId, body: PersonIn, user: Manager, db: DbDep
) -> CaseOut:
    """Person aus Entra mit der Stelle verknüpfen (der Name als Text entfällt)."""
    case, position = _open(db, case_id, KIND_PERSON)
    other = db.scalar(
        select(LicPosition).where(LicPosition.person_oid == body.oid, LicPosition.id != position.id)
    )
    if other is not None:
        raise HTTPException(
            status_code=409,
            detail=f"Die Person steht schon auf der Stelle „{other.title}“.",
        )
    position.person_oid = body.oid
    position.person_name = body.name
    position.person_upn = body.upn
    position.person_text = ""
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
    title: str = Field(min_length=1, max_length=160)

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
    position.title = body.title
    return _done(
        db,
        request,
        user,
        case,
        position,
        "Bezeichnung der Kostenstelle behalten" if kept else "Bezeichnung von Hand eingetragen",
        "bezeichnung",
    )


@router.post("/{case_id}/austragen")
def free_position(request: Request, case_id: CaseId, user: Manager, db: DbDep) -> CaseOut:
    """Person von der Stelle nehmen; die Stelle bleibt mit ihren Paketen (frei)."""
    case, position = _open(db, case_id, KIND_MISSING)
    position.person_oid = None
    position.person_name = ""
    position.person_upn = ""
    position.person_text = ""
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
    ids: list[int] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["bezeichnung_behalten", "ohne_konto", "lassen", "austragen"]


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
    chosen: list[tuple[LicCase, LicPosition]] = []
    for case, position in rows:
        if case.status != "offen":
            plan.same.append(case.id)
        elif case.kind != kind:
            plan.add_blocked(case.id, f"passt nicht zu „{KIND_LABELS.get(case.kind, '')}“")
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
    plan, chosen = _bulk_plan(db, body)
    _, resolution = BULK_ACTIONS[body.action]
    for case, position in chosen:
        if body.action == "austragen":
            position.person_oid = None
            position.person_name = ""
            position.person_upn = ""
            position.person_text = ""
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
    ids: list[int] | None = Field(default=None, max_length=MAX_IDS)
    status: Literal["offen", "erledigt", "alle"] = "offen"


@router.post("/export")
def export_cases(body: ExportIn, user: Manager, db: DbDep) -> Response:
    """Vorgänge als Excel-Datei: alle Treffer des Status oder die gewählten."""
    rows = _query(db, "alle" if body.ids is not None else body.status, body.ids)
    table: list[list[Cell]] = [
        [
            "Art",
            "Status",
            "Organisation",
            "Stelle",
            "Kostenstelle",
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
                row.org_name,
                row.title,
                row.cost_center,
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
