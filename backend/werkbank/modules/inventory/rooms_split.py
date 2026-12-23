"""Nummer und Nutzung eines Raums trennen: „2.14 - Lager“ → Name „2.14“, Beschreibung „Lager“.

Getrennt wird nur, wenn die Nummer vorn steht (auch mit „R.“, „Raum“, „Zi.“, „Zimmer“ oder „Nr.“)
und ein Strich oder Doppelpunkt folgt. Alles andere („Lager“, „Flur 2 - Nord“, „201 - 203“) bleibt,
wie es ist. Die Oberfläche kürzt die Beschriftung im Grundriss nach derselben Regel
(``splitRoomName`` in ``frontend/src/modules/inventory/api.ts``).
"""

import re
from collections import Counter
from dataclasses import dataclass

from werkbank.core.bulk import BulkSample, Plan
from werkbank.modules.inventory.models import InventoryRoom

_NAME = re.compile(
    r"((?:(?:R|Raum|Zi|Zimmer|Nr)\.?\s?)?[0-9][\w./]{0,15})(?:\s?[\u2013\u2014:]\s?|\s-\s?|-\s)([^\W\d_].*)",
    re.IGNORECASE,
)

HAS_DESCRIPTION = "hat schon eine andere Beschreibung"
TAKEN = "die Nummer gibt es auf der Etage mehrfach"
NO_NUMBER = "vorn steht keine Nummer mit Strich oder Doppelpunkt"


def split_name(name: str) -> tuple[str, str] | None:
    """Nummer und Nutzung oder ``None``, wenn der Name nicht so aufgebaut ist."""
    found = _NAME.fullmatch(name)
    return (found.group(1), found.group(2)) if found else None


@dataclass
class SplitPlan:
    plan: Plan
    # Raum-ID → (Nummer, Beschreibung)
    parts: dict[int, tuple[str, str]]


def split_plan(rooms: list[InventoryRoom]) -> SplitPlan:
    """Folgen für alle Räume einer Etage; Namen bleiben auf der Etage eindeutig."""
    plan = Plan()
    parts: dict[int, tuple[str, str]] = {}
    split = {room.id: split_name(room.name) for room in rooms}
    # Jeder Raum belegt seinen heutigen Namen und, wenn er getrennt würde, die Nummer
    taken = Counter(room.name.casefold() for room in rooms)
    taken.update(pair[0].casefold() for pair in split.values() if pair)
    for room in rooms:
        pair = split[room.id]
        if pair is None:
            plan.add_blocked(room.id, NO_NUMBER)
        elif room.description and room.description.casefold() != pair[1].casefold():
            plan.add_blocked(room.id, HAS_DESCRIPTION)
        elif taken[pair[0].casefold()] > 1:
            plan.add_blocked(room.id, TAKEN)
        else:
            # Gleiche Beschreibung in anderer Schreibweise bleibt, wie sie eingetragen ist
            pair = (pair[0], room.description or pair[1])
            parts[room.id] = pair
            # Alle zeigen, nicht nur die ersten: Die Vorschau ist die ganze Liste der Etage
            plan.change.append(room.id)
            plan.samples.append(
                BulkSample(
                    id=room.id,
                    title=pair[0],
                    before=room.name,
                    after=f"{pair[0]} · {pair[1]}",
                )
            )
    return SplitPlan(plan=plan, parts=parts)
