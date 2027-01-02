"""Arten von Räumen. Leer heißt „Büro und übrige“.

Immer über ``is_tech`` fragen und nie, ob eine Art eingetragen ist: Ein Flur hat eine Art, ist aber
kein Technikraum. Dort stehen keine Racks, und sein Name geht nicht an andere Abteilungen.
"""

from sqlalchemy import ColumnElement

from werkbank.modules.inventory.models import InventoryRoom

HALLWAY = "flur"
# Nur dort stehen Racks
TECH_KINDS: dict[str, str] = {"serverraum": "Serverraum", "verteiler": "Etagenverteiler"}


def is_tech(kind: str) -> bool:
    return kind in TECH_KINDS


def tech_room() -> ColumnElement[bool]:
    """Bedingung für Abfragen: Der Raum ist ein Technikraum."""
    return InventoryRoom.kind.in_(TECH_KINDS)


def room_label(name: str) -> str:
    """„Raum 1.12“, aber „Flur 2“ und nicht „Raum Flur 2“"""
    return name if name.casefold().split(" ")[0] == HALLWAY else f"Raum {name}"
