"""Mehrfachbearbeitung und Excel-Export der Hardware (design.md „Mehrfachbearbeitung und
Export“).

Vorschau und Ausführen nehmen dieselbe Anfrage. Was nicht geht (z. B. ein verliehenes Gerät
ausmustern), wird mit Grund übersprungen, statt alles abzubrechen. Jedes geänderte Gerät bekommt
einen Eintrag im eigenen Verlauf, das Audit-Log einen Eintrag für die ganze Aktion.
"""

from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import XLSX_TYPE, Cell, Sheet, workbook
from werkbank.modules.inventory.api import (
    MODULE,
    SOURCE_MANUAL,
    STATUS_ACTIVE,
    STATUS_RETIRED,
    WHEREABOUTS,
    Editor,
    HardwareState,
    Reader,
    ReasonFilter,
    WarrantyFilter,
    _model_label,
    active_issue,
    add_event,
    all_hardware,
    arranged_hardware,
    client_ip,
    filtered_hardware,
    holder_text,
    holders,
    open_loan,
    place_label,
    single_line,
)
from werkbank.modules.inventory.models import (
    InventoryHardware,
    InventoryKind,
    InventoryModel,
    InventoryRetireReason,
    InventoryRoom,
)
from werkbank.modules.inventory.places import room_place

router = APIRouter(prefix="/api/inventory")

HardwareField = Literal["room_id", "kind_id", "model_id", "purchased_on"]
FIELD_LABELS = {
    "room_id": "Standort",
    "kind_id": "Art",
    "model_id": "Hersteller und Modell",
    "purchased_on": "Angeschafft am",
}
SOURCE_LABELS = {SOURCE_MANUAL: "von Hand", "ninja": "NinjaOne"}


class RetireBulk(BaseModel):
    reason_id: int = Field(ge=1)
    whereabouts: Literal["entsorgt", "abgegeben", "leasing", "hersteller"]
    retired_on: date
    # Bestätigung für Geräte mit Datenträger; ohne sie werden diese übersprungen
    wiped: bool = False
    note: str = Field(default="", max_length=300)

    @field_validator("note")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)


class HardwareBulk(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["setzen", "ausmustern"]
    field: HardwareField | None = None
    # ID als Text, Datum als JJJJ-MM-TT; leer = kein Raum, kein Modell, Datum unbekannt
    value: str = Field(default="", max_length=40)
    retire: RetireBulk | None = None


class HardwareExportIn(BaseModel):
    # Gewählte Geräte; ohne: alle Treffer des Filters
    ids: list[int] | None = Field(default=None, max_length=MAX_IDS)
    state: HardwareState = "aktiv"
    q: str = Field(default="", max_length=100)
    kind: int | None = Field(default=None, ge=1, le=2_000_000_000)
    warranty: WarrantyFilter = ""
    reason: ReasonFilter = ""
    # Standort, 0 = ohne
    site: int | None = Field(default=None, ge=0, le=2_000_000_000)
    renewal: bool = False
    # Abteilung, 0 = ohne
    department: int | None = Field(default=None, ge=0, le=2_000_000_000)
    # Reihenfolge wie in der Liste
    sort: str = Field(default="", max_length=60, pattern=r"^([a-z_]+-(auf|ab))?$")
    group: str = Field(default="", max_length=40, pattern=r"^[a-z_]*$")


def _rows(db: Session, ids: list[int]) -> list[InventoryHardware]:
    rows = list(
        db.scalars(
            select(InventoryHardware)
            .where(InventoryHardware.id.in_(set(ids)))
            .order_by(InventoryHardware.id)
        )
    )
    if len(rows) != len(set(ids)):
        raise HTTPException(status_code=422, detail="Nicht alle Geräte gibt es noch.")
    return rows


def _number(value: str, missing: str) -> int:
    try:
        return int(value)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=missing) from exc


def _day(value: date | None) -> str:
    return f"{value:%d.%m.%Y}" if value else "unbekannt"


def _place(db: Session, room_id: int | None) -> str:
    return place_label(room_place(db, room_id)) if room_id else "kein Raum"


def _target(db: Session, body: HardwareBulk) -> object:
    """Neuer Wert des Felds, geprüft."""
    value = body.value.strip()
    if body.field == "room_id":
        if not value:
            return None
        room_id = _number(value, "Den Raum gibt es nicht.")
        if db.get(InventoryRoom, room_id) is None:
            raise HTTPException(status_code=422, detail="Den Raum gibt es nicht.")
        return room_id
    if body.field == "kind_id":
        kind_id = _number(value, "Die Art gibt es nicht.")
        if db.get(InventoryKind, kind_id) is None:
            raise HTTPException(status_code=422, detail="Die Art gibt es nicht.")
        return kind_id
    if body.field == "model_id":
        if not value:
            return None
        model_id = _number(value, "Das Modell gibt es nicht.")
        if db.get(InventoryModel, model_id) is None:
            raise HTTPException(status_code=422, detail="Das Modell gibt es nicht.")
        return model_id
    if not value:
        return None
    try:
        day = date.fromisoformat(value)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Das Datum ist ungültig.") from exc
    if day < date(1990, 1, 1) or day > now_utc().date() + timedelta(days=1):
        raise HTTPException(
            status_code=422, detail="Das Datum liegt nicht in einem sinnvollen Bereich."
        )
    return day


def _label(db: Session, field: str, value: object) -> str:
    if field == "room_id":
        return _place(db, value if isinstance(value, int) else None)
    if field == "kind_id":
        kind = db.get(InventoryKind, value) if isinstance(value, int) else None
        return kind.name if kind else ""
    if field == "model_id":
        model = db.get(InventoryModel, value) if isinstance(value, int) else None
        return _model_label(db, model)
    return _day(value if isinstance(value, date) else None)


def _retire_plan(
    db: Session, retire: RetireBulk, rows: list[InventoryHardware]
) -> tuple[Plan, InventoryRetireReason]:
    reason = db.get(InventoryRetireReason, retire.reason_id)
    if reason is None:
        raise HTTPException(status_code=422, detail="Unbekannter Grund")
    # Ein Tag Spielraum: Kurz nach Mitternacht ist es in Deutschland schon der nächste Tag.
    if retire.retired_on > now_utc().date() + timedelta(days=1):
        raise HTTPException(status_code=422, detail="Das Datum darf nicht in der Zukunft liegen.")
    storage = {
        kind.id for kind in db.scalars(select(InventoryKind).where(InventoryKind.has_storage))
    }
    plan = Plan()
    after = f"ausgemustert ({reason.name}, {WHEREABOUTS[retire.whereabouts]})"
    for row in rows:
        if row.status == STATUS_RETIRED:
            plan.same.append(row.id)
        elif open_loan(db, row.id) is not None:
            plan.add_blocked(row.id, "verliehen (zuerst Rückgabe eintragen)")
        elif active_issue(db, row.id) is not None:
            plan.add_blocked(row.id, "für eine Ausgabe reserviert")
        elif row.kind_id in storage and not retire.wiped:
            plan.add_blocked(row.id, "Datenträger nicht als gelöscht bestätigt")
        else:
            plan.add_change(row.id, row.label, "im Bestand", after)
    return plan, reason


def _plan(
    db: Session, body: HardwareBulk, rows: list[InventoryHardware]
) -> tuple[Plan, object, InventoryRetireReason | None]:
    """Folgen je Gerät; zweiter Wert: der neue Wert, dritter: der Grund beim Ausmustern."""
    if body.action == "ausmustern":
        if body.retire is None:
            raise HTTPException(status_code=422, detail="Grund, Datum und Verbleib fehlen.")
        plan, reason = _retire_plan(db, body.retire, rows)
        return plan, None, reason
    if body.field is None:
        raise HTTPException(status_code=422, detail="Welches Feld soll sich ändern?")
    target = _target(db, body)
    after = _label(db, body.field, target)
    plan = Plan()
    for row in rows:
        current = getattr(row, body.field)
        if current == target:
            plan.same.append(row.id)
        elif row.status == STATUS_RETIRED and body.field == "room_id":
            plan.add_blocked(row.id, "ausgemustert (Standort bleibt, wie er war)")
        else:
            plan.add_change(row.id, row.label, _label(db, body.field, current), after)
    return plan, target, None


@router.post("/hardware/bulk/preview")
def bulk_preview(body: HardwareBulk, user: Editor, db: DbDep) -> BulkPreview:
    """Was die Mehrfachaktion bewirken würde, ohne etwas zu ändern."""
    rows = _rows(db, body.ids)
    plan, _, _ = _plan(db, body, rows)
    return plan.preview(len(rows))


@router.post("/hardware/bulk/apply")
def bulk_apply(
    request: Request, body: HardwareBulk, user: Editor, db: DbDep, settings: SettingsDep
) -> BulkResult:
    """Führt die Mehrfachaktion aus; ab 500 Geräten im Hintergrund."""
    plan, _, _ = _plan(db, body, _rows(db, body.ids))
    return run_bulk(db, settings, "bestand.geraete", user, body, client_ip(request), plan)


@register_bulk(
    "bestand.geraete",
    HardwareBulk,
    ("Gerät", "Geräte"),
    "/bestand/hardware",
    (Role.INVENTORY_EDITOR,),
)
def _apply(
    db: Session, settings: Settings, user: CurrentUser, body: HardwareBulk, ip: str | None
) -> BulkResult:
    rows = _rows(db, body.ids)
    plan, target, reason = _plan(db, body, rows)
    chosen = set(plan.change)
    for row in rows:
        if row.id not in chosen:
            continue
        if body.action == "ausmustern" and body.retire is not None and reason is not None:
            retire = body.retire
            kind = db.get(InventoryKind, row.kind_id)
            has_storage = bool(kind and kind.has_storage)
            row.status = STATUS_RETIRED
            row.retired_on = retire.retired_on
            row.retire_reason_id = reason.id
            row.retire_whereabouts = retire.whereabouts
            row.retire_wiped = retire.wiped if has_storage else None
            row.retire_note = retire.note
            text = (
                f"Ausgemustert am {retire.retired_on:%d.%m.%Y}: "
                f"{reason.name}, {WHEREABOUTS[retire.whereabouts]}"
            )
            if has_storage:
                text += ", Datenträger gelöscht oder vernichtet"
            if retire.note:
                text += f". Notiz: {retire.note}"
            add_event(db, row.id, user, text + " (Mehrfachbearbeitung)")
        elif body.field is not None:
            before = _label(db, body.field, getattr(row, body.field))
            setattr(row, body.field, target)
            add_event(
                db,
                row.id,
                user,
                f"Geändert: {FIELD_LABELS[body.field]}: {before} → "
                f"{_label(db, body.field, target)} (Mehrfachbearbeitung)",
            )
    result = plan.result()
    _audit(db, ip, user, body, result)
    db.commit()
    return result


def _audit(
    db: Session, ip: str | None, user: CurrentUser, body: HardwareBulk, result: BulkResult
) -> None:
    details: dict[str, object] = {
        "geraete": result.affected,
        "gleich": result.unchanged,
        "uebersprungen": result.skipped,
    }
    if body.action == "ausmustern" and body.retire is not None:
        details |= {
            "grund": body.retire.reason_id,
            "verbleib": body.retire.whereabouts,
            "datum": body.retire.retired_on.isoformat(),
            "datentraeger_geloescht": body.retire.wiped,
        }
    else:
        details["feld"] = FIELD_LABELS.get(body.field or "", "")
    write_audit(
        db,
        module=MODULE,
        action="bestand.mehrfach_ausgemustert"
        if body.action == "ausmustern"
        else "bestand.mehrfach_geaendert",
        user_id=user.user_id,
        object_type="geraet",
        object_id="mehrere",
        ip=ip,
        details=details,
    )


@router.post("/hardware/export")
def export_hardware(body: HardwareExportIn, user: Reader, db: DbDep) -> Response:
    """Geräte als Excel-Datei: die gewählten oder alle Treffer des Filters."""
    if body.ids is not None:
        summaries, _ = filtered_hardware(all_hardware(db), "alle", "", None)
        wanted = set(body.ids)
        summaries = [entry for entry in summaries if entry.id in wanted]
    else:
        summaries, _ = filtered_hardware(
            all_hardware(db),
            body.state,
            body.q,
            body.kind,
            body.warranty,
            body.reason,
            body.site,
            body.renewal,
            body.department,
        )
    summaries, _groups = arranged_hardware(summaries, body.sort, body.group)
    rows = {
        row.id: row
        for row in db.scalars(
            select(InventoryHardware).where(
                InventoryHardware.id.in_([entry.id for entry in summaries])
            )
        )
    }
    reasons = {row.id: row.name for row in db.scalars(select(InventoryRetireReason))}
    known = holders(db)
    table: list[list[Cell]] = [
        [
            "Bezeichnung",
            "Art",
            "Hersteller",
            "Modell",
            "Seriennummer",
            "Inventurnummer",
            "Hostname",
            "Standort",
            "Zugeordnet zu",
            "Bei wem",
            "Abteilung",
            "Verliehen bis",
            "Angeschafft am",
            "Garantie bis",
            "Herkunft",
            "Status",
            "Ausgemustert am",
            "Grund",
            "Verbleib",
            "Notiz",
        ]
    ]
    for entry in summaries:
        row = rows[entry.id]
        table.append(
            [
                entry.name,
                entry.kind,
                entry.maker,
                entry.model,
                entry.serial or None,
                entry.inventory_no,
                entry.hostname or None,
                entry.where,
                holder_text(row, known),
                entry.lent.person.name
                if entry.lent
                else ", ".join(person.name for person in entry.people) or None,
                ", ".join(ref.name for ref in entry.departments) or None,
                entry.lent.due_on if entry.lent else None,
                row.purchased_on,
                entry.warranty_end,
                SOURCE_LABELS.get(row.source, row.source),
                "im Bestand" if row.status == STATUS_ACTIVE else "ausgemustert",
                row.retired_on,
                reasons.get(row.retire_reason_id) if row.retire_reason_id else None,
                WHEREABOUTS.get(row.retire_whereabouts or ""),
                row.note or None,
            ]
        )
    write_audit(
        db,
        module=MODULE,
        action="bestand.geraete_exportiert",
        user_id=user.user_id,
        object_type="geraet",
        object_id="mehrere",
        details={"geraete": len(summaries)},
    )
    db.commit()
    return Response(
        content=workbook([Sheet(name="Hardware", rows=table)]),
        media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="hardware.xlsx"'},
        status_code=status.HTTP_200_OK,
    )
