"""Vorschlag für den Namen eines neuen Racks oder Access Points: Präfix und nächste Nummer.

Die Präfixe stehen in den Stammdaten des IT-Bestands unter „Nummernkreise“. Die Nummer läuft je
Präfix über alle Standorte und folgt auf die höchste vorhandene; Lücken füllt sie nicht, damit
ein altes Schild nicht plötzlich etwas anderes meint. Der Name bleibt frei änderbar.
"""

from sqlalchemy import func, select
from sqlalchemy.orm import InstrumentedAttribute, Session

from werkbank.modules.inventory.models import InventoryNumberRange
from werkbank.modules.racks.models import Rack
from werkbank.modules.racks.plan_models import PlanPlace

# Nummernkreis je Art des Raums
RACK_RANGES: dict[str, str] = {"serverraum": "rack_server", "verteiler": "rack_verteiler"}
DEFAULT_PREFIX = "rack-"
ACCESS_POINT_RANGE = "access_point"
WORKPLACE_RANGE = "arbeitsplatz"
# Der zweite gilt, solange die Arbeitsplätze schon „AP-“ heißen
ACCESS_POINT_PREFIXES = ("AP-", "WLAN-")
# Längere Zahlen sind keine laufende Nummer, sondern z. B. ein Datum
DIGITS_MAX = 5


def rack_prefix(db: Session, key: str) -> str:
    row = db.get(InventoryNumberRange, key)
    return row.prefix if row and row.prefix else DEFAULT_PREFIX


def access_point_prefix(db: Session) -> str:
    row = db.get(InventoryNumberRange, ACCESS_POINT_RANGE)
    if row and row.prefix:
        return row.prefix
    workplaces = db.get(InventoryNumberRange, WORKPLACE_RANGE)
    first, second = ACCESS_POINT_PREFIXES
    return second if workplaces and workplaces.prefix.lower() == first.lower() else first


def prefix_clash(db: Session, key: str, prefix: str) -> str:
    """Access Points und Arbeitsplätze stehen auf demselben Grundriss: Gleiche Präfixe wären dort
    nicht zu unterscheiden. Nennt, wer das Präfix schon nutzt; leer: niemand."""
    if key == ACCESS_POINT_RANGE:
        row = db.get(InventoryNumberRange, WORKPLACE_RANGE)
        return "Arbeitsplätze" if row and row.prefix.lower() == prefix.lower() else ""
    if key == WORKPLACE_RANGE and access_point_prefix(db).lower() == prefix.lower():
        chosen = db.get(InventoryNumberRange, ACCESS_POINT_RANGE)
        if chosen is not None or db.scalar(select(PlanPlace.id).limit(1)) is not None:
            return "Access Points"
    return ""


def next_number_of(db: Session, column: InstrumentedAttribute[str], prefix: str) -> int:
    """Eins mehr als die höchste Nummer mit diesem Präfix; Groß und klein zählt gleich."""
    start = prefix.lower()
    highest = 0
    for name in db.scalars(
        select(func.lower(column)).where(func.lower(column).startswith(start, autoescape=True))
    ):
        rest = name[len(start) :]
        if rest.isascii() and rest.isdigit() and len(rest) <= DIGITS_MAX:
            highest = max(highest, int(rest))
    return highest + 1


def next_rack_number(db: Session, prefix: str) -> int:
    return next_number_of(db, Rack.name, prefix)
