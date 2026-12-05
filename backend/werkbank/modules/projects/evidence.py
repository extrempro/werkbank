"""Nachweise im Projekt: Dateiarten, Ablage und Vorschau (spec.md, IT-Projekte, „Nachweise“).

Die Art einer Datei wird am Inhalt erkannt, nicht an der Endung. PDF und Bilder zeigt der
Browser an (wie bei Anhängen in Tickets), Mails im Format .eml liest der Server und gibt
Absender, Empfänger, Datum, Betreff, Text und die Namen der Anhänge als reinen Text zurück.
Outlook-Nachrichten (.msg) gibt es nur zum Herunterladen.
"""

import email
import email.policy
import re
import secrets
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import unquote

from werkbank.core.text import html_to_text

KINDS: dict[str, str] = {
    "angebot": "Angebot",
    "beauftragung": "Beauftragung",
    "mail": "Mail",
    "vertrag": "Vertrag/AVV",
    "abnahme": "Abnahme",
    "rechnung": "Rechnung",
    "sonstiges": "Sonstiges",
}

PDF = "application/pdf"
PNG = "image/png"
JPEG = "image/jpeg"
EML = "message/rfc822"
MSG = "application/vnd.ms-outlook"
# Endung je Art, für den Namen beim Herunterladen
EXTENSIONS: dict[str, tuple[str, ...]] = {
    PDF: (".pdf",),
    PNG: (".png",),
    JPEG: (".jpg", ".jpeg"),
    EML: (".eml",),
    MSG: (".msg",),
}
NAME_MAX = 200
KEY_PATTERN = re.compile(r"^[0-9a-f]{32}$")
OLE_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
# Kopfzeilen, an denen eine Mail im Format .eml zu erkennen ist
MAIL_HEADERS = re.compile(
    rb"^(from|to|subject|date|received|message-id|mime-version|return-path):",
    re.IGNORECASE | re.MULTILINE,
)
TEXT_MAX = 100_000
ATTACHMENTS_MAX = 50


def detect_type(data: bytes, filename: str) -> str | None:
    """Art der Datei am Inhalt; None, wenn sie nicht erlaubt ist."""
    if data.startswith(b"%PDF-"):
        return PDF
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return PNG
    if data.startswith(b"\xff\xd8\xff"):
        return JPEG
    if data.startswith(OLE_MAGIC) and filename.lower().endswith(".msg"):
        return MSG
    head = data[:8192]
    if b"\x00" not in head and len(MAIL_HEADERS.findall(head)) >= 2:
        return EML
    return None


def clean_name(raw: str, content_type: str) -> str:
    """Dateiname nur zur Anzeige: ohne Pfad und Steuerzeichen, mit passender Endung."""
    name = unquote(raw).replace("\\", "/").rsplit("/", 1)[-1]
    name = "".join(char for char in name if char.isprintable() and char not in '"<>|:*?')
    name = name.strip().strip(". ")
    extensions = EXTENSIONS.get(content_type, ("",))
    if not name:
        name = f"Nachweis{extensions[0]}"
    if not name.lower().endswith(extensions):
        name = f"{name}{extensions[0]}"
    if len(name) > NAME_MAX:
        stem, dot, ext = name.rpartition(".")
        name = f"{stem[: NAME_MAX - len(ext) - 1]}{dot}{ext}"
    return name


def evidence_path(directory: Path, key: str) -> Path | None:
    if not KEY_PATTERN.fullmatch(key):
        return None
    return directory / f"{key}.bin"


def store_evidence(directory: Path, data: bytes) -> str:
    directory.mkdir(parents=True, exist_ok=True)
    key = secrets.token_hex(16)
    partial = directory / f"{key}.teil"
    partial.write_bytes(data)
    partial.replace(directory / f"{key}.bin")
    return key


def remove_evidence(directory: Path, key: str) -> None:
    path = evidence_path(directory, key)
    if path is not None:
        path.unlink(missing_ok=True)


def preview_kind(content_type: str) -> str:
    if content_type == PDF:
        return "pdf"
    if content_type in (PNG, JPEG):
        return "image"
    if content_type == EML:
        return "mail"
    return ""


@dataclass(frozen=True)
class MailPreview:
    sender: str
    to: str
    cc: str
    date: str | None
    subject: str
    text: str
    truncated: bool
    attachments: list[str]


def _header(message: EmailMessage, name: str) -> str:
    try:
        value = message.get(name, "")
    except ValueError, IndexError, TypeError:
        return ""
    return " ".join(str(value).split())[:500]


def read_mail(data: bytes) -> MailPreview:
    """Liest eine Mail (.eml) als reinen Text. HTML wird nie ausgeliefert, nur sein Text."""
    message = email.message_from_bytes(data, _class=EmailMessage, policy=email.policy.default)
    date: str | None = None
    raw_date = _header(message, "Date")
    if raw_date:
        try:
            date = parsedate_to_datetime(raw_date).isoformat()
        except TypeError, ValueError, IndexError:
            date = None
    text = ""
    try:
        body = message.get_body(preferencelist=("plain", "html"))
        if body is not None:
            content = body.get_content()
            if isinstance(content, str):
                text = (
                    content
                    if body.get_content_type() == "text/plain"
                    else (html_to_text(content) or "")
                )
    except LookupError, ValueError, KeyError, AttributeError:
        text = ""
    text = text.replace("\r\n", "\n").replace("\x00", "")
    truncated = len(text) > TEXT_MAX
    attachments: list[str] = []
    for part in message.iter_attachments():
        name = part.get_filename() or "Anhang ohne Namen"
        attachments.append("".join(c for c in name if c.isprintable())[:NAME_MAX])
        if len(attachments) >= ATTACHMENTS_MAX:
            break
    return MailPreview(
        sender=_header(message, "From"),
        to=_header(message, "To"),
        cc=_header(message, "Cc"),
        date=date,
        subject=_header(message, "Subject"),
        text=text[:TEXT_MAX],
        truncated=truncated,
        attachments=attachments,
    )


def mail_title_and_date(data: bytes) -> tuple[str, str | None]:
    """Betreff und Sendedatum (JJJJ-MM-TT) zum Vorbelegen; leer, wenn nicht lesbar."""
    try:
        mail = read_mail(data)
    except Exception:  # kaputte Mail: nur nichts vorbelegen
        return "", None
    return mail.subject[:160], mail.date[:10] if mail.date else None
