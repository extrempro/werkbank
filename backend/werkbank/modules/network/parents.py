"""Übergeordnete Netze: was worin liegt und was noch frei ist (spec.md 8d).

Ein übergeordnetes Netz gliedert nur, Adressen nimmt es keine auf. Es enthält Netze und weitere
übergeordnete Netze, liegt aber nie in einem Netz. Was darin liegt, ergibt sich aus den Adressen
und wird nirgends gespeichert.

Wer hier schreibt, hält `lock_nets`.
"""

import ipaddress
from collections.abc import Iterable
from dataclasses import dataclass, field

from werkbank.modules.network.ips import Network
from werkbank.modules.network.models import NetParent, NetSubnet


@dataclass
class Node:
    """Ein Netz oder übergeordnetes Netz und sein Platz in der Gliederung"""

    row: NetSubnet | NetParent
    network: Network
    above: Node | None = None
    # Was direkt darin liegt, der Reihe nach
    children: list[Node] = field(default_factory=list)
    # Netze darin über alle Stufen, und wie viele Adressen sie belegen
    nets: int = 0
    planned: int = 0

    @property
    def is_parent(self) -> bool:
        return isinstance(self.row, NetParent)

    @property
    def first(self) -> int:
        return int(self.network.network_address)

    @property
    def last(self) -> int:
        return int(self.network.broadcast_address)

    @property
    def share(self) -> float:
        """Verplanter Anteil in Prozent"""
        return self.planned / self.network.num_addresses * 100

    def path(self) -> list[Node]:
        """Übergeordnete Netze, das größte zuerst"""
        out: list[Node] = []
        node = self.above
        while node is not None:
            out.insert(0, node)
            node = node.above
        return out

    def gaps(self) -> list[tuple[int, int]]:
        """Freie Bereiche zwischen dem, was direkt darin liegt: erste und letzte Adresse"""
        out = []
        start = self.first
        for child in self.children:
            if child.first > start:
                out.append((start, child.first - 1))
            start = child.last + 1
        if start <= self.last:
            out.append((start, self.last))
        return out


class Tree:
    """Alle Netze und übergeordneten Netze, ineinander einsortiert"""

    def __init__(self, parents: Iterable[NetParent], subnets: Iterable[NetSubnet]) -> None:
        rows: list[NetParent | NetSubnet] = [*parents, *subnets]
        self.parents: dict[int, Node] = {}
        self.subnets: dict[int, Node] = {}
        # Von links nach rechts, das größere zuerst: So steht jedes vor dem, was darin liegt
        self.nodes = sorted(
            (Node(row, ipaddress.ip_network(row.cidr)) for row in rows),
            key=lambda node: (node.network.version, node.first, node.network.prefixlen),
        )
        open_: list[Node] = []
        for node in self.nodes:
            while open_ and (
                open_[-1].network.version != node.network.version or open_[-1].last < node.first
            ):
                open_.pop()
            if open_:
                node.above = open_[-1]
                node.above.children.append(node)
            if node.is_parent:
                self.parents[node.row.id] = node
                open_.append(node)
                continue
            self.subnets[node.row.id] = node
            for around in open_:
                around.nets += 1
                around.planned += node.network.num_addresses


def address_text(version: int, number: int) -> str:
    return str(ipaddress.IPv4Address(number) if version == 4 else ipaddress.IPv6Address(number))


def fitting(version: int, first: int, last: int, prefix: int) -> str | None:
    """Erstes Netz dieser Größe in einem freien Bereich"""
    size = 1 << ((32 if version == 4 else 128) - prefix)
    start = -(-first // size) * size
    return f"{address_text(version, start)}/{prefix}" if start + size - 1 <= last else None


def sizes(version: int, first: int, last: int) -> list[str]:
    """Je Größe das erste Netz, das in einen freien Bereich passt, das größte zuerst"""
    smallest = 30 if version == 4 else 64
    found = (fitting(version, first, last, prefix) for prefix in range(8, smallest + 1))
    return [cidr for cidr in found if cidr is not None]
