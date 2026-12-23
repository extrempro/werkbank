"""Mehrfachbearbeitung von Stellen, Arbeitsplätzen und Vorgängen im IT-Bestand.

Wie bei der Hardware (``bulk_api.py``): Vorschau und Ausführen mit derselben Anfrage, jeder
Eintrag wird einzeln geprüft, was nicht geht, wird mit Grund übersprungen. Jeder geänderte
Eintrag bekommt einen Eintrag im Verlauf, das Audit-Log einen je Vorgang (nur Zahlen und Feld).
Ab 500 Einträgen läuft die Aktion im Hintergrund (``core/bulk_jobs.py``).

- Stellen: Abteilung setzen, löschen (nicht mit Hardware).
- Arbeitsplätze: Raum setzen (der Platz im Grundriss entfällt), Vorlage setzen, löschen
  (nicht mit Hardware).
- Vorgänge: übernehmen, Status „neu“ oder „in Bearbeitung“ (nur offene Vorgänge).
"""

from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.models import User
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.api import (
    MODULE,
    Editor,
    client_ip,
    place_label,
    position_label,
    workplace_label,
)
from werkbank.modules.inventory.cases import _case_event
from werkbank.modules.inventory.models import (
    InventoryCase,
    InventoryDepartment,
    InventoryHardware,
    InventoryKit,
    InventoryPosition,
    InventoryRoom,
    InventoryWorkplace,
    InventoryWorkplacePosition,
)
from werkbank.modules.inventory.places import room_place
from werkbank.modules.inventory.staff import (
    add_staff_event,
    planned_packages_of,
    positions_with_issues,
)
from werkbank.modules.inventory.sync import OPEN_STATES, STATE_NEW, STATE_WORK

router = APIRouter(prefix="/api/inventory")

MISSING = "Nicht alle gewählten Einträge gibt es noch."
WITH_HARDWARE = "hat noch Hardware"
WITH_PACKAGES = "hat geplante Lizenzpakete"
WITH_ISSUES = "hat Ausgaben"
CASE_STATES = {STATE_NEW: "neu", STATE_WORK: "in Bearbeitung"}


def _invalid(detail: str) -> HTTPException:
    return HTTPException(status_code=422, detail=detail)


def _id(value: str, missing: str) -> int:
    try:
        return int(value)
    except ValueError as exc:
        raise _invalid(missing) from exc


def _audit(
    db: Session,
    ip: str | None,
    user: CurrentUser,
    action: str,
    object_type: str,
    result: BulkResult,
    field: str = "",
) -> None:
    details: dict[str, object] = {
        "eintraege": result.affected,
        "gleich": result.unchanged,
        "uebersprungen": result.skipped,
    }
    if field:
        details["feld"] = field
    write_audit(
        db,
        module=MODULE,
        action=action,
        user_id=user.user_id,
        object_type=object_type,
        object_id="mehrere",
        ip=ip,
        details=details,
    )


def _hardware_counts(db: Session, column: str, ids: list[int]) -> dict[int, int]:
    target = getattr(InventoryHardware, column)
    return dict(
        db.execute(select(target, func.count()).where(target.in_(ids)).group_by(target)).all()
    )


# --- Stellen ----------------------------------------------------------------------------------


class PositionBulk(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["setzen", "loeschen"]
    # Abteilung als ID; leer = keine Abteilung
    value: str = Field(default="", max_length=20)


def _positions(db: Session, ids: list[int]) -> list[InventoryPosition]:
    rows = list(
        db.scalars(
            select(InventoryPosition)
            .where(InventoryPosition.id.in_(set(ids)))
            .order_by(InventoryPosition.number, InventoryPosition.id)
        )
    )
    if len(rows) != len(set(ids)):
        raise _invalid(MISSING)
    return rows


def _department(db: Session, value: str) -> InventoryDepartment | None:
    if not value.strip():
        return None
    row = db.get(InventoryDepartment, _id(value, "Die Abteilung gibt es nicht."))
    if row is None:
        raise _invalid("Die Abteilung gibt es nicht.")
    return row


def _position_plan(
    db: Session, body: PositionBulk, rows: list[InventoryPosition]
) -> tuple[Plan, InventoryDepartment | None]:
    plan = Plan(delete=body.action == "loeschen")
    if body.action == "loeschen":
        devices = _hardware_counts(db, "position_id", [row.id for row in rows])
        # Spät importiert: die Zuständigkeiten hängen selbst an den Stellen
        from werkbank.modules.responsibilities.service import position_usage

        responsible = position_usage(db, [row.id for row in rows])
        issued = positions_with_issues(db, [row.id for row in rows])
        for row in rows:
            if devices.get(row.id):
                plan.add_blocked(row.id, WITH_HARDWARE)
            elif row.id in issued:
                plan.add_blocked(row.id, WITH_ISSUES)
            elif planned_packages_of(db, row.id):
                plan.add_blocked(row.id, WITH_PACKAGES)
            elif responsible.get(row.id):
                plan.add_blocked(row.id, "in Zuständigkeiten eingetragen")
            else:
                plan.change.append(row.id)
        return plan, None
    target = _department(db, body.value)
    names = {entry.id: entry.name for entry in db.scalars(select(InventoryDepartment))}
    after = target.name if target else "keine"
    for row in rows:
        if row.department_id == (target.id if target else None):
            plan.same.append(row.id)
        else:
            before = names.get(row.department_id, "keine") if row.department_id else "keine"
            plan.add_change(row.id, position_label(row), before, after)
    return plan, target


@router.post("/positions/bulk/preview")
def positions_preview(body: PositionBulk, user: Editor, db: DbDep) -> BulkPreview:
    rows = _positions(db, body.ids)
    plan, _ = _position_plan(db, body, rows)
    return plan.preview(len(rows))


@router.post("/positions/bulk/apply")
def positions_apply(
    request: Request, body: PositionBulk, user: Editor, db: DbDep, settings: SettingsDep
) -> BulkResult:
    plan, _ = _position_plan(db, body, _positions(db, body.ids))
    return run_bulk(db, settings, "bestand.stellen", user, body, client_ip(request), plan)


@register_bulk(
    "bestand.stellen",
    PositionBulk,
    ("Stelle", "Stellen"),
    "/bestand/stellen",
    (Role.INVENTORY_EDITOR,),
)
def _apply_positions(
    db: Session, settings: Settings, user: CurrentUser, body: PositionBulk, ip: str | None
) -> BulkResult:
    from werkbank.modules.inventory.position_reviews import forget_positions

    rows = _positions(db, body.ids)
    plan, target = _position_plan(db, body, rows)
    chosen = set(plan.change)
    if body.action == "loeschen":
        # Vorgänge der Prüfung zuerst (Sperr-Reihenfolge: Vorgänge vor Stellen)
        forget_positions(db, sorted(chosen), user.display_name)
    names = {entry.id: entry.name for entry in db.scalars(select(InventoryDepartment))}
    for row in rows:
        if row.id not in chosen:
            continue
        if body.action == "loeschen":
            for workplace_id in db.scalars(
                select(InventoryWorkplacePosition.workplace_id).where(
                    InventoryWorkplacePosition.position_id == row.id
                )
            ).all():
                add_staff_event(
                    db,
                    user,
                    f"Stelle entfernt: {position_label(row)} "
                    "(Stelle gelöscht, Mehrfachbearbeitung)",
                    workplace_id=workplace_id,
                )
            db.delete(row)
            continue
        before = names.get(row.department_id, "keine") if row.department_id else "keine"
        row.department_id = target.id if target else None
        add_staff_event(
            db,
            user,
            f"Geändert: Abteilung: {before} → {target.name if target else 'keine'} "
            "(Mehrfachbearbeitung)",
            position_id=row.id,
        )
    result = plan.result()
    _audit(
        db,
        ip,
        user,
        "bestand.stellen_mehrfach_geloescht"
        if body.action == "loeschen"
        else "bestand.stellen_mehrfach_geaendert",
        "stelle",
        result,
        "" if body.action == "loeschen" else "Abteilung",
    )
    db.commit()
    return result


# --- Arbeitsplätze ----------------------------------------------------------------------------

WorkplaceField = Literal["room_id", "kit_id"]
WORKPLACE_FIELDS = {"room_id": "Raum", "kit_id": "Vorlage"}


class WorkplaceBulk(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["setzen", "loeschen"]
    field: WorkplaceField | None = None
    # ID als Text; leer = kein Raum bzw. keine Vorlage
    value: str = Field(default="", max_length=20)


def _workplaces(db: Session, ids: list[int]) -> list[InventoryWorkplace]:
    rows = list(
        db.scalars(
            select(InventoryWorkplace)
            .where(InventoryWorkplace.id.in_(set(ids)))
            .order_by(InventoryWorkplace.number, InventoryWorkplace.id)
        )
    )
    if len(rows) != len(set(ids)):
        raise _invalid(MISSING)
    return rows


def _workplace_target(db: Session, body: WorkplaceBulk) -> int | None:
    value = body.value.strip()
    if not value:
        return None
    if body.field == "room_id":
        room_id = _id(value, "Den Raum gibt es nicht.")
        if db.get(InventoryRoom, room_id) is None:
            raise _invalid("Den Raum gibt es nicht.")
        return room_id
    kit_id = _id(value, "Die Vorlage gibt es nicht.")
    if db.get(InventoryKit, kit_id) is None:
        raise _invalid("Die Vorlage gibt es nicht.")
    return kit_id


def _workplace_value(db: Session, field: str, value: int | None) -> str:
    if field == "room_id":
        return place_label(room_place(db, value)) if value else "kein Raum"
    kit = db.get(InventoryKit, value) if value else None
    return kit.name if kit else "keine Vorlage"


def _workplace_title(db: Session, row: InventoryWorkplace) -> str:
    room = db.get(InventoryRoom, row.room_id) if row.room_id else None
    return workplace_label(row, room.name if room else None)


def _workplace_plan(
    db: Session, body: WorkplaceBulk, rows: list[InventoryWorkplace]
) -> tuple[Plan, int | None]:
    plan = Plan(delete=body.action == "loeschen")
    if body.action == "loeschen":
        devices = _hardware_counts(db, "workplace_id", [row.id for row in rows])
        for row in rows:
            if devices.get(row.id):
                plan.add_blocked(row.id, WITH_HARDWARE)
            else:
                plan.change.append(row.id)
        return plan, None
    if body.field is None:
        raise _invalid("Welches Feld soll sich ändern?")
    target = _workplace_target(db, body)
    after = _workplace_value(db, body.field, target)
    for row in rows:
        current = getattr(row, body.field)
        if current == target:
            plan.same.append(row.id)
        else:
            plan.add_change(
                row.id,
                _workplace_title(db, row),
                _workplace_value(db, body.field, current),
                after,
            )
    return plan, target


@router.post("/workplaces/bulk/preview")
def workplaces_preview(body: WorkplaceBulk, user: Editor, db: DbDep) -> BulkPreview:
    rows = _workplaces(db, body.ids)
    plan, _ = _workplace_plan(db, body, rows)
    return plan.preview(len(rows))


@router.post("/workplaces/bulk/apply")
def workplaces_apply(
    request: Request, body: WorkplaceBulk, user: Editor, db: DbDep, settings: SettingsDep
) -> BulkResult:
    plan, _ = _workplace_plan(db, body, _workplaces(db, body.ids))
    return run_bulk(db, settings, "bestand.arbeitsplaetze", user, body, client_ip(request), plan)


@register_bulk(
    "bestand.arbeitsplaetze",
    WorkplaceBulk,
    ("Arbeitsplatz", "Arbeitsplätze"),
    "/bestand/arbeitsplaetze",
    (Role.INVENTORY_EDITOR,),
)
def _apply_workplaces(
    db: Session, settings: Settings, user: CurrentUser, body: WorkplaceBulk, ip: str | None
) -> BulkResult:
    rows = _workplaces(db, body.ids)
    plan, target = _workplace_plan(db, body, rows)
    chosen = set(plan.change)
    for row in rows:
        if row.id not in chosen:
            continue
        if body.action == "loeschen":
            label = _workplace_title(db, row)
            for position_id in db.scalars(
                select(InventoryWorkplacePosition.position_id).where(
                    InventoryWorkplacePosition.workplace_id == row.id
                )
            ).all():
                add_staff_event(
                    db,
                    user,
                    f"Arbeitsplatz entfernt: {label} (Arbeitsplatz gelöscht, Mehrfachbearbeitung)",
                    position_id=position_id,
                )
            db.delete(row)
            continue
        if body.field is None:
            continue
        before = _workplace_value(db, body.field, getattr(row, body.field))
        if body.field == "room_id":
            # Neuer Raum: der Platz im alten Raum passt nicht mehr
            row.spot_x = None
            row.spot_y = None
        setattr(row, body.field, target)
        add_staff_event(
            db,
            user,
            f"Geändert: {WORKPLACE_FIELDS[body.field]}: {before} → "
            f"{_workplace_value(db, body.field, target)} (Mehrfachbearbeitung)",
            workplace_id=row.id,
        )
    result = plan.result()
    _audit(
        db,
        ip,
        user,
        "bestand.arbeitsplaetze_mehrfach_geloescht"
        if body.action == "loeschen"
        else "bestand.arbeitsplaetze_mehrfach_geaendert",
        "arbeitsplatz",
        result,
        WORKPLACE_FIELDS.get(body.field or "", "") if body.action == "setzen" else "",
    )
    db.commit()
    return result


# --- Vorgänge ---------------------------------------------------------------------------------


class CaseBulk(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["uebernehmen", "status"]
    status: Literal["neu", "arbeit"] | None = None


def _cases(db: Session, ids: list[int]) -> list[InventoryCase]:
    rows = list(
        db.scalars(
            select(InventoryCase)
            .where(InventoryCase.id.in_(set(ids)))
            .order_by(InventoryCase.number, InventoryCase.id)
        )
    )
    if len(rows) != len(set(ids)):
        raise _invalid(MISSING)
    return rows


def _case_plan(db: Session, user: CurrentUser, body: CaseBulk, rows: list[InventoryCase]) -> Plan:
    if body.action == "status" and body.status is None:
        raise _invalid("Welcher Status?")
    names = dict(
        db.execute(
            select(User.id, User.display_name).where(
                User.id.in_({row.assignee_id for row in rows if row.assignee_id})
            )
        ).all()
    )
    plan = Plan()
    for row in rows:
        title = f"{row.number} {row.title}"
        if row.status not in OPEN_STATES:
            plan.add_blocked(row.id, "schon abgeschlossen")
        elif body.action == "uebernehmen":
            if row.assignee_id == user.user_id and row.status == STATE_WORK:
                plan.same.append(row.id)
            else:
                before = names.get(row.assignee_id, "niemand") if row.assignee_id else "niemand"
                plan.add_change(
                    row.id,
                    title,
                    f"{before}, {CASE_STATES[row.status]}",
                    f"{user.display_name}, in Bearbeitung",
                )
        elif body.status is None or row.status == body.status:
            plan.same.append(row.id)
        else:
            plan.add_change(row.id, title, CASE_STATES[row.status], CASE_STATES[body.status])
    return plan


@router.post("/cases/bulk/preview")
def cases_preview(body: CaseBulk, user: Editor, db: DbDep) -> BulkPreview:
    rows = _cases(db, body.ids)
    return _case_plan(db, user, body, rows).preview(len(rows))


@router.post("/cases/bulk/apply")
def cases_apply(
    request: Request, body: CaseBulk, user: Editor, db: DbDep, settings: SettingsDep
) -> BulkResult:
    plan = _case_plan(db, user, body, _cases(db, body.ids))
    return run_bulk(db, settings, "bestand.vorgaenge", user, body, client_ip(request), plan)


@register_bulk(
    "bestand.vorgaenge",
    CaseBulk,
    ("Vorgang", "Vorgänge"),
    "/bestand/vorgaenge",
    (Role.INVENTORY_EDITOR,),
)
def _apply_cases(
    db: Session, settings: Settings, user: CurrentUser, body: CaseBulk, ip: str | None
) -> BulkResult:
    rows = _cases(db, body.ids)
    plan = _case_plan(db, user, body, rows)
    chosen = set(plan.change)
    for row in rows:
        if row.id not in chosen:
            continue
        if body.action == "uebernehmen":
            row.assignee_id = user.user_id
            row.status = STATE_WORK
            _case_event(db, user, row.id, "Übernommen (Mehrfachbearbeitung)")
        elif body.status is not None:
            row.status = body.status
            _case_event(
                db, user, row.id, f"Status: {CASE_STATES[body.status]} (Mehrfachbearbeitung)"
            )
    result = plan.result()
    _audit(
        db,
        ip,
        user,
        "bestand.vorgaenge_mehrfach_uebernommen"
        if body.action == "uebernehmen"
        else "bestand.vorgaenge_mehrfach_status",
        "vorgang",
        result,
        "" if body.action == "uebernehmen" else f"Status {body.status}",
    )
    db.commit()
    return result
