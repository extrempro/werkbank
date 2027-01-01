"""Lizenzverwaltung: Konten ohne Stelle, Arten, Vorschläge, Glocke und Aufgabe."""

from collections.abc import Collection, Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_licensing import (
    GROUP_FULL,
    FakeDirectory,
    clean_positions,
    overrides,
)
from tests.test_m365_api import ORIGIN, client_for
from werkbank.config import Settings
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.db import get_sessionmaker
from werkbank.modules.inventory.exits import candidates
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.licensing import deviations
from werkbank.modules.licensing.accounts import (
    DELETED_KEEP,
    account_notifications,
    account_tasks,
    planned_accounts,
    refresh_accounts,
    suggest,
    today_local,
    without_position,
)
from werkbank.modules.licensing.deviations import compute, record_seen
from werkbank.modules.licensing.entra import (
    PEOPLE_PAGES,
    GraphLicenseDirectory,
    Member,
    get_directory,
)
from werkbank.modules.licensing.models import (
    LicAccount,
    LicAccountEvent,
    LicAccountKind,
    LicDeviationSeen,
    LicGroupMember,
    LicPackage,
    LicQuota,
    LicQuotaMember,
)
from werkbank.modules.m365_config.utcm import UtcmError
from werkbank.modules.responsibilities.positions import move_entries

BASE = "/api/licensing/accounts"
HEADERS = {"Origin": ORIGIN}
INA = "a1111111-1111-1111-1111-111111111111"
TEST = "a2222222-2222-2222-2222-222222222222"
SVC = "a3333333-3333-3333-3333-333333333333"
ROOM = "a4444444-4444-4444-4444-444444444444"
GUEST = "b1111111-1111-1111-1111-111111111111"


def member(oid: str, name: str, upn: str, enabled: bool = True) -> Member:
    return Member(oid, name, upn, "", "", enabled)


MEMBERS = [
    member(INA, "Ina Beispiel", "ina@example.com"),
    member(TEST, "Test Konto", "test.konto@example.com"),
    member(SVC, "Scanner", "svc-scan@example.com"),
    member(ROOM, "Raum A 101", "raum-a101@example.com", enabled=False),
]


class Directory(FakeDirectory):
    def __init__(self) -> None:
        super().__init__()
        self.people = list(MEMBERS)
        self.guests: list[Member] = []

    def users(self) -> list[Member]:
        self._check()
        return self.people

    def lookup(self, oids: Collection[str]) -> list[Member]:
        self._check()
        return [row for row in [*self.people, *self.guests] if row.oid in oids]


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        for model in (LicAccountEvent, LicAccount, LicQuotaMember, LicQuota, LicGroupMember):
            db_session.execute(delete(model))
        db_session.execute(delete(LicDeviationSeen))
        db_session.execute(delete(LicPackage))
        db_session.execute(delete(LicAccountKind).where(LicAccountKind.name.like("Probe%")))
        clean_positions(db_session)
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


def kind_id(db: Session, name: str) -> int:
    value = db.scalar(select(LicAccountKind.id).where(LicAccountKind.name == name))
    assert value is not None
    return value


@pytest.fixture
def directory() -> Directory:
    return Directory()


def client(roles: list[str], directory: Directory) -> TestClient:
    result = client_for(roles, "konten-" + "-".join(roles).lower().replace(".", ""))
    overrides(result)[get_directory] = lambda: directory
    return result


@pytest.mark.db
def test_default_kinds_and_suggestions(db: Session, directory: Directory) -> None:
    names = [row.name for row in db.scalars(select(LicAccountKind).order_by(LicAccountKind.sort))]
    assert names[0] == "Person ohne Stelle" and names[-1] == "Sonstiges"
    assert "Admin-Konto IT" in names and "Raum-/Gerätepostfach" in names
    refresh_accounts(db, directory)
    db.commit()
    all_kinds = list(db.scalars(select(LicAccountKind).order_by(LicAccountKind.sort)))
    by_oid = {row.oid: row for row in db.scalars(select(LicAccount))}
    found = {oid: getattr(suggest(row, all_kinds), "name", None) for oid, row in by_oid.items()}
    assert found == {
        INA: None,
        TEST: "Testkonto",
        SVC: "Dienstkonto",
        ROOM: "Raum-/Gerätepostfach",
    }


@pytest.mark.db
def test_refresh_baseline_and_gone(db: Session, directory: Directory) -> None:
    assert refresh_accounts(db, directory) == 4
    db.commit()
    assert all(row.baseline for row in db.scalars(select(LicAccount)))
    directory.people = [
        *MEMBERS[:3],
        member("a5555555-5555-5555-5555-555555555555", "Neu", "n@example.com"),
    ]
    refresh_accounts(db, directory)
    db.commit()
    rows = {row.oid: row for row in db.scalars(select(LicAccount))}
    assert ROOM not in rows
    assert rows["a5555555-5555-5555-5555-555555555555"].baseline is False
    # Leere Antwort: nichts wegwerfen
    directory.people = []
    assert refresh_accounts(db, directory) == 0
    db.commit()
    assert len(list(db.scalars(select(LicAccount)))) == 4


@pytest.mark.db
def test_without_position_skips_positions_and_quotas(db: Session, directory: Directory) -> None:
    refresh_accounts(db, directory)
    db.add(
        InventoryPosition(
            number="KT-1", name="Stelle A", person_oid=INA.upper(), person_name="Ina Beispiel"
        )
    )
    quota = LicQuota(department_id=_department(db), name="Kontingent", amount=1)
    db.add(quota)
    db.flush()
    db.add(LicQuotaMember(quota_id=quota.id, person_oid=SVC))
    db.commit()
    assert {row.oid for row in without_position(db)} == {TEST, ROOM}


@pytest.mark.db
def test_quota_members_follow_entra(db: Session, directory: Directory) -> None:
    quota = LicQuota(department_id=_department(db), name="Kontingent", amount=2)
    db.add(quota)
    db.flush()
    db.add(LicQuotaMember(quota_id=quota.id, person_oid=INA.upper(), person_name="Alter Name"))
    db.add(LicQuotaMember(quota_id=quota.id, person_oid=SVC, person_name="Scanner"))
    db.commit()

    def entries() -> dict[str, LicQuotaMember]:
        db.expire_all()
        return {row.person_oid.lower(): row for row in db.scalars(select(LicQuotaMember))}

    # Name und Anmeldename nachziehen; das gelöschte Konto bleibt zunächst stehen
    directory.people = [row for row in MEMBERS if row.oid != SVC]
    refresh_accounts(db, directory)
    db.commit()
    ina, gone = entries()[INA], entries()[SVC]
    assert (ina.person_name, ina.person_upn) == ("Ina Beispiel", "ina@example.com")
    assert ina.missing_since is None and gone.missing_since is not None
    reader = client(["Lizenzen.Leser"], directory)
    shown = reader.get("/api/licensing/quotas").json()[0]["members"]
    assert [bool(row["removed_on"]) for row in shown] == [False, True]

    # Wiederhergestellt: die Frist beginnt von vorn
    gone.missing_since = now_utc() - DELETED_KEEP - timedelta(minutes=1)
    db.commit()
    directory.people = list(MEMBERS)
    refresh_accounts(db, directory)
    db.commit()
    assert entries()[SVC].missing_since is None

    # Knapp vor Ablauf bleibt der Eintrag, eine leere Antwort entfernt nie etwas
    directory.people = [row for row in MEMBERS if row.oid != SVC]
    entries()[SVC].missing_since = now_utc() - DELETED_KEEP + timedelta(minutes=5)
    db.commit()
    refresh_accounts(db, directory)
    db.commit()
    entries()[SVC].missing_since = now_utc() - DELETED_KEEP - timedelta(minutes=1)
    db.commit()
    directory.people = []
    refresh_accounts(db, directory)
    db.commit()
    assert set(entries()) == {INA, SVC}

    directory.people = [row for row in MEMBERS if row.oid != SVC]
    refresh_accounts(db, directory)
    db.commit()
    assert set(entries()) == {INA}


def _department(db: Session) -> int:
    from werkbank.modules.inventory.models import InventoryDepartment

    row = InventoryDepartment(name="Abt Konten")
    db.add(row)
    db.flush()
    return row.id


@pytest.mark.db
def test_rights(db: Session, directory: Directory) -> None:
    refresh_accounts(db, directory)
    db.commit()
    row_id = db.scalar(select(LicAccount.id).where(LicAccount.oid == TEST))
    body: dict[str, Any] = {"kind_id": kind_id(db, "Testkonto"), "reason": "Testkonto der IT"}
    for roles in (["Tenant.Reader"], ["Bestand.Editor"]):
        other = client(roles, directory)
        assert other.get(BASE).status_code == 403
    reader = client(["Lizenzen.Leser"], directory)
    listed = reader.get(BASE)
    assert listed.status_code == 200 and listed.json()["can_edit"] is False
    assert reader.put(f"{BASE}/{row_id}", json=body, headers=HEADERS).status_code == 403
    assert reader.post(f"{BASE}/kinds", json={"name": "Probe"}, headers=HEADERS).status_code == 403
    assert reader.post(f"{BASE}/refresh", headers=HEADERS).status_code == 403
    for roles in (["Werkbank.Admin"], ["Lizenzen.Verwaltung"]):
        editor = client(roles, directory)
        assert editor.get(BASE).json()["can_edit"] is True
        saved = editor.put(f"{BASE}/{row_id}", json=body, headers=HEADERS)
        assert saved.status_code == 200
        body["seen"] = saved.json()["classified_at"]


def holder(db: Session, number: str = "KT-9", person: str = "Uwe Muster") -> InventoryPosition:
    """Stelle, die zuständig sein soll."""
    row = InventoryPosition(number=number, name="Betrieb", person_text=person)
    db.add(row)
    db.commit()
    return row


@pytest.mark.db
def test_classify_reopen_and_events(db: Session, directory: Directory) -> None:
    api = client(["Lizenzen.Verwaltung"], directory)
    listed = api.post(f"{BASE}/refresh", headers=HEADERS).json()
    assert listed["counts"] == {"offen": 4, "faellig": 0, "lizenz": 0, "eingeordnet": 0}
    test_row = next(item for item in listed["items"] if item["oid"] == TEST)
    assert test_row["suggestion"]["kind_name"] == "Testkonto"
    url = f"{BASE}/{test_row['id']}"
    later = (date.today() + timedelta(days=30)).isoformat()
    place = holder(db)
    body = {
        "kind_id": kind_id(db, "Testkonto"),
        "reason": "Testkonto für Updates",
        "responsible_position_id": place.id,
        "recheck_on": later,
    }
    # Grund ist Pflicht, Datum in der Zukunft, Stelle muss es geben
    assert api.put(url, json={**body, "reason": " "}, headers=HEADERS).status_code == 422
    past = {**body, "recheck_on": date.today().isoformat()}
    assert api.put(url, json=past, headers=HEADERS).status_code == 422
    nobody = {**body, "responsible_position_id": place.id + 999}
    assert api.put(url, json=nobody, headers=HEADERS).status_code == 422
    # Eine Person direkt geht neu nicht mehr
    direct = {**body, "responsible_position_id": None, "responsible_oid": INA}
    assert api.put(url, json=direct, headers=HEADERS).status_code == 422
    saved = api.put(url, json=body, headers=HEADERS)
    assert saved.status_code == 200, saved.text
    data = saved.json()
    assert data["status"] == "eingeordnet" and data["kind_name"] == "Testkonto"
    assert data["responsible"] == {
        "id": place.id,
        "label": "KT-9 Betrieb",
        "person": "Uwe Muster",
        "oid": None,
        "link": None,
    }
    assert data["responsible_name"] == "" and data["license_wanted"] is False
    # Den Link zur Stelle gibt es nur mit Leserecht im IT-Bestand
    both = client(["Lizenzen.Leser", "Bestand.Reader"], directory).get(BASE).json()["items"]
    linked = next(item for item in both if item["oid"] == TEST)["responsible"]
    assert linked["link"] == f"/bestand/stellen/{place.id}"
    # Solange die Stelle zuständig ist, lässt sie sich nicht löschen
    inventory = client(["Bestand.Editor"], directory)
    blocked = inventory.delete(f"/api/inventory/positions/{place.id}", headers=HEADERS)
    assert blocked.status_code == 409 and "Konten ohne Stelle" in blocked.json()["detail"]
    duties = inventory.get(f"/api/inventory/positions/{place.id}/links").json()["duties"]
    assert duties == []
    seen_by = client(["Bestand.Reader", "Lizenzen.Leser"], directory)
    duties = seen_by.get(f"/api/inventory/positions/{place.id}/links").json()["duties"]
    assert [(duty["kind"], duty["name"]) for duty in duties] == [("konto", "Test Konto")]
    assert data["suggestion"] is None and data["classified_by"]
    events = api.get(f"{url}/events").json()
    assert "Eingeordnet als Testkonto" in events[0]["text"]
    assert "zuständig KT-9 Betrieb" in events[0]["text"]
    # In Gebrauch: Art lässt sich nicht löschen
    assert api.delete(f"{BASE}/kinds/{body['kind_id']}", headers=HEADERS).status_code == 409
    # Ohne den aktuellen Stand nicht: Sonst ginge eine fremde Einordnung verloren
    assert api.delete(f"{url}/classification", headers=HEADERS).status_code == 409
    seen = {"seen": saved.json()["classified_at"]}
    reopened = api.delete(f"{url}/classification", params=seen, headers=HEADERS)
    assert reopened.status_code == 200 and reopened.json()["status"] == "offen"
    assert api.delete(f"{url}/classification", headers=HEADERS).status_code == 409
    assert len(api.get(f"{url}/events").json()) == 2
    assert api.put(f"{BASE}/999999", json=body, headers=HEADERS).status_code == 404


@pytest.mark.db
def test_classify_conflict_when_placed(db: Session, directory: Directory) -> None:
    refresh_accounts(db, directory)
    db.add(
        InventoryPosition(number="KT-2", name="Stelle", person_oid=INA, person_name="Ina Beispiel")
    )
    db.commit()
    row_id = db.scalar(select(LicAccount.id).where(LicAccount.oid == INA))
    api = client(["Lizenzen.Verwaltung"], directory)
    body = {"kind_id": kind_id(db, "Sonstiges"), "reason": "egal"}
    assert api.put(f"{BASE}/{row_id}", json=body, headers=HEADERS).status_code == 409


@pytest.mark.db
def test_bulk_suggestions_and_export(db: Session, directory: Directory) -> None:
    api = client(["Werkbank.Admin"], directory)
    items = api.post(f"{BASE}/refresh", headers=HEADERS).json()["items"]
    ids = [item["id"] for item in items]
    body = {"ids": ids, "reason": "Nach Namensmuster"}
    preview = api.post(f"{BASE}/bulk/preview", json=body, headers=HEADERS).json()
    assert preview["affected"] == 3
    assert {"kind": "nicht_moeglich", "count": 1, "reason": "kein Vorschlag"} in preview["groups"]
    result = api.post(f"{BASE}/bulk/apply", json=body, headers=HEADERS).json()
    assert result == {"affected": 3, "unchanged": 0, "skipped": 1, "queued": False}
    db.expire_all()
    rows = {row.oid: row for row in db.scalars(select(LicAccount))}
    svc_kind = rows[SVC].kind
    assert svc_kind is not None and svc_kind.name == "Dienstkonto"
    assert rows[INA].kind_id is None
    # Feste Art für die Auswahl
    fixed = {**body, "ids": [rows[INA].id], "kind_id": kind_id(db, "Person ohne Stelle")}
    assert api.post(f"{BASE}/bulk/apply", json=fixed, headers=HEADERS).json()["affected"] == 1
    # Unbekannte IDs: neu laden
    wrong = {**body, "ids": [999999]}
    assert api.post(f"{BASE}/bulk/preview", json=wrong, headers=HEADERS).status_code == 422
    export = api.post(f"{BASE}/export", json={}, headers=HEADERS)
    assert export.status_code == 200
    assert export.headers["content-type"].startswith("application/vnd.openxmlformats")


@pytest.mark.db
def test_bulk_responsible_and_recheck(db: Session, directory: Directory) -> None:
    api = client(["Werkbank.Admin"], directory)
    api.post(f"{BASE}/refresh", headers=HEADERS)
    row = db.scalars(select(LicAccount).where(LicAccount.oid == INA)).one()
    later = today_local() + timedelta(days=30)
    base = {"ids": [row.id], "kind_id": kind_id(db, "Person ohne Stelle"), "reason": "Sammlung"}

    def apply(extra: dict[str, object]) -> dict[str, int]:
        db.expire_all()
        seen = {row.id: row.classified_at.isoformat() if row.classified_at else None}
        done = api.post(f"{BASE}/bulk/apply", json={**base, "seen": seen, **extra}, headers=HEADERS)
        assert done.status_code == 200, done.text
        db.expire_all()
        result: dict[str, int] = done.json()
        return result

    place = holder(db).id
    both: dict[str, object] = {"responsible_position_id": place, "recheck_on": later.isoformat()}
    assert apply(both)["affected"] == 1
    assert (row.responsible_position_id, row.recheck_on) == (place, later)
    # Ohne Angabe bleibt beides; gleiche Art und Lizenz ist dann „schon so“
    assert apply({}) == {"affected": 0, "unchanged": 1, "skipped": 0, "queued": False}
    assert (row.responsible_position_id, row.recheck_on) == (place, later)
    # Nur eins davon neu setzen, das andere bleibt
    newer = later + timedelta(days=1)
    assert apply({"recheck_on": newer.isoformat()})["affected"] == 1
    assert (row.responsible_position_id, row.recheck_on) == (place, newer)
    # Wer zuständig ist, steht im Verlauf
    texts = [event["text"] for event in api.get(f"{BASE}/{row.id}/events").json()]
    assert "zuständig KT-9 Betrieb" in texts[0]
    # Vergangenes Datum, unbekannte Stelle: abgelehnt, schon in der Vorschau
    invalid: list[dict[str, object]] = [
        {"recheck_on": today_local().isoformat()},
        {"responsible_position_id": place + 999},
        {"responsible_position_id": 0},
    ]
    service = db.scalars(select(LicAccount).where(LicAccount.oid == SVC)).one()
    service.enabled = False
    db.commit()
    for extra in invalid:
        for step in ("preview", "apply"):
            response = api.post(f"{BASE}/bulk/{step}", json={**base, **extra}, headers=HEADERS)
            assert response.status_code == 422, (extra, step)


@pytest.mark.db
def test_bulk_only_shown_suggestion(db: Session, directory: Directory) -> None:
    """Passt der angezeigte Vorschlag nicht mehr, wird das Konto übersprungen."""
    api = client(["Werkbank.Admin"], directory)
    api.post(f"{BASE}/refresh", headers=HEADERS)
    row = db.scalars(select(LicAccount).where(LicAccount.oid == SVC)).one()
    body: dict[str, object] = {"ids": [row.id], "reason": "Nach Vorschlag"}
    stale = {**body, "suggested": {row.id: kind_id(db, "Sonstiges")}}
    preview = api.post(f"{BASE}/bulk/preview", json=stale, headers=HEADERS).json()
    assert preview["affected"] == 0
    assert "Vorschlag inzwischen geändert" in [row["reason"] for row in preview["groups"]]
    assert api.post(f"{BASE}/bulk/apply", json=stale, headers=HEADERS).json()["affected"] == 0
    shown = {**body, "suggested": {row.id: kind_id(db, "Dienstkonto")}}
    assert api.post(f"{BASE}/bulk/apply", json=shown, headers=HEADERS).json()["affected"] == 1


@pytest.mark.db
def test_kinds_crud(db: Session, directory: Directory) -> None:
    api = client(["Lizenzen.Verwaltung"], directory)
    created = api.post(
        f"{BASE}/kinds",
        json={"name": "Probe Art", "patterns": [" Probe-* ", "probe-*", ""], "sort": 5},
        headers=HEADERS,
    )
    assert created.status_code == 201, created.text
    row = next(item for item in created.json() if item["name"] == "Probe Art")
    assert row["patterns"] == ["probe-*"]
    assert api.post(f"{BASE}/kinds", json={"name": "probe art"}, headers=HEADERS).status_code == 409
    bad = api.post(f"{BASE}/kinds", json={"name": "Probe X", "patterns": ["**"]}, headers=HEADERS)
    assert bad.status_code == 422
    changed = api.put(
        f"{BASE}/kinds/{row['id']}",
        json={"name": "Probe Neu", "patterns": [], "sort": 1},
        headers=HEADERS,
    )
    assert any(item["name"] == "Probe Neu" for item in changed.json())
    assert api.delete(f"{BASE}/kinds/{row['id']}", headers=HEADERS).status_code == 200


def _user(roles: tuple[str, ...]) -> CurrentUser:
    import uuid

    now = datetime.now(UTC)
    return CurrentUser(uuid.uuid4(), uuid.uuid4(), "Rita", None, roles, now, now)


@pytest.mark.db
def test_notifications_and_tasks(db: Session, directory: Directory) -> None:
    settings = Settings(environment="test")
    now = datetime.now(UTC)
    assert list(account_notifications(db, settings, now)) == []
    refresh_accounts(db, directory)
    db.commit()
    # Ausgangsstand: keine Meldung, aber eine Aufgabe
    assert list(account_notifications(db, settings, now)) == []
    tasks = account_tasks(db, _user(("Werkbank.Admin",)), settings)
    assert tasks[0].count == 4 and tasks[0].link == "/m365/lizenzverwaltung/konten"
    assert account_tasks(db, _user(("Lizenzen.Leser",)), settings) == []
    directory.people = [
        *MEMBERS,
        member("a5555555-5555-5555-5555-555555555555", "Neu", "n@example.com"),
    ]
    refresh_accounts(db, directory)
    db.commit()
    events = list(account_notifications(db, settings, now))
    assert [event.key for event in events] == ["neu:a5555555-5555-5555-5555-555555555555"]
    # Erneut prüfen fällig
    row = db.scalar(select(LicAccount).where(LicAccount.oid == TEST))
    assert row is not None
    row.kind_id = kind_id(db, "Testkonto")
    row.reason = "x"
    row.recheck_on = now.date()
    db.commit()
    keys = {event.key for event in account_notifications(db, settings, now)}
    assert f"pruefen:{TEST}:{now.date().isoformat()}" in keys


@pytest.mark.db
def test_wanted_package_counts_as_planned(db: Session, directory: Directory) -> None:
    """Konten ohne Stelle klärt man samt Lizenz nur hier; das gewollte Paket zählt als geplant."""
    manager = client(["Lizenzen.Verwaltung"], directory)
    directory.member_lists = {
        GROUP_FULL: [
            member(SVC, "Scanner", "svc-scan@example.com"),
            member("c1111111-1111-1111-1111-111111111111", "Gast", "gast@example.com"),
        ]
    }
    created = manager.post(
        "/api/licensing/packages",
        json={"name": "E3 full", "group_oid": GROUP_FULL},
        headers=HEADERS,
    )
    assert created.status_code == 201, created.text
    pack = created.json()["id"]
    refresh_accounts(db, directory)
    db.commit()
    # Der Abgleich meldet nur, wer kein Konto des Tenants ist (Gast)
    assert [(item.kind, item.subject) for item in compute(db)] == [("ohne_stelle", "Gast")]

    def scanner() -> dict[str, Any]:
        items: list[dict[str, Any]] = manager.get(BASE).json()["items"]
        return next(item for item in items if item["oid"] == SVC)

    def planned() -> int:
        return int(manager.get("/api/licensing/packages").json()[0]["planned"])

    url = f"{BASE}/{scanner()['id']}"
    body: dict[str, Any] = {"kind_id": kind_id(db, "Dienstkonto"), "reason": "Scanner"}
    none = manager.put(url, json=body, headers=HEADERS).json()
    assert (none["status"], none["license_issue"]) == ("lizenz", "ungewollt")
    assert planned() == 0
    body["seen"] = none["classified_at"]
    unknown = {**body, "license_package_id": 999999}
    assert manager.put(url, json=unknown, headers=HEADERS).status_code == 422
    good = manager.put(url, json={**body, "license_package_id": pack}, headers=HEADERS).json()
    assert (good["status"], good["license_package_name"]) == ("eingeordnet", "E3 full")
    assert planned() == 1
    overview = manager.get("/api/licensing/overview").json()
    assert overview["licenses"][0]["packages"][0]["planned"] == 1
    assert overview["licenses"][0]["planned_split"]["accounts"] == 1
    # Konten ohne Stelle gehören zu keiner Abteilung und stehen in einer eigenen Zeile
    assert overview["departments"][-1]["department"] == ""

    # Nicht mehr in der Gruppe: zu klären, bleibt aber geplant
    directory.member_lists = {GROUP_FULL: []}
    manager.post("/api/licensing/packages/refresh", headers=HEADERS)
    assert (scanner()["license_issue"], planned()) == ("fehlt", 1)
    # Paket gelöscht: Das Konto braucht eine neue Wahl
    manager.delete(f"/api/licensing/packages/{pack}", headers=HEADERS)
    assert scanner()["license_issue"] == "paket_offen"
    texts = [event["text"] for event in manager.get(f"{url}/events").json()]
    assert texts[0] == "Paket „E3 full“ gelöscht, gewollte Lizenz offen"


@pytest.mark.db
def test_license_issue_allows_extras_and_waits_for_the_group(
    db: Session, directory: Directory
) -> None:
    api = client(["Lizenzen.Verwaltung"], directory)
    refresh_accounts(db, directory)
    now = now_utc()
    basis = LicPackage(name="F3", group_oid=GROUP_FULL)
    other = LicPackage(name="E3", group_oid="g-e3", fetched_at=now, members=1)
    extra = LicPackage(
        name="Zusatz", group_oid="g-zusatz", kind="zusatz", fetched_at=now, members=1
    )
    db.add_all([basis, other, extra])
    db.flush()
    row = db.scalars(select(LicAccount).where(LicAccount.oid == SVC)).one()
    row.kind_id, row.license_wanted = kind_id(db, "Dienstkonto"), True
    row.license_package_id = basis.id
    db.commit()

    def issue() -> str:
        items = api.get(BASE).json()["items"]
        return str(next(item for item in items if item["oid"] == SVC)["license_issue"])

    def join(pack: LicPackage) -> None:
        db.add(LicGroupMember(package_id=pack.id, oid=SVC, name="Scanner", upn="", enabled=True))
        db.commit()

    # Gruppe noch nie gelesen: kein „fehlt“
    assert issue() == ""
    basis.fetched_at, basis.members = now, 0
    db.commit()
    assert issue() == "fehlt"
    join(extra)
    assert issue() == "ungewollt"
    # Zusatzpaket neben dem gewollten Paket ist in Ordnung, ein zweites Basispaket nicht
    join(basis)
    assert issue() == ""
    join(other)
    assert issue() == "ungewollt"


@pytest.mark.db
def test_disabled_account_with_license_is_due_once(db: Session, directory: Directory) -> None:
    refresh_accounts(db, directory)
    pack = LicPackage(name="F3", group_oid=GROUP_FULL)
    db.add(pack)
    db.flush()
    row = db.scalars(select(LicAccount).where(LicAccount.oid == SVC)).one()
    row.kind_id, row.license_wanted = kind_id(db, "Dienstkonto"), True
    row.license_package_id = pack.id
    row.recheck_on = now_utc().date() + timedelta(days=90)
    db.commit()
    directory.people = [
        member(SVC, "Scanner", "svc-scan@example.com", enabled=False)
        if person.oid == SVC
        else person
        for person in MEMBERS
    ]
    refresh_accounts(db, directory)
    db.commit()
    assert row.recheck_on == now_utc().date()
    events = db.scalars(select(LicAccountEvent.text).where(LicAccountEvent.account_id == row.id))
    assert "deaktiviert" in events.one()
    # Entschieden: Der nächste Abgleich fragt nicht noch einmal
    row.recheck_on = None
    db.commit()
    refresh_accounts(db, directory)
    assert row.recheck_on is None
    db.rollback()


@pytest.mark.db
def test_bulk_adds_the_package_to_the_same_kind(db: Session, directory: Directory) -> None:
    api = client(["Lizenzen.Verwaltung"], directory)
    refresh_accounts(db, directory)
    pack = LicPackage(name="F3", group_oid=GROUP_FULL)
    db.add(pack)
    db.flush()
    row = db.scalars(select(LicAccount).where(LicAccount.oid == SVC)).one()
    later = now_utc().date() + timedelta(days=30)
    row.kind_id, row.license_wanted = kind_id(db, "Dienstkonto"), True
    row.responsible_oid, row.responsible_name, row.recheck_on = INA, "Ina Beispiel", later
    db.commit()
    body = {"ids": [row.id], "kind_id": row.kind_id, "reason": "Paket nachgetragen"}
    chosen = {**body, "license_package_id": pack.id}
    unknown = {**body, "license_package_id": 999999}
    assert api.post(f"{BASE}/bulk/preview", json=unknown, headers=HEADERS).status_code == 422
    sample = api.post(f"{BASE}/bulk/preview", json=chosen, headers=HEADERS).json()["samples"][0]
    assert (sample["before"], sample["after"]) == ("Dienstkonto, Paket offen", "Dienstkonto, F3")
    assert api.post(f"{BASE}/bulk/apply", json=chosen, headers=HEADERS).json()["affected"] == 1
    db.refresh(row)
    assert row.license_package_id == pack.id
    assert (row.responsible_oid, row.recheck_on) == (INA, later)
    assert api.post(f"{BASE}/bulk/preview", json=chosen, headers=HEADERS).json()["affected"] == 0


@pytest.mark.db
def test_classify_refuses_an_outdated_state(db: Session, directory: Directory) -> None:
    """Wer auf einem alten Stand arbeitet, überschreibt keine neuere Einordnung."""
    api = client(["Lizenzen.Verwaltung"], directory)
    refresh_accounts(db, directory)
    db.commit()
    ids = {row.oid: row.id for row in db.scalars(select(LicAccount))}
    url, kind = f"{BASE}/{ids[SVC]}", kind_id(db, "Dienstkonto")
    first = api.put(url, json={"kind_id": kind, "reason": "Scanner"}, headers=HEADERS).json()
    other = kind_id(db, "Sonstiges")
    # Einzeln: beide hatten das offene Konto vor sich
    late = {"kind_id": other, "reason": "zu spät"}
    assert api.put(url, json=late, headers=HEADERS).status_code == 409
    # Mehrfach: das geänderte Konto wird übersprungen, das andere eingeordnet
    body = {
        "ids": [ids[SVC], ids[INA]],
        "kind_id": other,
        "reason": "Sammlung",
        "seen": {str(ids[SVC]): None, str(ids[INA]): None},
    }
    preview = api.post(f"{BASE}/bulk/preview", json=body, headers=HEADERS).json()
    assert {"kind": "nicht_moeglich", "count": 1, "reason": "inzwischen geändert"} in preview[
        "groups"
    ]
    done = api.post(f"{BASE}/bulk/apply", json=body, headers=HEADERS).json()
    assert (done["affected"], done["skipped"]) == (1, 1)
    db.expire_all()
    rows = {row.oid: row for row in db.scalars(select(LicAccount))}
    assert (rows[SVC].reason, rows[INA].reason) == ("Scanner", "Sammlung")
    # Kennungen außerhalb der Datenbank: Eingabefehler statt Serverfehler
    huge = {**body, "ids": [10**12]}
    assert api.post(f"{BASE}/bulk/apply", json=huge, headers=HEADERS).status_code == 422
    # Mit dem aktuellen Stand geht beides
    seen = {"seen": first["classified_at"]}
    second = api.put(url, json={**late, **seen}, headers=HEADERS)
    assert second.status_code == 200, second.text
    fresh = {**body, "ids": [ids[SVC]], "kind_id": kind}
    fresh["seen"] = {str(ids[SVC]): second.json()["classified_at"]}
    assert api.post(f"{BASE}/bulk/apply", json=fresh, headers=HEADERS).json()["affected"] == 1


@pytest.mark.db
def test_bulk_waits_for_a_running_classification(db: Session, directory: Directory) -> None:
    """Speichert gerade jemand anders, wartet die Mehrfachaktion und sieht dann den neuen Stand."""
    api = client(["Lizenzen.Verwaltung"], directory)
    refresh_accounts(db, directory)
    db.commit()
    row_id = db.scalar(select(LicAccount.id).where(LicAccount.oid == INA))
    kind = kind_id(db, "Sonstiges")
    db.commit()
    body = {"ids": [row_id], "kind_id": kind, "reason": "Sammlung", "seen": {str(row_id): None}}
    with get_sessionmaker()() as other, ThreadPoolExecutor(1) as pool:
        row = other.get(LicAccount, row_id)
        assert row is not None
        row.kind_id, row.reason, row.classified_at = kind, "zuerst", now_utc()
        other.flush()
        call = pool.submit(api.post, f"{BASE}/bulk/apply", json=body, headers=HEADERS)
        with pytest.raises(TimeoutError):
            call.result(timeout=1)
        other.commit()
        assert call.result(timeout=10).json()["skipped"] == 1
    db.expire_all()
    assert db.scalar(select(LicAccount.reason).where(LicAccount.id == row_id)) == "zuerst"


@pytest.mark.db
def test_guest_stays_in_the_quota_until_decided(db: Session, directory: Directory) -> None:
    """Vom Mitglied zum Gast: nicht gelöscht, sondern unter „Zu klären“."""
    quota = LicQuota(department_id=_department(db), name="Kontingent", amount=2)
    db.add(quota)
    db.flush()
    # Die alte Fassung hielt das Konto für gelöscht, die Frist ist fast um
    almost = now_utc() - DELETED_KEEP - timedelta(minutes=1)
    db.add(
        LicQuotaMember(
            quota_id=quota.id, person_oid=SVC, person_name="Scanner", missing_since=almost
        )
    )
    db.commit()
    directory.people = [row for row in MEMBERS if row.oid != SVC]
    directory.guests = [replace(member(SVC, "Scanner", "scan#EXT#@example.com"), guest=True)]
    refresh_accounts(db, directory)
    db.commit()
    db.expire_all()
    entry = db.scalars(select(LicQuotaMember)).one()
    assert (entry.is_guest, entry.missing_since) == (True, None)
    assert SVC in candidates(db)
    found = [item for item in compute(db) if item.kind == "jetzt_gast"]
    assert [(item.person_oid, item.quota_id) for item in found] == [(SVC, quota.id)]

    api = client(["Lizenzen.Verwaltung"], directory)
    shown = api.get("/api/licensing/quotas").json()[0]
    assert shown["issues"] == 1
    assert (shown["members"][0]["guest"], shown["members"][0]["removed_on"]) == (True, None)
    listed = api.get("/api/licensing/deviations").json()["entries"]
    fix = next(item for item in listed if item["kind"] == "jetzt_gast")
    assert [item["action"] for item in fix["fixes"]] == ["aus_kontingent"]

    # Wieder Mitglied: der Hinweis verschwindet
    directory.people, directory.guests = list(MEMBERS), []
    refresh_accounts(db, directory)
    db.commit()
    assert db.scalars(select(LicQuotaMember)).one().is_guest is False
    assert not [item for item in compute(db) if item.kind == "jetzt_gast"]

    # Weder Mitglied noch Gast (Typ in Entra leer), deaktiviert: Der Austritt sieht nach
    directory.people = [row for row in MEMBERS if row.oid != SVC]
    directory.guests = [member(SVC, "Scanner", "svc-scan@example.com", enabled=False)]
    refresh_accounts(db, directory)
    db.commit()
    entry = db.scalars(select(LicQuotaMember)).one()
    assert (entry.is_guest, entry.missing_since) == (False, None)
    assert SVC in candidates(db)

    # Wirklich gelöscht: weiter mit Frist
    directory.guests = []
    refresh_accounts(db, directory)
    db.commit()
    assert db.scalars(select(LicQuotaMember)).one().missing_since is not None


@pytest.mark.db
def test_refresh_asks_entra_before_it_changes_rows(db: Session, directory: Directory) -> None:
    """Während der Anfrage an Entra ist kein Konto gesperrt, neue Zuordnungen bleiben unberührt."""
    refresh_accounts(db, directory)
    quota = LicQuota(department_id=_department(db), name="Kontingent", amount=2)
    db.add(quota)
    db.flush()
    db.add(LicQuotaMember(quota_id=quota.id, person_oid=GUEST, person_name="Gast"))
    db.commit()
    quota_id = quota.id
    late = "b2222222-2222-2222-2222-222222222222"
    asked: list[set[str]] = []

    class Slow(Directory):
        def lookup(self, oids: Collection[str]) -> list[Member]:
            asked.append(set(oids))
            with get_sessionmaker()() as other:
                other.scalars(select(LicAccount).with_for_update(nowait=True, of=LicAccount)).all()
                other.add(LicQuotaMember(quota_id=quota_id, person_oid=late, person_name="Neu"))
                other.commit()
            return []

    refresh_accounts(db, Slow())
    db.commit()
    db.expire_all()
    missing = {row.person_oid: row.missing_since for row in db.scalars(select(LicQuotaMember))}
    assert asked == [{GUEST}]
    assert missing[GUEST] is not None and missing[late] is None


@pytest.mark.db
def test_same_person_added_at_the_same_time(db: Session, directory: Directory) -> None:
    """Gleichzeitige Klicks: einer gewinnt, die anderen bekommen eine verständliche Antwort."""
    department = _department(db)
    quotas = [LicQuota(department_id=department, name=name, amount=9) for name in "AB"]
    db.add_all(quotas)
    db.commit()
    first, second = (row.id for row in quotas)
    api = client(["Lizenzen.Verwaltung"], directory)

    def add(quota_id: int) -> int:
        url = f"/api/licensing/quotas/{quota_id}/members"
        return int(api.post(url, json={"oid": INA, "name": "Ina"}, headers=HEADERS).status_code)

    with ThreadPoolExecutor(6) as pool:
        assert sorted(pool.map(add, [first] * 6)) == [201, *[409] * 5]
    entry = db.scalars(select(LicQuotaMember.id)).one()

    def move(_: int) -> dict[str, Any]:
        url = f"/api/licensing/quotas/{first}/members/bulk/apply"
        body = {"ids": [entry], "action": "verschieben", "target_quota_id": second}
        done = api.post(url, json=body, headers=HEADERS)
        assert done.status_code == 200, done.text
        result: dict[str, Any] = done.json()
        return result

    with ThreadPoolExecutor(6) as pool:
        moved = [pool.submit(move, index) for index in range(4)]
        added = pool.submit(add, second)
        assert added.result() in (201, 409)
        assert sum(item.result()["affected"] for item in moved) <= 1
    rows = db.execute(select(LicQuotaMember.quota_id, LicQuotaMember.person_oid)).all()
    assert len(rows) == len(set(rows)) and (second, INA) in rows


@pytest.mark.db
def test_two_refreshes_at_the_same_time(db: Session, directory: Directory) -> None:
    """Knopf und stündlicher Abgleich zugleich: kein Fehler, jedes Konto einmal."""

    def run(_: int) -> int:
        with get_sessionmaker()() as own:
            count = refresh_accounts(own, directory)
            record_seen(own, now_utc())
            own.commit()
            return count

    with ThreadPoolExecutor(4) as pool:
        assert list(pool.map(run, range(8))) == [4] * 8
    assert len(list(db.scalars(select(LicAccount.id)))) == 4


@pytest.mark.db
def test_package_deleted_while_others_use_it(db: Session, directory: Directory) -> None:
    """Löschen eines Pakets neben Änderungen an Kontingent und Konto: kein Serverfehler."""
    department = _department(db)
    refresh_accounts(db, directory)
    db.commit()
    account = db.scalar(select(LicAccount.id).where(LicAccount.oid == TEST))
    kind = kind_id(db, "Testkonto")
    api = client(["Lizenzen.Verwaltung"], directory)
    base = "/api/licensing"
    for turn in range(12):
        pack = LicPackage(name=f"Paket {turn}", group_oid=f"{turn:08d}-0000-0000-0000-000000000000")
        db.add(pack)
        db.flush()
        rows = [
            LicQuota(department_id=department, name=f"K{turn}-{n}", amount=1, package_id=pack.id)
            for n in range(3)
        ]
        db.add_all(rows)
        db.commit()
        calls: list[tuple[str, str, dict[str, Any] | None]] = [
            ("DELETE", f"{base}/packages/{pack.id}", None)
        ]
        for row in rows:
            body = {"department_id": department, "name": row.name, "amount": 2}
            calls.append(("PUT", f"{base}/quotas/{row.id}", {**body, "package_id": pack.id}))
        seen = db.scalar(select(LicAccount.classified_at).where(LicAccount.id == account))
        order = {"kind_id": kind, "reason": "Probe", "license_package_id": pack.id}
        order["seen"] = seen.isoformat() if seen else None
        calls.append(("PUT", f"{base}/accounts/{account}", order))

        def send(call: tuple[str, str, dict[str, Any] | None]) -> int:
            return int(api.request(call[0], call[1], json=call[2], headers=HEADERS).status_code)

        with ThreadPoolExecutor(5) as pool:
            codes = list(pool.map(send, calls))
        assert codes[0] == 200 and set(codes[1:]) <= {200, 422}, codes
        db.rollback()


@pytest.mark.db
def test_department_with_quota_cannot_be_deleted(db: Session, directory: Directory) -> None:
    department = _department(db)
    db.add(LicQuota(department_id=department, name="Kontingent", amount=2))
    db.commit()
    api = client(["Bestand.Editor"], directory)
    answer = api.delete(f"/api/inventory/departments/{department}", headers=HEADERS)
    assert answer.status_code == 409 and "Kontingente" in answer.text


@pytest.mark.db
def test_entry_made_during_the_calculation_stays(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """„Bewusst so lassen“ während des Abgleichs bleibt; viele Abweichungen passen in Blöcke."""
    now = now_utc()
    db.add(LicDeviationSeen(key="alt", first_seen=now, last_seen=now))
    db.commit()
    found = [SimpleNamespace(key=f"viele:{number}") for number in range(17_000)]

    def slow(_: Session, include_accepted: bool = False) -> list[Any]:
        with get_sessionmaker()() as other:
            other.add(LicDeviationSeen(key="neu", first_seen=now, last_seen=now))
            other.commit()
        return found

    monkeypatch.setattr(deviations, "compute", slow)
    record_seen(db, now)
    db.commit()
    keys = set(db.scalars(select(LicDeviationSeen.key)))
    assert len(keys) == 17_001 and "neu" in keys and "alt" not in keys


def test_accounts_are_asked_in_small_groups(monkeypatch: pytest.MonkeyPatch) -> None:
    filters: list[str] = []

    def answer(self: GraphLicenseDirectory, method: str, url: str, **kwargs: Any) -> object:
        filters.append(kwargs["params"]["$filter"])
        return {"value": [{"id": INA, "userType": "Guest"}, {"id": SVC, "userType": "Member"}]}

    monkeypatch.setattr(GraphLicenseDirectory, "_json", answer)
    oids = [f"b0000000-0000-0000-0000-{number:012d}" for number in range(16)]
    with httpx.Client() as http:
        found = GraphLicenseDirectory(http, lambda: "test").lookup([*oids, "x' or 'a'", "-" * 36])
    assert [text.count("b0000000") for text in filters] == [15, 1]
    assert not any(" or " in text or "---" in text for text in filters)
    assert [row.guest for row in found[:2]] == [True, False]


@pytest.mark.db
def test_control_characters_are_refused(db: Session, directory: Directory) -> None:
    api = client(["Lizenzen.Verwaltung"], directory)
    refresh_accounts(db, directory)
    db.commit()
    row = db.scalars(select(LicAccount).where(LicAccount.oid == SVC)).one()
    body = {"kind_id": kind_id(db, "Dienstkonto"), "reason": "Scanner", "responsible_oid": "\x00"}
    assert api.put(f"{BASE}/{row.id}", json=body, headers=HEADERS).status_code == 422
    assert api.get(f"{BASE}/choices/positions", params={"q": "\x00\x00"}).status_code == 422


@pytest.mark.db
def test_placed_account_is_not_planned_twice(db: Session, directory: Directory) -> None:
    refresh_accounts(db, directory)
    pack = LicPackage(name="F3", group_oid=GROUP_FULL)
    db.add(pack)
    db.flush()
    row = db.scalars(select(LicAccount).where(LicAccount.oid == INA)).one()
    row.kind_id, row.license_package_id = kind_id(db, "Sonstiges"), pack.id
    db.commit()
    assert planned_accounts(db) == {pack.id: 1}
    db.add(InventoryPosition(number="KT-9", name="Stelle", person_oid=INA, person_name="Ina"))
    db.commit()
    assert planned_accounts(db) == {}


@pytest.mark.db
def test_refresh_leaves_entries_someone_is_changing(db: Session, directory: Directory) -> None:
    """Entfernt jemand gerade eine Person, wartet und scheitert der Abgleich nicht."""
    quota = LicQuota(department_id=_department(db), name="Kontingent", amount=2)
    db.add(quota)
    db.flush()
    for oid in (INA, SVC):
        db.add(LicQuotaMember(quota_id=quota.id, person_oid=oid, person_name="Alter Name"))
    db.commit()
    with get_sessionmaker()() as other:
        other.execute(delete(LicQuotaMember).where(LicQuotaMember.person_oid == SVC))
        refresh_accounts(db, directory)
        db.commit()
        other.commit()
    db.expire_all()
    names = {row.person_oid: row.person_name for row in db.scalars(select(LicQuotaMember))}
    assert names == {INA: "Ina Beispiel"}


def test_cut_off_people_list_is_an_error(monkeypatch: pytest.MonkeyPatch) -> None:
    """Fehlende Konten gelten als gelöscht: lieber ein Fehler als eine gekürzte Liste."""
    calls: list[str] = []

    def endless(self: GraphLicenseDirectory, method: str, url: str, **_: object) -> object:
        calls.append(url)
        return {"value": [{"id": INA}], "@odata.nextLink": "https://graph.microsoft.com/v1.0/x"}

    monkeypatch.setattr(GraphLicenseDirectory, "_json", endless)
    with httpx.Client() as http:
        graph = GraphLicenseDirectory(http, lambda: "test")
        with pytest.raises(UtcmError, match="mehr Einträge"):
            graph.users()
        assert len(calls) == PEOPLE_PAGES + 1
        # Andere Listen bleiben wie bisher begrenzt
        assert len(graph.sku_plans()) == 0


@pytest.mark.db
def test_person_from_before_stays_until_a_position_is_chosen(
    db: Session, directory: Directory
) -> None:
    api = client(["Lizenzen.Verwaltung"], directory)
    refresh_accounts(db, directory)
    row = db.scalars(select(LicAccount).where(LicAccount.oid == SVC)).one()
    row.kind_id, row.reason = kind_id(db, "Dienstkonto"), "Scanner"
    row.responsible_oid, row.responsible_name = INA, "Ina Beispiel"
    db.commit()
    url = f"{BASE}/{row.id}"
    body: dict[str, object] = {"kind_id": row.kind_id, "reason": "Scanner im Flur"}
    kept = api.put(url, json={**body, "responsible_oid": INA}, headers=HEADERS).json()
    assert (kept["responsible"], kept["responsible_name"]) == (None, "Ina Beispiel")
    place = holder(db)
    chosen = {
        **body,
        "responsible_oid": INA,
        "responsible_position_id": place.id,
        "seen": kept["classified_at"],
    }
    moved = api.put(url, json=chosen, headers=HEADERS).json()
    assert moved["responsible"]["label"] == "KT-9 Betrieb"
    assert (moved["responsible_oid"], moved["responsible_name"]) == (None, "")
    # Zusammenführen nimmt das Konto mit
    other = holder(db, "KT-10", "")
    move_entries(db, _user(("Bestand.Admin",)), place, other)
    db.commit()
    db.refresh(row)
    assert row.responsible_position_id == other.id
    texts = [event["text"] for event in api.get(f"{url}/events").json()]
    assert texts[0] == "Zuständig KT-10 Betrieb (zusammengeführt mit KT-9 Betrieb)"


@pytest.mark.db
def test_account_with_its_own_position_does_not_block_deleting(
    db: Session, directory: Directory
) -> None:
    """Ein Konto, das nicht mehr in der Liste steht, sperrt das Löschen seiner Zuständigen nicht."""
    refresh_accounts(db, directory)
    place = holder(db)
    row = db.scalars(select(LicAccount).where(LicAccount.oid == INA)).one()
    row.kind_id, row.reason = kind_id(db, "Sonstiges"), "egal"
    row.responsible_position_id = place.id
    db.add(
        InventoryPosition(number="KT-2", name="Stelle", person_oid=INA, person_name="Ina Beispiel")
    )
    db.commit()
    api = client(["Bestand.Editor", "Lizenzen.Leser"], directory)
    url = f"/api/inventory/positions/{place.id}"
    assert api.get(f"{url}/links").json()["duties"] == []
    assert api.delete(url, headers=HEADERS).status_code == 200
    db.refresh(row)
    assert row.responsible_position_id is None and row.kind_id is not None


@pytest.mark.db
def test_choose_positions_only_for_editors(db: Session, directory: Directory) -> None:
    holder(db)
    url = f"{BASE}/choices/positions"
    for query in ("KT-9", "betrieb", "muster"):
        found = client(["Lizenzen.Verwaltung"], directory).get(url, params={"q": query}).json()
        assert [item["number"] for item in found] == ["KT-9"]
    assert client(["Lizenzen.Verwaltung"], directory).get(url, params={"q": "%%"}).json() == []
    for role in ("Lizenzen.Leser", "Bestand.Editor"):
        assert client([role], directory).get(url, params={"q": "KT"}).status_code == 403
