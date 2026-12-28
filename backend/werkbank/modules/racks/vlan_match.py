"""Welcher gelesene Anschluss gehört zu welchem am Switch? (spec.md 8d)

Es wird nichts geraten: Passt ein Name nicht zu genau einem Anschluss, bleibt er „nicht
zugeordnet“, bis eine Person ihn einmal zuordnet.
"""

import re
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

_SPACE = re.compile(r"\s+")
# „port5“ beim FortiSwitch, „5“ beim eigenen Eintrag
_PORT = re.compile(r"port([0-9]+)")


def norm(name: str) -> str:
    return _SPACE.sub("", name).casefold()


@dataclass(frozen=True)
class ReadPort:
    """Ein Anschluss, wie ihn die Quelle meldet"""

    name: str
    untagged: int | None = None
    tagged: frozenset[int] = frozenset()
    everything: bool = False
    # Bündel, zu dem er gehört
    lag: str = ""
    # Warum er sich nicht vergleichen lässt
    skip: str = ""


def read_ports(data: dict[str, Any]) -> list[ReadPort]:
    return [
        ReadPort(
            name=item["port"],
            untagged=item.get("untagged"),
            tagged=frozenset(item.get("tagged") or ()),
            everything=bool(item.get("all")),
            lag=str(item.get("lag") or ""),
            skip=str(item.get("skip") or ""),
        )
        for item in data.get("ports") or []
    ]


@dataclass(frozen=True)
class OwnPort:
    """Ein Anschluss am Switch in der Werkbank"""

    id: int
    device_id: int
    prefix: str
    number: int
    label: str = ""


@dataclass
class Matched:
    # Anschluss in der Werkbank → gelesener
    pairs: dict[int, ReadPort] = field(default_factory=dict)
    loose: list[ReadPort] = field(default_factory=list)


def _parts(name: str) -> list[str]:
    return norm(name).split("/")


def member_of(name: str) -> int | None:
    """„2/1/5“ → 2; None ohne Nummer davor"""
    parts = _parts(name)
    return int(parts[0]) if len(parts) > 1 and re.fullmatch(r"[0-9]{1,3}", parts[0]) else None


def members_of(reads: Iterable[ReadPort]) -> int:
    """Wie viele Mitglieder die gelesenen Namen nennen"""
    return len({member for read in reads if (member := member_of(read.name)) is not None})


def _candidates(name: str) -> list[str]:
    """„2/1/5“ → „2/1/5“, „1/5“, „5“: vom ganzen Namen zur Nummer allein"""
    parts = _parts(name)
    out = ["/".join(parts[start:]) for start in range(len(parts))]
    if match := _PORT.fullmatch(out[-1]):
        out.append(match[1])
    return out


def _find(name: str, ports: list[OwnPort]) -> int | None:
    names: dict[str, set[int]] = defaultdict(set)
    numbers: dict[str, set[int]] = defaultdict(set)
    for port in ports:
        names[norm(f"{port.prefix}{port.number}")].add(port.id)
        if port.label:
            names[norm(port.label)].add(port.id)
        numbers[str(port.number)].add(port.id)
    candidates = _candidates(name)
    for candidate in candidates:
        if found := names.get(candidate):
            return next(iter(found)) if len(found) == 1 else None
    found = numbers.get(candidates[-1].lstrip("0"), set())
    return next(iter(found)) if len(found) == 1 else None


def match_ports(
    reads: list[ReadPort],
    own: Iterable[OwnPort],
    members: dict[int, int],
    by_hand: dict[str, int],
) -> Matched:
    """`members`: Nummer im Stack → Gerät; leer bei einem einzelnen Switch.
    `by_hand`: gelesener Name → Anschluss, von einer Person zugeordnet."""
    ports: dict[int, list[OwnPort]] = defaultdict(list)
    for port in own:
        ports[port.device_id].append(port)
    out = Matched()
    known = {port.id for rows in ports.values() for port in rows}
    wanted: dict[int, list[ReadPort]] = defaultdict(list)
    fixed = {port_id for name, port_id in by_hand.items() if port_id in known}
    for read in reads:
        chosen = by_hand.get(read.name)
        if chosen in known and chosen is not None:
            out.pairs[chosen] = read
            continue
        if members:
            # Ohne Nummer davor ist bei mehreren Mitgliedern offen, welches gemeint ist
            number = member_of(read.name)
            if number is None and len(members) == 1:
                number = next(iter(members))
            device_id = members.get(number) if number is not None else None
        else:
            # Meldet die Quelle mehrere Mitglieder, ist das hier kein einzelner Switch
            device_id = next(iter(ports), None) if members_of(reads) <= 1 else None
        found = _find(read.name, ports[device_id]) if device_id is not None else None
        if found is None or found in fixed:
            out.loose.append(read)
        else:
            wanted[found].append(read)
    for port_id, rows in wanted.items():
        if len(rows) == 1:
            out.pairs[port_id] = rows[0]
        else:
            out.loose += rows
    order = {read.name: index for index, read in enumerate(reads)}
    out.loose.sort(key=lambda read: order[read.name])
    return out
