"""E-Mail-Eingang je Postfach (spec.md 8e).

Ablauf je Mail: einlesen, doppelt? → ablegen; Sperrliste, eigenes Postfach, Abwesenheit,
Unzustellbar, Newsletter, Schleifenschutz → „Ignoriert“; Antwort zu einem Ticket (Betreff
`[#T-…]`, sonst In-Reply-To/References), wenn der Absender zum Ticket gehört (`_may_answer`) →
Eintrag im Ticket; sonst neues Ticket, bei unbekannten externen Absendern je nach Einstellung
„Zu prüfen“ oder abgelehnt. Alles im Protokoll „Letzte Eingänge“. Was im Posteingang liegt, gilt
als unverarbeitet. Eine Mail, an der die Verarbeitung scheitert, hält die übrigen nicht auf.
"""

import hashlib
import logging
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path
from time import monotonic
from typing import Any, Literal

from sqlalchemy import func, select
from sqlalchemy.exc import DataError, SQLAlchemyError
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.hidden_chars import strip_direction
from werkbank.core.models import BrandingAsset
from werkbank.core.sessions import now_utc
from werkbank.modules.tickets import achievements
from werkbank.modules.tickets.files import remove_file, store_file
from werkbank.modules.tickets.inventory_link import entry_of_reply, link_reply
from werkbank.modules.tickets.mailbox import (
    FOLDER_IGNORED,
    FOLDER_PROCESSED,
    InboxItem,
    Mailbox,
    MailboxError,
    available,
    new_http,
    open_mailbox,
)
from werkbank.modules.tickets.mailparse import (
    ATTACHMENTS_MAX,
    CONTENT_TYPES,
    MailUnreadableError,
    ParsedMail,
    clean_subject,
    detect_type,
    log_hint,
    split_reply,
    ticket_number,
)
from werkbank.modules.tickets.mailread import read_mail
from werkbank.modules.tickets.models import (
    ENTRY_FORWARD,
    ENTRY_INBOUND,
    STATUS_CLOSED,
    STATUS_IN_PROGRESS,
    STATUS_MERGED,
    STATUS_REMINDER,
    STATUS_SOLVED,
    STATUS_WAITING,
    Ticket,
    TicketArea,
    TicketAttachment,
    TicketBlock,
    TicketEntry,
    TicketMailLog,
    TicketParticipant,
    TicketReview,
)
from werkbank.modules.tickets.outbound import ack_text, send_to_reporter
from werkbank.modules.tickets.service import (
    SYSTEM,
    assign_new,
    follow_merged,
    protocol,
    set_status,
    system_entry,
)
from werkbank.modules.tickets.sla import recalc

logger = logging.getLogger(__name__)

LOOP_LIMIT = 10  # Mails je Absender und Stunde
# Abrufe je Bereich und Lauf, wenn gescheiterte Mails im Posteingang vorn liegen
POLL_ROUNDS = 8
POLL_SECONDS = 120
# Merkzettel an der Sitzung: abgelegte Dateien der laufenden Mail
STORED = "ticket_mail_files"
REMOVED_SHOWN = 10
HELD_SHOWN = 5  # nicht übernommene Adressen im Verlauf
# Ältere Mails (z. B. nachgeholte aus „Mails ab“) bekommen keine Eingangsbestätigung
ACK_MAX_AGE = timedelta(hours=24)
POLL = "tickets.postfaecher"
POLL_INTERVAL = timedelta(minutes=5)

Disposition = Literal["processed", "ignored", "review", "keep"]


@dataclass
class Outcome:
    disposition: Disposition
    result: str
    detail: str = ""
    ticket: Ticket | None = None


def _domain(address: str) -> str:
    return address.rsplit("@", 1)[-1].lower() if "@" in address else ""


def is_external(settings: Settings, address: str) -> bool:
    """Extern = Domain nicht in TICKETS_INTERNAL_DOMAINS (ohne Liste gilt niemand als extern)."""
    domains = settings.tickets_internal_domain_list()
    if not domains:
        return False
    domain = _domain(address)
    return not any(domain == d or domain.endswith(f".{d}") for d in domains)


def _blocked(db: Session, area: TicketArea, sender: str) -> bool:
    values = {sender, f"@{_domain(sender)}"}
    found = db.scalar(
        select(TicketBlock.id).where(TicketBlock.area_id == area.id, TicketBlock.value.in_(values))
    )
    return found is not None


def _known_reporter(db: Session, area: TicketArea, sender: str) -> bool:
    found = db.scalar(
        select(Ticket.id).where(Ticket.area_id == area.id, Ticket.reporter_mail == sender).limit(1)
    )
    return found is not None


def _may_answer(
    db: Session, settings: Settings, area: TicketArea, tickets: list[Ticket], mail: ParsedMail
) -> bool:
    """Darf die Mail in das gefundene Ticket? Die Nummer im Betreff ist kein Nachweis, sie lässt
    sich raten. ``tickets``: das genannte Ticket und, falls zusammengeführt, das Ziel."""
    for ticket in tickets:
        # Die Sperrliste gilt auch, wenn die Mail an das Postfach eines anderen Bereichs ging
        if ticket.area_id != area.id:
            home = db.get(TicketArea, ticket.area_id)
            if home is not None and _blocked(db, home, mail.sender):
                return False
    if not is_external(settings, mail.sender):
        return True
    if any(ticket.reporter_mail.lower() == mail.sender for ticket in tickets):
        return True
    ids = [ticket.id for ticket in tickets]
    participants = db.scalars(
        select(TicketParticipant.mail).where(TicketParticipant.ticket_id.in_(ids))
    )
    if mail.sender in {address.lower() for address in participants}:
        return True
    forwards = db.scalars(
        select(TicketEntry.recipients).where(
            TicketEntry.ticket_id.in_(ids), TicketEntry.kind == ENTRY_FORWARD
        )
    )
    if any(mail.sender in _addresses_of(recipients) for recipients in forwards):
        return True
    if not mail.references:
        return False
    # Antwort auf eine Mail aus dem Ticket, z. B. von jemand anderem beim Dienstleister
    answered = db.scalar(
        select(TicketEntry.id)
        .where(TicketEntry.ticket_id.in_(ids), TicketEntry.message_id.in_(mail.references))
        .limit(1)
    )
    return answered is not None


def _addresses_of(recipients: str) -> set[str]:
    return {address.strip().lower() for address in recipients.split(",")}


def _find_ticket(db: Session, mail: ParsedMail) -> Ticket | None:
    number = ticket_number(mail.subject)
    if number is not None:
        ticket = db.scalar(select(Ticket).where(Ticket.number == number))
        # Anonymisierte Tickets nehmen nichts mehr an: dann ein neues Ticket
        if ticket is not None:
            return ticket if ticket.anonymized_at is None else None
    if mail.references:
        ticket_id = db.scalar(
            select(TicketEntry.ticket_id)
            .where(TicketEntry.message_id.in_(mail.references))
            .order_by(TicketEntry.created_at.desc())
            .limit(1)
        )
        if ticket_id is not None:
            return db.get(Ticket, ticket_id)
    return None


def _from_earlier_mails(db: Session, entry: TicketEntry, mail: ParsedMail) -> set[int]:
    """Bilder, die nicht vom Absender stammen, sondern aus dem Zitat früherer Mails.

    Mailprogramme hängen beim Antworten die Bilder der zitierten Mail wieder an, etwa das Logo
    aus dem Branding. Sie gehören nicht in den Verlauf (im Original bleiben sie erhalten):
    - Bilder, die genau einem Logo aus dem Branding entsprechen,
    - bei Antworten eingebettete Bilder, die nur im Zitat stehen, nicht im neuen Text.
    """
    logos = {
        hashlib.sha256(data).digest() for data in db.scalars(select(BrandingAsset.data)) if data
    }
    skip: set[int] = set()
    for index, item in enumerate(mail.attachments):
        if item.data and hashlib.sha256(item.data).digest() in logos:
            skip.add(index)
        elif item.inline_number and (entry.quote or not entry.original):
            mark = f"[Bild {item.inline_number}]"
            if mark in entry.quote and mark not in entry.body:
                skip.add(index)
    return skip


def _store(db: Session, directory: Path, data: bytes) -> str:
    key = store_file(directory, data)
    db.info.setdefault(STORED, []).append(key)
    return key


def _removed_text(removed: list[str]) -> str:
    more = len(removed) - REMOVED_SHOWN
    shown = "; ".join(removed[:REMOVED_SHOWN])
    return f"Anhang entfernt: {shown}" + (f"; und {more} weitere" if more > 0 else "")


def _add_attachments(
    db: Session,
    settings: Settings,
    area: TicketArea,
    ticket: Ticket,
    entry: TicketEntry,
    raw: bytes,
    mail: ParsedMail,
) -> list[str]:
    """Anhänge prüfen und ablegen; Original (.eml) immer. Liefert Hinweise auf entfernte."""
    removed: list[str] = []
    limit = max(area.max_attachment_mb, 1) * 1024 * 1024
    allowed = set(area.allowed_types or [])
    directory = settings.tickets_files_dir
    db.add(
        TicketAttachment(
            ticket_id=ticket.id,
            entry_id=entry.id,
            filename=f"T-{ticket.number}-original.eml",
            content_type="message/rfc822",
            size=len(raw),
            key=_store(db, directory, raw),
            original=True,
        )
    )
    skip = _from_earlier_mails(db, entry, mail)
    for index, item in enumerate(mail.attachments):
        if index in skip:
            continue
        kind = detect_type(item.filename, item.data)
        reason = ""
        if len(item.data) > limit:
            reason = f"zu groß (über {area.max_attachment_mb} MB)"
        elif kind is None:
            reason = "Dateityp nicht erkannt oder passt nicht zur Endung"
        elif kind not in allowed:
            reason = "Dateityp nicht erlaubt"
        db.add(
            TicketAttachment(
                ticket_id=ticket.id,
                entry_id=entry.id,
                filename=item.filename,
                content_type=CONTENT_TYPES.get(kind or "", "application/octet-stream"),
                size=len(item.data),
                key=None if reason else _store(db, directory, item.data),
                removed_reason=reason,
                inline_number=item.inline_number,
            )
        )
        if reason:
            removed.append(f"{item.filename}: {reason}")
    if mail.dropped:
        removed.append(f"{mail.dropped} weitere (höchstens {ATTACHMENTS_MAX} je Mail)")
    return removed


def _participants(
    db: Session,
    ticket: Ticket,
    mail: ParsedMail,
    mailboxes: set[str],
    settings: Settings | None = None,
) -> list[str]:
    """Personen in Kopie werden Beteiligte. Mit ``settings`` (Antworten in ein Ticket) bleiben
    neue externe Adressen draußen und kommen zurück: Ein Absender lässt sich fälschen, und
    „Antworten an alle“ ginge sonst auch an sie."""
    held: list[str] = []
    existing = set(
        db.scalars(select(TicketParticipant.mail).where(TicketParticipant.ticket_id == ticket.id))
    )
    for name, address in [*mail.to, *mail.cc]:
        if address in mailboxes or address in existing or address == ticket.reporter_mail:
            continue
        existing.add(address)
        if settings is not None and is_external(settings, address):
            held.append(address)
            continue
        db.add(TicketParticipant(ticket_id=ticket.id, name=name, mail=address))
    return held


def _held_text(addresses: list[str]) -> str:
    shown = ", ".join(addresses[:HELD_SHOWN])
    more = f" und {len(addresses) - HELD_SHOWN} weitere" if len(addresses) > HELD_SHOWN else ""
    return (
        f"In Kopie, aber nicht als Beteiligte übernommen (extern): {shown}{more}. "
        "Bei Bedarf beim Antworten unter „Cc“ eintragen."
    )


def _note_held(db: Session, ticket: Ticket, body: str) -> None:
    """Hinweis im Verlauf, bei weiteren Mails mit denselben Adressen nicht noch einmal."""
    noted = db.scalar(
        select(TicketEntry.id)
        .where(TicketEntry.ticket_id == ticket.id, TicketEntry.body == body)
        .limit(1)
    )
    if noted is None:
        system_entry(db, ticket, body, SYSTEM)


def _entry(
    db: Session, ticket: Ticket, mail: ParsedMail, *, original: bool, reply: bool = False
) -> TicketEntry:
    """``reply``: Antwort auf eine Mail der Werkbank, auch wenn daraus ein neues Ticket wird."""
    split = reply or not original
    new, quote = split_reply(mail.text) if split else (mail.text.strip()[:20_000], "")
    entry = TicketEntry(
        ticket_id=ticket.id,
        kind=ENTRY_INBOUND,
        body=new or "(ohne Text)",
        quote=quote,
        author_oid=None,
        author_name=mail.sender_name or mail.sender,
        author_mail=(mail.sender or "")[:320],
        original=original,
        message_id=mail.message_id or None,
    )
    db.add(entry)
    db.flush()
    return entry


def _all_mailboxes(db: Session) -> set[str]:
    return {m.lower() for m in db.scalars(select(TicketArea.mailbox)) if m}


def _log(
    db: Session,
    area: TicketArea,
    mail: ParsedMail | None,
    result: str,
    detail: str,
    ticket: Ticket | None,
    *,
    sender: str = "",
    subject: str = "",
) -> None:
    db.add(
        TicketMailLog(
            area_id=area.id,
            message_id=(mail.message_id if mail else "")[:998],
            sender=(mail.sender if mail else sender)[:320],
            subject=strip_direction(mail.subject if mail else subject)[:250],
            result=result,
            detail=detail[:300],
            ticket_number=ticket.number if ticket else None,
        )
    )


def process_raw(
    db: Session,
    settings: Settings,
    mailbox: Mailbox | None,
    area: TicketArea,
    raw: bytes,
    *,
    graph_id: str = "",
    accept_unknown: bool = False,
    received_at: datetime | None = None,
) -> Outcome:
    """Eine Mail verarbeiten. Der Aufrufer entscheidet über das Commit und verschiebt die Mail.
    ``received_at``: Eingang im Postfach (für die Eingangsbestätigung nur bei frischen Mails)."""
    mail = read_mail(raw)
    if not mail.message_id:
        mail.message_id = "sha256-" + hashlib.sha256(raw).hexdigest() + "@werkbank.invalid"
    outcome = _process(
        db, settings, mailbox, area, raw, mail, graph_id, accept_unknown, received_at
    )
    _log(db, area, mail, outcome.result, outcome.detail, outcome.ticket)
    return outcome


def _process(
    db: Session,
    settings: Settings,
    mailbox: Mailbox | None,
    area: TicketArea,
    raw: bytes,
    mail: ParsedMail,
    graph_id: str,
    accept_unknown: bool,
    received_at: datetime | None = None,
) -> Outcome:
    # Doppelte Verarbeitung ausschließen (z. B. zurückgezogene Mail): nur ablegen
    seen = db.scalar(
        select(TicketEntry.ticket_id).where(TicketEntry.message_id == mail.message_id).limit(1)
    )
    if seen is not None:
        return Outcome("processed", "doppelt", "Schon verarbeitet", db.get(Ticket, seen))
    mailboxes = _all_mailboxes(db)
    if not mail.sender or "@" not in mail.sender:
        return Outcome("ignored", "ignoriert", "Kein Absender")
    if mail.sender in mailboxes:
        return Outcome("ignored", "ignoriert", "Absender ist ein Ticket-Postfach")
    if _blocked(db, area, mail.sender):
        return Outcome("ignored", "ignoriert", "Absender gesperrt")
    if mail.bounce:
        return Outcome("ignored", "ignoriert", "Unzustellbarkeitsbericht")
    if mail.auto_reply:
        return Outcome("ignored", "ignoriert", "Abwesenheitsnotiz oder automatische Antwort")
    if mail.bulk:
        return Outcome("ignored", "ignoriert", "Newsletter oder Verteiler")
    hour_ago = now_utc() - timedelta(hours=1)
    recent = db.scalar(
        select(func.count())
        .select_from(TicketMailLog)
        .where(
            TicketMailLog.area_id == area.id,
            TicketMailLog.sender == mail.sender,
            TicketMailLog.created_at >= hour_ago,
            # Eine Mail, die sich nicht verschieben lässt, kommt bei jedem Abruf wieder
            TicketMailLog.result != "doppelt",
        )
    )
    if (recent or 0) >= LOOP_LIMIT:
        return Outcome(
            "ignored", "ignoriert", f"Schleifenschutz: mehr als {LOOP_LIMIT} Mails in einer Stunde"
        )

    named = ticket = _find_ticket(db, mail)
    if ticket is not None and ticket.status == STATUS_MERGED:
        # Antworten auf Mails eines zusammengeführten Tickets landen im Ziel
        ticket = follow_merged(db, ticket)
    foreign: Ticket | None = None
    if named is not None and ticket is not None:
        both = [named] if named.id == ticket.id else [named, ticket]
        if not _may_answer(db, settings, area, both, mail):
            # Weiter wie eine neue Mail, mit den Regeln dieses Bereichs
            foreign, ticket = named, None
    if ticket is not None and ticket.anonymized_at is not None:
        ticket = None
    if ticket is not None:
        # Geschlossen: je nach Einstellung wieder öffnen oder neues Ticket mit Bezug.
        if ticket.status not in (STATUS_CLOSED, STATUS_MERGED) or (
            ticket.status == STATUS_CLOSED and _reopen(area, ticket)
        ):
            return _reply(db, settings, area, ticket, raw, mail, mailboxes)
        return _new_ticket(db, settings, mailbox, area, raw, mail, mailboxes, ticket, received_at)

    if is_external(settings, mail.sender) and not _known_reporter(db, area, mail.sender):
        if area.external_policy == "reject":
            return Outcome("ignored", "abgelehnt", "Externer Absender (abgelehnt)")
        if area.external_policy == "review" and not accept_unknown:
            exists = db.scalar(
                select(TicketReview.id).where(
                    TicketReview.area_id == area.id, TicketReview.message_id == mail.message_id
                )
            )
            if exists is None:
                db.add(
                    TicketReview(
                        area_id=area.id,
                        graph_id=graph_id,
                        message_id=mail.message_id,
                        sender=mail.sender,
                        sender_name=mail.sender_name,
                        subject=clean_subject(mail.subject),
                        raw=raw,
                    )
                )
            return Outcome("review", "zu_pruefen", "Unbekannter externer Absender")
    outcome = _new_ticket(db, settings, mailbox, area, raw, mail, mailboxes, None, received_at)
    if foreign is not None and outcome.ticket is not None:
        system_entry(
            db,
            outcome.ticket,
            f"Die Mail nennt T-{foreign.number}. Der Absender gehört dort nicht dazu oder ist "
            "gesperrt, deshalb ein neues Ticket.",
            SYSTEM,
        )
    return outcome


def _reopen(area: TicketArea, ticket: Ticket) -> bool:
    if area.reopen_policy == "always":
        return True
    if area.reopen_policy == "new" or ticket.closed_at is None:
        return False
    return ticket.closed_at >= now_utc() - timedelta(days=max(area.reopen_days, 0))


def _reply(
    db: Session,
    settings: Settings,
    area: TicketArea,
    ticket: Ticket,
    raw: bytes,
    mail: ParsedMail,
    mailboxes: set[str],
) -> Outcome:
    entry = _entry(db, ticket, mail, original=False)
    removed = _add_attachments(db, settings, area, ticket, entry, raw, mail)
    # Antwort von außen (z. B. auf eine Weiterleitung): keine neuen Beteiligten, Status bleibt
    sender = (mail.sender or "").lower()
    known = sender == ticket.reporter_mail.lower() or sender in {
        m.lower()
        for m in db.scalars(
            select(TicketParticipant.mail).where(TicketParticipant.ticket_id == ticket.id)
        )
    }
    held: list[str] = []
    if known:
        held = _participants(db, ticket, mail, mailboxes, settings)
    else:
        # Antwort von außen: zählt für den Erfolg „Brückenbauer“ der letzten Weiterleitung
        achievements.external_answer(db, ticket)
    old = ticket.status
    if known and old in (STATUS_WAITING, STATUS_SOLVED, STATUS_CLOSED, STATUS_REMINDER):
        set_status(ticket, STATUS_IN_PROGRESS, db)
        label = "wieder geöffnet" if old == STATUS_CLOSED else "Antwort des Melders"
        system_entry(db, ticket, f"Status: {_label(old)} → In Arbeit ({label})", SYSTEM)
        protocol(
            db,
            SYSTEM,
            "ticket_status",
            ticket=ticket,
            details={"von": old, "nach": STATUS_IN_PROGRESS, "mail": True},
        )
    ticket.updated_at = now_utc()
    if held:
        _note_held(db, ticket, _held_text(held))
    if removed:
        system_entry(db, ticket, _removed_text(removed), SYSTEM)
    return Outcome("processed", "antwort", "Antwort zugeordnet", ticket)


def _label(status: str) -> str:
    from werkbank.modules.tickets.service import STATUS_LABELS

    return STATUS_LABELS.get(status, status)


def _new_ticket(
    db: Session,
    settings: Settings,
    mailbox: Mailbox | None,
    area: TicketArea,
    raw: bytes,
    mail: ParsedMail,
    mailboxes: set[str],
    reference: Ticket | None,
    received_at: datetime | None = None,
) -> Outcome:
    ticket = Ticket(
        area_id=area.id,
        subject=clean_subject(mail.subject),
        reporter_name=mail.sender_name[:200],
        reporter_mail=mail.sender,
        priority="medium",
        channel="mail",
        created_by="E-Mail",
    )
    db.add(ticket)
    db.flush()
    db.refresh(ticket)
    recalc(db, ticket, area)
    process = entry_of_reply(db, mail.references)
    entry = _entry(db, ticket, mail, original=True, reply=process is not None)
    removed = _add_attachments(db, settings, area, ticket, entry, raw, mail)
    _participants(db, ticket, mail, mailboxes)
    if process is not None:
        link_reply(db, ticket, process)
    if reference is not None:
        system_entry(db, ticket, f"Bezug: T-{reference.number} (bereits geschlossen)", SYSTEM)
    if removed:
        system_entry(db, ticket, _removed_text(removed), SYSTEM)
    assign_new(db, ticket, area)
    protocol(db, SYSTEM, "ticket_angelegt", ticket=ticket, details={"eingang": "mail"})
    stale = received_at is not None and now_utc() - received_at > ACK_MAX_AGE
    if area.ack_enabled and stale:
        system_entry(
            db,
            ticket,
            "Keine Eingangsbestätigung: Die Mail ist älter als 24 Stunden.",
            SYSTEM,
        )
    elif area.ack_enabled:
        message_id, error = send_to_reporter(
            db, mailbox, area, ticket, ack_text(area, ticket), kind="eingang", auto=True
        )
        if message_id:
            db.add(
                TicketEntry(
                    ticket_id=ticket.id,
                    kind="system",
                    body="Eingangsbestätigung an den Melder gesendet",
                    author_name=SYSTEM.name,
                    message_id=message_id,
                )
            )
        elif error:
            system_entry(db, ticket, f"Eingangsbestätigung nicht gesendet: {error}", SYSTEM)
    detail = f"Bezug auf T-{reference.number}" if reference else "Neues Ticket"
    return Outcome("processed", "neu", detail, ticket)


def expire_reviews(db: Session, mailbox: Mailbox | None, area: TicketArea) -> int:
    """Mails unter „Zu prüfen“, über die nach `review_days` niemand entschieden hat, verwerfen:
    erst in „Ignoriert“ verschieben, dann den Eintrag löschen (klappt das Verschieben nicht,
    bleibt der Eintrag, damit die Mail nicht erneut eingelesen wird)."""
    limit = now_utc() - timedelta(days=max(area.review_days, 1))
    expired = db.scalars(
        select(TicketReview).where(
            TicketReview.area_id == area.id, TicketReview.received_at < limit
        )
    ).all()
    count = 0
    for review in expired:
        if mailbox is not None and review.graph_id:
            try:
                mailbox.move(area.mailbox, review.graph_id, FOLDER_IGNORED)
            except MailboxError:
                continue
        _log(
            db,
            area,
            None,
            "ignoriert",
            f"Zu prüfen: nach {area.review_days} Tagen ohne Entscheidung verworfen",
            None,
        )
        protocol(db, SYSTEM, "pruefen_verfallen", area_id=area.id)
        db.delete(review)
        count += 1
    db.commit()
    return count


UNREADABLE = "Mail nicht lesbar, ungelesen in „Ignoriert“ abgelegt"


class MailsFailedError(Exception):
    """Einzelne Mails liegen nach dem Abruf noch im Posteingang."""

    def __init__(self, count: int) -> None:
        super().__init__(
            "Eine Mail ließ sich nicht verarbeiten und liegt noch im Posteingang."
            if count == 1
            else f"{count} Mails ließen sich nicht verarbeiten und liegen noch im Posteingang."
        )


def _database_gone(db: Session) -> bool:
    """Ohne Datenbank scheitert jede Mail: dann den ganzen Auftrag abbrechen. Die Art des Fehlers
    reicht dafür nicht, ``OperationalError`` heißt z. B. auch „Eintrag zu groß für den Index“."""
    try:
        db.execute(select(1))
        db.rollback()
    except SQLAlchemyError:
        return True
    return False


def _undo(db: Session, settings: Settings) -> None:
    """Änderungen einer gescheiterten Mail zurücknehmen, auch die schon abgelegten Dateien."""
    db.rollback()
    keys = db.info.pop(STORED, [])
    if not keys:
        return
    try:
        # Reißt die Verbindung beim Commit ab, kann das Ticket trotzdem gespeichert sein. Im
        # Zweifel bleibt lieber eine Datei übrig, als dass eine fehlt.
        used = set(db.scalars(select(TicketAttachment.key).where(TicketAttachment.key.in_(keys))))
        db.rollback()
    except SQLAlchemyError:
        db.rollback()
        return
    for key in keys:
        if key not in used:
            remove_file(settings.tickets_files_dir, key)


def _poll_mail(
    db: Session, settings: Settings, mailbox: Mailbox, area: TicketArea, item: InboxItem
) -> bool:
    """Eine Mail verarbeiten und ablegen. Falsch: Sie ist gescheitert und bleibt im Posteingang."""
    db.info.pop(STORED, None)
    raw = b""
    try:
        raw = mailbox.mime(area.mailbox, item.graph_id)
        outcome = process_raw(
            db,
            settings,
            mailbox,
            area,
            raw,
            graph_id=item.graph_id,
            received_at=item.received_at,
        )
        db.commit()
        # Ab hier gehören die Dateien zum Ticket, auch wenn das Verschieben scheitert
        db.info.pop(STORED, None)
        if outcome.disposition == "processed":
            mailbox.move(area.mailbox, item.graph_id, FOLDER_PROCESSED)
        elif outcome.disposition == "ignored":
            mailbox.move(area.mailbox, item.graph_id, FOLDER_IGNORED)
    except MailboxError as exc:
        _undo(db, settings)
        _log(db, area, None, "fehler", str(exc), None)
        db.commit()
        return False
    except (MailUnreadableError, DataError) as exc:
        # Scheitert auch beim nächsten Mal: beiseitelegen, damit die übrigen ankommen
        _undo(db, settings)
        logger.warning("Mail im Bereich %s nicht lesbar: %s", area.id, type(exc).__name__)
        return _set_aside(db, mailbox, area, item, raw)
    except Exception:
        _undo(db, settings)
        if _database_gone(db):
            raise
        # Vielleicht nur vorübergehend: im Posteingang lassen und mit der nächsten weiter
        logger.exception("Mail im Bereich %s nicht verarbeitet", area.id)
        return False
    return True


def _set_aside(
    db: Session, mailbox: Mailbox, area: TicketArea, item: InboxItem, raw: bytes
) -> bool:
    try:
        mailbox.move(area.mailbox, item.graph_id, FOLDER_IGNORED)
    except MailboxError:
        return False
    sender, subject = log_hint(raw)
    _log(db, area, None, "fehler", UNREADABLE, None, sender=sender, subject=subject)
    db.commit()
    return True


def poll_area(db: Session, settings: Settings, mailbox: Mailbox, area: TicketArea) -> int:
    """Posteingang eines Bereichs abarbeiten, danach alte Mails in den Ordnern löschen."""
    count = expire_reviews(db, mailbox, area)
    until = monotonic() + POLL_SECONDS
    waiting = set(db.scalars(select(TicketReview.graph_id).where(TicketReview.area_id == area.id)))
    late = _LATE.pop(area.id, set())
    # Zuletzt gescheiterte erst nach allen anderen, sonst kosten sie jedes Mal zuerst Zeit
    first = _drain(db, settings, mailbox, area, waiting | late, until)
    again = _Drained()
    if late and monotonic() < until:
        again = _drain(db, settings, mailbox, area, waiting | first.seen, until)
    failed = first.failed | again.failed
    left = failed | (late - again.seen if monotonic() >= until else set())
    if left:
        _LATE[area.id] = left
    count += first.count + again.count
    now = now_utc()
    mailbox.purge(area.mailbox, FOLDER_PROCESSED, now - timedelta(days=max(area.processed_days, 1)))
    mailbox.purge(area.mailbox, FOLDER_IGNORED, now - timedelta(days=max(area.ignored_days, 1)))
    if failed:
        raise MailsFailedError(len(failed))
    return count


# Zuletzt gescheiterte Mails je Bereich; geht beim Neustart verloren, dann zählt wieder das Alter
_LATE: dict[int, set[str]] = {}


@dataclass
class _Drained:
    count: int = 0
    seen: set[str] = field(default_factory=set)
    failed: set[str] = field(default_factory=set)


def _drain(
    db: Session,
    settings: Settings,
    mailbox: Mailbox,
    area: TicketArea,
    skip: set[str],
    until: float,
) -> _Drained:
    """Mails außer ``skip`` verarbeiten, höchstens bis ``until``: Andere Bereiche und Aufträge
    warten so lange."""
    result = _Drained()
    since = area.mail_since
    for _ in range(POLL_ROUNDS):
        known = skip | result.seen
        failed_before = len(result.failed)
        for item in mailbox.inbox(area.mailbox, since, known):
            if monotonic() > until:
                return result
            if item.graph_id in known:
                continue
            result.seen.add(item.graph_id)
            if since is not None and item.received_at is not None and item.received_at < since:
                # Vor „Mails ab“: unberührt im Posteingang lassen
                continue
            if _poll_mail(db, settings, mailbox, area, item):
                result.count += 1
            else:
                result.failed.add(item.graph_id)
        if len(result.failed) == failed_before:
            break
        # Gescheiterte Mails bleiben liegen: die dahinter noch in diesem Abruf holen
    return result


def poll_all(db: Session, settings: Settings) -> None:
    if not available(settings):
        return
    areas = db.scalars(
        select(TicketArea).where(TicketArea.active.is_(True), TicketArea.mailbox != "")
    ).all()
    with new_http() as http:
        try:
            mailbox = open_mailbox(settings, http)
        except MailboxError as exc:
            for area in areas:
                area.mailbox_error = str(exc)[:500]
            db.commit()
            return
        for area in areas:
            try:
                poll_area(db, settings, mailbox, area)
                area.mailbox_error = ""
            except (MailboxError, MailsFailedError) as exc:
                db.rollback()
                area = db.merge(area)
                area.mailbox_error = str(exc)[:500]
                logger.warning("Postfach des Bereichs %s: %s", area.id, exc)
            except Exception:
                db.rollback()
                if _database_gone(db):
                    raise
                # Ein Bereich hält die übrigen nicht auf
                area = db.merge(area)
                area.mailbox_error = "Der Abruf ist unerwartet abgebrochen."
                logger.exception("Postfach des Bereichs %s", area.id)
            area.mailbox_checked_at = now_utc()
            db.commit()


def poll_job(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    poll_all(db, settings)
