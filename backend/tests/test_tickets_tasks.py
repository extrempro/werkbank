"""Tickets: Aufgabe „Dir zugewiesene Tickets“ auf der Startseite, nur aus lesbaren Bereichen."""

from typing import Any

from sqlalchemy import update
from sqlalchemy.orm import Session

from tests.test_tickets import (
    areas,  # noqa: F401 - Fixture
    client_for,
    db,  # noqa: F401 - Fixture
    new_ticket,
    oid_of,
)
from werkbank.modules.tickets.models import Ticket


def mine(name: str) -> list[dict[str, Any]]:
    tasks = client_for(name).get("/api/tasks").json()["tasks"]
    return [task for task in tasks if task["module"] == "Tickets"]


def test_assigned_open_tickets_only_in_readable_areas(
    db: Session,  # noqa: F811
    areas: dict[str, int],  # noqa: F811
) -> None:
    max_ = client_for("Max Muster")
    one = new_ticket(max_, areas["it"])
    new_ticket(max_, areas["it"])
    db.execute(update(Ticket).values(assignee_oid=oid_of("Max Muster")))
    db.execute(update(Ticket).where(Ticket.number == one["number"]).values(status="closed"))
    db.commit()
    tasks = mine("Max Muster")
    assert len(tasks) == 1 and tasks[0]["count"] == 1
    assert tasks[0]["link"] == "/tickets?ansicht=mine"
    # Einzeln nur, was auch zählt: nicht das geschlossene
    (entry,) = tasks[0]["entries"]
    assert entry["link"] != f"/tickets/{one['number']}"
    assert entry["note"].startswith("T-") and entry["due"] is None
    # Ohne Zugriff auf den Bereich zählt nichts, auch wenn das Ticket zugewiesen ist
    db.execute(update(Ticket).values(assignee_oid=oid_of("Hans Haus")))
    db.commit()
    assert mine("Hans Haus") == []
    assert mine("Max Muster") == []
