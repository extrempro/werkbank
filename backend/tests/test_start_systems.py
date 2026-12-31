"""Stand der Systeme (`/api/start/systems`): nur mit Recht und nur aus den eigenen Bereichen."""

from collections.abc import Iterator
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from tests.test_auth import client_for as open_client
from tests.test_auth import make_app
from tests.test_m365_api import client_for
from tests.test_monitoring_areas import HT, IT, area, grant, user_client
from tests.test_monitoring_areas import db as zabbix_db  # noqa: F401 - Fixture
from tests.test_netbird import db as netbird_db  # noqa: F401 - Fixture
from tests.test_netbird_areas import IT as NB_IT
from tests.test_netbird_areas import area as nb_area
from tests.test_netbird_areas import db as nb_areas_db  # noqa: F401 - Fixture
from tests.test_netbird_areas import grant as nb_grant
from tests.test_netbird_areas import person, setup
from werkbank.core.app_settings import NETZ_DNS_KEY, ZABBIX_KEY, set_setting
from werkbank.core.sessions import now_utc
from werkbank.core.tasks import ENTRIES_MAX, TaskEntry, first_entries
from werkbank.modules.m365_config.models import CfgSetting, CfgSnapshot
from werkbank.modules.monitoring.models import MonDnsRun
from werkbank.modules.monitoring.netbird.models import NbState
from werkbank.modules.monitoring.zabbix.collector import TASK_FAST
from werkbank.modules.monitoring.zabbix.models import ZbxRun
from werkbank.modules.tenant.models import TenantServiceHealth, TenantServiceIssue

URL = "/api/start/systems"
COLLECTOR = {
    "entra_tenant_id": "00000000-0000-0000-0000-00000000aaaa",
    "collector_client_id": "00000000-0000-0000-0000-00000000cccc",
    "tenant_health_enabled": True,
}


def systems(client: TestClient) -> dict[str, dict[str, Any]]:
    response = client.get(URL)
    assert response.status_code == 200
    return {item["name"]: item for item in response.json()["systems"]}


def test_first_entries_due_first_and_capped() -> None:
    today = now_utc().date()
    rows = [
        TaskEntry(f"{n}", "/", due=today + timedelta(days=n) if n % 2 else None) for n in (4, 3, 1)
    ]
    assert [row.title for row in first_entries(rows)] == ["1", "3", "4"]
    assert len(first_entries([TaskEntry("x", "/")] * (ENTRIES_MAX + 5))) == ENTRIES_MAX


# --- Microsoft 365 ---


def issue(
    issue_id: str, service: str, kind: str, start: datetime, **extra: Any
) -> TenantServiceIssue:
    values: dict[str, Any] = {"status": "serviceDegradation", "resolved": False, **extra}
    return TenantServiceIssue(
        issue_id=issue_id,
        service_id=service,
        service_name=service,
        title=f"Titel {issue_id}",
        classification=kind,
        start_at=start,
        **values,
    )


@pytest.fixture
def tenant_db(migrated_db: None, db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        # CfgSetting vor CfgSnapshot: Reste anderer Tests (Versionen, Änderungen) hängen an beiden
        # und gehen nur mit der Einstellung weg.
        for table in (TenantServiceIssue, TenantServiceHealth, CfgSetting, CfgSnapshot):
            db_session.execute(delete(table))
        db_session.commit()

    clean()
    db_session.add(
        TenantServiceHealth(
            service_id="Exchange", service_name="Exchange", status="x", fetched_at=now_utc()
        )
    )
    db_session.commit()
    yield db_session
    db_session.rollback()
    clean()


NAME = "Microsoft-365-Dienste"


@pytest.mark.db
def test_outage_only_for_running_incidents_and_with_right(tenant_db: Session) -> None:
    now = now_utc()
    reader = client_for(["Tenant.Reader"], "start-tenant", **COLLECTOR)
    assert systems(reader)[NAME]["state"] == "ok"
    tenant_db.add_all(
        [
            issue("EX1", "Exchange", "advisory", now),
            issue("EX2", "Exchange", "incident", now, status="serviceRestored"),
            issue("EX3", "Exchange", "incident", now, resolved=True),
            issue("PL1", "Planner", "incident", now),
        ]
    )
    tenant_db.commit()
    calm = systems(reader)[NAME]
    # Ein Hinweis, Beendetes und nicht beobachtete Dienste sind keine Störung
    assert (calm["state"], calm["note"], calm["outages"]) == ("ok", "1 Hinweis", [])
    tenant_db.add(issue("EX4", "Exchange", "incident", now - timedelta(hours=1)))
    tenant_db.commit()
    bad = systems(reader)[NAME]
    assert (bad["state"], bad["text"], bad["note"]) == ("bad", "1 Störung", "Exchange Online")
    (outage,) = bad["outages"]
    assert outage["link"] == "/m365/dienststatus#EX4"
    assert outage["title"] == "Störung bei Exchange Online: Titel EX4"
    assert NAME in systems(client_for(["Lizenzen.Verwaltung"], "start-lizenz", **COLLECTOR))
    # Ohne Recht auf den Dienststatus nichts, auch nicht für die Admin-Gruppe
    for role in ("Config.Reader", "Budget.Reader", "Werkbank.Admin"):
        assert NAME not in systems(client_for([role], f"start-{role}", **COLLECTOR))


@pytest.mark.db
def test_old_data_never_counts_as_fine(tenant_db: Session) -> None:
    tenant_db.execute(update(TenantServiceHealth).values(fetched_at=now_utc() - timedelta(hours=5)))
    tenant_db.add(CfgSnapshot(started_at=now_utc(), finished_at=now_utc(), status="fehler"))
    tenant_db.commit()
    client = client_for(["Tenant.Reader", "Config.Reader"], "start-alt", **COLLECTOR)
    found = systems(client)
    assert (found[NAME]["state"], found[NAME]["text"]) == ("todo", "Stand veraltet")
    assert found["M365-Konfiguration"]["text"] == "Abruf fehlgeschlagen"
    # Nicht eingerichtet: gar keine Zeile
    assert systems(client_for(["Tenant.Reader"], "start-aus")) == {}


# --- Zabbix ---


def zabbix_ready(db: Session, age: timedelta = timedelta()) -> None:
    db.execute(delete(ZbxRun))
    set_setting(db, ZABBIX_KEY, {"enabled": True, "url": "https://zabbix.example.com"}, None)
    db.add(ZbxRun(task=TASK_FAST, ok=True, started_at=now_utc() - age))
    db.commit()


@pytest.mark.db
def test_zabbix_counts_only_own_areas(zabbix_db: Session) -> None:  # noqa: F811
    db = zabbix_db
    zabbix_ready(db)
    ht = area(db, "Haustechnik", [HT])
    area(db, "IT", [IT])
    client, user = user_client(db, "start-ht", ["Monitoring.Reader"])
    # Noch kein Bereich freigegeben: keine Zeile und kein Fehler
    assert "Zabbix" not in systems(client)
    grant(db, ht.id, user, role="berichte")
    assert "Zabbix" not in systems(client)
    grant(db, area(db, "Haustechnik 2", [HT]).id, user)
    row = systems(client)["Zabbix"]
    assert (row["state"], row["text"], row["note"]) == ("bad", "1 Problem", "1 Katastrophe")
    everyone, _ = user_client(db, "start-mon-admin", ["Monitoring.Reader", "Monitoring.Admin"])
    assert systems(everyone)["Zabbix"]["note"] == "1 Katastrophe, 1 Hoch"
    # „Andere einsehen“ zählt fremde Bereiche nicht mit
    viewer, looking = user_client(db, "start-mon-andere", ["Monitoring.Reader"])
    grant(db, ht.id, looking, others=True)
    assert systems(viewer)["Zabbix"]["note"] == "1 Katastrophe"
    stranger, _ = user_client(db, "start-mon-fremd", ["FortiGate.Reader", "Werkbank.Admin"])
    assert "Zabbix" not in systems(stranger)
    zabbix_ready(db, timedelta(hours=1))
    old = systems(client)["Zabbix"]
    assert (old["state"], old["note"]) == ("todo", None)


# --- NetBird ---


@pytest.mark.db
def test_netbird_names_only_from_own_areas(nb_areas_db: Session, tmp_path: Path) -> None:  # noqa: F811
    db = nb_areas_db
    settings = setup(db, tmp_path)
    everyone = open_client(make_app(settings))
    person(everyone, db, "start-nb-alle", ["NetBird.Reader"])
    full = systems(everyone)["NetBird"]
    hints = everyone.get("/api/monitoring/netbird/overview").json()["hints"]
    critical = [hint["title"] for hint in hints if hint["level"] == "kritisch"]
    assert full["state"] == "bad" and full["note"].split(" und ")[0] in critical
    admin = open_client(make_app(settings))
    person(admin, db, "start-nb-admin", ["Werkbank.Admin"])
    assert systems(admin) == {}
    own = nb_area(db, "IT", [NB_IT])
    client = open_client(make_app(settings))
    user = person(client, db, "start-nb-it", ["NetBird.Reader"])
    assert "NetBird" not in systems(client)
    nb_grant(db, own.id, user)
    seen = {
        hint["title"] for hint in client.get("/api/monitoring/netbird/overview").json()["hints"]
    }
    note = systems(client)["NetBird"]["note"]
    assert note is None or any(note.startswith(title) for title in seen)
    # Ein unerwarteter Stand kippt nicht die ganze Antwort, sie sagt aber, dass etwas fehlt
    assert client.get(URL).json()["incomplete"] is False
    state = db.scalars(select(NbState).order_by(NbState.id.desc())).first()
    assert state is not None
    state.data = {**state.data, "peers": [{"name": "ohne Kennung"}]}
    db.commit()
    broken = client.get(URL)
    assert broken.status_code == 200 and broken.json() == {"systems": [], "incomplete": True}
    db.execute(delete(NbState))
    db.commit()
    assert client.get(URL).json() == {"systems": [], "incomplete": False}


# --- DNS-Abgleich ---


@pytest.mark.db
def test_dns_needs_network_right(migrated_db: None, db_session: Session) -> None:
    db = db_session
    db.execute(delete(MonDnsRun))
    set_setting(db, NETZ_DNS_KEY, {"enabled": True}, None)
    now = now_utc()
    db.add(MonDnsRun(started_at=now, finished_at=now, status="ok", counts={"ok": 4, "fehlt": 2}))
    db.commit()
    try:
        reader = client_for(["Netz.Reader"], "start-netz")
        row = systems(reader)["DNS-Abgleich"]
        assert (row["state"], row["text"]) == ("todo", "2 Abweichungen")
        assert systems(client_for(["Bestand.Reader"], "start-bestand")) == {}
    finally:
        db.execute(delete(MonDnsRun))
        db.commit()
