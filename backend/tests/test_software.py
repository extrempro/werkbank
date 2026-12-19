"""Software im IT-Bestand: Rechte, Pakete, Kontingente, IT-Budget, Ansprechpartner, Suche."""

from collections.abc import Iterator
from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_budget import HEADERS
from tests.test_m365_api import client_for
from werkbank.core.models import AuditLog
from werkbank.modules.budget.models import BudgetContact, BudgetContract, BudgetPartner
from werkbank.modules.software.models import Software

BASE = "/api/software"
READER = ["Software.Reader"]
MANAGER = ["Software.Reader", "Software.Manager"]


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        db_session.execute(delete(Software))
        db_session.execute(delete(BudgetContract))
        db_session.execute(delete(BudgetContact))
        db_session.execute(delete(BudgetPartner))
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


def manager() -> TestClient:
    return client_for(MANAGER, "00000000-0000-0000-0000-0000000000a1")


def reader() -> TestClient:
    return client_for(READER, "00000000-0000-0000-0000-0000000000a2")


def create(client: TestClient, **extra: Any) -> dict[str, Any]:
    body: dict[str, Any] = {"name": "Zeiterfassung Plus", "kind": "cloud"}
    body.update(extra)
    response = client.post(BASE, json=body, headers=HEADERS)
    assert response.status_code == 201, response.text
    result: dict[str, Any] = response.json()
    return result


def contract(db: Session, quantity_net: int = 1_416_000) -> BudgetContract:
    partner = BudgetPartner(name="Firma A Software GmbH")
    db.add(partner)
    db.flush()
    row = BudgetContract(
        title="Wartung Zeiterfassung",
        partner_id=partner.id,
        starts_on=date(2026, 1, 1),
        ends_on=date(2027, 12, 31),
        renewal_months=12,
        notice_months=3,
        net_cents=quantity_net,
        tax_rate_bp=1900,
        amount_cents=round(quantity_net * 1.19),
        interval="jaehrlich",
    )
    db.add(row)
    db.commit()
    return row


def test_rights(db: Session) -> None:
    created = create(manager())
    assert reader().get(BASE).status_code == 200
    assert reader().get(f"{BASE}/{created['id']}").json()["can_manage"] is False
    response = reader().post(BASE, json={"name": "Neu"}, headers=HEADERS)
    assert response.status_code == 403
    nobody = client_for(["Bestand.Editor"], "00000000-0000-0000-0000-0000000000a3")
    assert nobody.get(BASE).status_code == 403


def test_single_software_has_one_quota(db: Session) -> None:
    client = manager()
    created = create(client)
    assert [q["name"] for q in created["quotas"]] == ["Lizenz"]
    response = client.post(f"{BASE}/{created['id']}/quotas", json={"name": "B"}, headers=HEADERS)
    assert response.status_code == 422
    quota = created["quotas"][0]
    updated = client.put(
        f"{BASE}/{created['id']}/quotas/{quota['id']}",
        json={"name": "Lizenz", "model": "person", "acquisition": "abo", "quantity": 120},
        headers=HEADERS,
    ).json()
    assert updated["quotas"][0]["quantity"] == 120
    assert (
        client.delete(f"{BASE}/{created['id']}/quotas/{quota['id']}", headers=HEADERS).status_code
        == 422
    )


def test_unique_name(db: Session) -> None:
    client = manager()
    create(client)
    response = client.post(BASE, json={"name": "ZEITERFASSUNG plus"}, headers=HEADERS)
    assert response.status_code == 409


def test_package_with_components_and_quotas(db: Session) -> None:
    client = manager()
    created = create(client, name="Kreativ-Suite", is_package=True, keywords=["Kreativ"])
    assert created["quotas"] == []
    sid = created["id"]
    for name, quantity, price in (("Alle Apps", 10, 114_000), ("PDF Pro", 40, 19_800)):
        response = client.post(
            f"{BASE}/{sid}/quotas",
            json={"name": name, "quantity": quantity, "price_cents": price},
            headers=HEADERS,
        )
        assert response.status_code == 201, response.text
    quotas = response.json()["quotas"]
    all_apps = quotas[0]["id"]
    detail = client.post(
        f"{BASE}/{sid}/components",
        json={
            "name": "Layout",
            "keywords": ["Satz", "satz", " Druckvorlage "],
            "quota_ids": [all_apps],
        },
        headers=HEADERS,
    ).json()
    component = detail["components"][0]
    assert component["keywords"] == ["Satz", "Druckvorlage"]
    assert component["quota_ids"] == [all_apps]
    # Fremdes Kontingent wird abgelehnt
    other = create(client, name="Andere")
    response = client.post(
        f"{BASE}/{sid}/components",
        json={"name": "Video", "quota_ids": [other["quotas"][0]["id"]]},
        headers=HEADERS,
    )
    assert response.status_code == 404
    # Kontingent entfernen nimmt es aus den Bestandteilen
    after = client.delete(f"{BASE}/{sid}/quotas/{all_apps}", headers=HEADERS).json()
    assert after["components"][0]["quota_ids"] == []
    # Bestandteile nur bei Paketen
    response = client.post(f"{BASE}/{other['id']}/components", json={"name": "X"}, headers=HEADERS)
    assert response.status_code == 422


def test_budget_link_and_price_from_contract(db: Session) -> None:
    client = manager()
    row = contract(db)
    created = create(client)
    sid = created["id"]
    quota = created["quotas"][0]
    client.put(
        f"{BASE}/{sid}/quotas/{quota['id']}",
        json={"name": "Lizenz", "quantity": 120},
        headers=HEADERS,
    )
    choices = client.get(f"{BASE}/choices/budget?q=wartung").json()
    assert [c["id"] for c in choices["contracts"]] == [row.id]
    response = client.put(f"{BASE}/{sid}/budget", json={"link": "vertrag"}, headers=HEADERS)
    assert response.status_code == 422
    detail = client.put(
        f"{BASE}/{sid}/budget", json={"link": "vertrag", "contract_id": row.id}, headers=HEADERS
    ).json()
    assert detail["budget"]["contract"]["yearly_net_cents"] == 1_416_000
    assert detail["budget"]["contract"]["notice_deadline"] is not None
    lic = detail["quotas"][0]
    assert lic["effective_price_cents"] == 11_800
    assert lic["price_from_contract"] is True
    listed = client.get(BASE).json()[0]
    assert listed["budget_title"] == "Wartung Zeiterfassung"
    assert listed["quantity"] == 120
    # Keine Kosten löst den Vertrag
    detail = client.put(f"{BASE}/{sid}/budget", json={"link": "keine"}, headers=HEADERS).json()
    assert detail["budget"]["contract"] is None
    assert detail["quotas"][0]["effective_price_cents"] is None


def role_ids(client: TestClient) -> dict[str, int]:
    """Rollen der Zuständigkeiten (Vorgaben aus der Migration) nach Namen."""
    return {
        role["name"]: role["id"] for role in client.get("/api/responsibilities/roles").json()
    }


def test_contacts_create_budget_partner(db: Session) -> None:
    client = manager()
    sid = create(client)["id"]
    roles = role_ids(client)
    # Eine Rolle nur für Personen aus Entra nimmt keine Externen
    response = client.post(
        f"{BASE}/{sid}/contacts",
        json={
            "kind": "extern",
            "role_id": roles["verantwortlich"],
            "new_contact": {"name": "Max Muster", "partner_name": "Firma B GmbH"},
        },
        headers=HEADERS,
    )
    assert response.status_code == 422
    contacts = client.post(
        f"{BASE}/{sid}/contacts",
        json={
            "kind": "extern",
            "role_id": roles["Hersteller-Support"],
            "new_contact": {"name": "Max Muster", "partner_name": "Firma B GmbH"},
        },
        headers=HEADERS,
    ).json()
    assert contacts[0]["partner_name"] == "Firma B GmbH"
    assert contacts[0]["role"] == "Hersteller-Support"
    assert db.scalar(select(BudgetPartner).where(BudgetPartner.name == "Firma B GmbH"))
    contacts = client.post(
        f"{BASE}/{sid}/contacts",
        json={
            "kind": "intern",
            "oid": "00000000-0000-0000-0000-0000000000b1",
            "name": "Ina Beispiel",
            "role_id": roles["verantwortlich"],
        },
        headers=HEADERS,
    ).json()
    # Sortiert nach Reihenfolge der Rollen: „verantwortlich“ vor „Hersteller-Support“
    assert [c["kind"] for c in contacts] == ["intern", "extern"]
    # Die Rolle ändern
    changed = client.put(
        f"{BASE}/{sid}/contacts/{contacts[0]['id']}",
        json={"role_id": roles["Vertretung"]},
        headers=HEADERS,
    ).json()
    assert {c["role"] for c in changed} == {"Vertretung", "Hersteller-Support"}
    contacts = [c for c in changed if c["kind"] == "extern"] + [
        c for c in changed if c["kind"] == "intern"
    ]
    assert client.get(BASE).json()[0]["responsible"][0]["name"] == "Ina Beispiel"
    response = client.delete(f"{BASE}/{sid}/contacts/{contacts[0]['id']}", headers=HEADERS)
    assert len(response.json()) == 1
    # Der Kontakt im IT-Budget bleibt
    assert db.scalar(select(BudgetContact).where(BudgetContact.name == "Max Muster"))


def test_validation_and_audit(db: Session) -> None:
    client = manager()
    response = client.post(
        BASE, json={"name": "X", "vault_url": "http://tresor.example.com/1"}, headers=HEADERS
    )
    assert response.status_code == 422
    response = client.post(BASE, json={"name": "X\nY"}, headers=HEADERS)
    assert response.status_code == 422
    created = create(client, vault_url="https://tresor.example.com/eintrag/1")
    client.put(
        f"{BASE}/{created['id']}",
        json={"name": "Zeiterfassung Plus", "status": "einfuehrung", "keywords": ["stempeln"]},
        headers=HEADERS,
    )
    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.module == "software")).all())
    assert {"software.angelegt", "software.geaendert"} <= actions


def test_search(db: Session) -> None:
    client = manager()
    sid = create(client, name="Kreativ-Suite", is_package=True)["id"]
    client.post(f"{BASE}/{sid}/components", json={"name": "Videoschnitt"}, headers=HEADERS)
    hits = client.get("/api/search?q=videoschnitt").json()["hits"]
    assert any(hit["link"] == f"/bestand/software/{sid}" for hit in hits)


def test_budget_entries_in_use_cannot_be_deleted(db: Session) -> None:
    row = contract(db)
    partner_id = row.partner_id
    client = manager()
    sid = create(client, partner_id=partner_id)["id"]
    client.put(
        f"{BASE}/{sid}/budget", json={"link": "vertrag", "contract_id": row.id}, headers=HEADERS
    )
    budget = client_for(["Budget.Editor"], "00000000-0000-0000-0000-0000000000a4")
    response = budget.delete(f"/api/budget/contracts/{row.id}", headers=HEADERS)
    assert response.status_code == 409
    assert "Software" in response.json()["detail"]
    client.put(f"{BASE}/{sid}/budget", json={"link": "keine"}, headers=HEADERS)
    assert budget.delete(f"/api/budget/contracts/{row.id}", headers=HEADERS).status_code == 200
    response = budget.delete(f"/api/budget/partners/{partner_id}", headers=HEADERS)
    assert response.status_code == 409
    assert "Software" in response.json()["detail"]
