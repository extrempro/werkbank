"""Lizenzverwaltung: Konten ohne Stelle, Arten, Vorschläge, Glocke und Aufgabe."""

from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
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
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.licensing.accounts import (
    DELETED_KEEP,
    account_notifications,
    account_tasks,
    planned_accounts,
    refresh_accounts,
    suggest,
    without_position,
)
from werkbank.modules.licensing.deviations import compute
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

BASE = "/api/licensing/accounts"
HEADERS = {"Origin": ORIGIN}
INA = "a1111111-1111-1111-1111-111111111111"
TEST = "a2222222-2222-2222-2222-222222222222"
SVC = "a3333333-3333-3333-3333-333333333333"
ROOM = "a4444444-4444-4444-4444-444444444444"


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

    def users(self) -> list[Member]:
        self._check()
        return self.people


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
    body = {"kind_id": kind_id(db, "Testkonto"), "reason": "Testkonto der IT"}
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
        assert editor.put(f"{BASE}/{row_id}", json=body, headers=HEADERS).status_code == 200


@pytest.mark.db
def test_classify_reopen_and_events(db: Session, directory: Directory) -> None:
    api = client(["Lizenzen.Verwaltung"], directory)
    listed = api.post(f"{BASE}/refresh", headers=HEADERS).json()
    assert listed["counts"] == {"offen": 4, "faellig": 0, "lizenz": 0, "eingeordnet": 0}
    test_row = next(item for item in listed["items"] if item["oid"] == TEST)
    assert test_row["suggestion"]["kind_name"] == "Testkonto"
    url = f"{BASE}/{test_row['id']}"
    later = (date.today() + timedelta(days=30)).isoformat()
    body = {
        "kind_id": kind_id(db, "Testkonto"),
        "reason": "Testkonto für Updates",
        "responsible_oid": INA,
        "recheck_on": later,
    }
    # Grund ist Pflicht, Datum in der Zukunft, Person muss es geben
    assert api.put(url, json={**body, "reason": " "}, headers=HEADERS).status_code == 422
    past = {**body, "recheck_on": date.today().isoformat()}
    assert api.put(url, json=past, headers=HEADERS).status_code == 422
    nobody = {**body, "responsible_oid": "b9999999-9999-9999-9999-999999999999"}
    assert api.put(url, json=nobody, headers=HEADERS).status_code == 422
    saved = api.put(url, json=body, headers=HEADERS)
    assert saved.status_code == 200, saved.text
    data = saved.json()
    assert data["status"] == "eingeordnet" and data["kind_name"] == "Testkonto"
    assert data["responsible_name"] == "Ina Beispiel" and data["license_wanted"] is False
    assert data["suggestion"] is None and data["classified_by"]
    events = api.get(f"{url}/events").json()
    assert "Eingeordnet als Testkonto" in events[0]["text"]
    # In Gebrauch: Art lässt sich nicht löschen
    assert api.delete(f"{BASE}/kinds/{body['kind_id']}", headers=HEADERS).status_code == 409
    reopened = api.delete(f"{url}/classification", headers=HEADERS)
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


@pytest.mark.db
def test_people_search(db: Session, directory: Directory) -> None:
    refresh_accounts(db, directory)
    db.commit()
    api = client(["Werkbank.Admin"], directory)
    hits = api.get(f"{BASE}/people", params={"q": "ina"}).json()
    assert [hit["oid"] for hit in hits] == [INA]
    # Deaktivierte Konten nicht
    assert api.get(f"{BASE}/people", params={"q": "raum"}).json() == []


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
    body = {"kind_id": kind_id(db, "Dienstkonto"), "reason": "Scanner"}
    none = manager.put(url, json=body, headers=HEADERS).json()
    assert (none["status"], none["license_issue"]) == ("lizenz", "ungewollt")
    assert planned() == 0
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
def test_control_characters_are_refused(db: Session, directory: Directory) -> None:
    api = client(["Lizenzen.Verwaltung"], directory)
    refresh_accounts(db, directory)
    db.commit()
    row = db.scalars(select(LicAccount).where(LicAccount.oid == SVC)).one()
    body = {"kind_id": kind_id(db, "Dienstkonto"), "reason": "Scanner", "responsible_oid": "\x00"}
    assert api.put(f"{BASE}/{row.id}", json=body, headers=HEADERS).status_code == 422
    assert api.get(f"{BASE}/people", params={"q": "\x00\x00"}).status_code == 422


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
