"""Tickets: Mehrfachbearbeitung (Status, Zuständigkeit, Priorität, Kategorie) und Export."""

import io
import zipfile
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_tickets import BASE, SETTINGS, areas, client_for, db, new_ticket, oid_of
from werkbank.modules.tickets.models import TicketAudit, TicketEntry, TicketMailOut

__all__ = ["areas", "db"]

pytestmark = pytest.mark.db


def test_bulk_status_priority_and_rights(db: Session, areas: dict[str, int]) -> None:
    max_ = client_for("Max Muster")
    hans = client_for("Hans Haus")
    first = new_ticket(max_, areas["it"])["number"]
    second = new_ticket(max_, areas["it"], subject="Monitor flackert")["number"]
    other = new_ticket(hans, areas["ht"], subject="Heizung")["number"]

    body: dict[str, Any] = {"numbers": [first, second], "field": "status", "value": "solved"}
    preview = max_.post(f"{BASE}/bulk/preview", json=body).json()
    assert preview["affected"] == 2
    assert preview["samples"][0]["after"] == "Gelöst"
    assert max_.post(f"{BASE}/bulk/apply", json=body).json() == {
        "affected": 2,
        "unchanged": 0,
        "skipped": 0,
        "queued": False,
    }
    detail = max_.get(f"{BASE}/{first}").json()
    assert detail["status"] == "solved"
    entries = db.scalars(select(TicketEntry.body).where(TicketEntry.kind == "system")).all()
    assert any("(mehrere Tickets)" in text for text in entries)
    # Keine Mails an die Melder
    assert db.scalars(select(TicketMailOut)).all() == []
    assert "tickets_mehrfach" in set(db.scalars(select(TicketAudit.action)))

    # Fremder Bereich: das Ticket gibt es für Max nicht
    foreign = {**body, "numbers": [first, other]}
    assert max_.post(f"{BASE}/bulk/preview", json=foreign).status_code == 422
    # Unzulässige Werte
    for bad in (
        {**body, "value": "reminder"},
        {**body, "field": "priority", "value": "dringend"},
        {**body, "field": "category", "value": "999999"},
    ):
        assert max_.post(f"{BASE}/bulk/preview", json=bad).status_code == 422, bad
    priority = {**body, "field": "priority", "value": "high"}
    assert max_.post(f"{BASE}/bulk/apply", json=priority).json()["affected"] == 2


def test_bulk_assignee_follows_handover_rules(db: Session, areas: dict[str, int]) -> None:
    max_ = client_for("Max Muster")
    olga = client_for("Olga Ober")
    ina = client_for("Ina Beispiel")
    free = new_ticket(max_, areas["it"])["number"]
    other_free = new_ticket(max_, areas["it"], subject="Noch frei")["number"]
    olgas = new_ticket(olga, areas["it"], subject="Olgas Ticket")["number"]
    olga.post(f"{BASE}/bulk/apply", json={"numbers": [olgas], "field": "assignee", "value": "ich"})

    # Max: das freie nimmt er, Olgas Ticket darf er nicht übergeben
    take = {"numbers": [free, olgas], "field": "assignee", "value": "ich"}
    preview = max_.post(f"{BASE}/bulk/preview", json=take).json()
    assert preview["affected"] == 1
    assert preview["groups"][-1]["reason"] == (
        "übergeben darf nur die zuständige Person oder die Bereichsverwaltung"
    )
    assert max_.post(f"{BASE}/bulk/apply", json=take).json()["skipped"] == 1
    # Seit 0.196: ein freies Ticket weist Max auch direkt Olga zu
    give = {"numbers": [other_free], "field": "assignee", "value": oid_of("Olga Ober")}
    assert max_.post(f"{BASE}/bulk/apply", json=give).json()["affected"] == 1
    # Die Bereichsverwaltung weist beide Olga zu; Hans aus der Haustechnik geht nicht
    to_olga = {"numbers": [free, olgas], "field": "assignee", "value": oid_of("Olga Ober")}
    assert ina.post(f"{BASE}/bulk/apply", json=to_olga).json() == {
        "affected": 1,
        "unchanged": 1,
        "skipped": 0,
        "queued": False,
    }
    to_hans = {**to_olga, "value": oid_of("Hans Haus")}
    blocked = ina.post(f"{BASE}/bulk/preview", json=to_hans).json()
    assert blocked["groups"][-1]["reason"] == "Person kann in diesem Bereich nicht bearbeiten"
    people = {entry["name"] for entry in max_.get(f"{BASE}/bulk/assignable").json()}
    assert {"Max Muster", "Olga Ober"} <= people and "Hans Haus" not in people


def test_bulk_category_and_selection_export(db: Session, areas: dict[str, int]) -> None:
    ina = client_for("Ina Beispiel")
    max_ = client_for("Max Muster")
    created = ina.post(f"{SETTINGS}/areas/{areas['it']}/categories", json={"name": "Drucker"})
    assert created.status_code == 201, created.text
    category = created.json()[0]["id"]
    numbers = [new_ticket(max_, areas["it"])["number"] for _ in range(2)]
    body = {"numbers": numbers, "field": "category", "value": str(category)}
    assert max_.post(f"{BASE}/bulk/apply", json=body).json()["affected"] == 2
    listing = max_.get(BASE).json()
    assert sorted(listing["numbers"]) == sorted(numbers)
    assert {item["category"] for item in listing["items"]} == {"Drucker"}

    # Auswahl exportieren: nur die Bereichsverwaltung
    assert max_.post(f"{BASE}/export", json={"numbers": numbers}).status_code == 403
    exported = ina.post(f"{BASE}/export", json={"numbers": numbers[:1]})
    assert exported.status_code == 200
    with zipfile.ZipFile(io.BytesIO(exported.content)) as archive:
        sheet = archive.read("xl/worksheets/sheet1.xml").decode()
    assert f"T-{numbers[0]}" in sheet and f"T-{numbers[1]}" not in sheet
