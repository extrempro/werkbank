"""Monitoring-Bereiche: Freigaben, Filter in Übersicht, Hosts, Wartungen, Berichten,
andere Bereiche einsehen, Benachrichtigungen, Pflege durch den System-Admin."""

from collections.abc import Iterator
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_auth import ORIGIN, client_for, login_as, make_app, make_settings
from werkbank.core.models import PermissionProfile, User, UserPermissionProfile
from werkbank.core.permissions import AREAS
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.notifications import zabbix_area_notifications
from werkbank.modules.monitoring.zabbix.areas import readers_of
from werkbank.modules.monitoring.zabbix.models import (
    ZbxArea,
    ZbxAreaGrant,
    ZbxDowntime,
    ZbxHost,
    ZbxMaintenance,
    ZbxProblem,
)
from werkbank.modules.monitoring.zabbix.reports import local_day

BASE = "/api/monitoring/zabbix"
H = {"Origin": ORIGIN}
IT, HT = {"id": "11", "name": "Server"}, {"id": "22", "name": "Gebäudetechnik"}


@pytest.fixture
def db(migrated_db: None, db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        for table in (ZbxAreaGrant, ZbxArea, ZbxDowntime, ZbxProblem, ZbxMaintenance, ZbxHost):
            db_session.execute(delete(table))
        db_session.execute(
            delete(PermissionProfile).where(PermissionProfile.name == "Haustechnik-Test")
        )
        db_session.commit()

    clean()
    now = now_utc()
    db_session.add_all(
        [
            ZbxHost(hostid="1", host="srv-1", name="Server 1", groups=[IT], updated_at=now),
            ZbxHost(hostid="2", host="usv-1", name="USV A", groups=[HT], updated_at=now),
            ZbxHost(hostid="3", host="sw-1", name="Switch 3", groups=[IT, HT], updated_at=now),
        ]
    )
    db_session.add_all(
        [
            ZbxProblem(
                eventid="101",
                triggerid="9",
                hostid="1",
                name="Platte voll",
                severity=4,
                since=now - timedelta(hours=1),
            ),
            ZbxProblem(
                eventid="102",
                triggerid="9",
                hostid="2",
                name="Batterie",
                severity=5,
                since=now - timedelta(hours=1),
            ),
        ]
    )
    db_session.add(
        ZbxMaintenance(
            maintenanceid="7",
            name="Strom",
            with_data=True,
            active_since=now - timedelta(hours=1),
            active_till=now + timedelta(hours=5),
            hostids=["1", "2"],
            groupids=[],
        )
    )
    # Heute, nicht gestern: Der Bericht zeigt das laufende Jahr, auch am 1. Januar
    day = local_day(now)
    for hostid, name, group in (("1", "Server 1", "Server"), ("2", "USV A", "Gebäudetechnik")):
        db_session.add(
            ZbxDowntime(
                day=day,
                hostid=hostid,
                host=name,
                site=None,
                groups=[group],
                monitored_s=86400,
                maintenance_s=0,
                downtime_s=0,
            )
        )
    db_session.commit()
    yield db_session
    db_session.rollback()
    clean()


def user_client(db: Session, oid: str, roles: list[str]) -> tuple[TestClient, User]:
    client = client_for(make_app(make_settings(step_up_minutes=15)))
    login_as(client, roles, oid=oid)
    user = db.scalar(select(User).where(User.entra_oid == f"test:{oid}"))
    assert user is not None
    return client, user


def area(db: Session, name: str, groups: list[dict[str, str]], **extra: object) -> ZbxArea:
    row = ZbxArea(name=name, groups=groups, **extra)
    db.add(row)
    db.commit()
    return row


def grant(db: Session, area_id: int, user: User, role: str = "lesen", others: bool = False) -> None:
    db.add(ZbxAreaGrant(area_id=area_id, user_id=user.id, role=role, others=others))
    db.commit()


@pytest.mark.db
def test_legacy_without_areas_sees_everything(db: Session) -> None:
    client, _ = user_client(db, "mb-legacy", ["Monitoring.Reader"])
    assert {h["hostid"] for h in client.get(f"{BASE}/hosts").json()} == {"1", "2", "3"}
    me = client.get(f"{BASE}/areas/me").json()
    assert me["legacy"] is True and me["areas"] == []


@pytest.mark.db
def test_legacy_reports_role_stays_narrow(db: Session) -> None:
    client, _ = user_client(db, "mb-legacy-gf", ["Monitoring.Berichte"])
    assert client.get(f"{BASE}/hosts").status_code == 403
    report = client.get(f"{BASE}/reports", params={"split": "gruppe"}).json()
    assert report["detail"] is False


@pytest.mark.db
def test_areas_filter_everything(db: Session) -> None:
    it = area(db, "IT", [IT])
    ht = area(db, "Haustechnik", [HT])
    client, user = user_client(db, "mb-ht", ["Monitoring.Reader"])
    grant(db, ht.id, user)

    hosts = client.get(f"{BASE}/hosts").json()
    assert {h["hostid"] for h in hosts} == {"2", "3"}
    overview = client.get(f"{BASE}").json()
    assert overview["kpis"]["hosts"] == 2
    assert [p["name"] for p in overview["problems"]] == ["Batterie"]
    assert overview["history"] == []
    # Fremder Host: 404, fremder Bereich: 403
    assert client.get(f"{BASE}/hosts/1").status_code == 404
    assert client.get(f"{BASE}/hosts", params={"bereich": str(it.id)}).status_code == 403
    assert client.get(f"{BASE}/hosts", params={"bereich": "999999"}).status_code == 404
    # Wartung: nur eigene Hosts, die anderen als Zahl ohne Namen
    (maint,) = client.get(f"{BASE}/maintenances").json()
    assert maint["host_names"] == ["USV A"]
    assert maint["other_hosts"] == 1 and maint["other_host_names"] == []
    # Bericht nur mit den eigenen Gruppen
    report = client.get(f"{BASE}/reports", params={"split": "gruppe"}).json()
    assert [row["name"] for row in report["rows"]] == ["Gebäudetechnik"]
    assert report["area"] == "Haustechnik" and report["detail"] is True
    # Eigene Bereiche für die Auswahl
    me = client.get(f"{BASE}/areas/me").json()
    assert [(a["name"], a["own"]) for a in me["areas"]] == [("Haustechnik", True)]


@pytest.mark.db
def test_reports_only_and_others(db: Session) -> None:
    it = area(db, "IT", [IT])
    ht = area(db, "Haustechnik", [HT])
    gf, gf_user = user_client(db, "mb-gf", ["Monitoring.Reader"])
    grant(db, it.id, gf_user, role="berichte")
    # Nur Berichte: keine Hosts, Bericht ohne Details
    assert gf.get(f"{BASE}/hosts").status_code == 403
    report = gf.get(f"{BASE}/reports", params={"split": "gruppe"}).json()
    assert report["detail"] is False and [r["name"] for r in report["rows"]] == ["Server"]

    it_client, it_user = user_client(db, "mb-it", ["Monitoring.Reader"])
    grant(db, it.id, it_user, others=True)
    me = it_client.get(f"{BASE}/areas/me").json()
    assert [(a["name"], a["own"]) for a in me["areas"]] == [("IT", True), ("Haustechnik", False)]
    # Eigene zuerst; andere Bereiche nur auf Wunsch
    assert {h["hostid"] for h in it_client.get(f"{BASE}/hosts").json()} == {"1", "3"}
    foreign = it_client.get(f"{BASE}/hosts", params={"bereich": str(ht.id)}).json()
    assert {h["hostid"] for h in foreign} == {"2", "3"}
    assert it_client.get(f"{BASE}/hosts/2").status_code == 200
    (maint,) = it_client.get(f"{BASE}/maintenances").json()
    assert maint["other_host_names"] == ["USV A"]


@pytest.mark.db
def test_profile_grants_and_admin(db: Session) -> None:
    ht = area(db, "Haustechnik", [HT])
    # Kennt alle Bereiche, sonst entstünde nebenbei die Aufgabe für neue Bereiche
    profile = PermissionProfile(
        name="Haustechnik-Test",
        levels={"monitoring": 1},
        known_areas=[entry.key for entry in AREAS],
    )
    db.add(profile)
    db.commit()
    client, user = user_client(db, "mb-profil", ["Monitoring.Reader"])
    db.add(UserPermissionProfile(user_id=user.id, profile_id=profile.id))
    db.add(ZbxAreaGrant(area_id=ht.id, profile_id=profile.id, role="lesen"))
    db.commit()
    assert {h["hostid"] for h in client.get(f"{BASE}/hosts").json()} == {"2", "3"}

    admin, _ = user_client(db, "mb-admin", ["Monitoring.Reader", "Monitoring.Admin"])
    assert {h["hostid"] for h in admin.get(f"{BASE}/hosts").json()} == {"1", "2", "3"}
    assert client.get(f"{BASE}/areas").status_code == 403
    overview = admin.get(f"{BASE}/areas").json()
    assert [u["name"] for u in overview["unassigned"]] == ["Server"]
    tasks = admin.get("/api/tasks").json()["tasks"]
    assert any(task["title"].startswith("Zabbix-Hostgruppe") for task in tasks)

    body = {
        "name": "IT",
        "groups": [{"id": "11"}],
        "notify": True,
        "min_severity": 4,
        "grants": [{"user_id": str(user.id), "role": "berichte"}],
    }
    created = admin.post(f"{BASE}/areas", json=body, headers=H)
    assert created.status_code == 201, created.text
    it = next(a for a in created.json()["areas"] if a["name"] == "IT")
    assert it["hosts"] == 2 and it["shared"] == 1
    assert it["grants"][0]["role_label"] == "Nur Berichte"
    assert admin.post(f"{BASE}/areas", json=body, headers=H).status_code == 409
    bad = {**body, "name": "X", "groups": [{"id": "999"}]}
    assert admin.post(f"{BASE}/areas", json=bad, headers=H).status_code == 422
    empty = {**body, "name": "Y", "groups": []}
    assert admin.post(f"{BASE}/areas", json=empty, headers=H).status_code == 422
    stored = db.get(ZbxArea, it["id"])
    db.refresh(stored)
    assert stored is not None and stored.notify_since is not None

    removed = admin.delete(f"{BASE}/areas/{ht.id}", headers=H)
    assert removed.status_code == 200
    assert [a["name"] for a in removed.json()["areas"]] == ["IT"]
    # Die Person sieht jetzt nur noch Berichte des Bereichs IT
    assert client.get(f"{BASE}/hosts").status_code == 403


@pytest.mark.db
def test_notifications_only_new_and_to_readers(db: Session) -> None:
    ht = area(db, "Haustechnik", [HT], notify=True, min_severity=5)
    _, reader = user_client(db, "mb-n-reader", ["Monitoring.Reader"])
    _, reports = user_client(db, "mb-n-reports", ["Monitoring.Reader"])
    grant(db, ht.id, reader)
    grant(db, ht.id, reports, role="berichte")
    settings = make_settings()
    # Ohne Zeitpunkt des Einschaltens nichts; danach nur neue Warnungen ab der Schwere
    assert list(zabbix_area_notifications(db, settings, now_utc())) == []
    ht.notify_since = now_utc() - timedelta(minutes=10)
    db.add(
        ZbxProblem(
            eventid="201",
            triggerid="9",
            hostid="2",
            name="Lüfter defekt",
            severity=5,
            since=now_utc() - timedelta(minutes=1),
        )
    )
    db.add(
        ZbxProblem(
            eventid="202",
            triggerid="9",
            hostid="2",
            name="Leicht",
            severity=2,
            since=now_utc() - timedelta(minutes=1),
        )
    )
    db.commit()
    events = list(zabbix_area_notifications(db, settings, now_utc()))
    assert [event.key for event in events] == [f"{ht.id}:201"]
    assert events[0].user_ids == frozenset({reader.id})
    assert "Haustechnik" in events[0].title and "Lüfter" not in events[0].title


@pytest.mark.db
def test_prefixes_select_host_groups(db: Session) -> None:
    """Präfixe (0.250.0): Hostgruppen nach dem Anfang des Namens, auch künftige."""
    ht = area(db, "Haustechnik", [], prefixes=["GEBÄUDE"])
    client, user = user_client(db, "mb-praefix", ["Monitoring.Reader"])
    grant(db, ht.id, user)
    assert {h["hostid"] for h in client.get(f"{BASE}/hosts").json()} == {"2", "3"}
    report = client.get(f"{BASE}/reports", params={"split": "gruppe"}).json()
    assert [row["name"] for row in report["rows"]] == ["Gebäudetechnik"]
    # Neue Hostgruppe mit passendem Namen gehört ohne Pflege dazu
    db.add(
        ZbxHost(
            hostid="4",
            host="klima-1",
            name="Klima",
            groups=[{"id": "13", "name": "Gebäude-Klima"}],
            updated_at=now_utc(),
        )
    )
    db.commit()
    assert {h["hostid"] for h in client.get(f"{BASE}/hosts").json()} == {"2", "3", "4"}

    admin, _ = user_client(db, "mb-praefix-admin", ["Monitoring.Reader", "Monitoring.Admin"])
    overview = admin.get(f"{BASE}/areas").json()
    row = next(a for a in overview["areas"] if a["name"] == "Haustechnik")
    assert row["prefixes"] == ["GEBÄUDE"] and row["hosts"] == 3
    assert sorted(g["name"] for g in row["prefix_groups"]) == ["Gebäude-Klima", "Gebäudetechnik"]
    body = {
        "name": "IT",
        "groups": [],
        "prefixes": ["serv", " SERV "],
        "notify": False,
        "min_severity": 4,
        "grants": [],
    }
    created = admin.post(f"{BASE}/areas", json=body, headers=H)
    assert created.status_code == 201, created.text
    it = next(a for a in created.json()["areas"] if a["name"] == "IT")
    assert it["prefixes"] == ["serv"] and it["hosts"] == 2
    assert [u["name"] for u in created.json()["unassigned"]] == []
    nothing = {**body, "name": "Leer", "prefixes": []}
    assert admin.post(f"{BASE}/areas", json=nothing, headers=H).status_code == 422
    with_all = {**body, "name": "Alles", "all_groups": True}
    everything = admin.post(f"{BASE}/areas", json=with_all, headers=H).json()
    assert next(a for a in everything["areas"] if a["name"] == "Alles")["prefixes"] == []


@pytest.mark.db
def test_maintainers_change_scope_without_overlap(db: Session) -> None:
    """Stufe „Pflegen“ (0.260.0): liest wie „Lesen“ und pflegt Hostgruppen und Präfixe, ohne
    andere Bereiche zu treffen."""
    db.add(
        ZbxHost(
            hostid="5",
            host="bak-1",
            name="Backup",
            groups=[{"id": "33", "name": "Server-Backup"}],
            updated_at=now_utc(),
        )
    )
    db.commit()
    it = area(db, "IT", [IT])
    ht = area(db, "Haustechnik", [HT], prefixes=["Gebäude"])
    everything = area(db, "Alles", [], all_groups=True)
    reader, reader_user = user_client(db, "mb-pf-reader", ["Monitoring.Reader"])
    grant(db, it.id, reader_user)
    assert reader.get(f"{BASE}/areas/{it.id}/scope").status_code == 403
    assert reader.get(f"{BASE}/areas/{ht.id}/scope").status_code == 404
    assert reader.get(f"{BASE}/areas/me").json()["areas"][0]["maintain"] is False

    client, user = user_client(db, "mb-pf-maint", ["Monitoring.Reader"])
    grant(db, it.id, user, role="pflegen")
    grant(db, everything.id, user, role="pflegen")
    mine = {a["name"]: a for a in client.get(f"{BASE}/areas/me").json()["areas"]}
    # „Pflegen“ liest wie „Lesen“
    assert mine["IT"]["role"] == "lesen" and mine["IT"]["maintain"] is True
    assert {h["hostid"] for h in client.get(f"{BASE}/hosts", params={"bereich": it.id}).json()} == {
        "1",
        "3",
    }
    scope = client.get(f"{BASE}/areas/{it.id}/scope").json()
    taken = {g["id"]: g["taken"] for g in scope["catalog"]}
    assert taken == {"11": False, "22": True, "33": False}
    assert "Haustechnik" not in str(scope)

    def put(**body: object) -> object:
        data = {"groups": [IT], "prefixes": [], **body}
        return client.put(f"{BASE}/areas/{it.id}/scope", json=data, headers=H)

    ok = put(groups=[IT, {"id": "33"}], prefixes=["Server-"])
    assert ok.status_code == 200, ok.text  # type: ignore[attr-defined]
    assert [g["id"] for g in ok.json()["groups"]] == ["11", "33"]  # type: ignore[attr-defined]
    assert put(groups=[IT, HT]).status_code == 422  # type: ignore[attr-defined]
    hits = put(prefixes=["Geb"])
    assert hits.status_code == 422  # type: ignore[attr-defined]
    assert "trifft Hostgruppen anderer Bereiche: Gebäudetechnik" in hits.text  # type: ignore[attr-defined]
    future = put(prefixes=["GEBÄUDE-Neu"])
    assert "überschneidet sich" in future.text  # type: ignore[attr-defined]
    assert put(groups=[]).status_code == 422  # type: ignore[attr-defined]
    assert (
        client.put(
            f"{BASE}/areas/{everything.id}/scope", json={"groups": [IT]}, headers=H
        ).status_code
        == 409
    )
    # Zugang über „Pflegen“ zählt bei den Benachrichtigungen wie „Lesen“
    assert user.id in readers_of(db, it)
    # Verwaltung kann „Pflegen“ vergeben
    admin, _ = user_client(db, "mb-pf-admin", ["Monitoring.Reader", "Monitoring.Admin"])
    body = {
        "name": "Labor",
        "groups": [{"id": "33"}],
        "prefixes": [],
        "notify": False,
        "min_severity": 4,
        "grants": [{"user_id": str(user.id), "role": "pflegen", "others": True}],
    }
    created = admin.post(f"{BASE}/areas", json=body, headers=H)
    assert created.status_code == 201, created.text
    lab = next(a for a in created.json()["areas"] if a["name"] == "Labor")
    assert lab["grants"][0]["role_label"] == "Pflegen" and lab["grants"][0]["others"] is True
