"""Wo auf dem Foto eines Modells welcher Anschluss sitzt.

Eine Gruppe gehört über ihre Bezeichnung zu den Anschlüssen des Modells; die ist dort eindeutig,
und Geräte übernehmen sie. Dazu merkt sie sich Art und Steckerform. Der Reihe nach steht je Nummer
ein Rechteck, als Anteil von Breite und Höhe des Bildes. Ändern sich später die Anschlüsse des
Modells, zählt eine Gruppe erst wieder, wenn Seite, Anzahl, Art und Form passen: Lieber keine
Angabe als eine am falschen Anschluss. Am Gerät gilt etwas mehr, siehe `at_device`.
"""

import re
from itertools import accumulate, pairwise
from typing import Annotated, Any, Self

from pydantic import BaseModel, Field, field_validator, model_validator

from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.common import invalid
from werkbank.modules.racks.models import PORTS_MAX
from werkbank.modules.racks.ports import GROUPS_MAX, port_name
from werkbank.modules.racks.supply import FIBER, PLUGS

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
            if min(width, height, 1 - x, 1 - y) < 0.001 or x + width > 1.001 or y + height > 1.001:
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


def _open_plug(port: dict[str, Any], plug: str) -> bool:
    """Ohne Steckerform am Gerät, und die Richtung spricht nicht gegen die des Modells"""
    flow = port.get("flow")
    return not port.get("plug") and (not flow or flow == PLUGS.get(plug, flow))


def _alike(item: dict[str, Any], port: dict[str, Any], *, of_device: bool = False) -> bool:
    """Gleiche Art und Steckerform. Am Gerät (`of_device`) zählt eine fehlende Steckerform nicht als
    Widerspruch: Ältere Geräte haben noch keine. Bei LWL ist sie überall freiwillig, dort genügt es,
    wenn eine Seite sie offen lässt."""
    if port["kind"] != item.get("kind"):
        return False
    here, drawn = port.get("plug") or "", item.get("plug") or ""
    if here == drawn:
        return True
    if port["kind"] == FIBER:
        return not here or not drawn
    return of_device and _open_plug(port, drawn)


def _by_name(
    layout: list[dict[str, Any]], ports: list[dict[str, Any]], side: str, *, of_device: bool = False
) -> dict[int, dict[str, Any]]:
    """Platz in `layout` → Anschlüsse mit derselben Bezeichnung, soweit alles passt"""
    known = _on_side(ports, side)
    out = {}
    for index, item in enumerate(layout):
        port = known.get(item["prefix"].lower())
        if (
            port is not None
            and port["count"] == len(item["holes"])
            and _alike(item, port, of_device=of_device)
        ):
            out[index] = port
    return out


def fitting(
    layout: list[dict[str, Any]], ports: list[dict[str, Any]], side: str
) -> list[LayoutOut]:
    """Nur, was noch zu den Anschlüssen des Modells passt"""
    return [
        LayoutOut(prefix=layout[index]["prefix"], holes=layout[index]["holes"])
        for index in _by_name(layout, ports, side)
    ]


def _natural(name: str) -> list[tuple[int, str]]:
    """„Modul 2“ vor „Modul 10“"""
    return [(int(part), "") if part.isdecimal() else (0, part) for part in re.split(r"(\d+)", name)]


def _in_blocks(holes: list[Hole], counts: list[int]) -> bool:
    """Sitzen die Anschlüsse in einer Reihe von links nach rechts, mit einer sichtbar größeren
    Lücke genau dort, wo die nächste Gruppe anfängt? So sehen einzelne Steckmodule aus."""
    _, top, _, height = holes[0]
    steps = [after[0] - before[0] for before, after in pairwise(holes)]
    if min(steps) <= 0 or any(abs(hole[1] - top) > height / 2 for hole in holes):
        return False
    starts = set(accumulate(counts[:-1]))
    wide = [step for place, step in enumerate(steps, 1) if place in starts]
    near = [step for place, step in enumerate(steps, 1) if place not in starts]
    return bool(near) and min(wide) > max(near) * 1.5


def at_device(
    layout: list[dict[str, Any]],
    ports: list[dict[str, Any]],
    model_ports: list[dict[str, Any]],
    side: str,
) -> tuple[list[LayoutOut], bool]:
    """Lage der Anschlüsse eines Geräts und ob am Foto etwas übrig bleibt, das zu keinem passt.

    Geräte behalten ihre Bezeichnungen, wenn sich das Modell ändert. Was der Name nicht zuordnet,
    zählt nur in einem Fall trotzdem: Ein Block am Foto besteht sichtbar aus Steckmodulen, und genau
    diese hat das Gerät als eigene Gruppen. Kennt schon das Modell eine davon, meint es dort andere,
    nicht eingezeichnete Anschlüsse, es sei denn, der Block heißt wie das erste Modul."""
    at_model = _on_side(model_ports, side)
    named = _by_name(layout, ports, side, of_device=True)
    out = [
        LayoutOut(prefix=port["prefix"], holes=layout[index]["holes"])
        for index, port in named.items()
    ]
    taken = {port["prefix"].lower() for port in named.values()}
    free = [port for name, port in _on_side(ports, side).items() if name not in taken]
    left = [item for index, item in enumerate(layout) if index not in named]
    unused = False
    for item in left:
        # Nach Namen, nicht nach der Reihenfolge am Gerät: Die ist frei wählbar und sagt nicht, was
        # links sitzt
        modules = sorted(
            (port for port in free if _alike(item, port, of_device=True)),
            key=lambda port: _natural(port["prefix"].lower()),
        )
        counts = [port["count"] for port in modules]
        names = [port["prefix"].lower() for port in modules]
        rivals = [other for other in left if other is not item and other["kind"] == item["kind"]]
        if (
            rivals
            or len(modules) < 2
            or sum(counts) != len(item["holes"])
            or (names[0] != item["prefix"].lower() and not at_model.keys().isdisjoint(names))
            or not _in_blocks(item["holes"], counts)
        ):
            unused = True
            continue
        starts = [0, *accumulate(counts)]
        out += [
            LayoutOut(prefix=port["prefix"], holes=item["holes"][start:end])
            for port, (start, end) in zip(modules, pairwise(starts), strict=True)
        ]
    return out, unused
