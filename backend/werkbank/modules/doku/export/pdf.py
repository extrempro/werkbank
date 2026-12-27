"""PDF und Vorschau mit Typst (https://typst.app), in einem eigenen Prozess mit festen Grenzen.

Typst ist ein einzelnes Paket ohne weitere Bibliotheken im Image und schreibt PDF mit
Auszeichnung für Screenreader. Der Inhalt kommt nur als Daten in die Vorlage (vorlage.typ).
"""

import json
import logging
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from threading import RLock
from typing import Any

from werkbank.core.mail_layout import MailBrand
from werkbank.modules.doku.export.document import ExportDocument, ExportTooLargeError

log = logging.getLogger(__name__)

HERE = Path(__file__).parent
SUFFIXES = {"image/png": "png", "image/jpeg": "jpg"}
# Obergrenzen je Datei
TIMEOUT_SECONDS = 30
PREVIEW_SECONDS = 15
PREFIX = "werkbank-export-"
PDF_BYTES_MAX = 50 * 1024 * 1024
PREVIEW_PAGES = 8
# So viele Zeilen (geschätzt) zeichnet die Vorschau höchstens; acht Blätter haben etwa 350
PREVIEW_LINES = 700
# Zum Zeichnen liegen alle Bilder entpackt im Speicher (4 Bytes je Bildpunkt, also gut 300 MB);
# das reicht für 35 und mehr Bildschirmfotos (der Browser verkleinert sie auf 2000 Pixel)
PIXELS_MAX = 80_000_000
# Eine Datei nach der anderen, damit der Speicher des Containers reicht; weitere warten kurz
_TURN = RLock()
WAIT_SECONDS = 30


class ExportBusyError(Exception):
    """Gerade entstehen schon andere Dateien."""


class ExportFailedError(Exception):
    """Die Datei ließ sich nicht erzeugen."""


@contextmanager
def turn() -> Iterator[None]:
    """Der Platz für eine Datei. Wer auch das Aufbereiten (`build`) oder Word erzeugt, nimmt ihn
    dafür schon vorher; im selben Thread darf er mehrfach genommen werden."""
    if not _TURN.acquire(timeout=WAIT_SECONDS):
        raise ExportBusyError("Gerade entstehen mehrere Dateien. Versuch es gleich noch einmal.")
    try:
        yield
    finally:
        _TURN.release()


# Teile einer PNG-Datei, die das Bild ausmachen. Farbprofile und Texte bleiben weg: Sie können
# gepackt sein und beim Entpacken riesig werden.
PNG_PARTS = (b"IHDR", b"PLTE", b"tRNS", b"IDAT", b"IEND")


def plain_png(data: bytes) -> bytes:
    """PNG nur mit den nötigen Teilen; eine beschädigte Datei endet dort, wo sie abbricht."""
    result, at = [data[:8]], 8
    while at + 12 <= len(data):
        end = at + 12 + int.from_bytes(data[at : at + 4])
        if data[at + 4 : at + 8] in PNG_PARTS:
            result.append(data[at:end])
        at = end
    return b"".join(result)


def _lines(block: dict[str, Any]) -> int:
    """Grob geschätzte Höhe eines Blocks in Zeilen."""
    kind = block["t"]
    if kind == "code":
        return 1 + int(block["x"].count("\n")) + len(block["x"]) // 90
    if kind == "image":
        return 12
    if kind == "live":
        return 2 + (_lines(block["table"]) if block["table"] else 0)
    children = [block, *(block.get("items") or []), *(block.get("cells") or [])]
    inner = sum(_lines(b) for child in children for b in child.get("blocks") or [])
    text = sum(len(run.get("x", "")) for run in block.get("runs") or [])
    # Zellen stehen nebeneinander, Einträge untereinander
    return 1 + text // 90 + (inner // max(block["columns"], 1) if kind == "table" else inner)


def _beginning(document: ExportDocument) -> tuple[list[dict[str, Any]], list[str]]:
    """Anfang des Dokuments für die Vorschau und die Titel der Seiten, die nicht mehr zu sehen
    sind. Ohne das würden für acht Blätter alle gezeichnet."""
    left = PREVIEW_LINES
    pages: list[dict[str, Any]] = []
    for index, page in enumerate(document.pages):
        if left <= 0:
            return pages, [entry["title"] for entry in document.pages[index:]]
        blocks: list[dict[str, Any]] = []
        for block in page["blocks"]:
            if left <= 0:
                break
            if block["t"] == "code":
                block = {**block, "x": "\n".join(block["x"].split("\n")[:left])[: left * 90]}
            blocks.append(block)
            left -= _lines(block)
        if len(blocks) < len(page["blocks"]):
            # Sprungziele, die nicht mehr da sind, kennt das PDF nicht
            blocks = [{**b, "items": []} if b["t"] == "toc" else b for b in blocks]
        pages.append({**page, "blocks": blocks})
        left -= 5
    return pages, []


def _with_files(value: Any, files: dict[str, str]) -> Any:
    """Blöcke mit dem Dateinamen je Bild (`key` → `file`)."""
    if isinstance(value, dict):
        result = {name: _with_files(child, files) for name, child in value.items()}
        if value.get("t") == "image":
            result["file"] = files.get(value["key"])
        return result
    if isinstance(value, list):
        return [_with_files(child, files) for child in value]
    return value


def _run(document: ExportDocument, brand: MailBrand, form: str, folder: Path) -> bool:
    """Zeichnet in den Ordner; wahr, wenn die Vorschau nur den Anfang zeigt."""
    if sum(picture.width * picture.height for picture in document.pictures.values()) > PIXELS_MAX:
        raise ExportTooLargeError(
            "Für ein PDF sind das zu viele oder zu große Bilder. Nimm weniger Seiten oder "
            "die Word-Datei."
        )
    files: dict[str, str] = {}
    for index, (key, picture) in enumerate(document.pictures.items(), start=1):
        files[key] = f"bild-{index}.{SUFFIXES[picture.content_type]}"
        png = picture.content_type == "image/png"
        (folder / files[key]).write_bytes(plain_png(picture.data) if png else picture.data)
    if brand.logo_png:
        (folder / "bild-logo.png").write_bytes(plain_png(brand.logo_png))
    pages, more = (document.pages, []) if form == "pdf" else _beginning(document)
    data = {
        "title": document.title,
        "brand": brand.name,
        "accent": brand.accent,
        "logo": "bild-logo.png" if brand.logo_png else None,
        "pages": _with_files(pages, files),
        "more": more,
    }
    (folder / "daten.json").write_text(json.dumps(data), encoding="utf-8")
    shutil.copy(HERE / "vorlage.typ", folder / "vorlage.typ")
    try:
        # Feste Argumente, keine Shell; leere Umgebung, damit keine Zugangsdaten hineinkommen
        done = subprocess.run(  # noqa: S603
            [sys.executable, "-I", str(HERE / "render.py"), str(folder), form],
            env={},
            cwd=folder,
            capture_output=True,
            timeout=TIMEOUT_SECONDS if form == "pdf" else PREVIEW_SECONDS,
            check=False,
        )
    except subprocess.TimeoutExpired as error:
        raise ExportTooLargeError(
            "Das dauert zu lange. Nimm weniger Seiten oder teile lange Tabellen auf."
        ) from error
    if done.returncode != 0:
        # Nur die letzte Zeile (Art des Fehlers); der Inhalt der Seite gehört nicht ins Log
        lines = done.stderr.decode(errors="replace").strip().splitlines()
        log.error(
            "PDF ließ sich nicht erzeugen (Code %s, %s)",
            done.returncode,
            lines[-1].split(":")[0][:80] if lines else "ohne Meldung",
        )
        if done.returncode < 0:
            # Abgebrochen, weil Speicher oder Rechenzeit nicht reichten (Grenzen in render.py)
            raise ExportTooLargeError(
                "Für ein PDF ist das zu viel auf einmal. Nimm weniger Seiten oder die Word-Datei."
            )
        raise ExportFailedError(
            "Das PDF ließ sich nicht erzeugen. Nimm die Word-Datei oder weniger Seiten."
        )
    return bool(more) or sum(len(p["blocks"]) for p in pages) < sum(
        len(p["blocks"]) for p in document.pages
    )


def to_pdf(document: ExportDocument, brand: MailBrand, max_bytes: int = PDF_BYTES_MAX) -> bytes:
    """PDF als Bytes. Braucht keine Datenbank und keine angemeldete Person; der Aufrufer gibt die
    Datenbankverbindung vorher zurück. Zu groß oder zu langsam: ExportTooLargeError."""
    with turn(), tempfile.TemporaryDirectory(prefix=PREFIX) as name:
        _run(document, brand, "pdf", Path(name))
        pdf = (Path(name) / "seite.pdf").read_bytes()
    if len(pdf) > max_bytes:
        raise ExportTooLargeError(
            f"Das PDF ist größer als {max_bytes // (1024 * 1024)} MB. Nimm weniger Seiten oder "
            "kleinere Bilder."
        )
    return pdf


def to_preview(document: ExportDocument, brand: MailBrand) -> tuple[list[bytes], int | None]:
    """Die ersten Blätter als PNG für das Fenster „Exportieren“ und die Zahl aller Blätter; `None`,
    wenn das Dokument zu lang ist, um es dafür ganz zu zeichnen."""
    with turn(), tempfile.TemporaryDirectory(prefix=PREFIX) as name:
        cut = _run(document, brand, "png", Path(name))
        sheets = sorted(Path(name).glob("seite-*.png"))
        return [path.read_bytes() for path in sheets[:PREVIEW_PAGES]], None if cut else len(sheets)
