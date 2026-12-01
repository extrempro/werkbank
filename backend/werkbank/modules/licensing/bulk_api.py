"""Mehrfachbearbeitung und Excel-Export der Stellen (design.md „Mehrfachbearbeitung und Export“).

Vorschau und Ausführung nehmen dieselbe Anfrage: welche Stellen (Objekt-IDs) und was mit ihnen
passiert (ein Feld setzen oder löschen). Die Vorschau sagt je Folge, wie viele es trifft, und
zeigt die ersten Einträge mit vorher und nachher; ausgeführt wird erst nach Bestätigung. Der
Server prüft Rolle und jeden Eintrag; ein Audit-Eintrag je Vorgang, nur mit Zahlen.
"""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import XLSX_TYPE, Cell, Sheet, workbook
from werkbank.modules.licensing.api import _event, line, positions_out
from werkbank.modules.licensing.models import LicPackage, LicPosition

router = APIRouter(prefix="/api/licensing")
Manager = Annotated[CurrentUser, Depends(require_roles(Role.LICENSE_MANAGER))]
Reader = Annotated[CurrentUser, Depends(require_roles(Role.LICENSE_READER, Role.LICENSE_MANAGER))]

MAX_IDS = 5000
SAMPLES = 10
# Felder, die sich für mehrere Stellen auf einmal setzen lassen
FIELD_LABELS = {
    "package_id": "Geplantes Paket",
    "department": "Abteilung",
    "group_label": "Gruppe",
    "cost_center": "Kostenstelle",
    "staff_group": "Beschäftigungsgruppe",
}


BulkField = Literal["package_id", "department", "group_label", "cost_center", "staff_group"]


class BulkChange(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["setzen", "loeschen"]
    field: (
        Literal["package_id", "department", "group_label", "cost_center", "staff_group"] | None
    ) = None
    # Neuer Wert: Paket-ID als Text, leer = keine Lizenz bzw. leeres Feld
    value: str = Field(default="", max_length=200)


class BulkSample(BaseModel):
    id: int
    title: str
    before: str
    after: str


class BulkGroup(BaseModel):
    # aendern, gleich, nicht_moeglich, loeschen
    kind: str
    count: int
    reason: str = ""


class BulkPreview(BaseModel):
    total: int
    affected: int
    groups: list[BulkGroup]
    samples: list[BulkSample]


class BulkResult(BaseModel):
    affected: int
    unchanged: int


class ExportIn(BaseModel):
    # None: alle Stellen
    ids: list[int] | None = Field(default=None, max_length=MAX_IDS)


def _rows(db: Session, ids: list[int]) -> list[LicPosition]:
    rows = list(
        db.scalars(select(LicPosition).where(LicPosition.id.in_(set(ids))).order_by(LicPosition.id))
    )
    if len(rows) != len(set(ids)):
        raise HTTPException(status_code=422, detail="Nicht alle Stellen gibt es noch.")
    return rows


def _target(db: Session, body: BulkChange) -> tuple[str, int | str | None, str]:
    """Feld, neuer Wert und dessen Anzeige; prüft Paket und Pflichtangaben."""
    if body.action == "loeschen":
        return "", None, ""
    if body.field is None:
        raise HTTPException(status_code=422, detail="Welches Feld soll sich ändern?")
    if body.field == "package_id":
        if not body.value.strip():
            return "package_id", None, "keine Lizenz"
        try:
            package_id = int(body.value)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail="Dieses Paket gibt es nicht.") from exc
        pack = db.get(LicPackage, package_id)
        if pack is None:
            raise HTTPException(status_code=422, detail="Dieses Paket gibt es nicht.")
        return "package_id", package_id, pack.name
    text = line(body.value)
    return body.field, text, text or "leer"


def _shown(db: Session, field: str, value: object) -> str:
    if field == "package_id":
        if value is None:
            return "keine Lizenz"
        pack = db.get(LicPackage, value)
        return pack.name if pack else "?"
    return str(value) if value else "leer"


@router.post("/positions/bulk/preview")
def bulk_preview(body: BulkChange, user: Manager, db: DbDep) -> BulkPreview:
    """Was die Mehrfachaktion bewirken würde, ohne etwas zu ändern."""
    rows = _rows(db, body.ids)
    field, value, label = _target(db, body)
    if body.action == "loeschen":
        return BulkPreview(
            total=len(rows),
            affected=len(rows),
            groups=[BulkGroup(kind="loeschen", count=len(rows))],
            samples=[
                BulkSample(id=row.id, title=row.title, before=row.title, after="gelöscht")
                for row in rows[:SAMPLES]
            ],
        )
    change = [row for row in rows if getattr(row, field) != value]
    same = len(rows) - len(change)
    groups = [BulkGroup(kind="aendern", count=len(change))]
    if same:
        groups.append(BulkGroup(kind="gleich", count=same))
    return BulkPreview(
        total=len(rows),
        affected=len(change),
        groups=groups,
        samples=[
            BulkSample(
                id=row.id,
                title=row.title,
                before=_shown(db, field, getattr(row, field)),
                after=label,
            )
            for row in change[:SAMPLES]
        ],
    )


@router.post("/positions/bulk/apply")
def bulk_apply(request: Request, body: BulkChange, user: Manager, db: DbDep) -> BulkResult:
    """Führt die Mehrfachaktion aus. Was schon so ist, bleibt unverändert."""
    rows = _rows(db, body.ids)
    field, value, label = _target(db, body)
    ip = request.client.host if request.client else None
    if body.action == "loeschen":
        for row in rows:
            db.delete(row)
        write_audit(
            db,
            module="lizenzen",
            action="lizenzen.stellen_geloescht",
            user_id=user.user_id,
            object_type="stelle",
            object_id="mehrere",
            ip=ip,
            details={"stellen": len(rows)},
        )
        db.commit()
        return BulkResult(affected=len(rows), unchanged=0)
    changed = 0
    for row in rows:
        if getattr(row, field) == value:
            continue
        before = _shown(db, field, getattr(row, field))
        setattr(row, field, value)
        _event(
            db,
            row.id,
            user,
            f"{FIELD_LABELS[field]} geändert (mehrere Stellen): {before} → {label}",
        )
        changed += 1
    write_audit(
        db,
        module="lizenzen",
        action="lizenzen.stellen_mehrfach",
        user_id=user.user_id,
        object_type="stelle",
        object_id="mehrere",
        ip=ip,
        details={"feld": field, "stellen": changed, "gleich": len(rows) - changed},
    )
    db.commit()
    return BulkResult(affected=changed, unchanged=len(rows) - changed)


@router.post("/positions/export")
def export_positions(body: ExportIn, user: Reader, db: DbDep) -> Response:
    """Stellen als Excel-Datei: alle oder die gewählten, mit den Spalten der Liste."""
    query = select(LicPosition).order_by(LicPosition.org_id, LicPosition.title, LicPosition.id)
    if body.ids is not None:
        query = query.where(LicPosition.id.in_(set(body.ids)))
    rows = positions_out(db, list(db.scalars(query)))
    table: list[list[Cell]] = [
        [
            "Organisation",
            "Stelle",
            "Beschäftigungsgruppe",
            "Kostenstelle",
            "Abteilung",
            "Gruppe",
            "Person",
            "Anmeldename",
            "Geplantes Paket",
            "Lizenz",
            "Abweichungen",
            "Notiz",
        ]
    ]
    for row in rows:
        table.append(
            [
                row.org_name,
                row.title,
                row.staff_group,
                row.cost_center,
                row.department,
                row.group_label,
                row.person_name or row.person_text or "frei",
                row.person_upn,
                row.package_name or "keine Lizenz",
                row.sku_name,
                len(row.deviations) or None,
                row.note,
            ]
        )
    write_audit(
        db,
        module="lizenzen",
        action="lizenzen.stellen_exportiert",
        user_id=user.user_id,
        object_type="stelle",
        object_id="mehrere",
        details={"stellen": len(rows)},
    )
    db.commit()
    return Response(
        content=workbook([Sheet(name="Stellen", rows=table)]),
        media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="stellen.xlsx"'},
    )
