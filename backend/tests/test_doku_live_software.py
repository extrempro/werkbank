# ruff: noqa: F811  (Fixtures aus test_doku)
"""Live-Baustein „Softwarekarte“: Inhalt, Rechte und Rückverweise."""

import json
from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_doku import BASE, client_for, db, new_page, space  # noqa: F401
from werkbank.core.sessions import now_utc
from werkbank.modules.budget.models import BudgetContact, BudgetContract, BudgetPartner
from werkbank.modules.doku.content import ContentError, clean_content
from werkbank.modules.responsibilities.models import Subject
from werkbank.modules.software.models import (
    Software,
    SoftwareComponent,
    SoftwareGroup,
    SoftwareQuota,
    SoftwareUser,
)

LIVE = f"{BASE}/live-bausteine/daten"
OPTIONS = f"{BASE}/live-bausteine/optionen"
GROUP = "11111111-1111-1111-1111-11111111aaaa"
HIDDEN = "nur für die Seite selbst"
MANAGER = ["Doku.Nutzer", "Software.Reader", "Software.Manager"]
READER = ["Doku.Nutzer", "Software.Reader"]
NAMES = ("Beispielprogramm", "Beispielsuite")


def ask(client: TestClient, code: int = 200, **attrs: Any) -> dict[str, Any]:
    response = client.post(LIVE, json={"kind": "softwarekarte", **attrs})
    assert response.status_code == code, response.text
    data: dict[str, Any] = response.json()
    return data


@pytest.fixture
def setup(db: Session) -> Iterator[dict[str, int]]:
    """Einzelne Software mit Vertrag, Zuständigen, Nutzer und Gruppe; dazu ein leeres Paket."""

    def cleanup() -> None:
        db.rollback()
        db.execute(delete(Software).where(Software.name.in_(NAMES)))
        db.execute(delete(BudgetContract).where(BudgetContract.title == "Wartung Beispiel"))
        db.execute(delete(BudgetPartner).where(BudgetPartner.name == "Muster GmbH"))
        db.commit()

    cleanup()
    client = client_for("Ina Beispiel", MANAGER)
    single, suite = (
        client.post("/api/software", json={"name": name, "is_package": name == NAMES[1]}).json()
        for name in NAMES
    )
    partner = BudgetPartner(name="Muster GmbH")
    db.add(partner)
    db.flush()
    today = now_utc().date()
    contract = BudgetContract(
        title="Wartung Beispiel",
        partner_id=partner.id,
        starts_on=today - timedelta(days=300),
        ends_on=today + timedelta(days=120),
        notice_months=3,
        net_cents=123_456,
        tax_rate_bp=1900,
        amount_cents=146_913,
        interval="jaehrlich",
    )
    contacts = [
        BudgetContact(
            partner_id=partner.id,
            name=name,
            phone="030 000000",
            mobile="0170 1111111",
            email="support@example.com",
            note=HIDDEN,
            active=active,
        )
        for name, active in (("Support-Hotline", True), ("Frühere Hotline", False))
    ]
    db.add_all([contract, *contacts])
    db.flush()
    row = db.get(Software, single["id"])
    assert row is not None
    row.description, row.version, row.partner_id = "Zeichnungen freigeben", "2026.2", partner.id
    row.budget_link, row.contract_id = "vertrag", contract.id
    row.note, row.customer_number = HIDDEN, "K-4711"
    row.vault_url = "https://tresor.example.com/eintrag"
    quota = db.scalar(select(SoftwareQuota).where(SoftwareQuota.software_id == row.id))
    assert quota is not None
    quota.quantity, quota.price_cents, quota.note = 2, 9_900, HIDDEN
    db.add_all(
        [
            SoftwareUser(quota_id=quota.id, oid="oid-tom", name="Tom Muster", upn="t@example.com"),
            SoftwareGroup(
                software_id=row.id,
                quota_id=quota.id,
                group_oid=GROUP,
                name="Beispiel Nutzer",
                member_count=1,
                synced_at=now_utc(),
            ),
            SoftwareGroup(
                software_id=row.id,
                group_oid=GROUP.replace("1", "2"),
                name="Beispiel Anmeldung",
                purpose="sso",
                sync_error="Interner Fehlertext",
            ),
            SoftwareComponent(software_id=suite["id"], name="Text"),
            SoftwareComponent(software_id=suite["id"], name="Alt", active=False),
            SoftwareQuota(software_id=suite["id"], name="Standard", quantity=5),
            SoftwareQuota(software_id=suite["id"], name="Server", model="server", position=1),
        ]
    )
    db.commit()
    subject = db.scalar(select(Subject.id).where(Subject.software_id == row.id))
    roles = {r["name"]: r["id"] for r in client.get("/api/responsibilities/roles").json()}
    url = f"/api/responsibilities/subjects/{subject}/people"
    for body in (
        {
            "role_id": roles["verantwortlich"],
            "kind": "intern",
            "oid": "test:ina-beispiel",
            "name": "Ina Beispiel",
        },
        {
            "role_id": roles["Hersteller-Support"],
            "kind": "extern",
            "budget_contact_id": contacts[0].id,
        },
    ):
        response = client.post(url, json=body)
        assert response.status_code in (200, 201), response.text
    yield {"single": single["id"], "suite": suite["id"], "contact": contacts[0].id}
    cleanup()


@pytest.mark.db
def test_card(setup: dict[str, int], space: int, db: Session) -> None:
    client = client_for("Lea Leser", READER)
    data = ask(client, software=setup["single"])
    assert data["title"] == "Beispielprogramm" and data["rows"] is None
    assert data["href"] == f"/bestand/software/{setup['single']}"
    card = data["software"]
    assert (card["kind"], card["components"], card["status"]) == ("cloud", None, "betrieb")
    assert (card["description"], card["version"]) == ("Zeichnungen freigeben", "2026.2")
    assert card["partner"] == "Muster GmbH"
    people = {entry["role"]: entry["people"] for entry in card["roles"]}
    assert people["verantwortlich"][0]["name"] == "Ina Beispiel"
    assert people["verantwortlich"][0]["external"] is False
    support = people["Hersteller-Support"]
    assert [(p["name"], p["phone"], p["external"]) for p in support] == [
        ("Support-Hotline", "030 000000", True)
    ]
    contract = card["contract"]
    assert contract["title"] == "Wartung Beispiel" and contract["cancelled"] is False
    assert contract["days_text"] == f"in {contract['days']} Tagen"
    assert [(q["name"], q["quantity"], q["assigned"]) for q in card["quotas"]] == [("Lizenz", 2, 1)]
    groups = [
        (g["name"], g["purpose"], g["quota"], g["members"], g["failed"]) for g in card["groups"]
    ]
    assert groups == [
        ("Beispiel Nutzer", "lizenz", "", 1, False),
        ("Beispiel Anmeldung", "sso", "", None, True),
    ]
    # Keine Nutzer, Kosten, Kundennummer, Tresor, Notizen, Mobilnummer oder Fehlertexte
    text = json.dumps(data, ensure_ascii=False)
    hidden = ("Tom Muster", "9900", "123456", "146913", "K-4711", "tresor", "0170", "Interner")
    assert not any(value in text for value in (*hidden, HIDDEN))
    # Ein früherer Kontakt steht nicht mehr auf der Karte
    db.get_one(BudgetContact, setup["contact"]).active = False
    db.commit()
    roles = ask(client, software=setup["single"])["software"]["roles"]
    assert [entry["role"] for entry in roles] == ["verantwortlich"]


@pytest.mark.db
def test_package(setup: dict[str, int], space: int) -> None:
    card = ask(client_for("Lea Leser", READER), software=setup["suite"])["software"]
    assert card["components"] == 1
    assert (card["partner"], card["contract"], card["groups"]) == ("", None, [])
    # „Server“ zählt nach Zahl, und die ist nicht eingetragen
    assert [(q["name"], q["quantity"], q["assigned"]) for q in card["quotas"]] == [
        ("Standard", 5, 0),
        ("Server", None, None),
    ]


@pytest.mark.db
def test_only_with_software_rights(setup: dict[str, int], space: int) -> None:
    for roles in (
        ["Doku.Nutzer"],
        ["Doku.Nutzer", "Doku.Admin"],
        ["Doku.Nutzer", "Bestand.Reader", "Bestand.Editor"],
        ["Doku.Nutzer", "Budget.Reader", "Budget.Editor", "Budget.Manager"],
    ):
        client = client_for("Lea Leser", roles)
        # Gleiche Antwort, ob es die Software gibt oder nicht
        known = ask(client, software=setup["single"])
        assert known == ask(client, software=2_000_000_000)
        assert known["allowed"] is False and known["software"] is None and known["title"] == ""
        assert client.get(OPTIONS).json()["software"] == []
    names = [
        entry["name"]
        for entry in client_for("Ina Beispiel", READER).get(OPTIONS).json()["software"]
    ]
    assert set(NAMES) <= set(names)
    # Ohne Zugang zur Dokumentation gar nichts
    assert client_for("Ina Beispiel", ["Software.Reader"]).post(LIVE, json={}).status_code == 403


@pytest.mark.db
def test_input_and_gone(setup: dict[str, int], space: int) -> None:
    client = client_for("Lea Leser", READER)
    for value in (True, "1", 0, -1, 2**31, 1.5):
        ask(client, 422, software=value)
    for attrs in ({}, {"software": 2_000_000_000}):
        assert ask(client, **attrs)["note"] == "Diese Software gibt es nicht mehr."


@pytest.mark.db
def test_backlinks(setup: dict[str, int], space: int) -> None:
    client = client_for("Ina Beispiel", MANAGER)
    page = new_page(client, space, "Einrichtung")
    block = {"type": "liveBlock", "attrs": {"kind": "softwarekarte", "software": setup["single"]}}
    saved = client.put(
        f"{BASE}/pages/{page['id']}",
        json={
            "title": "Einrichtung",
            "content": {"type": "doc", "content": [block]},
            "revision": page["revision"],
        },
    )
    assert saved.status_code == 200, saved.text

    def titles(software: int) -> list[str]:
        params = {"kind": "software", "id": str(software)}
        return [r["title"] for r in client.get(f"{BASE}/backlinks", params=params).json()]

    assert titles(setup["single"]) == ["Einrichtung"]
    assert titles(setup["suite"]) == []


def test_content() -> None:
    def block(**attrs: Any) -> dict[str, Any]:
        return {"type": "doc", "content": [{"type": "liveBlock", "attrs": attrs}]}

    good = block(kind="softwarekarte", software=3)
    assert clean_content(good)[0]["content"][0]["attrs"] == {"kind": "softwarekarte", "software": 3}
    for bad in (0, -1, "3", True):
        with pytest.raises(ContentError):
            clean_content(block(kind="softwarekarte", software=bad))
