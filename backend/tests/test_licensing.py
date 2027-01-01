"""Lizenzverwaltung: Rolle, Pakete, Stellen des gemeinsamen Stellenplans und Übersicht."""

from collections.abc import Collection, Iterator
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_m365_api import ORIGIN, client_for
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryEvent,
    InventoryHardware,
    InventoryIssue,
    InventoryKind,
    InventoryPosition,
    InventoryPositionReview,
    InventoryReturnItem,
)
from werkbank.modules.inventory.people import PeopleError, Person, get_people_finder
from werkbank.modules.licensing.entra import (
    DirectoryError,
    GroupHit,
    GroupInfo,
    Member,
    SkuPlans,
    get_directory,
    services_of,
)
from werkbank.modules.licensing.models import (
    LicCase,
    LicDeviationSeen,
    LicGroupMember,
    LicNameLink,
    LicPackage,
    LicPosition,
    LicPositionEvent,
    LicQuota,
    LicQuotaMember,
)
from werkbank.modules.tenant.models import TenantLicense

BASE = "/api/licensing"
HEADERS = {"Origin": ORIGIN}
SKU_E3 = "05e9a617-0261-4cee-bb44-138d3ef5d965"
SKU_F3 = "66b55226-6b4f-492c-910c-a3b7a3c9d993"
GROUP_FULL = "11111111-1111-1111-1111-111111111111"
GROUP_LIMITED = "22222222-2222-2222-2222-222222222222"
GROUP_F3 = "33333333-3333-3333-3333-333333333333"
PLAN_EXCHANGE = "aaaaaaaa-0000-0000-0000-000000000001"
PLAN_TEAMS = "aaaaaaaa-0000-0000-0000-000000000002"
PLAN_INTUNE = "aaaaaaaa-0000-0000-0000-000000000003"
PERSON = "44444444-4444-4444-4444-444444444444"


class FakeDirectory:
    def __init__(self) -> None:
        self.broken = False
        self.groups = {
            GROUP_FULL: GroupInfo(GROUP_FULL, "LIC-E3-Full", {SKU_E3: frozenset()}),
            GROUP_LIMITED: GroupInfo(
                GROUP_LIMITED, "LIC-E3-Limited", {SKU_E3: frozenset({PLAN_INTUNE, PLAN_TEAMS})}
            ),
            GROUP_F3: GroupInfo(GROUP_F3, "LIC-F3-Full", {SKU_F3: frozenset()}),
        }
        self.member_lists = {
            GROUP_FULL: [Member(PERSON, "Ina Beispiel", "ina@example.com", "Ina", "Beispiel", True)]
        }

    def _check(self) -> None:
        if self.broken:
            raise DirectoryError("Testfehler")

    def search_groups(self, query: str) -> list[GroupHit]:
        self._check()
        return [
            GroupHit(info.oid, info.name, tuple(info.licenses))
            for info in self.groups.values()
            if query.lower() in info.name.lower()
        ] + [GroupHit("55555555-5555-5555-5555-555555555555", "LIC-Ohne", ())]

    def group(self, oid: str) -> GroupInfo | None:
        self._check()
        return self.groups.get(oid)

    def members(self, oid: str) -> list[Member]:
        self._check()
        return self.member_lists.get(oid, [])

    def users(self) -> list[Member]:
        self._check()
        return []

    def lookup(self, oids: Collection[str]) -> list[Member]:
        self._check()
        return []

    def sku_plans(self) -> dict[str, SkuPlans]:
        self._check()
        plans = (
            (PLAN_EXCHANGE, "EXCHANGE_S_ENTERPRISE"),
            (PLAN_TEAMS, "TEAMS1"),
            (PLAN_INTUNE, "INTUNE_A"),
        )
        return {SKU_E3: SkuPlans(SKU_E3, plans), SKU_F3: SkuPlans(SKU_F3, plans[:2])}


def overrides(client: TestClient) -> dict[Any, Any]:
    return cast(FastAPI, client.app).dependency_overrides


def clean_positions(db: Session) -> None:
    """Stellen des gemeinsamen Stellenplans löschen, an denen im IT-Bestand nichts hängt."""
    used = (
        select(InventoryHardware.position_id).where(InventoryHardware.position_id.is_not(None))
    ).union(
        select(InventoryIssue.position_id),
        select(InventoryReturnItem.position_id).where(InventoryReturnItem.position_id.is_not(None)),
    )
    db.execute(delete(InventoryPositionReview))
    db.execute(delete(InventoryEvent).where(InventoryEvent.position_id.is_not(None)))
    db.execute(delete(InventoryPosition).where(InventoryPosition.id.not_in(used)))
    db.execute(delete(InventoryDepartment).where(InventoryDepartment.name.like("Abt %")))


def dept(db: Session, name: str) -> int:
    """Abteilung für den Test (Name beginnt mit „Abt “, damit das Aufräumen sie findet)."""
    row = InventoryDepartment(name=f"Abt {name}")
    db.add(row)
    db.commit()
    return row.id


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        for model in (
            LicQuotaMember,
            LicQuota,
            LicDeviationSeen,
            LicGroupMember,
            LicCase,
            LicNameLink,
            LicPositionEvent,
            LicPosition,
            LicPackage,
            TenantLicense,
        ):
            db_session.execute(delete(model))
        clean_positions(db_session)
        db_session.commit()

    clean()
    db_session.add_all(
        [
            TenantLicense(sku_id=SKU_E3, part_number="SPE_E3", total=10, consumed=7),
            TenantLicense(sku_id=SKU_F3, part_number="SPE_F1", total=5, consumed=5),
        ]
    )
    db_session.commit()
    yield db_session
    db_session.rollback()
    clean()


@pytest.fixture
def manager(db: Session) -> tuple[TestClient, FakeDirectory]:
    client = client_for(["Lizenzen.Verwaltung"], "lz-verwalter")
    directory = FakeDirectory()
    overrides(client)[get_directory] = lambda: directory
    return client, directory


def post(client: TestClient, path: str, body: dict[str, Any]) -> Any:
    response = client.post(f"{BASE}{path}", json=body, headers=HEADERS)
    assert response.status_code == 201, response.text
    return response.json()


def test_services_of_merges_and_orders() -> None:
    plans = SkuPlans(
        SKU_E3, (("b", "YAMMER_ENTERPRISE"), ("a", "EXCHANGE_S_ENTERPRISE"), ("c", "XYZ"))
    )
    assert services_of(plans, frozenset({"b"})) == [
        {"name": "Exchange", "on": True},
        {"name": "Viva Engage", "on": False},
        {"name": "XYZ", "on": True},
    ]
    assert services_of(None, frozenset()) == []


@pytest.mark.db
def test_rights(db: Session) -> None:
    for roles in (["Tenant.Reader"], ["Werkbank.Admin"], ["Bestand.Editor"]):
        other = client_for(roles, "lz-fremd")
        assert other.get(f"{BASE}/positions").status_code == 403
        assert other.post(f"{BASE}/positions", json={}, headers=HEADERS).status_code == 403
    # Der Lizenz-Verwalter sieht Lizenzen, Benutzer, Dienststatus und Nutzung im Tenant,
    # aber keine Zertifikate und Secrets
    lz = client_for(["Lizenzen.Verwaltung"], "lz-verwalter")
    # Ohne Verbindung zu Entra: verständlicher Fehler statt 500
    no_entra = lz.get(f"{BASE}/groups", params={"q": "lic"})
    assert no_entra.status_code == 503 and "nicht eingerichtet" in no_entra.json()["detail"]
    assert lz.get("/api/tenant/licenses").status_code == 200
    assert lz.get("/api/tenant/credentials").status_code == 403
    assert lz.get("/api/tenant/users").status_code == 200
    assert lz.get("/api/tenant/usage").status_code != 403


@pytest.mark.db
def test_reader_sees_everything_but_changes_nothing(db: Session) -> None:
    leser = client_for(["Lizenzen.Leser"], "lz-leser")
    for path in ("/packages", "/departments", "/positions", "/overview", "/deviations"):
        assert leser.get(f"{BASE}{path}").status_code == 200, path
    assert leser.get("/api/tenant/licenses").status_code == 200
    # Kein Tenant außer den gekauften Lizenzen
    assert leser.get("/api/tenant/users").status_code == 403
    assert leser.get("/api/tenant/credentials").status_code == 403
    # Nichts ändern, nichts importieren, keine Suche in Entra
    assert leser.post(f"{BASE}/positions", json={}, headers=HEADERS).status_code == 403
    assert leser.post(f"{BASE}/quotas", json={}, headers=HEADERS).status_code == 403
    assert leser.post(f"{BASE}/packages/refresh", headers=HEADERS).status_code == 403
    assert leser.get(f"{BASE}/groups", params={"q": "lic"}).status_code == 403
    assert leser.get(f"{BASE}/people", params={"q": "ina"}).status_code == 403
    assert (
        leser.post("/api/inventory/staff-import/preview", json={}, headers=HEADERS).status_code
        == 403
    )


@pytest.mark.db
def test_packages(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    client, directory = manager
    hits = client.get(f"{BASE}/groups", params={"q": "lic"}).json()
    # Gruppen mit Lizenz zuerst
    assert [hit["name"] for hit in hits][-1] == "LIC-Ohne"
    assert hits[0]["sku_names"] == ["Microsoft 365 E3"] and not hits[0]["used"]

    full = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    assert full["group_name"] == "LIC-E3-Full" and full["sku_name"] == "Microsoft 365 E3"
    assert all(service["on"] for service in full["services"]) and full["members"] == 1
    limited = post(client, "/packages", {"name": "E3 limited", "group_oid": GROUP_LIMITED})
    assert {s["name"]: s["on"] for s in limited["services"]} == {
        "Exchange": True,
        "Teams": False,
        "Intune": False,
    }
    assert client.get(f"{BASE}/groups", params={"q": "full"}).json()[0]["used"]

    # Doppelte Gruppe oder doppelter Name, unbekannte Gruppe, kaputte ID
    for body, code in (
        ({"name": "Noch eins", "group_oid": GROUP_FULL}, 409),
        ({"name": "e3 FULL", "group_oid": GROUP_F3}, 409),
        ({"name": "Neu", "group_oid": "99999999-9999-9999-9999-999999999999"}, 422),
        ({"name": "Neu", "group_oid": "x" * 36}, 422),
        ({"name": "Zwei\nZeilen", "group_oid": GROUP_F3}, 422),
    ):
        response = client.post(f"{BASE}/packages", json=body, headers=HEADERS)
        assert response.status_code == code, body

    directory.broken = True
    assert client.get(f"{BASE}/groups", params={"q": "lic"}).status_code == 503
    refreshed = client.post(f"{BASE}/packages/refresh", headers=HEADERS).json()
    assert all(row["fetch_error"] for row in refreshed)
    directory.broken = False
    del directory.groups[GROUP_LIMITED]
    refreshed = {
        row["name"]: row for row in client.post(f"{BASE}/packages/refresh", headers=HEADERS).json()
    }
    assert refreshed["E3 full"]["fetch_error"] == ""
    assert "nicht mehr" in refreshed["E3 limited"]["fetch_error"]

    renamed = client.put(
        f"{BASE}/packages/{full['id']}",
        json={"name": "E3 voll", "note": "fast alles", "sort": 1},
        headers=HEADERS,
    )
    assert renamed.status_code == 200 and renamed.json()["name"] == "E3 voll"

    # Löschen nimmt die geplante Lizenz von den Stellen und schreibt es in den Verlauf
    position = post(client, "/positions", {"title": "Sachbearbeitung", "package_ids": [full["id"]]})
    assert client.delete(f"{BASE}/packages/{full['id']}", headers=HEADERS).status_code == 200
    detail = client.get(f"{BASE}/positions/{position['id']}").json()
    assert detail["package_ids"] == []
    assert detail["events"][0]["text"].startswith("Paket „E3 voll“ gelöscht")
    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.module == "lizenzen")))
    assert {"lizenzen.paket_angelegt", "lizenzen.paket_geloescht"} <= actions


@pytest.mark.db
def test_package_use(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    """„Geplant“ nennt Stellen, Kontingente und was beim Löschen ohne Paket bleibt."""
    client, _ = manager
    e3 = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    f3 = post(client, "/packages", {"name": "F3 full", "group_oid": GROUP_F3, "kind": "zusatz"})
    dept_a = dept(db, "Fachgruppe A")
    person = {"oid": PERSON, "name": "Ina Beispiel", "upn": "ina@example.com"}
    post(
        client, "/positions", {"title": "A", "person": person, "package_ids": [e3["id"], f3["id"]]}
    )
    post(client, "/positions", {"title": "B", "package_ids": [e3["id"]]})
    quota = {"department_id": dept_a, "name": "Aushilfen", "package_id": e3["id"], "amount": 3}
    post(client, "/quotas", quota)

    packages = {row["name"]: row for row in client.get(f"{BASE}/packages").json()}
    assert packages["E3 full"]["planned"] == 5
    assert packages["E3 full"]["use"] == {
        "positions": 2,
        "free_positions": 1,
        "quotas": 3,
        "handovers": 0,
        "accounts": 0,
        "other_packages": 1,
        "quota_names": ["Aushilfen (Abt Fachgruppe A)"],
    }
    assert packages["F3 full"]["planned"] == 1 and packages["F3 full"]["use"]["quota_names"] == []


@pytest.mark.db
def test_positions(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    client, _ = manager
    e3 = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    f3 = post(client, "/packages", {"name": "F3 full", "group_oid": GROUP_F3})
    dept_a = dept(db, "Fachgruppe A")
    dept_b = dept(db, "Fachgruppe B")

    base = {"department_id": dept_a, "group_label": "Gruppe 1"}
    first = post(
        client,
        "/positions",
        {
            **base,
            "title": "Sachbearbeitung",
            "staff_group": "EG 9",
            "person": {"oid": PERSON.upper(), "name": "Ina Beispiel", "upn": "ina@example.com"},
            "package_ids": [e3["id"]],
        },
    )
    assert first["person_oid"] == PERSON and first["package_ids"] == [e3["id"]]
    assert first["packages"][0]["name"] == "E3 full"
    assert first["packages"][0]["sku_name"] == "Microsoft 365 E3"
    assert first["department_name"] == "Abt Fachgruppe A" and first["number"]
    assert "Stelle angelegt, Lizenz geplant: E3 full" in [e["text"] for e in first["events"]]
    assert first["inventory"] == {"hardware": 0, "workplaces": 0}
    # Die Stelle ist dieselbe wie im IT-Bestand (gemeinsamer Stellenplan)
    stelle = db.get(InventoryPosition, first["stelle_id"])
    assert stelle is not None and stelle.name == "Sachbearbeitung" and stelle.staff_group == "EG 9"
    assert any(event["source"] == "bestand" for event in first["events"])
    free = post(client, "/positions", {**base, "title": "Assistenz", "person_text": "Max Muster"})
    third = post(client, "/positions", {**base, "group_label": "Gruppe 2", "title": "Leitung"})

    for bad in (
        {**base, "title": " "},
        {**base, "title": "A", "package_ids": [999999]},
        {**base, "department_id": 999999, "title": "A"},
        {**base, "title": "A", "person": {"oid": "kaputt"}},
        {**base, "title": "A", "note": "zwei\nZeilen"},
    ):
        assert client.post(f"{BASE}/positions", json=bad, headers=HEADERS).status_code == 422, bad

    # Ändern: Gemeinsame Angaben stehen mit alter und neuer Person im Verlauf der Stelle, den
    # auch der IT-Bestand zeigt; der Lizenz-Teil nennt keine Namen
    changed = client.put(
        f"{BASE}/positions/{first['id']}",
        json={
            **base,
            "department_id": dept_b,
            "title": "Sachbearbeitung",
            "package_ids": [f3["id"]],
        },
        headers=HEADERS,
    ).json()
    texts = [event["text"] for event in changed["events"]]
    shared = (
        "In der Lizenzverwaltung geändert: Besetzung: Ina Beispiel → unbesetzt; "
        "Abteilung: Abt Fachgruppe A → Abt Fachgruppe B; Beschäftigungsgruppe geändert"
    )
    assert texts.count(shared) == 1 and "Lizenz geplant: F3 full" in texts
    assert not any("Ina" in e["text"] for e in changed["events"] if e["source"] == "lizenz")
    reader = client_for(["Bestand.Reader"], "lz-verlauf")
    seen = reader.get(f"/api/inventory/positions/{first['stelle_id']}").json()["events"]
    assert seen[0]["text"] == shared
    assert "Besetzt durch Ina Beispiel" in [event["text"] for event in seen]
    # Audit ohne Namen
    entry = db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "lizenzen.stelle_geaendert")
        .order_by(AuditLog.id.desc())
    ).first()
    assert entry is not None and "Ina" not in str(entry.details)
    assert changed["person_oid"] is None and changed["person_name"] == ""
    db.expire_all()
    assert db.get(InventoryPosition, first["stelle_id"]).department_id == dept_b  # type: ignore[union-attr]

    for position in (free, third):
        client.put(
            f"{BASE}/positions/{position['id']}",
            json={
                **base,
                "title": position["title"],
                "group_label": position["group_label"],
                "person_text": position["person_text"],
                "package_ids": [e3["id"]],
            },
            headers=HEADERS,
        )
    assert len(client.get(f"{BASE}/positions", params={"department_id": dept_a}).json()) == 2
    assert len(client.get(f"{BASE}/positions", params={"department_id": dept_b}).json()) == 1
    departments = {row["name"]: row for row in client.get(f"{BASE}/departments").json()}
    assert departments["Abt Fachgruppe A"]["positions"] == 2

    overview = client.get(f"{BASE}/overview").json()
    sums = {row["name"]: row for row in overview["licenses"]}
    assert sums["Microsoft 365 E3"]["planned"] == 2 and sums["Microsoft 365 E3"]["bought"] == 10
    assert sums["Microsoft 365 E3"]["free_after_plan"] == 8
    assert (
        overview["positions"] == 3 and overview["filled"] == 1 and overview["without_license"] == 0
    )
    row = next(r for r in overview["departments"] if r["department"] == "Abt Fachgruppe A")
    assert row["counts"] == {str(e3["id"]): 2}
    assert row["department_ref"]["name"] == "Abt Fachgruppe A"
    split = sums["Microsoft 365 E3"]["planned_split"]
    assert split == {
        "positions": 2,
        "free_positions": 1,
        "quotas": 0,
        "accounts": 0,
        "handovers": 0,
    }

    # Geplante Pakete halten die Stelle (eine Regel für beide Bereiche und die Personalliste)
    held = client.delete(f"{BASE}/positions/{third['id']}", headers=HEADERS)
    assert held.status_code == 409 and "Lizenzpakete" in held.json()["detail"]
    client.put(f"{BASE}/positions/{third['id']}", json={"title": "Leitung"}, headers=HEADERS)
    assert client.delete(f"{BASE}/positions/{third['id']}", headers=HEADERS).status_code == 200
    assert client.get(f"{BASE}/positions/{third['id']}").status_code == 404
    assert db.get(InventoryPosition, third["stelle_id"]) is None


@pytest.mark.db
def test_people_search(manager: tuple[TestClient, FakeDirectory]) -> None:
    client, _ = manager
    person = Person(PERSON, "Ina Beispiel", "ina@example.com", "Fachgruppe A", "", True)
    overrides(client)[get_people_finder] = lambda: lambda query: [person]
    result = client.get(f"{BASE}/people", params={"q": "ina"}).json()
    assert result[0]["oid"] == PERSON

    def broken(query: str) -> list[Person]:
        raise PeopleError("aus")

    overrides(client)[get_people_finder] = lambda: broken
    assert client.get(f"{BASE}/people", params={"q": "ina"}).status_code == 503


OTHER = "55555555-0000-0000-0000-000000000001"
MAX = "55555555-0000-0000-0000-000000000002"


@pytest.mark.db
def test_deviations_notifications_and_tasks(
    manager: tuple[TestClient, FakeDirectory], db: Session
) -> None:
    from datetime import UTC, datetime

    from werkbank.config import Settings
    from werkbank.modules.licensing.notifications import licensing_notifications

    client, directory = manager
    directory.member_lists = {
        GROUP_FULL: [
            Member(PERSON, "Ina Beispiel", "ina@example.com", "Ina", "Beispiel", True),
            Member(OTHER, "Otto Muster", "otto@example.com", "Otto", "Muster", False),
        ],
        GROUP_LIMITED: [Member(PERSON, "Ina Beispiel", "ina@example.com", "Ina", "Beispiel", True)],
    }
    full = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    post(client, "/packages", {"name": "E3 limited", "group_oid": GROUP_LIMITED})
    f3 = post(client, "/packages", {"name": "F3 full", "group_oid": GROUP_F3})
    assert full["members"] == 2
    assert (
        db.scalar(select(LicGroupMember.name).where(LicGroupMember.oid == OTHER)) == "Otto Muster"
    )
    lic = db.scalar(select(TenantLicense).where(TenantLicense.sku_id == SKU_E3))
    assert lic is not None
    lic.total = 1
    db.commit()
    ina = {"oid": PERSON, "name": "Ina Beispiel", "upn": "ina@example.com"}
    base: dict[str, Any] = {}
    a = post(client, "/positions", {**base, "title": "A", "person": ina, "package_ids": [f3["id"]]})
    b = post(
        client,
        "/positions",
        {
            **base,
            "title": "B",
            "person": {"oid": MAX, "name": "Max Muster"},
            "package_ids": [full["id"]],
        },
    )
    post(client, "/positions", {**base, "title": "C", "package_ids": [full["id"]]})
    post(client, "/positions", {**base, "title": "D", "person": ina})

    # Erster Abgleich: Ausgangsstand, nichts ist „neu“, die Glocke bleibt still
    assert client.post(f"{BASE}/packages/refresh", headers=HEADERS).status_code == 200
    listing = client.get(f"{BASE}/deviations").json()
    kinds = sorted(entry["kind"] for entry in listing["entries"])
    assert kinds == sorted(
        [
            "anderes_paket",
            "nicht_in_gruppe",
            "doppelte_stelle",
            "ohne_stelle",
            "deaktiviert",
            "mehrere_pakete",
            "ueberplant",
        ]
    )
    assert not any(entry["new"] for entry in listing["entries"])
    settings = Settings(environment="test")
    now = datetime(2026, 12, 1, tzinfo=UTC)
    assert list(licensing_notifications(db, settings, now)) == []

    # Stellen tragen ihre Abweichungen, das Detail nennt sie
    rows = {row["title"]: row for row in client.get(f"{BASE}/positions").json()}
    assert set(rows["A"]["deviations"]) == {"anderes_paket", "mehrere_pakete", "doppelte_stelle"}
    assert rows["B"]["deviations"] == ["nicht_in_gruppe"]
    detail = client.get(f"{BASE}/positions/{b['id']}").json()
    assert detail["deviation_details"] == [
        f"Geplant, aber nicht in der Gruppe: Stelle {b['number']} B plant „E3 full“"
    ]
    # Der Schlüssel dazu führt zur selben Zeile im Abgleich
    keys = {
        item["key"]
        for item in client.get(f"{BASE}/deviations").json()["entries"]
        if item["position_id"] == b["id"]
    }
    assert set(detail["deviation_keys"]) == keys and len(keys) == 1

    # Neue Abweichung nach dem Ausgangsstand: wird gemeldet
    client.put(
        f"{BASE}/positions/{a['id']}",
        json={**base, "title": "A", "person": ina, "package_ids": []},
        headers=HEADERS,
    )
    client.post(f"{BASE}/packages/refresh", headers=HEADERS)
    fresh = [entry for entry in client.get(f"{BASE}/deviations").json()["entries"] if entry["new"]]
    # Ina plant nirgends mehr etwas: Stellen A und D ohne Plan
    assert [entry["kind"] for entry in fresh] == ["ohne_plan", "ohne_plan"]
    events = list(licensing_notifications(db, settings, now))
    assert [event.kind for event in events] == ["lizenzen.abweichung"] * 2
    assert "In einer Paketgruppe, Stelle plant keine Lizenz" in events[0].title

    overview = client.get(f"{BASE}/overview").json()
    packs = {pack["name"]: pack for row in overview["licenses"] for pack in row["packages"]}
    assert packs["E3 full"]["members"] == 2

    tasks = client.get("/api/tasks").json()["tasks"]
    task = next(entry for entry in tasks if entry["title"].startswith("Lizenz-Abweichung"))
    assert (task["module"], task["area"]) == ("Microsoft 365", "Lizenzverwaltung")
    # „Zu klären“ in der Übersicht ist dieselbe Zahl wie im Menü
    assert overview["todo"] == sum(
        entry["count"] for entry in tasks if entry["area"] == "Lizenzverwaltung"
    )

    # Gruppe in Entra gelöscht: Mitglieder fallen weg
    del directory.groups[GROUP_LIMITED]
    client.post(f"{BASE}/packages/refresh", headers=HEADERS)
    assert not any(
        entry["kind"] == "mehrere_pakete"
        for entry in client.get(f"{BASE}/deviations").json()["entries"]
    )


@pytest.mark.db
def test_sync_job_without_entra_does_nothing(db: Session) -> None:
    from werkbank.config import Settings
    from werkbank.modules.licensing.sync import sync_job

    db.add(LicPackage(name="P", group_oid=GROUP_FULL))
    db.commit()
    sync_job(db, Settings(environment="test"), {})
    assert db.scalar(select(LicPackage.fetched_at)) is None


@pytest.mark.db
def test_quotas(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    client, directory = manager
    directory.member_lists = {
        GROUP_FULL: [
            Member(PERSON, "Ina Beispiel", "ina@example.com", "Ina", "Beispiel", True),
            Member(OTHER, "Otto Muster", "otto@example.com", "Otto", "Muster", False),
        ],
    }
    full = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    dept_a = dept(db, "Aushilfen")
    url = f"{BASE}/quotas"
    body = {"department_id": dept_a, "name": "Bereich A", "package_id": full["id"], "amount": 1}
    # Nur vorhandene Abteilungen
    assert (
        client.post(url, json={**body, "department_id": 999999}, headers=HEADERS).status_code == 422
    )
    assert client.post(url, json={**body, "amount": -1}, headers=HEADERS).status_code == 422
    quota = post(client, "/quotas", body)
    assert quota["package_name"] == "E3 full" and quota["members"] == []
    assert quota["department_name"] == "Abt Aushilfen"
    ina = {"oid": PERSON, "name": "Ina Beispiel", "upn": "ina@example.com"}
    added = client.post(f"{url}/{quota['id']}/members", json=ina, headers=HEADERS)
    assert added.status_code == 201
    assert client.post(f"{url}/{quota['id']}/members", json=ina, headers=HEADERS).status_code == 409
    max_ = {"oid": MAX, "name": "Max Muster", "upn": "max@example.com"}
    client.post(f"{url}/{quota['id']}/members", json=max_, headers=HEADERS)
    otto = {"oid": OTHER, "name": "Otto Muster", "upn": "otto@example.com"}
    client.post(f"{url}/{quota['id']}/members", json=otto, headers=HEADERS)

    client.post(f"{BASE}/packages/refresh", headers=HEADERS)
    listing = client.get(url, params={"department_id": dept_a}).json()
    members = {member["name"]: member for member in listing[0]["members"]}
    assert members["Ina Beispiel"]["in_group"] is True
    assert members["Max Muster"]["in_group"] is False
    assert members["Otto Muster"]["enabled"] is False
    assert any("deaktiviert" in hint for hint in members["Otto Muster"]["hints"])

    kinds = {entry["kind"] for entry in client.get(f"{BASE}/deviations").json()["entries"]}
    # Mitglieder eines Kontingents gelten nicht als „ohne Stelle“; Max fehlt in der Gruppe
    assert "ohne_stelle" not in kinds
    assert {"nicht_in_gruppe", "kontingent_voll", "deaktiviert"} <= kinds

    # Geplant zählt die Menge des Kontingents
    overview = client.get(f"{BASE}/overview").json()
    assert overview["licenses"][0]["planned"] == 1
    assert overview["licenses"][0]["planned_split"]["quotas"] == 1
    assert client.get(f"{BASE}/packages").json()[0]["planned"] == 1

    removed = client.delete(f"{url}/{quota['id']}/members/{MAX}", headers=HEADERS)
    assert removed.status_code == 200 and len(removed.json()["members"]) == 2
    export = client.post(f"{url}/export", params={"department_id": dept_a}, headers=HEADERS)
    assert export.status_code == 200
    assert client.delete(f"{url}/{quota['id']}", headers=HEADERS).status_code == 200
    assert db.scalar(select(LicQuotaMember.id)) is None


@pytest.mark.db
def test_inventory_license_block(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    client, directory = manager
    directory.member_lists = {
        GROUP_FULL: [Member(PERSON, "Ina Beispiel", "ina@example.com", "Ina", "Beispiel", True)]
    }
    full = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    limited = post(client, "/packages", {"name": "E3 limited", "group_oid": GROUP_LIMITED})
    ina = {"oid": PERSON, "name": "Ina Beispiel", "upn": "ina@example.com"}
    # Eine Stelle aus dem IT-Bestand hat ihren Lizenz-Teil von selbst
    free = InventoryPosition(number="LZ-2", name="Assistenz")
    db.add(free)
    db.commit()
    lic = db.scalar(select(LicPosition).where(LicPosition.inventory_position_id == free.id))
    assert lic is not None and lic.package_ids == []
    position = post(
        client, "/positions", {"title": "A", "person": ina, "package_ids": [limited["id"]]}
    )
    client.post(f"{BASE}/packages/refresh", headers=HEADERS)

    reader = client_for(["Bestand.Reader"], "lz-bestand")
    block = reader.get(f"/api/inventory/positions/{position['stelle_id']}/license").json()
    assert block["via"] == "stelle" and block["planned_package"] == "E3 limited"
    assert block["groups"] == ["E3 full"] and block["enabled"] is True
    assert any("anderen Paketgruppe" in hint for hint in block["hints"])
    # Nur die Lizenzverwaltung bekommt den Verweis
    assert block["manage_path"] is None
    assert (
        client_for(["Tenant.Reader"], "lz-x")
        .get(f"/api/inventory/positions/{free.id}/license")
        .status_code
        == 403
    )
    empty = reader.get(f"/api/inventory/positions/{free.id}/license").json()
    assert empty["via"] is None and empty["planned_package"] is None

    # Pakete an der Stelle aus dem IT-Bestand planen
    client.put(
        f"{BASE}/positions/{lic.id}",
        json={"title": "Assistenz", "package_ids": [full["id"]]},
        headers=HEADERS,
    )
    both = client_for(["Bestand.Reader", "Lizenzen.Verwaltung"], "lz-beides")
    linked = both.get(f"/api/inventory/positions/{free.id}/license").json()
    assert linked["via"] == "stelle" and linked["planned_package"] == "E3 full"
    assert linked["manage_path"] == f"/m365/lizenzverwaltung/stellen?auswahl={lic.id}"
    assert {service["name"] for service in linked["services"]} == {
        "Exchange",
        "Teams",
        "Intune",
    }
    # Im IT-Bestand lässt sich die Stelle mit geplanten Paketen nicht löschen
    editor = client_for(["Bestand.Editor"], "lz-editor")
    blocked = editor.delete(f"/api/inventory/positions/{free.id}", headers=HEADERS)
    assert blocked.status_code == 409 and "Lizenzpakete" in blocked.json()["detail"]
    # Hardware an der Stelle: die Lizenzverwaltung löscht sie nicht
    kind = InventoryKind(name="LZ-Art")
    db.add(kind)
    db.flush()
    db.add(InventoryHardware(kind_id=kind.id, name="Gerät", position_id=free.id))
    db.commit()
    try:
        in_use = client.delete(f"{BASE}/positions/{lic.id}", headers=HEADERS)
        assert in_use.status_code == 409 and "IT-Bestand" in in_use.json()["detail"]
        bulk = client.post(
            f"{BASE}/positions/bulk/preview",
            json={"ids": [lic.id], "action": "loeschen"},
            headers=HEADERS,
        ).json()
        assert bulk["affected"] == 0
    finally:
        db.rollback()
        db.execute(delete(InventoryHardware).where(InventoryHardware.position_id == free.id))
        db.execute(delete(InventoryKind).where(InventoryKind.name == "LZ-Art"))
        db.commit()


def test_service_names_and_groups() -> None:
    from werkbank.modules.licensing.entra import OTHER_GROUP, service_group, service_label

    assert service_label("MICROSOFTBOOKINGS") == "Bookings"
    assert service_label("Windows_Autopatch") == "Windows Autopatch"
    assert service_label("MICROSOFT_TEAMS_EVENTS") == "Teams-Veranstaltungen"
    assert service_label("TEAMS1") == "Teams"
    assert service_label("SHAREPOINTWAC") == "Office im Browser"
    assert service_label("SHAREPOINTENTERPRISE") == "SharePoint und OneDrive"
    assert service_group("Intune") == "Sicherheit und Verwaltung"
    assert service_group("Bookings") == "Kommunikation und Zusammenarbeit"
    assert service_group("Nucleus") == OTHER_GROUP
    # Gruppen bestimmen die Reihenfolge, technische Namen stehen am Ende
    plans = SkuPlans(SKU_E3, (("a", "Nucleus"), ("b", "INTUNE_A"), ("c", "EXCHANGE_S_ENTERPRISE")))
    assert [item["name"] for item in services_of(plans, frozenset())] == [
        "Exchange",
        "Intune",
        "Nucleus",
    ]


@pytest.mark.db
def test_basis_and_extra_packages(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    """Eine Stelle plant höchstens ein Basispaket und beliebig viele Zusatzpakete."""
    client, directory = manager
    directory.member_lists = {
        GROUP_FULL: [Member(PERSON, "Ina Beispiel", "ina@example.com", "Ina", "Beispiel", True)],
        GROUP_LIMITED: [],
        GROUP_F3: [],
    }
    full = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    f3 = post(client, "/packages", {"name": "F3 full", "group_oid": GROUP_F3})
    extra = post(
        client, "/packages", {"name": "Zusatz A", "group_oid": GROUP_LIMITED, "kind": "zusatz"}
    )
    assert extra["kind"] == "zusatz" and full["kind"] == "basis"
    ina = {"oid": PERSON, "name": "Ina Beispiel", "upn": "ina@example.com"}
    two_basis = client.post(
        f"{BASE}/positions",
        json={"title": "A", "package_ids": [full["id"], f3["id"]]},
        headers=HEADERS,
    )
    assert two_basis.status_code == 422 and "Basispaket" in two_basis.json()["detail"]
    position = post(
        client,
        "/positions",
        {"title": "A", "person": ina, "package_ids": [extra["id"], full["id"]]},
    )
    # Basispaket zuerst
    assert [pack["name"] for pack in position["packages"]] == ["E3 full", "Zusatz A"]
    assert "Stelle angelegt, Lizenz geplant: E3 full, Zusatz A" in [
        event["text"] for event in position["events"]
    ]

    # Ina ist nur in der Gruppe des Basispakets: das Zusatzpaket fehlt
    client.post(f"{BASE}/packages/refresh", headers=HEADERS)
    rows = {row["title"]: row for row in client.get(f"{BASE}/positions").json()}
    assert rows["A"]["deviations"] == ["nicht_in_gruppe"]
    overview = client.get(f"{BASE}/overview").json()
    planned = {
        row["name"]: row["planned"] for lic in overview["licenses"] for row in lic["packages"]
    }
    assert planned["E3 full"] == 1 and planned["Zusatz A"] == 1

    # In beiden Gruppen: keine Abweichung, auch nicht „mehrere Basispakete“
    directory.member_lists[GROUP_LIMITED] = directory.member_lists[GROUP_FULL]
    client.post(f"{BASE}/packages/refresh", headers=HEADERS)
    rows = {row["title"]: row for row in client.get(f"{BASE}/positions").json()}
    assert rows["A"]["deviations"] == []

    # Zum Basispaket machen geht nicht, solange die Stelle schon eines plant
    clash = client.put(
        f"{BASE}/packages/{extra['id']}",
        json={"name": "Zusatz A", "kind": "basis"},
        headers=HEADERS,
    )
    assert clash.status_code == 409
