"""Zonendateien (BIND-Format) lesen und schreiben, reine Logik ohne Datenbank.

Gelesen wird, was eine übliche Zonendatei enthält: Kommentare mit „;“, $ORIGIN und $TTL,
Klammern über mehrere Zeilen, Zeichenketten in Anführungszeichen, leerer Name (wie die Zeile
davor), „@“, Klasse IN und TTL in beliebiger Reihenfolge vor dem Typ. $INCLUDE und $GENERATE
werden nicht ausgeführt, sondern als Fehler der Zeile gemeldet.
"""

import ipaddress
import re
from dataclasses import dataclass, field

# Typen, die die Werkbank führt; andere stehen als Fehler im Ergebnis
TYPES: tuple[str, ...] = (
    "A",
    "AAAA",
    "CAA",
    "CNAME",
    "DNAME",
    "DS",
    "HTTPS",
    "MX",
    "NS",
    "PTR",
    "SOA",
    "SPF",
    "SRV",
    "SSHFP",
    "SVCB",
    "TLSA",
    "TXT",
)
CLASSES = ("IN", "CH", "HS")
TTL_MAX = 2_147_483_647
# Name relativ zur Zone („@“, „www“, „_sip._tls“, „*.dev“); absolute Namen gehören nicht hinein
NAME_RE = re.compile(
    r"^(@|\*|(\*\.)?[A-Za-z0-9_][A-Za-z0-9_-]{0,62}(\.[A-Za-z0-9_][A-Za-z0-9_-]{0,62})*)$"
)
MAX_LINES = 20_000
TTL_RE = re.compile(
    r"(?:([0-9]{1,10})[wW])?(?:([0-9]{1,10})[dD])?(?:([0-9]{1,10})[hH])?"
    r"(?:([0-9]{1,10})[mM])?(?:([0-9]{1,10})[sS])?"
)
TTL_DIGITS = re.compile(r"[0-9]{1,10}")
MAX_RECORDS = 10_000


@dataclass(frozen=True)
class ParsedRecord:
    name: str
    type: str
    value: str
    ttl: int | None
    line: int


@dataclass
class ParseResult:
    records: list[ParsedRecord] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    origin: str | None = None
    default_ttl: int | None = None
    # Datei nicht ganz gelesen (zu viele Zeilen oder Einträge): Übernehmen gesperrt, sonst
    # würde „Ersetzen“ den ungelesenen Rest löschen
    incomplete: str | None = None


def _plain(value: str) -> bool:
    return all(char.isprintable() for char in value)


def valid_name(name: str) -> bool:
    return len(name) <= 253 and bool(NAME_RE.match(name))


def _presentation_problem(value: str) -> str | None:
    """Der Wert muss in einer Zonendatei genau so wieder gelesen werden: „;“, „(“ und „)“ nur
    in Anführungszeichen, Anführungszeichen geschlossen."""
    quoted = False
    escaped = False
    for char in value:
        if escaped:
            escaped = False
            continue
        if char == "\\":
            escaped = True
            continue
        if char == '"':
            quoted = not quoted
            continue
        if not quoted and char in ";()":
            return "„;“, „(“ und „)“ sind nur in Anführungszeichen erlaubt."
    if quoted or escaped:
        return "Anführungszeichen oder Rückstrich nicht abgeschlossen."
    return None


def _fields(value: str) -> list[str]:
    return value.split()


def valid_value(type_name: str, value: str) -> str | None:
    """Fehlertext oder None. Prüft Steuerzeichen, Länge, die Schreibweise in der Zonendatei,
    bei A/AAAA die Adresse und bei MX, SRV und SOA den Aufbau."""
    if not value or len(value) > 4000 or not _plain(value):
        return "Wert fehlt, ist zu lang oder enthält Steuerzeichen."
    problem = _presentation_problem(value)
    if problem:
        return problem
    fields = _fields(value)
    if type_name == "MX" and (len(fields) != 2 or not TTL_DIGITS.fullmatch(fields[0])):
        return "MX braucht Vorrang und Server, z. B. „10 mail“."
    if type_name == "SRV" and (
        len(fields) != 4 or not all(TTL_DIGITS.fullmatch(part) for part in fields[:3])
    ):
        return "SRV braucht Vorrang, Gewicht, Port und Ziel."
    if type_name == "SOA" and (
        len(fields) != 7 or not all(TTL_DIGITS.fullmatch(part) for part in fields[2:])
    ):
        return "SOA braucht Nameserver, Postfach und fünf Zahlen."
    if type_name in ("CNAME", "NS", "PTR") and len(fields) != 1:
        return f"{type_name} braucht genau einen Namen."
    if type_name == "A":
        try:
            ipaddress.IPv4Address(value)
        except ValueError:
            return "Keine gültige IPv4-Adresse."
    if type_name == "AAAA":
        try:
            ipaddress.IPv6Address(value)
        except ValueError:
            return "Keine gültige IPv6-Adresse."
    return None


def _strip_comment(line: str) -> str:
    out: list[str] = []
    quoted = False
    escaped = False
    for char in line:
        if escaped:
            out.append(char)
            escaped = False
            continue
        if char == "\\":
            out.append(char)
            escaped = True
            continue
        if char == '"':
            quoted = not quoted
        if char == ";" and not quoted:
            break
        out.append(char)
    return "".join(out)


def _tokens(text: str) -> list[str]:
    """Teile einer Zeile; Zeichenketten in Anführungszeichen bleiben mit ihnen zusammen.

    Von Hand in einem Durchlauf statt mit einem regulären Ausdruck: Bei einem nicht
    geschlossenen Anführungszeichen bleibt die Laufzeit linear (kein Zurückgehen)."""
    out: list[str] = []
    current: list[str] = []
    quoted = False
    escaped = False
    for char in text:
        if quoted:
            current.append(char)
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                quoted = False
                out.append("".join(current))
                current = []
            continue
        if char == '"':
            if current:
                out.append("".join(current))
            current = [char]
            quoted = True
        elif char.isspace():
            if current:
                out.append("".join(current))
                current = []
        else:
            current.append(char)
    if current and not quoted:
        out.append("".join(current))
    elif current:
        # Nicht geschlossen: wie bisher ohne das Anführungszeichen weiterlesen
        out.extend(part for part in re.split(r'[\s"]+', "".join(current[1:])) if part)
    return out


def _logical_lines(text: str) -> list[tuple[int, str, bool]]:
    """(Zeilennummer, Inhalt, beginnt mit Leerraum); Klammern fassen Zeilen zusammen."""
    out: list[tuple[int, str, bool]] = []
    buffer = ""
    start = 0
    indented = False
    depth = 0
    for number, raw in enumerate(text.splitlines()[:MAX_LINES], start=1):
        line = _strip_comment(raw)
        if depth == 0:
            if not line.strip():
                continue
            start = number
            indented = raw[:1] in (" ", "\t")
            buffer = ""
        quoted = False
        escaped = False
        cleaned: list[str] = []
        for char in line:
            if escaped:
                escaped = False
                cleaned.append(char)
                continue
            if char == "\\":
                escaped = True
                cleaned.append(char)
                continue
            if char == '"':
                quoted = not quoted
            if not quoted and char in "()":
                depth += 1 if char == "(" else -1
                cleaned.append(" ")
                continue
            cleaned.append(char)
        buffer += " " + "".join(cleaned)
        if depth <= 0:
            depth = 0
            out.append((start, buffer.strip(), indented))
    if depth > 0 and buffer.strip():
        out.append((start, buffer.strip(), indented))
    return out


def _ttl_value(token: str) -> int | None:
    """TTL als Zahl oder mit Einheiten (1h30m, 1d); None, wenn es keine TTL ist."""
    if TTL_DIGITS.fullmatch(token):
        value = int(token)
        return value if value <= TTL_MAX else None
    match = TTL_RE.fullmatch(token)
    if not match or not any(match.groups()):
        return None
    weeks, days, hours, minutes, seconds = (int(part or 0) for part in match.groups())
    value = (((weeks * 7 + days) * 24 + hours) * 60 + minutes) * 60 + seconds
    return value if value <= TTL_MAX else None


def relative_name(name: str, origin: str) -> str:
    """Name relativ zur Zone: „@“ für die Spitze, sonst ohne Zone; fremd bleibt absolut."""
    clean = name.strip().lower()
    zone = origin.strip().lower().removesuffix(".")
    if clean == "@":
        return "@"
    if not clean.endswith("."):
        return clean
    bare = clean.removesuffix(".")
    if bare == zone:
        return "@"
    if bare.endswith("." + zone):
        return bare.removesuffix("." + zone)
    return clean


def parse_zone(text: str, zone: str) -> ParseResult:
    """Liest eine Zonendatei für die Zone `zone` (ohne Punkt am Ende)."""
    result = ParseResult()
    lines = text.splitlines()
    if len(lines) > MAX_LINES:
        result.incomplete = f"Die Datei hat mehr als {MAX_LINES} Zeilen."
        result.errors.append(result.incomplete)
        return result
    origin = zone.strip().lower().removesuffix(".") + "."
    previous: str | None = None
    for number, line, indented in _logical_lines(text):
        parts = _tokens(line)
        if not parts:
            continue
        head = parts[0].upper()
        if head == "$ORIGIN" and len(parts) >= 2:
            value = parts[1].lower()
            origin = value if value.endswith(".") else f"{value}.{origin}"
            if result.origin is None:
                result.origin = origin.removesuffix(".")
            continue
        if head == "$TTL" and len(parts) >= 2:
            zone_ttl = _ttl_value(parts[1])
            if zone_ttl is None:
                result.errors.append(f"Zeile {number}: $TTL ist keine gültige Zeit.")
            else:
                result.default_ttl = zone_ttl
            continue
        if head.startswith("$"):
            result.errors.append(f"Zeile {number}: {parts[0][:40]} wird nicht unterstützt.")
            continue
        name = previous if indented else parts.pop(0)
        if name is None:
            result.errors.append(f"Zeile {number}: Name fehlt.")
            continue
        ttl: int | None = None
        while parts and (parts[0].upper() in CLASSES or _ttl_value(parts[0]) is not None):
            token = parts.pop(0)
            if token.upper() not in CLASSES:
                ttl = _ttl_value(token)
        if not parts:
            result.errors.append(f"Zeile {number}: Typ fehlt.")
            continue
        type_name = parts.pop(0).upper()
        value = " ".join(parts)
        previous = name
        if name == "@":
            absolute = origin
        elif name.endswith("."):
            absolute = name
        else:
            absolute = f"{name}.{origin}"
        relative = relative_name(absolute, zone)
        if type_name not in TYPES:
            result.errors.append(f"Zeile {number}: Typ {type_name[:20]} wird nicht geführt.")
            continue
        if relative.endswith("."):
            result.errors.append(f"Zeile {number}: „{name[:60]}“ liegt nicht in dieser Zone.")
            continue
        if not valid_name(relative) or len(f"{relative}.{zone}") > 253:
            result.errors.append(f"Zeile {number}: Name „{name[:60]}“ ist nicht gültig.")
            continue
        problem = valid_value(type_name, value)
        if type_name == "CNAME" and relative == "@":
            problem = "Die Zone selbst kann kein CNAME sein."
        if problem:
            result.errors.append(f"Zeile {number}: {problem}")
            continue
        if len(result.records) >= MAX_RECORDS:
            result.incomplete = f"Die Datei hat mehr als {MAX_RECORDS} Einträge."
            result.errors.append(result.incomplete)
            break
        result.records.append(
            ParsedRecord(name=relative, type=type_name, value=value, ttl=ttl, line=number)
        )
    return result


def export_zone(
    zone: str, default_ttl: int | None, records: list[tuple[str, str, str, int | None, bool]]
) -> str:
    """Zonendatei aus (Name, Typ, Wert, TTL, aktiv); nicht aktive Einträge als Kommentar."""
    lines = [f"$ORIGIN {zone.removesuffix('.')}."]
    if default_ttl is not None:
        lines.append(f"$TTL {default_ttl}")
    order = {"SOA": 0, "NS": 1}
    for name, type_name, value, ttl, active in sorted(
        records, key=lambda item: (item[0] != "@", order.get(item[1], 2), item[0], item[1], item[2])
    ):
        if not valid_name(name) or valid_value(type_name, value) is not None:
            # Ältere oder fremde Werte, die die Datei verändern würden, nicht ausgeben
            lines.append(f"; nicht ausgegeben, Wert passt nicht in eine Zonendatei: {type_name}")
            continue
        parts = [name, str(ttl) if ttl is not None else "", "IN", type_name, value]
        line = "\t".join(part for part in parts if part != "")
        lines.append(line if active else f"; nicht aktiv: {line}")
    return "\n".join(lines) + "\n"
