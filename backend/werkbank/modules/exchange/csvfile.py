"""CSV lesen und schreiben, einzeln oder mehrere als ZIP, mit Schutz gegen präparierte Dateien.

Geschrieben wird so, wie Excel es auf Deutsch erwartet: Semikolon, UTF-8 mit Kennung am Anfang.
Gelesen wird großzügiger, weil Excel beim Speichern Zeichensatz und Trennzeichen ändern kann.
"""

import csv
import io
import re
import zipfile
import zlib
from collections.abc import Iterable
from dataclasses import dataclass, field

from werkbank.core.hidden_chars import strip_direction

FILES_MAX = 30
FILE_MAX_BYTES = 5 * 1024 * 1024
TOTAL_MAX_BYTES = 10 * 1024 * 1024
ROWS_MAX = 20_000
COLUMNS_MAX = 100
CELL_MAX = 5000
COMPRESSION = (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
# Was eine Tabellenkalkulation als Formel ausführen könnte. Ein einzelnes Zeichen („@“ als Name
# eines DNS-Eintrags) ist keine Formel
FORMULA = re.compile(r"'*(?:[=+\-@].|[\t\r])", re.DOTALL)


class CsvError(ValueError):
    """Die Datei lässt sich nicht lesen; der Text ist für die Person bestimmt."""


def protect(value: str) -> str:
    """Hochkomma davor, damit kein Wert als Formel startet; `unprotect` nimmt es wieder weg."""
    return f"'{value}" if FORMULA.match(value) else value


def unprotect(value: str) -> str:
    return value[1:] if value.startswith("'") and FORMULA.match(value) else value


def write_csv(rows: Iterable[Iterable[str]]) -> bytes:
    out = io.StringIO()
    writer = csv.writer(out, delimiter=";", lineterminator="\r\n")
    writer.writerows([protect(value) for value in row] for row in rows)
    return out.getvalue().encode("utf-8-sig")


def write_zip(files: dict[str, bytes]) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    return out.getvalue()


@dataclass
class CsvFile:
    """Kopfzeile und Zeilen einer Datei; `rows` mit der Zeilennummer, an der sie beginnen."""

    name: str
    header: list[str]
    rows: list[tuple[int, list[str]]] = field(default_factory=list)
    # Aus NetBox übersetzt (netbox.py): Name der Liste dort, Hinweise, Zeilen mit Grund, warum
    # sie nicht gehen, und was an der ganzen Datei fehlt
    origin: str = ""
    notes: list[str] = field(default_factory=list)
    problems: dict[int, str] = field(default_factory=dict)
    # Zeile → Nummer des Racks oder Geräts in NetBox
    numbers: dict[int, int] = field(default_factory=dict)
    # Zeile → Hinweis, falls daraus ein neuer Eintrag würde
    doubts: dict[int, str] = field(default_factory=dict)
    error: str = ""


def _decode(data: bytes) -> str:
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        encodings = ["utf-16"]
    else:
        # Ohne Kennung und ohne gültiges UTF-8 kommt die Datei aus einem Excel unter Windows
        encodings = ["utf-8-sig", "cp1252"]
    for encoding in encodings:
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise CsvError("Den Zeichensatz der Datei erkennt die Werkbank nicht. Speichere sie als UTF-8.")


def _delimiter(line: str) -> str:
    return max(";,\t", key=line.count)


def read_csv(name: str, data: bytes) -> CsvFile:
    if len(data) > FILE_MAX_BYTES:
        raise CsvError(f"Die Datei ist größer als {FILE_MAX_BYTES // (1024 * 1024)} MB.")
    text = strip_direction(_decode(data))
    if "\x00" in text:
        raise CsvError("Das ist keine CSV-Datei.")
    skipped = 0
    first = text.split("\n", 1)[0].strip()
    if first.lower().startswith("sep="):
        # Von Excel: nennt nur das Trennzeichen
        text = text.split("\n", 1)[1] if "\n" in text else ""
        skipped, first = 1, text.split("\n", 1)[0]
    reader = csv.reader(io.StringIO(text, newline=""), delimiter=_delimiter(first), strict=False)
    header: list[str] | None = None
    out = CsvFile(name=name, header=[])
    line = skipped + 1
    try:
        for row in reader:
            start, line = line, skipped + reader.line_num + 1
            if len(row) > COLUMNS_MAX:
                raise CsvError(f"Zeile {start} hat mehr als {COLUMNS_MAX} Spalten.")
            cells = [unprotect(cell).strip() for cell in row]
            if not any(cells):
                continue
            if any(len(cell) > CELL_MAX for cell in cells):
                raise CsvError(f"In Zeile {start} ist ein Wert länger als {CELL_MAX} Zeichen.")
            if header is None:
                header = out.header = cells
                continue
            out.rows.append((start, cells))
            if len(out.rows) > ROWS_MAX:
                raise CsvError(f"Die Datei hat mehr als {ROWS_MAX} Zeilen. Teil sie auf.")
    except csv.Error:
        raise CsvError(f"Zeile {line} lässt sich nicht lesen.") from None
    if header is None:
        raise CsvError("Die Datei ist leer.")
    return out


def _unzip(data: bytes) -> list[tuple[str, bytes]]:
    """CSV-Dateien aus einem Archiv; anderes darin zählt nicht."""
    out: list[tuple[str, bytes]] = []
    total = 0
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            entries = [
                info
                for info in archive.infolist()
                if info.filename.lower().endswith(".csv")
                and not info.filename.startswith("__MACOSX/")
            ]
            if len(entries) > FILES_MAX:
                raise CsvError(f"Im ZIP sind mehr als {FILES_MAX} CSV-Dateien.")
            if any(info.compress_type not in COMPRESSION for info in entries):
                raise CsvError("Das ZIP ist auf eine Art gepackt, die die Werkbank nicht liest.")
            for info in entries:
                # Die Größe im Verzeichnis kann falsch sein, darum zählt, was wirklich ankommt
                with archive.open(info) as handle:
                    content = handle.read(FILE_MAX_BYTES + 1)
                total += len(content)
                if len(content) > FILE_MAX_BYTES or total > TOTAL_MAX_BYTES:
                    raise CsvError("Die Dateien im ZIP sind zu groß.")
                out.append((info.filename.rsplit("/", 1)[-1], content))
    except (zipfile.BadZipFile, zlib.error, RuntimeError, NotImplementedError, EOFError) as exc:
        raise CsvError("Das ZIP lässt sich nicht öffnen.") from exc
    if not out:
        raise CsvError("Im ZIP ist keine CSV-Datei.")
    return out


def unpack(name: str, data: bytes) -> list[tuple[str, bytes]]:
    """Eine Datei, wie sie hochgeladen wurde: eine CSV oder ein ZIP mit mehreren."""
    if data.startswith(b"PK\x03\x04"):
        if name.lower().endswith((".xlsx", ".xlsm")):
            raise CsvError("Das ist eine Excel-Datei. Speichere sie als CSV.")
        return _unzip(data)
    return [(name, data)]
