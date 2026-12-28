# ruff: noqa: F811  (Fixtures aus test_tickets)
"""Tickets: „Mails ab“ (alte Mails im Postfach bleiben unberührt), keine Eingangsbestätigung für
Mails älter als 24 Stunden, Zahlen bei „Verbindung prüfen“."""

from collections.abc import Set
from datetime import datetime, timedelta

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_tickets import FILES_DIR, SETTINGS, areas, client_for, db  # noqa: F401
from tests.test_tickets_mail import mail
from werkbank.config import Settings
from werkbank.core.sessions import now_utc
from werkbank.modules.tickets.inbound import poll_area
from werkbank.modules.tickets.mailbox import (
    GraphMailbox,
    InboxCounts,
    InboxItem,
    TestMailbox,
)
from werkbank.modules.tickets.models import Ticket, TicketArea, TicketEntry, TicketMailOut


class Inbox(TestMailbox):
    """Posteingang mit festen Mails; merkt sich, was verschoben wurde."""

    def __init__(self, items: list[tuple[str, datetime, str]]) -> None:
        self.items = items
        self.moved: list[str] = []
        self.asked_since: list[datetime | None] = []

    def inbox(
        self, mailbox: str, since: datetime | None = None, skip: Set[str] = frozenset()
    ) -> list[InboxItem]:
        # Absichtlich ungefiltert: auch ohne Filter in Graph bleiben alte Mails liegen
        self.asked_since.append(since)
        return [InboxItem(gid, at) for gid, at, _ in self.items if gid not in self.moved]

    def mime(self, mailbox: str, graph_id: str) -> bytes:
        return next(raw for gid, _, raw in self.items if gid == graph_id).encode()

    def move(self, mailbox: str, graph_id: str, folder: str) -> None:
        self.moved.append(graph_id)


@pytest.mark.db
def test_mail_since_leaves_old_mails_and_no_ack_for_stale(
    db: Session, areas: dict[str, int]
) -> None:
    area = db.get(TicketArea, areas["it"])
    assert area is not None
    now = now_utc()
    area.ack_enabled = True
    area.mail_since = now - timedelta(days=3)
    db.commit()
    box = Inbox(
        [
            ("alt", now - timedelta(days=30), mail("Uralt", message_id="ms-alt@example.com")),
            ("zwei", now - timedelta(days=2), mail("Vorgestern", message_id="ms-2@example.com")),
            ("neu", now - timedelta(minutes=5), mail("Gerade", message_id="ms-neu@example.com")),
        ]
    )
    assert poll_area(db, Settings(tickets_files_dir=FILES_DIR), box, area) == 2
    assert box.asked_since == [area.mail_since]
    assert box.moved == ["zwei", "neu"]  # die alte Mail bleibt im Posteingang
    subjects = set(db.scalars(select(Ticket.subject).where(Ticket.area_id == area.id)))
    assert {"Vorgestern", "Gerade"} <= subjects and "Uralt" not in subjects
    old = db.scalar(select(Ticket).where(Ticket.subject == "Vorgestern"))
    assert old is not None
    bodies = list(db.scalars(select(TicketEntry.body).where(TicketEntry.ticket_id == old.id)))
    assert "Keine Eingangsbestätigung: Die Mail ist älter als 24 Stunden." in bodies
    acks = list(db.scalars(select(TicketMailOut.ticket_id).where(TicketMailOut.kind == "eingang")))
    fresh = db.scalar(select(Ticket.id).where(Ticket.subject == "Gerade"))
    assert fresh in acks and old.id not in acks


@pytest.mark.db
def test_mailbox_change_sets_mail_since_and_settings(db: Session, areas: dict[str, int]) -> None:
    manager = client_for("Vera Verwaltung", ["Tickets.Verwaltung"])
    before = now_utc()
    changed = manager.put(
        f"{SETTINGS}/areas/{areas['ht']}",
        json={"name": "Haustechnik", "mailbox": "haus@example.com", "active": True},
    )
    assert changed.status_code == 200, changed.text
    area = db.get(TicketArea, areas["ht"])
    assert area is not None
    db.refresh(area)
    assert area.mail_since is not None and area.mail_since >= before - timedelta(seconds=5)

    # Bereichsverwaltung stellt „Mails ab“ zurück; ältere Oberfläche ohne Feld lässt es stehen
    ina = client_for("Ina Beispiel")
    current = ina.get(f"{SETTINGS}/areas/{areas['it']}/mail").json()
    assert "mail_since" in current
    body = {k: v for k, v in current.items() if k in _FIELDS}
    week = (now_utc() - timedelta(days=7)).isoformat()
    saved = ina.put(f"{SETTINGS}/areas/{areas['it']}/mail", json={**body, "mail_since": week})
    assert saved.status_code == 200, saved.text
    assert saved.json()["mail_since"] is not None
    kept = ina.put(f"{SETTINGS}/areas/{areas['it']}/mail", json=body).json()
    assert kept["mail_since"] == saved.json()["mail_since"]
    cleared = ina.put(f"{SETTINGS}/areas/{areas['it']}/mail", json={**body, "mail_since": None})
    assert cleared.json()["mail_since"] is None
    future = (now_utc() + timedelta(days=3)).isoformat()
    bad = ina.put(f"{SETTINGS}/areas/{areas['it']}/mail", json={**body, "mail_since": future})
    assert bad.status_code == 422
    naive = ina.put(
        f"{SETTINGS}/areas/{areas['it']}/mail", json={**body, "mail_since": "2026-12-01T08:00:00"}
    )
    assert naive.status_code == 422

    # Verbindung prüfen nennt die Zahlen (Testumgebung: leerer Posteingang)
    check = manager.post(f"{SETTINGS}/areas/{areas['ht']}/mailbox-check").json()
    assert check["ok"] is True and check["inbox_total"] == 0 and check["inbox_older"] == 0
    assert check["mail_since"] is not None


_FIELDS = {
    "external_policy",
    "max_attachment_mb",
    "allowed_types",
    "processed_days",
    "ignored_days",
    "intake_log_days",
    "review_days",
    "reopen_policy",
    "reopen_days",
    "sender_name",
    "header_title",
    "signature",
    "ack_enabled",
    "ack_text",
    "mail_events",
}


def test_graph_inbox_filter_and_counts() -> None:
    since = datetime.fromisoformat("2026-12-01T09:30:00+01:00")
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        path = request.url.path
        if path.endswith("/mailFolders/inbox"):
            return httpx.Response(200, json={"totalItemCount": 1200})
        if request.url.params.get("$count") == "true":
            return httpx.Response(200, json={"@odata.count": 1150, "value": []})
        return httpx.Response(200, json={"value": []})

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        box = GraphMailbox(http, lambda: "t")
        assert box.inbox("it@example.com", since) == []
        assert seen[-1].url.params["$filter"] == "receivedDateTime ge 2026-12-01T08:30:00Z"
        assert box.counts("it@example.com", since) == InboxCounts(1200, 1150)
        assert box.counts("it@example.com", None) == InboxCounts(1200, None)

    def no_count(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/mailFolders/inbox"):
            return httpx.Response(200, json={"totalItemCount": 3})
        return httpx.Response(400, json={"error": {"code": "BadRequest"}})

    with httpx.Client(transport=httpx.MockTransport(no_count)) as http:
        # Kann Graph die Zahl nicht liefern, bleibt sie offen; die Prüfung gelingt trotzdem
        assert GraphMailbox(http, lambda: "t").counts("it@example.com", since) == InboxCounts(
            3, None
        )
