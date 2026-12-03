"""Einstellungen mehrfach pflegen und exportieren (design.md „Mehrfachbearbeitung und Export“).

Für mehrere Einstellungen auf einmal: Kritikalität setzen oder leeren, Verantwortliche setzen
oder leeren und den aktuellen Wert als Soll-Wert festschreiben. Jede geänderte Einstellung
bekommt einen Eintrag im Verlauf ihrer Angaben (wie beim einzelnen Bearbeiten), das Audit-Log
einen Eintrag je Vorgang. Ab 500 Einstellungen läuft die Aktion im Hintergrund.
"""

import json
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response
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
    CURRENT_VERSION,
    FIELD_NAMES,
    TARGET_FIELD,
    TARGET_MAX_LENGTH,
    Reader,
    Reviewer,
    Search,
    Workload,
    _deviates,
    _filter_settings,
)
from werkbank.modules.m365_config.collector import MODULE
from werkbank.modules.m365_config.models import (
    CfgSetting,
    CfgSettingMeta,
    CfgSettingMetaHistory,
    CfgSettingVersion,
)
from werkbank.modules.m365_config.versioning import same_value

router = APIRouter(prefix="/api/m365-config")

CRITICALITIES = ("niedrig", "mittel", "hoch")
FIELD_LABELS = {
    "criticality": "Kritikalität",
    "owner": "Verantwortlich",
    "target_current": "Soll-Wert",
}
VALUE_MAX = 500


class SettingBulk(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=MAX_IDS)
    field: Literal["criticality", "owner", "target_current"]
    # Kritikalität (niedrig, mittel, hoch) bzw. Verantwortlich; leer: Feld leeren
    value: str = Field(default="", max_length=256)


def _text(value: Any) -> str:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text if len(text) <= VALUE_MAX else text[: VALUE_MAX - 1] + "…"


Row = tuple[CfgSetting, CfgSettingVersion | None, CfgSettingMeta | None]


def _rows(db: Session, ids: list[int]) -> list[Row]:
    rows = db.execute(
        select(CfgSetting, CfgSettingVersion, CfgSettingMeta)
        .outerjoin(CfgSettingVersion, CURRENT_VERSION)
        .outerjoin(CfgSettingMeta, CfgSettingMeta.setting_id == CfgSetting.id)
        .where(CfgSetting.id.in_(set(ids)))
        .order_by(CfgSetting.path)
    ).all()
    if len(rows) != len(set(ids)):
        raise HTTPException(status_code=422, detail="Nicht alle gewählten Einstellungen gibt es.")
    return [(row[0], row[1], row[2]) for row in rows]


def _plan(db: Session, body: SettingBulk) -> Plan:
    value = body.value.strip()
    if body.field == "criticality" and value and value not in CRITICALITIES:
        raise HTTPException(status_code=422, detail="Unbekannte Kritikalität")
    plan = Plan()
    for setting, version, meta in _rows(db, body.ids):
        title = setting.path
        if body.field == "target_current":
            if version is None or not setting.active:
                plan.add_blocked(setting.id, "kein aktueller Wert")
                continue
            if len(json.dumps(version.value)) > TARGET_MAX_LENGTH:
                plan.add_blocked(setting.id, "Wert zu groß für einen Soll-Wert")
                continue
            if (
                meta is not None
                and meta.target_set
                and same_value(meta.target_value, version.value)
            ):
                plan.same.append(setting.id)
                continue
            before = _text(meta.target_value) if meta and meta.target_set else "kein Soll-Wert"
            plan.add_change(setting.id, title, before, _text(version.value))
            continue
        current = getattr(meta, body.field) if meta else None
        if (current or "") == value:
            plan.same.append(setting.id)
        else:
            plan.add_change(setting.id, title, current or "leer", value or "leer")
    return plan


@router.post("/settings/bulk/preview")
def preview(body: SettingBulk, user: Reviewer, db: DbDep) -> BulkPreview:
    return _plan(db, body).preview(len(set(body.ids)))


@router.post("/settings/bulk/apply")
def apply(
    request: Request, body: SettingBulk, user: Reviewer, db: DbDep, settings: SettingsDep
) -> BulkResult:
    ip = request.client.host if request.client else None
    return run_bulk(db, settings, "m365.einstellungen", user, body, ip, _plan(db, body))


@register_bulk(
    "m365.einstellungen",
    SettingBulk,
    ("Einstellung", "Einstellungen"),
    "/m365/einstellungen",
    (Role.CONFIG_REVIEWER,),
)
def _apply(
    db: Session, settings: Settings, user: CurrentUser, body: SettingBulk, ip: str | None
) -> BulkResult:
    plan = _plan(db, body)
    chosen = set(plan.change)
    value = body.value.strip() or None
    now = now_utc()
    for setting, version, meta in _rows(db, body.ids):
        if setting.id not in chosen:
            continue
        if meta is None:
            meta = CfgSettingMeta(setting_id=setting.id, target_set=False, target_value=None)
            db.add(meta)
        old: Any
        new: Any
        if body.field == "target_current" and version is not None:
            old = {"wert": meta.target_value} if meta.target_set else None
            meta.target_set = True
            meta.target_value = version.value
            meta.target_source = "aktueller_wert"
            field, new = TARGET_FIELD, {"wert": version.value}
        else:
            old = getattr(meta, body.field)
            setattr(meta, body.field, value)
            field, new = FIELD_NAMES[body.field], value
        db.add(
            CfgSettingMetaHistory(
                setting_id=setting.id,
                field=field,
                old_value=old,
                new_value=new,
                user_id=user.user_id,
                changed_at=now,
            )
        )
    result = plan.result()
    write_audit(
        db,
        module=MODULE,
        action="metadaten.mehrfach_geaendert",
        user_id=user.user_id,
        object_type="setting",
        object_id="mehrere",
        ip=ip,
        details={
            "feld": body.field,
            "einstellungen": result.affected,
            "gleich": result.unchanged,
            "uebersprungen": result.skipped,
        },
    )
    db.commit()
    return result


def _filtered(
    search: str | None,
    workload: str | None,
    include_removed: bool,
    only_deviating: bool,
    area: str | None,
    object_id: str | None,
) -> Any:
    query = (
        select(CfgSetting, CfgSettingVersion, CfgSettingMeta)
        .outerjoin(CfgSettingVersion, CURRENT_VERSION)
        .outerjoin(CfgSettingMeta, CfgSettingMeta.setting_id == CfgSetting.id)
    )
    query = _filter_settings(query, search, workload, include_removed, only_deviating)
    if area:
        query = query.where(CfgSetting.area == area)
    if object_id:
        query = query.where(CfgSetting.object_id == object_id)
    return query


class SettingIdsOut(BaseModel):
    ids: list[int]
    total: int


@router.get("/setting-ids")
def setting_ids(
    user: Reader,
    db: DbDep,
    search: Search = None,
    workload: Workload = None,
    include_removed: bool = False,
    only_deviating: bool = False,
    area: Annotated[str | None, Query(max_length=128)] = None,
    object_id: Annotated[str | None, Query(max_length=256)] = None,
) -> SettingIdsOut:
    """Objekt-IDs aller Treffer des Filters (für „Alle N Treffer wählen“)."""
    query = _filtered(search, workload, include_removed, only_deviating, area, object_id)
    rows = db.execute(query.order_by(CfgSetting.path).limit(MAX_IDS + 1)).all()
    return SettingIdsOut(ids=[row[0].id for row in rows[:MAX_IDS]], total=len(rows))


class SettingsExportIn(BaseModel):
    ids: list[int] | None = Field(default=None, max_length=MAX_IDS)
    search: str | None = Field(default=None, max_length=200)
    workload: str | None = Field(default=None, max_length=64)
    include_removed: bool = False
    only_deviating: bool = False


@router.post("/settings/export")
def export_settings(body: SettingsExportIn, user: Reader, db: DbDep) -> Response:
    """Einstellungen als Excel-Datei: die gewählten oder alle Treffer des Filters."""
    if body.ids is not None:
        query = _filtered(None, None, True, False, None, None).where(
            CfgSetting.id.in_(set(body.ids))
        )
    else:
        query = _filtered(
            body.search, body.workload, body.include_removed, body.only_deviating, None, None
        )
    rows: list[list[Any]] = [
        [
            "Pfad",
            "Dienst",
            "Bereich",
            "Objekt",
            "Eigenschaft",
            "Wert",
            "Kritikalität",
            "Verantwortlich",
            "Soll-Wert",
            "Weicht ab",
            "Entfernt",
        ]
    ]
    for setting, version, meta in db.execute(query.order_by(CfgSetting.path).limit(MAX_IDS)).all():
        rows.append(
            [
                setting.path,
                setting.workload,
                setting.area,
                setting.object_name,
                setting.property,
                _text(version.value) if version else None,
                meta.criticality if meta else None,
                meta.owner if meta else None,
                _text(meta.target_value) if meta and meta.target_set else None,
                "ja" if _deviates(setting, version, meta) else None,
                None if setting.active else "ja",
            ]
        )
    write_audit(
        db,
        module=MODULE,
        action="einstellungen.exportiert",
        user_id=user.user_id,
        object_type="setting",
        object_id="mehrere",
        details={"einstellungen": len(rows) - 1},
    )
    db.commit()
    return download([table("Einstellungen", rows)], "einstellungen.xlsx")
