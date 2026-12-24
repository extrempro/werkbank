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

from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS, BulkId, BulkPreview, BulkResult, Plan, db_id
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep, require_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import XLSX_TYPE, Cell, Sheet, workbook
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryPosition,
)
from werkbank.modules.inventory.person_change import (
    DEVICES_OPEN,
    DeviceChoices,
    change_person,
    lock_changes,
    undecided,
)
from werkbank.modules.inventory.personnel_list import usage
from werkbank.modules.inventory.staff import position_state, record_changes
from werkbank.modules.licensing.api import CHANGED_HERE, _event, line, packages_label, positions_out
from werkbank.modules.licensing.models import LicPackage, LicPosition

router = APIRouter(prefix="/api/licensing")

Manager = Annotated[CurrentUser, Depends(require_roles(Role.LICENSE_MANAGER))]
Reader = Annotated[CurrentUser, Depends(require_roles(Role.LICENSE_READER, Role.LICENSE_MANAGER))]

# Felder, die sich für mehrere Stellen auf einmal setzen lassen
FIELD_LABELS = {
    "package_add": "Paket hinzugefügt",
    "package_remove": "Paket entfernt",
    "package_clear": "Keine Lizenz",
    "department_id": "Abteilung",
    "group_label": "Gruppe",
    "staff_group": "Beschäftigungsgruppe",
    "person_clear": "Person entfernt",
    "outside_list": "Personalliste",
}
# Textfelder mit ihrer Länge in der Datenbank
TEXT_LIMITS = {"group_label": 40, "staff_group": 120}

BulkField = Literal[
    "package_add",
    "package_remove",
    "package_clear",
    "department_id",
    "group_label",
    "staff_group",
    "person_clear",
    "outside_list",
]


class BulkChange(BaseModel):
    ids: list[BulkId] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["setzen", "loeschen"]
    field: BulkField | None = None
    # Neuer Wert: Paket- bzw. Abteilungs-ID als Text (leer: keine Abteilung), Text des Felds oder
    # bei „outside_list“ „ja“ (nicht in der Personalliste erwartet) bzw. „nein“
    value: str = Field(default="", max_length=200)
    # bei „person_clear“: was je Gerät im IT-Bestand passiert
    devices: DeviceChoices = []


class ExportIn(BaseModel):
    # None: alle Stellen
    ids: list[BulkId] | None = Field(default=None, max_length=MAX_IDS)


def _rows(db: Session, body: BulkChange) -> list[LicPosition]:
    ids = body.ids
    query = select(LicPosition).where(LicPosition.id.in_(set(ids))).order_by(LicPosition.id)
    if body.action == "setzen":
        # Festhalten: Ein gleichzeitiges Löschen sieht danach, was hier geplant wurde
        query = query.with_for_update(read=True, key_share=True)
    rows = list(db.scalars(query))
    if len(rows) != len(set(ids)):
        raise HTTPException(status_code=422, detail="Nicht alle Stellen gibt es noch.")
    return rows


def _package(db: Session, value: str) -> LicPackage:
    number = db_id(value)
    pack = db.get(LicPackage, number) if number else None
    if pack is None:
        raise HTTPException(status_code=422, detail="Dieses Paket gibt es nicht.")
    return pack


def _next_packages(row: LicPosition, field: str, pack: LicPackage | None) -> list[LicPackage]:
    """Pakete nach der Änderung. Ein neues Basispaket ersetzt das bisherige."""
    current = list(row.packages)
    if field == "package_clear" or pack is None:
        return []
    if field == "package_remove":
        return [item for item in current if item.id != pack.id]
    if any(item.id == pack.id for item in current):
        return current
    if pack.kind == "basis":
        current = [item for item in current if item.kind != "basis"]
    return sorted([*current, pack], key=lambda item: item.id)


def _department(db: Session, value: str) -> InventoryDepartment | None:
    if not value.strip():
        return None
    number = db_id(value)
    dept = db.get(InventoryDepartment, number) if number else None
    if dept is None:
        raise HTTPException(status_code=422, detail="Diese Abteilung gibt es nicht.")
    return dept


def _plan(db: Session, body: BulkChange, rows: list[LicPosition]) -> tuple[Plan, object]:
    """Folgen je Stelle; zweiter Wert: neues Paket, neue Abteilung bzw. neuer Text."""
    plan = Plan(delete=body.action == "loeschen")
    if body.action == "loeschen":
        used = usage(db, {row.inventory_position_id for row in rows})
        for row in rows:
            blocker = used[row.inventory_position_id].blocker
            if blocker:
                plan.add_blocked(row.id, f"hängt noch: {blocker}")
            else:
                plan.add_change(row.id, row.title, row.title, "gelöscht")
        return plan, None
    if body.field is None:
        raise HTTPException(status_code=422, detail="Welches Feld soll sich ändern?")
    if body.field == "department_id":
        dept = _department(db, body.value)
        names = dict(db.execute(select(InventoryDepartment.id, InventoryDepartment.name)).all())
        for row in rows:
            if row.department_id == (dept.id if dept else None):
                plan.same.append(row.id)
            else:
                before = names.get(row.department_id or 0, "") or "keine"
                plan.add_change(row.id, row.title, before, dept.name if dept else "keine")
        return plan, dept
    if body.field == "person_clear":
        open_devices = undecided(db, [row.stelle for row in rows], body.devices)
        for row in rows:
            before = row.person_name or row.person_text
            if row.person_oid is None and not row.person_text:
                plan.same.append(row.id)
            elif row.inventory_position_id in open_devices:
                plan.add_blocked(row.id, DEVICES_OPEN)
            else:
                plan.add_change(row.id, row.title, before, "frei")
        return plan, None
    if body.field == "outside_list":
        if body.value not in ("ja", "nein"):
            raise HTTPException(status_code=422, detail="Wert „ja“ oder „nein“.")
        wanted = body.value == "ja"
        label = {True: "nicht erwartet", False: "erwartet"}
        for row in rows:
            if row.stelle.outside_list == wanted:
                plan.same.append(row.id)
            else:
                plan.add_change(row.id, row.title, label[row.stelle.outside_list], label[wanted])
        return plan, wanted
    if body.field in TEXT_LIMITS:
        try:
            text = line(body.value)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=f"{exc}.") from exc
        if len(text) > TEXT_LIMITS[body.field]:
            raise HTTPException(
                status_code=422, detail=f"Höchstens {TEXT_LIMITS[body.field]} Zeichen."
            )
        for row in rows:
            before = getattr(row, body.field)
            if before == text:
                plan.same.append(row.id)
            else:
                plan.add_change(row.id, row.title, before or "leer", text or "leer")
        return plan, text
    pack = None if body.field == "package_clear" else _package(db, body.value)
    for row in rows:
        after = _next_packages(row, body.field, pack)
        if [item.id for item in after] == row.package_ids:
            plan.same.append(row.id)
        else:
            plan.add_change(row.id, row.title, packages_label(row.packages), packages_label(after))
    return plan, pack


@router.post("/positions/bulk/preview")
def bulk_preview(body: BulkChange, user: Manager, db: DbDep) -> BulkPreview:
    """Was die Mehrfachaktion bewirken würde, ohne etwas zu ändern."""
    rows = _rows(db, body)
    plan, _ = _plan(db, body, rows)
    return plan.preview(len(rows))


@router.post("/positions/bulk/apply")
def bulk_apply(
    request: Request, body: BulkChange, user: Manager, db: DbDep, settings: SettingsDep
) -> BulkResult:
    """Führt die Mehrfachaktion aus; ab 500 Stellen im Hintergrund."""
    if body.field == "person_clear":
        lock_changes(db)
    plan, _ = _plan(db, body, _rows(db, body))
    ip = request.client.host if request.client else None
    return run_bulk(db, settings, "lizenzen.stellen", user, body, ip, plan)


@register_bulk(
    "lizenzen.stellen",
    BulkChange,
    ("Stelle", "Stellen"),
    "/m365/lizenzverwaltung/stellen",
    (Role.LICENSE_MANAGER,),
)
def _apply(
    db: Session, settings: Settings, user: CurrentUser, body: BulkChange, ip: str | None
) -> BulkResult:
    if body.field == "person_clear":
        # Vor dem Plan: Danach ändert kein anderer Wechsel mehr, was hier entschieden ist
        lock_changes(db)
    rows = _rows(db, body)
    plan, value = _plan(db, body, rows)
    chosen = set(plan.change)
    leaving = {row.inventory_position_id for row in rows if row.id in chosen}
    if body.action == "loeschen":
        # Spät importiert: die Prüfungen hängen am IT-Bestand
        from werkbank.modules.inventory.position_reviews import forget_positions

        forget_positions(
            db,
            [row.stelle.id for row in rows if row.id in chosen and row.stelle is not None],
            user.display_name,
        )
    for row in rows:
        if row.id not in chosen:
            continue
        if body.action == "loeschen":
            db.delete(row.stelle)
            continue
        if body.field == "person_clear":
            change_person(db, user, row.stelle, None, "", body.devices, leaving=leaving)
        state = position_state(db, row.stelle)
        if body.field == "department_id":
            dept = value if isinstance(value, InventoryDepartment) else None
            row.department_id = dept.id if dept else None
        elif body.field == "person_clear":
            row.person_oid = None
            row.person_name = ""
            row.person_upn = ""
            row.person_text = ""
        elif body.field == "outside_list":
            row.stelle.outside_list = value is True
        elif body.field in TEXT_LIMITS:
            before = getattr(row, body.field) or "leer"
            setattr(row, body.field, value)
            if body.field == "group_label":
                _event(
                    db,
                    row.id,
                    user,
                    f"Gruppe geändert (mehrere Stellen): {before} → {value or 'leer'}",
                )
        elif body.field is not None:
            pack = value if isinstance(value, LicPackage) else None
            row.packages = _next_packages(row, body.field, pack)
            _event(
                db,
                row.id,
                user,
                f"Lizenz geplant (mehrere Stellen): {packages_label(row.packages)}",
            )
        # Gemeinsame Angaben (Abteilung, Person …) stehen im Verlauf beider Bereiche
        record_changes(db, user, row.stelle, state, f"{CHANGED_HERE} (mehrere Stellen)")
    result = plan.result()
    write_audit(
        db,
        module="lizenzen",
        action="lizenzen.stellen_geloescht"
        if body.action == "loeschen"
        else "lizenzen.stellen_mehrfach",
        user_id=user.user_id,
        object_type="stelle",
        object_id="mehrere",
        ip=ip,
        details={
            "feld": body.field,
            "stellen": result.affected,
            "gleich": result.unchanged,
        },
    )
    db.commit()
    return result


@router.post("/positions/export")
def export_positions(body: ExportIn, user: Reader, db: DbDep) -> Response:
    """Stellen als Excel-Datei: alle oder die gewählten, mit den Spalten der Liste."""
    query = (
        select(LicPosition)
        .join(LicPosition.stelle)
        .order_by(InventoryPosition.name, InventoryPosition.number, LicPosition.id)
    )
    if body.ids is not None:
        query = query.where(LicPosition.id.in_(set(body.ids)))
    rows = positions_out(db, list(db.scalars(query)))
    table: list[list[Cell]] = [
        [
            "Nummer",
            "Stelle",
            "Abteilung",
            "Beschäftigungsgruppe",
            "Gruppe",
            "Person",
            "Anmeldename",
            "Geplante Pakete",
            "Lizenzen",
            "Abweichungen",
            "Notiz",
        ]
    ]
    for row in rows:
        table.append(
            [
                row.number,
                row.title,
                row.department_name,
                row.staff_group,
                row.group_label,
                row.person_name or row.person_text or "frei",
                row.person_upn,
                ", ".join(pack.name for pack in row.packages) or "keine Lizenz",
                ", ".join(sorted({pack.sku_name for pack in row.packages if pack.sku_name}))
                or None,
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
