"""Tickets: Anhänge an Antworten und Notizen hochladen."""

from datetime import timedelta
from email import policy
from email.parser import BytesParser
from urllib.parse import quote

import pytest
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from tests.test_tickets import BASE, areas, client_for, db
from tests.test_tickets_mail import PNG, inbound, mail
from werkbank.config import Settings
from werkbank.modules.tickets.mailbox import mime_bytes
from werkbank.modules.tickets.models import Ticket, TicketArea, TicketAttachment
from werkbank.modules.tickets.outbound import build_message
from werkbank.modules.tickets.uploads import prune_pending

__all__ = ["areas", "db"]

pytestmark = pytest.mark.db

PDF = b"%PDF-1.4\n%%EOF\n"


def upload(client, number: int, name: str, data: bytes):  # type: ignore[no-untyped-def]
    return client.post(
        f"{BASE}/{number}/uploads",
        content=data,
        headers={"X-Dateiname": quote(name), "Content-Type": "application/octet-stream"},
    )


def test_upload_rules_note_and_reply(db: Session, areas: dict[str, int]) -> None:
    max_ = client_for("Max Muster")
    olga = client_for("Olga Ober")
    db.execute(
        update(TicketArea)
        .where(TicketArea.id == areas["it"])
        .values(allowed_types=["pdf", "png"], max_attachment_mb=1)
    )
    db.commit()
    number = inbound(max_, areas["it"], mail())["ticket_number"]

    # Typ am Inhalt, erlaubte Typen und Größe des Bereichs
    assert upload(max_, number, "rechnung.pdf", b"kein pdf").status_code == 422
    assert upload(max_, number, "notiz.txt", b"hallo").status_code == 422
    assert upload(max_, number, "gross.pdf", PDF + b"x" * (1024 * 1024)).status_code == 413
    first = upload(max_, number, "Rechnung März.pdf", PDF)
    assert first.status_code == 201, first.text
    assert first.json()["filename"] == "Rechnung März.pdf"
    picture = upload(max_, number, "bild.png", PNG).json()

    # Olga kann Max' Datei weder nutzen noch löschen
    note = {"body": "Siehe Anhang", "attachments": [first.json()["id"]]}
    assert olga.post(f"{BASE}/{number}/notes", json=note).status_code == 422
    assert olga.delete(f"{BASE}/{number}/uploads/{picture['id']}").status_code == 404

    saved = max_.post(f"{BASE}/{number}/notes", json=note)
    assert saved.status_code == 201, saved.text
    entry = saved.json()["entries"][-1]
    assert [a["filename"] for a in entry["attachments"]] == ["Rechnung März.pdf"]
    # Schon gesendet: nicht noch einmal verwendbar
    assert max_.post(f"{BASE}/{number}/notes", json=note).status_code == 422

    reply = {"body": "Hier das Bild", "attachments": [picture["id"]]}
    sent = max_.post(f"{BASE}/{number}/replies", json=reply)
    assert sent.status_code == 201, sent.text
    last = [e for e in sent.json()["entries"] if e["kind"] == "reply"][-1]
    assert [a["filename"] for a in last["attachments"]] == ["bild.png"]

    # Verworfen und aufgeräumt
    spare = upload(max_, number, "rest.pdf", PDF).json()
    assert max_.delete(f"{BASE}/{number}/uploads/{spare['id']}").json() == {"ok": True}
    old = upload(max_, number, "alt.pdf", PDF).json()
    db.execute(
        update(TicketAttachment)
        .where(TicketAttachment.filename == "alt.pdf")
        .values(created_at=TicketAttachment.created_at - timedelta(days=2))
    )
    db.commit()
    assert prune_pending(db, Settings(environment="test")) >= 1
    db.commit()
    assert db.scalar(select(TicketAttachment).where(TicketAttachment.filename == "alt.pdf")) is None
    assert old["filename"] == "alt.pdf"


def test_reply_mail_carries_files(db: Session, areas: dict[str, int]) -> None:
    max_ = client_for("Max Muster")
    number = inbound(max_, areas["it"], mail())["ticket_number"]
    ticket = db.scalar(select(Ticket).where(Ticket.number == number))
    area = db.get(TicketArea, areas["it"])
    assert ticket is not None and area is not None
    area.mailbox = area.mailbox or "it@example.com"
    message, _id, _to = build_message(
        db, area, ticket, "Text", auto=False, files=[("plan.pdf", "application/pdf", PDF)]
    )
    parsed = BytesParser(policy=policy.default).parsebytes(mime_bytes(message))
    names = [part.get_filename() for part in parsed.iter_attachments()]
    assert "plan.pdf" in names
    db.rollback()
