# ruff: noqa: F811  (Fixtures aus test_doku)
"""Live-Bausteine der Dokumentation: Gesamtzahl, feste Werte für das Aussehen und
„Ansprechpartner“ mit Kontaktangaben (nur, was die lesende Person sehen darf)."""

import json
from collections.abc import Iterator
from datetime import date, timedelta
from typing import Any, cast

import pytest
from fastapi import FastAPI
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_doku import BASE, client_for, db, space  # noqa: F401
from werkbank.modules.budget.models import BudgetContact, BudgetContract, BudgetPartner
from werkbank.modules.doku.live_people import CONTACTS, LOOKUPS_PER_CALL, ContactCache
from werkbank.modules.doku.refs import LIVE_ROWS
from werkbank.modules.inventory.models import InventoryHardware, InventoryKind
from werkbank.modules.inventory.people import PeopleError, Person, get_person_lookup
from werkbank.modules.responsibilities.models import Subject
from werkbank.modules.software.models import Software

LIVE = f"{BASE}/live-bausteine/daten"
GUID = "12345678-1234-1234-1234-123456789abc"
IT = ["Doku.Nutzer", "Bestand.Reader", "Bestand.Editor", "Software.Reader", "Software.Manager"]


def entra_person(oid: str = GUID) -> Person:
    return Person(
        oid=oid,
        name="Ina Beispiel",
        upn="ina@example.com",
        department="IT",
        job_title="",
        enabled=True,
        mail="ina@example.com",
        phone="030 000012",
    )


@pytest.fixture
def entry(db: Session) -> Iterator[dict[str, int]]:
    """Software mit einer internen Person und einem Kontakt aus dem IT-Budget."""

    def cleanup() -> None:
        db.rollback()
        db.execute(delete(Software).where(Software.name == "Beispielprogramm"))
        db.execute(delete(BudgetPartner).where(BudgetPartner.name == "Muster GmbH"))
        db.commit()
        CONTACTS.clear()

    cleanup()
    ina = client_for("Ina Beispiel", IT)
    software = ina.post("/api/software", json={"name": "Beispielprogramm"}).json()
    subject = db.scalar(select(Subject.id).where(Subject.software_id == software["id"]))
    assert subject is not None
    partner = BudgetPartner(name="Muster GmbH")
    db.add(partner)
    db.flush()
    contact = BudgetContact(
        partner_id=partner.id,
        name="Support-Hotline",
        function="Störungen melden",
        topics=["support", "technik"],
        email="support@example.com",
        phone="030 000000",
        mobile="0170 1111111",
        hours="Mo bis Fr 8 bis 17 Uhr",
        note="Vertragsnummer nennen",
        url="https://portal.example.com",
        is_primary=True,
    )
    db.add(contact)
    db.commit()
    roles = {r["name"]: r["id"] for r in ina.get("/api/responsibilities/roles").json()}
    for body in (
        {"role_id": roles["verantwortlich"], "kind": "intern", "oid": GUID, "name": "Ina Beispiel"},
        {
            "role_id": roles["Hersteller-Support"],
            "kind": "extern",
            "budget_contact_id": contact.id,
        },
    ):
        added = ina.post(f"/api/responsibilities/subjects/{subject}/people", json=body)
        assert added.status_code == 201, added.text
    yield {"subject": subject, "contact": contact.id}
    cleanup()


@pytest.mark.db
def test_contacts_internal_and_external(db: Session, space: int, entry: dict[str, int]) -> None:
    # Nur „Software lesen“, kein Recht im IT-Budget: wie im Eintrag der Zuständigkeiten
    reader = client_for("Ada Beispiel", ["Doku.Nutzer", "Software.Reader"])
    asked: list[str] = []

    def lookup(oid: str) -> Person | None:
        asked.append(oid)
        return entra_person()

    cast(FastAPI, reader.app).dependency_overrides[get_person_lookup] = lambda: lookup
    body = {"kind": "zustaendigkeiten", "subject": entry["subject"]}
    data = reader.post(LIVE, json=body).json()
    assert data["title"] == "Software: Beispielprogramm" and data["total"] == 2
    inside, outside = data["rows"]
    assert (inside["who_external"], inside["email"], inside["phone"]) == (
        False,
        "ina@example.com",
        "030 000012",
    )
    assert outside["who_external"] is True and outside["title"] == "Muster GmbH"
    assert outside["topics"] == ["Support", "Technik"]
    assert outside["hours"] == "Mo bis Fr 8 bis 17 Uhr"
    assert (outside["function"], outside["primary"], outside["former"]) == (
        "Störungen melden",
        True,
        False,
    )
    # Notiz, Mobilnummer und Portal des Kontakts verlassen den Server hier nie
    raw = json.dumps(data)
    for secret in ("0170", "Vertragsnummer", "portal.example.com"):
        assert secret not in raw
    # Der Minutentakt fragt Entra nicht jedes Mal
    reader.post(LIVE, json=body)
    assert asked == [GUID]


@pytest.mark.db
def test_contacts_need_it_rights(db: Session, space: int, entry: dict[str, int]) -> None:
    called: list[str] = []
    for name, roles in (
        ("Lea Leser", ["Doku.Nutzer"]),
        ("Bea Budget", ["Doku.Nutzer", "Budget.Reader"]),
    ):
        client = client_for(name, roles)
        cast(FastAPI, client.app).dependency_overrides[get_person_lookup] = lambda: called.append
        data = client.post(LIVE, json={"kind": "zustaendigkeiten", "subject": entry["subject"]})
        assert data.json()["allowed"] is False
        assert data.json()["rows"] is None and data.json()["total"] == 0
        assert data.json()["title"] == "" and data.json()["href"] == ""
    assert called == []


@pytest.mark.db
def test_contacts_without_entra(db: Session, space: int, entry: dict[str, int]) -> None:
    ina = client_for("Ina Beispiel", IT)

    def broken(oid: str) -> Person | None:
        raise PeopleError("aus")

    cast(FastAPI, ina.app).dependency_overrides[get_person_lookup] = lambda: broken
    data = ina.post(LIVE, json={"kind": "zustaendigkeiten", "subject": entry["subject"]})
    assert data.status_code == 200
    assert (data.json()["rows"][0]["who"], data.json()["rows"][0]["phone"]) == ("Ina Beispiel", "")
    assert data.json()["rows"][1]["phone"] == "030 000000"


def test_cache_limits_and_pauses() -> None:
    cache = ContactCache()
    asked: list[str] = []

    def lookup(oid: str) -> Person | None:
        asked.append(oid)
        return entra_person(oid) if oid != "p0" else None

    oids = [f"p{i}" for i in range(LOOKUPS_PER_CALL + 3)]
    assert len(cache.get(oids, lookup)) == LOOKUPS_PER_CALL
    # Beim nächsten Laden folgt der Rest; wer in Entra fehlt, wird nicht erneut gesucht
    assert len(cache.get(oids, lookup)) == len(oids)
    assert asked == oids

    calls = 0

    def broken(oid: str) -> Person | None:
        nonlocal calls
        calls += 1
        raise PeopleError("aus")

    # Nach einem Fehler eine Pause statt weiterer Wartezeiten; Bekanntes bleibt da
    assert set(cache.get(["p1", "x1", "x2"], broken)) == {"p1"}
    assert set(cache.get(["p1", "x1", "x2"], broken)) == {"p1"}
    assert calls == 1


@pytest.mark.db
def test_total_counts_beyond_shown_rows(db: Session, space: int) -> None:
    db.execute(delete(InventoryHardware).where(InventoryHardware.name.like("Zählgerät %")))
    db.execute(delete(InventoryKind).where(InventoryKind.name == "Zählart"))
    kind = InventoryKind(name="Zählart")
    db.add(kind)
    db.flush()
    amount = LIVE_ROWS + 4
    db.add_all(InventoryHardware(name=f"Zählgerät {i:02}", kind_id=kind.id) for i in range(amount))
    db.commit()
    ina = client_for("Ina Beispiel", IT)
    data: dict[str, Any] = ina.post(LIVE, json={"kind": "geraete", "hwkind": kind.id}).json()
    assert len(data["rows"]) == LIVE_ROWS and data["total"] == amount
    assert data["href"] == "/bestand/hardware"
    db.execute(delete(InventoryHardware).where(InventoryHardware.kind_id == kind.id))
    db.execute(delete(InventoryKind).where(InventoryKind.id == kind.id))
    db.commit()


@pytest.mark.db
def test_contract_days(db: Session, space: int) -> None:
    db.execute(delete(BudgetContract))
    partner = BudgetPartner(name="Beispiel AG")
    db.add(partner)
    db.flush()
    ends = date.today() + timedelta(days=150)
    db.add(
        BudgetContract(
            title="Wartung",
            partner_id=partner.id,
            starts_on=date.today() - timedelta(days=200),
            ends_on=ends,
            notice_months=3,
            net_cents=100,
            amount_cents=119,
            interval="jaehrlich",
        )
    )
    db.commit()
    budget = client_for("Bea Budget", ["Doku.Nutzer", "Budget.Reader"])
    data = budget.post(LIVE, json={"kind": "vertraege", "months": 6}).json()
    row = data["rows"][0]
    assert data["total"] == 1 and data["href"] == "/budget/vertraege"
    left = (date.fromisoformat(row["date"]) - date.today()).days
    assert row["days"] == left and row["status"] == f"in {left} Tagen"
    db.execute(delete(BudgetContract))
    db.execute(delete(BudgetPartner).where(BudgetPartner.id == partner.id))
    db.commit()
