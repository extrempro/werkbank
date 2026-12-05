"""API des Abgleichs der Stellen mit der Personalliste (lesen, Vorschau, übernehmen).

Die Datei wird nicht gespeichert: „lesen“ gibt Blätter und Zeilen an den Browser zurück,
„Vorschau“ und „übernehmen“ bekommen sie wieder und rechnen denselben Plan (`reconcile.py`).
Eindeutiges wird übernommen, Offenes wird ein Vorgang. Es wird nichts gelöscht.
"""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.bodylimit import allow_body
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.budget.xlsx_read import XlsxError, read_sheets
from werkbank.modules.licensing.api import _audit, line
from werkbank.modules.licensing.entra import DirectoryError, LicenseDirectory, get_directory
from werkbank.modules.licensing.importer import (
    Candidate,
    PeopleIndex,
    Table,
    map_rows,
    normalize,
    sheet_table,
    suggest_roles,
)
from werkbank.modules.licensing.models import LicOrg, LicPackage
from werkbank.modules.licensing.name_links import load_links
from werkbank.modules.licensing.reconcile import Plan, execute, make_plan

router = APIRouter(prefix="/api/licensing/import")

Manager = Annotated[CurrentUser, Depends(require_roles(Role.LICENSE_MANAGER))]
DirectoryDep = Annotated[LicenseDirectory, Depends(get_directory)]
FILE_MAX_BYTES = 10 * 1024 * 1024
XLSX_TYPES = {
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/octet-stream",
}
Role_ = Literal["cost_center", "given_name", "name_prefix", "surname", "staff_group", "ignore"]


# --- 1. Lesen ---------------------------------------------------------------------------------


class ColumnOut(BaseModel):
    header: str
    role: str


class SheetOut(BaseModel):
    name: str
    columns: list[ColumnOut]
    rows: list[list[str]]
    # Vorschlag: Organisation mit gleichem Namen
    org_id: int | None


class ReadOut(BaseModel):
    sheets: list[SheetOut]


async def read_personnel_file(request: Request) -> list[tuple[Table, list[str]]]:
    """Liest alle sichtbaren Blätter der Personalliste aus dem Inhalt der Anfrage (wird nicht
    gespeichert). Je Blatt mit Kopfzeile und Zeilen: Tabelle und vorgeschlagene Spaltenrollen."""
    content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if content_type not in XLSX_TYPES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Nur Excel-Dateien (.xlsx)."
        )
    too_large = HTTPException(
        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
        detail=f"Die Datei ist größer als {FILE_MAX_BYTES // (1024 * 1024)} MB.",
    )
    allow_body(request, FILE_MAX_BYTES)
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > FILE_MAX_BYTES:
        raise too_large
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > FILE_MAX_BYTES:
            raise too_large
        chunks.append(chunk)
    try:
        sheets = read_sheets(b"".join(chunks))
    except XlsxError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(error)
        ) from error
    result: list[tuple[Table, list[str]]] = []
    for name, sheet in sheets:
        table = sheet_table(name, sheet)
        if table is None or not table.rows:
            continue
        result.append((table, suggest_roles(table.headers)))
    if not result:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="In der Datei steht kein Blatt mit einer Kopfzeile und Zeilen darunter.",
        )
    return result


@router.post("/read")
async def read_file(request: Request, user: Manager, db: DbDep) -> ReadOut:
    """Liest alle sichtbaren Blätter. Der Inhalt der Anfrage ist die Datei; sie wird nicht
    gespeichert."""
    tables = await read_personnel_file(request)
    orgs = {normalize(row.name): row.id for row in db.scalars(select(LicOrg))}
    result: list[SheetOut] = []
    for table, roles in tables:
        result.append(
            SheetOut(
                name=table.name,
                columns=[
                    ColumnOut(header=header, role=role)
                    for header, role in zip(table.headers, roles, strict=True)
                ],
                rows=table.rows,
                org_id=orgs.get(normalize(table.name)),
            )
        )
    _audit(db, request, user, "import_gelesen", "import", "datei", {"blaetter": len(result)})
    db.commit()
    return ReadOut(sheets=result)


# --- 2. Vorschau -------------------------------------------------------------------------------


class SheetIn(BaseModel):
    name: str = Field(max_length=120)
    # Bestehende Organisation (Pflicht; angelegt wird sie unter „Pakete“)
    org_id: int = Field(ge=1)
    # Paket für neu angelegte Stellen (None: keine Lizenz)
    default_package_id: int | None = None
    roles: list[Role_] = Field(max_length=100)
    headers: list[str] = Field(max_length=100)
    rows: list[list[str]] = Field(max_length=3000)

    @field_validator("rows")
    @classmethod
    def short_cells(cls, rows: list[list[str]]) -> list[list[str]]:
        for row in rows:
            if len(row) > 100 or any(len(cell) > 200 for cell in row):
                raise ValueError("Zeile zu lang")
        return [[line(cell) for cell in row] for row in rows]


class ReconcileIn(BaseModel):
    sheets: list[SheetIn] = Field(min_length=1, max_length=20)


class CandidateOut(BaseModel):
    oid: str
    name: str
    upn: str
    enabled: bool
    # Warum vorgeschlagen (z. B. „über die Mailadresse“); leer bei gleichem Namen
    reason: str = ""


class PreviewRowOut(BaseModel):
    id: str
    sheet: str
    line: int
    cost_center: str
    name: str
    staff_group: str
    # Bezeichnung der Stelle nach dem Abgleich; title_open: vorläufig aus der Kostenstelle
    title: str
    title_open: bool
    match: str
    person: CandidateOut | None
    candidates: list[CandidateOut]
    # anlegen, aktualisieren, unveraendert, weglassen
    action: str
    changes: list[str]
    # Vorgänge, die entstehen: person, bezeichnung
    cases: list[str]
    note: str
    existing_id: int | None


class MissingOut(BaseModel):
    position_id: int
    org_name: str
    title: str
    cost_center: str
    person_name: str
    person_oid: str | None


class PreviewOut(BaseModel):
    rows: list[PreviewRowOut]
    # Stellen mit Person, die nicht in der Liste steht (werden Vorgänge)
    missing: list[MissingOut]
    # Freie Stellen, die die Liste nicht berührt
    untouched_free: int
    counts: dict[str, int]
    # Personen aus Entra nicht lesbar: ohne sie lässt sich nicht abgleichen
    people_error: str


def _candidate(item: Candidate) -> CandidateOut:
    return CandidateOut(
        oid=item.oid, name=item.name, upn=item.upn, enabled=item.enabled, reason=item.reason
    )


def _plan(body: ReconcileIn, db: Session, directory: LicenseDirectory) -> tuple[Plan, str]:
    for sheet in body.sheets:
        if db.get(LicOrg, sheet.org_id) is None:
            raise HTTPException(status_code=422, detail="Diese Organisation gibt es nicht.")
        if (
            sheet.default_package_id is not None
            and db.get(LicPackage, sheet.default_package_id) is None
        ):
            raise HTTPException(status_code=422, detail="Dieses Paket gibt es nicht.")
    if len({sheet.org_id for sheet in body.sheets}) != len(body.sheets):
        raise HTTPException(
            status_code=422, detail="Jede Organisation darf nur einem Blatt zugeordnet sein."
        )
    people_error = ""
    try:
        index = PeopleIndex(directory.users(), load_links(db))
    except DirectoryError as exc:
        index = PeopleIndex([])
        people_error = f"Personen aus Entra ließen sich nicht lesen: {exc}"
    sheets = [
        (sheet.org_id, map_rows(sheet.name, list(sheet.roles), sheet.rows)) for sheet in body.sheets
    ]
    return make_plan(db, index, sheets), people_error


@router.post("/preview")
def preview(body: ReconcileIn, user: Manager, db: DbDep, directory: DirectoryDep) -> PreviewOut:
    """Was der Abgleich bewirken würde, ohne etwas zu ändern."""
    plan, people_error = _plan(body, db, directory)
    orgs = {org.id: org.name for org in db.scalars(select(LicOrg))}
    counts: dict[str, int] = {}
    rows: list[PreviewRowOut] = []
    for item in plan.rows:
        counts[item.action] = counts.get(item.action, 0) + 1
        for kind in item.cases:
            counts[f"vorgang_{kind}"] = counts.get(f"vorgang_{kind}", 0) + 1
        rows.append(
            PreviewRowOut(
                id=f"{item.row.sheet}:{item.row.line}",
                sheet=item.row.sheet,
                line=item.row.line,
                cost_center=item.row.cost_center,
                name=item.row.name,
                staff_group=item.row.staff_group,
                title=item.title,
                title_open=item.title_open,
                match=item.match,
                person=_candidate(item.person) if item.person else None,
                candidates=[_candidate(other) for other in item.candidates],
                action=item.action,
                changes=item.changes,
                cases=item.cases,
                note=item.note,
                existing_id=item.position.id if item.position else None,
            )
        )
    counts["vorgang_nicht_in_liste"] = len(plan.missing)
    return PreviewOut(
        rows=rows,
        missing=[
            MissingOut(
                position_id=entry.position.id,
                org_name=orgs.get(entry.org_id, ""),
                title=entry.position.title,
                cost_center=entry.position.cost_center,
                person_name=entry.position.person_name or entry.position.person_text,
                person_oid=entry.position.person_oid,
            )
            for entry in plan.missing
        ],
        untouched_free=plan.untouched_free,
        counts=counts,
        people_error=people_error,
    )


# --- 3. Übernehmen ----------------------------------------------------------------------------


class ApplyOut(BaseModel):
    created: int
    updated: int
    unchanged: int
    skipped: int
    cases_new: int
    cases_closed: int


@router.post("/apply")
def apply(
    request: Request, body: ReconcileIn, user: Manager, db: DbDep, directory: DirectoryDep
) -> ApplyOut:
    """Rechnet den Plan noch einmal und führt ihn aus."""
    plan, people_error = _plan(body, db, directory)
    if people_error:
        # Ohne Entra würde jede Person zum Vorgang: lieber gar nicht abgleichen
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=people_error)
    done = execute(
        db,
        plan,
        {sheet.org_id: sheet.default_package_id for sheet in body.sheets},
        user.display_name,
    )
    _audit(
        db,
        request,
        user,
        "abgleich_uebernommen",
        "import",
        "personalliste",
        {
            "angelegt": done.created,
            "aktualisiert": done.updated,
            "unveraendert": done.unchanged,
            "weggelassen": done.skipped,
            "vorgaenge_neu": done.cases_new,
            "vorgaenge_erledigt": done.cases_closed,
        },
    )
    db.commit()
    return ApplyOut(
        created=done.created,
        updated=done.updated,
        unchanged=done.unchanged,
        skipped=done.skipped,
        cases_new=done.cases_new,
        cases_closed=done.cases_closed,
    )
