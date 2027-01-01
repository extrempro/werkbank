from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from tests.xlsx_util import sheet_rows
from werkbank.config import Settings
from werkbank.core.models import AuditLog, Job, JobStatus
from werkbank.core.sessions import now_utc
from werkbank.core.xlsx import XLSX_TYPE
from werkbank.main import create_app
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.m365_config.jobs import COLLECT
from werkbank.modules.m365_config.models import (
    CfgChange,
    CfgSetting,
    CfgSettingMeta,
    CfgSettingVersion,
    CfgSnapshot,
    ChangeStatus,
)
from werkbank.modules.m365_config.normalize import SettingValue, normalize_object
from werkbank.modules.m365_config.notifications import m365_config_notifications
from werkbank.modules.m365_config.versioning import apply_snapshot
from werkbank.worker.jobs import enqueue

ORIGIN = "https://testserver"
SOURCE = "test:api"
BASE = "/api/m365-config"


def client_for(roles: list[str], oid: str, **settings: Any) -> TestClient:
    values: dict[str, Any] = {
        "public_url": ORIGIN,
        "environment": "test",
        "enable_test_login": True,
    }
    values.update(settings)
    client = TestClient(create_app(Settings(**values)), base_url=ORIGIN, follow_redirects=False)
    response = client.post(
        "/auth/test-login",
        json={"oid": oid, "name": "Rita Reviewer", "roles": roles},
        headers={"Origin": ORIGIN},
    )
    assert response.status_code == 303, response.text
    return client


def policy(object_id: str, name: str, **properties: Any) -> list[SettingValue]:
    return normalize_object(
        workload="entra",
        area="conditionalAccessPolicy",
        object_id=object_id,
        object_name=name,
        properties=properties,
        source=SOURCE,
    )


@pytest.fixture
def db(db_session: Session) -> Session:
    """Bestand mit einem Ausgangsstand und einem zweiten Abruf mit drei Änderungen."""
    for table in (CfgChange, CfgSettingVersion, CfgSetting, CfgSnapshot):
        db_session.execute(delete(table))
    db_session.execute(delete(Job).where(Job.type == COLLECT))
    apply_snapshot(
        db_session,
        policy("p1", "MFA für alle", state="enabled") + policy("p2", "Alt", state="enabled"),
        {SOURCE: True},
    )
    apply_snapshot(
        db_session,
        policy("p1", "MFA für alle", state="disabled") + policy("p3", "Neu 100%", state="on"),
        {SOURCE: True},
        resource_count=2,
    )
    db_session.commit()
    return db_session


def test_api_requires_login() -> None:
    client = TestClient(create_app(Settings(public_url=ORIGIN, environment="test")))
    assert client.get(f"{BASE}/overview").status_code == 401


@pytest.mark.db
def test_other_roles_are_forbidden(db: Session) -> None:
    client = client_for(["Evergreen.Reader", "Tools.User"], "m365-fremd")
    for path in ("overview", "settings", "changes", "snapshots", "settings/1"):
        assert client.get(f"{BASE}/{path}").status_code == 403


@pytest.mark.db
def test_overview(db: Session) -> None:
    client = client_for(["Config.Reader"], "m365-leser")
    data = client.get(f"{BASE}/overview").json()
    assert data["collector_configured"] is False
    assert data["collect_pending"] is False
    assert data["settings_total"] == 2
    assert data["open_changes"] == 3
    assert data["resources_this_month"] == 2
    assert data["monthly_limit"] == 20000
    assert data["workloads"] == ["entra"]
    assert data["last_snapshot"]["change_count"] == 3
    assert data["open_critical"] == 0
    assert data["described_total"] == 0
    assert data["changes_last_7_days"] == 3
    assert data["changes_last_30_days"] == 3
    days = data["changes_per_day"]
    assert len(days) == 14
    assert days[-1]["count"] == 3
    assert sum(day["count"] for day in days) == 3


@pytest.mark.db
def test_overview_counts_critical_and_described(db: Session) -> None:
    setting_id = db.scalars(
        select(CfgSetting.id).where(CfgSetting.object_id == "p1", CfgSetting.active)
    ).one()
    db.add(
        CfgSettingMeta(
            setting_id=setting_id,
            description="Mehrstufige Anmeldung für alle",
            criticality="hoch",
            target_set=False,
            target_value=None,
        )
    )
    db.commit()
    client = client_for(["Config.Reader"], "m365-leser")
    data = client.get(f"{BASE}/overview", params={"tz": "Europe/Berlin"}).json()
    assert data["open_critical"] == 1
    assert data["described_total"] == 1
    assert sum(day["count"] for day in data["changes_per_day"]) == 3
    assert client.get(f"{BASE}/overview", params={"tz": "Mars/Olympus"}).status_code == 422

    changes = client.get(f"{BASE}/changes").json()["entries"]
    changed = next(entry for entry in changes if entry["setting_id"] == setting_id)
    assert changed["criticality"] == "hoch"
    assert changed["description"] == "Mehrstufige Anmeldung für alle"
    assert changed["workload"] == "entra"


@pytest.mark.db
def test_settings_list_search_and_detail(db: Session) -> None:
    client = client_for(["Config.Reader"], "m365-leser")
    listing = client.get(f"{BASE}/settings").json()
    assert [entry["object_name"] for entry in listing["entries"]] == ["MFA für alle", "Neu 100%"]
    # Offene Änderungen je Einstellung ergeben zusammen die Zahl aus der Übersicht.
    everything = client.get(f"{BASE}/settings", params={"include_removed": "true"}).json()
    open_total = client.get(f"{BASE}/overview").json()["open_changes"]
    assert sum(entry["open_changes"] for entry in everything["entries"]) == open_total
    assert listing["entries"][0]["value"] == "disabled"
    assert listing["has_more"] is False

    with_removed = client.get(f"{BASE}/settings", params={"include_removed": "true"}).json()
    assert len(with_removed["entries"]) == 3
    # Platzhalter der Suche werden wörtlich genommen
    assert len(client.get(f"{BASE}/settings", params={"search": "100%"}).json()["entries"]) == 1
    assert (
        client.get(f"{BASE}/settings", params={"search": "%"}).json()["entries"][0]["object_name"]
        == "Neu 100%"
    )
    assert client.get(f"{BASE}/settings", params={"workload": "exchange"}).json()["entries"] == []
    assert client.get(f"{BASE}/settings", params={"limit": 1}).json()["has_more"] is True
    assert client.get(f"{BASE}/settings", params={"limit": 1000}).status_code == 422

    setting_id = listing["entries"][0]["id"]
    detail = client.get(f"{BASE}/settings/{setting_id}").json()
    assert detail["setting"]["value"] == "disabled"
    assert [version["value"] for version in detail["versions"]] == ["disabled", "enabled"]
    assert detail["versions"][0]["valid_to"] is None
    assert [change["kind"] for change in detail["changes"]] == ["geaendert"]
    assert client.get(f"{BASE}/settings/999999999").status_code == 404
    assert client.get(f"{BASE}/settings/0").status_code == 422


@pytest.mark.db
def test_settings_tree_and_object_filter(db: Session) -> None:
    client = client_for(["Config.Reader"], "m365-leser")
    tree = client.get(f"{BASE}/settings/tree").json()
    assert [entry["workload"] for entry in tree["workloads"]] == ["entra"]
    area = tree["workloads"][0]["areas"][0]
    assert area["area"] == "conditionalAccessPolicy"
    assert [entry["object_name"] for entry in area["objects"]] == ["MFA für alle", "Neu 100%"]
    # Zähler: zwei offene Änderungen an aktiven Einstellungen (geändert und neu)
    assert tree["settings"] == area["settings"] == 2
    assert tree["open_changes"] == tree["workloads"][0]["open_changes"] == 2
    assert tree["deviating"] == 0
    assert all(entry["active"] for entry in area["objects"])

    # Mit entfernten: das entfernte Objekt erscheint, aber nicht als aktiv
    with_removed = client.get(f"{BASE}/settings/tree", params={"include_removed": "true"}).json()
    objects = with_removed["workloads"][0]["areas"][0]["objects"]
    assert [(entry["object_name"], entry["active"]) for entry in objects] == [
        ("Alt", False),
        ("MFA für alle", True),
        ("Neu 100%", True),
    ]
    assert with_removed["open_changes"] == 3
    # Suche und Dienst wirken wie in der Liste
    assert client.get(f"{BASE}/settings/tree", params={"search": "100%"}).json()["settings"] == 1
    assert client.get(f"{BASE}/settings/tree", params={"workload": "exchange"}).json() == {
        "settings": 0,
        "open_changes": 0,
        "deviating": 0,
        "workloads": [],
    }

    # Die Eigenschaften eines Objekts
    one = client.get(
        f"{BASE}/settings", params={"area": "conditionalAccessPolicy", "object_id": "p1"}
    ).json()
    assert [entry["object_name"] for entry in one["entries"]] == ["MFA für alle"]
    assert client.get(f"{BASE}/settings", params={"area": "transportRule"}).json()["entries"] == []


@pytest.mark.db
def test_changes_by_workload_and_area(db: Session) -> None:
    client = client_for(["Config.Reader"], "m365-leser")
    data = client.get(f"{BASE}/changes").json()
    assert data["groups"] == [{"workload": "entra", "area": "conditionalAccessPolicy", "count": 3}]
    assert {entry["area"] for entry in data["entries"]} == {"conditionalAccessPolicy"}
    other = client.get(f"{BASE}/changes", params={"workload": "exchange"}).json()
    assert other["entries"] == []
    # Zähler folgen Dienst und Bereich, die Gruppen bleiben für die Auswahl
    assert other["counts"] == {"alle": 0, "offen": 0, "gewollt": 0, "ungewollt": 0}
    assert len(other["groups"]) == 1
    same = client.get(
        f"{BASE}/changes", params={"workload": "entra", "area": "conditionalAccessPolicy"}
    ).json()
    assert len(same["entries"]) == 3
    assert client.get(f"{BASE}/changes", params={"status": "gewollt"}).json()["groups"] == []


@pytest.mark.db
def test_changes_list_and_filter(db: Session) -> None:
    client = client_for(["Config.Reader"], "m365-leser")
    data = client.get(f"{BASE}/changes").json()
    assert {entry["kind"] for entry in data["entries"]} == {"neu", "geaendert", "entfernt"}
    assert all(entry["status"] == "offen" for entry in data["entries"])
    assert data["counts"] == {"alle": 3, "offen": 3, "gewollt": 0, "ungewollt": 0}
    intended = client.get(f"{BASE}/changes", params={"status": "gewollt"}).json()
    assert intended["entries"] == []
    # Die Zähler gelten unabhängig vom Filter, für die Filter-Chips
    assert intended["counts"]["alle"] == 3
    assert client.get(f"{BASE}/changes", params={"status": "unsinn"}).status_code == 422


@pytest.mark.db
def test_reader_cannot_review(db: Session) -> None:
    client = client_for(["Config.Reader"], "m365-leser")
    change_id = db.scalars(select(CfgChange.id)).first()
    response = client.post(
        f"{BASE}/changes/review",
        json={"ids": [change_id], "status": "gewollt"},
        headers={"Origin": ORIGIN},
    )
    assert response.status_code == 403


@pytest.mark.db
def test_review_rules_and_audit(db: Session) -> None:
    client = client_for(["Config.Reviewer"], "m365-pruefer")
    ids = list(db.scalars(select(CfgChange.id).order_by(CfgChange.id)).all())
    headers = {"Origin": ORIGIN}
    url = f"{BASE}/changes/review"

    # "ungewollt" ohne Kommentar wird abgelehnt, auch wenn er nur aus Leerzeichen besteht
    for comment in (None, "   "):
        body = {"ids": ids[:1], "status": "ungewollt", "comment": comment}
        assert client.post(url, json=body, headers=headers).status_code == 422
    # unbekannte Änderung: nichts wird bewertet
    body = {"ids": [ids[0], 999999999], "status": "gewollt"}
    assert client.post(url, json=body, headers=headers).status_code == 404
    assert (
        client.post(url, json={"ids": [], "status": "gewollt"}, headers=headers).status_code == 422
    )
    # ohne Origin greift der CSRF-Schutz
    assert client.post(url, json={"ids": ids[:1], "status": "gewollt"}).status_code == 403

    done = client.post(
        url,
        json={"ids": ids[:2], "status": "ungewollt", "comment": " Nicht abgestimmt "},
        headers=headers,
    )
    assert done.status_code == 200
    assert done.json() == {"updated": 2}

    db.expire_all()
    reviewed = db.scalars(select(CfgChange).where(CfgChange.id.in_(ids[:2]))).all()
    assert all(change.status == ChangeStatus.UNINTENDED for change in reviewed)
    assert all(change.comment == "Nicht abgestimmt" for change in reviewed)
    assert all(change.reviewed_by is not None for change in reviewed)
    listed = client.get(f"{BASE}/changes", params={"status": "ungewollt"}).json()["entries"]
    assert len(listed) == 2
    assert listed[0]["reviewed_by"] == "Rita Reviewer"
    assert client.get(f"{BASE}/overview").json()["open_changes"] == 1

    audit = db.scalars(
        select(AuditLog).where(
            AuditLog.action == "aenderung.bewertet", AuditLog.object_id == str(ids[0])
        )
    ).all()
    assert audit and audit[-1].details == {
        "vorher": "offen",
        "bewertung": "ungewollt",
        "kommentar": True,
    }

    # Zurücksetzen entfernt Bewertung und Kommentar und wird protokolliert
    reset = client.post(url, json={"ids": ids[:1], "status": "offen"}, headers=headers)
    assert reset.status_code == 200
    db.expire_all()
    change = db.get(CfgChange, ids[0])
    assert change is not None
    assert (change.status, change.comment, change.reviewed_by) == ("offen", None, None)


@pytest.mark.db
def test_collect_needs_admin_and_configuration(db: Session) -> None:
    headers = {"Origin": ORIGIN}
    reviewer = client_for(["Config.Reviewer"], "m365-pruefer")
    assert reviewer.post(f"{BASE}/collect", headers=headers).status_code == 403
    admin = client_for(["Werkbank.Admin"], "m365-admin")
    assert admin.post(f"{BASE}/collect", headers=headers).status_code == 409


@pytest.mark.db
def test_collect_queues_once_and_pulls_planned_run_forward(db: Session) -> None:
    headers = {"Origin": ORIGIN}
    configured = {
        "entra_tenant_id": "00000000-0000-0000-0000-00000000aaaa",
        "collector_client_id": "00000000-0000-0000-0000-00000000cccc",
    }
    admin = client_for(["Werkbank.Admin", "Config.Reader"], "m365-admin", **configured)
    planned = enqueue(db, COLLECT, scheduled_at=now_utc() + timedelta(hours=20))
    db.commit()

    first = admin.post(f"{BASE}/collect", headers=headers)
    assert first.status_code == 202
    assert first.json() == {"queued": True}
    db.expire_all()
    jobs = db.scalars(select(Job).where(Job.type == COLLECT)).all()
    assert len(jobs) == 1
    assert jobs[0].id == planned.id
    assert jobs[0].status == JobStatus.PLANNED
    assert jobs[0].scheduled_at <= now_utc()

    assert admin.post(f"{BASE}/collect", headers=headers).json() == {"queued": False}
    overview = admin.get(f"{BASE}/overview").json()
    assert overview["collector_configured"] is True
    assert overview["collect_pending"] is True


def first_setting_id(client: TestClient) -> int:
    entries = client.get(f"{BASE}/settings").json()["entries"]
    setting_id: int = entries[0]["id"]
    return setting_id


@pytest.mark.db
def test_reader_cannot_edit_metadata(db: Session) -> None:
    client = client_for(["Config.Reader"], "m365-leser")
    setting_id = first_setting_id(client)
    response = client.put(
        f"{BASE}/settings/{setting_id}/meta",
        json={"description": "x"},
        headers={"Origin": ORIGIN},
    )
    assert response.status_code == 403


@pytest.fixture
def stelle(db_session: Session) -> Iterator[InventoryPosition]:
    """Stelle, die verantwortlich sein soll."""
    db = db_session
    row = InventoryPosition(number="MV-1", name="Identität", person_text="Uwe Muster")
    db.add(row)
    db.commit()
    yield row
    db.rollback()
    db.execute(
        update(CfgSettingMeta)
        .where(CfgSettingMeta.owner_position_id == row.id)
        .values(owner_position_id=None)
    )
    db.execute(delete(InventoryPosition).where(InventoryPosition.id == row.id))
    db.commit()


@pytest.mark.db
def test_metadata_update_history_and_audit(db: Session, stelle: InventoryPosition) -> None:
    client = client_for(["Config.Reviewer"], "m365-pruefer")
    setting_id = first_setting_id(client)
    url = f"{BASE}/settings/{setting_id}/meta"
    headers = {"Origin": ORIGIN}

    empty = client.get(f"{BASE}/settings/{setting_id}").json()
    assert empty["meta"]["description"] is None
    assert empty["meta"]["target_set"] is False
    assert empty["meta_history"] == []

    first = client.put(
        url,
        json={
            "description": "  Erzwingt MFA  ",
            "criticality": "hoch",
            "learn_url": "https://learn.microsoft.com/de-de/entra/",
        },
        headers=headers,
    )
    assert first.status_code == 200, first.text
    assert first.json()["description"] == "Erzwingt MFA"
    assert first.json()["criticality"] == "hoch"

    # nur mitgeschickte Felder ändern sich; gleicher Wert erzeugt keinen Verlaufseintrag
    second = client.put(
        url,
        json={"description": "Erzwingt MFA", "owner_position_id": stelle.id},
        headers=headers,
    )
    assert second.json()["criticality"] == "hoch"
    assert second.json()["owner_position"] == {
        "id": stelle.id,
        "label": "MV-1 Identität",
        "person": "Uwe Muster",
        "oid": None,
        "link": None,
    }
    # Löschen der Stelle ist gesperrt, und ihre Seite nennt die Einstellung nur mit Leserecht
    bestand = client_for(["Bestand.Editor"], "m365-stelle-bestand")
    blocked = bestand.delete(f"/api/inventory/positions/{stelle.id}", headers=headers)
    assert blocked.status_code == 409 and "M365-Einstellungen" in blocked.json()["detail"]
    links = f"/api/inventory/positions/{stelle.id}/links"
    assert bestand.get(links).json()["duties"] == []
    both = client_for(["Bestand.Reader", "Config.Reader"], "m365-stelle-beide")
    [duty] = both.get(links).json()["duties"]
    assert (duty["kind"], duty["link"]) == ("einstellung", f"/m365/einstellungen/{setting_id}")
    # Die Suche findet die Einstellung über Person und Stelle
    for query in ("Uwe Muster", "MV-1"):
        hits = both.get("/api/search", params={"q": query}).json()
        assert f"/m365/einstellungen/{setting_id}" in str(hits)
    # Neuer freier Text und unbekannte Stelle: abgelehnt; ohne Angabe bleibt die Stelle
    for wrong in ({"owner": "Team Neu"}, {"owner_position_id": stelle.id + 999}):
        assert client.put(url, json=wrong, headers=headers).status_code == 422
    kept = client.put(url, json={"criticality": "hoch"}, headers=headers).json()
    assert kept["owner_position"]["id"] == stelle.id
    # leer löscht das Feld
    cleared = client.put(url, json={"owner_position_id": None}, headers=headers).json()
    assert cleared["owner_position"] is None

    detail = client.get(f"{BASE}/settings/{setting_id}").json()
    assert detail["meta"]["owner"] is None
    fields = [entry["field"] for entry in detail["meta_history"]]
    assert fields == [
        "verantwortlich",
        "verantwortlich",
        "learn_url",
        "kritikalitaet",
        "beschreibung",
    ]
    assert detail["meta_history"][0]["old_value"] == "MV-1 Identität"
    assert detail["meta_history"][0]["new_value"] is None
    assert detail["meta_history"][0]["user"] == "Rita Reviewer"

    # Ohne Sortierung ist die Reihenfolge der Zeilen nicht festgelegt.
    audit = db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "metadaten.geaendert", AuditLog.object_id == str(setting_id))
        .order_by(AuditLog.id)
    ).all()
    assert [entry.details for entry in audit[-3:]] == [
        {"felder": ["beschreibung", "kritikalitaet", "learn_url"]},
        {"felder": ["verantwortlich"]},
        {"felder": ["verantwortlich"]},
    ]


@pytest.mark.db
def test_metadata_validation(db: Session) -> None:
    client = client_for(["Config.Reviewer"], "m365-pruefer")
    setting_id = first_setting_id(client)
    url = f"{BASE}/settings/{setting_id}/meta"
    headers = {"Origin": ORIGIN}
    for body in (
        {"learn_url": "javascript:alert(1)"},
        {"learn_url": "http://example.com"},
        {"criticality": "extrem"},
        {"description": "x" * 4001},
        {"target_set": True, "target_value": "x" * 20_001},
    ):
        assert client.put(url, json=body, headers=headers).status_code == 422, body
    assert (
        client.put(f"{BASE}/settings/999999999/meta", json={}, headers=headers).status_code == 404
    )
    assert client.put(url, json={"description": "x"}).status_code == 403


@pytest.mark.db
def test_target_value_and_deviation(db: Session) -> None:
    client = client_for(["Config.Reviewer"], "m365-pruefer")
    setting_id = first_setting_id(client)
    url = f"{BASE}/settings/{setting_id}/meta"
    headers = {"Origin": ORIGIN}
    assert client.get(f"{BASE}/overview").json()["deviations"] == 0

    # Soll-Wert gleich dem Ist-Wert ("disabled"): keine Abweichung
    client.put(url, json={"target_set": True, "target_value": "disabled"}, headers=headers)
    detail = client.get(f"{BASE}/settings/{setting_id}").json()
    assert detail["meta"]["target_value"] == "disabled"
    assert detail["meta"]["target_source"] == "manuell"
    assert detail["setting"]["deviates"] is False

    # anderer Soll-Wert: Abweichung in Detail, Liste, Filter und Übersicht
    client.put(url, json={"target_value": "enabled"}, headers=headers)
    assert client.get(f"{BASE}/settings/{setting_id}").json()["setting"]["deviates"] is True
    deviating = client.get(f"{BASE}/settings", params={"only_deviating": "true"}).json()
    assert [entry["id"] for entry in deviating["entries"]] == [setting_id]
    assert client.get(f"{BASE}/overview").json()["deviations"] == 1

    # Soll-Wert entfernen
    cleared = client.put(url, json={"target_set": False}, headers=headers).json()
    assert cleared["target_set"] is False
    assert cleared["target_value"] is None
    assert client.get(f"{BASE}/overview").json()["deviations"] == 0
    history = client.get(f"{BASE}/settings/{setting_id}").json()["meta_history"]
    assert [entry["field"] for entry in history] == ["soll_wert"] * 3
    assert history[0]["old_value"] == {"wert": "enabled"}
    assert history[0]["new_value"] is None


@pytest.mark.db
def test_high_criticality_needs_comment_for_intended(db: Session) -> None:
    client = client_for(["Config.Reviewer"], "m365-pruefer")
    headers = {"Origin": ORIGIN}
    change = db.scalars(select(CfgChange).order_by(CfgChange.id)).first()
    assert change is not None
    client.put(
        f"{BASE}/settings/{change.setting_id}/meta", json={"criticality": "hoch"}, headers=headers
    )
    url = f"{BASE}/changes/review"
    body: dict[str, Any] = {"ids": [change.id], "status": "gewollt"}
    assert client.post(url, json=body, headers=headers).status_code == 422
    body["comment"] = "Mit der IT-Leitung abgestimmt"
    assert client.post(url, json=body, headers=headers).status_code == 200


@pytest.mark.db
def test_tasks_depend_on_role_and_state(db: Session) -> None:
    assert (
        TestClient(create_app(Settings(public_url=ORIGIN, environment="test")))
        .get("/api/tasks")
        .status_code
        == 401
    )
    headers = {"Origin": ORIGIN}
    reviewer = client_for(["Config.Reviewer"], "m365-pruefer")
    data = reviewer.get("/api/tasks").json()
    assert data["total"] == 3
    assert [(task["title"], task["count"], task["link"]) for task in data["tasks"]] == [
        ("Änderungen bewerten", 3, "/m365/aenderungen")
    ]
    assert {(task["module"], task["area"]) for task in data["tasks"]} == {
        ("Microsoft 365", "Konfiguration")
    }

    setting_id = first_setting_id(reviewer)
    reviewer.put(
        f"{BASE}/settings/{setting_id}/meta",
        json={"target_set": True, "target_value": "enabled"},
        headers=headers,
    )
    titles = [task["title"] for task in reviewer.get("/api/tasks").json()["tasks"]]
    assert titles == ["Änderungen bewerten", "Abweichung vom Soll-Wert prüfen"]
    links = [task["link"] for task in reviewer.get("/api/tasks").json()["tasks"]]
    assert links[1] == "/m365/einstellungen?ansicht=abweichung"

    # Leser und andere Rollen bekommen keine Aufgaben aus dem Modul
    for roles, oid in ((["Config.Reader"], "m365-leser"), (["Evergreen.Reader"], "m365-team")):
        assert client_for(roles, oid).get("/api/tasks").json() == {"tasks": [], "total": 0}


@pytest.mark.db
def test_failed_collect_is_no_task_but_a_notification(db: Session) -> None:
    """Fehler eines Systems sind keine Aufgabe (docs/design.md, „Aufgaben“): Glocke dafür."""
    configured = {
        "entra_tenant_id": "00000000-0000-0000-0000-00000000aaaa",
        "collector_client_id": "00000000-0000-0000-0000-00000000cccc",
    }
    admin = client_for(["Werkbank.Admin"], "m365-admin", **configured)
    assert admin.get("/api/tasks").json()["tasks"] == []

    apply_snapshot(db, [], {SOURCE: False})
    db.commit()
    assert admin.get("/api/tasks").json()["tasks"] == []
    events = list(
        m365_config_notifications(
            db,
            Settings(
                environment="test",
                entra_tenant_id=configured["entra_tenant_id"],
                collector_client_id=configured["collector_client_id"],
            ),
            datetime.now(UTC),
        )
    )
    assert any(event.kind == "config.abruf_fehlgeschlagen" for event in events)


def snapshot_ids(db: Session) -> list[int]:
    return list(db.scalars(select(CfgSnapshot.id).order_by(CfgSnapshot.started_at)))


def test_compare_snapshots(db: Session) -> None:
    first, second = snapshot_ids(db)
    client = client_for(["Config.Reader"], "oid-compare")
    # Reihenfolge der Parameter egal: der ältere Abruf ist immer "vorher"
    response = client.get(f"{BASE}/snapshots/compare", params={"from": second, "to": first})
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["from_id"], body["to_id"]) == (first, second)
    by_object = {(item["object_name"], item["property"]): item for item in body["differences"]}
    changed = by_object[("MFA für alle", "state")]
    assert changed["kind"] == "geaendert"
    assert (changed["old_value"], changed["new_value"]) == ("enabled", "disabled")
    assert by_object[("Alt", "state")]["kind"] == "entfernt"
    assert by_object[("Alt", "state")]["new_value"] is None
    assert by_object[("Neu 100%", "state")]["kind"] == "neu"
    assert body["counts"]["geaendert"] >= 1
    assert body["total"] == sum(body["counts"].values())
    assert not body["truncated"]
    # Gleicher Abruf: keine Unterschiede
    same = client.get(f"{BASE}/snapshots/compare", params={"from": first, "to": first}).json()
    assert same["total"] == 0


def test_compare_unknown_snapshot(db: Session) -> None:
    first, _ = snapshot_ids(db)
    client = client_for(["Config.Reader"], "oid-compare-404")
    response = client.get(f"{BASE}/snapshots/compare", params={"from": first, "to": 999_999})
    assert response.status_code == 404


def test_snapshot_export_json_and_excel(db: Session) -> None:
    first, second = snapshot_ids(db)
    # Nur Systemadmins exportieren; Lesende und Prüfende nicht
    for roles in (["Config.Reader"], ["Config.Reviewer"]):
        reader = client_for(roles, f"oid-export-{roles[0]}")
        assert reader.get(f"{BASE}/snapshots/{first}/export.json").status_code == 403
        assert reader.get(f"{BASE}/snapshots/{first}/export.xlsx").status_code == 403
    client = client_for(["Werkbank.Admin"], "oid-export")
    response = client.get(f"{BASE}/snapshots/{first}/export.json")
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["content-disposition"].startswith("attachment;")
    document = response.json()
    names = {item["objekt"] for item in document["einstellungen"]}
    assert names == {"MFA für alle", "Alt"}
    state = next(
        item
        for item in document["einstellungen"]
        if item["objekt"] == "MFA für alle" and item["eigenschaft"] == "state"
    )
    assert state["wert"] == "enabled"

    response = client.get(f"{BASE}/snapshots/{second}/export.xlsx")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == XLSX_TYPE
    rows = sheet_rows(response.content)
    assert rows[0][:3] == ["Dienst", "Bereich", "Objekt"]
    assert any("Neu 100%" in row for row in rows)
    assert not any("Alt" in row for row in rows)
    actions = db.scalars(select(AuditLog.details).where(AuditLog.action == "snapshot.export")).all()
    assert sorted(item["format"] for item in actions) == ["excel", "json"]


def test_snapshot_compare_needs_config_role(db: Session) -> None:
    first, _ = snapshot_ids(db)
    client = client_for(["Tenant.Reader"], "oid-export-403")
    assert client.get(f"{BASE}/snapshots/{first}/export.xlsx").status_code == 403
    assert (
        client.get(f"{BASE}/snapshots/compare", params={"from": first, "to": first}).status_code
        == 403
    )


def test_snapshot_list_is_paged(db: Session) -> None:
    first, second = snapshot_ids(db)
    client = client_for(["Config.Reader"], "oid-paged")
    page = client.get(f"{BASE}/snapshots", params={"limit": 1}).json()
    assert [item["id"] for item in page] == [second]
    page = client.get(f"{BASE}/snapshots", params={"limit": 1, "offset": 1}).json()
    assert [item["id"] for item in page] == [first]
    assert client.get(f"{BASE}/snapshots", params={"offset": -1}).status_code == 422
