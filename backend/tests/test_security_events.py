import random
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core import security_events
from werkbank.core.models import AuditLog, SecurityCounter, User
from werkbank.core.notifications import KINDS
from werkbank.core.security_events import (
    ALARM_KIND,
    CounterBuffer,
    alarm_events,
    bucket_of,
    classify,
    counts_since,
    render_metrics,
    write_counts,
)
from werkbank.main import create_app

ORIGIN = "https://testserver"
TOKEN = "t" * 40


def make_client(token: str = TOKEN) -> TestClient:
    settings = Settings(public_url=ORIGIN, environment="test", metrics_token=token)
    return TestClient(create_app(settings), base_url=ORIGIN)


@pytest.mark.parametrize(
    ("path", "code", "expected"),
    [
        ("/api/tasks", 401, "http_401"),
        ("/api/audit", 403, "http_403"),
        ("/api/inventory/devices/9", 404, "http_404"),
        ("/api/x", 429, "http_429"),
        ("/api/x", 413, "http_413"),
        ("/auth/login", 403, "http_403"),
        ("/api/x", 200, None),
        ("/api/x", 400, None),
        ("/bestand/geraete/9", 404, None),
        ("/health", 403, None),
    ],
)
def test_classify(path: str, code: int, expected: str | None) -> None:
    assert classify(path, code) == expected


def test_bucket_of_five_minutes() -> None:
    moment = datetime(2026, 12, 13, 10, 7, 59, tzinfo=UTC)
    assert bucket_of(moment) == datetime(2026, 12, 13, 10, 5, tzinfo=UTC)


def test_buffer_take_and_give_back() -> None:
    buffer = CounterBuffer()
    moment = datetime(2026, 12, 13, 10, 7, tzinfo=UTC)
    buffer.record("http_403", moment)
    buffer.record("http_403", moment)
    counts = buffer.take()
    assert counts == {(bucket_of(moment), "http_403"): 2}
    assert buffer.take() == {}
    buffer.give_back(counts)
    assert buffer.take() == counts


def test_metrics_off_without_token() -> None:
    assert make_client("").get("/metrics").status_code == 404


def test_metrics_needs_token() -> None:
    client = make_client()
    assert client.get("/metrics").status_code == 401
    for value in ("Bearer falsch", TOKEN, f"Basic {TOKEN}", f"Bearer Bearer {TOKEN}"):
        assert client.get("/metrics", headers={"Authorization": value}).status_code == 401


def test_metrics_failures_are_counted() -> None:
    assert classify("/metrics", 401) == "http_401"


def test_short_token_stops_start() -> None:
    with pytest.raises(RuntimeError, match="METRICS_TOKEN"):
        Settings(public_url=ORIGIN, metrics_token="kurz").validate_for_startup()  # noqa: S106


def test_alarm_kind_only_for_admins() -> None:
    assert KINDS[ALARM_KIND].roles == ("Werkbank.Admin",)


def _moment() -> datetime:
    """Eigener Zeitpunkt je Test in der Zukunft: Das Audit-Log lässt sich nicht leeren."""
    base = datetime(2090, 1, 1, tzinfo=UTC)
    return base + timedelta(hours=random.randint(1, 500_000))  # noqa: S311


def _audit(db: Session, action: str, at: datetime, **values: Any) -> None:
    db.add(AuditLog(module="kern", action=action, occurred_at=at, **values))


@pytest.fixture
def clean(db_session: Session) -> Session:
    # Gezähltes aus anderen Tests nicht nachträglich hineinschreiben lassen
    security_events.BUFFER.take()
    db_session.execute(delete(SecurityCounter))
    db_session.commit()
    return db_session


@pytest.mark.db
def test_metrics_with_token(clean: Session) -> None:
    now = datetime.now(UTC)
    write_counts(clean, {(bucket_of(now), "http_403"): 3})
    write_counts(clean, {(bucket_of(now), "http_403"): 2})
    clean.commit()
    response = make_client().get("/metrics", headers={"Authorization": f"Bearer {TOKEN}"})
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/plain")
    assert response.headers["cache-control"] == "no-store"
    assert 'werkbank_refused_requests_15m{status="403"} 5' in response.text
    assert 'werkbank_security_events_15m{kind="anmeldung_abgelehnt"}' in response.text
    # Schema ohne Groß-/Kleinschreibung (RFC 7235)
    lower = make_client().get("/metrics", headers={"Authorization": f"bearer {TOKEN}"})
    assert lower.status_code == 200


@pytest.mark.db
def test_audit_events_in_metrics(clean: Session) -> None:
    now = _moment()
    _audit(clean, "anmeldung.abgelehnt", now - timedelta(minutes=1), result="abgelehnt")
    _audit(clean, "lizenzen.stellen_exportiert", now - timedelta(minutes=2))
    _audit(clean, "anmeldung.abgelehnt", now - timedelta(hours=1), result="abgelehnt")
    clean.commit()
    text = render_metrics(clean, now)
    assert 'kind="anmeldung_abgelehnt"} 1' in text
    assert 'kind="export"} 1' in text


@pytest.mark.db
def test_refused_requests_are_counted(clean: Session) -> None:
    client = make_client()
    for _ in range(3):
        assert client.get("/api/audit").status_code == 401
    security_events.flush()
    assert counts_since(clean, datetime.now(UTC) - timedelta(minutes=15))["http_401"] >= 3


@pytest.mark.db
def test_old_counts_are_not_in_metrics(clean: Session) -> None:
    now = datetime.now(UTC)
    write_counts(clean, {(bucket_of(now - timedelta(hours=1)), "http_403"): 7})
    clean.commit()
    assert 'status="403"} 0' in render_metrics(clean, now)


def _user(db: Session) -> User:
    user = User(entra_oid=str(uuid.uuid4()), display_name="Ina Beispiel")
    db.add(user)
    db.flush()
    return user


@pytest.mark.db
def test_alarm_for_failed_logins(clean: Session) -> None:
    settings = Settings(security_alarm_failed_logins=3, security_alarm_denied=0)
    now = _moment()
    for minute in range(3):
        _audit(clean, "anmeldung.abgelehnt", now - timedelta(minutes=minute), result="abgelehnt")
    clean.commit()
    events = list(alarm_events(clean, settings, now))
    assert [event.key.split(":")[0] for event in events] == ["anmeldung"]
    # Kein Name und keine Details im Text, nur Art und Uhrzeit
    assert events[0].title.startswith("Sicherheitshinweis: viele abgelehnte Anmeldungen (")
    assert events[0].link == "/audit"


@pytest.mark.db
def test_no_alarm_below_threshold(clean: Session) -> None:
    settings = Settings(security_alarm_failed_logins=3, security_alarm_denied=0)
    now = _moment()
    _audit(clean, "anmeldung.abgelehnt", now - timedelta(minutes=1), result="abgelehnt")
    clean.commit()
    assert list(alarm_events(clean, settings, now)) == []


@pytest.mark.db
def test_alarm_for_denied_requests(clean: Session) -> None:
    settings = Settings(security_alarm_denied=5)
    now = datetime.now(UTC)
    write_counts(clean, {(bucket_of(now), "http_403"): 5})
    clean.commit()
    keys = [event.key for event in alarm_events(clean, settings, now)]
    assert any(key.startswith("abgewiesen:") for key in keys)


@pytest.mark.db
def test_alarm_for_first_admin_login_only(clean: Session) -> None:
    settings = Settings(security_alarm_denied=0)
    user = _user(clean)
    now = _moment()
    _audit(
        clean,
        "anmeldung.erfolgreich",
        now - timedelta(minutes=5),
        user_id=user.id,
        details={"admin": True},
    )
    clean.commit()
    first = [e.key for e in alarm_events(clean, settings, now)]
    assert len([key for key in first if key.startswith("admin:")]) == 1
    _audit(
        clean,
        "anmeldung.erfolgreich",
        now - timedelta(minutes=1),
        user_id=user.id,
        details={"admin": True},
    )
    clean.commit()
    second = [e.key for e in alarm_events(clean, settings, now)]
    # Die zweite Anmeldung meldet sich nicht zusätzlich
    assert [key for key in second if key.startswith("admin:")] == [
        key for key in first if key.startswith("admin:")
    ]
    # Auch nach einer Pause des Workers (bis 24 Stunden) noch gemeldet, danach nicht mehr
    late = [e.key for e in alarm_events(clean, settings, now + timedelta(hours=5))]
    assert len([key for key in late if key.startswith("admin:")]) == 1
    later = [e.key for e in alarm_events(clean, settings, now + timedelta(hours=25))]
    assert not any(key.startswith("admin:") for key in later)


@pytest.mark.db
def test_no_alarm_for_admin_with_earlier_admin_login(clean: Session) -> None:
    settings = Settings(security_alarm_denied=0)
    user = _user(clean)
    now = _moment()
    _audit(
        clean,
        "anmeldung.erfolgreich",
        now - timedelta(days=3),
        user_id=user.id,
        details={"admin": True},
    )
    _audit(
        clean,
        "anmeldung.erfolgreich",
        now - timedelta(minutes=1),
        user_id=user.id,
        details={"admin": True},
    )
    _audit(
        clean,
        "anmeldung.erfolgreich",
        now - timedelta(minutes=1),
        user_id=_user(clean).id,
        details={"admin": False},
    )
    clean.commit()
    assert list(alarm_events(clean, settings, now)) == []


@pytest.mark.db
@pytest.mark.parametrize(
    "action",
    [
        "berechtigungen.geaendert",
        "berechtigungen.person_aufgenommen",
        "berechtigungen.profil_angelegt",
        "berechtigungen.profil_geloescht",
    ],
)
def test_alarm_for_changed_rights(clean: Session, action: str) -> None:
    settings = Settings(security_alarm_denied=0)
    now = _moment()
    _audit(clean, action, now - timedelta(minutes=2))
    _audit(clean, "berechtigungen.exportiert", now - timedelta(minutes=2))
    clean.commit()
    keys = [e.key for e in alarm_events(clean, settings, now)]
    assert [key.split(":")[0] for key in keys] == ["rechte"]
