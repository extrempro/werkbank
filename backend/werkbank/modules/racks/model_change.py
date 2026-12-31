"""Ein vorhandenes Gerät bekommt ein anderes Modell: Was wird dabei aus seinen Anschlüssen?

Geräte haben eine Kopie der Vorlage, keine Verbindung zu ihr. Beim Wechsel holt sich das Gerät auf
Wunsch die Anschlüsse des Modells. Was sich sicher zuordnen lässt, behält Kabel, Beschriftung und
VLANs; der Rest fällt weg, und die Vorschau nennt es vorher. Hat das Modell keine Anschlüsse
hinterlegt, bleiben die des Geräts.
"""

import hashlib
import re
from collections.abc import Callable, Hashable
from typing import Any

from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.modules.racks import poe as power
from werkbank.modules.racks.activity import NETWORK
from werkbank.modules.racks.cables import mark_connections
from werkbank.modules.racks.common import conflict
from werkbank.modules.racks.kind_change import kind_problem
from werkbank.modules.racks.models import RackDevice, RackModel
from werkbank.modules.racks.ports import (
    RUN_BEHIND,
    PortGroupIn,
    PortGroupOut,
    PortOut,
    groups_of,
    plug_text,
    summary,
    text_of,
)

MODEL_GONE = "Dieses Modell gibt es nicht mehr."
PREVIEW_OLD = (
    "Am Gerät oder am Modell hat sich seit der Vorschau etwas geändert. Lad die Seite neu."
)
# „Gi2/0/“: Die erste Zahl zählt die Geräte eines Stacks, am Modell steht immer die erste
MEMBER = re.compile(r"(\D*)(\d+)(/.*)")


def _name(prefix: str) -> str:
    return prefix.lower()


def _member(prefix: str) -> str | None:
    """Bezeichnung ohne die Nummer im Stack; None: keine von dieser Form"""
    found = MEMBER.fullmatch(prefix.lower())
    return f"{found[1]}#{found[3]}" if found else None


def _number(prefix: str) -> str:
    found = MEMBER.fullmatch(prefix)
    return found[2] if found else ""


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
    # Der zweite Switch im Stack heißt weiter „Gi2/0/“, auch bei Anschlüssen, die dazukommen
    numbers = {_number(ports[new]["prefix"]): _number(groups[old].prefix) for old, new in stacked}
    for item in right.values():
        if number := numbers.get(_number(item.prefix)):
            item.prefix = MEMBER.sub(rf"\g<1>{number}\g<3>", item.prefix)
    for old, new in stacked:
        out[new].prefix = groups[old].prefix
    names = [_name(item.prefix) for item in out]
    if len(set(names)) < len(names):
        for item, port in zip(out, ports, strict=True):
            item.prefix = port["prefix"]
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
    # Kennungen der Anschlüsse, die wegfallen, mit Beschriftung, VLANs und IP-Adressen
    gone: list[int] = []
    # Warum es nicht geht; leer: es geht
    problem: str = ""
    # Was gegen die Art des Modells spricht; gilt nicht, wenn jemand sie danach von Hand ändert
    kind_problem: str = ""
    # Prüfwert über alles, was die Vorschau nennt; Speichern verlangt denselben
    token: str = ""


def _same(groups: list[PortGroupOut], wanted: list[PortGroupIn]) -> bool:
    return len(groups) == len(wanted) and all(
        _as_is(group, item) for group, item in zip(groups, wanted, strict=True)
    )


def _like(db: Session, row: RackDevice, ports: list[dict[str, Any]]) -> bool:
    groups = groups_of(db, row.id)
    return _same(groups, ports_like_model(groups, ports))


def followers(db: Session, model: RackModel) -> list[RackDevice]:
    """Geräte, die genau die Anschlüsse des Modells haben oder schon vorgemerkt sind; vor dem
    Ändern des Modells aufrufen, danach `mark_outdated`."""
    rows = db.scalars(
        select(RackDevice).where(func.lower(RackDevice.model) == func.lower(model.name))
    )
    # Ohne Anschlüsse am Modell gibt es nichts, dem ein Gerät folgt
    return [
        row for row in rows if row.ports_outdated or (model.ports and _like(db, row, model.ports))
    ]


def mark_outdated(db: Session, model: RackModel, rows: list[RackDevice]) -> None:
    for row in rows:
        row.ports_outdated = bool(model.ports) and not _like(db, row, model.ports)


def _text_after(groups: dict[int, PortGroupOut], wanted: list[PortGroupIn]) -> str:
    """Wie `text_of`, mit dem PoE, das ohne Angabe am Modell bleibt"""
    parts = []
    for item in wanted:
        old = groups.get(item.id or 0)
        if old is not None and item.poe is None:
            kept = {port.number: (port.poe, port.poe_standard) for port in old.ports}
            poe = [(n, *kept.get(n, ("", ""))) for n in range(1, item.count + 1)]
        else:
            poe = [(number, *item.poe_at(number)) for number in range(1, item.count + 1)]
        flow = item.flow or (old.flow if old else "")
        plug = item.plug or (old.plug if old else "")
        text = power.summary(poe) or plug_text(item.prefix, flow, plug)
        parts.append((item.kind, item.prefix, item.count, text))
    return summary(parts)


def _kind_text(db: Session, row: RackDevice, model: RackModel) -> str:
    network = any(item["kind"] in NETWORK for item in model.ports) if model.ports else None
    found = kind_problem(db, row, model.kind, model.passive, network)
    return found.text if found else ""


def model_change(
    db: Session, row: RackDevice, model: RackModel
) -> tuple[ModelChangeOut, list[PortGroupIn] | None]:
    """Vorschau und die Anschlüsse, die das Gerät bekommt; None: Seine bleiben."""
    if not model.ports:
        # Nichts hinterlegt heißt nicht „hat keine“, z. B. aus NetBox ohne Vorlagen
        text = text_of(db, row.id)
        out = ModelChangeOut(
            same=True, ports_before=text, ports_after=text, kind_problem=_kind_text(db, row, model)
        )
        return out, None
    groups = groups_of(db, row.id)
    mark_connections(db, groups)
    wanted = ports_like_model(groups, model.ports)
    by_id = {group.id: group for group in groups}
    gone = _gone(groups, wanted)
    out = ModelChangeOut(
        same=_same(groups, wanted),
        ports_before=text_of(db, row.id),
        ports_after=_text_after(by_id, wanted),
        renamed=[
            RenamedOut(before=by_id[item.id].prefix, after=item.prefix)
            for item in wanted
            if item.id is not None and by_id[item.id].prefix != item.prefix
        ],
        cuts=[
            f"{port.name} zu {far}" for port in gone for far in (port.connected, port.line) if far
        ],
        access_points=[port.access_point for port in gone if port.access_point],
        gone=[port.id for port in gone],
        problem=RUN_BEHIND if any(port.run for port in gone) else "",
        kind_problem=_kind_text(db, row, model),
    )
    seen = [out.model_dump_json(exclude={"kind_problem"})]
    seen += [item.model_dump_json() for item in wanted]
    seen += [f"{port.id} {port.label}" for port in gone]
    out.token = hashlib.sha256("\n".join(seen).encode()).hexdigest()
    return out, wanted


def checked_groups(
    db: Session, row: RackDevice, model: RackModel, token: str
) -> list[PortGroupIn] | None:
    """Anschlüsse, die das Gerät mit diesem Modell bekommt, wenn die Vorschau noch stimmt."""
    change, wanted = model_change(db, row, model)
    if change.token != token:
        raise conflict(PREVIEW_OLD)
    return wanted
