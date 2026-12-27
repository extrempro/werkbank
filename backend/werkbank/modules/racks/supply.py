"""Stromweg: vom Gerät über Steckdosenleisten bis zur USV, nur aus den eingetragenen Kabeln.

In welche Richtung ein Stromkabel fließt, sagen seine beiden Enden: Ein Anschluss kann als Eingang
oder Ausgang eingetragen sein. Geräte, die Strom nur verbrauchen, haben immer Eingänge, das muss
niemand eintragen. Bei Steckdosenleiste und USV wird nie geraten: Weiß es keins der beiden Enden,
bleibt das Kabel ohne Richtung, und die Oberfläche sagt, was einzutragen ist.
"""

from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Literal, NamedTuple

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.racks.models import Rack, RackDevice, RackPort, RackPortGroup

Flow = Literal["", "eingang", "ausgang"]
POWER = "strom"
IN: Flow = "eingang"
OUT: Flow = "ausgang"
FLOWS: dict[str, str] = {IN: "Eingang", OUT: "Ausgang"}
UPS = "usv"
# Verteilen Strom: Ihre Anschlüsse können beides sein
SPREADERS = {"leiste", UPS}
# Mehr zeigt der Weg nicht; so viele Leisten hintereinander gibt es nicht
MAX_DEPTH = 10
MAX_ROUTES = 12

# Womit ein Weg aufhört: an der USV; an einem Gerät, an dessen Eingang nichts steckt; an einem, bei
# dem der Eingang nicht eingetragen ist; im Kreis; oder er ist länger als gezeigt
End = Literal["usv", "offen", "unklar", "kreis", "mehr"]


class Port(NamedTuple):
    id: int
    device_id: int
    device_kind: str
    flow: str
    cable_id: int | None

    @property
    def way(self) -> str:
        """Eingang, Ausgang oder leer: unbekannt"""
        return self.flow or ("" if self.device_kind in SPREADERS else IN)


class Link(NamedTuple):
    """Ein Kabel mit Richtung: vom Ausgang zum Eingang"""

    source: Port
    sink: Port


@dataclass
class Route:
    """Anschlüsse vom Verbraucher zur Quelle: Netzteil, Dose, Eingang der Leiste, Ausgang der USV"""

    ports: list[int]
    end: End


@dataclass
class Feeds:
    """Woher ein Gerät seinen Strom hat"""

    ups: set[int] = field(default_factory=set)
    # Mindestens ein Weg endet nicht an einer USV
    other: bool = False


def _link(a: Port, b: Port) -> Link | None:
    if (a.way == IN and b.way != IN) or (b.way == OUT and a.way != OUT):
        return Link(source=b, sink=a)
    if (b.way == IN and a.way != IN) or (a.way == OUT and b.way != OUT):
        return Link(source=a, sink=b)
    return None


class Net:
    """Alle Stromkabel eines Raums. Kabel bleiben im Raum, mehr braucht kein Weg."""

    def __init__(self, ports: Iterable[Port]) -> None:
        self.ports = {port.id: port for port in ports}
        self.of_device: dict[int, list[Port]] = {}
        ends: dict[int, list[Port]] = {}
        for port in self.ports.values():
            self.of_device.setdefault(port.device_id, []).append(port)
            if port.cable_id is not None:
                ends.setdefault(port.cable_id, []).append(port)
        self.links: dict[int, Link] = {}
        # Geräte an Kabeln, deren Richtung offen ist
        self.unclear: set[int] = set()
        self.into: dict[int, list[Link]] = {}
        self.out_of: dict[int, list[Link]] = {}
        for cable_id, pair in ends.items():
            if len(pair) != 2:
                continue
            link = _link(*pair)
            if link is None:
                self.unclear.update(port.device_id for port in pair)
                continue
            self.links[cable_id] = link
            self.into.setdefault(link.sink.device_id, []).append(link)
            self.out_of.setdefault(link.source.device_id, []).append(link)

    def dead_end(self, device_id: int) -> End:
        """Warum es hinter einem Gerät ohne ankommenden Strom nicht weitergeht"""
        ways = [port.way for port in self.of_device.get(device_id, [])]
        return "unklar" if device_id in self.unclear or IN not in ways else "offen"

    def routes(self, cable_id: int) -> list[Route]:
        """Alle Wege vom Verbraucher an diesem Kabel bis zur USV; mehrere, wenn eine Leiste
        mehrere Eingänge hat."""
        out: list[Route] = []

        def climb(link: Link, before: list[int], seen: frozenset[int]) -> None:
            if len(out) >= MAX_ROUTES:
                return
            ports = [*before, link.sink.id, link.source.id]
            device = link.source.device_id
            further = self.into.get(device, [])
            if link.source.device_kind == UPS:
                out.append(Route(ports, "usv"))
            elif device in seen:
                out.append(Route(ports, "kreis"))
            elif not further:
                out.append(Route(ports, self.dead_end(device)))
            elif len(seen) >= MAX_DEPTH:
                out.append(Route(ports, "mehr"))
            else:
                for one in further:
                    climb(one, ports, seen | {device})

        if (start := self.links.get(cable_id)) is not None:
            climb(start, [], frozenset({start.sink.device_id}))
        return out

    def feeds(self, device_id: int) -> Feeds:
        """Alle USVs, an denen ein Gerät hängt, auch über mehrere Leisten"""
        found = Feeds(other=device_id in self.unclear)
        seen = {device_id}
        open_ends = [device_id]
        while open_ends:
            for link in self.into.get(open_ends.pop(), []):
                source = link.source
                if source.device_kind == UPS:
                    found.ups.add(source.device_id)
                elif source.device_id not in seen:
                    seen.add(source.device_id)
                    open_ends.append(source.device_id)
                    if not self.into.get(source.device_id):
                        found.other = True
        return found

    def loads(self, device_id: int) -> dict[int, list[int]]:
        """Was an einem Gerät hängt, mit den Leisten dazwischen. Hinter einer weiteren USV ist
        Schluss: Was dort hängt, hält sie selbst."""
        out: dict[int, set[int]] = {}
        seen = {device_id}
        open_ends = [device_id]
        while open_ends:
            here = open_ends.pop(0)
            for link in self.out_of.get(here, []):
                sink = link.sink
                if sink.device_id == device_id:
                    continue
                if sink.device_kind != "leiste":
                    via = out.setdefault(sink.device_id, set())
                    if here != device_id:
                        via.add(here)
                if sink.device_kind != UPS and sink.device_id not in seen:
                    seen.add(sink.device_id)
                    open_ends.append(sink.device_id)
        return {device: sorted(via) for device, via in out.items()}

    def free_inputs(self, device_id: int) -> int:
        return sum(
            port.way == IN and port.cable_id is None for port in self.of_device.get(device_id, [])
        )


def net_of_room(db: Session, room_id: int) -> Net:
    rows = db.execute(
        select(
            RackPort.id,
            RackPortGroup.device_id,
            RackDevice.kind,
            RackPortGroup.flow,
            RackPort.cable_id,
        )
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .join(RackDevice, RackDevice.id == RackPortGroup.device_id)
        .join(Rack, Rack.id == RackDevice.rack_id)
        .where(Rack.room_id == room_id, RackPortGroup.kind == POWER)
        .order_by(RackPortGroup.sort, RackPortGroup.id, RackPort.number)
    )
    return Net(Port._make(row) for row in rows)
