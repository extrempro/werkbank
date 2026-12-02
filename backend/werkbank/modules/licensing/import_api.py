"""API des Excel-Imports der Lizenzverwaltung (lesen, prüfen, übernehmen).

Die Datei wird nicht gespeichert: „lesen“ gibt Blätter und Zeilen an den Browser zurück, „prüfen“
und „übernehmen“ bekommen sie wieder. Personen werden mit Entra abgeglichen; übernommen werden
nur Personen, die der Lizenz-Verwalter bestätigt hat (eindeutige sind vorbelegt). Es wird nichts
gelöscht.
"""

import re
from collections import defaultdict
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.budget.xlsx_read import XlsxError, read_sheets
from werkbank.modules.licensing.api import _audit, line, planned_packages
from werkbank.modules.licensing.entra import DirectoryError, LicenseDirectory, get_directory
from werkbank.modules.licensing.importer import (
    Candidate,
    ImportRow,
    PeopleIndex,
    map_rows,
    normalize,
    package_for,
    sheet_table,
    suggest_roles,
)
from werkbank.modules.licensing.models import LicOrg, LicPackage, LicPosition, LicPositionEvent

router = APIRouter(prefix="/api/licensing/import")

Manager = Annotated[CurrentUser, Depends(require_roles(Role.LICENSE_MANAGER))]
DirectoryDep = Annotated[LicenseDirectory, Depends(get_directory)]
FILE_MAX_BYTES = 10 * 1024 * 1024
XLSX_TYPES = {
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/octet-stream",
}
Role_ = Literal[
    "title",
    "staff_group",
    "cost_center",
    "department",
    "group_label",
    "group_mark",
    "name",
    "license",
    "license_mark",
    "ignore",
]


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


@router.post("/read")
async def read_file(request: Request, user: Manager, db: DbDep) -> ReadOut:
    """Liest alle sichtbaren Blätter. Der Inhalt der Anfrage ist die Datei; sie wird nicht
    gespeichert."""
    content_type = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if content_type not in XLSX_TYPES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, detail="Nur Excel-Dateien (.xlsx)."
        )
    too_large = HTTPException(
        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
        detail=f"Die Datei ist größer als {FILE_MAX_BYTES // (1024 * 1024)} MB.",
    )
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
    package_names = list(db.scalars(select(LicPackage.name)))
    orgs = {normalize(row.name): row.id for row in db.scalars(select(LicOrg))}
    result: list[SheetOut] = []
    for name, sheet in sheets:
        table = sheet_table(name, sheet)
        if table is None or not table.rows:
            continue
        roles = suggest_roles(table.headers, package_names)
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
    if not result:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="In der Datei steht kein Blatt mit einer Kopfzeile und Zeilen darunter.",
        )
    _audit(db, request, user, "import_gelesen", "import", "datei", {"blaetter": len(result)})
    db.commit()
    return ReadOut(sheets=result)


# --- 2. Prüfen --------------------------------------------------------------------------------


class SheetIn(BaseModel):
    name: str = Field(max_length=120)
    # Bestehende Organisation (Pflicht; angelegt wird sie unter „Stellen“)
    org_id: int = Field(ge=1)
    # Paket für Zeilen ohne eigenen Lizenzwert (None: keine Lizenz)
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


OID_PATTERN = re.compile(r"[0-9a-fA-F-]{36}")


class CheckIn(BaseModel):
    sheets: list[SheetIn] = Field(min_length=1, max_length=20)
    # Je Blatt (Organisation): Wert der Lizenzspalte → Paket (None: keine Lizenz);
    # fehlende Werte schlägt der Server vor
    packages: dict[str, dict[str, int | None]] = {}
    mode: Literal["neu", "aktualisieren"] = "neu"
    # Von Hand gewählte Personen je Zeile („Blatt:Zeile“): Objekt-ID oder leer (keine Person,
    # Name bleibt Text). Damit rechnet die Prüfung Zuordnung und Vorschlag mit der Wahl.
    persons: dict[str, str] = Field(default={}, max_length=5000)

    @field_validator("persons")
    @classmethod
    def valid_oids(cls, value: dict[str, str]) -> dict[str, str]:
        for key, oid in value.items():
            if len(key) > 140 or (oid and not OID_PATTERN.fullmatch(oid)):
                raise ValueError("Ungültige Person")
        return value


class CandidateOut(BaseModel):
    oid: str
    name: str
    upn: str
    enabled: bool


class CheckRowOut(BaseModel):
    id: str
    sheet: str
    line: int
    title: str
    staff_group: str
    cost_center: str
    department: str
    group_label: str
    name: str
    license: str
    # Pakete aus den Lizenzwerten (bzw. das Paket des Blatts), höchstens ein Basispaket
    package_ids: list[int]
    match: str
    person: CandidateOut | None
    candidates: list[CandidateOut]
    # Hinweise: doppelt (gleiche Person mehrmals), gleich (gleiche Zeile), schon auf einer Stelle
    flags: list[str]
    existing_id: int | None
    changes: list[str]
    # Vorschlag: anlegen, aktualisieren, weglassen
    action: str


class CheckOut(BaseModel):
    rows: list[CheckRowOut]
    # Je Blatt: Werte der Lizenzspalte mit Paket (vorgeschlagen oder gewählt)
    packages: dict[str, dict[str, int | None]]
    counts: dict[str, int]
    # Personen aus Entra nicht lesbar: Abgleich fehlt, Namen bleiben Text
    people_error: str


def _candidate(item: Candidate) -> CandidateOut:
    return CandidateOut(
        oid=item.oid,
        name=item.name,
        upn=item.upn,
        enabled=item.enabled,
    )


def _changes(
    existing: LicPosition, row: ImportRow, package_ids: list[int], oid: str | None
) -> list[str]:
    labels = {
        "title": "Stelle",
        "staff_group": "Beschäftigungsgruppe",
        "cost_center": "Kostenstelle",
        "department": "Abteilung",
        "group_label": "Gruppe",
    }
    changes = [
        f"{label}: {getattr(existing, key) or '-'} → {getattr(row, key) or '-'}"
        for key, label in labels.items()
        if (getattr(row, key) or "") != (getattr(existing, key) or "")
    ]
    if sorted(package_ids) != existing.package_ids:
        changes.append("Pakete geändert")
    if oid and oid != existing.person_oid:
        changes.append("Person geändert")
    return changes


def _key(*parts: str) -> str:
    return "|".join(normalize(part) for part in parts)


def _row_key(row: ImportRow) -> str:
    return _key(
        row.sheet,
        row.title,
        row.staff_group,
        row.cost_center,
        row.department,
        row.group_label,
        row.name,
        row.license,
    )


@router.post("/check")
def check(body: CheckIn, user: Manager, db: DbDep, directory: DirectoryDep) -> CheckOut:
    package_rows = list(db.scalars(select(LicPackage)))
    package_names = {row.id: row.name for row in package_rows}
    kinds = {row.id: row.kind for row in package_rows}
    people_error = ""
    try:
        index = PeopleIndex(directory.users())
    except DirectoryError as exc:
        index = PeopleIndex([])
        people_error = f"Personen aus Entra ließen sich nicht lesen: {exc}"
    rows: list[ImportRow] = []
    org_of_sheet: dict[str, int] = {}
    default_of_sheet: dict[str, int | None] = {}
    for sheet in body.sheets:
        if db.get(LicOrg, sheet.org_id) is None:
            raise HTTPException(status_code=422, detail="Diese Organisation gibt es nicht.")
        if sheet.default_package_id is not None and sheet.default_package_id not in package_names:
            raise HTTPException(status_code=422, detail="Dieses Paket gibt es nicht.")
        org_of_sheet[sheet.name] = sheet.org_id
        default_of_sheet[sheet.name] = sheet.default_package_id
        rows.extend(map_rows(sheet.name, list(sheet.roles), sheet.rows, sheet.headers))
    # Jede Organisation kann denselben Lizenzwert (z. B. „E3“) einem anderen Paket zuordnen
    mapping: dict[str, dict[str, int | None]] = {}
    for row in rows:
        of_sheet = mapping.setdefault(row.sheet, {})
        for value in row.licenses:
            if value in of_sheet:
                continue
            chosen = body.packages.get(row.sheet, {}).get(value, -1)
            if chosen == -1:
                of_sheet[value] = package_for(value, package_names)
            else:
                if chosen is not None and chosen not in package_names:
                    raise HTTPException(status_code=422, detail="Dieses Paket gibt es nicht.")
                of_sheet[value] = chosen
    mapping = {sheet: values for sheet, values in mapping.items() if values}

    matches = [index.match(row.name) for row in rows]
    members = {member.oid.lower(): member for member in index.members}
    # Person je Zeile: von Hand gewählt (persons) oder aus dem Abgleich
    people: list[Candidate | None] = []
    for row, found in zip(rows, matches, strict=True):
        picked = body.persons.get(f"{row.sheet}:{row.line}")
        if picked is None:
            people.append(found.person)
        elif picked == "":
            people.append(None)
        else:
            member = members.get(picked.lower())
            if member is None:
                raise HTTPException(status_code=422, detail="Diese Person gibt es in Entra nicht.")
            people.append(Candidate(member.oid, member.name, member.upn, member.enabled))
    oids = [person.oid.lower() if person is not None else None for person in people]

    by_oid: dict[str, list[int]] = defaultdict(list)
    by_row: dict[str, list[int]] = defaultdict(list)
    for position, (row, oid) in enumerate(zip(rows, oids, strict=True)):
        if oid is not None:
            by_oid[oid].append(position)
        by_row[_row_key(row)].append(position)

    existing = list(db.scalars(select(LicPosition).order_by(LicPosition.id)))
    on_position: dict[str, list[LicPosition]] = defaultdict(list)
    by_place: dict[tuple[int, str], list[LicPosition]] = defaultdict(list)
    for item in existing:
        if item.person_oid:
            on_position[item.person_oid.lower()].append(item)
        by_place[(item.org_id, _key(item.title, item.department, item.group_label))].append(item)

    # Jede bestehende Stelle passt zu höchstens einer Zeile. Zuerst die eigenen Stellen der
    # Personen in der Organisation, dann freie Stellen am gleichen Platz. Eine Stelle mit einer
    # anderen Person wird nie übernommen.
    claimed: set[int] = set()
    found_position: dict[int, LicPosition] = {}

    def repeat(position: int) -> bool:
        """Wiederholung einer Zeile (alle Spalten gleich)."""
        return by_row[_row_key(rows[position])][0] != position

    for position, (row, oid) in enumerate(zip(rows, oids, strict=True)):
        org_id = org_of_sheet.get(row.sheet)
        if oid is None or org_id is None or repeat(position):
            continue
        place = _key(row.title, row.department, row.group_label)
        own = [
            item
            for item in on_position.get(oid, [])
            if item.org_id == org_id and item.id not in claimed
        ]
        if own:
            pick = next(
                (
                    item
                    for item in own
                    if _key(item.title, item.department, item.group_label) == place
                ),
                own[0],
            )
            found_position[position] = pick
            claimed.add(pick.id)

    def placed_elsewhere(position: int) -> bool:
        """Person sitzt schon auf einer Stelle oder kommt in einer früheren Zeile vor."""
        oid = oids[position]
        if oid is None or position in found_position:
            return False
        if on_position.get(oid):
            return True
        return any(
            other != position and (other in found_position or other < position)
            for other in by_oid[oid]
        )

    for position, row in enumerate(rows):
        org_id = org_of_sheet.get(row.sheet)
        if (
            org_id is None
            or position in found_position
            or repeat(position)
            or placed_elsewhere(position)
        ):
            continue
        place = _key(row.title, row.department, row.group_label)
        free = [
            item
            for item in by_place.get((org_id, place), [])
            if item.id not in claimed and not item.person_oid
        ]
        name = normalize(row.name)
        pick_free = next(
            (item for item in free if name and normalize(item.person_text) == name),
            next((item for item in free if not item.person_text.strip()), None),
        )
        if pick_free is not None:
            found_position[position] = pick_free
            claimed.add(pick_free.id)

    result: list[CheckRowOut] = []
    counts: dict[str, int] = defaultdict(int)
    for position, (row, found) in enumerate(zip(rows, matches, strict=True)):
        counts[found.category] += 1
        oid = oids[position]
        person = people[position]
        flags: list[str] = []
        if oid and len(by_oid[oid]) > 1:
            flags.append("doppelt")
        if repeat(position):
            flags.append("gleich")
        match_existing = found_position.get(position)
        elsewhere = [item for item in on_position.get(oid or "", []) if item is not match_existing]
        if oid and elsewhere:
            flags.append("schon_auf_stelle")
        # Ohne eigenen Lizenzwert: das Paket, das für die Organisation vorgegeben ist
        if row.licenses:
            wanted = [mapping.get(row.sheet, {}).get(value) for value in row.licenses]
        else:
            wanted = [default_of_sheet.get(row.sheet)]
        package_ids: list[int] = []
        for package_id in wanted:
            if package_id is None or package_id in package_ids:
                continue
            if kinds.get(package_id) == "basis" and any(
                kinds.get(other) == "basis" for other in package_ids
            ):
                # Nur ein Basispaket je Stelle: das erste gilt
                if "mehrere_basis" not in flags:
                    flags.append("mehrere_basis")
                continue
            package_ids.append(package_id)
        package_ids.sort()
        changes = _changes(match_existing, row, package_ids, oid) if match_existing else []
        if repeat(position):
            action = "weglassen"
        elif match_existing is not None:
            action = "aktualisieren" if body.mode == "aktualisieren" and changes else "weglassen"
        elif placed_elsewhere(position):
            # Person sitzt schon auf einer Stelle oder steht weiter oben: nicht noch eine dazu
            action = "weglassen"
        else:
            action = "anlegen"
        result.append(
            CheckRowOut(
                id=f"{row.sheet}:{row.line}",
                sheet=row.sheet,
                line=row.line,
                title=row.title,
                staff_group=row.staff_group,
                cost_center=row.cost_center,
                department=row.department,
                group_label=row.group_label,
                name=row.name,
                license=row.license,
                package_ids=package_ids,
                match=found.category,
                person=_candidate(person) if person is not None else None,
                candidates=[_candidate(item) for item in found.candidates],
                flags=flags,
                existing_id=match_existing.id if match_existing else None,
                changes=changes,
                action=action,
            )
        )
    return CheckOut(rows=result, packages=mapping, counts=dict(counts), people_error=people_error)


# --- 3. Übernehmen ----------------------------------------------------------------------------


class ApplyPerson(BaseModel):
    oid: str = Field(min_length=36, max_length=36, pattern=r"^[0-9a-fA-F-]{36}$")
    name: str = Field(default="", max_length=200)
    upn: str = Field(default="", max_length=200)


class ApplyRow(BaseModel):
    sheet: str = Field(max_length=120)
    action: Literal["anlegen", "aktualisieren", "weglassen"]
    existing_id: int | None = None
    title: str = Field(min_length=1, max_length=160)
    staff_group: str = Field(default="", max_length=120)
    cost_center: str = Field(default="", max_length=120)
    department: str = Field(default="", max_length=120)
    group_label: str = Field(default="", max_length=40)
    person: ApplyPerson | None = None
    person_text: str = Field(default="", max_length=200)
    package_ids: list[int] = Field(default=[], max_length=20)

    @field_validator(
        "sheet", "title", "staff_group", "cost_center", "department", "group_label", "person_text"
    )
    @classmethod
    def plain(cls, value: str) -> str:
        return line(value)


class ApplySheet(BaseModel):
    name: str = Field(max_length=120)
    # Bestehende Organisation (Pflicht)
    org_id: int = Field(ge=1)

    @field_validator("name")
    @classmethod
    def plain(cls, value: str) -> str:
        value = line(value)
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value


class ApplyIn(BaseModel):
    sheets: list[ApplySheet] = Field(min_length=1, max_length=20)
    rows: list[ApplyRow] = Field(max_length=10000)


class ApplyOut(BaseModel):
    created: int
    updated: int
    skipped: int


def _imported(db: Session, position_id: int, user: CurrentUser, text: str) -> None:
    db.add(
        LicPositionEvent(
            position_id=position_id, user_name=user.display_name, text=text, imported=True
        )
    )


@router.post("/apply")
def apply(request: Request, body: ApplyIn, user: Manager, db: DbDep) -> ApplyOut:
    orgs: dict[str, LicOrg] = {}
    for sheet in body.sheets:
        org = db.get(LicOrg, sheet.org_id)
        if org is None:
            raise HTTPException(status_code=422, detail="Diese Organisation gibt es nicht.")
        orgs[sheet.name] = org
    counts = {"anlegen": 0, "aktualisieren": 0, "weglassen": 0}
    for row in body.rows:
        if row.action == "weglassen":
            counts["weglassen"] += 1
            continue
        target_org = orgs.get(row.sheet)
        if target_org is None:
            raise HTTPException(status_code=422, detail="Zeile gehört zu keinem Blatt.")
        planned = planned_packages(db, row.package_ids)
        if row.action == "aktualisieren":
            target = db.get(LicPosition, row.existing_id) if row.existing_id else None
            if target is None:
                raise HTTPException(status_code=422, detail="Die Stelle gibt es nicht mehr.")
            changed = []
            for key in ("title", "staff_group", "cost_center", "department", "group_label"):
                if getattr(target, key) != getattr(row, key):
                    setattr(target, key, getattr(row, key))
                    changed.append(key)
            if target.package_ids != sorted(set(row.package_ids)):
                target.packages = planned
                changed.append("package")
            if row.person is not None and target.person_oid != row.person.oid.lower():
                target.person_oid = row.person.oid.lower()
                target.person_name = row.person.name
                target.person_upn = row.person.upn
                target.person_text = ""
                changed.append("person")
            if changed:
                _imported(db, target.id, user, "Aus Excel-Import aktualisiert")
            counts["aktualisieren"] += 1
            continue
        position = LicPosition(
            org_id=target_org.id,
            title=row.title,
            staff_group=row.staff_group,
            cost_center=row.cost_center,
            department=row.department,
            group_label=row.group_label,
            person_oid=row.person.oid.lower() if row.person else None,
            person_name=row.person.name if row.person else "",
            person_upn=row.person.upn if row.person else "",
            person_text="" if row.person else row.person_text,
        )
        position.packages = planned
        db.add(position)
        db.flush()
        _imported(db, position.id, user, "Aus Excel-Import angelegt")
        counts["anlegen"] += 1
    _audit(
        db,
        request,
        user,
        "import_uebernommen",
        "import",
        "datei",
        {
            "angelegt": counts["anlegen"],
            "aktualisiert": counts["aktualisieren"],
            "weggelassen": counts["weglassen"],
        },
    )
    db.commit()
    return ApplyOut(
        created=counts["anlegen"],
        updated=counts["aktualisieren"],
        skipped=counts["weglassen"],
    )
