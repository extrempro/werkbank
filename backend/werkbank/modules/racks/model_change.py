"""Ein vorhandenes Gerät bekommt ein anderes Modell: Was wird dabei aus seinen Anschlüssen?

Geräte haben eine Kopie der Vorlage, keine Verbindung zu ihr. Beim Wechsel holt sich das Gerät auf
Wunsch die Anschlüsse des Modells. Was sich sicher zuordnen lässt, behält Kabel, Beschriftung und
VLANs; der Rest fällt weg, und die Vorschau nennt es vorher. Hat das Modell keine Anschlüsse
hinterlegt, bleiben die des Geräts.
"""

import re
from collections.abc import Callable, Hashable
from typing import Any

from pydantic import BaseModel
from sqlalchemy.orm import Session

from werkbank.modules.racks.cables import mark_connections
from werkbank.modules.racks.common import conflict
from werkbank.modules.racks.models import RackDevice, RackModel
from werkbank.modules.racks.ports import (
    RUN_BEHIND,
    PortGroupIn,
    PortGroupOut,
    PortOut,
    groups_of,
    model_summary,
    text_of,
)

MODEL_GONE = "Dieses Modell gibt es nicht mehr."
CABLES_CHANGED = (
    "Am Gerät ist inzwischen mehr angeschlossen, als die Vorschau gezeigt hat. Lad die Seite neu."
)
# „Gi2/0/“: Die erste Zahl zählt die Geräte eines Stacks, am Modell steht immer die erste
MEMBER = re.compile(r"(\D*)\d+(/.*)")


def _name(prefix: str) -> str:
    return prefix.lower()


def _member(prefix: str) -> str | None:
    """Bezeichnung ohne die Nummer im Stack; None: keine von dieser Form"""
    found = MEMBER.fullmatch(prefix.lower())
    return "#".join(found.groups()) if found else None


def _pairs(
    groups: dict[int, PortGroupOut],
    wanted: dict[int, PortGroupIn],
    old_key: Callable[[PortGroupOut], Hashable],
    new_key: Callable[[PortGroupIn], Hashable],
) -> list[tuple[int, int]]:
    """Plätze (Gerät, Modell) mit demselben Merkmal, soweit es auf beiden Seiten einmalig ist.
    Zugeordnetes verschwindet aus `groups` und `wanted`."""
    old: dict[tuple[str, Hashable], list[int]] = {}
    new: dict[tuple[str, Hashable], list[int]] = {}
    for index, group in groups.items():
        old.setdefault((group.kind.lower(), old_key(group)), []).append(index)
    for index, item in wanted.items():
        new.setdefault((item.kind.lower(), new_key(item)), []).append(index)
    out = []
    for key, places in old.items():
        others = new.get(key, [])
        if key[1] is None or len(places) != 1 or len(others) != 1:
            continue
        # Aus einer Steckdose wird kein Eingang: Das Kabel darin passte nicht mehr
        flows = {groups[places[0]].flow, wanted[others[0]].flow or ""} - {""}
        if len(flows) < 2:
            out.append((places[0], others[0]))
    for left, right in out:
        del groups[left], wanted[right]
    return out


def ports_like_model(groups: list[PortGroupOut], ports: list[dict[str, Any]]) -> list[PortGroupIn]:
    """Anschlüsse des Modells, zugeordnet zu denen des Geräts: zuerst nach der Bezeichnung, dann
    nach der Bezeichnung ohne Nummer im Stack, zuletzt nach gleicher Art und Anzahl."""
    out = [PortGroupIn(**item) for item in ports]
    # Ohne Angabe am Modell bleibt, was am Gerät steht
    for item in out:
        item.flow, item.plug = item.flow or None, item.plug or None
    left, right = dict(enumerate(groups)), dict(enumerate(out))
    named = _pairs(left, right, lambda g: _name(g.prefix), lambda i: _name(i.prefix))
    stacked = _pairs(left, right, lambda g: _member(g.prefix), lambda i: _member(i.prefix))
    counted = _pairs(left, right, lambda g: len(g.ports), lambda i: i.count)
    for old, new in (*named, *stacked, *counted):
        out[new].id = groups[old].id
    for old, new in stacked:
        # Der zweite Switch im Stack heißt weiter „Gi2/0/“
        out[new].prefix = groups[old].prefix
    names = [_name(item.prefix) for item in out]
    if len(set(names)) < len(names):
        for _, new in stacked:
            out[new].prefix = ports[new]["prefix"]
    return out


def _gone(groups: list[PortGroupOut], wanted: list[PortGroupIn]) -> list[PortOut]:
    counts = {item.id: item.count for item in wanted if item.id is not None}
    return [
        port for group in groups for port in group.ports if port.number > counts.get(group.id, 0)
    ]


def _as_is(group: PortGroupOut, item: PortGroupIn) -> bool:
    return (
        (item.id, item.kind, item.prefix, item.count, item.side, item.rows)
        == (group.id, group.kind, group.prefix, len(group.ports), group.side, group.rows)
        and (item.flow or group.flow) == group.flow
        and (item.plug or group.plug) == group.plug
        and (
            item.poe is None
            or all(
                item.poe_at(port.number) == (port.poe, port.poe_standard) for port in group.ports
            )
        )
    )


class RenamedOut(BaseModel):
    before: str
    after: str


class ModelChangeOut(BaseModel):
    """Was aus den Anschlüssen wird, wenn das Gerät die dieses Modells bekommt"""

    # Sie stimmen schon überein
    same: bool
    ports_before: str
    ports_after: str
    # Andere Bezeichnung, die Kabel bleiben
    renamed: list[RenamedOut] = []
    # Kabel, die getrennt werden, z. B. „SFP 1 zu SW-2, SFP 1“
    cuts: list[str] = []
    # Access Points, die ihren Anschluss verlieren
    access_points: list[str] = []
    # Kennungen der Anschlüsse, die wegfallen, mit Beschriftung und VLANs
    gone: list[int] = []
    # Warum es nicht geht; leer: es geht
    problem: str = ""


def model_change(db: Session, row: RackDevice, model: RackModel) -> ModelChangeOut:
    if not model.ports:
        # Nichts hinterlegt heißt nicht „hat keine“, z. B. aus NetBox ohne Vorlagen
        text = text_of(db, row.id)
        return ModelChangeOut(same=True, ports_before=text, ports_after=text)
    groups = groups_of(db, row.id)
    mark_connections(db, groups)
    wanted = ports_like_model(groups, model.ports)
    by_id = {group.id: group for group in groups}
    gone = _gone(groups, wanted)
    return ModelChangeOut(
        same=len(groups) == len(wanted)
        and all(_as_is(group, item) for group, item in zip(groups, wanted, strict=True)),
        ports_before=text_of(db, row.id),
        ports_after=model_summary([item.model_dump() for item in wanted]),
        renamed=[
            RenamedOut(before=by_id[item.id].prefix, after=item.prefix)
            for item in wanted
            if item.id is not None and by_id[item.id].prefix != item.prefix
        ],
        cuts=[f"{port.name} zu {port.connected}" for port in gone if port.connected],
        access_points=[port.access_point for port in gone if port.access_point],
        gone=[port.id for port in gone],
        problem=RUN_BEHIND if any(port.run for port in gone) else "",
    )


def groups_for(db: Session, row: RackDevice, model: RackModel, cuts_seen: int) -> list[PortGroupIn]:
    """Anschlüsse, die das Gerät mit diesem Modell bekommt. `cuts_seen`: so viele Kabel und Access
    Points hat die Vorschau genannt; mehr trennt das Speichern nicht."""
    groups = groups_of(db, row.id)
    mark_connections(db, groups)
    wanted = ports_like_model(groups, model.ports)
    gone = _gone(groups, wanted)
    cuts = sum((port.connected != "") + (port.access_point != "") for port in gone)
    if cuts > cuts_seen:
        raise conflict(CABLES_CHANGED)
    return wanted
