"""API des Moduls M365-Konfiguration: Einstellungen, Verlauf, Änderungen, Abrufe (spec.md 7)."""

import json
from collections.abc import Sequence
from datetime import date, datetime, timedelta
from functools import lru_cache
from typing import Annotated, Any, Literal
from zoneinfo import ZoneInfo, available_timezones

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_DB_ID, MAX_IDS
from werkbank.core.deps import DbDep, SettingsDep, require_roles
from werkbank.core.models import Job, JobStatus, User
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.m365_config.ai_texts import AI_TEXT_JOIN
from werkbank.modules.m365_config.collector import (
    MODULE,
    MONTHLY_RESOURCE_LIMIT,
    resources_used_this_month,
)
from werkbank.modules.m365_config.jobs import COLLECT
from werkbank.modules.m365_config.models import (
    AiTextState,
    CfgAiText,
    CfgChange,
    CfgSetting,
    CfgSettingMeta,
    CfgSettingMetaHistory,
    CfgSettingVersion,
    CfgSnapshot,
    ChangeStatus,
    Criticality,
)
from werkbank.modules.m365_config.recommendations_api import (
    RecommendationOut,
    recommendations_for_setting,
)
from werkbank.modules.m365_config.versioning import same_value
from werkbank.modules.responsibilities.positions import (
    PositionChoiceOut,
    PositionRefOut,
    chosen_position,
    find_positions,
    label_of,
    like_text,
    position_refs,
)
from werkbank.worker.jobs import enqueue

router = APIRouter(prefix="/api/m365-config")

Reader = Annotated[CurrentUser, Depends(require_roles(Role.CONFIG_READER, Role.CONFIG_REVIEWER))]
Reviewer = Annotated[CurrentUser, Depends(require_roles(Role.CONFIG_REVIEWER))]
Admin = Annotated[CurrentUser, Depends(require_roles(Role.WERKBANK_ADMIN))]

Limit = Annotated[int, Query(ge=1, le=200)]
Search = Annotated[str | None, Query(max_length=200)]
Workload = Annotated[str | None, Query(max_length=64)]
Offset = Annotated[int, Query(ge=0, le=1_000_000)]

COMMENT_MAX_LENGTH = 2000
TEXT_MAX_LENGTH = 4000
TARGET_MAX_LENGTH = 20_000
REVIEW_MAX_ITEMS = 200


class SnapshotOut(BaseModel):
    id: int
    started_at: datetime
    finished_at: datetime | None
    status: str
    source_status: dict[str, Any]
    # Fehlertext der Quelle je nicht vollständig gelesenem Ressourcentyp
    source_errors: dict[str, Any]
    change_count: int
    resource_count: int


class DayCountOut(BaseModel):
    day: date
    count: int


class OverviewOut(BaseModel):
    collector_configured: bool
    collect_pending: bool
    last_snapshot: SnapshotOut | None
    settings_total: int
    described_total: int
    open_changes: int
    open_critical: int
    changes_last_7_days: int
    changes_last_30_days: int
    changes_per_day: list[DayCountOut]
    deviations: int
    resources_this_month: int
    monthly_limit: int
    workloads: list[str]


class SettingOut(BaseModel):
    id: int
    path: str
    workload: str
    area: str
    object_id: str
    object_name: str | None
    property: str
    source: str
    active: bool
    value: Any
    valid_from: datetime | None
    criticality: str | None
    deviates: bool
    # Anzahl noch nicht bewerteter Änderungen an dieser Einstellung
    open_changes: int
    # Angezeigt wird ein KI-Text, den noch niemand geprüft hat
    ai_unreviewed: bool


class MetaOut(BaseModel):
    description: str | None
    reasoning: str | None
    criticality: str | None
    # Zuständige Stelle; `owner` ist freier Text aus dem Altbestand
    owner_position: PositionRefOut | None
    owner: str | None
    learn_url: str | None
    target_set: bool
    target_value: Any
    target_source: str | None


class MetaHistoryOut(BaseModel):
    id: int
    field: str
    old_value: Any
    new_value: Any
    user: str | None
    user_oid: str | None = None
    changed_at: datetime


class MetaIn(BaseModel):
    """Nur die mitgeschickten Felder werden geändert."""

    description: str | None = Field(default=None, max_length=TEXT_MAX_LENGTH)
    reasoning: str | None = Field(default=None, max_length=TEXT_MAX_LENGTH)
    criticality: Literal["niedrig", "mittel", "hoch"] | None = None
    owner_position_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    # Nur noch zum Entfernen (leer) oder unverändert; neu geht nur eine Stelle
    owner: str | None = Field(default=None, max_length=256)
    learn_url: str | None = Field(default=None, max_length=500)
    target_set: bool | None = None
    target_value: Any = None

    @field_validator("learn_url")
    @classmethod
    def _only_https(cls, value: str | None) -> str | None:
        if value and value.strip() and not value.strip().startswith("https://"):
            raise ValueError("Der Link muss mit https:// beginnen")
        return value


class SettingListOut(BaseModel):
    entries: list[SettingOut]
    has_more: bool


class TreeCounts(BaseModel):
    settings: int
    # noch nicht bewertete Änderungen
    open_changes: int
    # Abweichungen vom Soll-Wert
    deviating: int


class TreeObjectOut(TreeCounts):
    object_id: str
    object_name: str | None
    # Mindestens eine Einstellung des Objekts ist noch im Tenant
    active: bool


class TreeAreaOut(TreeCounts):
    area: str
    objects: list[TreeObjectOut]


class TreeWorkloadOut(TreeCounts):
    workload: str
    areas: list[TreeAreaOut]


class SettingTreeOut(TreeCounts):
    workloads: list[TreeWorkloadOut]


class VersionOut(BaseModel):
    id: int
    value: Any
    valid_from: datetime
    valid_to: datetime | None


class ChangeOut(BaseModel):
    id: int
    setting_id: int
    path: str
    workload: str
    area: str
    object_name: str | None
    property: str
    criticality: str | None
    description: str | None
    kind: str
    status: str
    detected_at: datetime
    old_value: Any
    new_value: Any
    changed_by: str | None
    # Objekt-ID der ändernden Person (Avatar und Profil); leer bei Anwendungen
    changed_by_oid: str | None = None
    reviewed_by: str | None
    # Objekt-ID der bewertenden Person (Avatar und Profil)
    reviewed_by_oid: str | None = None
    reviewed_at: datetime | None
    comment: str | None


class ChangeCountsOut(BaseModel):
    alle: int
    offen: int
    gewollt: int
    ungewollt: int


class ChangeGroupOut(BaseModel):
    workload: str
    area: str
    count: int


class ChangeListOut(BaseModel):
    entries: list[ChangeOut]
    has_more: bool
    counts: ChangeCountsOut
    # Änderungen je Dienst und Bereich (mit dem Status-Filter), für Auswahl und Überschriften
    groups: list[ChangeGroupOut]
    # Treffer insgesamt und ihre IDs, für „N von M“ und „Alle N Treffer wählen“
    total: int = 0
    ids: list[int] = []


class AiTextOut(BaseModel):
    text: str
    # "ungeprueft" oder "geprueft"
    state: str
    model: str
    generated_at: datetime


class AiTextReviewIn(BaseModel):
    action: Literal["freigeben", "verwerfen"]


class SettingDetailOut(BaseModel):
    setting: SettingOut
    meta: MetaOut
    # KI-Text für diese Art von Einstellung, falls es einen gibt (nicht verworfen)
    ai_text: AiTextOut | None
    # Zugeordnete Empfehlungen aus Microsoft Secure Score
    recommendations: list[RecommendationOut]
    meta_history: list[MetaHistoryOut]
    versions: list[VersionOut]
    changes: list[ChangeOut]


class ReviewIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=REVIEW_MAX_ITEMS)
    status: Literal["offen", "gewollt", "ungewollt"]
    comment: str | None = Field(default=None, max_length=COMMENT_MAX_LENGTH)


class ReviewOut(BaseModel):
    updated: int


class CollectOut(BaseModel):
    queued: bool


def _snapshot_out(snapshot: CfgSnapshot) -> SnapshotOut:
    return SnapshotOut(
        id=snapshot.id,
        started_at=snapshot.started_at,
        finished_at=snapshot.finished_at,
        status=snapshot.status,
        source_status=snapshot.source_status,
        source_errors=snapshot.source_errors,
        change_count=snapshot.change_count,
        resource_count=snapshot.resource_count,
    )


def _deviates(
    setting: CfgSetting, version: CfgSettingVersion | None, meta: CfgSettingMeta | None
) -> bool:
    """Soll/Ist (spec.md 7.6): Es gibt einen Soll-Wert und der aktuelle Wert weicht davon ab."""
    if meta is None or not meta.target_set or not setting.active or version is None:
        return False
    return not same_value(version.value, meta.target_value)


def _meta_out(db: Session, meta: CfgSettingMeta | None, user: CurrentUser) -> MetaOut:
    position_id = meta.owner_position_id if meta else None
    return MetaOut(
        owner_position=position_refs(db, [position_id], user).get(position_id or 0),
        description=meta.description if meta else None,
        reasoning=meta.reasoning if meta else None,
        criticality=meta.criticality if meta else None,
        owner=meta.owner if meta else None,
        learn_url=meta.learn_url if meta else None,
        target_set=meta.target_set if meta else False,
        target_value=meta.target_value if meta and meta.target_set else None,
        target_source=meta.target_source if meta and meta.target_set else None,
    )


def _setting_out(
    setting: CfgSetting,
    version: CfgSettingVersion | None,
    meta: CfgSettingMeta | None,
    open_changes: int = 0,
    ai_state: str | None = None,
) -> SettingOut:
    return SettingOut(
        id=setting.id,
        path=setting.path,
        workload=setting.workload,
        area=setting.area,
        object_id=setting.object_id,
        object_name=setting.object_name,
        property=setting.property,
        source=setting.source,
        active=setting.active,
        value=version.value if version else None,
        valid_from=version.valid_from if version else None,
        criticality=meta.criticality if meta else None,
        deviates=_deviates(setting, version, meta),
        open_changes=open_changes,
        ai_unreviewed=ai_state == AiTextState.UNREVIEWED and not (meta and meta.description),
    )


# Bedingung in SQL, passend zu _deviates (jsonb vergleicht unabhängig von der Schlüsselfolge)
DEVIATION = and_(
    CfgSetting.active,
    CfgSettingMeta.target_set,
    CfgSettingVersion.value != CfgSettingMeta.target_value,
)
CURRENT_VERSION = and_(
    CfgSettingVersion.setting_id == CfgSetting.id, CfgSettingVersion.valid_to.is_(None)
)


def _change_out(
    change: CfgChange,
    setting: CfgSetting,
    reviewer: str | None,
    meta: CfgSettingMeta | None,
    reviewer_oid: str | None = None,
) -> ChangeOut:
    return ChangeOut(
        id=change.id,
        setting_id=setting.id,
        path=setting.path,
        workload=setting.workload,
        area=setting.area,
        object_name=setting.object_name,
        property=setting.property,
        criticality=meta.criticality if meta else None,
        description=meta.description if meta else None,
        kind=change.kind,
        status=change.status,
        detected_at=change.detected_at,
        old_value=change.old_value,
        new_value=change.new_value,
        changed_by=change.changed_by,
        changed_by_oid=change.changed_by_oid,
        reviewed_by=reviewer,
        reviewed_by_oid=reviewer_oid.lower() if reviewer_oid else None,
        reviewed_at=change.reviewed_at,
        comment=change.comment,
    )


def _collect_pending(db: DbDep) -> bool:
    pending = db.scalar(
        select(Job.id)
        .where(
            Job.type == COLLECT,
            Job.status.in_((JobStatus.PLANNED, JobStatus.RUNNING)),
            Job.scheduled_at <= now_utc(),
        )
        .limit(1)
    )
    return pending is not None


CHART_DAYS = 14


@lru_cache(maxsize=1)
def _known_timezones() -> frozenset[str]:
    return frozenset(available_timezones())


def _timezone(name: str) -> str:
    """Zeitzone für die Tage im Diagramm. Unbekannte Namen werden abgelehnt."""
    if name != "UTC" and name not in _known_timezones():
        raise HTTPException(status_code=422, detail="Unbekannte Zeitzone")
    return name


def _changes_per_day(db: DbDep, tz: str) -> list[DayCountOut]:
    """Erkannte Änderungen je Kalendertag der letzten 14 Tage, Tage ohne Änderung mit 0."""
    today = now_utc().astimezone(ZoneInfo(tz)).date()
    first = today - timedelta(days=CHART_DAYS - 1)
    local_day = func.date(func.timezone(tz, CfgChange.detected_at))
    rows = db.execute(
        select(local_day, func.count())
        .where(CfgChange.detected_at >= now_utc() - timedelta(days=CHART_DAYS + 1))
        .group_by(local_day)
    ).all()
    counts = {row[0]: int(row[1]) for row in rows}
    days = (first + timedelta(days=offset) for offset in range(CHART_DAYS))
    return [DayCountOut(day=day, count=counts.get(day, 0)) for day in days]


def _count(db: DbDep, query: Any) -> int:
    return int(db.scalar(query) or 0)


@router.get("/overview")
def overview(
    user: Reader,
    db: DbDep,
    settings: SettingsDep,
    tz: Annotated[str, Query(max_length=64)] = "UTC",
) -> OverviewOut:
    """Stand des Moduls: letzter Abruf, offene Änderungen, Verbrauch des Monatskontingents.

    `tz` (IANA-Name, z. B. aus dem Browser) legt fest, wie die Tage im Diagramm geschnitten werden.
    """
    zone = _timezone(tz)
    last = db.scalars(select(CfgSnapshot).order_by(CfgSnapshot.id.desc()).limit(1)).first()
    workloads = db.scalars(select(CfgSetting.workload).distinct().order_by(CfgSetting.workload))
    now = now_utc()
    changes = select(func.count()).select_from(CfgChange)
    open_changes = changes.where(CfgChange.status == ChangeStatus.OPEN)
    return OverviewOut(
        collector_configured=settings.collector_configured,
        collect_pending=_collect_pending(db),
        last_snapshot=_snapshot_out(last) if last else None,
        settings_total=_count(
            db, select(func.count()).select_from(CfgSetting).where(CfgSetting.active)
        ),
        described_total=_count(
            db,
            select(func.count())
            .select_from(CfgSetting)
            .join(CfgSettingMeta, CfgSettingMeta.setting_id == CfgSetting.id)
            .where(CfgSetting.active, CfgSettingMeta.description.is_not(None)),
        ),
        open_changes=_count(db, open_changes),
        open_critical=_count(
            db,
            open_changes.join(
                CfgSettingMeta, CfgSettingMeta.setting_id == CfgChange.setting_id
            ).where(CfgSettingMeta.criticality == Criticality.HIGH),
        ),
        changes_last_7_days=_count(
            db, changes.where(CfgChange.detected_at >= now - timedelta(days=7))
        ),
        changes_last_30_days=_count(
            db, changes.where(CfgChange.detected_at >= now - timedelta(days=30))
        ),
        changes_per_day=_changes_per_day(db, zone),
        deviations=db.scalar(
            select(func.count())
            .select_from(CfgSetting)
            .join(CfgSettingVersion, CURRENT_VERSION)
            .join(CfgSettingMeta, CfgSettingMeta.setting_id == CfgSetting.id)
            .where(DEVIATION)
        )
        or 0,
        resources_this_month=resources_used_this_month(db, now_utc()),
        monthly_limit=MONTHLY_RESOURCE_LIMIT,
        workloads=list(workloads),
    )


@router.post("/collect", status_code=status.HTTP_202_ACCEPTED)
def start_collect(request: Request, user: Admin, db: DbDep, settings: SettingsDep) -> CollectOut:
    """Stößt einen Abruf außer der Reihe an (nur Admin). Der Worker führt ihn aus."""
    if not settings.collector_configured:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Der Abruf ist nicht eingerichtet"
        )
    if _collect_pending(db):
        return CollectOut(queued=False)
    # Ein für später geplanter Lauf wird vorgezogen, sonst entsteht ein neuer Auftrag.
    planned = db.scalars(
        select(Job).where(Job.type == COLLECT, Job.status == JobStatus.PLANNED).limit(1)
    ).first()
    if planned is not None:
        planned.scheduled_at = now_utc()
    else:
        enqueue(db, COLLECT)
    write_audit(
        db,
        module=MODULE,
        action="abruf.angestossen",
        user_id=user.user_id,
        ip=request.client.host if request.client else None,
    )
    db.commit()
    return CollectOut(queued=True)


@router.get("/snapshots")
def list_snapshots(
    user: Reader, db: DbDep, limit: Limit = 50, offset: Offset = 0
) -> list[SnapshotOut]:
    """Abrufe, neueste zuerst (seitenweise)."""
    rows = db.scalars(
        select(CfgSnapshot).order_by(CfgSnapshot.id.desc()).offset(offset).limit(limit)
    ).all()
    return [_snapshot_out(row) for row in rows]


@router.get("/settings")
def list_settings(
    user: Reader,
    db: DbDep,
    search: Search = None,
    workload: Workload = None,
    area: Annotated[str | None, Query(max_length=128)] = None,
    object_id: Annotated[str | None, Query(max_length=256)] = None,
    include_removed: bool = False,
    only_deviating: bool = False,
    limit: Limit = 50,
    offset: Offset = 0,
) -> SettingListOut:
    """Einstellungen mit ihrem aktuellen Wert, sortiert nach Pfad."""
    query = (
        select(CfgSetting, CfgSettingVersion, CfgSettingMeta, CfgAiText.state)
        .outerjoin(CfgSettingVersion, CURRENT_VERSION)
        .outerjoin(CfgSettingMeta, CfgSettingMeta.setting_id == CfgSetting.id)
        .outerjoin(CfgAiText, AI_TEXT_JOIN)
    )
    query = _filter_settings(query, search, workload, include_removed, only_deviating)
    if area:
        query = query.where(CfgSetting.area == area)
    if object_id:
        query = query.where(CfgSetting.object_id == object_id)
    rows = db.execute(query.order_by(CfgSetting.path).limit(limit + 1).offset(offset)).all()
    page = rows[:limit]
    open_counts = _open_change_counts(db, [row[0].id for row in page])
    entries = [
        _setting_out(row[0], row[1], row[2], open_counts.get(row[0].id, 0), row[3]) for row in page
    ]
    return SettingListOut(entries=entries, has_more=len(rows) > limit)


@router.get("/settings/tree")
def settings_tree(
    user: Reader,
    db: DbDep,
    search: Search = None,
    workload: Workload = None,
    include_removed: bool = False,
    only_deviating: bool = False,
) -> SettingTreeOut:
    """Dienst, Bereich und Objekt mit Zählern; die Eigenschaften lädt /settings je Objekt."""
    open_counts = (
        select(CfgChange.setting_id, func.count().label("open"))
        .where(CfgChange.status == ChangeStatus.OPEN)
        .group_by(CfgChange.setting_id)
        .subquery()
    )
    query = (
        select(
            CfgSetting.workload,
            CfgSetting.area,
            CfgSetting.object_id,
            func.max(CfgSetting.object_name),
            func.count(),
            func.coalesce(func.sum(open_counts.c.open), 0),
            func.count().filter(DEVIATION),
            func.bool_or(CfgSetting.active),
        )
        .outerjoin(CfgSettingVersion, CURRENT_VERSION)
        .outerjoin(CfgSettingMeta, CfgSettingMeta.setting_id == CfgSetting.id)
        .outerjoin(open_counts, open_counts.c.setting_id == CfgSetting.id)
        .group_by(CfgSetting.workload, CfgSetting.area, CfgSetting.object_id)
        .order_by(CfgSetting.workload, CfgSetting.area, CfgSetting.object_id)
    )
    query = _filter_settings(query, search, workload, include_removed, only_deviating)
    workloads: dict[str, dict[str, list[TreeObjectOut]]] = {}
    for row in db.execute(query):
        objects = workloads.setdefault(row[0], {}).setdefault(row[1], [])
        objects.append(
            TreeObjectOut(
                object_id=row[2],
                object_name=row[3],
                settings=int(row[4]),
                open_changes=int(row[5]),
                deviating=int(row[6]),
                active=bool(row[7]),
            )
        )
    tree = []
    for workload_name, areas in workloads.items():
        area_entries = [
            TreeAreaOut(
                area=area_name,
                objects=sorted(objects, key=lambda entry: (entry.object_name or "").lower()),
                **_sum_counts(objects),
            )
            for area_name, objects in areas.items()
        ]
        tree.append(
            TreeWorkloadOut(workload=workload_name, areas=area_entries, **_sum_counts(area_entries))
        )
    return SettingTreeOut(workloads=tree, **_sum_counts(tree))


def _sum_counts(entries: Sequence[TreeCounts]) -> dict[str, int]:
    return {
        "settings": sum(entry.settings for entry in entries),
        "open_changes": sum(entry.open_changes for entry in entries),
        "deviating": sum(entry.deviating for entry in entries),
    }


def _filter_settings(
    query: Any,
    search: str | None,
    workload: str | None,
    include_removed: bool,
    only_deviating: bool,
) -> Any:
    """Gemeinsame Filter für Liste und Baum der Einstellungen."""
    if only_deviating:
        query = query.where(DEVIATION)
    if not include_removed:
        query = query.where(CfgSetting.active)
    if workload:
        query = query.where(CfgSetting.workload == workload)
    if search:
        query = query.where(
            or_(
                CfgSetting.path.icontains(search, autoescape=True),
                CfgSetting.object_name.icontains(search, autoescape=True),
            )
        )
    return query


def _open_change_counts(db: DbDep, setting_ids: list[int]) -> dict[int, int]:
    """Anzahl offener Änderungen je Einstellung, in einer Abfrage."""
    if not setting_ids:
        return {}
    rows = db.execute(
        select(CfgChange.setting_id, func.count())
        .where(CfgChange.setting_id.in_(setting_ids), CfgChange.status == ChangeStatus.OPEN)
        .group_by(CfgChange.setting_id)
    ).all()
    return {int(row[0]): int(row[1]) for row in rows}


def _ai_text_for(db: DbDep, setting: CfgSetting) -> CfgAiText | None:
    return db.scalars(
        select(CfgAiText).where(
            CfgAiText.workload == setting.workload,
            CfgAiText.area == setting.area,
            CfgAiText.property == setting.property,
        )
    ).first()


def _ai_text_out(ai_text: CfgAiText | None) -> AiTextOut | None:
    shown = (AiTextState.UNREVIEWED, AiTextState.APPROVED)
    if ai_text is None or not ai_text.text or ai_text.state not in shown:
        return None
    return AiTextOut(
        text=ai_text.text,
        state=ai_text.state,
        model=ai_text.model,
        generated_at=ai_text.generated_at,
    )


CHANGE_SORTS = {
    "erkannt": CfgChange.detected_at,
    "einstellung": CfgSetting.path,
    "art": CfgChange.kind,
    "status": CfgChange.status,
}


def change_order(sort: str) -> list[Any]:
    """Reihenfolge der Änderungen; bei Gleichstand die neueste zuerst."""
    key, _, way = (sort or "erkannt-ab").rpartition("-")
    column = CHANGE_SORTS.get(key, CfgChange.detected_at)
    first = column.asc() if way == "auf" and key in CHANGE_SORTS else column.desc()
    return [first, CfgChange.id.desc()]


def _changes_query() -> Any:
    return (
        select(CfgChange, CfgSetting, User.display_name, CfgSettingMeta, User.entra_oid)
        .join(CfgSetting, CfgSetting.id == CfgChange.setting_id)
        .outerjoin(User, User.id == CfgChange.reviewed_by)
        .outerjoin(CfgSettingMeta, CfgSettingMeta.setting_id == CfgChange.setting_id)
    )


@router.get("/settings/{setting_id}")
def get_setting(
    user: Reader, db: DbDep, setting_id: Annotated[int, Path(ge=1)]
) -> SettingDetailOut:
    """Eine Einstellung mit Verlauf ihrer Werte und den erkannten Änderungen."""
    setting = db.get(CfgSetting, setting_id)
    if setting is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    versions = db.scalars(
        select(CfgSettingVersion)
        .where(CfgSettingVersion.setting_id == setting_id)
        .order_by(CfgSettingVersion.id.desc())
        .limit(200)
    ).all()
    current = next((version for version in versions if version.valid_to is None), None)
    changes = db.execute(
        _changes_query()
        .where(CfgChange.setting_id == setting_id)
        .order_by(CfgChange.id.desc())
        .limit(200)
    ).all()
    meta = db.get(CfgSettingMeta, setting_id)
    ai_text = _ai_text_for(db, setting)
    history = db.execute(
        select(CfgSettingMetaHistory, User.display_name, User.entra_oid)
        .outerjoin(User, User.id == CfgSettingMetaHistory.user_id)
        .where(CfgSettingMetaHistory.setting_id == setting_id)
        .order_by(CfgSettingMetaHistory.id.desc())
        .limit(200)
    ).all()
    return SettingDetailOut(
        setting=_setting_out(
            setting,
            current,
            meta,
            _open_change_counts(db, [setting_id]).get(setting_id, 0),
            ai_text.state if ai_text else None,
        ),
        meta=_meta_out(db, meta, user),
        ai_text=_ai_text_out(ai_text),
        recommendations=recommendations_for_setting(db, setting_id),
        meta_history=[
            MetaHistoryOut(
                id=row[0].id,
                field=row[0].field,
                old_value=row[0].old_value,
                new_value=row[0].new_value,
                user=row[1],
                user_oid=row[2].lower() if row[2] else None,
                changed_at=row[0].changed_at,
            )
            for row in history
        ],
        versions=[
            VersionOut(
                id=version.id,
                value=version.value,
                valid_from=version.valid_from,
                valid_to=version.valid_to,
            )
            for version in versions
        ],
        changes=[_change_out(row[0], row[1], row[2], row[3], row[4]) for row in changes],
    )


@router.get("/changes")
def list_changes(
    user: Reader,
    db: DbDep,
    status_filter: Annotated[
        Literal["offen", "gewollt", "ungewollt"] | None, Query(alias="status")
    ] = None,
    workload: Workload = None,
    area: Annotated[str | None, Query(max_length=128)] = None,
    limit: Limit = 50,
    offset: Offset = 0,
    sort: Annotated[str, Query(max_length=40, pattern=r"^([a-z]+-(auf|ab))?$")] = "",
) -> ChangeListOut:
    """Erkannte Änderungen, neueste zuerst; filterbar nach Status, Dienst und Bereich.

    ``sort``: erkannt, einstellung, art oder status mit -auf/-ab (Vorgabe: erkannt-ab).
    """

    def by_place(query: Any) -> Any:
        if workload:
            query = query.where(CfgSetting.workload == workload)
        if area:
            query = query.where(CfgSetting.area == area)
        return query

    query = by_place(_changes_query())
    if status_filter:
        query = query.where(CfgChange.status == status_filter)
    rows = db.execute(query.order_by(*change_order(sort)).limit(limit + 1).offset(offset)).all()
    matching = by_place(
        select(CfgChange.id).join(CfgSetting, CfgSetting.id == CfgChange.setting_id)
    )
    if status_filter:
        matching = matching.where(CfgChange.status == status_filter)
    ids = list(db.scalars(matching.order_by(*change_order(sort)).limit(MAX_IDS)))
    entries = [_change_out(row[0], row[1], row[2], row[3], row[4]) for row in rows[:limit]]
    # Zähler je Status gelten für Dienst und Bereich, aber unabhängig vom Status-Filter.
    per_status = {
        str(row[0]): int(row[1])
        for row in db.execute(
            by_place(
                select(CfgChange.status, func.count()).join(
                    CfgSetting, CfgSetting.id == CfgChange.setting_id
                )
            ).group_by(CfgChange.status)
        )
    }
    # Gruppen gelten für den Status, aber unabhängig von Dienst und Bereich.
    group_query = (
        select(CfgSetting.workload, CfgSetting.area, func.count())
        .join(CfgChange, CfgChange.setting_id == CfgSetting.id)
        .group_by(CfgSetting.workload, CfgSetting.area)
        .order_by(CfgSetting.workload, CfgSetting.area)
    )
    if status_filter:
        group_query = group_query.where(CfgChange.status == status_filter)
    groups = [
        ChangeGroupOut(workload=row[0], area=row[1], count=int(row[2]))
        for row in db.execute(group_query)
    ]
    counts = ChangeCountsOut(
        alle=sum(per_status.values()),
        offen=per_status.get(ChangeStatus.OPEN, 0),
        gewollt=per_status.get(ChangeStatus.INTENDED, 0),
        ungewollt=per_status.get(ChangeStatus.UNINTENDED, 0),
    )
    return ChangeListOut(
        entries=entries,
        has_more=len(rows) > limit,
        counts=counts,
        groups=groups,
        total=len(ids),
        ids=ids,
    )


@router.post("/changes/review")
def review_changes(request: Request, body: ReviewIn, user: Reviewer, db: DbDep) -> ReviewOut:
    """Bewertet eine oder mehrere Änderungen mit einem gemeinsamen Kommentar (spec.md 7.4).

    Kommentarregeln: „ungewollt“ braucht immer einen Kommentar, „gewollt“ bei Kritikalität
    „Hoch“. „offen“ setzt eine Bewertung zurück.
    """
    comment = (body.comment or "").strip() or None
    if body.status == "ungewollt" and comment is None:
        raise HTTPException(
            status_code=422,
            detail="Für „ungewollt“ ist ein Kommentar nötig",
        )
    ids = sorted(set(body.ids))
    if body.status == "gewollt" and comment is None:
        critical = db.scalar(
            select(func.count())
            .select_from(CfgChange)
            .join(CfgSettingMeta, CfgSettingMeta.setting_id == CfgChange.setting_id)
            .where(CfgChange.id.in_(ids), CfgSettingMeta.criticality == Criticality.HIGH)
        )
        if critical:
            raise HTTPException(
                status_code=422,
                detail="Bei Kritikalität „Hoch“ ist auch für „gewollt“ ein Kommentar nötig",
            )
    changes = db.scalars(select(CfgChange).where(CfgChange.id.in_(ids)).with_for_update()).all()
    if len(changes) != len(ids):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Änderung nicht gefunden")
    now = now_utc()
    reset = body.status == "offen"
    for change in changes:
        previous = change.status
        change.status = body.status
        change.comment = None if reset else comment
        change.reviewed_by = None if reset else user.user_id
        change.reviewed_at = None if reset else now
        write_audit(
            db,
            module=MODULE,
            action="aenderung.zurueckgesetzt" if reset else "aenderung.bewertet",
            user_id=user.user_id,
            object_type="change",
            object_id=str(change.id),
            ip=request.client.host if request.client else None,
            details={"vorher": previous, "bewertung": body.status, "kommentar": bool(comment)},
        )
    db.commit()
    return ReviewOut(updated=len(changes))


TEXT_FIELDS = ("description", "reasoning", "criticality", "learn_url")
# Namen der Felder im Verlauf und im Audit-Log
FIELD_NAMES = {
    "description": "beschreibung",
    "reasoning": "begruendung",
    "criticality": "kritikalitaet",
    "owner": "verantwortlich",
    "learn_url": "learn_url",
}
TARGET_FIELD = "soll_wert"


def owner_label(db: Session, meta: CfgSettingMeta) -> str | None:
    """Wer verantwortlich ist, für Verlauf und Vorschau: die Stelle, sonst der alte Text."""
    if meta.owner_position_id is None:
        return meta.owner
    return label_of(db.get_one(InventoryPosition, meta.owner_position_id))


def _new_owner(
    meta: CfgSettingMeta, body: MetaIn, position: InventoryPosition | None
) -> tuple[int | None, str | None]:
    """Stelle und alter Text nach dem Speichern; beides zugleich gibt es nicht."""
    sent = body.model_fields_set
    text = meta.owner
    if "owner" in sent:
        wanted = (body.owner or "").strip() or None
        if wanted is not None and wanted != meta.owner:
            raise HTTPException(status_code=422, detail="Wähle als Verantwortliche eine Stelle.")
        text = wanted
    if "owner_position_id" not in sent:
        return meta.owner_position_id, text
    return (position.id, None) if position else (None, text)


@router.get("/choices/positions")
def choose_positions(
    user: Reviewer,
    db: DbDep,
    q: Annotated[str, Query(min_length=2, max_length=60)],
) -> list[PositionChoiceOut]:
    """Stellen für „Verantwortlich“: Suche nach Nummer, Bezeichnung und Person."""
    return find_positions(db, like_text(q))


@router.put("/settings/{setting_id}/meta")
def update_meta(
    request: Request,
    body: MetaIn,
    user: Reviewer,
    db: DbDep,
    setting_id: Annotated[int, Path(ge=1)],
) -> MetaOut:
    """Pflegt Beschreibung, Begründung, Kritikalität, Verantwortliche, Link und Soll-Wert.

    Jedes geänderte Feld erhält einen Eintrag im Verlauf; die Änderung steht im Audit-Log.
    """
    # Erst die Stelle, dann die Einstellung: gleiche Reihenfolge wie beim Zusammenführen
    position = (
        chosen_position(db, body.owner_position_id) if body.owner_position_id is not None else None
    )
    setting = db.get(CfgSetting, setting_id, with_for_update=True)
    if setting is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    meta = db.get(CfgSettingMeta, setting_id)
    if meta is None:
        meta = CfgSettingMeta(setting_id=setting_id, target_set=False, target_value=None)
        db.add(meta)
    changed: list[str] = []

    def record(field: str, old: Any, new: Any) -> None:
        db.add(
            CfgSettingMetaHistory(
                setting_id=setting_id,
                field=field,
                old_value=old,
                new_value=new,
                user_id=user.user_id,
                changed_at=now_utc(),
            )
        )
        changed.append(field)

    sent = body.model_fields_set
    for name in TEXT_FIELDS:
        if name not in sent:
            continue
        raw = getattr(body, name)
        new = raw.strip() or None if isinstance(raw, str) else None
        old = getattr(meta, name)
        if new != old:
            setattr(meta, name, new)
            record(FIELD_NAMES[name], old, new)

    old_owner = owner_label(db, meta)
    new_owner = _new_owner(meta, body, position)
    if new_owner != (meta.owner_position_id, meta.owner):
        meta.owner_position_id, meta.owner = new_owner
        record(FIELD_NAMES["owner"], old_owner, owner_label(db, meta))

    if "target_set" in sent or "target_value" in sent:
        new_set = meta.target_set if body.target_set is None else body.target_set
        new_value = body.target_value if "target_value" in sent else meta.target_value
        if not new_set:
            new_value = None
        elif len(json.dumps(new_value)) > TARGET_MAX_LENGTH:
            raise HTTPException(status_code=422, detail="Der Soll-Wert ist zu groß")
        before = {"wert": meta.target_value} if meta.target_set else None
        after = {"wert": new_value} if new_set else None
        if (before is None) != (after is None) or not same_value(before, after):
            meta.target_set = new_set
            meta.target_value = new_value
            meta.target_source = "manuell" if new_set else None
            record(TARGET_FIELD, before, after)

    if changed:
        write_audit(
            db,
            module=MODULE,
            action="metadaten.geaendert",
            user_id=user.user_id,
            object_type="setting",
            object_id=str(setting_id),
            ip=request.client.host if request.client else None,
            details={"felder": changed},
        )
    db.commit()
    return _meta_out(db, meta, user)


@router.post("/settings/{setting_id}/ai-text")
def review_ai_text(
    request: Request,
    body: AiTextReviewIn,
    user: Reviewer,
    db: DbDep,
    setting_id: Annotated[int, Path(ge=1)],
) -> AiTextOut | None:
    """Gibt den KI-Text frei oder verwirft ihn. Gilt für alle Einstellungen derselben Art."""
    setting = db.get(CfgSetting, setting_id)
    if setting is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    ai_text = _ai_text_for(db, setting)
    if _ai_text_out(ai_text) is None or ai_text is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Kein KI-Text vorhanden")
    approve = body.action == "freigeben"
    ai_text.state = AiTextState.APPROVED if approve else AiTextState.DISMISSED
    ai_text.reviewed_by = user.user_id
    ai_text.reviewed_at = now_utc()
    write_audit(
        db,
        module="m365_config",
        action="ki.text_freigegeben" if approve else "ki.text_verworfen",
        user_id=user.user_id,
        object_type="ki_text",
        object_id=str(ai_text.id),
        ip=request.client.host if request.client else None,
        details={
            "workload": ai_text.workload,
            "area": ai_text.area,
            "property": ai_text.property,
        },
    )
    db.commit()
    return _ai_text_out(ai_text)
