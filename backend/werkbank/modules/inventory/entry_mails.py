"""Mails zu Eintritten: am ersten Tag an die neue Person, auf Wunsch an die Führungskraft.

Die Texte stehen in der Dokumentation. Eine Seite darf erst in eine Mail, wenn jemand ihren
Stand dafür freigegeben hat; spätere Änderungen ändern keine Mail bis zur nächsten Freigabe.
Die Vorlage legt fest, welche Seiten in welcher Reihenfolge kommen, ob im Text oder als PDF und
ob eine Seite an einer Aufgabe hängt. Zugangsdaten gehören in keine Mail.

Verschickt wird aus dem Postfach des gewählten Ticket-Bereichs (Antworten werden dort ein
Ticket), sonst über den allgemeinen Mailserver. Klappt das eine nicht, weicht die Werkbank nicht
still auf das andere aus: Sonst gingen Antworten verloren.
"""

import logging
import re
import uuid
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from email.message import EmailMessage
from email.utils import format_datetime, formataddr, make_msgid
from typing import Any, Literal

import httpx
from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.app_settings import get_setting
from werkbank.core.audit import write_audit
from werkbank.core.mail import (
    MailError,
    MailUnclearError,
    SmtpConfig,
    load_smtp_config,
    send_message,
)
from werkbank.core.mail_layout import (
    MailBrand,
    add_html,
    footer_text,
    load_mail_brand,
    paragraphs,
    render_html,
)
from werkbank.core.sessions import now_utc
from werkbank.core.validation import plain_line, visible_line
from werkbank.modules.doku.export.document import (
    PLACEHOLDERS,
    ExportDocument,
    ExportTooLargeError,
    Options,
    Picture,
    Source,
    build,
)
from werkbank.modules.doku.export.mail import to_mail
from werkbank.modules.doku.export.pdf import ExportBusyError, ExportFailedError, to_pdf
from werkbank.modules.doku.models import DokuPage, DokuSpace, DokuVersion
from werkbank.modules.inventory.entries import (
    ENTRY_CANCELLED,
    full_name,
    local_day,
    log,
    open_tasks,
)
from werkbank.modules.inventory.entry_links import issues_of
from werkbank.modules.inventory.loans import LOCAL_TZ
from werkbank.modules.inventory.models import InventoryEntry, InventoryMailPage
from werkbank.modules.inventory.people import (
    PeopleError,
    Person,
    PersonLookup,
    graph_person_lookup,
)
from werkbank.modules.m365_config.utcm import UtcmError
from werkbank.modules.tickets.mailbox import (
    MailboxError,
    is_test,
    mime_bytes,
    new_http,
    open_mailbox,
)
from werkbank.modules.tickets.models import TicketArea
from werkbank.modules.tickets.outbound import area_title, one_line

logger = logging.getLogger(__name__)

SETTINGS_KEY = "eintritte.mail"
MAIL_JOB = "bestand.eintrittsmails"
MAIL_JOB_INTERVAL = timedelta(minutes=15)

RUNNING = "laeuft"
SENT = "gesendet"
FAILED = "fehler"
# Beim Übertragen abgebrochen: Ob sie noch einmal geht, entscheidet ein Mensch
UNCLEAR = "unklar"

PARTS_MAX = 30
# Ab dieser Uhrzeit am ersten Tag
SEND_FROM_HOUR = 7
# So oft versucht es die Werkbank selbst, mit wachsendem Abstand; danach nur von Hand
TRIES_MAX = 6
# Bleibt „laeuft“ stehen, ist die Werkbank mitten im Versand ausgefallen
STUCK_AFTER = timedelta(minutes=15)
# Graph nimmt je Mail höchstens 4 MB an, und zwar noch einmal Base64-kodiert
MIME_MAX = 3_000_000
# So lange darf ein Mailserver zum Prüfen der Mail brauchen (Virenscanner)
ANSWER_SECONDS = 120
# Ab so vielen Wörtern kommt der Hinweis, dass die Mail lang wird
LONG_WORDS = 300

DEFAULT_SUBJECT = "Deine IT zum Start"
DEFAULT_GREETING = (
    "Hallo {Vorname},\n\nwillkommen! Dein Konto und dein Postfach sind eingerichtet. "
    "Das Wichtigste zum Start:"
)
LEAD_SUBJECT = "IT für {Vorname} {Nachname} steht bereit"
LEAD_BODY = (
    "Hallo {Führungskraft},\n\nfür den Start von {Vorname} {Nachname} am {Erster Tag} steht bei "
    "der IT alles bereit.\n\nDie Zugangsdaten übergeben wir am ersten Tag persönlich."
)
PDF_NOTE = "Die Anleitung hängt als PDF an dieser Mail."

_HOLDER = re.compile(r"\{([^{}\n]{1,40})\}")
# Zugangsdaten nur, wenn wirklich ein Wert dasteht: „Das Kennwort bekommst du persönlich“ und
# „Das Kennwort ist 90 Tage gültig“ sind in Ordnung.
#
# Alle Wiederholungen sind begrenzt, sonst dauert die Suche in langen Texten Minuten. Folgen
# von Leerzeichen und leere Zeilen fasst ``has_secret`` vorher zusammen.
_KEY = (
    r"(?:kennw[oö]rt\w{0,20}|passw[oö]rt\w{0,20}|password|passwd|passphrase|zugangscode"
    r"|zugriffscode|zugriffspass\w{0,20}|(?:wlan|netzwerk|wifi)[- ]?(?:schlüssel|key)"
    r"|api[- ]?(?:schlüssel|key)|token|secret|\bpin\b|\bpw\b)"
)
# „Kennwort (Start)“, „Kennwort für das WLAN“
_GAP = r"(?: ?\([^)\n]{0,30}\)| (?:für|zu[mr]?|vo[mn]|im|am) [^:=|\n]{1,40}?)?"
# Sieht aus wie ein Kennwort: Buchstaben und Ziffern gemischt
_WORD = r"(?=[^\s|]{0,40}\d)(?=[^\s|]{0,40}[^\W\d_])[^\s|]{6}"
_SECRET = re.compile(
    rf"{_KEY}{_GAP}(?:"
    r" ?[:=] ?[^\s|]"
    r"| lautet\b ?:? ?\S"
    rf"|(?: ?[:=|\u2013-]?\s{{0,3}}| ist )(?:{_WORD})"
    r"|(?: ?[|\u2013-] ?| ?[:=]\s{0,3}| ist )\d{4}"
    r")|\bpin \d{4}",
    re.IGNORECASE,
)


class EntryMailError(Exception):
    """Die Mail geht gerade nicht; der Text ist für die Anzeige gedacht."""


class EntryMailUnclearError(EntryMailError):
    """Beim Übertragen abgebrochen: Vielleicht ist die Mail trotzdem angekommen."""


# --- Angaben ------------------------------------------------------------------------------


def free_text(value: str, limit: int) -> str:
    """Mehrzeiliger Text ohne unsichtbare Zeichen."""
    lines = [visible_line(line) for line in value.replace("\r\n", "\n").split("\n")]
    return "\n".join(lines).strip()[:limit]


class MailItem(BaseModel):
    """Ein Teil der Mail: freier Text oder eine Seite der Dokumentation."""

    page_id: uuid.UUID | None = None
    text: str = Field(default="", max_length=4000)
    # Nur bei Seiten: im Text der Mail oder als PDF im Anhang
    form: Literal["text", "pdf"] = "text"
    # Kommt nur mit, wenn die Person diese Aufgabe hat (Kennung in der Vorlage); leer: immer
    step: str = Field(default="", pattern=r"^[a-z0-9-]{0,40}$")

    @field_validator("text")
    @classmethod
    def clean(cls, value: str) -> str:
        return free_text(value, 4000)


class MailPlan(BaseModel):
    subject: str = Field(min_length=1, max_length=150)
    parts: list[MailItem] = Field(min_length=1, max_length=PARTS_MAX)

    @field_validator("subject")
    @classmethod
    def one_line_only(cls, value: str) -> str:
        return plain_line(value, required=True)


def plan_problem(plan: MailPlan) -> str:
    """Was an der Mail nicht stimmt (leer: alles in Ordnung)."""
    pages = [part.page_id for part in plan.parts if part.page_id is not None]
    if len(set(pages)) != len(pages):
        return "Jede Seite geht nur einmal."
    texts = [plan.subject, *(part.text for part in plan.parts)]
    if any(has_secret(text) for text in texts):
        return "Das sieht nach Zugangsdaten aus. Sie gehören in keine Mail."
    unknown = [name for text in texts for name in unknown_placeholders(text)]
    if unknown:
        return f"Diesen Platzhalter gibt es nicht: {', '.join(f'{{{name}}}' for name in unknown)}"
    return ""


def read_plan(raw: dict[str, Any]) -> MailPlan | None:
    """Gespeicherte Mail; None: keine (oder aus einer Fassung, die niemand mehr lesen kann)."""
    if not raw:
        return None
    try:
        return MailPlan.model_validate(raw)
    except ValidationError:
        logger.warning("Gespeicherte Mail eines Eintritts ist nicht lesbar")
        return None


@dataclass(frozen=True)
class MailSettings:
    # Arbeitsbereich der Dokumentation, aus dem die Texte kommen
    space_id: int | None = None
    # Ticket-Bereich als Absender; None: allgemeiner Mailserver
    area_id: int | None = None
    lead_subject: str = LEAD_SUBJECT
    lead_body: str = LEAD_BODY


def load_mail_settings(db: Session) -> MailSettings:
    raw = get_setting(db, SETTINGS_KEY)
    data: dict[str, Any] = raw if isinstance(raw, dict) else {}
    space, area = data.get("space_id"), data.get("area_id")
    return MailSettings(
        space_id=space if isinstance(space, int) else None,
        area_id=area if isinstance(area, int) else None,
        lead_subject=str(data.get("lead_subject") or LEAD_SUBJECT),
        lead_body=str(data.get("lead_body") or LEAD_BODY),
    )


# --- Text prüfen und füllen ---------------------------------------------------------------


def has_secret(text: str) -> bool:
    short = re.sub(r"[^\S\n]+", " ", text)
    return _SECRET.search(re.sub(r"\n[ \n]*", "\n", short)) is not None


def placeholders(text: str) -> list[str]:
    """Alles in geschweiften Klammern, jedes einmal."""
    return list(dict.fromkeys(_HOLDER.findall(text)))


def unknown_placeholders(text: str) -> list[str]:
    return [name for name in placeholders(text) if name not in PLACEHOLDERS]


def fill(text: str, values: dict[str, str]) -> str:
    return _HOLDER.sub(lambda hit: values.get(hit.group(1), hit.group(0)), text)


def german_day(entry: InventoryEntry) -> str:
    return entry.first_day.strftime("%d.%m.%Y")


def values_of(entry: InventoryEntry, address: str) -> dict[str, str]:
    return {
        "Vorname": entry.first_name,
        "Nachname": entry.last_name,
        "Mailadresse": address or entry.person_upn,
        "Erster Tag": german_day(entry),
        "Führungskraft": entry.lead_name or "deine Führungskraft",
    }


# --- Freigegebene Seiten --------------------------------------------------------------------


@dataclass(frozen=True)
class MailPage:
    """Eine freigegebene Seite mit dem Stand, der in die Mail kommt."""

    id: uuid.UUID
    title: str
    content: dict[str, Any]
    approved_at: datetime
    approved_by: str
    # Seit der Freigabe geändert; die Mail zeigt weiter den freigegebenen Stand
    changed: bool

    def source(self) -> Source:
        return Source(self.id, self.title, self.content, self.approved_at)


def mail_pages(
    db: Session, space_id: int | None, ids: Iterable[uuid.UUID] | None = None
) -> dict[uuid.UUID, MailPage]:
    """Freigegebene Seiten aus dem gewählten Arbeitsbereich. Gelöschte und verschobene fehlen."""
    if space_id is None:
        return {}
    query = (
        select(
            InventoryMailPage,
            DokuVersion.title,
            DokuVersion.content,
            (DokuVersion.title != DokuPage.title) | (DokuVersion.content != DokuPage.content),
        )
        .join(DokuPage, DokuPage.id == InventoryMailPage.page_id)
        .join(DokuVersion, DokuVersion.id == InventoryMailPage.version_id)
        .where(DokuPage.space_id == space_id, DokuPage.deleted_at.is_(None))
        .order_by(DokuVersion.title)
    )
    if ids is not None:
        query = query.where(InventoryMailPage.page_id.in_(list(ids)))
    return {
        row.page_id: MailPage(
            id=row.page_id,
            title=title,
            content=content,
            approved_at=row.approved_at,
            approved_by=row.approved_by_name,
            changed=changed,
        )
        for row, title, content, changed in db.execute(query)
    }


# --- Zusammenstellen ------------------------------------------------------------------------


@dataclass
class Letter:
    """Eine fertig zusammengestellte Mail, noch ohne Absender und Aussehen."""

    subject: str
    html: str = ""
    text: str = ""
    # Content-ID → Bild
    pictures: dict[str, Picture] = field(default_factory=dict)
    # Als PDF: (Dateiname, Seite); die Dateien entstehen erst ohne Datenbankverbindung
    documents: list[tuple[str, ExportDocument]] = field(default_factory=list)
    files: list[tuple[str, bytes]] = field(default_factory=list)
    # Was aus den Seiten nicht mitkommt, je Seite
    left_out: list[str] = field(default_factory=list)
    # Seiten ohne Freigabe: fehlen in der Mail
    missing: int = 0

    @property
    def words(self) -> int:
        return len(self.text.split())


def file_name(title: str, taken: Iterable[str]) -> str:
    """Titel als Dateiname, ohne Zeichen, die Windows nicht erlaubt, je Mail nur einmal."""
    base = " ".join(re.sub(r'[<>:"/\\|?*]', " ", visible_line(title)).split())[:80].strip(". ")
    base = base or "Anleitung"
    name, number = f"{base}.pdf", 2
    while name in taken:
        name, number = f"{base} {number}.pdf", number + 1
    return name


def compose(
    db: Session,
    plan: MailPlan,
    values: dict[str, str],
    steps: set[str] | None,
    space_id: int | None,
) -> Letter:
    """Baut die Mail. ``steps``: Aufgaben der Person; None: alle Teile mitnehmen."""
    letter = Letter(subject=fill(plan.subject, values))
    wanted = [part for part in plan.parts if steps is None or not part.step or part.step in steps]
    pages = mail_pages(db, space_id, [part.page_id for part in wanted if part.page_id])
    for index, part in enumerate(wanted, start=1):
        if part.page_id is None:
            text = fill(part.text, values)
            letter.html += paragraphs(text)
            letter.text += f"{text}\n\n"
            continue
        page = pages.get(part.page_id)
        if page is None:
            letter.missing += 1
            continue
        title = fill(page.title, values)
        source = replace(page.source(), title=title)
        document = build(db, title, [source], Options(fill=values))
        # Nur die Zahl: Namen von Bitwarden-Einträgen sieht, wer die Seite freigibt
        if gone := len(document.left_out) + (1 if document.diagrams else 0):
            word = "ein Baustein, den" if gone == 1 else f"{gone} Bausteine, die"
            letter.left_out.append(f"{title}: {word} es nur in der Dokumentation gibt")
        if part.form == "pdf":
            name = file_name(title, [taken for taken, _ in letter.documents])
            letter.documents.append((name, document))
            document = ExportDocument(
                title=title,
                pages=[
                    {
                        "title": title,
                        "id": "s1",
                        "changed": "",
                        "blocks": [{"t": "p", "runs": [{"x": PDF_NOTE}]}],
                    }
                ],
            )
        section = to_mail(document, prefix=f"teil{index}-")
        letter.html += section.html
        letter.text += f"{section.text}\n\n"
        letter.pictures |= section.pictures
    letter.text = letter.text.strip()
    return letter


def draw_files(letter: Letter, brand: MailBrand) -> None:
    """Erzeugt die PDFs. Der Aufrufer gibt die Datenbankverbindung vorher zurück."""
    try:
        for name, document in letter.documents:
            letter.files.append((name, to_pdf(document, brand, MIME_MAX)))
    except ExportTooLargeError as exc:
        raise EntryMailError(too_large()) from exc
    except (ExportBusyError, ExportFailedError) as exc:
        raise EntryMailError(str(exc)) from exc


def too_large() -> str:
    return (
        "Die Mail wird mit Bildern und Anhängen zu groß (mehr als etwa 2 MB). Nimm eine Seite "
        "heraus oder verkleinere die Bilder."
    )


# --- Absender -------------------------------------------------------------------------------


@dataclass(frozen=True)
class Sender:
    name: str
    address: str
    title: str
    signature: str
    # Unter der Mail
    footer: str
    # Antworten werden ein Ticket
    area_id: int | None = None
    smtp: SmtpConfig | None = None


FIRST_FOOTER = "Diese Mail kommt von der IT zu deinem ersten Tag."
LEAD_FOOTER = "Diese Info kommt von der IT."


def load_sender(db: Session, settings: Settings, config: MailSettings, footer: str) -> Sender:
    """Absender nach den Einstellungen; ``EntryMailError``, wenn er nicht verschicken kann."""
    if config.area_id is not None:
        area = db.get(TicketArea, config.area_id)
        if area is None or not area.active or not area.mailbox:
            raise EntryMailError(
                "Der Ticket-Bereich für den Absender ist nicht aktiv oder hat kein Postfach."
            )
        title = area_title(area)
        return Sender(
            name=one_line(area.sender_name or area.name),
            address=area.mailbox,
            title=title,
            signature=area.signature.strip(),
            footer=f"{title} · Fragen? Antworte einfach auf diese Mail.",
            area_id=area.id,
        )
    try:
        smtp = load_smtp_config(db, settings)
    except MailError as exc:
        raise EntryMailError(str(exc)) from exc
    if smtp is None:
        raise EntryMailError("In der Verwaltung ist kein Mailserver eingetragen.")
    brand = load_mail_brand(db)
    return Sender(
        name=one_line(smtp.sender_name or brand.name),
        address=smtp.sender_address,
        title=brand.name,
        signature="",
        footer=footer,
        smtp=smtp,
    )


def page_html(letter: Letter, sender: Sender, brand: MailBrand, logo_cid: str | None) -> str:
    return render_html(
        brand,
        title=sender.title,
        body_html=letter.html + (paragraphs(sender.signature) if sender.signature else ""),
        footer_lead=sender.footer,
        logo_cid=logo_cid,
    )


def page_text(letter: Letter, sender: Sender, brand: MailBrand) -> str:
    parts = [letter.text, *([sender.signature] if sender.signature else [])]
    return "\n\n".join(parts) + "\n".join(footer_text(brand, sender.footer)) + "\n"


def build_message(
    letter: Letter, sender: Sender, brand: MailBrand, to: str, name: str
) -> tuple[EmailMessage, str]:
    """Fertige Nachricht und ihre Message-ID, wie der Mail-Eingang sie vergleicht."""
    domain = sender.address.rsplit("@", 1)[-1] if "@" in sender.address else "werkbank.invalid"
    message_id = make_msgid(domain=domain)
    message = EmailMessage()
    message["From"] = formataddr((sender.name, sender.address))
    message["To"] = formataddr((one_line(name), to))
    message["Subject"] = one_line(letter.subject)
    message["Message-ID"] = message_id
    message["Date"] = format_datetime(now_utc())
    # Keine Abwesenheitsnotiz und keine Lesebestätigung auf eine Mail der Werkbank
    message["X-Auto-Response-Suppress"] = "All"
    message.set_content(page_text(letter, sender, brand))
    add_html(message, brand, lambda cid: page_html(letter, sender, brand, cid), domain)
    body = message.get_body(("html",))
    if isinstance(body, EmailMessage):
        for cid, picture in letter.pictures.items():
            maintype, _, subtype = picture.content_type.partition("/")
            body.add_related(picture.data, maintype=maintype, subtype=subtype, cid=f"<{cid}>")
    for file, data in letter.files:
        message.add_attachment(data, maintype="application", subtype="pdf", filename=file)
    return message, message_id.strip("<>").lower()


Transport = Callable[[Settings, Sender, EmailMessage], None]


def deliver(settings: Settings, sender: Sender, message: EmailMessage) -> None:
    """Verschickt genau über den gewählten Weg."""
    raw = mime_bytes(message)
    if len(raw) > MIME_MAX:
        raise EntryMailError(too_large())
    try:
        if sender.smtp is not None:
            send_message(sender.smtp, message, ANSWER_SECONDS)
        else:
            with new_http() as http:
                open_mailbox(settings, http).send(sender.address, raw)
    except (MailError, MailboxError) as exc:
        if _broken(exc):
            raise EntryMailUnclearError(str(exc)) from exc
        raise EntryMailError(str(exc)) from exc


def _broken(exc: Exception) -> bool:
    """Abgebrochen, als die Mail schon unterwegs war; eine Absage des Servers ist eindeutig."""
    if isinstance(exc, MailUnclearError):
        return True
    graph = exc.__cause__
    if not isinstance(graph, UtcmError):
        return False
    never = (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout)
    http = graph.__cause__
    return graph.status in (502, 504) or (
        isinstance(http, httpx.HTTPError) and not isinstance(http, never)
    )


# --- Stand am Eintritt ----------------------------------------------------------------------


def steps_of(entry: InventoryEntry) -> set[str]:
    return {task.step for task in entry.tasks if task.step}


def mail_due(entry: InventoryEntry, now: datetime) -> bool:
    """Der erste Tag ist da (ab 7 Uhr)."""
    today = local_day(now)
    if entry.first_day != today:
        return entry.first_day < today
    return now.astimezone(LOCAL_TZ).hour >= SEND_FROM_HOUR


def mail_blocked(entry: InventoryEntry, now: datetime) -> str:
    """Warum die Mail jetzt nicht gehen darf (leer: sie darf)."""
    if not entry.mail:
        return "Zu diesem Eintritt gehört keine Mail."
    if entry.state == ENTRY_CANCELLED:
        return "Der Eintritt ist abgesagt."
    if entry.person_oid is None:
        return "Die Mail wartet auf das Konto in Entra."
    if entry.mail_state == SENT:
        return "Die Mail ist schon verschickt."
    if entry.mail_state == RUNNING and entry.mail_at and now - entry.mail_at < STUCK_AFTER:
        return "Die Mail wird gerade verschickt."
    if not mail_due(entry, now):
        return "Vor dem ersten Tag geht keine Mail hinaus."
    return ""


def stuck(state: str, at: datetime | None, now: datetime) -> bool:
    """Ob die Mail vielleicht angekommen ist, ohne dass die Werkbank es weiß."""
    return state == UNCLEAR or (state == RUNNING and at is not None and now - at >= STUCK_AFTER)


def sending(entry: InventoryEntry, now: datetime) -> bool:
    """Eine Mail zu diesem Eintritt ist gerade unterwegs."""
    pairs = ((entry.mail_state, entry.mail_at), (entry.lead_state, entry.lead_mail_at))
    return any(state == RUNNING and not stuck(state, at, now) for state, at in pairs)


def missing_pages(db: Session, entry: InventoryEntry) -> int:
    """Seiten, die in die Mail gehören, aber nicht (mehr) freigegeben sind."""
    plan, steps = read_plan(entry.mail), steps_of(entry)
    wanted = {
        part.page_id
        for part in (plan.parts if plan else [])
        if part.page_id and (not part.step or part.step in steps)
    }
    return len(wanted - mail_pages(db, load_mail_settings(db).space_id, wanted).keys())


def retry_at(entry: InventoryEntry) -> datetime | None:
    """Nächster eigener Versuch nach einem Fehler; None: nur noch von Hand."""
    if entry.mail_state != FAILED or entry.mail_tries >= TRIES_MAX or entry.mail_at is None:
        return None
    return entry.mail_at + timedelta(minutes=15 * 2 ** max(entry.mail_tries - 1, 0))


def forget_mail(db: Session, entry: InventoryEntry) -> None:
    """Falsches Konto gelöst: Die Mail ging an die falsche Person, die richtige bekommt ihre."""
    if entry.mail_state in (SENT, RUNNING, UNCLEAR):
        log(db, entry, None, "Die Mail am ersten Tag ging an das falsche Konto")
    entry.mail_state = entry.mail_to = entry.mail_error = ""
    entry.mail_text = entry.mail_message_id = ""
    entry.mail_at, entry.mail_tries = None, 0


def lead_missing(db: Session, entry: InventoryEntry) -> list[str]:
    """Was noch fehlt, bevor die Führungskraft „alles bereit“ hören darf."""
    pending = {task.kind for task in open_tasks(entry)}
    missing = []
    if entry.person_oid is None:
        missing.append("Konto")
    if "lizenz" in pending:
        missing.append("Lizenz")
    if "geraete" in pending and not any(row.state == "bereit" for row in issues_of(db, entry)):
        missing.append("Geräte")
    return missing


# --- Verschicken ----------------------------------------------------------------------------


def test_lookup(entry: InventoryEntry) -> PersonLookup:
    """Testumgebung ohne Entra: die Angaben am Eintritt."""

    def lookup(oid: str) -> Person | None:
        return Person(oid, full_name(entry), entry.person_upn, "", "", True, entry.person_upn)

    return lookup


def _address(lookup: PersonLookup, oid: str) -> str:
    try:
        person = lookup(oid)
    except PeopleError as exc:
        raise EntryMailError(f"Das Konto lässt sich nicht nachschlagen: {exc}") from exc
    if person is None:
        raise EntryMailError("Das Konto gibt es in Entra nicht mehr.")
    if not person.enabled:
        raise EntryMailError("Das Konto ist in Entra deaktiviert.")
    if "@" not in person.mail:
        raise EntryMailError("In Entra steht zu diesem Konto noch keine Mailadresse.")
    return person.mail


def _first_letter(
    db: Session, settings: Settings, entry: InventoryEntry, address: str, incomplete: bool
) -> tuple[Letter, Sender, MailBrand]:
    config = load_mail_settings(db)
    plan = read_plan(entry.mail)
    if plan is None:
        raise EntryMailError("Zu diesem Eintritt gehört keine Mail.")
    sender = load_sender(db, settings, config, FIRST_FOOTER)
    try:
        letter = compose(db, plan, values_of(entry, address), steps_of(entry), config.space_id)
    except ExportTooLargeError as exc:
        raise EntryMailError(str(exc)) from exc
    if not letter.text:
        raise EntryMailError("Die Mail ist leer: Keine ihrer Seiten ist freigegeben.")
    if letter.missing and not incomplete:
        raise EntryMailError(
            "Eine Seite der Mail ist nicht freigegeben."
            if letter.missing == 1
            else f"{letter.missing} Seiten der Mail sind nicht freigegeben."
        )
    return letter, sender, load_mail_brand(db)


def send_first(
    db: Session,
    settings: Settings,
    entry_id: int,
    lookup: PersonLookup | None = None,
    transport: Transport = deliver,
    now: datetime | None = None,
    *,
    incomplete: bool = False,
) -> str:
    """Verschickt die Mail am ersten Tag; liefert den Fehler (leer: verschickt).

    Fehlt eine Seite, geht sie nur mit ``incomplete`` hinaus: Das entscheidet ein Mensch.

    Vor dem Versand steht „laeuft“ am Eintritt. Fällt die Werkbank danach aus, verschickt sie
    nicht von selbst noch einmal, sondern fragt nach: lieber keine als zwei Mails.
    """
    now = now or now_utc()
    entry = db.get(InventoryEntry, entry_id, with_for_update=True, populate_existing=True)
    if entry is None:
        return "Diesen Eintritt gibt es nicht."
    if problem := mail_blocked(entry, now):
        db.rollback()
        return problem
    oid = entry.person_oid or ""
    entry.mail_state, entry.mail_at = RUNNING, now
    entry.mail_tries += 1
    name = full_name(entry)
    lookup = lookup or (test_lookup(entry) if is_test(settings) else None)
    db.commit()
    error = address = message_id = text = ""
    result = FAILED
    try:
        address = _address(lookup or _graph_lookup(settings), oid)
        letter, sender, brand = _first_letter(db, settings, entry, address, incomplete)
        text = page_text(letter, sender, brand)
        db.commit()  # während PDF und Versand keine Datenbankverbindung halten
        draw_files(letter, brand)
        message, message_id = build_message(letter, sender, brand, address, name)
        # PDF und Nachschlagen dauern: Gilt der Auftrag noch?
        if not _still_wanted(db, entry_id, oid, now):
            return "Der Eintritt hat sich inzwischen geändert, die Mail ging nicht hinaus."
        result = UNCLEAR
        transport(settings, sender, message)
        result = SENT
    except EntryMailUnclearError as exc:
        error = str(exc)[:300]
    except EntryMailError as exc:
        result, error = FAILED, str(exc)[:300]
    except Exception:
        logger.exception("Mail zu einem Eintritt fehlgeschlagen")
        db.rollback()
        what = "nicht erzeugen" if result == FAILED else "vielleicht nicht verschicken"
        error = f"Die Mail ließ sich {what}. Einzelheiten stehen im Protokoll des Servers."
    _record_first(db, entry_id, oid, now, result, error, address, message_id, text)
    return error


def _still_wanted(db: Session, entry_id: int, oid: str, now: datetime) -> bool:
    entry = db.get(InventoryEntry, entry_id, with_for_update=True, populate_existing=True)
    good = (
        entry is not None
        and entry.person_oid == oid
        and entry.mail_state == RUNNING
        and entry.mail_at == now
        and entry.state != ENTRY_CANCELLED
        and mail_due(entry, now)
    )
    if entry is not None and not good and entry.mail_state == RUNNING and entry.mail_at == now:
        # Nichts ging hinaus: Der Eintritt steht wieder da wie vor dem Versuch
        entry.mail_state, entry.mail_at = "", None
    db.commit()
    return good


def _graph_lookup(settings: Settings) -> PersonLookup:
    try:
        return graph_person_lookup(settings)
    except PeopleError as exc:
        raise EntryMailError(f"Das Konto lässt sich nicht nachschlagen: {exc}") from exc


def _record_first(
    db: Session,
    entry_id: int,
    oid: str,
    now: datetime,
    result: str,
    error: str,
    address: str,
    message_id: str,
    text: str,
) -> None:
    entry = db.get(InventoryEntry, entry_id, with_for_update=True, populate_existing=True)
    if entry is None or entry.person_oid != oid or entry.mail_at != now:
        # Inzwischen gelöst, gelöscht oder neu versucht: Der neue Stand am Eintritt gilt
        if entry is not None and result == SENT:
            log(db, entry, None, "Ein älterer Versuch hat die Mail am ersten Tag doch verschickt")
        db.commit()
        return
    entry.mail_state, entry.mail_error = result, error
    if result == UNCLEAR:
        # Kommt sie doch an, findet eine Antwort darauf zum Eintritt
        entry.mail_to, entry.mail_message_id = address[:320], message_id
    if result == SENT:
        entry.mail_to, entry.mail_text, entry.mail_message_id = address[:320], text, message_id
        log(db, entry, None, "Mail am ersten Tag an die neue Person verschickt")
    write_audit(
        db,
        module="bestand",
        action="bestand.eintritt_mail_fehler" if error else "bestand.eintritt_mail",
        object_type="eintritt",
        object_id=str(entry.id),
        details={"versuch": entry.mail_tries},
    )
    db.commit()


def send_lead(
    db: Session,
    settings: Settings,
    entry: InventoryEntry,
    lookup: PersonLookup,
    transport: Transport = deliver,
    now: datetime | None = None,
) -> tuple[str, str]:
    """Info an die Führungskraft; liefert Ergebnis (gesendet, fehler, unklar) und Fehler.

    Der Aufrufer hält die Zeile gesperrt und hat geprüft, ob die Info gehen darf.
    """
    now = now or now_utc()
    config = load_mail_settings(db)
    sender = load_sender(db, settings, config, LEAD_FOOTER)
    brand = load_mail_brand(db)
    letter = lead_letter(entry, config)
    entry_id, name, oid = entry.id, entry.lead_name, entry.lead_oid or ""
    entry.lead_state, entry.lead_mail_at = RUNNING, now
    db.commit()
    result, error, message_id = FAILED, "", ""
    try:
        message, message_id = build_message(letter, sender, brand, _address(lookup, oid), name)
        result = UNCLEAR
        transport(settings, sender, message)
        result = SENT
    except EntryMailUnclearError as exc:
        error = str(exc)
    except EntryMailError as exc:
        result, error = FAILED, str(exc)
    except Exception:
        logger.exception("Info an die Führungskraft fehlgeschlagen")
        error = "Die Info ließ sich nicht verschicken. Einzelheiten stehen im Protokoll."
    row = db.get(InventoryEntry, entry_id, with_for_update=True, populate_existing=True)
    if row is not None and row.lead_oid == oid and row.lead_mail_at == now:
        row.lead_state = "" if result == FAILED else result
        row.lead_mail_at = None if result == FAILED else now
        row.lead_message_id = "" if result == FAILED else message_id
    return result, error


def forget_lead(entry: InventoryEntry) -> None:
    """Neue Führungskraft: Sie weiß noch von nichts."""
    entry.lead_state = entry.lead_message_id = ""
    entry.lead_mail_at = None


def lead_letter(entry: InventoryEntry, config: MailSettings) -> Letter:
    values = values_of(entry, "")
    text = fill(config.lead_body, values)
    return Letter(subject=fill(config.lead_subject, values), html=paragraphs(text), text=text)


def due_mails(db: Session, now: datetime) -> list[int]:
    """Eintritte, deren Mail die Werkbank jetzt von selbst verschickt."""
    rows = db.scalars(
        select(InventoryEntry)
        .where(
            InventoryEntry.mail != {},
            InventoryEntry.state != ENTRY_CANCELLED,
            InventoryEntry.person_oid.is_not(None),
            InventoryEntry.first_day <= local_day(now),
            InventoryEntry.mail_state.in_(("", FAILED)),
        )
        .order_by(InventoryEntry.id)
    ).all()
    result = []
    for entry in rows:
        again = retry_at(entry)
        waits = entry.mail_state == FAILED and (again is None or again > now)
        if not waits and not mail_blocked(entry, now):
            result.append(entry.id)
    return result


def mail_job(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    ids = due_mails(db, now_utc())
    db.rollback()
    for entry_id in ids:
        send_first(db, settings, entry_id)


def space_name(db: Session, space_id: int | None) -> str:
    space = db.get(DokuSpace, space_id) if space_id is not None else None
    return space.name if space else ""
