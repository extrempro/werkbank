# ruff: noqa: F811  (Fixtures aus test_tickets)
"""IT-Bestand: Tickets an Verleih, Ausgabe und Rückgabe (Verknüpfen, Notizen, Listen, Rechte)."""

from collections.abc import Iterator
from datetime import timedelta
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from tests.test_inventory_loans import OID, lookup
from tests.test_tickets import areas, client_for, db, new_ticket  # noqa: F401
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.entries import KEEP_CLOSED, forget_old_entries
from werkbank.modules.inventory.loans import local_today
from werkbank.modules.inventory.models import (
    InventoryEntry,
    InventoryEntryTemplate,
    InventoryHardware,
    InventoryKind,
    InventoryLoan,
    InventoryPosition,
    InventoryTicketLink,
)
from werkbank.modules.inventory.people import get_person_lookup
from werkbank.modules.tickets.models import Ticket, TicketEntry

BASE = "/api/inventory"
EDITOR = ["Tickets.Nutzer", "Bestand.Editor"]


def _client(name: str, roles: list[str]) -> TestClient:
    client = client_for(name, roles)
    cast(FastAPI, client.app).dependency_overrides[get_person_lookup] = lambda: lookup
    return client


def _device(db: Session, serial: str) -> int:
    db.execute(delete(InventoryHardware).where(InventoryHardware.serial == serial))
    kind = db.scalar(select(InventoryKind).where(InventoryKind.name == "Ticket-Leihart"))
    if kind is None:
        kind = InventoryKind(name="Ticket-Leihart")
        db.add(kind)
        db.flush()
    row = InventoryHardware(kind_id=kind.id, name=f"Leihgerät {serial}", serial=serial)
    db.add(row)
    db.commit()
    return row.id


def _notes(db: Session, number: int) -> list[str]:
    db.expire_all()
    ticket = db.scalar(select(Ticket).where(Ticket.number == number))
    assert ticket is not None
    return list(
        db.scalars(
            select(TicketEntry.body)
            .where(TicketEntry.ticket_id == ticket.id, TicketEntry.kind == "system")
            .order_by(TicketEntry.created_at)
        )
    )


@pytest.fixture
def clean(db: Session) -> Session:
    db.execute(delete(InventoryTicketLink))
    db.execute(delete(InventoryLoan).where(InventoryLoan.person_oid == OID))
    db.commit()
    return db


@pytest.mark.db
def test_loan_with_ticket_notes_lists_and_rights(clean: Session, areas: dict[str, int]) -> None:
    db = clean
    ina = _client("Ina Beispiel", EDITOR)
    ticket = new_ticket(ina, areas["it"], reporter_mail="pia@example.com")
    number = ticket["number"]
    first, second = _device(db, "TL-1"), _device(db, "TL-2")
    due = (local_today() + timedelta(days=7)).isoformat()

    # Anlegen mit Ticket: gleich verknüpft, interne Notiz im Ticket
    created = ina.post(
        f"{BASE}/loans",
        json={
            "person": {"oid": OID},
            "due_on": due,
            "hardware_ids": [first, second],
            "ticket_number": number,
        },
    )
    assert created.status_code == 200, created.text
    loan = created.json()
    assert any(f"Verleih {loan['number']} verknüpft" in note for note in _notes(db, number))

    # Vorgang zeigt das Ticket; doppelt verknüpfen ändert nichts
    linked = ina.get(f"{BASE}/verleih/{loan['id']}/tickets").json()
    assert [t["number"] for t in linked["tickets"]] == [number]
    assert linked["tickets"][0]["readable"] and linked["tickets"][0]["can_edit"]
    assert linked["done"] is False
    again = ina.post(f"{BASE}/verleih/{loan['id']}/tickets", json={"number": number})
    assert again.status_code == 201 and len(again.json()["tickets"]) == 1

    # Wer den Ticket-Bereich nicht sieht: nur die Nummer, Verknüpfen nicht möglich
    hans = _client("Hans Haus", EDITOR)
    hidden = hans.get(f"{BASE}/verleih/{loan['id']}/tickets").json()["tickets"][0]
    assert hidden["readable"] is False and hidden["subject"] is None
    assert hans.get(f"{BASE}/tickets/{number}/processes").status_code == 404
    assert (
        hans.post(f"{BASE}/verleih/{loan['id']}/tickets", json={"number": number}).status_code
        == 404
    )
    # Listen: Spalte, Filter und Suche nach der Ticketnummer
    label = f"T-{number}"
    listed = ina.get(f"{BASE}/loans", params={"state": "alle", "ticket": "mit"}).json()["loans"]
    assert [(row["number"], row["tickets"]) for row in listed] == [(loan["number"], [label])]
    assert ina.get(f"{BASE}/loans", params={"state": "alle", "q": label}).json()["total"] == 1
    without = ina.get(f"{BASE}/loans", params={"state": "alle", "ticket": "ohne"}).json()
    assert loan["number"] not in [row["number"] for row in without["loans"]]
    export = ina.post(f"{BASE}/loans/export", json={"state": "alle", "ticket": "mit"})
    assert export.status_code == 200

    # Vorschläge: offene Tickets der Person zuerst, Suche nach Nummer
    hints = ina.get(f"{BASE}/ticket-suggestions", params={"mail": "PIA@example.com"}).json()
    assert hints[0]["number"] == number and hints[0]["reporter_match"] is True
    found = ina.get(f"{BASE}/ticket-suggestions", params={"q": label}).json()
    assert [hint["number"] for hint in found] == [number]
    assert hans.get(f"{BASE}/ticket-suggestions", params={"q": label}).json() == []

    # Vollständig zurück: Notiz im Ticket, Vorgang fertig
    back = ina.post(f"{BASE}/loans/{loan['id']}/return", json={"hardware_ids": [first, second]})
    assert back.status_code == 200, back.text
    assert any("ist vollständig zurück" in note for note in _notes(db, number))
    assert ina.get(f"{BASE}/verleih/{loan['id']}/tickets").json()["done"] is True

    assert ina.get(f"{BASE}/tickets/{number}/processes").json()["reporter_mail"] == (
        "pia@example.com"
    )
    # Rollen gelten je Person: die folgenden Anmeldungen ändern Inas Rechte
    # Am Ticket: auch ohne Rechte im IT-Bestand Art, Nummer, Stand; Anlegen nur mit Bearbeiten
    plain = client_for("Ina Beispiel")
    seen = plain.get(f"{BASE}/tickets/{number}/processes").json()
    assert [(p["kind"], p["number"], p["state_label"]) for p in seen["processes"]] == [
        ("verleih", loan["number"], "zurück")
    ]
    assert seen["can_create"] is False and seen["reporter_mail"] == ""

    # Ohne Bearbeiten im IT-Bestand kein Verknüpfen
    reader = client_for("Ina Beispiel", ["Tickets.Nutzer", "Bestand.Reader"])
    assert (
        reader.post(f"{BASE}/verleih/{loan['id']}/tickets", json={"number": number}).status_code
        == 403
    )

    ina = _client("Ina Beispiel", EDITOR)

    # Lösen: Notiz im Ticket, Verknüpfung weg
    removed = ina.delete(f"{BASE}/verleih/{loan['id']}/tickets/{number}")
    assert removed.status_code == 200 and removed.json()["tickets"] == []
    assert any("gelöst" in note for note in _notes(db, number))
    assert ina.delete(f"{BASE}/verleih/{loan['id']}/tickets/{number}").status_code == 404


@pytest.mark.db
def test_unknown_process_and_ticket(clean: Session, areas: dict[str, int]) -> None:
    ina = _client("Ina Beispiel", EDITOR)
    assert ina.get(f"{BASE}/verleih/999999/tickets").status_code == 404
    assert ina.get(f"{BASE}/unbekannt/1/tickets").status_code == 422
    due = (local_today() + timedelta(days=3)).isoformat()
    body: dict[str, Any] = {
        "person": {"oid": OID},
        "due_on": due,
        "hardware_ids": [_device(clean, "TL-3")],
        "ticket_number": 999999,
    }
    # Unbekanntes Ticket: nichts angelegt
    assert ina.post(f"{BASE}/loans", json=body).status_code == 404
    clean.expire_all()
    assert clean.scalar(select(InventoryLoan).where(InventoryLoan.person_oid == OID)) is None


@pytest.fixture
def entries(clean: Session) -> Iterator[int]:
    """Eine freie Stelle für Eintritte; danach ist alles wieder weg."""

    def tidy() -> None:
        clean.rollback()
        clean.execute(delete(InventoryEntry))
        clean.execute(delete(InventoryPosition).where(InventoryPosition.number == "TL-Stelle"))
        clean.commit()

    tidy()
    spot = InventoryPosition(number="TL-Stelle", name="Technik")
    clean.add(spot)
    clean.commit()
    yield spot.id
    tidy()


@pytest.mark.db
def test_entry_with_ticket(clean: Session, areas: dict[str, int], entries: int) -> None:
    db = clean
    ina = _client("Ina Beispiel", EDITOR)
    number = new_ticket(ina, areas["it"])["number"]
    body: dict[str, Any] = {
        "first_name": "Udo",
        "last_name": "Neumann",
        "first_day": (local_today() + timedelta(days=30)).isoformat(),
        "template_id": db.scalar(select(InventoryEntryTemplate.id).limit(1)),
        "position_id": entries,
        "ticket_number": 999999,
    }
    # Unbekanntes oder fremdes Ticket: nichts angelegt
    assert ina.post(f"{BASE}/entries", json=body).status_code == 404
    body["ticket_number"] = number
    hans = _client("Hans Haus", EDITOR)
    assert hans.post(f"{BASE}/entries", json=body).status_code == 404
    assert db.scalar(select(InventoryEntry.id)) is None

    created = ina.post(f"{BASE}/entries", json=body)
    assert created.status_code == 201, created.text
    entry = created.json()
    assert any(f"Eintritt {entry['number']} verknüpft" in note for note in _notes(db, number))
    linked = ina.get(f"{BASE}/eintritt/{entry['id']}/tickets").json()
    assert [row["number"] for row in linked["tickets"]] == [number]

    # Am Ticket steht kein Name: Dort lesen auch Personen ohne Rechte im IT-Bestand mit
    licences = client_for("Ina Beispiel", ["Tickets.Nutzer", "Lizenzen.Verwaltung"])
    seen = licences.get(f"{BASE}/tickets/{number}/processes").json()
    (process,) = seen["processes"]
    assert (process["kind"], process["number"]) == ("eintritt", entry["number"])
    assert process["state_label"] == "offen" and "erster Tag" in process["detail"]
    assert "Neumann" not in str(seen)
    assert not any("Neumann" in note for note in _notes(db, number))
    assert (seen["can_create"], seen["can_create_entry"]) == (False, True)
    # Die Lizenzverwaltung findet auch Tickets zum Verknüpfen, ein Leser nicht
    assert licences.get(f"{BASE}/ticket-suggestions", params={"q": str(number)}).json()
    reader = client_for("Ina Beispiel", ["Tickets.Nutzer", "Bestand.Reader"])
    assert reader.get(f"{BASE}/ticket-suggestions").status_code == 403

    ina = _client("Ina Beispiel", EDITOR)
    assert ina.post(f"{BASE}/entries/{entry['id']}/cancel").status_code == 200
    assert any("ist abgesagt" in note for note in _notes(db, number))
    # Nach Ablauf der Frist verschwindet mit dem Eintritt auch die Verknüpfung
    db.execute(update(InventoryEntry).values(closed_at=now_utc() - KEEP_CLOSED - timedelta(days=1)))
    db.commit()
    forget_old_entries(db, now_utc())
    db.commit()
    assert db.scalar(select(InventoryTicketLink.id)) is None


def test_process_states() -> None:
    from datetime import date

    from werkbank.modules.inventory.models import InventoryIssue, InventoryReturn
    from werkbank.modules.inventory.ticket_links import process_state

    today = date(2026, 12, 7)
    loan = InventoryLoan(issued_on=today, due_on=today - timedelta(days=1), returned_on=None)
    assert process_state("verleih", loan, today) == ("überfällig", False)
    loan.issued_on = today + timedelta(days=2)
    assert process_state("verleih", loan, today) == ("geplant", False)
    loan.returned_on = today
    assert process_state("verleih", loan, today) == ("zurück", True)
    assert process_state("ausgabe", InventoryIssue(state="uebergeben"), today) == (
        "übergeben",
        True,
    )
    assert process_state("ausgabe", InventoryIssue(state="bereit"), today)[1] is False
    assert process_state("rueckgabe", InventoryReturn(state="offen"), today) == ("offen", False)
    assert process_state("rueckgabe", InventoryReturn(state="abgeschlossen"), today)[1] is True
