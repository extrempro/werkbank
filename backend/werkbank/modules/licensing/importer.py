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
    # Warum die Person vorgeschlagen wird (leer bei eindeutigem Namen)
    reason: str = ""


@dataclass
class PersonMatch:
    category: str
    person: Candidate | None = None
    candidates: list[Candidate] = field(default_factory=list)


# Gründe für einen Vorschlag (stehen in der Oberfläche beim Treffer)
REASON_LINKED = "gemerkte Zuordnung"
REASON_GIVEN = "Vorname ähnlich"
REASON_SHORT = "Kurzform des Vornamens"
REASON_DOUBLE = "Doppelname"
REASON_SWAPPED = "Vor- und Nachname vertauscht"
REASON_MAIL = "über die Mailadresse"
REASON_UPN = "über den Anmeldenamen"
REASON_SURNAME = "Nachname ähnlich"
REASON_DISPLAY = "über den Anzeigenamen"
SIMILAR_MAX = 5
# Kürzester Teil vor dem @, der als Name zählt (sonst zu viele Zufallstreffer)
LOCAL_MIN = 4


def _without_particles(surname: str) -> str:
    """„von der Muster“ → „muster“ (für den Vergleich mit und ohne Vorsatzwort)."""
    words = surname.split()
    while len(words) > 1 and words[0] in PARTICLES:
        words = words[1:]
    return " ".join(words)


def name_key(name: str) -> str:
    """Schlüssel eines Namens aus der Liste für gemerkte Zuordnungen (ohne Vorsatzwörter)."""
    return " ".join(word for word in normalize(name).split() if word not in PARTICLES)[:200]


def _short_form(one: str, other: str) -> bool:
    """„alex“ und „alexander“: einer beginnt mit dem anderen (mindestens drei Buchstaben)."""
    if one == other or min(len(one), len(other)) < 3:
        return False
    return one.startswith(other) or other.startswith(one)


def _given_fits(given: str, other: str) -> bool:
    """Vorname passt: gleicher erster Vorname oder Kurzform davon."""
    first = given.split()[:1]
    other_first = other.split()[:1]
    if not first or not other_first:
        return False
    return first == other_first or _short_form(first[0], other_first[0])


def _local(address: str) -> str:
    """Teil vor dem @ ohne Trennzeichen und Ziffern („max.muster2@…“ → „maxmuster“)."""
    local = address.split("@", 1)[0] if "@" in address else ""
    return re.sub(r"\d+", "", "".join(normalize(local).split()))


class PeopleIndex:
    """Personen aus Entra für den Abgleich mit der Personalliste.

    Verglichen werden Vorname und Nachname als einzelne Felder; eindeutig ist nur ein gleicher
    Name oder eine gemerkte Zuordnung. Weitere Merkmale (Kurzform, Doppelname, vertauscht,
    Mailadresse und Anmeldename, Tippfehler, Anzeigename) liefern nur Vorschläge mit Grund.
    """

    def __init__(self, members: list[Member], links: dict[str, str] | None = None) -> None:
        self.members = members
        self.by_oid = {member.oid.lower(): member for member in members}
        # Gemerkte Zuordnungen: Schlüssel des Namens → Objekt-ID
        self.links = {key: oid.lower() for key, oid in (links or {}).items()}
        # (Vorname, Nachname ohne Vorsatzwort) → Personen
        self.by_names: dict[tuple[str, str], list[Member]] = defaultdict(list)
        self.by_surname: dict[str, list[Member]] = defaultdict(list)
        # Jedes Wort des Nachnamens (Doppelnamen)
        self.by_surname_word: dict[str, list[Member]] = defaultdict(list)
        # Teil vor dem @ von Mail und Anmeldename → (Person, Grund)
        self.by_local: dict[str, list[tuple[Member, str]]] = defaultdict(list)
        for member in members:
            given = normalize(member.given_name)
            surname = _without_particles(normalize(member.surname))
            for address, reason in ((member.mail, REASON_MAIL), (member.upn, REASON_UPN)):
                local = _local(address)
                if len(local) >= LOCAL_MIN:
                    self.by_local[local].append((member, reason))
            if not given or not surname:
                continue
            self.by_names[(given, surname)].append(member)
            self.by_surname[surname].append(member)
            for word in set(surname.split()):
                if word not in PARTICLES:
                    self.by_surname_word[word].append(member)

    @staticmethod
    def _candidate(member: Member, reason: str = "") -> Candidate:
        return Candidate(member.oid, member.name, member.upn, member.enabled, reason)

    def match(self, given_name: str, surname: str, name_prefix: str = "") -> PersonMatch:
        given = normalize(given_name)
        last = _without_particles(normalize(f"{name_prefix} {surname}"))
        if not given and not last:
            return PersonMatch(MATCH_EMPTY)
        if not given or not last:
            return PersonMatch(MATCH_NONE)
        linked = self.by_oid.get(self.links.get(name_key(f"{given} {last}"), ""))
        if linked is not None:
            return PersonMatch(
                MATCH_UNIQUE if linked.enabled else MATCH_DISABLED,
                self._candidate(linked, REASON_LINKED),
            )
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
        similar = self._similar(given, last)
        if similar:
            ranked = sorted(similar.values(), key=lambda item: -item[0])[:SIMILAR_MAX]
            return PersonMatch(
                MATCH_SIMILAR,
                candidates=[self._candidate(member, reason) for _, member, reason in ranked],
            )
        return PersonMatch(MATCH_NONE)

    def _similar(self, given: str, last: str) -> dict[str, tuple[float, Member, str]]:
        found: dict[str, tuple[float, Member, str]] = {}

        def add(member: Member, score: float, reason: str) -> None:
            if member.oid not in found or found[member.oid][0] < score:
                found[member.oid] = (score, member, reason)

        first = given.split()[0]
        # Gleicher Nachname, Vorname ähnlich (z. B. nur der erste von zwei Vornamen) oder Kurzform
        for member in self.by_surname.get(last, []):
            other = normalize(member.given_name)
            other_first = other.split()[0]
            ratio = difflib.SequenceMatcher(None, given, other).ratio()
            if other_first == first:
                add(member, 0.92, REASON_GIVEN)
            elif _short_form(first, other_first):
                add(member, 0.9, REASON_SHORT)
            elif ratio >= 0.75:
                add(member, max(ratio, 0.85), REASON_GIVEN)
        # Doppelname: ein Teil des Nachnamens stimmt, der Vorname passt
        for word in set(last.split()):
            for member in self.by_surname_word.get(word, []):
                other_last = _without_particles(normalize(member.surname))
                if other_last != last and _given_fits(given, normalize(member.given_name)):
                    add(member, 0.88, REASON_DOUBLE)
        # Vor- und Nachname vertauscht
        for member in self.by_names.get((last, given), []):
            add(member, 0.86, REASON_SWAPPED)
        # Mailadresse oder Anmeldename: vorname.nachname, v.nachname, nachname.vorname
        compact_last = "".join(last.split())
        compact_given = "".join(given.split())
        for local in {
            first + compact_last,
            compact_given + compact_last,
            first[0] + compact_last,
            compact_last + first,
        }:
            if len(local) < LOCAL_MIN:
                continue
            for member, reason in self.by_local.get(local, []):
                add(member, 0.84 if reason == REASON_MAIL else 0.83, reason)
        if found:
            return found
        # Tippfehler im Nachnamen: gleicher oder ähnlicher Vorname, Nachname ähnlich
        for (other_given, other_last), members in self.by_names.items():
            if other_given.split()[:1] != [first] and (
                difflib.SequenceMatcher(None, given, other_given).ratio() < 0.8
            ):
                continue
            ratio = difflib.SequenceMatcher(None, last, other_last).ratio()
            if ratio >= 0.8:
                for member in members:
                    add(member, ratio, REASON_SURNAME)
        if found:
            return found
        # Zuletzt der Anzeigename: enthält den ersten Vornamen und den ganzen Nachnamen
        wanted = {first, *last.split()}
        for member in self.members:
            if wanted <= set(normalize(member.name).split()):
                add(member, 0.7, REASON_DISPLAY)
        return found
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
