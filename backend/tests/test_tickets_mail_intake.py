# ruff: noqa: F811  (Fixtures aus test_tickets)
"""Tickets, Mail-Eingang: eine Mail hält die übrigen nicht auf, begrenzter Aufwand je Mail, und
wer in ein vorhandenes Ticket schreiben darf."""

import base64
import contextlib
from collections.abc import Set
from pathlib import Path
from time import perf_counter
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from tests.test_tickets import BASE, FILES_DIR, SETTINGS, areas, client_for, db  # noqa: F401
from tests.test_tickets_mail import inbound, mail, mail_with_images
from werkbank.config import Settings
from werkbank.core.sessions import now_utc
from werkbank.modules.tickets import inbound as inbound_module
from werkbank.modules.tickets import mailread
from werkbank.modules.tickets.inbound import poll_all, poll_area
from werkbank.modules.tickets.mailbox import (
    FOLDER_IGNORED,
    INBOX_BATCH,
    GraphMailbox,
    InboxItem,
    MailboxError,
    TestMailbox,
)
from werkbank.modules.tickets.mailparse import (
    ATTACHMENTS_MAX,
    MailUnreadableError,
    log_hint,
    message_ids,
    parse,
    split_reply,
)
from werkbank.modules.tickets.mailread import read_mail
from werkbank.modules.tickets.models import Ticket, TicketArea, TicketEntry, TicketMailLog

HEAD = b"From: M. Muster <m.muster@example.com>\r\nTo: it@example.com\r\n"


def nested(depth: int) -> bytes:
    parts = b"".join(
        b"Content-Type: multipart/mixed; boundary=b%d\r\n\r\n--b%d\r\n" % (i, i)
        for i in range(depth)
    )
    return HEAD + b"Message-ID: <tief@example.com>\r\nSubject: tief\r\n" + parts + b"\r\nx"


def with_nul() -> bytes:
    body = base64.b64encode(b"Hallo\x00 Welt\x07").decode().encode()
    return (
        b"From: =?utf-8?B?TQBheA==?= <m.muster@example.com>\r\nTo: it@example.com\r\n"
        b"Message-ID: <nul@example.com>\r\nSubject: =?utf-8?B?RHJ1AGNrZXI=?=\r\n"
        b"Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
        + body
    )


class Boxes(TestMailbox):
    """Posteingänge mehrerer Postfächer; merkt sich, wohin verschoben wurde."""

    def __init__(self, mails: dict[str, dict[str, bytes]]) -> None:
        self.mails = mails
        self.moved: dict[str, str] = {}

    def inbox(
        self, mailbox: str, since: Any = None, skip: Set[str] = frozenset()
    ) -> list[InboxItem]:
        left = [gid for gid in self.mails.get(mailbox, {}) if gid not in self.moved]
        return [InboxItem(gid, now_utc()) for gid in left if gid not in skip][:INBOX_BATCH]

    def mime(self, mailbox: str, graph_id: str) -> bytes:
        return self.mails[mailbox][graph_id]

    def move(self, mailbox: str, graph_id: str, folder: str) -> None:
        self.moved[graph_id] = folder


def box_with(db: Session, area_id: int, *raws: bytes) -> tuple[Boxes, TicketArea]:
    area = db.get(TicketArea, area_id)
    assert area is not None
    area.mail_since = None
    db.commit()
    return Boxes({area.mailbox: {f"m{i}": raw for i, raw in enumerate(raws)}}), area


# --- Einlesen --------------------------------------------------------------------------------


def test_control_characters_are_removed() -> None:
    parsed = parse(with_nul())
    assert (parsed.text, parsed.subject, parsed.sender_name) == ("Hallo Welt", "Drucker", "Max")


def test_undecodable_bytes_can_be_stored() -> None:
    parsed = parse(HEAD + b"Subject: Dr\xfccker\r\n\r\nk\xf6nnte")
    for text in (parsed.subject, parsed.text, parsed.sender_name):
        text.encode("utf-8")


def test_unreadable_mail_has_one_error() -> None:
    with pytest.raises(MailUnreadableError):
        parse(nested(3000))


@pytest.mark.parametrize(
    "text",
    [
        "> x\n" * 100_000 + "Ende",
        ">\n" * 200_000 + "Ende",
        "Am " + "schrieb " * 50_000,
        "am " + "wrote" * 40 + " " * 190_000 + "x",
        "Von: x\n" * 60_000,
        "-" * 200_000,
    ],
)
def test_split_reply_effort_is_limited(text: str) -> None:
    started = perf_counter()
    split_reply(text)
    assert perf_counter() - started < 3


def test_html_effort_is_limited() -> None:
    raw = HEAD + b"Subject: x\r\nContent-Type: text/html\r\n\r\n"
    started = perf_counter()
    parse(raw + b"<img " * 400_000)
    parse(raw + b"<img " + b"src=" * 400_000)
    assert perf_counter() - started < 10


@pytest.mark.parametrize(
    "raw",
    [
        HEAD + b"Subject: " + b"=?utf-8?q?a?= " * 50_000 + b"\r\n\r\nx",
        HEAD + b"Subject: " + b"a " * 500_000 + b"\r\n\r\nx",
        HEAD + (b"Cc: " + b"=?utf-8?q?a?= " * 3_000 + b"\r\n") * 50 + b"\r\nx",
    ],
    ids=["betreff-kodiert", "betreff-lang", "viele-kopien"],
)
def test_header_effort_is_limited(raw: bytes) -> None:
    started = perf_counter()
    with contextlib.suppress(MailUnreadableError):
        assert len(parse(raw).subject) <= 500
    assert perf_counter() - started < 5


def test_long_recipient_list_ends_with_a_whole_address() -> None:
    raw = HEAD + b"Cc: " + b", ".join(b"person%d@example.com" % i for i in range(3_000))
    parsed = parse(raw + b"\r\nSubject: x\r\n\r\nx")
    assert len(parsed.cc) > 500
    assert all(address.endswith("@example.com") for _, address in parsed.cc)


def test_long_sender_line_is_not_cut() -> None:
    filler = b"(" + b"a" * 60 + b")"
    line = b"From: " + filler * 70 + b' "chef@example.com yy" <m@fremd.example>\r\n'
    with pytest.raises(MailUnreadableError):
        parse(line + b"Subject: x\r\n\r\nx")


def test_message_ids_fit_into_the_index() -> None:
    odd = "\u4e00" * 900
    ids = message_ids(f"<{odd}@x> <kurz@example.com> <{'a' * 800}@x>")
    assert ids[1] == "kurz@example.com" and ids == message_ids(
        f"<{odd}@x> <kurz@example.com> <{'a' * 800}@x>"
    )
    assert all(len(i.encode()) <= 500 for i in ids) and len(set(ids)) == 3


def test_many_attachments_are_limited() -> None:
    part = b"--b\r\nContent-Disposition: attachment; filename=a.txt\r\n\r\nx\r\n"
    parsed = parse(
        HEAD + b"Content-Type: multipart/mixed; boundary=b\r\n\r\n" + part * 150 + b"--b--"
    )
    assert (len(parsed.attachments), parsed.dropped) == (ATTACHMENTS_MAX, 50)


def test_images_do_not_displace_attachments() -> None:
    image = b"--b\r\nContent-Type: image/png\r\nContent-ID: <%d@x>\r\n\r\nx\r\n"
    raw = (
        HEAD
        + b"Content-Type: multipart/mixed; boundary=b\r\n\r\n"
        + b"".join(image % i for i in range(120))
        + b"--b\r\nContent-Disposition: attachment; filename=vertrag.pdf\r\n\r\nx\r\n--b--"
    )
    parsed = parse(raw)
    assert parsed.attachments[-1].filename == "vertrag.pdf" and parsed.dropped == 20


def test_html_with_embedded_data_keeps_its_text() -> None:
    html = b'<img src="data:image/png;base64,' + b"A" * 6_000_000 + b'"><p>Mein Anliegen</p>'
    parsed = parse(HEAD + b"Subject: x\r\nContent-Type: text/html\r\n\r\n" + html)
    assert parsed.text == "Mein Anliegen"


def test_text_attachment_with_many_dashes_is_read() -> None:
    raw = (
        HEAD
        + b"Content-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\n\r\nSiehe Anhang\r\n--b\r\n"
        + b"Content-Type: text/plain; name=a.txt\r\nContent-Disposition: attachment\r\n\r\n"
        + b"-- Zeile\r\nContent-Length: 1\r\n" * 21_000
        + b"--b--"
    )
    parsed = parse(raw)
    assert parsed.text == "Siehe Anhang" and len(parsed.attachments) == 1


def test_log_hint_names_sender_and_subject() -> None:
    raw = b"Subject: =?utf-8?q?Dr=C3=BCcker?=\r\nFrom: Ina <ina@example.com>\r\n\r\nFrom: x"
    assert log_hint(raw) == ("Ina <ina@example.com>", "Drücker")


# --- Eigener Prozess -------------------------------------------------------------------------


def test_separate_process_returns_the_same_mail() -> None:
    raw = mail_with_images().encode()
    assert read_mail(raw) == parse(raw)


def test_separate_process_stops_at_its_limits(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(mailread, "CPU_SECONDS", 2)
    slow = HEAD + b"Content-Type: text/plain; charset=punycode\r\n\r\n" + b"ab" * 1_000_000
    with pytest.raises(MailUnreadableError):
        read_mail(slow)
    with pytest.raises(MailUnreadableError):
        read_mail(HEAD + b"a:\r\n" * 5_000_000 + b"\r\nx")


def test_broken_process_is_not_the_mails_fault(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(mailread, "HERE", tmp_path)
    with pytest.raises(RuntimeError):
        read_mail(HEAD + b"\r\nx")


def test_quote_until_the_end_still_splits() -> None:
    text = "Danke!\n> zitiert\nmittendrin geantwortet\n> alt\n\n> älter\n"
    assert split_reply(text) == (
        "Danke!\n> zitiert\nmittendrin geantwortet",
        "> alt\n\n> älter",
    )


# --- Abruf -----------------------------------------------------------------------------------


@pytest.mark.db
def test_one_mail_does_not_stop_the_others(db: Session, areas: dict[str, int]) -> None:
    good = mail("Danach", message_id="danach@example.com").encode()
    box, area = box_with(db, areas["it"], nested(3000), with_nul(), good)
    assert poll_area(db, Settings(tickets_files_dir=FILES_DIR), box, area) == 3
    assert box.moved["m0"] == FOLDER_IGNORED and len(box.moved) == 3
    subjects = set(db.scalars(select(Ticket.subject).where(Ticket.area_id == area.id)))
    assert {"Drucker", "Danach"} <= subjects
    details = list(db.scalars(select(TicketMailLog.detail).where(TicketMailLog.result == "fehler")))
    assert "Mail nicht lesbar, ungelesen in „Ignoriert“ abgelegt" in details


@pytest.mark.db
def test_unexpected_error_keeps_the_mail_and_shows_at_the_area(
    db: Session, areas: dict[str, int], monkeypatch: pytest.MonkeyPatch
) -> None:
    box, area = box_with(
        db,
        areas["it"],
        mail("Kaputt", message_id="kaputt@example.com").encode(),
        mail("Heil", message_id="heil@example.com").encode(),
    )
    other = db.get(TicketArea, areas["ht"])
    assert other is not None
    other.mailbox, other.mail_since = "haus-eingang@example.com", None
    db.commit()
    box.mails[other.mailbox] = {"h0": mail("Haus", message_id="haus@example.com").encode()}
    real = inbound_module._add_attachments

    def fail(*args: Any) -> list[str]:
        if args[3].subject == "Kaputt":
            raise RuntimeError("unerwartet")
        return real(*args)

    monkeypatch.setattr(inbound_module, "_add_attachments", fail)
    monkeypatch.setattr(inbound_module, "available", lambda _: True)
    monkeypatch.setattr(inbound_module, "open_mailbox", lambda *_: box)
    settings = Settings(tickets_files_dir=FILES_DIR)
    poll_all(db, settings)
    assert set(box.moved) == {"m1", "h0"}  # „Kaputt“ liegt noch im Posteingang
    db.refresh(area)
    db.refresh(other)
    assert area.mailbox_error.startswith("Eine Mail ließ sich nicht verarbeiten")
    assert other.mailbox_error == ""
    # Klappt es beim nächsten Abruf, verschwindet der Hinweis
    monkeypatch.setattr(inbound_module, "_add_attachments", real)
    poll_all(db, settings)
    db.refresh(area)
    assert "m0" in box.moved and area.mailbox_error == ""


@pytest.mark.db
def test_lost_database_moves_no_mail(
    db: Session, areas: dict[str, int], monkeypatch: pytest.MonkeyPatch
) -> None:
    box, area = box_with(db, areas["it"], mail("A", message_id="db@example.com").encode())

    def fail(*_: Any, **__: Any) -> None:
        raise OperationalError("select 1", {}, Exception("Verbindung weg"))

    monkeypatch.setattr(inbound_module, "process_raw", fail)
    monkeypatch.setattr(inbound_module, "_database_gone", lambda _: True)
    with pytest.raises(OperationalError):
        poll_area(db, Settings(tickets_files_dir=FILES_DIR), box, area)
    assert box.moved == {}


def stored_files() -> set[Path]:
    return set(FILES_DIR.rglob("*.bin"))


@pytest.mark.db
def test_failed_mail_leaves_no_files(
    db: Session, areas: dict[str, int], monkeypatch: pytest.MonkeyPatch
) -> None:
    box, area = box_with(db, areas["it"], mail("A", message_id="datei@example.com").encode())

    def fail(*_: Any, **__: Any) -> None:
        raise OperationalError("insert", {}, Exception("zu groß für den Index"))

    monkeypatch.setattr(inbound_module, "assign_new", fail)
    before = stored_files()
    with pytest.raises(inbound_module.MailsFailedError):
        poll_area(db, Settings(tickets_files_dir=FILES_DIR), box, area)
    assert stored_files() == before and box.moved == {}


@pytest.mark.db
def test_lost_answer_to_the_commit_keeps_the_files(
    db: Session, areas: dict[str, int], monkeypatch: pytest.MonkeyPatch
) -> None:
    box, area = box_with(db, areas["it"], mail("A", message_id="commit@example.com").encode())
    commit = db.commit

    def lost() -> None:
        pending = inbound_module.STORED in db.info
        commit()
        if pending:
            raise OperationalError("commit", {}, Exception("Verbindung weg"))

    monkeypatch.setattr(db, "commit", lost)
    before = len(stored_files())
    with pytest.raises(inbound_module.MailsFailedError):
        poll_area(db, Settings(tickets_files_dir=FILES_DIR), box, area)
    assert len(stored_files()) == before + 1
    # Beim nächsten Abruf nur noch ablegen
    poll_area(db, Settings(tickets_files_dir=FILES_DIR), box, area)
    assert "m0" in box.moved and len(stored_files()) == before + 1


@pytest.mark.db
def test_umlaut_address_becomes_a_ticket(db: Session, areas: dict[str, int]) -> None:
    raw = mail("Umlaut", sender="jörg@example.com", message_id="uml@example.com").encode()
    box, area = box_with(db, areas["it"], raw)
    area.ack_enabled = True
    db.commit()
    assert poll_area(db, Settings(tickets_files_dir=FILES_DIR), box, area) == 1
    number = db.scalar(select(Ticket.number).where(Ticket.subject == "Umlaut"))
    assert number is not None
    assert any("Eingangsbestätigung nicht gesendet" in body for body in bodies(db, number))


@pytest.mark.db
def test_failed_mails_come_last_next_time(
    db: Session, areas: dict[str, int], monkeypatch: pytest.MonkeyPatch
) -> None:
    raws = [mail(f"L{i}", message_id=f"l{i}@example.com").encode() for i in range(3)]
    box, area = box_with(db, areas["it"], *raws)
    clock = [0.0]
    tried: list[str] = []

    def slow(*args: Any) -> bool:
        clock[0] += 70
        tried.append(args[4].graph_id)
        if args[4].graph_id == "m2":
            box.moved["m2"] = "Verarbeitet"
            return True
        return False

    monkeypatch.setattr(inbound_module, "monotonic", lambda: clock[0])
    monkeypatch.setattr(inbound_module, "_poll_mail", slow)
    settings = Settings(tickets_files_dir=FILES_DIR)
    for _ in range(2):
        with contextlib.suppress(inbound_module.MailsFailedError):
            poll_area(db, settings, box, area)
    assert tried[:3] == ["m0", "m1", "m2"]


@pytest.mark.db
def test_repeated_mail_does_not_count_as_a_loop(
    db: Session, areas: dict[str, int], monkeypatch: pytest.MonkeyPatch
) -> None:
    raw = mail("Klemmt", sender="k@example.com", message_id="klemmt@example.com").encode()
    box, area = box_with(db, areas["it"], raw)
    settings = Settings(tickets_files_dir=FILES_DIR)

    def stuck(*_: str) -> None:
        raise MailboxError("gestört")

    with monkeypatch.context() as patch:
        patch.setattr(box, "move", stuck)
        for _ in range(12):
            with pytest.raises(inbound_module.MailsFailedError):
                poll_area(db, settings, box, area)
    box.mails[area.mailbox]["neu"] = mail(
        "Danach neu", sender="k@example.com", message_id="danach-neu@example.com"
    ).encode()
    poll_area(db, settings, box, area)
    assert box.moved["neu"] != FOLDER_IGNORED


@pytest.mark.db
def test_mail_that_cannot_be_moved_keeps_files_and_stops_nobody(
    db: Session, areas: dict[str, int], monkeypatch: pytest.MonkeyPatch
) -> None:
    raws = [mail(f"V{i}", message_id=f"v{i}@example.com").encode() for i in range(2)]
    box, area = box_with(db, areas["it"], *raws)
    move = box.move

    def stuck(mailbox: str, graph_id: str, folder: str) -> None:
        if graph_id == "m0":
            raise MailboxError("gesperrt")
        move(mailbox, graph_id, folder)

    monkeypatch.setattr(box, "move", stuck)
    before = len(stored_files())
    with pytest.raises(inbound_module.MailsFailedError):
        poll_area(db, Settings(tickets_files_dir=FILES_DIR), box, area)
    assert set(box.moved) == {"m1"} and len(stored_files()) == before + 2


@pytest.mark.db
def test_waiting_mails_take_no_places(
    db: Session, areas: dict[str, int], monkeypatch: pytest.MonkeyPatch
) -> None:
    raws = [
        mail(f"P{i}", sender=f"p{i}@fremd.example", message_id=f"p{i}@fremd.example").encode()
        for i in range(INBOX_BATCH)
    ]
    late = mail("Von innen", message_id="innen@example.com").encode()
    box, area = box_with(db, areas["it"], *raws, late)
    area.external_policy = "review"
    db.commit()
    settings = Settings(tickets_files_dir=FILES_DIR, tickets_internal_domains="example.com")
    poll_area(db, settings, box, area)
    poll_area(db, settings, box, area)
    assert set(box.moved) == {f"m{INBOX_BATCH}"}


def test_graph_inbox_follows_pages(monkeypatch: pytest.MonkeyPatch) -> None:
    pages = [
        {"value": [{"id": f"a{i}"} for i in range(100)], "@odata.nextLink": "naechste"},
        {"value": [{"id": f"b{i}"} for i in range(100)]},
    ]
    box = GraphMailbox(None, lambda: "")  # type: ignore[arg-type]
    monkeypatch.setattr(box, "_json", lambda *_, **__: pages.pop(0))
    found = box.inbox("it@example.com", skip={f"a{i}" for i in range(100)})
    assert [item.graph_id for item in found] == [f"b{i}" for i in range(INBOX_BATCH)]


# --- Wer in ein vorhandenes Ticket schreiben darf ------------------------------------------------


@pytest.fixture
def intern(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TICKETS_INTERNAL_DOMAINS", "example.com")


def set_policy(db: Session, area_id: int, value: str) -> None:
    area = db.get(TicketArea, area_id)
    assert area is not None
    area.external_policy = value
    db.commit()


def bodies(db: Session, number: int) -> list[str]:
    return list(
        db.scalars(
            select(TicketEntry.body)
            .join(Ticket, Ticket.id == TicketEntry.ticket_id)
            .where(Ticket.number == number)
        )
    )


@pytest.mark.db
@pytest.mark.usefixtures("intern")
@pytest.mark.parametrize(
    ("policy", "result"), [("reject", "abgelehnt"), ("review", "zu_pruefen"), ("accept", "neu")]
)
def test_number_alone_does_not_open_a_ticket(
    db: Session, areas: dict[str, int], policy: str, result: str
) -> None:
    max_ = client_for("Max Muster")
    number = inbound(max_, areas["it"], mail(message_id=f"n-{policy}@example.com"))["ticket_number"]
    set_policy(db, areas["it"], policy)
    done = inbound(
        max_,
        areas["it"],
        mail(
            f"[#T-{number}] Drucker",
            "Fremder Text",
            f"wer-{policy}@fremd.example",
            message_id=f"f-{policy}@fremd.example",
        ),
    )
    assert done["result"] == result and done["ticket_number"] != number
    assert "Fremder Text" not in bodies(db, number)
    if policy == "accept":
        assert any(f"nennt T-{number}" in body for body in bodies(db, done["ticket_number"]))


@pytest.mark.db
@pytest.mark.usefixtures("intern")
def test_service_provider_answers_still_arrive(db: Session, areas: dict[str, int]) -> None:
    max_ = client_for("Max Muster")
    number = inbound(max_, areas["it"], mail(message_id="dl@example.com"))["ticket_number"]
    set_policy(db, areas["it"], "reject")
    sent = max_.post(
        f"{BASE}/{number}/forward",
        json={"to": ["zentrale@dienst.example", "Service@Dienst.example"], "text": "Bitte"},
    )
    assert sent.status_code == 201, sent.text
    forwarded = db.scalar(select(TicketEntry.message_id).where(TicketEntry.kind == "forward"))
    # Der Empfänger selbst, auch ohne Bezug auf die Mail
    first = mail(f"[#T-{number}]", "Eins", "service@dienst.example", message_id="d1@dienst.example")
    assert inbound(max_, areas["it"], first)["ticket_number"] == number
    # Jemand anderes dort antwortet auf die weitergeleitete Mail
    second = mail(
        f"AW: [#T-{number}]",
        "Zwei",
        "technik@dienst.example",
        message_id="d2@dienst.example",
        headers=f"In-Reply-To: <{forwarded}>\r\n",
    )
    assert inbound(max_, areas["it"], second)["ticket_number"] == number
    # Ein erfundener Bezug reicht nicht
    third = mail(
        f"AW: [#T-{number}]",
        "Drei",
        "wer@fremd.example",
        message_id="d3@fremd.example",
        headers="In-Reply-To: <erfunden@example.com>\r\n",
    )
    assert inbound(max_, areas["it"], third)["result"] == "abgelehnt"
    assert {"Eins", "Zwei"} <= set(bodies(db, number)) and "Drei" not in bodies(db, number)


@pytest.mark.db
def test_block_list_counts_for_every_mailbox(db: Session, areas: dict[str, int]) -> None:
    max_ = client_for("Max Muster")
    number = inbound(max_, areas["it"], mail(message_id="sp@example.com"))["ticket_number"]
    ina = client_for("Ina Beispiel")
    blocked = ina.post(
        f"{SETTINGS}/areas/{areas['it']}/blocks", json={"value": "gesperrt@example.com"}
    )
    assert blocked.status_code == 201, blocked.text
    done = inbound(
        max_,
        areas["ht"],
        mail(f"[#T-{number}]", "Umweg", "gesperrt@example.com", message_id="sp2@example.com"),
    )
    assert done["ticket_number"] != number and "Umweg" not in bodies(db, number)


@pytest.mark.db
@pytest.mark.usefixtures("intern")
def test_reply_adds_no_external_participants(db: Session, areas: dict[str, int]) -> None:
    max_ = client_for("Max Muster")
    number = inbound(max_, areas["it"], mail(message_id="cc0@example.com"))["ticket_number"]
    for index in (1, 2):
        inbound(
            max_,
            areas["it"],
            mail(
                f"[#T-{number}]",
                cc="kollege@example.com, neu@fremd.example",
                message_id=f"cc{index}@example.com",
            ),
        )
    ticket = max_.get(f"{BASE}/{number}").json()
    assert [p["mail"] for p in ticket["participants"]] == ["kollege@example.com"]
    notes = [body for body in bodies(db, number) if "nicht als Beteiligte übernommen" in body]
    assert len(notes) == 1 and "neu@fremd.example" in notes[0]
