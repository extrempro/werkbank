"""Feste Farben für Einträge, die man an der Farbe wiederfindet (Ticket-Bereiche, Rack-Rollen).

Die Oberfläche kennt dieselben Schlüssel (`frontend/src/palette.ts`) mit je einem Ton für hell und
dunkel. Der Name steht immer daneben, die Farbe ist nur Zusatz.
"""

from collections.abc import Iterable
from typing import Literal, get_args

PaletteColor = Literal["blau", "petrol", "violett", "orange", "gruen", "rot", "pink", "grau"]
PALETTE: tuple[PaletteColor, ...] = get_args(PaletteColor)


def least_used(used: Iterable[str]) -> PaletteColor:
    """Die am wenigsten genutzte Farbe, bei Gleichstand die erste der Auswahl."""
    taken = list(used)
    return min(PALETTE, key=lambda color: (taken.count(color), PALETTE.index(color)))
