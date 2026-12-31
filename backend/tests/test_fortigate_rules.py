"""FortiGate-Regelwerk: Altbestand, Zuständige, Ausnahmen, Rechte, Aufgaben und Verwaltung.

Vorgaben und Geräte sind erfunden (sample.py).
"""

import copy
from collections.abc import Iterator
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, login_as, make_app
from tests.xlsx_util import sheet_rows
from werkbank.config import Settings
from werkbank.core.app_settings import encrypt_secret
from werkbank.core.models import AppSetting, AuditLog, User
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.fortigate import collector, rulestate, sample
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgRuleState, FgRun
from werkbank.modules.monitoring.fortigate.notifications import fortigate_notifications
from werkbank.modules.monitoring.fortigate.rulebook import RULEBOOK_KEY
from werkbank.modules.monitoring.fortigate.rulestate import local_today, track_rules

RULES = "/api/monitoring/fortigate/rules"
BOOK = "/api/admin/settings/fortigate/rulebook"
READ = ["FortiGate.Reader"]
EDIT = ["FortiGate.Reader", "FortiGate.Editor"]

VORGABEN: dict[str, Any] = {
    # Nur Regeln, die an den Beispielgeräten eindeutig sind
    "disabled": ["beschreibung", "zone", "objekte", "profile", "offen", "befristung"],
    "description": {"required": ["Zweck"], "review_field": "Review"},
    "templates": [
        {
            "name": "Rand",
            "groups": [
                {"name": "10_INTERNET"},
                {"name": "90_ABSCHLUSS", "kind": "verbot", "closing": True, "any_allowed": True},
            ],
        },
        {"name": "Innen", "groups": [{"name": "10_SERVER"}]},
    ],
}


@pytest.fixture
def env(
    migrated_db: None, db_session: Session, tmp_path: Path
) -> Iterator[tuple[Session, Settings]]:
    db = db_session
    settings = settings_with_key(tmp_path)
    original = copy.deepcopy(sample.DEVICES)

    def clear() -> None:
        db.rollback()
        db.execute(delete(FgDevice))
        db.execute(delete(AppSetting).where(AppSetting.key == RULEBOOK_KEY))
        db.commit()

    clear()
    db.add(
        FgDevice(
            name="fw-edge",
            url="https://fw-edge.example.com",
            token_encrypted=encrypt_secret(settings, "geheim"),
            position=0,
        )
    )
    db.commit()
    collector.collect(db, settings, force=True, transport=sample.sample_transport)
    yield db, settings
    sample.DEVICES.clear()
    sample.DEVICES.update(original)
    clear()


def as_user(settings: Settings, roles: list[str], oid: str) -> TestClient:
    client = client_for(make_app(settings))
    login_as(client, roles, oid=oid)
    return client


def activate(db: Session, settings: Settings, **change: Any) -> dict[str, Any]:
    device = db.scalars(select(FgDevice)).one()
    client = as_user(settings, ["Werkbank.Admin"], "fg-regel-admin")
    version = client.get(BOOK).json()["version"]
    body = {
        "book": {**VORGABEN, **change},
        "devices": {str(device.id): "Rand"},
        "version": version,
    }
    response = client.put(BOOK, json=body, headers=HEADERS)
    assert response.status_code == 200, response.text
    data: dict[str, Any] = response.json()
    return data


def collect(db: Session, settings: Settings) -> None:
    runs = collector.collect(db, settings, force=True, transport=sample.sample_transport)
    assert all(run.ok for run in runs)


def edit_policy(pid: int, **change: Any) -> None:
    for item in sample.DEVICES["fw-edge"]["firewall/policy"]:
        if item["policyid"] == pid:
            item.update(change)


def rows_of(client: TestClient) -> dict[int, dict[str, Any]]:
    """Einträge je Policy-ID; 0: Punkte am Gerät selbst."""
    return {row["policy_id"] or 0: row for row in client.get(RULES).json()["rows"]}


@pytest.mark.db
def test_start_new_and_changed_policies(env: tuple[Session, Settings]) -> None:
    db, settings = env
    reader = as_user(settings, READ, "fg-regel-leser")
    empty = reader.get(RULES).json()
    assert empty["configured"] is False and empty["rows"] == []
    assert empty["without_template"] == ["fw-edge"]

    activate(db, settings)
    data = reader.get(RULES).json()
    assert data["configured"] is True and data["can_edit"] is False
    assert data["devices"][0]["policies"] == 4 and data["devices"][0]["fine"] == 0
    assert {rule["code"] for rule in data["rules"]} == {
        "gruppe", "abschluss", "name", "protokoll", "review", "nat", "wege",
    }  # fmt: skip
    # Beim Start ist alles Altbestand, auch die fehlende Abschlussregel am Gerät
    rows = rows_of(reader)
    assert set(rows) == {0, 7, 12, 15, 18}
    assert {row["status"] for row in rows.values()} == {"altbestand"}
    assert rows[0]["title"] == "fw-edge" and rows[0]["issues"][0]["code"] == "abschluss"
    assert list(fortigate_rule_events(db, settings)) == []

    # Geändert: jetzt zu erledigen, mit Verlauf und Glocke. Unverändertes bleibt Altbestand.
    edit_policy(12, comments="Zweck: neu")
    sample.DEVICES["fw-edge"]["firewall/policy"].insert(0, {"policyid": 20, "name": "Neu"})
    collect(db, settings)
    rows = rows_of(reader)
    assert rows[12]["status"] == "jetzt" and rows[12]["why"] == "geaendert"
    assert rows[12]["history"][0]["text"] == "Policy am Gerät geändert"
    assert rows[20]["status"] == "jetzt" and rows[15]["status"] == "altbestand"
    (event,) = fortigate_rule_events(db, settings)
    assert event.link.endswith("regelwerk/punkte?geraet=fw-edge")

    # Gelöscht: Eintrag und Stand verschwinden
    sample.DEVICES["fw-edge"]["firewall/policy"].pop(0)
    collect(db, settings)
    assert 20 not in rows_of(reader)
    assert db.scalar(select(FgRuleState.policy_id).where(FgRuleState.policy_id == 20)) is None


def fortigate_rule_events(db: Session, settings: Settings) -> list[Any]:
    return [
        event
        for event in fortigate_notifications(db, settings, now_utc())
        if event.kind == "monitoring.fortigate_regelwerk"
    ]


@pytest.mark.db
def test_due_review_is_urgent_even_in_legacy(env: tuple[Session, Settings]) -> None:
    db, settings = env
    edit_policy(15, comments="Review: 2026-01-01")
    collect(db, settings)
    activate(db, settings)
    client = as_user(settings, EDIT, "fg-regel-review")
    row = rows_of(client)[15]
    assert (row["status"], row["why"]) == ("jetzt", "review")
    # Steht in den Aufgaben, aber der Altbestand läutet nicht
    assert fortigate_rule_events(db, settings) == []
    tasks = client.get("/api/tasks").json()
    mine = [task for task in tasks["tasks"] if task.get("area") == "FortiGate"]
    assert mine[0]["count"] == 1 and "zustaendig=niemand" in mine[0]["link"]


@pytest.mark.db
def test_without_separate_legacy_everything_is_open(env: tuple[Session, Settings]) -> None:
    db, settings = env
    activate(db, settings, separate_legacy=False)
    client = as_user(settings, READ, "fg-regel-alle")
    assert {row["status"] for row in rows_of(client).values()} == {"jetzt"}


@pytest.mark.db
def test_assign_with_due_date(env: tuple[Session, Settings]) -> None:
    db, settings = env
    activate(db, settings)
    other = as_user(settings, READ, "fg-regel-zustaendig")
    client = as_user(settings, EDIT, "fg-regel-bearbeiter")
    assert "test:fg-regel-zustaendig" in {p["oid"] for p in client.get(f"{RULES}/people").json()}
    key = rows_of(client)[12]["key"]
    today = local_today(now_utc())
    due = (today + timedelta(days=3)).isoformat()
    url = f"{RULES}/entries/{key}"
    body = {"owner_oid": "TEST:FG-Regel-Zustaendig", "due_on": due}
    assert client.put(url, json=body, headers=HEADERS).status_code == 200
    row = rows_of(client)[12]
    assert row["owner"]["oid"] == "test:fg-regel-zustaendig" and row["due_on"] == due
    assert [item["text"][:9] for item in row["history"]] == ["Frist: " + due[8:10], "Zuständig"]
    # Aufgabe bei der Person, mit naher Frist
    task = next(t for t in other.get("/api/tasks").json()["tasks"] if "zustaendig=ich" in t["link"])
    assert task["group"] == "frist" and task["count"] == 1
    (entry,) = task["entries"]
    assert entry["due"] == due and entry["link"].endswith(f"&auswahl={key}")
    assert entry["title"] == f"Policy „{row['title']}“ ans Regelwerk anpassen"
    # Stand der Systeme: nur mit dem Recht auf FortiGate, die Admin-Gruppe allein nicht
    admin = as_user(settings, ["Werkbank.Admin"], "fg-regel-nur-admin")
    assert admin.get("/api/start/systems").json()["systems"] == []
    (system,) = other.get("/api/start/systems").json()["systems"]
    assert (system["name"], system["state"]) == ("FortiGate", "ok")
    db.execute(update(FgRun).values(ok=False, error="keine Antwort"))
    db.commit()
    (system,) = other.get("/api/start/systems").json()["systems"]
    assert (system["text"], system["note"]) == ("Abruf fehlgeschlagen", "fw-edge")
    # Falsche Angaben
    for wrong in (
        {"owner_oid": "gibt-es-nicht"},
        {"due_on": (today - timedelta(days=1)).isoformat()},
        {"due_on": "2999-01-01"},
    ):
        assert client.put(url, json=wrong, headers=HEADERS).status_code == 422
    assert client.put(f"{RULES}/entries/1:999", json={}, headers=HEADERS).status_code == 404
    assert client.put(f"{RULES}/entries/x", json={}, headers=HEADERS).status_code == 422
    # Verstrichene Frist bleibt stehen, wenn sich nur die Person ändert
    state = db.scalars(select(FgRuleState).where(FgRuleState.policy_id == 12)).one()
    state.due_on = today - timedelta(days=2)
    db.commit()
    keep_due = {"owner_oid": "", "due_on": (today - timedelta(days=2)).isoformat()}
    assert client.put(url, json=keep_due, headers=HEADERS).status_code == 200
    # Zuständig sein kann nur, wer das Regelwerk sieht
    as_user(settings, ["Tools.User"], "fg-regel-fremd")
    assert (
        client.put(url, json={"owner_oid": "test:fg-regel-fremd"}, headers=HEADERS).status_code
        == 422
    )


@pytest.mark.db
def test_keep_and_reopen(env: tuple[Session, Settings]) -> None:
    db, settings = env
    activate(db, settings)
    client = as_user(settings, EDIT, "fg-regel-ausnahme")
    row = rows_of(client)[7]
    key = row["key"]
    url = f"{RULES}/entries/{key}/keep"
    assert (
        client.post(
            url, json={"reason": "  ", "version": row["version"]}, headers=HEADERS
        ).status_code
        == 422
    )
    body = {
        "reason": "Altsystem  bis zur\nAblösung",
        "months": 12,
        "version": row["version"],
    }
    assert client.post(url, json=body, headers=HEADERS).status_code == 200
    assert client.post(url, json=body, headers=HEADERS).status_code == 409
    row = rows_of(client)[7]
    assert row["status"] == "gelassen" and row["kept"]["reason"] == "Altsystem bis zur Ablösung"
    assert row["kept"]["by"]["oid"] == "test:fg-regel-ausnahme"
    assert client.put(f"{RULES}/entries/{key}", json={}, headers=HEADERS).status_code == 409
    assert client.get(RULES).json()["devices"][0]["fine"] == 1

    assert client.delete(url, headers=HEADERS).status_code == 200
    assert client.delete(url, headers=HEADERS).status_code == 409
    assert rows_of(client)[7]["status"] == "altbestand"

    # Ändert sich die Policy, endet die Ausnahme, und das steht im Audit
    client.post(url, json=body, headers=HEADERS)
    edit_policy(7, logtraffic="utm")
    collect(db, settings)
    row = rows_of(client)[7]
    assert row["status"] == "jetzt" and row["kept"] is None
    assert row["history"][0]["text"].startswith("Ausnahme beendet: Die Policy")
    audit = db.scalars(
        select(AuditLog).where(AuditLog.action == "fortigate.regelwerk_ausnahme_entfernt")
    ).all()
    assert (audit[-1].details or {})["grund"] == "geaendert"


@pytest.mark.db
def test_kept_ends_with_time_or_new_issue(env: tuple[Session, Settings]) -> None:
    db, settings = env
    activate(db, settings)
    client = as_user(settings, EDIT, "fg-regel-frist")
    rows = rows_of(client)
    for pid in (7, 12):
        url = f"{RULES}/entries/{rows[pid]['key']}/keep"
        body = {"reason": "gewollt", "months": 6, "version": rows[pid]["version"]}
        assert client.post(url, json=body, headers=HEADERS).status_code == 200
    state = db.scalars(select(FgRuleState).where(FgRuleState.policy_id == 7)).one()
    state.kept_until = local_today(now_utc()) - timedelta(days=1)
    db.commit()
    assert rows_of(client)[7]["status"] == "altbestand"
    # Eine zusätzliche Vorgabe ergibt einen neuen Punkt: wieder offen
    activate(db, settings, disabled=["zone", "objekte", "profile", "offen", "befristung"])
    row = rows_of(client)[12]
    assert row["status"] == "altbestand"
    assert row["history"][0]["text"].startswith("Ausnahme beendet: Ein weiterer")


@pytest.mark.db
def test_fixed_policy_leaves_list(env: tuple[Session, Settings]) -> None:
    db, settings = env
    activate(db, settings)
    client = as_user(settings, EDIT, "fg-regel-fertig")
    key = rows_of(client)[12]["key"]
    client.put(
        f"{RULES}/entries/{key}", json={"owner_oid": "test:fg-regel-fertig"}, headers=HEADERS
    )
    edit_policy(12, name="10_CLT-INET_Web")
    collect(db, settings)
    assert 12 not in rows_of(client)
    state = db.scalars(select(FgRuleState).where(FgRuleState.policy_id == 12)).one()
    assert state.owner_id is None and state.open_since is None and state.legacy is False
    # Nur Lesen reicht nicht zum Ändern; ohne Recht sieht man nichts
    gone = client.put(f"{RULES}/entries/{key}", json={}, headers=HEADERS)
    assert gone.status_code == 404


@pytest.mark.db
def test_rights(env: tuple[Session, Settings]) -> None:
    db, settings = env
    activate(db, settings)
    reader = as_user(settings, READ, "fg-regel-nurlesen")
    key = rows_of(reader)[12]["key"]
    entry = f"{RULES}/entries/{key}"
    bulk = {"keys": [key], "field": "owner", "value": ""}
    for client in (reader, as_user(settings, ["Werkbank.Admin"], "fg-regel-admin2")):
        assert client.put(entry, json={}, headers=HEADERS).status_code == 403
        assert (
            client.post(f"{entry}/keep", json={"reason": "x"}, headers=HEADERS).status_code == 403
        )
        assert client.delete(f"{entry}/keep", headers=HEADERS).status_code == 403
        assert client.get(f"{RULES}/people").status_code == 403
        for path in ("preview", "apply"):
            assert (
                client.post(f"{RULES}/bulk/{path}", json=bulk, headers=HEADERS).status_code == 403
            )
    admin_only = as_user(settings, ["Werkbank.Admin"], "fg-regel-admin2")
    assert admin_only.get(RULES).status_code == 403
    assert (
        admin_only.post(f"{RULES}/export.xlsx", json={"keys": []}, headers=HEADERS).status_code
        == 403
    )
    editor = as_user(settings, EDIT, "fg-regel-editor2")
    assert editor.get(BOOK).status_code == 403
    assert editor.put(BOOK, json={"book": VORGABEN}, headers=HEADERS).status_code == 403
    assert (
        editor.post(f"{BOOK}/preview", json={"book": VORGABEN}, headers=HEADERS).status_code == 403
    )


@pytest.mark.db
def test_bulk_and_export(env: tuple[Session, Settings]) -> None:
    db, settings = env
    activate(db, settings)
    client = as_user(settings, EDIT, "fg-regel-mehrfach")
    rows = rows_of(client)
    keys = {pid: row["key"] for pid, row in rows.items()}
    wanted = [keys[7], keys[12], "1:4711"]
    body = {"keys": wanted, "field": "owner", "value": "test:fg-regel-mehrfach"}
    preview = client.post(f"{RULES}/bulk/preview", json=body, headers=HEADERS).json()
    assert preview["total"] == 3 and preview["affected"] == 2
    assert {"kind": "nicht_moeglich", "count": 1, "reason": "nicht mehr offen"} in preview["groups"]
    assert rows_of(client)[7]["owner"] is None
    done = client.post(f"{RULES}/bulk/apply", json=body, headers=HEADERS).json()
    assert (done["affected"], done["skipped"]) == (2, 1)
    again = client.post(f"{RULES}/bulk/preview", json=body, headers=HEADERS).json()
    assert again["affected"] == 0

    kept: dict[str, Any] = {
        "keys": [keys[7]],
        "field": "keep",
        "value": "gewollt",
        "months": 0,
        "versions": {keys[7]: rows[7]["version"]},
    }
    assert client.post(f"{RULES}/bulk/apply", json=kept, headers=HEADERS).json()["affected"] == 1
    due = {"keys": wanted[:2], "field": "due", "value": "2020-01-01"}
    assert client.post(f"{RULES}/bulk/preview", json=due, headers=HEADERS).status_code == 422
    due["value"] = (local_today(now_utc()) + timedelta(days=30)).isoformat()
    result = client.post(f"{RULES}/bulk/apply", json=due, headers=HEADERS).json()
    assert (result["affected"], result["skipped"]) == (1, 1)
    for wrong in ({"field": "keep", "value": ""}, {"field": "due", "value": "x"}, {"keys": ["a"]}):
        broken = {"keys": [keys[7]], "field": "owner", **wrong}
        assert client.post(f"{RULES}/bulk/apply", json=broken, headers=HEADERS).status_code == 422

    export = client.post(
        f"{RULES}/export.xlsx", json={"keys": [keys[12], keys[7]]}, headers=HEADERS
    )
    # Im Audit steht, für welche Policies und wie lange
    done_audit = [
        entry.details or {}
        for entry in db.scalars(select(AuditLog).where(AuditLog.object_id == "mehrere"))
    ]
    exception = next(d for d in reversed(done_audit) if d.get("feld") == "Bewusst so lassen")
    assert exception["policies"] == [keys[7]] and exception["monate"] == "unbegrenzt"
    assert exception["regeln"]
    lines = sheet_rows(export.content)
    assert [line[1] for line in lines[1:]] == ["12", "7"]
    assert "gewollt" in lines[2] and "unbegrenzt" in lines[2]


@pytest.mark.db
def test_admin_rulebook(env: tuple[Session, Settings]) -> None:
    db, settings = env
    client = as_user(settings, ["Werkbank.Admin"], "fg-regel-verwaltung")
    data = client.get(BOOK).json()
    assert data["saved"] is False and data["devices"][0]["template"] == ""
    device = data["devices"][0]["id"]
    body = {"book": VORGABEN, "devices": {device: "Rand"}}
    preview = client.post(f"{BOOK}/preview", json=body, headers=HEADERS)
    assert (preview.json()["policies"], preview.json()["open"]) == (4, 4)
    assert preview.json()["book"]["naming"]["max_length"] == 35
    # Die Vorschau speichert nichts
    assert client.get(BOOK).json()["saved"] is False
    assert db.scalars(select(FgRuleState)).all() == []

    body["version"] = data["version"]
    saved = client.put(BOOK, json=body, headers=HEADERS).json()
    assert saved["saved"] is True and saved["devices"][0]["template"] == "Rand"
    # Dieselbe Form lässt sich wieder einlesen
    round_trip = {"book": saved["book"], "devices": {device: ""}, "version": data["version"]}
    # Mit dem alten Stand überschreibt niemand die Änderung eines anderen
    assert client.put(BOOK, json=round_trip, headers=HEADERS).status_code == 409
    round_trip["version"] = saved["version"]
    response = client.put(BOOK, json=round_trip, headers=HEADERS)
    assert response.status_code == 200
    version = response.json()["version"]
    assert {tuple(row.codes) for row in db.scalars(select(FgRuleState))} == {()}
    for wrong in (
        {"book": VORGABEN, "devices": {device: "Gibtsnicht"}},
        {"book": VORGABEN, "devices": {"999999": "Rand"}},
        {"book": {**VORGABEN, "extra": 1}},
    ):
        wrong["version"] = version
        assert client.put(BOOK, json=wrong, headers=HEADERS).status_code == 422
    # Eine falsche Datei bekommt eine Meldung mit der Stelle, ohne ihren Inhalt
    group = {"name": "10_A", "kind": "geheimer-inhalt"}
    broken = {"templates": [{"name": "Rand", "groups": [group]}]}
    answer = client.post(f"{BOOK}/preview", json={"book": broken}, headers=HEADERS)
    assert answer.status_code == 422
    assert "templates, 1, groups, 1, kind" in answer.json()["detail"]
    assert "geheimer-inhalt" not in answer.text
    double = {"templates": [{"name": "Rand", "groups": [{"name": "A"}, {"name": "a"}]}]}
    answer = client.post(f"{BOOK}/preview", json={"book": double}, headers=HEADERS)
    assert "steht eine Gruppe doppelt" in answer.json()["detail"]
    changed = [
        entry.details or {}
        for entry in db.scalars(
            select(AuditLog)
            .where(AuditLog.action == "einstellungen.fortigate_regelwerk_geaendert")
            .order_by(AuditLog.id)
        )
    ]
    # Das Audit nennt, was sich geändert hat, nicht den Inhalt
    assert changed[-2]["vorlagen_geaendert"] == ["Innen", "Rand"]
    assert "Rand: 90_ABSCHLUSS" in changed[-2]["gruppen_geaendert"]
    assert "templates" in changed[-2]["abschnitte"]
    assert changed[-1]["abschnitte"] == []


@pytest.mark.db
def test_removed_person_leaves_no_name(env: tuple[Session, Settings]) -> None:
    db, settings = env
    activate(db, settings)
    person = User(
        entra_oid="test:fg-regel-weg", display_name="Weg Beispiel", last_roles=["FortiGate.Reader"]
    )
    db.add(person)
    db.commit()
    client = as_user(settings, EDIT, "fg-regel-bleibt")
    key = rows_of(client)[12]["key"]
    client.put(f"{RULES}/entries/{key}", json={"owner_oid": "test:fg-regel-weg"}, headers=HEADERS)
    db.delete(person)
    db.commit()
    row = rows_of(client)[12]
    assert row["owner"] is None
    assert row["history"][0]["text"] == "Zuständig: unbekannt"


@pytest.mark.db
def test_tracking_twice_changes_nothing(env: tuple[Session, Settings]) -> None:
    db, settings = env
    activate(db, settings)

    def snapshot() -> list[Any]:
        db.expire_all()
        return [
            (row.policy_id, row.digest, row.legacy, row.open_since, row.history)
            for row in db.scalars(select(FgRuleState).order_by(FgRuleState.policy_id))
        ]

    before = snapshot()
    track_rules(db, now_utc() + timedelta(hours=1))
    db.commit()
    assert snapshot() == before


@pytest.mark.db
def test_keep_only_for_the_version_seen(env: tuple[Session, Settings]) -> None:
    """Angriff: Zwischen Laden und Entscheiden wird die Policy weiter geöffnet."""
    db, settings = env
    activate(db, settings)
    client = as_user(settings, EDIT, "fg-regel-fassung")
    seen = rows_of(client)[7]
    edit_policy(7, logtraffic="utm")
    collect(db, settings)
    url = f"{RULES}/entries/{seen['key']}/keep"
    body = {"reason": "gewollt", "version": seen["version"]}
    answer = client.post(url, json=body, headers=HEADERS)
    assert answer.status_code == 409 and "geändert" in answer.json()["detail"]
    assert client.post(url, json={"reason": "gewollt"}, headers=HEADERS).status_code == 422
    for versions in ({}, {seen["key"]: seen["version"]}):
        bulk = {"keys": [seen["key"]], "field": "keep", "value": "gewollt", "versions": versions}
        result = client.post(f"{RULES}/bulk/apply", json=bulk, headers=HEADERS).json()
        assert (result["affected"], result["skipped"]) == (0, 1)
    assert rows_of(client)[7]["kept"] is None


@pytest.mark.db
def test_reason_needs_visible_text(env: tuple[Session, Settings]) -> None:
    db, settings = env
    activate(db, settings)
    client = as_user(settings, EDIT, "fg-regel-grund")
    row = rows_of(client)[7]
    url = f"{RULES}/entries/{row['key']}/keep"
    versions = {row["key"]: row["version"]}
    for reason in ("\u200b\u200b\u200b", "\x00\x00\x00", "a\u202e\u2066b", "\u2028" * 5):
        body = {"reason": reason, "version": row["version"]}
        assert client.post(url, json=body, headers=HEADERS).status_code == 422
        bulk = {"keys": [row["key"]], "field": "keep", "value": reason, "versions": versions}
        assert client.post(f"{RULES}/bulk/apply", json=bulk, headers=HEADERS).status_code == 422
    body = {"reason": "Alt\x00\u200bsystem", "version": row["version"]}
    assert client.post(url, json=body, headers=HEADERS).status_code == 200
    assert rows_of(client)[7]["kept"]["reason"] == "Altsystem"


@pytest.mark.db
def test_dotless_i_in_comment_breaks_nothing(env: tuple[Session, Settings]) -> None:
    """Angriff: Ein Kommentar, der nur ohne Groß- und Kleinschreibung zum Feld passt."""
    db, settings = env
    edit_policy(7, comments="Rev\u0131ew: 2020-01-01")
    collect(db, settings)
    activate(db, settings, disabled=["zone"])
    client = as_user(settings, READ, "fg-regel-i")
    assert client.get(RULES).status_code == 200


@pytest.mark.db
def test_failing_rulebook_does_not_stop_collecting(
    env: tuple[Session, Settings], monkeypatch: pytest.MonkeyPatch
) -> None:
    db, settings = env
    activate(db, settings)

    def broken(*_args: Any) -> None:
        raise RuntimeError("kaputt")

    monkeypatch.setattr(rulestate, "track_rules", broken)
    edit_policy(7, logtraffic="utm")
    collect(db, settings)
    monkeypatch.undo()
    # Der neue Stand ist gespeichert, der nächste Lauf holt das Regelwerk nach
    collect(db, settings)
    assert rows_of(as_user(settings, READ, "fg-regel-lauf"))[7]["status"] == "jetzt"
