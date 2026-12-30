"""Wo auf dem Foto eines Modells welcher Anschluss sitzt.

Eine Gruppe gehört über ihre Bezeichnung zu den Anschlüssen des Modells; die ist dort eindeutig,
und Geräte übernehmen sie. Der Reihe nach steht je Nummer ein Rechteck, als Anteil von Breite und
Höhe des Bildes. Ändern sich später die Anschlüsse des Modells, zählt eine Gruppe erst wieder,
wenn Seite und Anzahl passen: Lieber keine Angabe als eine am falschen Anschluss.
"""

from typing import Annotated, Any, Self

from pydantic import BaseModel, Field, field_validator, model_validator

from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.common import invalid
from werkbank.modules.racks.models import PORTS_MAX
from werkbank.modules.racks.ports import GROUPS_MAX, port_name

Share = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]
# Links, oben, Breite, Höhe
Hole = tuple[Share, Share, Share, Share]


class LayoutGroup(BaseModel):
    prefix: str = Field(default="", max_length=20)
    holes: list[Hole] = Field(min_length=1, max_length=PORTS_MAX)

    @field_validator("prefix")
    @classmethod
    def clean_prefix(cls, value: str) -> str:
        return plain_text(value, 20)

    @model_validator(mode="after")
    def check_holes(self) -> Self:
        rounded: list[Hole] = []
        for x, y, width, height in self.holes:
            # Kleine Überstände kommen vom Runden im Browser
            if min(width, height) < 0.001 or x + width > 1.001 or y + height > 1.001:
                raise ValueError("Ein Anschluss liegt außerhalb des Bildes.")
            rounded.append((round(x, 4), round(y, 4), round(width, 4), round(height, 4)))
        self.holes = rounded
        return self


class LayoutIn(BaseModel):
    groups: list[LayoutGroup] = Field(max_length=GROUPS_MAX)


def _counts(ports: list[dict[str, Any]], side: str) -> dict[str, int]:
    """Bezeichnung → Anzahl der Anschlüsse auf dieser Seite"""
    return {item["prefix"].lower(): item["count"] for item in ports if item["side"] == side}


def check_layout(groups: list[LayoutGroup], ports: list[dict[str, Any]], side: str) -> None:
    counts = _counts(ports, side)
    seen: set[str] = set()
    for group in groups:
        key = group.prefix.lower()
        first = port_name(group.prefix, 1)
        if key in seen:
            raise invalid(f"Die Anschlüsse ab „{first}“ stehen doppelt auf dem Bild.")
        seen.add(key)
        if counts.get(key) != len(group.holes):
            raise invalid(
                f"Auf dem Bild sind {len(group.holes)} Anschlüsse ab „{first}“, beim Modell "
                f"{counts.get(key, 0)}."
            )


def fitting(layout: list[dict[str, Any]], ports: list[dict[str, Any]], side: str) -> list[Any]:
    """Nur, was noch zu den Anschlüssen passt"""
    counts = _counts(ports, side)
    return [item for item in layout if counts.get(item["prefix"].lower()) == len(item["holes"])]
