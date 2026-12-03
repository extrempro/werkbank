"""Abgleich der Stellen mit der Personalliste (Excel).

Die Liste ist der Ausgangspunkt: je Zeile eine Person (oder eine unbesetzte Stelle) mit
Bezeichnung der Kostenstelle, Vorname, Vorsatzwort, Nachname und Beschäftigungsgruppe. Ablauf
ohne gespeicherte Datei: 1. lesen (Blätter, Spalten, Zeilen gehen an den Browser), 2. Vorschau
(was passiert), 3. übernehmen. Eindeutiges wird direkt übernommen; was eine Entscheidung braucht,
wird ein Vorgang (`cases.py`). Personen werden über Vorname und Nachname als einzelne Felder in
Entra gesucht.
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
ROLES = ("cost_center", "given_name", "name_prefix", "surname", "staff_group", "ignore")
SUM_WORDS = ("summe", "gesamt", "anzahl", "total")
# Vorsatzwörter, die in Entra mal vor dem Nachnamen stehen und mal fehlen
PARTICLES = {
    "von",
    "vom",
    "van",
    "de",
    "der",
    "den",
    "di",
    "da",
    "du",
    "le",
    "la",
    "ter",
    "ten",
    "zu",
    "zum",
    "zur",
    "op",
    "el",
    "al",
}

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


def suggest_role(header: str) -> str:
    text = normalize(header)
    words = set(text.split())
    if not text or any(word in text for word in SUM_WORDS):
        return "ignore"
    if "kostenstelle" in text or "kst" in words:
        return "cost_center"
    if "vorname" in text:
        return "given_name"
    if "vorsatz" in text or "namenszusatz" in text:
        return "name_prefix"
    if "nachname" in text or "familienname" in text or text == "name":
        return "surname"
    if "beschaeftigungs" in text.replace(" ", "") or text in ("stelle", "position", "funktion"):
        return "staff_group"
    return "ignore"


def suggest_roles(headers: list[str]) -> list[str]:
    """Vorschläge für alle Spalten; jede Rolle nur einmal (die erste passende Spalte)."""
    roles: list[str] = []
    used: set[str] = set()
    for header in headers:
        role = suggest_role(header)
        if role != "ignore" and role in used:
            role = "ignore"
        used.add(role)
        roles.append(role)
    return roles


@dataclass
class ImportRow:
    """Eine Zeile der Personalliste nach der Zuordnung der Spalten."""

    sheet: str
    line: int
    cost_center: str = ""
    given_name: str = ""
    name_prefix: str = ""
    surname: str = ""
    staff_group: str = ""

    @property
    def name(self) -> str:
        return " ".join(part for part in (self.given_name, self.name_prefix, self.surname) if part)


def map_rows(sheet: str, roles: list[str], rows: list[list[str]]) -> list[ImportRow]:
    """Wendet die Rollen der Spalten an; leere Zeilen und Summenzeilen fallen weg."""
    result: list[ImportRow] = []
    for index, values in enumerate(rows):
        item = ImportRow(sheet=sheet, line=index + 1)
        for col, role in enumerate(roles):
            value = values[col] if col < len(values) else ""
            if not value or role == "ignore" or role not in ROLES:
                continue
            current = getattr(item, role)
            setattr(item, role, f"{current} {value}".strip() if current else value)
        if not (item.cost_center or item.name or item.staff_group):
            continue
        if any(word in normalize(item.cost_center).split() for word in SUM_WORDS):
            continue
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


def _without_particles(surname: str) -> str:
    """„von der Muster“ → „muster“ (für den Vergleich mit und ohne Vorsatzwort)."""
    words = surname.split()
    while len(words) > 1 and words[0] in PARTICLES:
        words = words[1:]
    return " ".join(words)


class PeopleIndex:
    """Personen aus Entra, nach normalisiertem Vornamen und Nachnamen (je einzeln)."""

    def __init__(self, members: list[Member]) -> None:
        self.members = members
        # (Vorname, Nachname ohne Vorsatzwort) → Personen
        self.by_names: dict[tuple[str, str], list[Member]] = defaultdict(list)
        self.by_surname: dict[str, list[Member]] = defaultdict(list)
        for member in members:
            given = normalize(member.given_name)
            surname = _without_particles(normalize(member.surname))
            if not given or not surname:
                continue
            self.by_names[(given, surname)].append(member)
            self.by_surname[surname].append(member)

    @staticmethod
    def _candidate(member: Member) -> Candidate:
        return Candidate(member.oid, member.name, member.upn, member.enabled)

    def match(self, given_name: str, surname: str, name_prefix: str = "") -> PersonMatch:
        given = normalize(given_name)
        last = _without_particles(normalize(f"{name_prefix} {surname}"))
        if not given and not last:
            return PersonMatch(MATCH_EMPTY)
        if not given or not last:
            return PersonMatch(MATCH_NONE)
        exact = {member.oid: member for member in self.by_names.get((given, last), [])}
        if len(exact) == 1:
            member = next(iter(exact.values()))
            return PersonMatch(
                MATCH_UNIQUE if member.enabled else MATCH_DISABLED, self._candidate(member)
            )
        if len(exact) > 1:
            return PersonMatch(
                MATCH_AMBIGUOUS, candidates=[self._candidate(m) for m in exact.values()]
            )
        similar: dict[str, tuple[float, Member]] = {}
        first = given.split()[0]
        # Gleicher Nachname, Vorname ähnlich (z. B. nur der erste von zwei Vornamen)
        for member in self.by_surname.get(last, []):
            other = normalize(member.given_name)
            ratio = difflib.SequenceMatcher(None, given, other).ratio()
            if other.split()[:1] == [first] or ratio >= 0.75:
                similar[member.oid] = (max(ratio, 0.85), member)
        if not similar:
            # Tippfehler im Nachnamen: gleicher oder ähnlicher Vorname, Nachname ähnlich
            for (other_given, other_last), members in self.by_names.items():
                if other_given.split()[:1] != [first] and (
                    difflib.SequenceMatcher(None, given, other_given).ratio() < 0.8
                ):
                    continue
                ratio = difflib.SequenceMatcher(None, last, other_last).ratio()
                if ratio >= 0.8:
                    for member in members:
                        similar[member.oid] = (ratio, member)
        if similar:
            ranked = sorted(similar.values(), key=lambda item: -item[0])[:5]
            return PersonMatch(MATCH_SIMILAR, candidates=[self._candidate(m) for _, m in ranked])
        return PersonMatch(MATCH_NONE)
