# ruff: noqa: F811  (Fixtures aus test_entries, test_doku und test_tickets)
"""Mails zu Eintritten: Freigabe der Doku-Seiten, Zusammenstellung, Versand, Antworten."""

import json
import socket
import threading
import time
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from email.message import EmailMessage
from pathlib import Path
from typing import Any, cast
from unittest.mock import MagicMock

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from tests.test_auth import make_settings
from tests.test_doku import db as doku_db  # noqa: F401
from tests.test_doku import doc
from tests.test_doku_bilder import image_doc, png
from tests.test_entries import (
    BASE,
    HEADERS,
    OID,
    OTHER,
    TEMPLATES,
    client,
    create,
    db,  # noqa: F401
    lookup,
    post,
    template_id,
)
from tests.test_entries import person as person_of
from tests.test_tickets import areas  # noqa: F401
from tests.test_tickets import db as tickets_db  # noqa: F401
from tests.test_tickets_mail import mail as raw_mail
from werkbank.core.app_settings import set_setting
from werkbank.core.mail import MailError, MailUnclearError, SmtpConfig, send_message
from werkbank.core.mail_layout import MailBrand
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.doku.export.document import Picture
from werkbank.modules.doku.models import (
    DokuImage,
    DokuPage,
    DokuSpace,
    DokuSpaceMember,
    DokuVersion,
)
from werkbank.modules.doku.service import cleanup
from werkbank.modules.inventory import entry_mails, entry_mails_api
from werkbank.modules.inventory.entries import local_day
from werkbank.modules.inventory.entry_mails import (
    MAIL_JOB,
    SETTINGS_KEY,
    TRIES_MAX,
    EntryMailError,
    EntryMailUnclearError,
    Letter,
    MailPlan,
    Sender,
    due_mails,
    file_name,
    has_secret,
    mail_due,
    plan_problem,
    retry_at,
    send_first,
    unknown_placeholders,
)
from werkbank.modules.inventory.entry_mails_api import _changes, get_transport
from werkbank.modules.inventory.loans import LOCAL_TZ
from werkbank.modules.inventory.models import (
    InventoryEntry,
    InventoryEntryTemplate,
    InventoryTicketLink,
)
from werkbank.modules.inventory.notifications import inventory_notifications
from werkbank.modules.inventory.people import Person, get_person_lookup
from werkbank.modules.m365_config.utcm import UtcmError
from werkbank.modules.tickets.inbound import process_raw
from werkbank.modules.tickets.mailbox import MailboxError
from werkbank.modules.tickets.models import Ticket, TicketArea, TicketEntry
from werkbank.worker.tasks import REGISTRY

MAILS = "/api/inventory/entry-mails"
WRITER = ("Bestand.Editor", "Lizenzen.Verwaltung", "Doku.Nutzer")
TEMPLATE = "ET-Mail"


class Outbox:
    """Sammelt, was verschickt würde."""

    def __init__(self) -> None:
        self.sent: list[tuple[Sender, EmailMessage]] = []
        self.error = ""

    def __call__(self, _settings: Any, sender: Sender, message: EmailMessage) -> None:
        if self.error:
            raise EntryMailError(self.error)
        self.sent.append((sender, message))

    @property
    def message(self) -> EmailMessage:
        assert len(self.sent) == 1
        return self.sent[0][1]

    def html(self) -> str:
        body = self.message.get_body(("html",))
        assert body is not None
        return str(body.get_content())

    def text(self) -> str:
        body = self.message.get_body(("plain",))
        assert body is not None
        return str(body.get_content())


def find(oid: str) -> Person | None:
    found = lookup(oid)
    return Person(**{**vars(found), "mail": "ina.beispiel@example.com"}) if found else None


@pytest.fixture
def outbox(monkeypatch: pytest.MonkeyPatch) -> Outbox:
    smtp = SmtpConfig("mail.example.com", 587, "none", None, None, "it@example.com", "IT-Hilfe")
    monkeypatch.setattr(entry_mails, "load_smtp_config", lambda *_: smtp)
    return Outbox()


@pytest.fixture
def pages(db: Session, doku_db: Session) -> Iterator[dict[str, DokuPage]]:
    """Arbeitsbereich „Onboarding“ mit drei Seiten, für Mails eingestellt."""
    db.execute(delete(InventoryEntryTemplate).where(InventoryEntryTemplate.name == TEMPLATE))
    space = DokuSpace(name="Onboarding")
    db.add(space)
    db.flush()
    who = f"test:eintritt-{'-'.join(WRITER)}"
    db.add(DokuSpaceMember(space_id=space.id, oid=who.lower(), name="Rita Reviewer", role="edit"))
    rows = {
        key: DokuPage(space_id=space.id, title=title, content=doc(text))
        for key, title, text in (
            ("start", "Erste Anmeldung", "Dein Anmeldename ist {Mailadresse}."),
            ("vpn", "VPN", "Klick auf Verbinden."),
            ("druck", "Drucken: so klappt es", "Karte an den Drucker halten."),
        )
    }
    db.add_all(rows.values())
    set_setting(db, SETTINGS_KEY, {"space_id": space.id}, None)
    db.commit()
    yield rows
    db.rollback()
    set_setting(db, SETTINGS_KEY, {}, None)
    db.execute(delete(InventoryEntryTemplate).where(InventoryEntryTemplate.name == TEMPLATE))
    db.commit()


def member_oid(db: Session) -> str:
    return db.scalars(select(DokuSpaceMember.oid)).one()


def writer(outbox: Outbox | None = None) -> TestClient:
    result = client(*WRITER)
    app = cast(FastAPI, result.app)
    if outbox is not None:
        app.dependency_overrides[get_transport] = lambda: outbox
    return result


def approve(who: TestClient, page: DokuPage) -> dict[str, Any]:
    shown = who.get(f"{MAILS}/pages/{page.id}/preview")
    assert shown.status_code == 200, shown.text
    done = who.post(
        f"{MAILS}/pages/{page.id}/approve",
        json={"revision": shown.json()["revision"]},
        headers=HEADERS,
    )
    assert done.status_code == 200, done.text
    return cast(dict[str, Any], done.json())


def plan(*parts: dict[str, Any], subject: str = "Deine IT zum Start") -> dict[str, Any]:
    return {"subject": subject, "parts": [{"text": "Hallo {Vorname},\n\nwillkommen!"}, *parts]}


def with_mail(db: Session, who: TestClient, mail: dict[str, Any]) -> int:
    """Eigene Vorlage wie „Büroarbeitsplatz“, mit dieser Mail."""
    source = db.get_one(InventoryEntryTemplate, template_id(db))
    row = InventoryEntryTemplate(name=TEMPLATE, steps=source.steps)
    db.add(row)
    db.commit()
    saved = who.put(f"{MAILS}/templates/{row.id}", json={"mail": mail}, headers=HEADERS)
    assert saved.status_code == 200, saved.text
    return row.id


def started(db: Session, template: int, **extra: Any) -> dict[str, Any]:
    """Eintritt mit erstem Tag heute und bestätigtem Konto."""
    entry = create(db, template_id=template, first_day=local_day(now_utc()).isoformat(), **extra)
    done = post(client(), f"{entry['id']}/account", {"oid": OID})
    assert done.status_code == 200, done.text
    return cast(dict[str, Any], done.json())


def noon() -> datetime:
    """Mittag des heutigen Tages vor Ort; kurz nach Mitternacht ist in UTC noch gestern."""
    return now_utc().astimezone(LOCAL_TZ).replace(hour=12, minute=0).astimezone(UTC)


def state(entry_id: int) -> dict[str, Any]:
    response = client().get(f"{BASE}/{entry_id}")
    return cast(dict[str, Any], response.json()["mail"])


# --- ohne Datenbank -------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "secret"),
    [
        ("Das Startkennwort bekommst du persönlich von der IT.", False),
        ("Vergib ein eigenes Kennwort.", False),
        ("Passwort: Sommer2026", True),
        ("Dein Startkennwort lautet Sommer", True),
        ("Der WLAN-Schlüssel ist abc123", True),
        ("PIN = 1234", True),
        ("Kennwort:\nsteht auf dem Zettel", False),
        ("Dein Passwort ist persönlich.", False),
        ("Das Kennwort ist 90 Tage gültig.", False),
        ("Kennwort ändern: Drück Strg, Alt und Entf.", False),
        ("Pinnwand: im Flur", False),
        ("Kennwort für das WLAN: Sommer", True),
        ("Passwort - Sommer2026", True),
        ("Passwort (Start): Sommer", True),
        ("Kennwort Sommer2026", True),
        ("PIN 1234", True),
        ("PW: x", True),
        ("Zugangscode: 4711", True),
        ("WLAN-Key: abc", True),
        ("API-Token: abc", True),
        ("WLAN-Kennwort | Sommer2026", True),
        ("Passwort:\nSommer2026", True),
        ("Passwort \t   :\n \n\n   Sommer2026", True),
    ],
)
def test_secrets_are_noticed(text: str, secret: bool) -> None:
    assert has_secret(text) is secret


@pytest.mark.parametrize(
    "piece",
    ["kennwort", "kennwort ", "kennwort für das ", "kennwort (", "pin ", "a1", "x"],
)
def test_secret_search_stays_fast_in_long_texts(piece: str) -> None:
    text = "kennwort" + " " * 50_000 + piece * 20_000 + "\n" * 50_000
    started = time.perf_counter()
    has_secret(text)
    assert time.perf_counter() - started < 3


def test_changes_show_the_place_that_differs() -> None:
    long = "Wort " * 100
    old, new = _changes(long, f"{long}fremdeadresse")
    assert "fremde" not in old.text and "fremdeadresse" in new.text
    _, new = _changes(f"alt {long} ende", f"neu {long} fremdeadresse")
    assert new.text.startswith("neu") and "fremdeadresse" in new.text
    [added] = _changes("gleich", f"gleich\n{long}fremdeadresse")
    assert "fremdeadresse" in added.text
    started = time.perf_counter()
    for lines in (100, 330, 3000):
        assert _changes("x\n" * lines, "x\ny\n" * lines)
        assert _changes("a\nb\n" * lines, "b\nc\na\n" * lines)
    assert time.perf_counter() - started < 5


def test_repeated_pictures_do_not_blow_up_the_preview(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        entry_mails_api, "load_mail_brand", lambda _db: MailBrand("IT", "#336699", None)
    )
    monkeypatch.setattr(
        entry_mails_api, "_preview_sender", lambda *_: (Sender("IT", "", "IT", "", ""), "")
    )
    letter = Letter(
        subject="x",
        html='<img src="cid:bild-1" alt="">' * 300,
        text="x",
        pictures={"bild-1": Picture("image/png", b"x" * 300_000, 10, 10)},
    )
    shown = entry_mails_api._preview(MagicMock(), make_settings(), letter, "")
    assert len(shown.html) < 1_000_000


def test_plan_rules() -> None:
    page = "11111111-2222-3333-4444-555555555555"
    ok = MailPlan.model_validate(plan({"page_id": page, "form": "pdf", "step": "geraete"}))
    assert plan_problem(ok) == ""
    twice = MailPlan.model_validate(plan({"page_id": page}, {"page_id": page}))
    assert "nur einmal" in plan_problem(twice)
    assert "{Name}" in plan_problem(MailPlan.model_validate(plan({"text": "Hallo {Name}"})))
    assert "Zugangsdaten" in plan_problem(MailPlan.model_validate(plan({"text": "PIN: 1234"})))
    assert unknown_placeholders("{Vorname} {Foo} {Foo}") == ["Foo"]


def test_file_names_are_safe_and_unique() -> None:
    assert file_name('VPN: "Start"/Ende', []) == "VPN Start Ende.pdf"
    assert file_name("VPN", ["VPN.pdf"]) == "VPN 2.pdf"
    assert file_name("???", []) == "Anleitung.pdf"
    assert "\u202e" not in file_name("a\u202egnp", [])


def test_mail_goes_in_the_morning_of_the_first_day() -> None:
    day = datetime.fromisoformat("2027-02-01T06:00:00+01:00")
    entry = InventoryEntry(first_day=day.date())
    assert not mail_due(entry, day - timedelta(days=1))
    assert not mail_due(entry, day)
    assert mail_due(entry, day + timedelta(hours=1))
    # Konto erst am Folgetag bestätigt: dann ohne Wartezeit
    assert mail_due(entry, day + timedelta(days=1))


def test_job_is_registered() -> None:
    assert MAIL_JOB in REGISTRY


# --- Freigabe -------------------------------------------------------------------------------


@pytest.mark.db
def test_approval_freezes_the_page(db: Session, pages: dict[str, DokuPage]) -> None:
    who, page = writer(), pages["vpn"]
    before = who.get(f"{MAILS}/pages/{page.id}").json()
    assert (before["in_mails"], before["state"], before["can_approve"]) == (True, "offen", True)
    assert approve(who, page)["state"] == "frei"

    page.content = doc("Klick auf Trennen.")
    page.revision += 1
    db.commit()
    assert who.get(f"{MAILS}/pages/{page.id}").json()["state"] == "geaendert"
    shown = who.get(f"{MAILS}/pages/{page.id}/preview").json()
    assert [(row["kind"], row["text"]) for row in shown["changes"]] == [
        ("weg", "Klick auf Verbinden."),
        ("neu", "Klick auf Trennen."),
    ]
    # Die Mail zeigt weiter den freigegebenen Stand
    body = {"mail": plan({"page_id": str(page.id)}), "steps": []}
    mail = who.post(f"{MAILS}/preview", json=body, headers=HEADERS).json()
    assert "Verbinden" in mail["html"] and "Trennen" not in mail["html"]
    # Freigeben lässt sich nur, was die Person gesehen hat
    old = who.post(f"{MAILS}/pages/{page.id}/approve", json={"revision": 1}, headers=HEADERS)
    assert old.status_code == 409
    assert who.post(f"{MAILS}/pages/{page.id}/withdraw", headers=HEADERS).json()["state"] == "offen"
    mail = who.post(f"{MAILS}/preview", json=body, headers=HEADERS).json()
    assert mail["missing"] == 1
    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.object_id == str(page.id))))
    assert {"bestand.mailseite_freigegeben", "bestand.mailseite_zurueckgezogen"} <= actions


@pytest.mark.db
def test_approval_needs_both_rights_and_no_secrets(db: Session, pages: dict[str, DokuPage]) -> None:
    page = pages["vpn"]
    path = f"{MAILS}/pages/{page.id}"
    body = {"revision": page.revision}
    # Ohne Doku-Rechte gibt es die Seite nicht, ohne Bestand.Editor keine Freigabe
    assert client("Bestand.Editor").post(f"{path}/approve", json=body, headers=HEADERS).status_code
    assert client("Bestand.Editor").get(f"{path}/preview").status_code == 404
    assert client("Bestand.Editor", "Doku.Nutzer").get(path).status_code == 404
    for roles in (("Doku.Nutzer",), ("Bestand.Reader", "Doku.Nutzer")):
        assert client(*roles).post(f"{path}/approve", json=body, headers=HEADERS).status_code == 403
    # Nur lesen genügt nicht
    row = db.scalars(select(DokuSpaceMember)).one()
    row.role = "read"
    db.commit()
    assert writer().post(f"{path}/approve", json=body, headers=HEADERS).status_code == 403
    row.role = "edit"
    page.content = doc("Passwort: Sommer2026")
    db.commit()
    assert writer().get(f"{path}/preview").json()["secret"] is True
    refused = writer().post(f"{path}/approve", json=body, headers=HEADERS)
    assert refused.status_code == 422 and "Zugangsdaten" in refused.text


@pytest.mark.db
def test_approved_pictures_survive_the_nightly_cleanup(
    db: Session, pages: dict[str, DokuPage]
) -> None:
    page = pages["vpn"]
    data = png()
    image = DokuImage(
        page_id=page.id,
        content_type="image/png",
        data=data,
        size=len(data),
        width=40,
        height=30,
        created_at=now_utc() - timedelta(days=30),
    )
    db.add(image)
    db.flush()
    page.content = image_doc(str(image.id), width=40, height=30, percent=100)
    db.commit()
    approve(writer(), page)
    page.content = doc("Ohne Bild")
    page.updated_at = now_utc() - timedelta(days=9)
    db.commit()
    cleanup(db, now_utc() + timedelta(days=800))
    assert db.scalar(select(DokuImage.id).where(DokuImage.page_id == page.id)) is not None
    body = {"mail": plan({"page_id": str(page.id)}), "steps": []}
    shown = writer().post(f"{MAILS}/preview", json=body, headers=HEADERS).json()
    assert "data:image/png;base64," in shown["html"] and "cid:" not in shown["html"]


# --- Vorlage und Einstellungen ----------------------------------------------------------------


@pytest.mark.db
def test_template_mail_rules(db: Session, pages: dict[str, DokuPage]) -> None:
    who = writer()
    row = InventoryEntryTemplate(name=TEMPLATE, steps=[])
    db.add(row)
    db.commit()
    path = f"{MAILS}/templates/{row.id}"
    part = {"page_id": str(pages["vpn"].id)}
    refused = who.put(path, json={"mail": plan(part)}, headers=HEADERS)
    assert refused.status_code == 422 and "freigegeben" in refused.text
    approve(who, pages["vpn"])
    assert who.put(path, json={"mail": plan(part)}, headers=HEADERS).status_code == 200
    assert who.get(path).json()["mail"]["parts"][1]["page_id"] == str(pages["vpn"].id)
    listed = {t["name"]: t["has_mail"] for t in who.get(TEMPLATES).json()["templates"]}
    assert listed[TEMPLATE] is True and listed["Büroarbeitsplatz"] is False
    assert who.get(f"{MAILS}/pages/{pages['vpn'].id}").json()["templates"] == [TEMPLATE]
    bad = who.put(path, json={"mail": plan({"text": "Passwort: x"})}, headers=HEADERS)
    assert bad.status_code == 422
    assert who.put(path, json={"mail": None}, headers=HEADERS).json()["mail"] is None
    for roles in (("Bestand.Reader",), ("Lizenzen.Verwaltung",)):
        assert client(*roles).get(path).status_code == 403


@pytest.mark.db
def test_unapproved_titles_need_doku_rights(db: Session, pages: dict[str, DokuPage]) -> None:
    approve(writer(), pages["vpn"])
    mine = writer().get(f"{MAILS}/settings").json()
    assert {row["title"] for row in mine["pages"]} == {page.title for page in pages.values()}
    other = client("Bestand.Editor").get(f"{MAILS}/settings").json()
    # Freigegebene Seiten sieht, wer Vorlagen pflegt; andere Titel verrät die Seite nicht
    assert [(row["title"], row["readable"]) for row in other["pages"]] == [("VPN", False)]
    assert other["spaces"] == []


@pytest.mark.db
def test_settings_only_with_own_rights(
    db: Session, pages: dict[str, DokuPage], tickets_db: Session, areas: dict[str, int]
) -> None:
    foreign = DokuSpace(name="Geheim")
    db.add(foreign)
    db.commit()
    body = {
        "space_id": pages["vpn"].space_id,
        "area_id": None,
        "lead_subject": "Bereit",
        "lead_body": "Hallo {Führungskraft}",
    }
    who = writer()

    def save(**change: Any) -> Any:
        return who.put(f"{MAILS}/settings", json={**body, **change}, headers=HEADERS)

    assert save().status_code == 200
    assert save(space_id=foreign.id).status_code == 422
    # Aus einem Postfach, für das die Person keine Rolle hat, geht nichts
    assert save(area_id=areas["it"]).status_code == 422
    assert save(lead_body="{Geheim}").status_code == 422
    assert client("Bestand.Reader").get(f"{MAILS}/settings").status_code == 403


# --- Versand --------------------------------------------------------------------------------


@pytest.mark.db
def test_first_mail(db: Session, pages: dict[str, DokuPage], outbox: Outbox) -> None:
    who = writer(outbox)
    for page in pages.values():
        approve(who, page)
    template = with_mail(
        db,
        who,
        plan(
            {"page_id": str(pages["start"].id)},
            {"page_id": str(pages["vpn"].id), "step": "gibt-es-nicht"},
            {"page_id": str(pages["druck"].id), "form": "pdf", "step": "geraete"},
        ),
    )
    entry = started(db, template)
    assert entry["mail"]["state"] == "geplant"
    assert due_mails(db, noon()) == [entry["id"]]
    db.rollback()
    assert send_first(db, make_settings(), entry["id"], find, outbox, noon()) == ""

    message = outbox.message
    assert message["To"] == "Ina Beispiel <ina.beispiel@example.com>"
    assert message["Subject"] == "Deine IT zum Start"
    text = outbox.text()
    assert "Hallo Ina," in text and "ina.beispiel@example.com" in text
    # Ohne die Aufgabe kommt der Teil nicht mit
    assert "Verbinden" not in text
    # Als Anhang: nur Titel und ein Satz im Text
    assert "Drucken" in text and "Karte an den Drucker" not in text
    files = [part.get_filename() for part in message.iter_attachments()]
    assert files == ["Drucken so klappt es.pdf"]
    pdf = next(message.iter_attachments()).get_content()
    assert pdf.startswith(b"%PDF")

    after = state(entry["id"])
    assert (after["state"], after["to"]) == ("gesendet", "ina.beispiel@example.com")
    shown = who.get(f"{MAILS}/entries/{entry['id']}").json()
    assert "Hallo Ina," in shown["sent_text"] and shown["preview"] is None
    # Nie zweimal
    assert due_mails(db, noon()) == []
    assert "schon verschickt" in send_first(db, make_settings(), entry["id"], find, outbox, noon())
    assert len(outbox.sent) == 1
    # Kein Name und keine Adresse im Protokoll
    logged = db.scalars(select(AuditLog).where(AuditLog.action == "bestand.eintritt_mail")).all()
    assert logged and not any("beispiel" in json.dumps(row.details or {}).lower() for row in logged)


@pytest.mark.db
def test_no_mail_before_the_account_or_the_day(
    db: Session, pages: dict[str, DokuPage], outbox: Outbox
) -> None:
    who = writer(outbox)
    template = with_mail(db, who, plan())
    early = create(db, template_id=template)
    assert early["mail"]["state"] == "wartet"
    path = f"{MAILS}/entries/{early['id']}/send"
    assert "wartet auf das Konto" in who.post(path, json={}, headers=HEADERS).text
    post(client(), f"{early['id']}/account", {"oid": OID})
    assert "Vor dem ersten Tag" in who.post(path, json={}, headers=HEADERS).text
    assert due_mails(db, noon()) == []
    db.rollback()
    post(client(), f"{early['id']}/cancel")
    assert state(early["id"])["state"] == "ohne"
    assert "abgesagt" in who.post(path, json={}, headers=HEADERS).text
    assert outbox.sent == []
    assert client("Software.Manager").post(path, headers=HEADERS).status_code == 403


@pytest.mark.db
def test_failure_retries_then_rings(
    db: Session, pages: dict[str, DokuPage], outbox: Outbox
) -> None:
    entry = started(db, with_mail(db, writer(), plan()))
    outbox.error = "Der Server ist nicht erreichbar."
    now = noon()
    for turn in range(1, TRIES_MAX + 1):
        assert due_mails(db, now) == [entry["id"]]
        db.rollback()
        assert send_first(db, make_settings(), entry["id"], find, outbox, now)
        row = db.get_one(InventoryEntry, entry["id"], populate_existing=True)
        events = {e.kind for e in inventory_notifications(db, make_settings(), now)}
        assert ("bestand.eintritt_mail" in events) is (turn >= 2)
        again = retry_at(row)
        assert (again is None) is (turn == TRIES_MAX)
        # Dazwischen gibt es keinen weiteren Versuch
        assert due_mails(db, now + timedelta(minutes=1)) == []
        now = again or now
        db.rollback()
    assert due_mails(db, now + timedelta(days=3)) == []
    db.rollback()
    shown = state(entry["id"])
    assert (shown["state"], shown["error"]) == ("fehler", outbox.error)
    outbox.error = ""
    assert send_first(db, make_settings(), entry["id"], find, outbox, now) == ""


@pytest.mark.db
def test_unclear_mail_is_not_repeated(
    db: Session, pages: dict[str, DokuPage], outbox: Outbox
) -> None:
    """Fällt die Werkbank mitten im Versand aus, entscheidet ein Mensch."""
    entry = started(db, with_mail(db, writer(), plan()))
    row = db.get_one(InventoryEntry, entry["id"], populate_existing=True)
    row.mail_state, row.mail_at = "laeuft", now_utc() - timedelta(hours=1)
    db.commit()
    assert state(entry["id"])["state"] == "unklar"
    assert due_mails(db, noon() + timedelta(days=1)) == []


@pytest.mark.db
def test_disabled_account_and_missing_address(
    db: Session, pages: dict[str, DokuPage], outbox: Outbox
) -> None:
    entry = started(db, with_mail(db, writer(), plan()))
    cases = (
        (lambda _: None, "nicht mehr"),
        (lambda oid: person_of(oid, "Ina Beispiel", enabled=False), "deaktiviert"),
        (lambda oid: person_of(oid, "Ina Beispiel"), "keine Mailadresse"),
    )
    for who, text in cases:
        assert text in send_first(db, make_settings(), entry["id"], who, outbox, noon())
    assert outbox.sent == []


@pytest.mark.db
def test_wrong_account_gets_a_fresh_mail(
    db: Session, pages: dict[str, DokuPage], outbox: Outbox
) -> None:
    entry = started(db, with_mail(db, writer(), plan()))
    assert send_first(db, make_settings(), entry["id"], find, outbox, noon()) == ""
    undone = post(client(), f"{entry['id']}/account/undo").json()
    assert undone["mail"]["state"] == "wartet" and undone["mail"]["to"] == ""
    assert any("falsche Konto" in event["text"] for event in undone["events"])
    post(client(), f"{entry['id']}/account", {"oid": OID})
    assert send_first(db, make_settings(), entry["id"], find, outbox, noon()) == ""
    assert len(outbox.sent) == 2


@pytest.mark.db
def test_no_silent_way_around_the_area(
    db: Session,
    pages: dict[str, DokuPage],
    outbox: Outbox,
    tickets_db: Session,
    areas: dict[str, int],
) -> None:
    """Fehlt das Postfach des Bereichs, geht nichts über den allgemeinen Mailserver."""
    entry = started(db, with_mail(db, writer(), plan()))
    space = pages["vpn"].space_id
    set_setting(db, SETTINGS_KEY, {"space_id": space, "area_id": areas["it"]}, None)
    area = db.get_one(TicketArea, areas["it"])
    area.mailbox = ""
    db.commit()
    assert "kein Postfach" in send_first(db, make_settings(), entry["id"], find, outbox, noon())
    assert outbox.sent == []


@pytest.mark.db
def test_too_large_mail_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(entry_mails, "MIME_MAX", 100)
    message = EmailMessage()
    message.set_content("x" * 200)
    sender = Sender("IT", "it@example.com", "IT", "", "", area_id=1)
    with pytest.raises(EntryMailError, match="zu groß"):
        entry_mails.deliver(make_settings(), sender, message)


@pytest.mark.db
def test_lead_info_goes_once(db: Session, pages: dict[str, DokuPage], outbox: Outbox) -> None:
    lead = {"oid": OID, "name": "Toni Beispiel", "upn": "toni@example.com"}
    entry = started(db, with_mail(db, writer(), plan()), lead=lead)
    for task in entry["tasks"]:
        if task["done_at"] is None:
            post(client(), f"{entry['id']}/tasks/{task['id']}/done")
    path = f"{MAILS}/entries/{entry['id']}/lead"
    second: list[int] = []

    def transport(*args: Any) -> None:
        # Während die Info hinausgeht, startet ein zweiter Klick keine weitere
        second.append(who.post(path, headers=HEADERS).status_code)
        outbox(*args)

    who = client(*WRITER)
    app = cast(FastAPI, who.app)
    app.dependency_overrides[get_transport] = lambda: transport
    app.dependency_overrides[get_person_lookup] = lambda: find
    done = who.post(path, headers=HEADERS)
    assert done.status_code == 200, done.text
    assert second == [409] and len(outbox.sent) == 1
    assert state(entry["id"])["lead_state"] == "gesendet"
    assert who.post(path, headers=HEADERS).status_code == 409


@pytest.mark.db
def test_lead_info_only_when_ready(db: Session, pages: dict[str, DokuPage], outbox: Outbox) -> None:
    lead = {"oid": OTHER, "name": "Udo Muster", "upn": "udo@example.com"}
    entry = started(db, with_mail(db, writer(), plan()), lead=lead)
    who = writer(outbox)
    path = f"{MAILS}/entries/{entry['id']}/lead"
    assert entry["mail"]["lead_missing"] == ["Lizenz", "Geräte"]
    assert "Es fehlt noch: Lizenz, Geräte" in who.post(path, headers=HEADERS).text
    for task in entry["tasks"]:
        if task["done_at"] is None:
            post(client(), f"{entry['id']}/tasks/{task['id']}/done")
    # Udos Konto ist deaktiviert: keine Mail, und nichts gilt als verschickt
    assert "deaktiviert" in who.post(path, headers=HEADERS).text
    assert state(entry["id"])["lead_at"] is None


# --- Antworten ------------------------------------------------------------------------------


@pytest.mark.db
def test_reply_becomes_a_linked_ticket(
    db: Session,
    pages: dict[str, DokuPage],
    outbox: Outbox,
    tickets_db: Session,
    areas: dict[str, int],
    tmp_path: Path,
) -> None:
    entry = started(db, with_mail(db, writer(), plan()))
    space = pages["vpn"].space_id
    set_setting(db, SETTINGS_KEY, {"space_id": space, "area_id": areas["it"]}, None)
    db.commit()
    assert send_first(db, make_settings(), entry["id"], find, outbox, noon()) == ""
    sender, message = outbox.sent[0]
    assert sender.address == "it@example.com" and "Antworte einfach" in outbox.text()
    assert "[#T-" not in message["Subject"]
    raw = raw_mail(
        "AW: Deine IT zum Start",
        "Mein Bildschirm bleibt dunkel.\n\nAm 01.02.2027 um 08:00 schrieb IT <it@example.com>:\n"
        "> Hallo Ina,\n> willkommen!",
        "ina.beispiel@example.com",
        message_id="antwort-1@example.com",
        headers=f"In-Reply-To: {message['Message-ID']}\r\n",
    )
    area = db.get_one(TicketArea, areas["it"])
    outcome = process_raw(db, make_settings(tickets_files_dir=tmp_path), None, area, raw.encode())
    db.commit()
    assert outcome.ticket is not None
    ticket = db.get_one(Ticket, outcome.ticket.id)
    first = db.scalars(
        select(TicketEntry).where(TicketEntry.ticket_id == ticket.id, TicketEntry.original)
    ).one()
    # Nur die Frage steht im Ticket, die zitierte Mail getrennt
    assert first.body == "Mein Bildschirm bleibt dunkel." and "willkommen" in first.quote
    link = db.scalars(
        select(InventoryTicketLink).where(InventoryTicketLink.ticket_id == ticket.id)
    ).one()
    assert (link.kind, link.object_id) == ("eintritt", entry["id"])
    notes = db.scalars(select(TicketEntry.body).where(TicketEntry.ticket_id == ticket.id)).all()
    assert any(f"E-{entry['id']}" in note for note in notes)


@pytest.mark.db
def test_versions_from_approval_are_named(db: Session, pages: dict[str, DokuPage]) -> None:
    approve(writer(), pages["vpn"])
    names = db.scalars(select(DokuVersion.name).where(DokuVersion.page_id == pages["vpn"].id)).all()
    assert names == ["Für Mails freigegeben"]


# --- Funde der Nachprüfung ----------------------------------------------------------------------


class SlowServer(threading.Thread):
    """Nimmt eine Mail an und antwortet darauf erst nach ``delay`` Sekunden oder mit Absage."""

    def __init__(self, delay: float = 0, answer: bytes = b"250 ok") -> None:
        super().__init__(daemon=True)
        self.socket = socket.create_server(("127.0.0.1", 0))
        self.port = self.socket.getsockname()[1]
        self.delay, self.answer, self.mails = delay, answer, 0

    def run(self) -> None:
        connection, _ = self.socket.accept()
        with connection, connection.makefile("rb") as lines:
            connection.sendall(b"220 test\r\n")
            body = False
            for line in lines:
                if body:
                    if line != b".\r\n":
                        continue
                    self.mails += 1
                    body = False
                    time.sleep(self.delay)
                    answer = self.answer
                else:
                    body = line.upper().startswith(b"DATA")
                    answer = b"354 los" if body else b"250 ok"
                try:
                    connection.sendall(answer + b"\r\n")
                except OSError:
                    return


def smtp_to(server: SlowServer) -> SmtpConfig:
    return SmtpConfig("127.0.0.1", server.port, "none", None, None, "it@example.com", "IT")


def test_broken_transfer_is_unclear_but_refusal_is_not() -> None:
    message = EmailMessage()
    message["From"], message["To"] = "it@example.com", "ina@example.com"
    message.set_content("Hallo")
    slow = SlowServer(delay=2)
    slow.start()
    with pytest.raises(MailUnclearError):
        send_message(smtp_to(slow), message, 1)
    assert slow.mails == 1
    refusing = SlowServer(answer=b"554 nein")
    refusing.start()
    with pytest.raises(MailError) as refused:
        send_message(smtp_to(refusing), message, 1)
    assert not isinstance(refused.value, MailUnclearError)


@pytest.mark.parametrize(
    ("cause", "status", "unclear"),
    [
        (httpx.ReadTimeout("x"), None, True),
        (httpx.ConnectTimeout("x"), None, False),
        (httpx.ConnectError("x"), None, False),
        (None, 504, True),
        (None, 403, False),
        (None, None, False),
    ],
)
def test_graph_errors_are_told_apart(
    monkeypatch: pytest.MonkeyPatch, cause: Exception | None, status: int | None, unclear: bool
) -> None:
    class Broken:
        def send(self, *_: Any) -> None:
            graph = UtcmError("Graph", status=status)
            graph.__cause__ = cause
            raise MailboxError("Graph") from graph

    monkeypatch.setattr(entry_mails, "open_mailbox", lambda *_: Broken())
    message = EmailMessage()
    message.set_content("Hallo")
    sender = Sender("IT", "it@example.com", "IT", "", "", area_id=1)
    with pytest.raises(EntryMailError) as problem:
        entry_mails.deliver(make_settings(), sender, message)
    assert isinstance(problem.value, EntryMailUnclearError) is unclear


@pytest.mark.db
def test_unclear_transfer_waits_for_a_person(
    db: Session, pages: dict[str, DokuPage], outbox: Outbox
) -> None:
    entry = started(db, with_mail(db, writer(), plan()))

    def broken(*_: Any) -> None:
        raise EntryMailUnclearError("Abgerissen.")

    now = noon()
    assert send_first(db, make_settings(), entry["id"], find, broken, now) == "Abgerissen."
    assert due_mails(db, now + timedelta(days=2)) == []
    events = {event.kind for event in inventory_notifications(db, make_settings(), now)}
    assert "bestand.eintritt_mail" in events
    # Mitten im Versand ausgefallen: läutet auch
    row = db.get_one(InventoryEntry, entry["id"])
    # Vor beiden Uhren: ``now`` für die Glocke, die echte Zeit für die Schnittstelle
    row.mail_state, row.mail_at = "laeuft", min(now, now_utc()) - timedelta(hours=5)
    db.commit()
    assert "bestand.eintritt_mail" in {
        event.kind for event in inventory_notifications(db, make_settings(), now)
    }
    shown = state(entry["id"])
    assert (shown["state"], shown["error"]) == ("unklar", "Abgerissen.")
    assert send_first(db, make_settings(), entry["id"], find, outbox, now) == ""


@pytest.mark.db
def test_changes_stop_a_mail_in_preparation(
    db: Session, pages: dict[str, DokuPage], outbox: Outbox
) -> None:
    """Zwischen Start und Versand gilt der Eintritt; danach lässt er sich kurz nicht ändern."""
    entry = started(db, with_mail(db, writer(), plan()))
    now = now_utc()
    seen: list[int] = []

    def cancel_meanwhile(oid: str) -> Person | None:
        seen.append(post(client(), f"{entry['id']}/cancel").status_code)
        seen.append(post(client(), f"{entry['id']}/account/undo").status_code)
        return find(oid)

    row = db.get_one(InventoryEntry, entry["id"], populate_existing=True)
    row.first_day = local_day(now) - timedelta(days=1)
    db.commit()
    assert send_first(db, make_settings(), entry["id"], cancel_meanwhile, outbox, now) == ""
    assert seen == [409, 409] and len(outbox.sent) == 1

    # Doch noch abgesagt, etwa nach einem hängenden Lauf: Es geht nichts hinaus
    row = db.get_one(InventoryEntry, entry["id"], populate_existing=True)
    row.mail_state = ""
    db.commit()

    def cancelled(oid: str) -> Person | None:
        db.execute(update(InventoryEntry).values(state="abgesagt"))
        db.commit()
        return find(oid)

    problem = send_first(db, make_settings(), entry["id"], cancelled, outbox, now)
    assert "geändert" in problem and len(outbox.sent) == 1


@pytest.mark.db
def test_late_first_try_keeps_the_newer_state(
    db: Session, pages: dict[str, DokuPage], outbox: Outbox
) -> None:
    entry = started(db, with_mail(db, writer(), plan()))
    now = noon()

    def slow_and_broken(*_: Any) -> None:
        later = now + timedelta(minutes=20)
        assert send_first(db, make_settings(), entry["id"], find, outbox, later) == ""
        raise EntryMailError("Zu spät.")

    assert send_first(db, make_settings(), entry["id"], find, slow_and_broken, now) == "Zu spät."
    assert state(entry["id"])["state"] == "gesendet"


@pytest.mark.db
def test_incomplete_mail_needs_a_person(
    db: Session, pages: dict[str, DokuPage], outbox: Outbox
) -> None:
    who = writer(outbox)
    approve(who, pages["vpn"])
    part = {"page_id": str(pages["vpn"].id)}
    entry = started(db, with_mail(db, who, plan(part)), confirm_duplicate=False)
    assert entry["mail"]["missing"] == 0
    who.post(f"{MAILS}/pages/{pages['vpn'].id}/withdraw", headers=HEADERS)
    assert state(entry["id"])["missing"] == 1
    problem = send_first(db, make_settings(), entry["id"], find, outbox, noon())
    assert "nicht freigegeben" in problem and outbox.sent == []
    assert send_first(db, make_settings(), entry["id"], find, outbox, noon(), incomplete=True) == ""


@pytest.mark.db
def test_only_members_leave_the_space(db: Session, pages: dict[str, DokuPage]) -> None:
    body = {"space_id": None, "area_id": None, "lead_subject": "Bereit", "lead_body": "Hallo"}
    path = f"{MAILS}/settings"
    refused = client("Bestand.Editor").put(path, json=body, headers=HEADERS)
    assert refused.status_code == 422 and "Mitglied" in refused.text
    assert writer().put(path, json=body, headers=HEADERS).status_code == 200


@pytest.mark.db
def test_logo_marker_in_text_stays_small(
    db: Session, pages: dict[str, DokuPage], monkeypatch: pytest.MonkeyPatch
) -> None:
    brand = MailBrand("Werkbank", "#1f57c3", png())
    monkeypatch.setattr(entry_mails_api, "load_mail_brand", lambda _: brand)
    body = {"subject": "x", "body": 'cid:logo src="cid:logo" ' * 100}
    shown = writer().post(f"{MAILS}/lead-preview", json=body, headers=HEADERS).json()
    assert shown["html"].count("data:image/png") == 1


@pytest.mark.db
def test_approval_shows_links_long_changes_and_leftover_placeholders(
    db: Session, pages: dict[str, DokuPage]
) -> None:
    who, page = writer(), pages["vpn"]
    long = "Wort " * 100
    page.title = "VPN für {Vorname}"
    page.content = doc(f"{long}Hilfeseite")
    db.commit()
    approve(who, page)
    content = doc(f"{long}Fremdseite")
    content["content"][0]["content"] += [
        {
            "type": "text",
            "text": "https://intranet.example.com",
            "marks": [{"type": "link", "attrs": {"href": "https://boese.example.net/login"}}],
        },
        {"type": "text", "text": "{Vorname}", "marks": [{"type": "code"}]},
    ]
    page.content = content
    page.revision += 1
    db.commit()
    shown = who.get(f"{MAILS}/pages/{page.id}/preview").json()
    old, new = (row["text"] for row in shown["changes"])
    assert "Hilfeseite" in old and "Fremdseite" in new and new.startswith("… ")
    assert shown["links"] == [
        {"text": "https://intranet.example.com", "url": "https://boese.example.net/login"}
    ]
    assert "VPN für Mika" in shown["preview"]["html"]
