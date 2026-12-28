"""Mails in einem eigenen Prozess mit Grenzen für Zeit und Speicher einlesen.

Mail-Inhalte gelten als feindlich, und die Standardbibliothek braucht für manche ein Vielfaches
ihrer Größe an Zeit oder Speicher. Der Prozess (``mailread_child.py``) bekommt die Mail über die
Standardeingabe, keine Umgebung und damit keine Zugangsdaten. Antwort: eine Zeile JSON, danach die
Inhalte der Anhänge hintereinander.
"""

import json
import signal
import subprocess
import sys
from pathlib import Path

from werkbank.modules.tickets.mailparse import Attachment, MailUnreadableError, ParsedMail

HERE = Path(__file__).parent
# Rechenzeit; gewöhnliche Mails bis 40 MB brauchen unter zwei Sekunden
CPU_SECONDS = 8
# Uhrzeit, großzügig für einen ausgelasteten Rechner
WALL_SECONDS = 60
# Der Worker hat standardmäßig 1 GB für alles
MEMORY_BYTES = 640 * 1024 * 1024
EXIT_UNREADABLE = 3


def read_mail(raw: bytes) -> ParsedMail:
    """Wie ``parse``, aber begrenzt. ``MailUnreadableError``, wenn die Mail selbst der Grund ist;
    andere Fehler (Prozess startet nicht, Rechner ausgelastet) kommen als ``RuntimeError`` oder
    ``OSError``."""
    limits = [str(CPU_SECONDS), str(MEMORY_BYTES)]
    try:
        # Feste Argumente, keine Shell, leere Umgebung
        done = subprocess.run(  # noqa: S603
            [sys.executable, "-I", str(HERE / "mailread_child.py"), *limits],
            input=raw,
            env={},
            capture_output=True,
            timeout=WALL_SECONDS,
            check=False,
        )
    except subprocess.TimeoutExpired:
        raise RuntimeError("Einlesen der Mail hat zu lange gewartet") from None
    if done.returncode in (EXIT_UNREADABLE, -signal.SIGXCPU):
        raise MailUnreadableError(f"Code {done.returncode}")
    if done.returncode != 0:
        raise RuntimeError(f"Einlesen der Mail gescheitert (Code {done.returncode})")
    return _unpack(done.stdout)


def pack(mail: ParsedMail) -> bytes:
    meta = {
        **{key: value for key, value in vars(mail).items() if key != "attachments"},
        "attachments": [{**vars(item), "data": len(item.data)} for item in mail.attachments],
    }
    return b"".join([json.dumps(meta).encode(), b"\n", *(a.data for a in mail.attachments)])


def _unpack(data: bytes) -> ParsedMail:
    line, _, content = data.partition(b"\n")
    meta = json.loads(line)
    attachments: list[Attachment] = []
    start = 0
    for item in meta.pop("attachments"):
        end = start + item.pop("data")
        attachments.append(Attachment(**item, data=content[start:end]))
        start = end
    for key in ("to", "cc"):
        meta[key] = [(name, address) for name, address in meta[key]]
    return ParsedMail(**meta, attachments=attachments)
