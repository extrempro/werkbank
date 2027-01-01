"""Fasertyp an festen LWL-Leitungen und LWL-Patchkabeln: Singlemode (OS) oder Multimode (OM).

Freiwillig. Treffen sich auf einem Weg beide, warnt die Oberfläche; gesperrt ist nichts, denn das
Eingetragene kann auch nur falsch abgelesen sein. Bei einem Kabel aus einer Kassette gilt deren
Typ (cassette_link.py).
"""

from collections.abc import Iterable
from typing import Literal

from werkbank.modules.racks.common import conflict

LWL = "lwl"
Fiber = Literal["", "os2", "os1", "om5", "om4", "om3", "om2", "om1"]
FIBERS: dict[str, str] = {
    "os2": "Singlemode OS2",
    "os1": "Singlemode OS1",
    "om5": "Multimode OM5",
    "om4": "Multimode OM4",
    "om3": "Multimode OM3",
    "om2": "Multimode OM2",
    "om1": "Multimode OM1",
}


def fiber_text(fiber: str) -> str:
    """„Singlemode OS2“; leer: nicht angegeben"""
    return FIBERS.get(fiber, "")


def fibers_text(fibers: Iterable[str]) -> str:
    """Alle auf einem Weg, jeder einmal"""
    found = set(fibers)
    return ", ".join(text for key, text in FIBERS.items() if key in found)


def check_fiber(kind: str, fiber: str) -> None:
    if fiber and kind.lower() != LWL:
        raise conflict("Einen Fasertyp gibt es nur bei LWL.")
