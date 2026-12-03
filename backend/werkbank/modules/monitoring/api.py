"""API des Bereichs IT-Monitoring."""

from datetime import datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.admin_settings import client_ip
from werkbank.core.app_settings import NETBOX_KEY, get_setting
from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.models import Job, JobStatus
from werkbank.core.people import oid_of, user_oids
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.monitoring.compare import PROBLEMS
from werkbank.modules.monitoring.dns_check import (
    DNS_CHECK,
    DNS_CHECK_INTERVAL,
    KEEP_RUNS_DAYS,
    accepted_keys,
    accepted_rows,
    fingerprint,
    latest_ok_runs,
    new_problem_keys,
)
from werkbank.modules.monitoring.models import MonDnsAccepted, MonDnsRow, MonDnsRun
from werkbank.worker.jobs import enqueue

router = APIRouter(prefix="/api/monitoring")
MODULE = "monitoring"

MonitoringUser = Annotated[CurrentUser, Depends(require_roles(Role.MONITORING_READER))]
AdminUser = Annotated[CurrentUser, Depends(require_roles(Role.WERKBANK_ADMIN))]


class RunOut(BaseModel):
    id: int
    started_at: datetime
    finished_at: datetime | None
    status: str
    error: str | None
    zones: int
    records: int
    queries: int
    counts: dict[str, int]
    delegations: list[str]
    skipped_types: dict[str, int]


class RowOut(BaseModel):
    key: str
    fqdn: str
    type: str
    zone: str
    status: str
    # Seit dem vorletzten Lauf als Problem hinzugekommen
    new: bool
    netbox: list[str]
    inactive: list[str]
    public: list[str]
    missing: list[str]
    extra: list[str]
    notes: list[str]
    netbox_url: str | None
    # „Bewusst so lassen“ (nur bei Problemen, solange sich Status und Werte nicht ändern)
    accepted: bool = False
    accepted_reason: str = ""
    accepted_by: str = ""
    accepted_by_oid: str | None = None
    accepted_at: datetime | None = None


class HistoryOut(BaseModel):
    started_at: datetime
    status: str
    counts: dict[str, int]


class DnsOut(BaseModel):
    # In der Verwaltung eingerichtet und eingeschaltet
    enabled: bool
    interval_hours: int
    # Letzter Lauf, auch wenn er fehlgeschlagen ist
    last_run: RunOut | None
    # Letzter erfolgreicher Lauf, aus dem die Zeilen stammen
    result_run: RunOut | None
    next_run_at: datetime | None
    rows: list[RowOut]
    history: list[HistoryOut]


def _strings(value: Any) -> list[str]:
    return [str(item) for item in value] if isinstance(value, list) else []


def _run_out(run: MonDnsRun) -> RunOut:
    details = run.details if isinstance(run.details, dict) else {}
    skipped = details.get("skipped_types")
    return RunOut(
        id=run.id,
        started_at=run.started_at,
        finished_at=run.finished_at,
        status=run.status,
        error=run.error,
        zones=run.zones,
        records=run.records,
        queries=run.queries,
        counts={str(k): int(v) for k, v in (run.counts or {}).items()},
        delegations=_strings(details.get("delegations")),
        skipped_types=(
            {str(k): int(v) for k, v in skipped.items()} if isinstance(skipped, dict) else {}
        ),
    )


def _enabled(db: Session) -> bool:
    stored = get_setting(db, NETBOX_KEY)
    return isinstance(stored, dict) and stored.get("enabled") is True


def _next_run(db: Session) -> datetime | None:
    return db.scalar(
        select(Job.scheduled_at)
        .where(Job.type == DNS_CHECK, Job.status == JobStatus.PLANNED)
        .order_by(Job.scheduled_at)
        .limit(1)
    )


@router.get("/dns")
def dns_overview(user: MonitoringUser, db: DbDep) -> DnsOut:
    """Ergebnis des letzten DNS-Abgleichs mit NetBox und der Verlauf der letzten 90 Tage."""
    last = db.scalars(select(MonDnsRun).order_by(MonDnsRun.id.desc()).limit(1)).first()
    ok_runs = latest_ok_runs(db, 1)
    result = ok_runs[0] if ok_runs else None
    _, new_keys = new_problem_keys(db)
    rows: list[RowOut] = []
    if result is not None:
        stored = list(
            db.scalars(
                select(MonDnsRow)
                .where(MonDnsRow.run_id == result.id)
                .order_by(MonDnsRow.zone, MonDnsRow.fqdn, MonDnsRow.type)
            )
        )
        kept = accepted_rows(db, stored)
        oids = user_oids(db, [item.accepted_by_id for item in kept.values()])
        for row in stored:
            data = row.data if isinstance(row.data, dict) else {}
            url = data.get("netbox_url")
            decision = kept.get(row.key)
            rows.append(
                RowOut(
                    key=row.key,
                    fqdn=row.fqdn,
                    type=row.type,
                    zone=row.zone,
                    status=row.status,
                    new=row.key in new_keys,
                    netbox=_strings(data.get("netbox")),
                    inactive=_strings(data.get("inactive")),
                    public=_strings(data.get("public")),
                    missing=_strings(data.get("missing")),
                    extra=_strings(data.get("extra")),
                    notes=_strings(data.get("notes")),
                    netbox_url=url if isinstance(url, str) and url.startswith("https://") else None,
                    accepted=decision is not None,
                    accepted_reason=decision.reason if decision else "",
                    accepted_by=decision.accepted_by if decision else "",
                    accepted_by_oid=oid_of(oids, decision.accepted_by_id) if decision else None,
                    accepted_at=decision.accepted_at if decision else None,
                )
            )
    since = now_utc() - timedelta(days=KEEP_RUNS_DAYS)
    history = [
        HistoryOut(
            started_at=run.started_at,
            status=run.status,
            counts={str(k): int(v) for k, v in (run.counts or {}).items()},
        )
        for run in db.scalars(
            select(MonDnsRun).where(MonDnsRun.started_at >= since).order_by(MonDnsRun.started_at)
        )
    ]
    return DnsOut(
        enabled=_enabled(db),
        interval_hours=int(DNS_CHECK_INTERVAL.total_seconds() // 3600),
        last_run=_run_out(last) if last else None,
        result_run=_run_out(result) if result else None,
        next_run_at=_next_run(db),
        rows=rows,
        history=history,
    )


class DnsSummaryOut(BaseModel):
    """Kennzahlen für die Startseite von IT-Monitoring."""

    enabled: bool
    last_run_at: datetime | None
    last_status: str | None
    result_at: datetime | None
    deviations: int
    next_run_at: datetime | None


@router.get("/dns/summary")
def dns_summary(user: MonitoringUser, db: DbDep) -> DnsSummaryOut:
    """Abweichungen (alle Zeilen außer „in Ordnung“) und Zeit des letzten Abgleichs."""
    last = db.scalars(select(MonDnsRun).order_by(MonDnsRun.id.desc()).limit(1)).first()
    ok_runs = latest_ok_runs(db, 1)
    result = ok_runs[0] if ok_runs else None
    counts = result.counts if result is not None and isinstance(result.counts, dict) else {}
    return DnsSummaryOut(
        enabled=_enabled(db),
        last_run_at=last.started_at if last else None,
        last_status=last.status if last else None,
        result_at=result.finished_at or result.started_at if result else None,
        deviations=max(
            sum(int(v) for k, v in counts.items() if k != "ok" and isinstance(v, int))
            - (len(accepted_keys(db, result.id)) if result is not None else 0),
            0,
        ),
        next_run_at=_next_run(db),
    )


class RunNowOut(BaseModel):
    scheduled_at: datetime


@router.post("/dns/run")
def run_now(request: Request, user: AdminUser, db: DbDep) -> RunNowOut:
    """Zieht den nächsten Abgleich vor (Admins mit Monitoring-Lesen). Läuft schon einer,
    bleibt es dabei."""
    if not user.has_any_role(Role.MONITORING_READER):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")
    now = now_utc()
    planned = db.scalars(
        select(Job)
        .where(Job.type == DNS_CHECK, Job.status == JobStatus.PLANNED)
        .order_by(Job.scheduled_at)
        .limit(1)
    ).first()
    if planned is None:
        planned = enqueue(db, DNS_CHECK, scheduled_at=now)
    elif planned.scheduled_at > now:
        planned.scheduled_at = now
    write_audit(
        db,
        module=MODULE,
        action="dns.abgleich_angestossen",
        user_id=user.user_id,
        object_type="auftrag",
        object_id=DNS_CHECK,
        ip=client_ip(request),
    )
    db.commit()
    return RunNowOut(scheduled_at=planned.scheduled_at)


class AcceptIn(BaseModel):
    key: str = Field(min_length=1, max_length=300)
    reason: str = Field(min_length=1, max_length=300)

    @field_validator("reason")
    @classmethod
    def plain(cls, value: str) -> str:
        value = _one_line(value)
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value


class KeyIn(BaseModel):
    key: str = Field(min_length=1, max_length=300)


def _one_line(value: str) -> str:
    """Zeilenumbrüche und Steuerzeichen raus, Leerraum zusammenfassen."""
    return " ".join("".join(char if char.isprintable() else " " for char in value).split())


def _admin_reader(user: CurrentUser) -> None:
    if not user.has_any_role(Role.MONITORING_READER):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")


def _current_row(db: Session, key: str) -> MonDnsRow:
    ok_runs = latest_ok_runs(db, 1)
    row = (
        db.scalars(
            select(MonDnsRow).where(MonDnsRow.run_id == ok_runs[0].id, MonDnsRow.key == key)
        ).first()
        if ok_runs
        else None
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Diesen Eintrag gibt es im Abgleich nicht.")
    return row


@router.post("/dns/accept")
def accept_row(request: Request, body: AcceptIn, user: AdminUser, db: DbDep) -> dict[str, bool]:
    """Abweichung bewusst so lassen (Admins mit Monitoring-Lesen), mit Pflichtgrund."""
    _admin_reader(user)
    row = _current_row(db, body.key)
    if row.status not in PROBLEMS:
        raise HTTPException(status_code=422, detail="Der Eintrag ist in Ordnung.")
    stamp = fingerprint(row.status, row.data)
    stored = db.get(MonDnsAccepted, row.key)
    if stored is not None and stored.fingerprint == stamp:
        raise HTTPException(status_code=409, detail="Der Eintrag ist schon bewusst so gelassen.")
    if stored is None:
        stored = MonDnsAccepted(key=row.key)
        db.add(stored)
    stored.fingerprint = stamp
    stored.reason = body.reason
    stored.accepted_by = user.display_name
    stored.accepted_by_id = user.user_id
    stored.accepted_at = now_utc()
    write_audit(
        db,
        module=MODULE,
        action="dns.abweichung_gelassen",
        user_id=user.user_id,
        object_type="dns_eintrag",
        object_id=row.key,
        ip=client_ip(request),
    )
    db.commit()
    return {"accepted": True}


@router.post("/dns/reopen")
def reopen_row(request: Request, body: KeyIn, user: AdminUser, db: DbDep) -> dict[str, bool]:
    """„Bewusst so lassen“ zurücknehmen: der Eintrag zählt wieder als Abweichung."""
    _admin_reader(user)
    stored = db.get(MonDnsAccepted, body.key)
    if stored is None:
        raise HTTPException(status_code=404, detail="Der Eintrag ist nicht bewusst so gelassen.")
    db.delete(stored)
    write_audit(
        db,
        module=MODULE,
        action="dns.abweichung_wieder_offen",
        user_id=user.user_id,
        object_type="dns_eintrag",
        object_id=body.key,
        ip=client_ip(request),
    )
    db.commit()
    return {"accepted": False}
