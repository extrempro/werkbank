"""Wo auf dem Foto eines Modells welcher Anschluss sitzt.

Eine Gruppe gehört über ihre Bezeichnung zu den Anschlüssen des Modells; die ist dort eindeutig,
und Geräte übernehmen sie. Dazu merkt sie sich Art und Steckerform. Der Reihe nach steht je Nummer
ein Rechteck, als Anteil von Breite und Höhe des Bildes. Ändern sich später die Anschlüsse des
Modells, zählt eine Gruppe erst wieder, wenn Seite, Anzahl, Art und Form passen: Lieber keine
Angabe als eine am falschen Anschluss.
"""

from typing import Annotated, Any, Self

from pydantic import BaseModel, Field, field_validator, model_validator

from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.common import invalid
from werkbank.modules.racks.models import PORTS_MAX
from werkbank.modules.racks.ports import GROUPS_MAX, port_name
from werkbank.modules.racks.supply import PLUGS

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
            left, top = round(x, 4), round(y, 4)
            rounded.append(
                (
                    left,
                    top,
                    round(min(width, 1 - left), 4),
                    round(min(height, 1 - top), 4),
                )
            )
        self.holes = rounded
        return self


class LayoutOut(BaseModel):
    """Gespeichertes, ohne erneute Prüfung: Ein Eintrag sperrt nie die Liste aller Modelle"""

    prefix: str
    holes: list[tuple[float, float, float, float]]


class LayoutIn(BaseModel):
    # Zu welchem Foto die Angaben gehören (`v` in seiner Adresse)
    photo: str = Field(max_length=64)
    groups: list[LayoutGroup] = Field(max_length=GROUPS_MAX)


def _on_side(ports: list[dict[str, Any]], side: str) -> dict[str, dict[str, Any]]:
    """Bezeichnung → Anschlüsse des Modells auf dieser Seite"""
    return {item["prefix"].lower(): item for item in ports if item["side"] == side}


def stored_layout(
    groups: list[LayoutGroup], ports: list[dict[str, Any]], side: str
) -> list[dict[str, Any]]:
    """Geprüft und zum Speichern; Art und Steckerform kommen vom Modell"""
    known = _on_side(ports, side)
    out: dict[str, dict[str, Any]] = {}
    for group in groups:
        key = group.prefix.lower()
        first = port_name(group.prefix, 1)
        if key in out:
            raise invalid(f"Die Anschlüsse ab „{first}“ stehen doppelt auf dem Bild.")
        port = known.get(key)
        count = port["count"] if port else 0
        if port is None or count != len(group.holes):
            raise invalid(
                f"Auf dem Bild sind {len(group.holes)} Anschlüsse ab „{first}“, beim Modell "
                f"{count}."
            )
        out[key] = {
            **group.model_dump(mode="json"),
            "kind": port["kind"],
            "plug": port.get("plug") or "",
        }
    return list(out.values())


def _open_plug(port: dict[str, Any], plug: str | None) -> bool:
    """Ohne Steckerform am Gerät, und die Richtung spricht nicht gegen die des Modells"""
    flow = port.get("flow")
    return not port.get("plug") and (not flow or flow == PLUGS.get(plug or "", flow))


def fitting(
    layout: list[dict[str, Any]],
    ports: list[dict[str, Any]],
    side: str,
    *,
    of_device: bool = False,
) -> list[LayoutOut]:
    """Nur, was noch zu den Anschlüssen passt. Am Gerät (`of_device`) zählt eine fehlende
    Steckerform nicht als Widerspruch: Ältere Geräte haben noch keine."""
    known = _on_side(ports, side)
    out = []
    for item in layout:
        port = known.get(item["prefix"].lower())
        if (
            port is not None
            and port["count"] == len(item["holes"])
            and port["kind"] == item.get("kind")
            and (
                (port.get("plug") or "") == item.get("plug")
                or (of_device and _open_plug(port, item.get("plug")))
            )
        ):
            out.append(LayoutOut(prefix=item["prefix"], holes=item["holes"]))
    return out
