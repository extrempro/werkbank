"""Vorschlag für den Namen eines neuen Racks: Präfix je Art des Raums und die nächste Nummer.

Die Präfixe stehen in den Stammdaten des IT-Bestands unter „Nummernkreise“. Die Nummer läuft je
Präfix über alle Standorte und folgt auf die höchste vorhandene; Lücken füllt sie nicht, damit
ein altes Schild nicht plötzlich ein anderes Rack meint. Der Name bleibt frei änderbar.
"""

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.modules.inventory.models import InventoryNumberRange
from werkbank.modules.racks.models import Rack

# Nummernkreis je Art des Raums
RACK_RANGES: dict[str, str] = {"serverraum": "rack_server", "verteiler": "rack_verteiler"}
DEFAULT_PREFIX = "rack-"
# Längere Zahlen sind keine laufende Nummer, sondern z. B. ein Datum
DIGITS_MAX = 5


def rack_prefix(db: Session, key: str) -> str:
    row = db.get(InventoryNumberRange, key)
    return row.prefix if row and row.prefix else DEFAULT_PREFIX


def next_rack_number(db: Session, prefix: str) -> int:
    """Eins mehr als die höchste Nummer mit diesem Präfix; Groß und klein zählt gleich."""
    start = prefix.lower()
    highest = 0
    for name in db.scalars(
        select(func.lower(Rack.name)).where(
            func.lower(Rack.name).startswith(start, autoescape=True)
        )
    ):
        rest = name[len(start) :]
        if rest.isascii() and rest.isdigit() and len(rest) <= DIGITS_MAX:
            highest = max(highest, int(rest))
    return highest + 1
