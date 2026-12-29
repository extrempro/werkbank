"""API des DNS-Abgleichs der Zonen im IT-Bestand (Netz): Ergebnis, Verlauf, Entscheidungen."""

import hashlib
import json
import re
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select, tuple_
from sqlalchemy.orm import Session

from werkbank.core.admin_settings import client_ip
from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, require_roles
from werkbank.core.locks import named_lock
from werkbank.core.models import Job, JobStatus
from werkbank.core.people import oid_of, user_oids
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.monitoring.compare import (
    ADOPTED,
    DIFF,
    MISSING,
    PROBLEMS,
    matched_values,
    suggested_ttl,
    value_matcher,
)
from werkbank.modules.monitoring.dns_check import (
    DECIDED_FOR,
    DNS_CHECK,
    DNS_CHECK_INTERVAL,
    KEEP_RUNS_DAYS,
    accepted_keys,
    accepted_rows,
    decided_at,
    fingerprint,
    latest_ok_runs,
    new_problem_keys,
    stored_config,
)
from werkbank.modules.monitoring.models import MonDnsAccepted, MonDnsRow, MonDnsRun
from werkbank.modules.network.models import NetRecord, NetZone
from werkbank.modules.network.service import absolute_value, record_problem, relative_record_name
from werkbank.modules.network.zonefile import TTL_MAX
from werkbank.worker.jobs import enqueue

router = APIRouter(prefix="/api/netz/abgleich")
MODULE = "netz"
# Einträge je Mehrfachaktion bzw. Export
MAX_BULK = 500
MAX_EXPORT = 20_000
# Mehr Zeichen fasst eine Zelle in Excel nicht
MAX_CELL = 32_767
# So viele Zeichen Werte nennt das Audit-Log je Mehrfachaktion, danach nur noch die Zahlen
MAX_AUDIT_VALUES = 100_000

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
    # Kein zuständiger Nameserver hat geantwortet: Alle TTLs sind geschätzt
    ttl_estimated: bool = False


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
    # TTL im DNS (gemessen) und in der Zone, nur wenn sie abweicht; dazu ein Vorschlag, weil
    # Resolver nur die Restzeit aus dem Cache melden
    public_ttl: int | None = None
    zone_ttl: int | None = None
    # Server, der die TTL genau nennt; None: geschätzt
    ttl_server: str | None = None
    suggested_ttl: int | None = None
    # Ziel, wenn der Name im DNS ein CNAME ist
    cname: str | None = None
    # Kennzeichen des angezeigten Stands; beim Übernehmen zurückgeschickt, damit niemand etwas
    # übernimmt, das er so nicht gesehen hat
    stamp: str = ""
    # Lässt sich der Stand aus dem DNS übernehmen? Wenn nicht, der Grund
    can_adopt: bool = False
    adopt_blocked: str | None = None
    # „Bewusst so lassen“ (nur bei Problemen, solange sich Status und Werte nicht ändern)
    accepted: bool = False
    accepted_reason: str = ""
    accepted_by: str = ""
    accepted_by_oid: str | None = None
    accepted_at: datetime | None = None


class AdoptOut(BaseModel):
    # Einträge neu (oder wieder aktiv), entfernt bzw. auf „nicht aktiv“ gesetzt
    added: int = 0
    removed: int = 0
    deactivated: int = 0
    # Einträge, bei denen „Im Abgleich prüfen“ wieder eingeschaltet wurde
    rechecked: int = 0
    # Neue TTL, wenn sie sich geändert hat
    ttl: int | None = None
    # Ziel des CNAME, der dafür in die Zone kam
    cname: str | None = None
    # Der nächste Abgleich ist vorgezogen (nein, wenn er ausgeschaltet ist)
    recheck: bool = False


class DecidedOut(BaseModel):
    """Ein in den letzten 24 Stunden entschiedener Eintrag."""

    key: str
    fqdn: str
    type: str
    # „uebernommen“ oder „gelassen“
    kind: str
    # Bei „uebernommen“: „wartet“ (noch nicht geprüft), „stimmt“ oder „weicht_ab“
    state: str | None = None
    # Bei „uebernommen“: was sich geändert hat; bei „gelassen“ der Grund
    result: AdoptOut | None = None
    reason: str = ""
    by: str
    by_oid: str | None
    at: datetime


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
    decided: list[DecidedOut]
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
        ttl_estimated=details.get("ttl_estimated") is True,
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


def _row_out(
    row: MonDnsRow, *, new: bool, decision: MonDnsAccepted | None, oids: dict[uuid.UUID, str]
) -> RowOut:
    data = row.data if isinstance(row.data, dict) else {}
    url = data.get("netbox_url")
    open_diff = row.status in (DIFF, MISSING)
    blocked = _adopt_blocked(row) if open_diff else None
    difference = _ttl_difference(row)
    return RowOut(
        key=row.key,
        fqdn=row.fqdn,
        type=row.type,
        zone=row.zone,
        status=row.status,
        new=new,
        expected=_strings(data.get("netbox")),
        inactive=_strings(data.get("inactive")),
        public=_strings(data.get("public")),
        missing=_strings(data.get("missing")),
        extra=_strings(data.get("extra")),
        notes=_strings(data.get("notes")),
        link=url if isinstance(url, str) and url.startswith("/bestand/") else None,
        source="intern" if data.get("source") == "intern" else "oeffentlich",
        second=_strings(data.get("second")) if data.get("second") is not None else None,
        public_ttl=difference.measured if difference else None,
        zone_ttl=difference.own if difference else None,
        ttl_server=difference.server if difference else None,
        suggested_ttl=difference.suggested if difference else None,
        cname=data.get("cname"),
        stamp=_stamp(row),
        can_adopt=open_diff and blocked is None,
        adopt_blocked=blocked,
        accepted=decision is not None,
        accepted_reason=decision.reason if decision else "",
        accepted_by=decision.accepted_by if decision else "",
        accepted_by_oid=oid_of(oids, decision.accepted_by_id) if decision else None,
        accepted_at=decision.accepted_at if decision else None,
    )


def _account(value: Any) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(value))
    except ValueError:
        return None


def _decided(
    rows: list[MonDnsRow],
    kept: dict[str, MonDnsAccepted],
    oids: dict[uuid.UUID, str],
    since: datetime,
) -> list[DecidedOut]:
    """Entscheidungen seit `since`, neueste zuerst."""
    out: list[DecidedOut] = []
    for row in rows:
        at = decided_at(row)
        if at is not None and at >= since:
            entry = row.data["decided"]
            state = "stimmt"
            if row.status == ADOPTED:
                state = "wartet"
            elif row.status in PROBLEMS:
                state = "weicht_ab"
            out.append(
                DecidedOut(
                    key=row.key,
                    fqdn=row.fqdn,
                    type=row.type,
                    kind="uebernommen",
                    state=state,
                    result=AdoptOut.model_validate(entry.get("result") or {}),
                    by=str(entry.get("by") or ""),
                    by_oid=oid_of(oids, _account(entry.get("by_id"))),
                    at=at,
                )
            )
        decision = kept.get(row.key)
        if decision is not None and decision.accepted_at >= since:
            out.append(
                DecidedOut(
                    key=row.key,
                    fqdn=row.fqdn,
                    type=row.type,
                    kind="gelassen",
                    reason=decision.reason,
                    by=decision.accepted_by,
                    by_oid=oid_of(oids, decision.accepted_by_id),
                    at=decision.accepted_at,
                )
            )
    return sorted(out, key=lambda item: item.at, reverse=True)


def _history(db: Session) -> list[HistoryOut]:
    since = now_utc() - timedelta(days=KEEP_RUNS_DAYS)
    return [
        HistoryOut(
            started_at=run.started_at,
            status=run.status,
            counts={str(k): int(v) for k, v in (run.counts or {}).items()},
        )
        for run in db.scalars(
            select(MonDnsRun).where(MonDnsRun.started_at >= since).order_by(MonDnsRun.started_at)
        )
    ]


def _result_rows(db: Session, run: MonDnsRun) -> list[MonDnsRow]:
    return list(
        db.scalars(
            select(MonDnsRow)
            .where(MonDnsRow.run_id == run.id)
            .order_by(MonDnsRow.zone, MonDnsRow.fqdn, MonDnsRow.type)
        )
    )


@router.get("")
def dns_overview(user: Reader, db: DbDep) -> DnsOut:
    """Ergebnis des letzten DNS-Abgleichs, zuletzt Entschiedenes und der Verlauf (90 Tage)."""
    last = db.scalars(select(MonDnsRun).order_by(MonDnsRun.id.desc()).limit(1)).first()
    ok_runs = latest_ok_runs(db, 1)
    result = ok_runs[0] if ok_runs else None
    _, new_keys = new_problem_keys(db)
    stored = _result_rows(db, result) if result is not None else []
    kept = accepted_rows(db, stored)
    accounts = [item.accepted_by_id for item in kept.values()]
    accounts += [
        _account(row.data["decided"].get("by_id")) for row in stored if decided_at(row) is not None
    ]
    oids = user_oids(db, accounts)
    return DnsOut(
        enabled=_enabled(db),
        interval_hours=int(DNS_CHECK_INTERVAL.total_seconds() // 3600),
        last_run=_run_out(last) if last else None,
        result_run=_run_out(result) if result else None,
        next_run_at=_next_run(db),
        rows=[
            _row_out(row, new=row.key in new_keys, decision=kept.get(row.key), oids=oids)
            for row in stored
        ],
        decided=_decided(stored, kept, oids, now_utc() - DECIDED_FOR),
        history=_history(db),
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
            - (len(accepted_keys(db, result.id)) if result is not None else 0)
            - (_adopted_count(db, result.id) if result is not None else 0),
            0,
        ),
        next_run_at=_next_run(db),
    )


def _adopted_count(db: Session, run_id: int) -> int:
    """Schon übernommen und noch nicht neu geprüft: zählt nicht mehr als Abweichung."""
    return (
        db.scalar(
            select(func.count())
            .select_from(MonDnsRow)
            .where(MonDnsRow.run_id == run_id, MonDnsRow.status == ADOPTED)
        )
        or 0
    )


class RunNowOut(BaseModel):
    scheduled_at: datetime


@router.post("/run")
def run_now(request: Request, user: Editor, db: DbDep) -> RunNowOut:
    """Zieht den nächsten Abgleich vor (Netz pflegen). Läuft schon einer, bleibt es dabei."""
    if not _enabled(db):
        raise HTTPException(status_code=409, detail="Der Abgleich ist ausgeschaltet.")
    planned = _schedule_now(db)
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


class ReasonIn(BaseModel):
    reason: str = Field(min_length=1, max_length=300)

    @field_validator("reason")
    @classmethod
    def plain(cls, value: str) -> str:
        value = _one_line(value)
        if not value:
            raise ValueError("Darf nicht leer sein")
        return value


class KeyIn(BaseModel):
    # Ohne Steuerzeichen; die Datenbank nimmt kein NUL an
    key: str = Field(min_length=1, max_length=300, pattern=r"^[^\x00-\x1f]+$")


class SeenIn(KeyIn):
    # Kennzeichen des angezeigten Stands; eine Oberfläche von vor 0.420.0 schickt keins
    stamp: str | None = Field(default=None, max_length=64)


class AcceptIn(SeenIn, ReasonIn):
    pass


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


def _lock_row(db: Session, row: MonDnsRow) -> None:
    """Zeile sperren und neu lesen: Jemand könnte sie gerade entschieden haben, oder zwei neue
    Läufe haben sie inzwischen entfernt."""
    query = select(MonDnsRow).where(MonDnsRow.id == row.id).with_for_update()
    if db.scalars(query.execution_options(populate_existing=True)).first() is None:
        raise HTTPException(status_code=404, detail="Diesen Eintrag gibt es im Abgleich nicht.")


def _stamp(row: MonDnsRow) -> str:
    """Kennzeichen von Status, Werten und TTL. Bei geschätzter TTL zählt der Vorschlag, denn die
    Restzeit ist bei jedem Lauf eine andere."""
    difference = _ttl_difference(row)
    data = row.data if isinstance(row.data, dict) else {}
    content = [
        row.status,
        *(_strings(data.get(name)) for name in ("netbox", "inactive", "public", "second")),
        data.get("cname"),
        [difference.suggested, difference.own, difference.server is not None]
        if difference
        else None,
    ]
    return hashlib.sha256(json.dumps(content).encode()).hexdigest()[:32]


def _check_seen(row: MonDnsRow, stamp: str | None) -> None:
    if stamp is not None and stamp != _stamp(row):
        raise HTTPException(
            status_code=409,
            detail="Der Eintrag hat sich inzwischen geändert. Bitte sieh ihn dir noch einmal an.",
        )


def _accept(db: Session, user: CurrentUser, body: SeenIn, reason: str) -> MonDnsRow:
    row = _current_row(db, body.key)
    _lock_row(db, row)
    if row.status not in PROBLEMS:
        raise HTTPException(status_code=422, detail="Der Eintrag ist in Ordnung.")
    _check_seen(row, body.stamp)
    mark = fingerprint(row.status, row.data)
    stored = db.get(MonDnsAccepted, row.key, populate_existing=True)
    if stored is not None and stored.fingerprint == mark:
        raise HTTPException(status_code=409, detail="Der Eintrag ist schon bewusst so gelassen.")
    if stored is None:
        stored = MonDnsAccepted(key=row.key)
        db.add(stored)
    stored.fingerprint = mark
    stored.reason = reason
    stored.accepted_by = user.display_name
    stored.accepted_by_id = user.user_id
    stored.accepted_at = now_utc()
    return row


@router.post("/accept")
def accept_row(request: Request, body: AcceptIn, user: Editor, db: DbDep) -> dict[str, bool]:
    """Abweichung bewusst so lassen (Netz pflegen), mit Pflichtgrund."""
    row = _accept(db, user, body, body.reason)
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


class AdoptIn(SeenIn):
    # Neue TTL der Einträge, wenn sie nur geschätzt ist; ohne Angabe der Vorschlag
    ttl: int | None = Field(default=None, ge=0, le=TTL_MAX)


# Läufe vor 0.412.0 nennen die TTL nur in diesem Hinweis (compare.build_row)
TTL_NOTE = re.compile(r"TTL .* ([0-9]+) s, in der Zone ([0-9]+) s\.")


@dataclass(frozen=True)
class TtlDifference:
    measured: int
    own: int
    # Server, der die TTL genau nennt; None: aus der Restzeit geschätzt
    server: str | None = None

    @property
    def suggested(self) -> int:
        return self.measured if self.server is not None else suggested_ttl(self.measured)


def _ttl_difference(row: MonDnsRow) -> TtlDifference | None:
    """TTL im DNS und in der Zone, wenn sie abweicht."""
    data = row.data if isinstance(row.data, dict) else {}
    if row.status != DIFF:
        return None
    measured, own, server = data.get("public_ttl"), data.get("zone_ttl"), data.get("ttl_server")
    if isinstance(measured, int) and measured > TTL_MAX:
        return None
    if isinstance(measured, int) and isinstance(own, int):
        return TtlDifference(measured, own, server if isinstance(server, str) else None)
    if "public_ttl" in data:
        return None
    found = next((m for m in map(TTL_NOTE.fullmatch, _strings(data.get("notes"))) if m), None)
    if found is None or int(found[1]) > TTL_MAX:
        return None
    return TtlDifference(int(found[1]), int(found[2]))


def _adopt_blocked(row: MonDnsRow) -> str | None:
    """Warum sich bei dieser Abweichung nichts übernehmen lässt; None, wenn es geht."""
    data = row.data if isinstance(row.data, dict) else {}
    if row.status == MISSING or data.get("missing") or data.get("extra") or _ttl_difference(row):
        return None
    return (
        "Hier gibt es nichts zu übernehmen: Das Soll stimmt mit dem ersten DNS-Server überein, "
        "nur der zweite antwortet anders."
    )


def _as_in_dns(row: MonDnsRow, zone: NetZone, active: list[NetRecord]) -> bool:
    """Steht in der Zone schon genau, was übernommen werden soll (z. B. weil der CNAME gerade mit
    dem A-Eintrag kam)? Dann ändert das Übernehmen nichts und ist einfach erledigt."""
    public = _strings(row.data.get("public"))
    matches = value_matcher(row.type, zone.name, public)
    found = [set(matches(record.value)) for record in active]
    difference = _ttl_difference(row)
    ttls = {zone.default_ttl if record.ttl is None else record.ttl for record in active}
    return (
        all(found)
        and set().union(*found) == set(public)
        and (difference is None or ttls <= {difference.suggested})
    )


def _check_zone(row: MonDnsRow, zone: NetZone, checked: list[NetRecord]) -> None:
    """Steht in der Zone noch, was der letzte Lauf verglichen hat? Sonst ersetzte das Übernehmen
    Werte, die niemand im Vergleich gesehen hat."""
    active = [record for record in checked if record.active]
    idle = [record for record in checked if not record.active]
    same = sorted(record.value for record in active) == sorted(
        _strings(row.data.get("netbox"))
    ) and sorted(record.value for record in idle) == sorted(_strings(row.data.get("inactive")))
    difference = _ttl_difference(row)
    if same and difference is not None:
        # Wie im Abgleich: Es zählt der erste Eintrag, ohne eigene TTL die der Zone
        first = min(active or idle, key=lambda record: record.id, default=None)
        own = first.ttl if first is not None and first.ttl is not None else zone.default_ttl
        same = own == difference.own
    if not same and not _as_in_dns(row, zone, active):
        raise HTTPException(
            status_code=409,
            detail="Der Eintrag wurde seit dem letzten Abgleich in der Zone geändert. Wähl „Jetzt "
            "prüfen“ und entscheide danach.",
        )


def _adopt(db: Session, user: CurrentUser, body: AdoptIn) -> tuple[AdoptOut, dict[str, Any]]:
    """Übernimmt eine Zeile; liefert das Ergebnis und die Angaben für das Audit-Log."""
    row = _current_row(db, body.key)
    _lock_zones(db, [body.key])
    zone = db.scalars(select(NetZone).where(NetZone.name == row.zone)).first()
    # Erst nach der Sperre prüfen: Jemand könnte denselben Eintrag gerade übernommen haben
    _lock_row(db, row)
    if row.status not in (DIFF, MISSING):
        raise HTTPException(status_code=422, detail="Hier gibt es nichts zu übernehmen.")
    _check_seen(row, body.stamp)
    blocked = _adopt_blocked(row)
    if blocked:
        raise HTTPException(status_code=409, detail=blocked)
    name = relative_record_name(row.fqdn, row.zone) if zone is not None else None
    if zone is None or name is None:
        raise HTTPException(status_code=404, detail="Die Zone gibt es in der Werkbank nicht mehr.")
    public = _strings(row.data.get("public"))
    mine = _records_named(db, zone, name, row.type)
    _check_zone(row, zone, [record for record in mine if record.checked])
    before = [record.value[:200] for record in mine if record.active][:20]
    if public:
        result = _adopt_values(db, user, zone, name, row, mine, _wanted_ttl(row, body.ttl))
    else:
        result = _adopt_missing(db, user, zone, name, row, mine)
    _mark_adopted(db, user, row, zone, name, result)
    return result, {
        "neu": result.added,
        "entfernt": result.removed,
        "nicht_aktiv": result.deactivated,
        "pruefung_an": result.rechecked,
        "ttl": result.ttl,
        "cname": result.cname[:200] if result.cname else None,
        "vorher": before,
        "nachher": [value[:200] for value in public][:20],
    }


@router.post("/adopt")
def adopt_public(request: Request, body: AdoptIn, user: Editor, db: DbDep) -> AdoptOut:
    """Stand aus dem DNS als Soll übernehmen: Werte und TTL ersetzen die aktiven Einträge mit
    diesem Namen und Typ. Fehlt der Eintrag im DNS, werden sie „nicht aktiv“; steht dort ein
    CNAME, kommt er dafür in die Zone. Danach wird der nächste Abgleich vorgezogen."""
    result, details = _adopt(db, user, body)
    result.recheck = _enabled(db)
    write_audit(
        db,
        module=MODULE,
        action="abgleich.oeffentlich_uebernommen",
        user_id=user.user_id,
        object_type="dns_eintrag",
        object_id=body.key,
        ip=client_ip(request),
        details=details,
    )
    _pull_forward(db)
    db.commit()
    return result


# --- Mehrere auf einmal -----------------------------------------------------------------------


class AdoptItem(AdoptIn):
    stamp: str = Field(max_length=64)


class AcceptItem(SeenIn):
    stamp: str = Field(max_length=64)


class BulkAdoptIn(BaseModel):
    items: list[AdoptItem] = Field(min_length=1, max_length=MAX_BULK)


class BulkAcceptIn(ReasonIn):
    items: list[AcceptItem] = Field(min_length=1, max_length=MAX_BULK)


class SkippedOut(BaseModel):
    key: str
    reason: str


class BulkOut(BaseModel):
    done: list[str]
    # Was nicht ging, je Eintrag mit Grund; die übrigen gelten trotzdem
    skipped: list[SkippedOut]
    # Der nächste Abgleich ist vorgezogen
    recheck: bool = False


def _each[T: SeenIn](
    db: Session, items: list[T], act: Callable[[T], dict[str, Any]]
) -> tuple[BulkOut, list[dict[str, Any]]]:
    """Jeden Eintrag für sich ausführen: Einer, der nicht geht, hält die anderen nicht auf.
    Immer in derselben Reihenfolge, damit sich zwei Personen nicht gegenseitig sperren."""
    out = BulkOut(done=[], skipped=[])
    details: list[dict[str, Any]] = []
    unique = {item.key: item for item in items}
    for key in sorted(unique, key=lambda value: (value.split("|")[0].split(".")[::-1], value)):
        try:
            with db.begin_nested():
                entry = act(unique[key])
        except HTTPException as error:
            out.skipped.append(SkippedOut(key=key, reason=str(error.detail)))
            continue
        out.done.append(key)
        details.append({"eintrag": key, **entry})
    return out, details


def _lock_zones(db: Session, keys: list[str]) -> None:
    """Betroffene Zonen und ihre Einträge zu diesen Namen vorab sperren, damit niemand sie
    währenddessen ändert. Immer nach ID, wie die Mehrfachbearbeitung der Zone: So halten sich zwei
    Personen nicht gegenseitig auf."""
    runs = latest_ok_runs(db, 1)
    if not runs:
        return
    places = db.execute(
        select(MonDnsRow.zone, MonDnsRow.fqdn).where(
            MonDnsRow.run_id == runs[0].id, MonDnsRow.key.in_(keys)
        )
    ).all()
    query = select(NetZone).where(NetZone.name.in_({zone for zone, _ in places}))
    zones = db.scalars(
        query.order_by(NetZone.id).with_for_update().execution_options(populate_existing=True)
    ).all()
    wanted = [
        (zone.id, relative_record_name(fqdn, name))
        for zone in zones
        for name, fqdn in places
        if name == zone.name
    ]
    db.execute(
        select(NetRecord.id)
        .where(tuple_(NetRecord.zone_id, func.lower(NetRecord.name)).in_(wanted))
        .order_by(NetRecord.id)
        .with_for_update()
    )


def _shortened(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Angaben fürs Audit-Log: Werte nur bis zur Grenze, die Zahlen je Eintrag immer."""
    left = MAX_AUDIT_VALUES
    out = []
    for entry in entries:
        left -= sum(len(value) for name in ("vorher", "nachher") for value in entry[name])
        if left < 0:
            entry = {k: v for k, v in entry.items() if k not in ("vorher", "nachher")}
        out.append(entry)
    return out


def _audit_bulk(
    db: Session,
    request: Request,
    user: CurrentUser,
    action: str,
    out: BulkOut,
    details: dict[str, Any],
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=action,
        user_id=user.user_id,
        object_type="dns_eintrag",
        object_id="mehrere",
        ip=client_ip(request),
        details={"anzahl": len(out.done), "uebersprungen": len(out.skipped), **details},
    )


@router.post("/adopt/bulk")
def adopt_many(request: Request, body: BulkAdoptIn, user: Editor, db: DbDep) -> BulkOut:
    """Stand aus dem DNS für mehrere Einträge übernehmen (Netz pflegen)."""
    _lock_zones(db, [item.key for item in body.items])
    out, entries = _each(db, body.items, lambda item: _adopt(db, user, item)[1])
    entries = _shortened(entries)
    if out.done:
        out.recheck = _enabled(db)
        _audit_bulk(db, request, user, "abgleich.mehrere_uebernommen", out, {"eintraege": entries})
        _pull_forward(db)
    db.commit()
    return out


@router.post("/accept/bulk")
def accept_many(request: Request, body: BulkAcceptIn, user: Editor, db: DbDep) -> BulkOut:
    """Mehrere Abweichungen mit demselben Grund bewusst so lassen (Netz pflegen)."""

    def keep(item: SeenIn) -> dict[str, Any]:
        _accept(db, user, item, body.reason)
        return {}

    out, _ = _each(db, body.items, keep)
    if out.done:
        details = {"grund": body.reason, "eintraege": out.done}
        _audit_bulk(db, request, user, "abgleich.mehrere_gelassen", out, details)
    db.commit()
    return out


# --- Excel ------------------------------------------------------------------------------------


class ExportIn(BaseModel):
    # None: alle Zeilen des letzten Laufs
    keys: list[Annotated[str, Field(max_length=300)]] | None = Field(
        default=None, max_length=MAX_EXPORT
    )


STATE_NAMES = {
    "ok": "in Ordnung",
    DIFF: "abweichend",
    MISSING: "fehlt im DNS",
    "inaktiv": "nicht aktiv",
    "fehler": "nicht abfragbar",
    ADOPTED: "übernommen, wird geprüft",
}


def _cell(values: list[str], separator: str = "\n") -> str:
    text = separator.join(values)
    note = " … (gekürzt)"
    return text if len(text) <= MAX_CELL else text[: MAX_CELL - len(note)] + note


@router.post("/export")
def export_rows(request: Request, body: ExportIn, user: Reader, db: DbDep) -> Response:
    """Ergebnis des letzten Abgleichs als Excel-Datei, alle oder die gewählten Einträge."""
    ok_runs = latest_ok_runs(db, 1)
    stored = _result_rows(db, ok_runs[0]) if ok_runs else []
    if body.keys is not None:
        wanted = set(body.keys)
        stored = [row for row in stored if row.key in wanted]
    kept = accepted_rows(db, stored)
    rows: list[list[Cell]] = [
        [
            *("Zone", "Name", "Typ", "Stand", "In der Zone", "Im DNS", "TTL in der Zone"),
            *("TTL im DNS", "TTL genau", "Hinweise", "Bewusst so gelassen"),
        ]
    ]
    for row in stored:
        difference = _ttl_difference(row)
        exact = None if difference is None else "ja" if difference.server else "geschätzt"
        rows.append(
            [
                row.zone,
                row.fqdn,
                row.type,
                STATE_NAMES.get(row.status, row.status),
                _cell(_strings(row.data.get("netbox"))),
                _cell(_strings(row.data.get("public"))),
                difference.own if difference else None,
                difference.measured if difference else None,
                exact,
                _cell(_strings(row.data.get("notes")), " "),
                kept[row.key].reason if row.key in kept else None,
            ]
        )
    write_audit(
        db,
        module=MODULE,
        action="abgleich.exportiert",
        user_id=user.user_id,
        object_type="dns_eintrag",
        object_id="mehrere",
        ip=client_ip(request),
        details={"anzahl": len(stored)},
    )
    db.commit()
    return download([Sheet(name="DNS-Abgleich", rows=rows)], "dns-abgleich.xlsx")


def _records_named(db: Session, zone: NetZone, name: str, type_name: str) -> list[NetRecord]:
    query = select(NetRecord).where(
        NetRecord.zone_id == zone.id,
        NetRecord.type == type_name,
        func.lower(NetRecord.name) == name,
    )
    # Aktive zuerst: Steht ein Wert doppelt da, bleibt der aktive Eintrag
    query = query.order_by(NetRecord.active.desc(), NetRecord.id)
    # Neu lesen: Vor der Sperre könnte jemand die Einträge geändert haben
    return list(db.scalars(query.execution_options(populate_existing=True)))


def _touch(record: NetRecord, user: CurrentUser) -> None:
    record.updated_by = user.display_name[:200]
    record.updated_by_id = user.user_id


def _new_record(
    user: CurrentUser, zone: NetZone, name: str, type_name: str, value: str, ttl: int | None
) -> NetRecord:
    """Öffentliche Antworten sind fremde Daten: dieselbe Prüfung wie bei der Eingabe."""
    problem = record_problem(name, type_name, value, ttl, zone.name)
    if problem:
        raise HTTPException(
            status_code=422,
            detail=f"Der öffentliche Wert lässt sich nicht übernehmen: {problem}",
        )
    record = NetRecord(
        zone_id=zone.id,
        name=name,
        type=type_name,
        value=value,
        ttl=ttl,
        active=True,
        checked=True,
    )
    _touch(record, user)
    return record


def _wanted_ttl(row: MonDnsRow, ttl: int | None) -> int | None:
    """Die neue TTL, wenn sie abweicht; sonst None (die TTL bleibt, wie sie ist)."""
    difference = _ttl_difference(row)
    if difference is None:
        return None
    if ttl is None or difference.server is not None:
        # Genau bekannt: Nichts anderes würde im nächsten Abgleich stimmen
        return difference.suggested
    if ttl < difference.measured:
        raise HTTPException(
            status_code=422,
            detail=f"Gib eine TTL von mindestens {difference.measured} Sekunden an, sonst bleibt "
            "der Eintrag abweichend.",
        )
    return ttl


def _adopt_values(
    db: Session,
    user: CurrentUser,
    zone: NetZone,
    name: str,
    row: MonDnsRow,
    mine: list[NetRecord],
    new_ttl: int | None,
) -> AdoptOut:
    result = AdoptOut(ttl=new_ttl)
    ttl = new_ttl
    if ttl is None:
        ttl = next((record.ttl for record in mine if record.ttl is not None), None)
    public = list(dict.fromkeys(_strings(row.data.get("public"))))
    present: set[str] = set()
    matches = value_matcher(row.type, zone.name, public)
    for record in mine:
        matched = set(matches(record.value))
        if not matched or (not record.active and matched <= present):
            # Nicht aktive und nicht geprüfte Einträge standen nicht im Vergleich, sie bleiben
            if record.active and record.checked:
                db.delete(record)
                result.removed += 1
            continue
        present |= matched
        changed = False
        if not record.active:
            record.active = changed = True
            result.added += 1
        if not record.checked:
            # Ohne Prüfung zählt der Wert im Abgleich als fehlend und bliebe abweichend
            record.checked = changed = True
            result.rechecked += 1
        if new_ttl is not None and record.ttl != new_ttl:
            record.ttl = new_ttl
            changed = True
        if changed:
            _touch(record, user)
    for value in public:
        if value not in present:
            absolute = absolute_value(row.type, value)
            db.add(_new_record(user, zone, name, row.type, absolute, ttl))
            result.added += 1
    return result


def _adopt_missing(
    db: Session,
    user: CurrentUser,
    zone: NetZone,
    name: str,
    row: MonDnsRow,
    mine: list[NetRecord],
) -> AdoptOut:
    result = AdoptOut()
    target = row.data.get("cname")
    # An der Spitze der Zone ist kein CNAME erlaubt
    moves = isinstance(target, str) and bool(target) and name != "@"
    for record in mine:
        # Neben einem CNAME darf nichts stehen, auch nichts Ungeprüftes
        if record.active and (record.checked or moves):
            record.active = False
            _touch(record, user)
            result.deactivated += 1
    if not isinstance(target, str) or not moves:
        return result
    cnames = _records_named(db, zone, name, "CNAME")
    if any(record.active for record in cnames):
        # Schon eingetragen (z. B. mit A übernommen, jetzt AAAA); ein anderes Ziel zeigt der
        # Abgleich beim CNAME selbst
        return result
    value = absolute_value("CNAME", target)
    known = next(
        (r for r in cnames if matched_values("CNAME", zone.name, r.value, [value])),
        None,
    )
    if known is None:
        db.add(_new_record(user, zone, name, "CNAME", value, None))
    else:
        known.active = known.checked = True
        _touch(known, user)
    result.cname = value
    return result


def _mark_adopted(
    db: Session, user: CurrentUser, row: MonDnsRow, zone: NetZone, name: str, result: AdoptOut
) -> None:
    """Zeile bis zum nächsten Lauf als übernommen führen, mit dem Soll, das jetzt gilt."""
    db.flush()
    records = [r for r in _records_named(db, zone, name, row.type) if r.checked]
    now = now_utc().isoformat()
    row.status = ADOPTED
    row.data = {
        **row.data,
        "netbox": [record.value for record in records if record.active],
        "inactive": [record.value for record in records if not record.active],
        "missing": [],
        "extra": [],
        "notes": [],
        "public_ttl": None,
        "zone_ttl": None,
        "ttl_server": None,
        "adopted_at": now,
        "decided": {
            "at": now,
            "by": user.display_name,
            "by_id": str(user.user_id),
            "result": result.model_dump(),
        },
    }


def _pull_forward(db: Session) -> None:
    """Nächsten Abgleich jetzt einplanen (wenn er eingeschaltet ist)."""
    if _enabled(db):
        _schedule_now(db)


def _schedule_now(db: Session) -> Job:
    """Vorgezogener oder neuer Auftrag; nacheinander, damit nicht mehrere entstehen."""
    named_lock(db, "dns-abgleich-planen")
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
    return planned
