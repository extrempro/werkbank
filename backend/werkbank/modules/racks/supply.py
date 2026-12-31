"""Stromweg: vom Gerät über Steckdosenleisten bis zur USV, nur aus den eingetragenen Kabeln.

In welche Richtung ein Stromkabel fließt, sagen seine beiden Enden: Ein Anschluss kann als Eingang
oder Ausgang eingetragen sein. Geräte, die Strom nur verbrauchen, haben immer Eingänge, das muss
niemand eintragen. Bei Steckdosenleiste und USV wird nie geraten: Weiß es keins der beiden Enden,
bleibt das Kabel ohne Richtung, und die Oberfläche sagt, was einzutragen ist.
"""

from collections.abc import Callable, Collection, Iterable
from dataclasses import dataclass, field
from typing import Literal, NamedTuple

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.racks.models import Rack, RackDevice, RackPort, RackPortGroup, device_room

Flow = Literal["", "eingang", "ausgang"]
POWER = "strom"
IN: Flow = "eingang"
OUT: Flow = "ausgang"
FLOWS: dict[str, str] = {IN: "Eingang", OUT: "Ausgang"}
# Steckerform am Gerät → Richtung: In C13 und C19 steckt ein Verbraucher, in C14 und C20 die
# Zuleitung
PLUGS: dict[str, Flow] = {"C13": OUT, "C14": IN, "C19": OUT, "C20": IN, "Schuko": OUT}
# Formen bei LWL: Schächte für Module, danach feste Buchsen. Eine Richtung haben sie nicht
FIBER = "lwl"
FIBER_SLOTS = ("SFP", "QSFP")
FIBER_SOCKETS = ("LC", "SC", "ST", "E2000", "MPO")
Plug = Literal[
    "", "C13", "C14", "C19", "C20", "Schuko", "SFP", "QSFP", "LC", "SC", "ST", "E2000", "MPO"
]
# Steckerform → Art, zu der sie gehört
PLUG_KINDS: dict[str, str] = {
    **dict.fromkeys(PLUGS, POWER),
    **dict.fromkeys((*FIBER_SLOTS, *FIBER_SOCKETS), FIBER),
}


def flow_of(plug: str) -> Flow:
    """Richtung, die mit der Steckerform feststeht; bei LWL gibt es keine"""
    return PLUGS.get(plug, "")


def not_at_kind(plug: str) -> str:
    """Warum eine Steckerform nicht zur Art passt"""
    where = "Stromanschlüssen" if PLUG_KINDS[plug] == POWER else "LWL-Anschlüssen"
    return f"{plug} gibt es nur an {where}."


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


# Was passiert, wenn eine USV ausfällt: „nur“: ohne Strom; „geteilt“: hängt über eine Leiste mit
# mehreren Eingängen an mehreren USVs, und welche Dose zu welchem Eingang gehört, weiß niemand;
# „offen“: ein weiterer Weg ist nicht bis zu einer USV eingetragen; „sicher“: ein anderer Anschluss
# hängt ganz an einer anderen USV; leer: keine USV bekannt
Safety = Literal["", "nur", "geteilt", "offen", "sicher"]
WORST: tuple[Safety, ...] = ("nur", "geteilt", "offen", "sicher")


@dataclass
class Reach:
    """Womit ein Gerät oder eine Leiste laut den Kabeln versorgt wird"""

    ups: set[int] = field(default_factory=set)
    # Ein Weg endet vor einer USV
    open: bool = False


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
        self.kinds = {port.device_id: port.device_kind for port in self.ports.values()}
        self.ups = {device for device, kind in self.kinds.items() if kind == UPS}
        self.links: dict[int, Link] = {}
        # Geräte an Kabeln, deren Richtung offen ist
        self.unclear: set[int] = set()
        self.into: dict[int, list[Link]] = {}
        self.out_of: dict[int, list[Link]] = {}
        # Mehrere Kabel zum selben Gerät zählen hier einmal
        self.sinks: dict[int, dict[int, None]] = {}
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
            self.sinks.setdefault(link.source.device_id, {})[link.sink.device_id] = None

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

    def reach(self) -> dict[int, Reach]:
        """Je Gerät, das Strom weitergibt: alle USVs dahinter. Einmal von den Quellen abwärts,
        damit auch ein Raum voller hintereinander gesteckter Leisten schnell gerechnet ist."""
        out = {device: Reach() for device in self.out_of}

        def spread(start: int, mark: Callable[[Reach], None]) -> None:
            seen = {start}
            open_ends = [start]
            while open_ends:
                device = open_ends.pop()
                mark(out[device])
                for sink in self.sinks.get(device, ()):
                    # Eine USV versorgt alles hinter sich selbst
                    if sink not in seen and sink in out and sink not in self.ups:
                        seen.add(sink)
                        open_ends.append(sink)

        for device in out:
            if device in self.ups:
                spread(device, lambda reach, ups=device: reach.ups.add(ups))  # type: ignore[misc]
        for device in out:
            if device not in self.ups and device not in self.into:
                spread(device, lambda reach: setattr(reach, "open", True))
        for reach in out.values():
            # Im Kreis verkabelt, ohne Quelle
            reach.open = reach.open or not reach.ups
        return out

    def inputs(self, device_id: int, reach: dict[int, Reach]) -> list[Reach]:
        """Je Kabel an einem Eingang: woher der Strom kommt"""
        found = [reach[link.source.device_id] for link in self.into.get(device_id, [])]
        if device_id in self.unclear:
            found.append(Reach(open=True))
        return found

    def below(self, device_id: int) -> tuple[dict[int, set[int]], set[int]]:
        """Was an einem Gerät hängt, je Gerät mit der Leiste, an der es steckt, und alle Geräte
        auf dem Weg. Hinter einer weiteren USV ist Schluss: Was dort hängt, hält sie selbst."""
        out: dict[int, set[int]] = {}
        seen = {device_id}
        open_ends = [device_id]
        while open_ends:
            here = open_ends.pop(0)
            for sink in self.sinks.get(here, ()):
                if sink == device_id:
                    continue
                if self.kinds[sink] != "leiste":
                    via = out.setdefault(sink, set())
                    if here != device_id:
                        via.add(here)
                if sink not in seen:
                    seen.add(sink)
                    if sink not in self.ups:
                        open_ends.append(sink)
        return out, seen

    def above(self, device_id: int) -> set[int]:
        """Alles, was ein Gerät versorgt, bis zur nächsten USV"""
        seen = {device_id}
        open_ends = [device_id]
        while open_ends:
            for link in self.into.get(open_ends.pop(), []):
                source = link.source.device_id
                if source not in seen:
                    seen.add(source)
                    if source not in self.ups:
                        open_ends.append(source)
        return seen

    def missing(self, devices: Iterable[int]) -> set[int]:
        """Leisten und USVs darunter, bei denen eine Stromrichtung fehlt oder nicht passt"""
        return {
            device
            for device in devices
            if device in self.unclear
            or (
                self.kinds.get(device) == "leiste"
                and device not in self.into
                and self.dead_end(device) == "unklar"
            )
        }

    def free_inputs(self, device_id: int) -> int:
        return sum(
            port.way == IN and port.cable_id is None for port in self.of_device.get(device_id, [])
        )


def safety(inputs: Collection[Reach], ups: int) -> Safety:
    """Hat ein Gerät noch Strom, wenn diese USV aus ist? Im Zweifel nicht."""
    if any(ups not in one.ups and one.ups and not one.open for one in inputs):
        return "sicher"
    if any(one.open for one in inputs):
        return "offen"
    return "geteilt" if any(len(one.ups) > 1 for one in inputs) else "nur"


def worst(inputs: Collection[Reach]) -> Safety:
    """Über alle USVs des Geräts: der ungünstigste Fall"""
    found = {safety(inputs, ups) for one in inputs for ups in one.ups}
    return next((one for one in WORST if one in found), "")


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
        .outerjoin(Rack, Rack.id == RackDevice.rack_id)
        .where(device_room == room_id, RackPortGroup.kind == POWER)
        .order_by(RackPortGroup.sort, RackPortGroup.id, RackPort.number)
    )
    return Net(Port._make(row) for row in rows)
