"""Mails einlesen (spec.md 8e, „E-Mail-Eingang“). Mail-Inhalte gelten als feindlich.

- Text: bevorzugt der Textteil; sonst wird HTML serverseitig in Text umgewandelt (keine
  HTML-Darstellung in der Werkbank).
- Antworten: nur der neue Teil wird übernommen; Zitate früherer Mails stehen getrennt.
- Anhänge: Dateityp über den Inhalt (Positivliste), Größe; nicht erlaubte werden entfernt.
- Eingebettete Bilder (Content-ID) zählen als Anhang mit Nummer; ihre Stelle im Text wird zu
  „[Bild n]“.
"""

import contextlib
import hashlib
import re
from dataclasses import dataclass, field
from email.header import decode_header, make_header
from email.message import EmailMessage, Message
from email.parser import BytesParser
from email.policy import EmailPolicy
from email.utils import getaddresses, parseaddr
from typing import Any

from werkbank.core.hidden_chars import strip_direction
from werkbank.core.text import html_to_text
from werkbank.modules.tickets.mail_texts import REPLY_ABOVE, REPLY_ABOVE_OLD

BODY_MAX = 20_000
QUOTE_MAX = 20_000
SUBJECT_MAX = 250
# Grenzen vor dem Auswerten, damit der Aufwand je Mail klein bleibt
CONTENT_MAX = 5_000_000
TEXT_MAX = 200_000
LINE_MAX = 500
REFERENCES_MAX = 200
HEADER_MAX = 4_000
ADDRESSES_MAX = 100_000
HEADER_REPEAT_MAX = 5
# Angaben je Teil der Mail (Content-Type usw.)
PART_HEADER_MAX = 4_000
ATTACHMENTS_MAX = 100
MESSAGE_ID_MAX = 500
_TICKET = re.compile(r"\[#T-(\d{1,12})\]", re.IGNORECASE)
_MSGID = re.compile(r"<([^<>\s]{1,990})>")
_PREFIX = re.compile(r"^\s*((re|aw|wg|fw|fwd|antw|sv)\s*:\s*)+", re.IGNORECASE)
_AUTO_SUBJECT = re.compile(
    r"^\s*(automatische antwort|abwesenheitsnotiz|abwesend|out of office|autoreply|auto-reply|"
    r"automatic reply|unzustellbar|undeliverable|delivery status notification|"
    r"mail delivery (failed|subsystem))",
    re.IGNORECASE,
)
_BOUNCE_SENDER = re.compile(
    r"^(mailer-daemon|postmaster|microsoftexchange[0-9a-f]*)@", re.IGNORECASE
)

# Kennzeichen, an denen ein zitierter Teil beginnt (Deutsch und Englisch, Outlook, Gmail, Apple)
_QUOTE_STARTS = (
    re.compile(r"^-{2,}\s*(ursprüngliche nachricht|original message)\s*-{2,}\s*$", re.IGNORECASE),
    re.compile(r"^(am|on)\s.{3,200}(schrieb|wrote)\s?.{0,120}:\s*$", re.IGNORECASE),
    re.compile(r"^_{10,}\s*$"),
)
_HEADER_FROM = re.compile(r"^\*?(von|from)\s*:\*?\s*\S", re.IGNORECASE)
_CID_MARK = re.compile(r"\[cid:([^\]\s]{1,300})\]", re.IGNORECASE)
# Begrenzte Wiederholungen: feindliches HTML soll den Ausdruck nicht ausbremsen
_IMG_CID = re.compile(
    r"<img\b[^<>]{0,1000}?\bsrc\s{0,5}=\s{0,5}[\"']cid:([^\"'\s<>]{1,300})[\"'][^<>]{0,1000}>",
    re.IGNORECASE,
)
_INLINE_EXT = {"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"}
_HEADER_SENT = re.compile(r"^\*?(gesendet|sent|datum|date)\s*:\*?\s*\S", re.IGNORECASE)
# Steuerzeichen außer Tabulator und Zeilenwechsel; PostgreSQL nimmt NUL in Texten nicht an
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
# Reste nicht lesbarer Bytes, die sich nicht als UTF-8 speichern lassen
_SURROGATE = re.compile("[\ud800-\udfff]")


# Eingebettete Daten im HTML (Bilder als data:…); zum Text tragen sie nichts bei
_DATA_URI = re.compile(r"data:[^\"'\s<>]{100,}", re.IGNORECASE)


class MailUnreadableError(Exception):
    """Die Mail lässt sich nicht einlesen, auch nicht beim nächsten Versuch."""


@dataclass
class Attachment:
    filename: str
    content_type: str
    data: bytes
    # Eingebettetes Bild: Nummer in der Nachricht (1, 2, …) und Content-ID
    inline_number: int | None = None
    cid: str = ""


@dataclass
class ParsedMail:
    message_id: str
    references: list[str]
    subject: str
    sender: str
    sender_name: str
    to: list[tuple[str, str]]
    cc: list[tuple[str, str]]
    text: str
    attachments: list[Attachment] = field(default_factory=list)
    auto_reply: bool = False
    bounce: bool = False
    bulk: bool = False
    # Anhänge über ATTACHMENTS_MAX hinaus, nicht übernommen (im Original enthalten)
    dropped: int = 0


def _storable(text: str) -> str:
    """Text ohne Zeichen, die sich nicht speichern lassen."""
    return _SURROGATE.sub("\ufffd", _CONTROL.sub("", text))


class _LimitedPolicy(EmailPolicy):
    """Kürzt Kopfzeilen vor dem Auswerten: Die Standardbibliothek braucht für sehr lange sonst
    ein Vielfaches an Zeit und Speicher."""

    def header_fetch_parse(self, name: str, value: Any) -> Any:
        text = str(value)
        if name.lower() in ("to", "cc"):
            if len(text) > ADDRESSES_MAX:
                # Keine halbe Adresse übrig lassen
                text = text[:ADDRESSES_MAX].rpartition(",")[0]
        elif name.lower() == "references":
            # Die neuesten Bezüge stehen hinten
            text = text[-HEADER_MAX:]
        else:
            text = text[: PART_HEADER_MAX if name.lower().startswith("content-") else HEADER_MAX]
        return super().header_fetch_parse(name, text)


def _plain_header(value: str) -> str:
    """Kopfzeile, an deren genauer Auswertung die Standardbibliothek scheitert."""
    flat = " ".join(value[:HEADER_MAX].split())
    with contextlib.suppress(LookupError, ValueError):
        return str(make_header(decode_header(flat)))
    return flat


def _sender(msg: Message) -> tuple[str, str]:
    """(Name, Adresse). Für den Absender gibt es keine Näherung: Wäre die Zeile gekürzt oder nur
    grob gelesen, stünde womöglich jemand anderes da."""
    raw = next((str(value) for key, value in msg.raw_items() if key.lower() == "from"), "")
    if len(raw) > HEADER_MAX:
        raise ValueError("Absenderzeile zu lang")
    if not raw:
        return "", ""
    return parseaddr(_storable(str(msg.policy.header_fetch_parse("From", raw))).strip())


def _headers(msg: Message, name: str) -> list[str]:
    raw = [str(value) for key, value in msg.raw_items() if key.lower() == name.lower()]
    values: list[str] = []
    for value in raw[:HEADER_REPEAT_MAX]:
        try:
            text = str(msg.policy.header_fetch_parse(name, value))
        except Exception:
            # Welche Fehler die Bibliothek bei kaputten Kopfzeilen wirft, ist nicht festgelegt
            text = _plain_header(value)
        values.append(_storable(text).strip())
    return values


def _header(msg: Message, name: str) -> str:
    return next(iter(_headers(msg, name)), "")


def _addresses(msg: Message, name: str) -> list[tuple[str, str]]:
    result: list[tuple[str, str]] = []
    for display, address in getaddresses(_headers(msg, name)):
        address = address.strip().lower()
        if "@" in address and len(address) <= 320:
            result.append((display.strip()[:200], address))
    return result


def message_ids(value: str) -> list[str]:
    """Message-IDs aus In-Reply-To oder References (ohne spitze Klammern). Sehr lange und solche
    mit Sonderzeichen werden zu einer Prüfsumme: Ein Index in PostgreSQL nimmt sie nicht auf."""
    found = [m.lower() for m in _MSGID.findall(value)]
    return [
        m
        if m.isascii() and len(m) <= MESSAGE_ID_MAX
        else f"sha256-{hashlib.sha256(m.encode('utf-8', 'replace')).hexdigest()}@werkbank.invalid"
        for m in found
    ]


def ticket_number(subject: str) -> int | None:
    """Nummer aus `[#T-1042]` im Betreff."""
    match = _TICKET.search(subject)
    return int(match.group(1)) if match else None


def clean_subject(subject: str) -> str:
    """Betreff ohne Ticket-Kennung und ohne „AW:“, „WG:“ usw."""
    subject = _TICKET.sub("", strip_direction(subject))
    subject = _PREFIX.sub("", subject)
    return " ".join(subject.split())[:SUBJECT_MAX] or "(ohne Betreff)"


def _body_text(msg: EmailMessage) -> str:
    part = msg.get_body(preferencelist=("plain", "html"))
    if part is None:
        return ""
    try:
        content = part.get_content()
    except LookupError, ValueError:
        payload = part.get_payload(decode=True)
        content = payload.decode("utf-8", "replace") if isinstance(payload, bytes) else ""
    if not isinstance(content, str):
        return ""
    if part.get_content_subtype() == "html":
        content = _DATA_URI.sub("", content)
    content = _storable(content[:CONTENT_MAX])
    if part.get_content_subtype() == "html":
        # Eingebettete Bilder als Marke behalten, sie werden später zu „[Bild n]“
        content = _IMG_CID.sub(lambda m: f" [cid:{m.group(1)}] ", content)
        return html_to_text(content) or ""
    return content.replace("\r\n", "\n").strip()[:TEXT_MAX]


def _inline_image(part: Message) -> str:
    """Content-ID eines eingebetteten Bilds, sonst leer."""
    if part.is_multipart() or part.get_content_type().lower() not in _INLINE_EXT:
        return ""
    if (part.get_content_disposition() or "").lower() == "attachment":
        return ""
    return _header(part, "Content-ID").strip().strip("<>")[:300]


def _attachments(msg: EmailMessage) -> tuple[list[Attachment], int]:
    """Anhänge und Zahl der nicht übernommenen (über ``ATTACHMENTS_MAX`` je Art)."""
    dropped = images = 0
    found: list[Attachment] = []
    seen: set[int] = set()
    # Eingebettete Bilder stecken oft in multipart/related neben dem HTML-Text; dort findet
    # iter_attachments sie nicht. Darum alle Teile durchgehen, in der Reihenfolge der Mail.
    for part in msg.walk():
        cid = _inline_image(part)
        if not cid:
            continue
        seen.add(id(part))
        if images >= ATTACHMENTS_MAX:
            dropped += 1
            continue
        images += 1
        payload = part.get_payload(decode=True)
        number = len(found) + 1
        content_type = part.get_content_type().lower()
        found.append(
            Attachment(
                filename=safe_filename(
                    part.get_filename() or f"bild-{number}.{_INLINE_EXT[content_type]}"
                ),
                content_type=content_type,
                data=payload if isinstance(payload, bytes) else b"",
                inline_number=number,
                cid=cid,
            )
        )
    for part in msg.iter_attachments():
        if id(part) in seen:
            continue
        filename = part.get_filename() or ""
        disposition = (part.get_content_disposition() or "").lower()
        # Andere eingebettete Teile ohne Dateiname gehören nicht dazu
        if disposition == "inline" and not filename:
            continue
        # Eingebettete Bilder zählen eigens, damit sie keinen Anhang verdrängen
        if len(found) - images >= ATTACHMENTS_MAX:
            dropped += 1
            continue
        if part.get_content_type() == "message/rfc822":
            inner = part.get_payload(0) if part.is_multipart() else None
            data = inner.as_bytes() if isinstance(inner, Message) else b""
            filename = filename or "nachricht.eml"
        else:
            payload = part.get_payload(decode=True)
            data = payload if isinstance(payload, bytes) else b""
        found.append(
            Attachment(
                filename=safe_filename(filename or "anhang"),
                content_type=_storable(part.get_content_type())[:100],
                data=data,
            )
        )
    return found, dropped


def _image_marks(text: str, attachments: list[Attachment]) -> str:
    """„[cid:…]“ im Text wird zu „[Bild n]“; unbekannte Marken zu „[Bild]“."""
    numbers = {a.cid.lower(): a.inline_number for a in attachments if a.inline_number}

    def mark(match: re.Match[str]) -> str:
        number = numbers.get(match.group(1).lower())
        return f"[Bild {number}]" if number else "[Bild]"

    return _CID_MARK.sub(mark, text)


def safe_filename(name: str) -> str:
    """Dateiname ohne Pfade und Steuerzeichen, höchstens 200 Zeichen."""
    name = name.replace("\\", "/").rsplit("/", 1)[-1]
    name = "".join(ch for ch in name if ch.isprintable() and ch not in '<>:"|?*')
    name = name.strip(" .") or "anhang"
    return name[:200]


def log_hint(raw: bytes) -> tuple[str, str]:
    """Absender und Betreff einer nicht lesbaren Mail, grob gelesen, nur fürs Protokoll."""
    found: dict[str, str] = {}
    for line in raw[:20_000].splitlines()[:200]:
        if not line.strip():
            break
        name, _, value = line.partition(b":")
        key = name.strip().lower().decode("ascii", "replace")
        if key in ("from", "subject"):
            text = _plain_header(value[:500].decode("utf-8", "replace"))
            found.setdefault(key, _storable(strip_direction(text)))
    return found.get("from", ""), found.get("subject", "")


def parse(raw: bytes) -> ParsedMail:
    """Mail einlesen. Woran das auch scheitert (z. B. an sehr tiefer Verschachtelung): Der
    Aufrufer bekommt immer ``MailUnreadableError`` und kann mit der nächsten Mail weitermachen."""
    try:
        return _parse(raw)
    except Exception as exc:
        raise MailUnreadableError(type(exc).__name__) from exc


def _parse(raw: bytes) -> ParsedMail:
    parsed = BytesParser(policy=_LimitedPolicy()).parsebytes(raw)
    msg = parsed if isinstance(parsed, EmailMessage) else EmailMessage()
    sender_name, sender = _sender(msg)
    subject = _header(msg, "Subject")
    auto_submitted = _header(msg, "Auto-Submitted").lower()
    precedence = _header(msg, "Precedence").lower()
    auto_reply = (
        (auto_submitted not in ("", "no"))
        or bool(_header(msg, "X-Autoreply") or _header(msg, "X-Autorespond"))
        or precedence == "auto_reply"
        or bool(_AUTO_SUBJECT.match(subject))
    )
    bounce = msg.get_content_type() == "multipart/report" or bool(_BOUNCE_SENDER.match(sender))
    bulk = bool(_header(msg, "List-Unsubscribe") or _header(msg, "List-Id")) or precedence in (
        "bulk",
        "list",
        "junk",
    )
    references = message_ids(_header(msg, "In-Reply-To")) + message_ids(_header(msg, "References"))
    own = message_ids(_header(msg, "Message-ID"))
    attachments, dropped = _attachments(msg)
    return ParsedMail(
        message_id=own[0] if own else "",
        references=list(dict.fromkeys(references))[:REFERENCES_MAX],
        subject=subject[:500],
        sender=sender.strip().lower()[:320],
        sender_name=strip_direction(sender_name).strip()[:200],
        to=_addresses(msg, "To"),
        cc=_addresses(msg, "Cc"),
        text=_image_marks(_body_text(msg), attachments),
        attachments=attachments,
        auto_reply=auto_reply,
        bounce=bounce,
        bulk=bulk,
        dropped=dropped,
    )


def split_reply(text: str) -> tuple[str, str]:
    """(neuer Teil, Zitat). Schneidet an „Bitte antworte oberhalb dieser Zeile.“ (oder der
    früheren Fassung) oder am
    ersten Kennzeichen eines Zitats. Ist der neue Teil leer, bleibt der ganze Text."""
    lines = text[:TEXT_MAX].replace("\r\n", "\n").split("\n")
    # Ab hier stehen bis zum Ende nur noch Zeilen mit „>“ und leere Zeilen
    quoted_from = len(lines)
    while quoted_from and lines[quoted_from - 1].strip()[:1] in ("", ">"):
        quoted_from -= 1
    cut: int | None = None
    for index, line in enumerate(lines):
        stripped = line.strip()
        lowered = stripped.lower()
        if REPLY_ABOVE.lower() in lowered or REPLY_ABOVE_OLD.lower() in lowered:
            cut = index
            break
        if len(stripped) <= LINE_MAX and any(p.match(stripped) for p in _QUOTE_STARTS):
            cut = index
            break
        # Outlook: „Von: …“ und kurz darauf „Gesendet: …“
        if _HEADER_FROM.match(stripped) and any(
            _HEADER_SENT.match(next_line.strip()) for next_line in lines[index + 1 : index + 4]
        ):
            cut = index
            break
        # Zitat mit „>“ bis zum Ende
        if stripped.startswith(">") and index >= quoted_from:
            cut = index
            break
    if cut is None:
        return text.strip()[:BODY_MAX], ""
    new = "\n".join(lines[:cut]).strip()
    quote = "\n".join(lines[cut:]).strip()
    if not new:
        return text.strip()[:BODY_MAX], ""
    return new[:BODY_MAX], quote[:QUOTE_MAX]


# --- Dateitypen über den Inhalt -------------------------------------------------------------

_EXTENSIONS = {
    "pdf": (".pdf",),
    "png": (".png",),
    "jpg": (".jpg", ".jpeg"),
    "gif": (".gif",),
    "webp": (".webp",),
    "docx": (".docx",),
    "xlsx": (".xlsx",),
    "pptx": (".pptx",),
    "txt": (".txt", ".log"),
    "csv": (".csv",),
    "eml": (".eml",),
    "msg": (".msg",),
    "zip": (".zip",),
}
CONTENT_TYPES = {
    "pdf": "application/pdf",
    "png": "image/png",
    "jpg": "image/jpeg",
    "gif": "image/gif",
    "webp": "image/webp",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "txt": "text/plain",
    "csv": "text/csv",
    "eml": "message/rfc822",
    "msg": "application/vnd.ms-outlook",
    "zip": "application/zip",
}


def _is_text(data: bytes) -> bool:
    if b"\x00" in data[:8192]:
        return False
    try:
        data[:8192].decode("utf-8")
    except UnicodeDecodeError:
        try:
            data[:8192].decode("cp1252")
        except UnicodeDecodeError:
            return False
    return True


def detect_type(filename: str, data: bytes) -> str | None:
    """Typ aus Inhalt und Endung; None, wenn beides nicht zusammenpasst oder unbekannt ist."""
    lower = filename.lower()
    candidates = [key for key, endings in _EXTENSIONS.items() if lower.endswith(endings)]
    if not candidates:
        return None
    kind = candidates[0]
    head = data[:16]
    checks = {
        "pdf": head.startswith(b"%PDF-"),
        "png": head.startswith(b"\x89PNG\r\n\x1a\n"),
        "jpg": head.startswith(b"\xff\xd8\xff"),
        "gif": head.startswith((b"GIF87a", b"GIF89a")),
        "webp": head.startswith(b"RIFF") and data[8:12] == b"WEBP",
        "docx": head.startswith(b"PK\x03\x04"),
        "xlsx": head.startswith(b"PK\x03\x04"),
        "pptx": head.startswith(b"PK\x03\x04"),
        "zip": head.startswith((b"PK\x03\x04", b"PK\x05\x06")),
        "msg": head.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"),
        "txt": _is_text(data),
        "csv": _is_text(data),
        "eml": _is_text(data) and b":" in data[:1000],
    }
    return kind if checks.get(kind) else None
