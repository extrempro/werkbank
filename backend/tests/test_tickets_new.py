"""Tickets: neue Maske „Neues Ticket“ (Zuständigkeit, persönlich, offene Tickets, Anhänge)."""

import pytest
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from tests.test_tickets import BASE, areas, client_for, db, new_ticket, oid_of
from tests.test_tickets_uploads import PDF, upload
from werkbank.modules.tickets.models import TicketArea, TicketAttachment

__all__ = ["areas", "db"]

pytestmark = pytest.mark.db


def test_assignee_choice_and_channel_person(areas: dict[str, int]) -> None:
    max_ = client_for("Max Muster")
    olga = client_for("Olga Ober")
    olga.get(f"{BASE}/me")
    mine = new_ticket(max_, areas["it"], assignee="me", channel="person")
    assert (mine["assignee_name"], mine["channel"]) == ("Max Muster", "person")
    free = new_ticket(max_, areas["it"], assignee="none")
    assert free["assignee_name"] in ("", None)
    for_olga = new_ticket(max_, areas["it"], assignee="person", assignee_oid=oid_of("Olga Ober"))
    assert for_olga["assignee_name"] == "Olga Ober"
    stranger = {
        "area_id": areas["it"],
        "subject": "x",
        "reporter_name": "y",
        "body": "z",
        "assignee": "person",
        "assignee_oid": oid_of("Hans Haus"),
    }
    assert max_.post(BASE, json=stranger).status_code == 422
    # Altes Feld gilt weiter
    legacy = new_ticket(max_, areas["it"], assign_to_me=True)
    assert legacy["assignee_name"] == "Max Muster"


def test_open_tickets_of_reporter(areas: dict[str, int]) -> None:
    max_ = client_for("Max Muster")
    hans = client_for("Hans Haus")
    for _ in range(2):
        new_ticket(max_, areas["it"], reporter_mail="ina@example.com")
    new_ticket(max_, areas["it"], reporter_mail="andere@example.com")
    found = max_.get(f"{BASE}/people/open", params={"mail": "INA@example.com"}).json()
    assert found["total"] == 2
    assert {ticket["area"] for ticket in found["tickets"]} == {"IT"}
    # Hans sieht den Bereich IT nicht
    assert hans.get(f"{BASE}/people/open", params={"mail": "ina@example.com"}).json() == {
        "total": 0,
        "tickets": [],
    }
    assert max_.get(f"{BASE}/people/open", params={"mail": "x"}).status_code == 422


def test_attachments_on_the_original_entry(db: Session, areas: dict[str, int]) -> None:
    max_ = client_for("Max Muster")
    olga = client_for("Olga Ober")
    db.execute(update(TicketArea).where(TicketArea.id == areas["it"]).values(allowed_types=["pdf"]))
    db.commit()
    ticket = new_ticket(max_, areas["it"])
    number = ticket["number"]
    first = upload(max_, number, "foto.pdf", PDF).json()
    other = upload(olga, number, "olga.pdf", PDF).json()
    # Nur wer angelegt hat, und nur eigene Dateien
    assert (
        olga.post(f"{BASE}/{number}/uploads/original", json={"attachments": [other["id"]]})
    ).status_code == 403
    assert (
        max_.post(f"{BASE}/{number}/uploads/original", json={"attachments": [other["id"]]})
    ).status_code == 422
    done = max_.post(f"{BASE}/{number}/uploads/original", json={"attachments": [first["id"]]})
    assert done.json() == {"attached": 1}
    original = max_.get(f"{BASE}/{number}").json()["entries"][0]
    assert original["original"] is True
    assert [item["filename"] for item in original["attachments"]] == ["foto.pdf"]
    row = db.scalar(select(TicketAttachment).where(TicketAttachment.filename == "foto.pdf"))
    assert row is not None and row.entry_id is not None
