"""Netzplan rechnen: Wer hängt woran, und wer verliert das Netz, wenn ein Gerät ausfällt?

Nur Rechnen, ohne Datenbank. Knoten sind Switches (ein Stack zählt als einer), Router und
Firewalls. Oben steht die Firewall; was näher an ihr liegt, versorgt, was weiter weg ist.
"""

from collections import defaultdict
from collections.abc import Collection, Iterable
from dataclasses import dataclass, field

FIREWALL = "firewall"
ROUTER = "router"
# Ab so vielen anderen Geräten gilt ein Switch gleich hinter der Firewall als Verteiler
CORE_LINKS = 5


@dataclass
class Graph:
    kinds: dict[int, str]
    near: dict[int, set[int]] = field(default_factory=lambda: defaultdict(set))
    # Oberste Geräte: Firewalls, ohne sie Router, sonst der Switch mit den meisten Leitungen
    roots: set[int] = field(default_factory=set)
    cores: set[int] = field(default_factory=set)
    depth: dict[int, int] = field(default_factory=dict)

    def above(self, unit: int) -> list[int]:
        """Geräte, über die es zur Firewall geht, das mit den meisten Leitungen zuerst"""
        own = self.depth.get(unit)
        if own is None:
            return []
        found = [other for other in self.near[unit] if self.depth[other] < own]
        if not found and unit in self.cores - self.roots:
            # Dieser Verteiler hängt nur an einem anderen
            found = [other for other in self.near[unit] if other in self.cores]
        return sorted(found, key=lambda other: (self.depth[other], -len(self.near[other]), other))

    def lost(self, unit: int) -> set[int]:
        """Wer ohne dieses Gerät keinen Weg mehr nach oben hat"""
        if unit not in self.depth or (len(self.near[unit]) < 2 and unit not in self.roots):
            return set()
        return self.lost_with({unit})

    def lost_with(self, gone: Collection[int]) -> set[int]:
        """Wer keinen Weg mehr nach oben hat, wenn alle diese Geräte zugleich ausfallen"""
        kept = _reach(self.near, self.roots.difference(gone), gone)
        return {other for other in self.depth if other not in gone and other not in kept}


def _reach(
    near: dict[int, set[int]], start: Iterable[int], without: Collection[int] = ()
) -> set[int]:
    seen = set(start)
    todo = list(seen)
    while todo:
        for other in near[todo.pop()]:
            if other not in without and other not in seen:
                seen.add(other)
                todo.append(other)
    return seen


def _roots(graph: Graph, part: set[int]) -> set[int]:
    for kind in (FIREWALL, ROUTER):
        if found := {unit for unit in part if graph.kinds[unit] == kind}:
            return found
    return {min(part, key=lambda unit: (-len(graph.near[unit]), unit))}


def _cores(graph: Graph, part: set[int], roots: set[int]) -> set[int]:
    """Verteiler: gleich hinter einem obersten Gerät oder einem anderen Verteiler, mit vielen
    Leitungen. Ist das oberste selbst ein Switch, gehört es dazu."""

    def wide(unit: int) -> bool:
        return graph.kinds[unit] not in (FIREWALL, ROUTER) and len(graph.near[unit]) >= CORE_LINKS

    most = max((len(graph.near[unit]) for unit in part if wide(unit)), default=0)
    found: set[int] = set()
    todo = list(roots)
    while todo:
        unit = todo.pop()
        for other in {unit} | graph.near[unit]:
            if other not in found and wide(other) and 2 * len(graph.near[other]) >= most:
                found.add(other)
                todo.append(other)
    return found


def _measure(graph: Graph) -> None:
    """Schritte bis zum obersten Gerät. Verteiler, die untereinander verbunden sind, stehen auf
    derselben Stufe: Sonst wirkte der zweite wie ein Switch hinter dem ersten."""
    level = 0
    now = set(graph.roots)
    while now:
        todo = list(now)
        while todo:
            unit = todo.pop()
            if unit in graph.cores:
                peers = (graph.near[unit] & graph.cores) - now - set(graph.depth)
                now |= peers
                todo += peers
        graph.depth.update(dict.fromkeys(now, level))
        now = {other for unit in now for other in graph.near[unit] if other not in graph.depth}
        level += 1


def build(kinds: dict[int, str], pairs: Collection[tuple[int, int]]) -> Graph:
    graph = Graph(kinds=kinds)
    for left, right in pairs:
        if left != right:
            graph.near[left].add(right)
            graph.near[right].add(left)
    left_over = {unit for unit in kinds if graph.near[unit]}
    while left_over:
        part = _reach(graph.near, {min(left_over)})
        left_over -= part
        roots = _roots(graph, part)
        graph.roots |= roots
        graph.cores |= _cores(graph, part, roots)
    _measure(graph)
    return graph
