"""Import der Stellen aus einer Excel-Datei (bisherige Lizenzliste).

Ablauf ohne gespeicherte Datei: 1. lesen (Blätter, Spalten, Zeilen gehen an den Browser),
2. prüfen (Spalten zugeordnet, Personen mit Entra abgeglichen, Dubletten und schon vorhandene
Stellen erkannt), 3. übernehmen (die Entscheidungen je Zeile). Personen werden über Vor- und
Nachname aus Entra gefunden, nicht über den Anzeigenamen.
"""

import difflib
import re
import unicodedata
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date

from werkbank.modules.budget.xlsx_read import Sheet
from werkbank.modules.licensing.entra import Member

HEADER_SCAN_ROWS = 15
ROWS_MAX = 3000
CELL_MAX = 200

# Rollen einer Spalte
ROLES = (
    "title",
    "staff_group",
    "cost_center",
    "department",
    "group_label",
    "group_mark",
    "name",
    "license",
    "license_mark",
    "ignore",
)
TEXT_FIELDS = ("title", "staff_group", "cost_center", "department", "group_label")
SUM_WORDS = ("summe", "gesamt", "anzahl", "total")
# Trennzeichen zwischen mehreren Lizenzwerten in einer Zelle
LICENSE_SPLIT = re.compile(r"\s*(?:[,;+\n]|\bund\b)\s*", re.IGNORECASE)

# Ergebnis des Personenabgleichs
MATCH_UNIQUE = "eindeutig"
MATCH_AMBIGUOUS = "mehrdeutig"
MATCH_SIMILAR = "aehnlich"
MATCH_DISABLED = "deaktiviert"
MATCH_NONE = "nicht_gefunden"
MATCH_EMPTY = "ohne_namen"


def normalize(value: str) -> str:
    """Für Vergleiche: klein, Umlaute ausgeschrieben, ohne Akzente, Bindestriche als Leerzeichen."""
    text = value.strip().lower()
    for source, target in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        text = text.replace(source, target)
    text = "".join(
        char for char in unicodedata.normalize("NFKD", text) if not unicodedata.combining(char)
    )
    text = re.sub(r"[-_.,;/()]+", " ", text)
    return " ".join(text.split())


def cell_text(value: object) -> str:
    """Zellwert als Text (ganze Zahlen ohne Nachkommastellen)."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "ja" if value else ""
    if isinstance(value, float):
        return str(int(value)) if value.is_integer() else str(value)
    if isinstance(value, date):
        return value.isoformat()
    return " ".join(str(value).split())[:CELL_MAX]


@dataclass
class Table:
    name: str
    headers: list[str]
    rows: list[list[str]]


def _value(sheet: Sheet, row: int, col: int) -> str:
    cell = sheet.get((row, col))
    return cell_text(cell.value) if cell is not None else ""


def sheet_table(name: str, sheet: Sheet) -> Table | None:
    """Kopfzeile (erste Zeile mit mindestens zwei Texten) und die Zeilen darunter."""
    if not sheet:
        return None
    max_row = max(row for row, _ in sheet)
    max_col = max(col for _, col in sheet)
    header_row = None
    for row in range(1, min(max_row, HEADER_SCAN_ROWS) + 1):
        texts = [
            cell
            for col in range(1, max_col + 1)
            if (cell := sheet.get((row, col))) is not None
            and isinstance(cell.value, str)
            and cell.value.strip()
        ]
        if len(texts) >= 2:
            header_row = row
            break
    if header_row is None:
        return None
    headers = [
        cell_text(getattr(sheet.get((header_row, col)), "value", None))
        for col in range(1, max_col + 1)
    ]
    while headers and not headers[-1]:
        headers.pop()
    width = len(headers)
    rows: list[list[str]] = []
    for row in range(header_row + 1, max_row + 1):
        values = [
            cell_text(getattr(sheet.get((row, col)), "value", None)) for col in range(1, width + 1)
        ]
        if any(values):
            rows.append(values)
        if len(rows) >= ROWS_MAX:
            break
    return Table(name=name[:120], headers=headers, rows=rows)


def suggest_role(header: str, package_names: list[str]) -> str:
    text = normalize(header)
    if not text:
        return "ignore"
    if any(word in text for word in SUM_WORDS):
        return "ignore"
    if "kostenstelle" in text:
        return "cost_center"
    if "abteilung" in text:
        return "department"
    if "position" in text or text in ("stelle", "stellenbezeichnung", "funktion"):
        return "title"
    if "beschaeftigungsgruppe" in text.replace(" ", ""):
        return "staff_group"
    if "name" in text:
        return "name"
    if "lizenz" in text:
        return "license"
    if re.fullmatch(r"gruppe \d+", text):
        return "group_mark"
    if text == "gruppe":
        return "group_label"
    short = {normalize(name) for name in package_names}
    if text in short or re.fullmatch(r"[ef]\d", text):
        return "license_mark"
    return "ignore"


def suggest_roles(headers: list[str], package_names: list[str]) -> list[str]:
    """Vorschläge für alle Spalten: rechts einer Lücke (leere Überschrift) steht meist eine
    eigene Tabelle (z. B. Zählung), gleiche Überschriften zählen nur beim ersten Mal, und gibt
    es schon eine Spalte „Stelle“, wird „Beschäftigungsgruppe / Position“ zur Gruppe."""
    roles: list[str] = []
    seen: set[str] = set()
    gap = False
    for header in headers:
        key = normalize(header)
        if not key:
            gap = True
            roles.append("ignore")
            continue
        role = "ignore" if gap or key in seen else suggest_role(header, package_names)
        seen.add(key)
        roles.append(role)
    titles = [index for index, role in enumerate(roles) if role == "title"]
    for index in titles[1:]:
        if "beschaeftigungsgruppe" in normalize(headers[index]).replace(" ", ""):
            roles[index] = "staff_group"
    if len(titles) > 1 and "beschaeftigungsgruppe" in normalize(headers[titles[0]]).replace(
        " ", ""
    ):
        roles[titles[0]] = "staff_group"
    return roles


@dataclass
class ImportRow:
    """Eine Zeile nach der Zuordnung der Spalten."""

    sheet: str
    line: int
    title: str = ""
    staff_group: str = ""
    cost_center: str = ""
    department: str = ""
    group_label: str = ""
    name: str = ""
    # Werte der Lizenzspalten, z. B. ["E3", "P2"]; „license“ ist sie als Text („E3, P2“)
    licenses: list[str] = field(default_factory=list)
    license: str = ""


def map_rows(
    sheet: str, roles: list[str], rows: list[list[str]], headers: list[str]
) -> list[ImportRow]:
    """Wendet die Rollen der Spalten an; Zeilen ohne Stelle und ohne Name fallen weg."""
    result: list[ImportRow] = []
    for index, values in enumerate(rows):
        item = ImportRow(sheet=sheet, line=index + 1)
        marks: list[str] = []
        licenses: list[str] = []
        for col, role in enumerate(roles):
            value = values[col] if col < len(values) else ""
            if not value or role == "ignore":
                continue
            header = headers[col] if col < len(headers) else ""
            if role == "group_label" and value.isdigit():
                # Nur eine Zahl in der Spalte „Gruppe“: „Gruppe 1“
                value = f"{header or 'Gruppe'} {value}".strip()
            if role in TEXT_FIELDS:
                current = getattr(item, role)
                setattr(item, role, f"{current} {value}".strip() if current else value)
            elif role == "name":
                item.name = f"{item.name} {value}".strip() if item.name else value
            elif role == "license":
                # Mehrere Werte in einer Zelle, z. B. „E3, P2“ oder „E3 + P2“
                licenses.extend(part.strip() for part in LICENSE_SPLIT.split(value))
            elif role == "license_mark":
                licenses.append(header)
            elif role == "group_mark":
                marks.append(header)
        if marks and not item.group_label:
            item.group_label = ", ".join(marks)
        unique = list(dict.fromkeys(value for value in licenses if value))
        if unique:
            item.licenses = unique
            item.license = ", ".join(unique)
        if not item.title and not item.name:
            continue
        if any(word in normalize(item.title) for word in SUM_WORDS):
            continue
        if not item.title:
            item.title = "Ohne Bezeichnung"
        result.append(item)
    return result


# --- Personen ---------------------------------------------------------------------------------


@dataclass
class Candidate:
    oid: str
    name: str
    upn: str
    enabled: bool


@dataclass
class PersonMatch:
    category: str
    person: Candidate | None = None
    candidates: list[Candidate] = field(default_factory=list)


class PeopleIndex:
    """Personen aus Entra, nach normalisiertem „Vorname Nachname“ und „Nachname Vorname“."""

    def __init__(self, members: list[Member]) -> None:
        self.by_key: dict[str, list[Member]] = defaultdict(list)
        self.by_surname: dict[str, list[Member]] = defaultdict(list)
        self.members = members
        for member in members:
            given, surname = normalize(member.given_name), normalize(member.surname)
            if not given or not surname:
                continue
            self.by_key[f"{given} {surname}"].append(member)
            self.by_key[f"{surname} {given}"].append(member)
            self.by_surname[surname].append(member)

    @staticmethod
    def _candidate(member: Member) -> Candidate:
        return Candidate(member.oid, member.name, member.upn, member.enabled)

    def match(self, name: str) -> PersonMatch:
        text = normalize(name)
        if not text:
            return PersonMatch(MATCH_EMPTY)
        exact = {member.oid: member for member in self.by_key.get(text, [])}
        if len(exact) == 1:
            member = next(iter(exact.values()))
            return PersonMatch(
                MATCH_UNIQUE if member.enabled else MATCH_DISABLED, self._candidate(member)
            )
        if len(exact) > 1:
            return PersonMatch(
                MATCH_AMBIGUOUS, candidates=[self._candidate(m) for m in exact.values()]
            )
        tokens = text.split()
        similar: dict[str, tuple[float, Member]] = {}
        for token in tokens:
            for member in self.by_surname.get(token, []):
                full = f"{normalize(member.given_name)} {normalize(member.surname)}"
                ratio = difflib.SequenceMatcher(None, text, full).ratio()
                rest = [part for part in tokens if part != token]
                given = normalize(member.given_name)
                if rest and any(
                    given.startswith(part[:3]) or part.startswith(given[:3]) for part in rest
                ):
                    ratio = max(ratio, 0.85)
                if ratio >= 0.75:
                    similar[member.oid] = (ratio, member)
        if not similar:
            # Tippfehler im Nachnamen: ähnliche „Vorname Nachname“ über alle
            for key, members in self.by_key.items():
                ratio = difflib.SequenceMatcher(None, text, key).ratio()
                if ratio >= 0.88:
                    for member in members:
                        similar[member.oid] = (ratio, member)
        if similar:
            ranked = sorted(similar.values(), key=lambda item: -item[0])[:5]
            return PersonMatch(MATCH_SIMILAR, candidates=[self._candidate(m) for _, m in ranked])
        return PersonMatch(MATCH_NONE)


def package_for(value: str, packages: dict[int, str]) -> int | None:
    """Paket zu einem Wert aus der Lizenzspalte, wenn der Name eindeutig passt."""
    text = normalize(value)
    if not text:
        return None
    exact = [pid for pid, name in packages.items() if normalize(name) == text]
    if len(exact) == 1:
        return exact[0]
    starts = [pid for pid, name in packages.items() if normalize(name).startswith(text)]
    return starts[0] if len(starts) == 1 else None
