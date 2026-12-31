"""Welcher gelesene Anschluss gehört zu welchem am Switch? (spec.md 8d)

Es wird nichts geraten: Passt ein Name nicht zu genau einem Anschluss, bleibt er „nicht
zugeordnet“, bis eine Person ihn einmal zuordnet.
"""

import re
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from string import ascii_lowercase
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


def _numbers(text: str) -> frozenset[int]:
    """„20,30,100-120“, geprüft beim Einlesen"""
    out: set[int] = set()
    for part in filter(None, text.split(",")):
        first, _, last = part.partition("-")
        out.update(range(int(first), int(last or first) + 1))
    return frozenset(out)


def read_ports(data: dict[str, Any]) -> list[ReadPort]:
    rows = data.get("ports") or []
    # Viele Anschlüsse haben dieselbe Liste
    lists = {text: _numbers(text) for text in {str(item.get("tagged") or "") for item in rows}}
    return [
        ReadPort(
            name=item["port"],
            untagged=item.get("untagged"),
            # Was untagged ankommt, geht nicht zugleich tagged; so wird es auch eingetragen
            tagged=_without(lists[str(item.get("tagged") or "")], item.get("untagged")),
            everything=bool(item.get("all")),
            lag=str(item.get("lag") or ""),
            skip=str(item.get("skip") or ""),
        )
        for item in rows
    ]


def _without(numbers: frozenset[int], number: int | None) -> frozenset[int]:
    return numbers - {number} if number in numbers else numbers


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


def _unit(part: str) -> int | None:
    """Nummer am Anfang eines Namens, auch nach der Art: „2“ und „gi2“ → 2"""
    number = part.lstrip(ascii_lowercase)
    return int(number) if number.isascii() and number.isdecimal() and len(number) < 4 else None


def member_of(name: str) -> int | None:
    """„2/1/5“ und „Gi2/0/5“ → 2; None ohne Nummer davor. Bei „Gi0/5“ ist die Nummer davor kein
    Mitglied, sondern die Einheit."""
    parts = _parts(name)
    if len(parts) < 2 or (len(parts) == 2 and not parts[0].isdecimal()):
        return None
    return _unit(parts[0])


def members_of(reads: Iterable[ReadPort]) -> int:
    """Wie viele Mitglieder die gelesenen Namen nennen"""
    return len({member for read in reads if (member := member_of(read.name)) is not None})


def looks_like_stack(reads: Iterable[ReadPort]) -> list[int]:
    """Nummern der Mitglieder, wenn die Namen mehrere nennen; Bündel zählen nicht. Nur ein
    Hinweis: Ein Switch mit Einschüben, die hier anders heißen, sieht genauso aus."""
    numbers = {
        number
        for read in reads
        if not norm(read.name).startswith(("lag", "trk"))
        and (number := member_of(read.name)) is not None
    }
    return sorted(numbers) if len(numbers) > 1 else []


def _candidates(name: str) -> list[str]:
    """„2/1/5“ → „2/1/5“, „1/5“, „5“: vom ganzen Namen zur Nummer allein"""
    parts = _parts(name)
    out = ["/".join(parts[start:]) for start in range(len(parts))]
    if match := _PORT.fullmatch(out[-1]):
        out.append(match[1])
    # Die Nummer allein zählt nur bei einem Namen, der einen festen Anschluss meint: nicht bei
    # „lag/48“ und „mgmt/0/5“ und nicht bei „1/2/30“ (Anschluss 30 im zweiten Einschub)
    if len(parts) > 1 and (
        _unit(parts[0]) is None or any(part not in ("0", "1") for part in parts[1:-1])
    ):
        out = [candidate for candidate in out if not candidate.isdecimal()]
    return out


class _Index:
    """Die Anschlüsse eines Geräts nach Bezeichnung und nach Nummer allein"""

    def __init__(self, ports: list[OwnPort]) -> None:
        self.names: dict[str, set[int]] = defaultdict(set)
        self.numbers: dict[str, set[int]] = defaultdict(set)
        for port in ports:
            self.names[norm(f"{port.prefix}{port.number}")].add(port.id)
            if port.label:
                self.names[norm(port.label)].add(port.id)
            self.numbers[str(port.number)].add(port.id)

    def find(self, name: str) -> int | None:
        candidates = _candidates(name)
        for candidate in candidates:
            if found := self.names.get(candidate):
                return next(iter(found)) if len(found) == 1 else None
        if not candidates[-1].isdecimal():
            return None
        found = self.numbers.get(candidates[-1].lstrip("0"), set())
        return next(iter(found)) if len(found) == 1 else None


def _slots(reads: Iterable[ReadPort], index: _Index) -> dict[str, int]:
    """Gelesener Name → Anschluss bei einem Switch mit Einschüben: „3/4“ ist dort Anschluss 4 in
    Einschub 3. Es zählt nur der ganze Name, und die eigenen Anschlüsse müssen mehrere der Nummern
    davor tragen: Sonst ist es eher ein Stack, den hier niemand angelegt hat."""
    out = {}
    for read in reads:
        found = index.names.get(norm(read.name), set())
        if member_of(read.name) is not None and len(found) == 1:
            out[read.name] = next(iter(found))
    return out if len({member_of(name) for name in out}) > 1 else {}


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
    names = Counter(read.name for read in reads)
    index = {device_id: _Index(rows) for device_id, rows in ports.items()}
    # Meldet die Quelle mehrere Mitglieder, ist das hier kein einzelner Switch
    single = next(iter(ports), None) if members_of(reads) <= 1 else None
    alone = not members and single is None and len(index) == 1
    slots = _slots(reads, next(iter(index.values()))) if alone else {}
    for read in reads:
        if names[read.name] > 1:
            # Zweimal derselbe Name: Welcher Stand gilt, ist offen
            out.loose.append(read)
            continue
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
            device_id = single
        found = index[device_id].find(read.name) if device_id in index else slots.get(read.name)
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
