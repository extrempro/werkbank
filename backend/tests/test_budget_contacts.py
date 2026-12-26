"""IT-Budget: Ansprechpartner bei Partnern."""

from collections.abc import Iterator

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_budget import BASE, HEADERS, post
from tests.test_budget import db as budget_db  # noqa: F401
from tests.test_m365_api import client_for
from werkbank.core.models import AuditLog
from werkbank.modules.budget.models import BudgetContact


@pytest.fixture
def db(budget_db: Session) -> Iterator[Session]:  # noqa: F811
    yield budget_db


def contact(**extra: object) -> dict[str, object]:
    return {
        "name": "Ina Beispiel",
        "function": "Account Managerin",
        "topics": ["verlaengerung", "vertrieb"],
        "email": "ina.beispiel@example.com",
        "phone": "+49 123 456 780",
        **extra,
    }


@pytest.mark.db
def test_contacts_rights_validation_and_primary(db: Session) -> None:
    editor = client_for(["Budget.Editor"], "ap-it")
    reader = client_for(["Budget.Reader"], "ap-leser")
    partner = post(editor, "/partners", {"name": "Beispiel Software GmbH"}).json()
    url = f"{BASE}/partners/{partner['id']}/contacts"

    # Leser (z. B. Geschäftsführung) sehen keine Ansprechpartner
    assert reader.get(url).status_code == 403
    assert reader.post(url, json=contact(), headers=HEADERS).status_code == 403
    assert client_for(["Tenant.Reader"], "ap-fremd").get(url).status_code == 403

    first = editor.post(url, json=contact(is_primary=True), headers=HEADERS)
    assert first.status_code == 201, first.text
    ina = first.json()
    # Zuständigkeiten in fester Reihenfolge
    assert ina["topics"] == ["vertrieb", "verlaengerung"] and ina["is_primary"]

    for bad in (
        contact(name=" "),
        contact(email="kein-mail"),
        contact(phone="030<script>"),
        contact(url="http://example.com"),
        contact(topics=["kaffee"]),
        contact(note="zwei\nZeilen"),
        contact(hours="ab 8\nUhr"),
        contact(hours="x" * 81),
        contact(is_primary=True, active=False),
    ):
        assert editor.post(url, json=bad, headers=HEADERS).status_code == 422, bad
    assert (
        editor.post(f"{BASE}/partners/999999/contacts", json=contact(), headers=HEADERS).status_code
        == 404
    )

    # Ein neuer Hauptkontakt löst den alten ab
    team = editor.post(
        url,
        json=contact(
            name="Support-Team",
            email="support@example.com",
            url="https://support.example.com",
            is_primary=True,
        ),
        headers=HEADERS,
    ).json()
    listing = editor.get(url).json()
    assert [(c["name"], c["is_primary"]) for c in listing] == [
        ("Support-Team", True),
        ("Ina Beispiel", False),
    ]

    # Partnerliste: Hauptkontakt und Suchbegriffe nur für Bearbeiter
    mine = next(p for p in editor.get(f"{BASE}/partners").json() if p["id"] == partner["id"])
    assert mine["primary_contact"] == "Support-Team" and mine["contact_count"] == 2
    assert "ina.beispiel@example.com" in mine["contact_terms"]
    theirs = next(p for p in reader.get(f"{BASE}/partners").json() if p["id"] == partner["id"])
    assert theirs["primary_contact"] is None and theirs["contact_terms"] == []

    # Früher: bleibt, zählt aber nicht mehr in der Liste
    changed = editor.put(
        f"{BASE}/contacts/{ina['id']}", json=contact(active=False, phone=""), headers=HEADERS
    ).json()
    assert changed["active"] is False
    mine = next(p for p in editor.get(f"{BASE}/partners").json() if p["id"] == partner["id"])
    assert mine["contact_count"] == 1

    # Audit ohne Werte
    audit = db.scalars(
        select(AuditLog).where(AuditLog.action == "budget.ansprechpartner_geaendert")
    ).all()
    assert audit and audit[-1].details is not None
    assert audit[-1].details["felder"] == ["phone"]
    assert "ina.beispiel@example.com" not in str(audit[-1].details)

    # Globale Suche: Ansprechpartner nur für Bearbeiter
    hits = editor.get("/api/search", params={"q": "support@example"}).json()
    assert "Support-Team" in str(hits)
    assert "Support-Team" not in str(
        reader.get("/api/search", params={"q": "support@example"}).json()
    )

    assert reader.delete(f"{BASE}/contacts/{team['id']}", headers=HEADERS).status_code == 403
    assert editor.delete(f"{BASE}/contacts/{team['id']}", headers=HEADERS).status_code == 204
    assert db.get(BudgetContact, team["id"]) is None


def contract_contact(client: object, contract_id: int) -> int | None:
    entries = client.get(f"{BASE}/contracts").json()["entries"]  # type: ignore[attr-defined]
    found: int | None = next(e["contact_id"] for e in entries if e["id"] == contract_id)
    return found


@pytest.mark.db
def test_contacts_for_contracts_and_merge(db: Session) -> None:
    manager = client_for(["Budget.Manager"], "ap-verwalter")
    partner = post(manager, "/partners", {"name": "Beispiel Software GmbH"}).json()
    other = post(manager, "/partners", {"name": "Muster Systemhaus AG"}).json()
    year = manager.get(f"{BASE}/settings").json()["current_year"]
    body = {
        "title": "Wartung",
        "partner_id": partner["id"],
        "starts_on": f"{year}-01-01",
        "net_cents": 10_000,
        "tax_rate_bp": 1900,
        "interval": "monatlich",
    }
    contract = post(manager, "/contracts", body).json()
    foreign = post(manager, "/contracts", {**body, "partner_id": other["id"]}).json()
    url = f"{BASE}/partners/{partner['id']}/contacts"

    # Nur Verträge dieses Partners
    bad = manager.post(url, json=contact(contract_ids=[foreign["id"]]), headers=HEADERS)
    assert bad.status_code == 422
    ina = manager.post(url, json=contact(contract_ids=[contract["id"]]), headers=HEADERS).json()
    assert ina["contract_ids"] == [contract["id"]]
    assert contract_contact(manager, contract["id"]) == ina["id"]

    # Ohne Zuordnung fällt der Vertrag zurück auf den Hauptkontakt
    manager.put(f"{BASE}/contacts/{ina['id']}", json=contact(), headers=HEADERS)
    assert contract_contact(manager, contract["id"]) is None
    manager.put(
        f"{BASE}/contacts/{ina['id']}",
        json=contact(contract_ids=[contract["id"]], is_primary=True),
        headers=HEADERS,
    )

    # Zusammenlegen: Ansprechpartner wandern mit, der Hauptkontakt des Ziels bleibt
    post(manager, f"/partners/{other['id']}/contacts", contact(name="Max Muster", is_primary=True))
    merged = manager.post(
        f"{BASE}/partners/{partner['id']}/merge", json={"into_id": other["id"]}, headers=HEADERS
    )
    assert merged.status_code == 200, merged.text
    listing = manager.get(f"{BASE}/partners/{other['id']}/contacts").json()
    assert [(c["name"], c["is_primary"]) for c in listing] == [
        ("Max Muster", True),
        ("Ina Beispiel", False),
    ]


@pytest.mark.db
def test_notice_reminder_names_the_contact(db: Session) -> None:
    from datetime import date, timedelta

    from werkbank.config import get_settings
    from werkbank.core.sessions import now_utc
    from werkbank.modules.budget.notifications import budget_notifications

    manager = client_for(["Budget.Manager"], "ap-frist")
    partner = post(manager, "/partners", {"name": "Beispiel Software GmbH"}).json()
    today = date.today()
    ends = today + timedelta(days=75)
    body = {
        "title": "Lizenzvertrag",
        "partner_id": partner["id"],
        "starts_on": (today - timedelta(days=300)).isoformat(),
        "ends_on": ends.isoformat(),
        "notice_months": 2,
        "net_cents": 10_000,
        "tax_rate_bp": 1900,
        "interval": "jaehrlich",
    }
    contract = post(manager, "/contracts", body)
    assert contract.status_code == 201, contract.text
    url = f"{BASE}/partners/{partner['id']}/contacts"

    def reminder() -> str:
        titles = [
            event.title
            for event in budget_notifications(db, get_settings(), now_utc())
            if event.kind == "budget.kuendigung"
        ]
        assert len(titles) == 1
        return titles[0]

    assert "Ansprechpartner" not in reminder()
    manager.post(url, json=contact(is_primary=True), headers=HEADERS)
    assert reminder().endswith("· Ansprechpartner Ina Beispiel (ina.beispiel@example.com)")
    # Eigener Ansprechpartner des Vertrags geht vor
    manager.post(
        url,
        json=contact(name="Max Muster", email="", contract_ids=[contract.json()["id"]]),
        headers=HEADERS,
    )
    assert reminder().endswith("· Ansprechpartner Max Muster (+49 123 456 780)")


@pytest.mark.db
def test_hours(db: Session) -> None:
    """„Erreichbar“: freier Text; ein Fenster mit älterer Version löscht die Angabe nicht."""
    editor = client_for(["Budget.Editor"], "ap-zeiten")
    partner = post(editor, "/partners", {"name": "Beispiel Zeiten GmbH"}).json()
    url = f"{BASE}/partners/{partner['id']}/contacts"
    row = editor.post(url, json=contact(hours="  rund um die Uhr "), headers=HEADERS).json()
    assert row["hours"] == "rund um die Uhr"
    assert editor.post(url, json=contact(name="Ohne"), headers=HEADERS).json()["hours"] == ""

    def save(**extra: object) -> str:
        path = f"{BASE}/contacts/{row['id']}"
        saved = editor.put(path, json=contact(**extra), headers=HEADERS)
        assert saved.status_code == 200, saved.text
        return str(saved.json()["hours"])

    assert save() == "rund um die Uhr"
    assert save(hours="<b>Mo bis Fr</b>") == "<b>Mo bis Fr</b>"
    # Im Audit nur, dass sich das Feld geändert hat
    audit = db.scalars(
        select(AuditLog)
        .where(
            AuditLog.action == "budget.ansprechpartner_geaendert",
            AuditLog.object_id == str(row["id"]),
        )
        .order_by(AuditLog.id)
    ).all()
    assert [entry.details["felder"] for entry in audit if entry.details] == [[], ["hours"]]
    assert "Mo bis Fr" not in str([entry.details for entry in audit])
    assert save(hours="") == ""
