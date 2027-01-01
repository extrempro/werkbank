"""PoE an Anschlüssen: liefert oder braucht Strom über das Netzwerkkabel, freiwillig mit Standard.

Am Patchfeld gibt es nur „braucht“: Dosen und Endgeräte sind keine eigenen Einträge, die Angabe
steht für das, was hinter dem Anschluss hängt (z. B. eine Kamera).
"""

import re
from collections.abc import Collection
from typing import Literal

from pydantic import BaseModel, Field, model_validator

GIVES = "liefert"
NEEDS = "braucht"
Role = Literal["", "liefert", "braucht"]
Standard = Literal["", "af", "at", "bt"]
NAMES = {"": "PoE", "af": "PoE (af)", "at": "PoE+ (at)", "bt": "PoE++ (bt)"}
# Je weiter hinten, desto mehr Leistung
ORDER = ("af", "at", "bt")
PART = re.compile(r"([0-9]{1,3})(?:\s*(?:-|bis)\s*([0-9]{1,3}))?")
# Reicht auch, wenn abwechselnd Paare gewählt sind: „1-2, 4-5, …“ bis 96 wird 216 Zeichen lang
PORTS_TEXT = 300


def can_have(kind: str) -> bool:
    """Strom übers Kabel gibt es nicht an LWL-, Stacking- und Stromanschlüssen; eigene Arten
    dürfen."""
    return kind not in {"lwl", "stacking", "strom"}


def poe_text(role: str, standard: str) -> str:
    """„liefert PoE+ (at)“; leer ohne PoE"""
    return f"{role} {NAMES.get(standard, 'PoE')}" if role else ""


def parse_ports(text: str, count: int) -> set[int]:
    """Nummern aus „1-24, 40“; leer: alle. Wirft ValueError, was die Maske so anzeigt."""
    if not text.strip():
        return set(range(1, count + 1))
    out: set[int] = set()
    for part in text.split(","):
        found = PART.fullmatch(part.strip())
        first = int(found[1]) if found else 0
        last = int(found[2] or found[1]) if found else 0
        if not 1 <= first <= last <= count:
            raise ValueError(f"PoE: Trag Nummern von 1 bis {count} ein, z. B. „1-24, 40“.")
        out.update(range(first, last + 1))
    return out


def ports_text(numbers: Collection[int]) -> str:
    """„1-24, 40“"""
    ranges: list[list[int]] = []
    for number in sorted(numbers):
        if ranges and ranges[-1][1] == number - 1:
            ranges[-1][1] = number
        else:
            ranges.append([number, number])
    return ", ".join(str(a) if a == b else f"{a}-{b}" for a, b in ranges)


class PoeIn(BaseModel):
    """PoE für eine Gruppe gleicher Anschlüsse."""

    role: Role
    standard: Standard = ""
    # Nummern, z. B. „1-24, 40“; leer: alle der Gruppe
    ports: str = Field(default="", max_length=PORTS_TEXT)

    @model_validator(mode="after")
    def none_is_empty(self) -> PoeIn:
        if not self.role:
            self.standard = ""
            self.ports = ""
        return self


def summary(ports: Collection[tuple[int, str, str]]) -> str:
    """Eine Gruppe in Worten, z. B. „liefert PoE+ (at) an 1-24“. Aus (Nummer, Rolle, Standard)."""
    by_text: dict[str, list[int]] = {}
    for number, role, standard in ports:
        if text := poe_text(role, standard):
            by_text.setdefault(text, []).append(number)
    return "; ".join(
        text if len(numbers) == len(ports) else f"{text} an {ports_text(numbers)}"
        for text, numbers in by_text.items()
    )


def strongest(standards: Collection[str]) -> str:
    return max(standards, key=lambda standard: ORDER.index(standard) if standard else -1)


def mismatch(first: tuple[str, str, str, bool], second: tuple[str, str, str, bool]) -> str:
    """Hinweis, wenn an den beiden Enden eines Wegs Bedarf und Angebot nicht passen. Je Ende:
    Name, Rolle, Standard und ob dort ein Patchfeld ohne Angabe steht (dann ist offen, was folgt).
    """
    for (name, role, standard, _), (other, gives, given, unknown) in (
        (first, second),
        (second, first),
    ):
        if role != NEEDS or unknown:
            continue
        if gives != GIVES:
            return f"„{name}“ braucht {NAMES[standard]}, „{other}“ liefert aber keins."
        if standard and given and ORDER.index(given) < ORDER.index(standard):
            return f"„{name}“ braucht {NAMES[standard]}, „{other}“ liefert nur {NAMES[given]}."
    return ""
