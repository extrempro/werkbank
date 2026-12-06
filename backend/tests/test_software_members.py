"""Software: Entra-Gruppen, Nutzerlisten, Abgleich, Kosten je Abteilung, Export."""

from collections.abc import Iterator
from datetime import timedelta
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_budget import HEADERS
from tests.test_m365_api import client_for
from tests.test_software import BASE, contract, create, manager, reader
from werkbank.core.sessions import now_utc
from werkbank.modules.budget.models import BudgetContact, BudgetContract, BudgetPartner
from werkbank.modules.inventory.models import InventoryDepartment, InventoryPosition
from werkbank.modules.licensing.entra import (
    DirectoryError,
    GroupHit,
    GroupInfo,
    Member,
    SkuPlans,
    get_directory,
)
from werkbank.modules.software.models import Software, SoftwareUser
from werkbank.modules.software.sync import DELETED_KEEP, refresh

GROUP = "11111111-1111-1111-1111-11111111aaaa"
SSO = "22222222-2222-2222-2222-22222222aaaa"
INA = "44444444-4444-4444-4444-4444444444a1"
TOM = "44444444-4444-4444-4444-4444444444a2"
EVA = "44444444-4444-4444-4444-4444444444a3"


class FakeDirectory:
    def __init__(self) -> None:
        self.broken = False
        self.groups = {
            GROUP: GroupInfo(GROUP, "SW-Zeit-Lizenz"),
            SSO: GroupInfo(SSO, "SW-Zeit-SSO"),
        }
        self.member_lists: dict[str, list[Member]] = {
            GROUP: [
                Member(INA, "Ina Beispiel", "ina@example.com", "Ina", "Beispiel", True),
                Member(EVA, "Eva Probe", "eva@example.com", "Eva", "Probe", True),
            ]
        }
        self.accounts = [
            Member(INA, "Ina Beispiel", "ina@example.com", "Ina", "Beispiel", True),
            Member(TOM, "Tom Test", "tom@example.com", "Tom", "Test", False),
            Member(EVA, "Eva Probe", "eva@example.com", "Eva", "Probe", True),
        ]

    def _check(self) -> None:
        if self.broken:
            raise DirectoryError("Testfehler")

    def search_groups(self, query: str) -> list[GroupHit]:
        self._check()
        return [
            GroupHit(g.oid, g.name) for g in self.groups.values() if query.lower() in g.name.lower()
        ]

    def group(self, oid: str) -> GroupInfo | None:
        self._check()
        return self.groups.get(oid)

    def members(self, oid: str) -> list[Member]:
        self._check()
        return self.member_lists.get(oid, [])

    def users(self) -> list[Member]:
        self._check()
        return self.accounts

    def sku_plans(self) -> dict[str, SkuPlans]:
        return {}


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        db_session.execute(delete(Software))
        db_session.execute(delete(BudgetContract))
        db_session.execute(delete(BudgetContact))
        db_session.execute(delete(BudgetPartner))
        db_session.execute(delete(InventoryPosition))
        db_session.execute(
            delete(InventoryDepartment).where(InventoryDepartment.name.like("Test-%"))
        )
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


def with_directory(client: TestClient, directory: FakeDirectory) -> TestClient:
    cast(FastAPI, client.app).dependency_overrides[get_directory] = lambda: directory
    return client


def person(oid: str, name: str) -> dict[str, Any]:
    return {"oid": oid, "name": name, "upn": f"{name.split()[0].lower()}@example.com"}


def setup_software(client: TestClient) -> tuple[int, int]:
    created = create(client)
    sid, qid = created["id"], created["quotas"][0]["id"]
    client.put(
        f"{BASE}/{sid}/quotas/{qid}", json={"name": "Lizenz", "quantity": 4}, headers=HEADERS
    )
    return sid, qid


def test_groups_users_and_reconcile(db: Session) -> None:
    directory = FakeDirectory()
    client = with_directory(manager(), directory)
    sid, qid = setup_software(client)
    assert [h["name"] for h in client.get(f"{BASE}/choices/groups?q=sw-zeit").json()] == [
        "SW-Zeit-Lizenz",
        "SW-Zeit-SSO",
    ]
    groups = client.post(
        f"{BASE}/{sid}/groups", json={"group_oid": GROUP, "purpose": "lizenz"}, headers=HEADERS
    ).json()
    assert groups[0]["quota_id"] == qid and groups[0]["member_count"] == 2
    client.post(f"{BASE}/{sid}/groups", json={"group_oid": SSO, "purpose": "sso"}, headers=HEADERS)
    duplicate = client.post(f"{BASE}/{sid}/groups", json={"group_oid": GROUP}, headers=HEADERS)
    assert duplicate.status_code == 409

    for oid, name in ((INA, "Ina Beispiel"), (TOM, "Tom Test")):
        response = client.post(
            f"{BASE}/{sid}/quotas/{qid}/users", json=person(oid, name), headers=HEADERS
        )
        assert response.status_code == 201, response.text
    again = client.post(
        f"{BASE}/{sid}/quotas/{qid}/users", json=person(INA, "Ina Beispiel"), headers=HEADERS
    )
    assert again.status_code == 409

    # Abgleich: Tom nur in der Liste (und nach dem Lesen deaktiviert), Eva nur in der Gruppe
    client.post(f"{BASE}/{sid}/sync", headers=HEADERS)
    items = client.get(f"{BASE}/{sid}/mismatches").json()
    kinds = sorted((i["name"], i["kind"]) for i in items)
    assert kinds == [
        ("Eva Probe", "nur_gruppe"),
        ("Tom Test", "deaktiviert"),
        ("Tom Test", "nur_liste"),
    ]
    assert client.get(BASE).json()[0]["mismatches"] == 3
    users = client.get(f"{BASE}/{sid}/quotas/{qid}/users").json()["items"]
    assert {u["name"]: u["in_group"] for u in users} == {"Ina Beispiel": True, "Tom Test": False}

    eva = next(i for i in items if i["kind"] == "nur_gruppe")
    assert [a["key"] for a in eva["actions"]] == ["in_liste", "bewusst"]
    items = client.post(
        f"{BASE}/{sid}/mismatches/decide",
        json={"key": eva["key"], "action": "in_liste"},
        headers=HEADERS,
    ).json()
    assert all(i["name"] != "Eva Probe" for i in items)
    tom = next(i for i in items if i["kind"] == "nur_liste")
    no_reason = client.post(
        f"{BASE}/{sid}/mismatches/decide",
        json={"key": tom["key"], "action": "bewusst"},
        headers=HEADERS,
    )
    assert no_reason.status_code == 422
    items = client.post(
        f"{BASE}/{sid}/mismatches/decide",
        json={"key": tom["key"], "action": "bewusst", "reason": "Vertretung"},
        headers=HEADERS,
    ).json()
    decided = next(i for i in items if i["kind"] == "nur_liste")
    assert decided["decided"] and decided["reason"] == "Vertretung"
    assert [a["key"] for a in decided["actions"]] == ["wieder_oeffnen"]
    wrong = client.post(
        f"{BASE}/{sid}/mismatches/decide",
        json={"key": decided["key"], "action": "aus_liste"},
        headers=HEADERS,
    )
    assert wrong.status_code == 409
    assert client.get(BASE).json()[0]["mismatches"] == 1

    # Leser sieht alles, darf aber nichts ändern
    viewer = with_directory(reader(), directory)
    assert viewer.get(f"{BASE}/{sid}/mismatches").status_code == 200
    assert (
        viewer.post(
            f"{BASE}/{sid}/quotas/{qid}/users", json=person(EVA, "Eva"), headers=HEADERS
        ).status_code
        == 403
    )


def test_package_group_needs_quota(db: Session) -> None:
    client = with_directory(manager(), FakeDirectory())
    sid = create(client, name="Paket", is_package=True)["id"]
    client.post(f"{BASE}/{sid}/quotas", json={"name": "A"}, headers=HEADERS)
    client.post(f"{BASE}/{sid}/quotas", json={"name": "B"}, headers=HEADERS)
    response = client.post(f"{BASE}/{sid}/groups", json={"group_oid": GROUP}, headers=HEADERS)
    assert response.status_code == 422


def test_deleted_accounts_fall_out_after_30_days(db: Session) -> None:
    directory = FakeDirectory()
    client = with_directory(manager(), directory)
    sid, qid = setup_software(client)
    client.post(f"{BASE}/{sid}/quotas/{qid}/users", json=person(TOM, "Tom Test"), headers=HEADERS)
    directory.accounts = [a for a in directory.accounts if a.oid != TOM]
    refresh(db, directory, [sid])
    db.commit()
    entry = db.scalar(select(SoftwareUser).where(SoftwareUser.oid == TOM))
    assert entry is not None and entry.entra_state == "geloescht"
    entry.missing_since = now_utc() - DELETED_KEEP - timedelta(minutes=1)
    db.commit()
    refresh(db, directory, [sid])
    db.commit()
    assert db.scalar(select(SoftwareUser).where(SoftwareUser.oid == TOM)) is None


def test_empty_account_list_changes_nothing(db: Session) -> None:
    directory = FakeDirectory()
    client = with_directory(manager(), directory)
    sid, qid = setup_software(client)
    client.post(
        f"{BASE}/{sid}/quotas/{qid}/users", json=person(INA, "Ina Beispiel"), headers=HEADERS
    )
    directory.accounts = []
    refresh(db, directory, [sid])
    db.commit()
    entry = db.scalar(select(SoftwareUser).where(SoftwareUser.oid == INA))
    assert entry is not None and entry.entra_state == "aktiv"


def test_sync_without_entra_is_503(db: Session) -> None:
    directory = FakeDirectory()
    directory.broken = True
    client = with_directory(manager(), directory)
    sid, _ = setup_software(client)
    assert client.post(f"{BASE}/{sid}/sync", headers=HEADERS).status_code == 503


def test_costs_per_department(db: Session) -> None:
    row = contract(db, quantity_net=48_000)
    department = InventoryDepartment(name="Test-Technik")
    db.add(department)
    db.flush()
    db.add(
        InventoryPosition(
            number="ST-T1", name="Technik", department_id=department.id, person_oid=INA
        )
    )
    db.commit()
    client = with_directory(manager(), FakeDirectory())
    sid, qid = setup_software(client)
    client.put(
        f"{BASE}/{sid}/budget", json={"link": "vertrag", "contract_id": row.id}, headers=HEADERS
    )
    for oid, name in ((INA, "Ina Beispiel"), (TOM, "Tom Test")):
        client.post(f"{BASE}/{sid}/quotas/{qid}/users", json=person(oid, name), headers=HEADERS)
    data = client.get(f"{BASE}/{sid}/costs").json()
    # 480 € im Jahr für 4 Lizenzen: 120 € je Lizenz
    assert data["quotas"][0]["price_cents"] == 12_000
    assert [(r["department"], r["counts"], r["cents"]) for r in data["rows"]] == [
        ("Test-Technik", [1], 12_000),
        ("ohne Stelle", [1], 12_000),
    ]
    assert data["free"]["counts"] == [2]
    assert data["total_cents"] == 48_000
    export = client.post(f"{BASE}/{sid}/costs/export", headers=HEADERS)
    assert export.status_code == 200
    assert export.headers["content-type"].startswith("application/vnd.openxml")


def test_list_export(db: Session) -> None:
    client = manager()
    create(client)
    response = client.post(f"{BASE}/export", json={}, headers=HEADERS)
    assert response.status_code == 200
    assert response.content[:2] == b"PK"
    nobody = client_for(["Bestand.Reader"], "00000000-0000-0000-0000-0000000000a9")
    assert nobody.post(f"{BASE}/export", json={}, headers=HEADERS).status_code == 403
