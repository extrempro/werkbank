"""Änderungen mehrfach bewerten und exportieren (design.md „Mehrfachbearbeitung und Export“).

Vorschau und Ausführen mit derselben Anfrage wie in den anderen Listen. Es gelten die Regeln
der Bewertung (spec.md 7.4): „ungewollt“ braucht immer einen Kommentar, „gewollt“ bei
Kritikalität „Hoch“; fehlt er dort, wird die Änderung mit Grund übersprungen. „offen“ setzt
die Bewertung zurück. Ab 500 Änderungen läuft die Bewertung im Hintergrund.
"""

import json
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import download, table
from werkbank.modules.m365_config.api import (
    COMMENT_MAX_LENGTH,
    Reader,
    Reviewer,
    _changes_query,
    change_order,
)
from werkbank.modules.m365_config.collector import MODULE
from werkbank.modules.m365_config.models import (
    CfgChange,
    CfgSetting,
    CfgSettingMeta,
    Criticality,
)

router = APIRouter(prefix="/api/m365-config")

STATUS_LABELS = {"offen": "offen", "gewollt": "gewollt", "ungewollt": "ungewollt"}
NEEDS_COMMENT = "Kritikalität „Hoch“ braucht einen Kommentar"
VALUE_MAX = 500


class ChangeBulk(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=MAX_IDS)
    status: Literal["offen", "gewollt", "ungewollt"]
    comment: str | None = Field(default=None, max_length=COMMENT_MAX_LENGTH)


def _comment(body: ChangeBulk) -> str | None:
    return (body.comment or "").strip() or None


def _rows(db: Session, ids: list[int]) -> list[tuple[CfgChange, CfgSetting, str | None]]:
    rows = db.execute(
        select(CfgChange, CfgSetting, CfgSettingMeta.criticality)
        .join(CfgSetting, CfgSetting.id == CfgChange.setting_id)
        .outerjoin(CfgSettingMeta, CfgSettingMeta.setting_id == CfgChange.setting_id)
        .where(CfgChange.id.in_(set(ids)))
        .order_by(CfgChange.id)
    ).all()
    if len(rows) != len(set(ids)):
        raise HTTPException(status_code=422, detail="Nicht alle gewählten Änderungen gibt es noch.")
    return [(row[0], row[1], row[2]) for row in rows]


def _plan(db: Session, body: ChangeBulk) -> Plan:
    comment = _comment(body)
    if body.status == "ungewollt" and comment is None:
        raise HTTPException(status_code=422, detail="Für „ungewollt“ ist ein Kommentar nötig")
    plan = Plan()
    after = STATUS_LABELS[body.status] + (f" ({comment})" if comment else "")
    for change, setting, criticality in _rows(db, body.ids):
        reset = body.status == "offen"
        same = change.status == body.status and (reset or change.comment == comment)
        if same:
            plan.same.append(change.id)
        elif body.status == "gewollt" and comment is None and criticality == Criticality.HIGH:
            plan.add_blocked(change.id, NEEDS_COMMENT)
        else:
            before = STATUS_LABELS.get(change.status, change.status)
            plan.add_change(change.id, setting.path, before, after)
    return plan


@router.post("/changes/bulk/preview")
def preview(body: ChangeBulk, user: Reviewer, db: DbDep) -> BulkPreview:
    """Was die Bewertung bewirken würde, ohne etwas zu ändern."""
    plan = _plan(db, body)
    return plan.preview(len(set(body.ids)))


@router.post("/changes/bulk/apply")
def apply(
    request: Request, body: ChangeBulk, user: Reviewer, db: DbDep, settings: SettingsDep
) -> BulkResult:
    """Bewertet die gewählten Änderungen; ab 500 im Hintergrund."""
    ip = request.client.host if request.client else None
    return run_bulk(db, settings, "m365.aenderungen", user, body, ip, _plan(db, body))


@register_bulk(
    "m365.aenderungen",
    ChangeBulk,
    ("Änderung", "Änderungen"),
    "/m365/aenderungen",
    (Role.CONFIG_REVIEWER,),
)
def _apply(
    db: Session, settings: Settings, user: CurrentUser, body: ChangeBulk, ip: str | None
) -> BulkResult:
    plan = _plan(db, body)
    chosen = set(plan.change)
    comment = _comment(body)
    reset = body.status == "offen"
    now = now_utc()
    for change in db.scalars(
        select(CfgChange).where(CfgChange.id.in_(chosen)).with_for_update()
    ).all():
        change.status = body.status
        change.comment = None if reset else comment
        change.reviewed_by = None if reset else user.user_id
        change.reviewed_at = None if reset else now
    result = plan.result()
    write_audit(
        db,
        module=MODULE,
        action="aenderung.mehrfach_zurueckgesetzt" if reset else "aenderung.mehrfach_bewertet",
        user_id=user.user_id,
        object_type="change",
        object_id="mehrere",
        ip=ip,
        details={
            "bewertung": body.status,
            "kommentar": comment is not None,
            "aenderungen": result.affected,
            "gleich": result.unchanged,
            "uebersprungen": result.skipped,
        },
    )
    db.commit()
    return result


class ChangesExportIn(BaseModel):
    # Gewählte Änderungen; ohne: alle Treffer des Filters
    ids: list[int] | None = Field(default=None, max_length=MAX_IDS)
    status: Literal["offen", "gewollt", "ungewollt"] | None = None
    workload: str | None = Field(default=None, max_length=64)
    area: str | None = Field(default=None, max_length=128)
    sort: str = Field(default="", max_length=40, pattern=r"^([a-z]+-(auf|ab))?$")


def _value(value: Any) -> str:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text if len(text) <= VALUE_MAX else text[: VALUE_MAX - 1] + "…"


@router.post("/changes/export")
def export_changes(body: ChangesExportIn, user: Reader, db: DbDep) -> Response:
    """Änderungen als Excel-Datei, in der Reihenfolge der Liste."""
    query = _changes_query()
    if body.ids is not None:
        query = query.where(CfgChange.id.in_(set(body.ids)))
    else:
        if body.status:
            query = query.where(CfgChange.status == body.status)
        if body.workload:
            query = query.where(CfgSetting.workload == body.workload)
        if body.area:
            query = query.where(CfgSetting.area == body.area)
    rows: list[list[Any]] = [
        [
            "Erkannt",
            "Dienst",
            "Bereich",
            "Einstellung",
            "Objekt",
            "Eigenschaft",
            "Art",
            "Vorher",
            "Nachher",
            "Kritikalität",
            "Geändert von",
            "Bewertung",
            "Bewertet von",
            "Bewertet am",
            "Kommentar",
        ]
    ]
    for change, setting, reviewer, meta, _oid in db.execute(
        query.order_by(*change_order(body.sort)).limit(MAX_IDS)
    ).all():
        rows.append(
            [
                change.detected_at,
                setting.workload,
                setting.area,
                setting.path,
                setting.object_name,
                setting.property,
                change.kind,
                _value(change.old_value),
                _value(change.new_value),
                meta.criticality if meta else None,
                change.changed_by,
                STATUS_LABELS.get(change.status, change.status),
                reviewer,
                change.reviewed_at,
                change.comment,
            ]
        )
    write_audit(
        db,
        module=MODULE,
        action="aenderungen.exportiert",
        user_id=user.user_id,
        object_type="change",
        object_id="mehrere",
        details={"zeilen": len(rows) - 1},
    )
    db.commit()
    return download([table("Änderungen", rows)], "aenderungen.xlsx")
