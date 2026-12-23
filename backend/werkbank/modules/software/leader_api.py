"""Wer die Nutzerliste eines Kontingents führt (von Hand oder die Gruppe) und ihr Verlauf."""

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select

from werkbank.core.deps import DbDep
from werkbank.core.sessions import now_utc
from werkbank.modules.projects.team_api import OID_PATTERN
from werkbank.modules.software.api import QUANTITY_MAX
from werkbank.modules.software.common import (
    ItemId,
    Manager,
    Reader,
    SoftwareId,
    client_ip,
    conflict,
    single_line,
)
from werkbank.modules.software.counting import by_number
from werkbank.modules.software.follow import (
    LEADER_GROUP,
    LEADER_HAND,
    actor_of,
    difference,
    record,
    record_used,
    take_over,
)
from werkbank.modules.software.models import (
    SoftwarePersonChange,
)
from werkbank.modules.software.persons_api import (
    OID_MAX,
    USERS_MAX,
    audit_software,
    check_not_cleared,
    load_quota,
    over_text,
    persons_of,
    usage_after,
)
from werkbank.modules.software.reconcile import quota_groups

router = APIRouter(prefix="/api/software/{software_id}/quotas/{quota_id}")

NAMES_MAX = 10
HISTORY_PAGE = 50


class LeaderPreviewOut(BaseModel):
    """Was beim Umstellen auf „folgt der Gruppe“ passiert; der Stand danach ist der Ausgang."""

    come: int
    go: int
    # Von „go“ bisher bewusst so gelassen: diese Ausnahmen entfallen
    kept: int
    come_names: list[str]
    go_names: list[str]
    note: str
    warning: str
    synced_at: datetime | None


class LeaderOut(BaseModel):
    leader: str


class LeaderIn(BaseModel):
    leader: Literal["hand", "gruppe"]
    # Zahlen aus der Vorschau; stimmen sie nicht mehr, wird nichts geändert
    come: int = Field(default=0, ge=0, le=1_000_000)
    go: int = Field(default=0, ge=0, le=1_000_000)


@router.get("/leader/preview")
def leader_preview(
    software_id: SoftwareId, quota_id: ItemId, user: Manager, db: DbDep
) -> LeaderPreviewOut:
    quota = load_quota(db, software_id, quota_id)
    if quota.leader == LEADER_GROUP:
        raise conflict("Das Kontingent folgt schon der Gruppe.")
    check_not_cleared(db, software_id)
    change = difference(db, quota)
    if change is None:
        raise conflict(
            "Dafür braucht das Kontingent eine Lizenzgruppe, die sich zuletzt lesen ließ."
        )
    persons = persons_of(db, quota)
    after = sum(1 for p in persons.values() if p.entry) + len(change.come) - len(change.go)
    if after == 0:
        raise conflict("Die Gruppe ist leer. Nimm in Entra erst jemanden auf.")
    synced = [g.synced_at for g in quota_groups(db, [quota.id])[quota.id].groups if g.synced_at]
    return LeaderPreviewOut(
        come=len(change.come),
        go=len(change.go),
        kept=sum(1 for entry in change.go if persons[entry.oid].status == "bewusst"),
        come_names=sorted((m.name or m.upn or m.oid for m, _ in change.come), key=str.casefold)[
            :NAMES_MAX
        ],
        go_names=sorted((e.name or e.upn or e.oid for e in change.go), key=str.casefold)[
            :NAMES_MAX
        ],
        note=usage_after(quota, after),
        warning=over_text(quota, after),
        synced_at=min(synced, default=None),
    )


@router.put("/leader")
def set_leader(
    request: Request,
    software_id: SoftwareId,
    quota_id: ItemId,
    body: LeaderIn,
    user: Manager,
    db: DbDep,
) -> LeaderOut:
    quota = load_quota(db, software_id, quota_id, lock=True)
    if quota.leader == body.leader:
        raise conflict("Das ist schon so eingestellt.")
    now = now_utc()
    actor = actor_of(db, user)
    details: dict[str, object] = {"kontingent": quota.id, "fuehrt": body.leader}
    if body.leader == LEADER_GROUP:
        check_not_cleared(db, software_id)
        change = difference(db, quota)
        if change is None:
            raise conflict(
                "Dafür braucht das Kontingent eine Lizenzgruppe, die sich zuletzt lesen ließ."
            )
        if (len(change.come), len(change.go)) != (body.come, body.go):
            raise conflict("Inzwischen hat sich etwas geändert. Bitte öffne die Vorschau neu.")
        count = sum(1 for p in persons_of(db, quota).values() if p.entry)
        after = count + len(change.come) - len(change.go)
        if after == 0:
            raise conflict("Die Gruppe ist leer. Nimm in Entra erst jemanden auf.")
        if after > USERS_MAX:
            raise conflict(f"Eine Liste hat höchstens {USERS_MAX} Personen.")
        take_over(db, quota, change, now, source="umstellung", by=actor, pending=False)
        details |= {"dazu": len(change.come), "weg": len(change.go)}
    quota.leader = body.leader
    quota.empty_since = None
    record(
        db,
        quota.id,
        None,
        "folgt_gruppe" if body.leader == LEADER_GROUP else "von_hand",
        LEADER_HAND,
        now,
        by=actor,
    )
    audit_software(db, user, client_ip(request), "nutzer_fuehrung", software_id, details)
    db.commit()
    return LeaderOut(leader=quota.leader)


@router.post("/leader/empty")
def accept_empty(
    request: Request, software_id: SoftwareId, quota_id: ItemId, user: Manager, db: DbDep
) -> LeaderOut:
    """„Gruppe ist wirklich leer“: leert die Liste, die der Abgleich stehen ließ."""
    quota = load_quota(db, software_id, quota_id, lock=True)
    change = difference(db, quota)
    if quota.leader != LEADER_GROUP or quota.empty_since is None or change is None or change.come:
        raise conflict("Die Gruppe ist nicht mehr leer oder gerade nicht lesbar.")
    actor = actor_of(db, user)
    take_over(db, quota, change, now_utc(), by=actor, pending=False)
    quota.empty_since = None
    audit_software(
        db,
        user,
        client_ip(request),
        "gruppe_leer_bestaetigt",
        software_id,
        {"kontingent": quota.id, "weg": len(change.go)},
    )
    db.commit()
    return LeaderOut(leader=quota.leader)


# --- Lizenzen ohne Personen ---------------------------------------------------------------


class UsedIn(BaseModel):
    # Pflichtfeld; null: nicht eingetragen
    used: int | None = Field(ge=0, le=QUANTITY_MAX, strict=True)
    note: str = Field(default="", max_length=300)

    @field_validator("note")
    @classmethod
    def plain(cls, value: str) -> str:
        return single_line(value)


class UsedOut(BaseModel):
    used: int | None
    note: str


@router.put("/used")
def set_used(
    request: Request,
    software_id: SoftwareId,
    quota_id: ItemId,
    body: UsedIn,
    user: Manager,
    db: DbDep,
) -> UsedOut:
    """„In Benutzung“ bei Lizenzen, die nicht an Personen hängen."""
    check_not_cleared(db, software_id)
    quota = load_quota(db, software_id, quota_id, lock=True)
    if not by_number(db, [quota]):
        raise conflict("Dieses Kontingent zählt die Personen der Liste, nicht eine Zahl.")
    now = now_utc()
    before = quota.used
    record_used(db, quota, body.used, now, actor_of(db, user))
    quota.used_note = body.note
    # Auch eine unveränderte Zahl ist mit dem Speichern neu geprüft
    quota.used_at = now
    audit_software(
        db,
        user,
        client_ip(request),
        "in_benutzung_geaendert",
        software_id,
        {"kontingent": quota.id, "vorher": before, "nachher": body.used},
    )
    db.commit()
    return UsedOut(used=quota.used, note=quota.used_note)


# --- Verlauf ------------------------------------------------------------------------------


class ChangeOut(BaseModel):
    id: int
    # leer: betrifft das ganze Kontingent
    oid: str
    name: str
    at: datetime
    kind: str
    source: str
    detail: str
    by_oid: str
    by_name: str
    pending: bool
    confirmed_at: datetime | None
    confirmed_by_oid: str
    confirmed_by_name: str


class HistoryOut(BaseModel):
    total: int
    items: list[ChangeOut]


@router.get("/history")
def history(
    software_id: SoftwareId,
    quota_id: ItemId,
    user: Reader,
    db: DbDep,
    oid: Annotated[str | None, Query(pattern=OID_PATTERN, max_length=OID_MAX)] = None,
    offset: Annotated[int, Query(ge=0, le=1_000_000)] = 0,
) -> HistoryOut:
    """Verlauf des Kontingents oder einer Person darin, neueste zuerst."""
    quota = load_quota(db, software_id, quota_id)
    where = [SoftwarePersonChange.quota_id == quota.id]
    if oid is not None:
        where.append(SoftwarePersonChange.oid == oid.lower())
    rows = db.scalars(
        select(SoftwarePersonChange)
        .where(*where)
        .order_by(SoftwarePersonChange.at.desc(), SoftwarePersonChange.id.desc())
        .offset(offset)
        .limit(HISTORY_PAGE)
    ).all()
    total = db.scalar(select(func.count()).select_from(SoftwarePersonChange).where(*where)) or 0
    return HistoryOut(
        total=total,
        items=[
            ChangeOut(
                id=row.id,
                oid=row.oid,
                name=row.name or row.upn or row.oid,
                at=row.at,
                kind=row.kind,
                source=row.source,
                detail=row.detail,
                by_oid=row.by_oid,
                by_name=row.by_name,
                pending=row.pending,
                confirmed_at=row.confirmed_at,
                confirmed_by_oid=row.confirmed_by_oid,
                confirmed_by_name=row.confirmed_by_name,
            )
            for row in rows
        ],
    )
