"""API des DNS-Abgleichs der Zonen im IT-Bestand (Netz): Ergebnis, Verlauf, Entscheidungen."""

from datetime import datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.admin_settings import client_ip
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
    stored_config,
)
from werkbank.modules.monitoring.models import MonDnsAccepted, MonDnsRow, MonDnsRun
from werkbank.worker.jobs import enqueue

router = APIRouter(prefix="/api/netz/abgleich")
MODULE = "netz"

Reader = Annotated[CurrentUser, Depends(require_roles(Role.NETZ_READER, Role.NETZ_EDITOR))]
Editor = Annotated[CurrentUser, Depends(require_roles(Role.NETZ_EDITOR))]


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
    # Soll aus der Werkbank (aktive bzw. nicht aktive Einträge)
    expected: list[str]
    inactive: list[str]
    public: list[str]
    missing: list[str]
    extra: list[str]
    notes: list[str]
    # Zone und erster Eintrag in der Werkbank
    link: str | None
    # „oeffentlich“ (Resolver) oder „intern“ (DNS-Server aus der Verwaltung)
    source: str = "oeffentlich"
    # Intern mit zwei Servern: abweichende Antwort des zweiten
    second: list[str] | None = None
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
    return stored_config(db).get("enabled") is True


def _next_run(db: Session) -> datetime | None:
    return db.scalar(
        select(Job.scheduled_at)
        .where(Job.type == DNS_CHECK, Job.status == JobStatus.PLANNED)
        .order_by(Job.scheduled_at)
        .limit(1)
    )


@router.get("")
def dns_overview(user: Reader, db: DbDep) -> DnsOut:
    """Ergebnis des letzten DNS-Abgleichs und der Verlauf der letzten 90 Tage."""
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
                    expected=_strings(data.get("netbox")),
                    inactive=_strings(data.get("inactive")),
                    public=_strings(data.get("public")),
                    missing=_strings(data.get("missing")),
                    extra=_strings(data.get("extra")),
                    notes=_strings(data.get("notes")),
                    link=url if isinstance(url, str) and url.startswith("/bestand/") else None,
                    source="intern" if data.get("source") == "intern" else "oeffentlich",
                    second=_strings(data.get("second")) if data.get("second") is not None else None,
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
    """Kennzahlen für die Übersicht der Zonen."""

    enabled: bool
    last_run_at: datetime | None
    last_status: str | None
    result_at: datetime | None
    deviations: int
    next_run_at: datetime | None


@router.get("/summary")
def dns_summary(user: Reader, db: DbDep) -> DnsSummaryOut:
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


@router.post("/run")
def run_now(request: Request, user: Editor, db: DbDep) -> RunNowOut:
    """Zieht den nächsten Abgleich vor (Netz pflegen). Läuft schon einer, bleibt es dabei."""
    if not _enabled(db):
        raise HTTPException(status_code=409, detail="Der Abgleich ist ausgeschaltet.")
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
        action="abgleich.abgleich_angestossen",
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


@router.post("/accept")
def accept_row(request: Request, body: AcceptIn, user: Editor, db: DbDep) -> dict[str, bool]:
    """Abweichung bewusst so lassen (Netz pflegen), mit Pflichtgrund."""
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
        action="abgleich.abweichung_gelassen",
        user_id=user.user_id,
        object_type="dns_eintrag",
        object_id=row.key,
        ip=client_ip(request),
        details={"grund": body.reason},
    )
    db.commit()
    return {"accepted": True}


@router.post("/reopen")
def reopen_row(request: Request, body: KeyIn, user: Editor, db: DbDep) -> dict[str, bool]:
    """„Bewusst so lassen“ zurücknehmen: der Eintrag zählt wieder als Abweichung."""
    stored = db.get(MonDnsAccepted, body.key)
    if stored is None:
        raise HTTPException(status_code=404, detail="Der Eintrag ist nicht bewusst so gelassen.")
    db.delete(stored)
    write_audit(
        db,
        module=MODULE,
        action="abgleich.abweichung_wieder_offen",
        user_id=user.user_id,
        object_type="dns_eintrag",
        object_id=body.key,
        ip=client_ip(request),
    )
    db.commit()
    return {"accepted": False}


class AdoptOut(BaseModel):
    # Einträge danach (aktiv) bzw. auf „nicht aktiv“ gesetzt
    added: int
    removed: int
    deactivated: int


@router.post("/adopt")
def adopt_public(request: Request, body: KeyIn, user: Editor, db: DbDep) -> AdoptOut:
    """Öffentlichen Stand als Soll übernehmen: Die Werte aus dem DNS ersetzen die aktiven
    Einträge mit diesem Namen und Typ. Fehlt der Eintrag öffentlich, werden sie „nicht aktiv“.
    Danach wird der nächste Abgleich vorgezogen."""
    from werkbank.modules.network.models import NetRecord, NetZone
    from werkbank.modules.network.service import (
        absolute_value,
        record_problem,
        relative_record_name,
    )

    row = _current_row(db, body.key)
    if row.status not in ("abweichend", "fehlt"):
        raise HTTPException(status_code=422, detail="Hier gibt es nichts zu übernehmen.")
    zone = db.scalars(select(NetZone).where(NetZone.name == row.zone).with_for_update()).first()
    name = relative_record_name(row.fqdn, row.zone) if zone is not None else None
    if zone is None or name is None:
        raise HTTPException(status_code=404, detail="Die Zone gibt es in der Werkbank nicht mehr.")
    data = row.data if isinstance(row.data, dict) else {}
    public = [str(value) for value in data.get("public") or [] if str(value).strip()]
    mine = [
        record
        for record in db.scalars(
            select(NetRecord).where(NetRecord.zone_id == zone.id, NetRecord.type == row.type)
        )
        if record.name.lower() == name
    ]
    before = [record.value[:200] for record in mine if record.active][:20]
    added = removed = deactivated = 0
    if not public:
        for record in mine:
            if record.active:
                record.active = False
                record.updated_by = user.display_name[:200]
                record.updated_by_id = user.user_id
                deactivated += 1
    else:
        ttl = next((record.ttl for record in mine if record.ttl is not None), None)
        wanted = [absolute_value(row.type, value) for value in public]
        for value in wanted:
            # Öffentliche Antworten sind fremde Daten: dieselbe Prüfung wie bei der Eingabe
            problem = record_problem(name, row.type, value, ttl, zone.name)
            if problem:
                raise HTTPException(
                    status_code=422,
                    detail=f"Der öffentliche Wert lässt sich nicht übernehmen: {problem}",
                )
        keep = {" ".join(value.split()) for value in wanted}
        present: set[str] = set()
        for record in mine:
            identity = " ".join(record.value.split())
            if identity in keep and record.active:
                present.add(identity)
                continue
            db.delete(record)
            removed += 1
        for value in wanted:
            identity = " ".join(value.split())
            if identity in present:
                continue
            present.add(identity)
            db.add(
                NetRecord(
                    zone_id=zone.id,
                    name=name,
                    type=row.type,
                    value=value,
                    ttl=ttl,
                    active=True,
                    checked=True,
                    updated_by=user.display_name[:200],
                    updated_by_id=user.user_id,
                )
            )
            added += 1
    write_audit(
        db,
        module=MODULE,
        action="abgleich.oeffentlich_uebernommen",
        user_id=user.user_id,
        object_type="dns_eintrag",
        object_id=row.key,
        ip=client_ip(request),
        details={
            "neu": added,
            "entfernt": removed,
            "nicht_aktiv": deactivated,
            "vorher": before,
            "nachher": [value[:200] for value in public][:20],
        },
    )
    _pull_forward(db)
    db.commit()
    return AdoptOut(added=added, removed=removed, deactivated=deactivated)


def _pull_forward(db: Session) -> None:
    """Nächsten Abgleich jetzt einplanen (wenn er eingeschaltet ist)."""
    if not _enabled(db):
        return
    now = now_utc()
    planned = db.scalars(
        select(Job)
        .where(Job.type == DNS_CHECK, Job.status == JobStatus.PLANNED)
        .order_by(Job.scheduled_at)
        .limit(1)
    ).first()
    if planned is None:
        enqueue(db, DNS_CHECK, scheduled_at=now)
    elif planned.scheduled_at > now:
        planned.scheduled_at = now
