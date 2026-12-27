"""Security events: counters, Prometheus metrics and alarms for the admins.

- The web process counts refused requests (401, 403, 404 on the API, 413, 429) in memory and
  writes them in 5-minute buckets to ``security_counters`` (at most every few seconds).
- ``/metrics`` shows the counts of the last 15 minutes in the Prometheus text format, together
  with security-relevant entries of the audit log. Only with ``METRICS_TOKEN``.
- The notification job raises the kind ``kern.sicherheit`` for the admins when a threshold is
  reached. Messages name only the kind of event and the time, never persons or details.
"""

import hmac
import logging
import threading
import time
from collections.abc import Awaitable, Callable, Iterable
from datetime import datetime, timedelta
from typing import Annotated, Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from sqlalchemy import Select, and_, delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.middleware.base import BaseHTTPMiddleware

from werkbank import __version__
from werkbank.config import Settings
from werkbank.core.models import AuditLog, SecurityCounter
from werkbank.core.sessions import now_utc
from werkbank.db import get_session, get_sessionmaker

logger = logging.getLogger(__name__)

BERLIN = ZoneInfo("Europe/Berlin")
BUCKET = timedelta(minutes=5)
WINDOW = timedelta(minutes=15)
KEEP = timedelta(days=7)
FLUSH_SECONDS = 5.0

ALARM_KIND = "kern.sicherheit"
LOOKBACK = timedelta(hours=24)
RIGHTS_ACTIONS = (
    "berechtigungen.geaendert",
    "berechtigungen.profile_geaendert",
    "berechtigungen.person_aufgenommen",
    "berechtigungen.profil_angelegt",
    "berechtigungen.profil_geaendert",
    "berechtigungen.profil_geloescht",
)
ALARM_LINK = "/audit"

# Status codes worth counting; 404 only on the API (missing pages of the UI are normal)
_COUNTED = {401: "http_401", 403: "http_403", 413: "http_413", 429: "http_429"}
_API_PREFIXES = ("/api/", "/auth/", "/metrics")

# Audit actions shown as metrics (label → condition)
_AUDIT_KINDS: dict[str, Any] = {
    "anmeldung_abgelehnt": AuditLog.action == "anmeldung.abgelehnt",
    "anmeldung_erfolgreich": AuditLog.action == "anmeldung.erfolgreich",
    "rechte_geaendert": and_(
        AuditLog.action.startswith("berechtigungen."),
        AuditLog.action != "berechtigungen.exportiert",
    ),
    "export": AuditLog.action.contains("export"),
    "mehrfachaktion": AuditLog.action.contains("mehrfach"),
    "sitzungen_beendet": AuditLog.action.in_(["sitzungen.andere_beendet", "sitzung.beendet"]),
}


def bucket_of(moment: datetime) -> datetime:
    """Start of the 5-minute bucket of a moment."""
    seconds = int(BUCKET.total_seconds())
    stamp = int(moment.timestamp())
    return datetime.fromtimestamp(stamp - stamp % seconds, tz=moment.tzinfo)


def classify(path: str, status_code: int) -> str | None:
    """Counter kind for a response, or None if it is not counted."""
    if not path.startswith(_API_PREFIXES):
        return None
    if status_code == 404:
        return "http_404"
    return _COUNTED.get(status_code)


class CounterBuffer:
    """Counts in memory and hands out the counts for writing (thread-safe)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._counts: dict[tuple[datetime, str], int] = {}
        self._last_flush = time.monotonic()

    def record(self, kind: str, moment: datetime | None = None) -> None:
        key = (bucket_of(moment or now_utc()), kind)
        with self._lock:
            self._counts[key] = self._counts.get(key, 0) + 1

    def due(self) -> bool:
        with self._lock:
            return bool(self._counts) and time.monotonic() - self._last_flush >= FLUSH_SECONDS

    def take(self) -> dict[tuple[datetime, str], int]:
        with self._lock:
            counts, self._counts = self._counts, {}
            self._last_flush = time.monotonic()
            return counts

    def give_back(self, counts: dict[tuple[datetime, str], int]) -> None:
        with self._lock:
            for key, value in counts.items():
                self._counts[key] = self._counts.get(key, 0) + value


BUFFER = CounterBuffer()


def write_counts(db: Session, counts: dict[tuple[datetime, str], int]) -> None:
    """Adds counts to the buckets in the database."""
    for (bucket, kind), value in counts.items():
        stmt = insert(SecurityCounter).values(bucket=bucket, kind=kind, count=value)
        db.execute(
            stmt.on_conflict_do_update(
                index_elements=[SecurityCounter.bucket, SecurityCounter.kind],
                set_={"count": SecurityCounter.count + stmt.excluded.count},
            )
        )


def flush(buffer: CounterBuffer = BUFFER) -> None:
    """Writes the buffered counts. A failed write keeps them for the next try."""
    counts = buffer.take()
    if not counts:
        return
    try:
        with get_sessionmaker()() as db:
            write_counts(db, counts)
            db.commit()
    except Exception:
        logger.exception("Zähler für Sicherheitsereignisse nicht gespeichert")
        buffer.give_back(counts)


class SecurityCounterMiddleware(BaseHTTPMiddleware):
    """Counts refused requests. Sits outside rate limit, origin check and body limit."""

    async def dispatch(
        self, request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        response = await call_next(request)
        kind = classify(request.url.path, response.status_code)
        if kind:
            BUFFER.record(kind)
        if BUFFER.due():
            await run_in_threadpool(flush)
        return response


def counts_since(db: Session, since: datetime) -> dict[str, int]:
    """Refused requests per kind since a moment (whole buckets)."""
    rows = db.execute(
        select(SecurityCounter.kind, func.sum(SecurityCounter.count))
        .where(SecurityCounter.bucket >= bucket_of(since))
        .group_by(SecurityCounter.kind)
    )
    return {kind: int(total or 0) for kind, total in rows}


def audit_counts_since(db: Session, since: datetime, until: datetime) -> dict[str, int]:
    """Security-relevant audit entries per label since a moment."""
    out: dict[str, int] = {}
    for label, condition in _AUDIT_KINDS.items():
        query: Select[Any] = select(func.count(AuditLog.id)).where(
            and_(AuditLog.occurred_at >= since, AuditLog.occurred_at <= until, condition)
        )
        out[label] = int(db.scalar(query) or 0)
    return out


def purge(db: Session, now: datetime) -> None:
    db.execute(delete(SecurityCounter).where(SecurityCounter.bucket < now - KEEP))


# --- Metrics ------------------------------------------------------------------------------

HTTP_KINDS = ("http_401", "http_403", "http_404", "http_413", "http_429")


def render_metrics(db: Session, now: datetime) -> str:
    """Prometheus text format. Gauges over the last 15 minutes, no persons, no details."""
    since = now - WINDOW
    http = counts_since(db, since)
    audit = audit_counts_since(db, since, now)
    lines = [
        "# HELP werkbank_info Laufende Version der Werkbank.",
        "# TYPE werkbank_info gauge",
        f'werkbank_info{{version="{__version__}"}} 1',
        "# HELP werkbank_refused_requests_15m Abgewiesene Anfragen der letzten 15 Minuten.",
        "# TYPE werkbank_refused_requests_15m gauge",
    ]
    for kind in HTTP_KINDS:
        lines.append(f'werkbank_refused_requests_15m{{status="{kind[5:]}"}} {http.get(kind, 0)}')
    lines += [
        "# HELP werkbank_security_events_15m Sicherheitsrelevante Ereignisse im Audit-Log "
        "der letzten 15 Minuten.",
        "# TYPE werkbank_security_events_15m gauge",
    ]
    for label in _AUDIT_KINDS:
        lines.append(f'werkbank_security_events_15m{{kind="{label}"}} {audit.get(label, 0)}')
    return "\n".join(lines) + "\n"


router = APIRouter()


def _settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


@router.get("/metrics", include_in_schema=False)
def metrics(
    settings: Annotated[Settings, Depends(_settings)],
    db: Annotated[Session, Depends(get_session, scope="function")],
    authorization: Annotated[str | None, Header()] = None,
) -> Response:
    """Messwerte für das Monitoring. Ohne METRICS_TOKEN gibt es den Endpunkt nicht."""
    token = settings.metrics_token.strip()
    if not token:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    scheme, _, given = (authorization or "").strip().partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(
        given.strip().encode(), token.encode()
    ):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)
    flush()
    body = render_metrics(db, now_utc())
    return Response(
        body,
        media_type="text/plain; version=0.0.4; charset=utf-8",
        headers={"Cache-Control": "no-store"},
    )


# --- Alarm --------------------------------------------------------------------------------


def _first_admin_logins(
    db: Session, since: datetime, until: datetime
) -> list[tuple[int, datetime]]:
    """Admin logins in the window of persons without an earlier admin login (id, time)."""
    is_admin = AuditLog.details["admin"].as_boolean().is_(True)
    recent = list(
        db.execute(
            select(AuditLog.id, AuditLog.occurred_at, AuditLog.user_id).where(
                AuditLog.action == "anmeldung.erfolgreich",
                AuditLog.occurred_at >= since,
                AuditLog.occurred_at <= until,
                is_admin,
            )
        )
    )
    out = []
    for entry_id, occurred_at, user_id in recent:
        if user_id is None:
            continue
        before = db.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.action == "anmeldung.erfolgreich",
                AuditLog.user_id == user_id,
                AuditLog.id < entry_id,
                is_admin,
            )
        )
        if not before:
            out.append((entry_id, occurred_at))
    return out


def _hour_key(now: datetime) -> str:
    return now.strftime("%Y%m%d%H")


def _time(moment: datetime) -> str:
    return moment.astimezone(BERLIN).strftime("%H:%M")


def alarm_events(db: Session, settings: Settings, now: datetime) -> Iterable[Any]:
    """Notification source: thresholds over the last 15 minutes, at most once per hour."""
    from werkbank.core.notifications import Event  # avoid import cycle

    flush()
    purge(db, now)
    since = now - WINDOW
    events: list[Event] = []
    audit = audit_counts_since(db, since, now)
    http = counts_since(db, since)
    hour = _hour_key(now)
    failed = audit.get("anmeldung_abgelehnt", 0)
    if settings.security_alarm_failed_logins and failed >= settings.security_alarm_failed_logins:
        events.append(
            Event(
                ALARM_KIND,
                f"anmeldung:{hour}",
                f"Sicherheitshinweis: viele abgelehnte Anmeldungen ({_time(now)})",
                ALARM_LINK,
            )
        )
    denied = http.get("http_401", 0) + http.get("http_403", 0) + http.get("http_429", 0)
    if settings.security_alarm_denied and denied >= settings.security_alarm_denied:
        events.append(
            Event(
                ALARM_KIND,
                f"abgewiesen:{hour}",
                f"Sicherheitshinweis: viele abgewiesene Anfragen ({_time(now)})",
                ALARM_LINK,
            )
        )
    # Einzelne Ereignisse: 24 Stunden zurück, je Eintrag ein Schlüssel. So gehen sie auch nicht
    # verloren, wenn der Worker eine Weile stand; gemeldet wird jedes nur einmal.
    for entry_id, occurred_at in _first_admin_logins(db, now - LOOKBACK, now):
        events.append(
            Event(
                ALARM_KIND,
                f"admin:{entry_id}",
                f"Sicherheitshinweis: erste Anmeldung mit Admin-Rechten ({_time(occurred_at)})",
                ALARM_LINK,
            )
        )
    changed = db.execute(
        select(AuditLog.id, AuditLog.occurred_at).where(
            AuditLog.occurred_at >= now - LOOKBACK,
            AuditLog.occurred_at <= now,
            AuditLog.action.in_(RIGHTS_ACTIONS),
        )
    )
    for entry_id, occurred_at in changed:
        events.append(
            Event(
                ALARM_KIND,
                f"rechte:{entry_id}",
                f"Sicherheitshinweis: Rechte wurden geändert ({_time(occurred_at)})",
                ALARM_LINK,
            )
        )
    return events
