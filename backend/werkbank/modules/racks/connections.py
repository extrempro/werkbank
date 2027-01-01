"""Verbindungen von Ende zu Ende: gesteckte Kabel, feste Leitungen und Leitungen in einen Raum
hintereinander, einmal für alle Anschlüsse gerechnet.

Den Weg eines einzelnen Anschlusses liest cables.py aus der Datenbank; für eine ganze Liste wären
das zu viele Abfragen. Beide folgen denselben Regeln.
"""

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal

from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from werkbank.modules.racks.cables import MAX_STOPS, PATCH, PortRef, has_line, port_refs
from werkbank.modules.racks.cassette_link import fiber_in
from werkbank.modules.racks.common import area_ids
from werkbank.modules.racks.models import KINDS, RackCable, RackCassette, RackPort, RackRun
from werkbank.modules.racks.ports import kind_text, plug_name
from werkbank.modules.racks.supply import POWER

# An diesen Geräten sucht man zuerst: Hier fängt eine Verbindung an
NETWORK_KINDS = ("switch", "router", "firewall")
# Strom steht wie gesteckt: vom Verbraucher zur Quelle
SOURCES = {"leiste": 1, "usv": 2}


class CableEnd(BaseModel):
    port_id: int
    # Name des Anschlusses, z. B. „SFP 1“ oder „5“
    port: str
    # Beschriftung, z. B. die Nummer der Dose
    label: str
    device_id: int
    device: str
    device_kind: str
    patch: bool
    place: str
    # Steckerform, z. B. „RJ45“ oder „LC“; leer: nicht angegeben
    plug: str


class LinkOut(BaseModel):
    """Wie in `ViaOut` (cables.py): bei einer Leitung in den Raum ist `id` der Anschluss am Gerät"""

    type: Literal["kabel", "strecke", "leitung"]
    id: int
    name: str
    no: int | None
    # Fasertyp bei LWL; leer: nicht angegeben
    fiber: str = ""


class ConnectionStop(CableEnd):
    kind_text: str
    room_id: int | None
    # Access Point auf dem Grundriss, der hier aufgelegt ist
    access_point: str
    # Verbindung von der Station davor; bei der ersten leer
    via: LinkOut | None


class ConnectionOut(BaseModel):
    # Kleinste Kennung der Anschlüsse: Jeder Anschluss liegt in höchstens einer Verbindung
    id: int
    kind: str
    kind_text: str
    stops: list[ConnectionStop]
    # Patchfeld am Rand, hinter dem nichts eingetragen ist
    open_ends: list[int]
    # Bereiche aller Geräte auf dem Weg
    areas: list[int]
    # Das neueste Kabel; None: nur eine Leitung in den Raum
    created_at: datetime | None


@dataclass
class Net:
    """Alle verbundenen Anschlüsse, einmal gelesen"""

    refs: dict[int, PortRef] = field(default_factory=dict)
    cables: dict[int, list[PortRef]] = field(default_factory=dict)
    runs: dict[tuple[int, int], list[PortRef]] = field(default_factory=dict)
    names: dict[int, str] = field(default_factory=dict)
    # Fasertyp je fester Leitung und je Kabel
    run_fibers: dict[int, str] = field(default_factory=dict)
    cable_fibers: dict[int, str] = field(default_factory=dict)

    def beyond(self, start: PortRef) -> tuple[PortRef, list[str]] | None:
        """Ab der Rückseite von `start` bis zum letzten Anschluss des Wegs, dazu die Namen der
        festen Leitungen"""
        ref, front, seen, passed = start, False, {start.id}, list[str]()
        while len(seen) < MAX_STOPS and (found := self.step(ref, front)) is not None:
            far, link, far_front = found
            # Im Kreis gesteckt: beim ersten bekannten Anschluss ist Schluss
            if far.id in seen:
                break
            if link.type == "strecke":
                passed.append(link.name)
            seen.add(far.id)
            ref, front = far, far_front
        return (ref, passed) if ref is not start else None

    def step(self, ref: PortRef, front: bool) -> tuple[PortRef, LinkOut, bool] | None:
        """Nächste Station, die Verbindung dorthin und ob es dort vorn weitergeht"""
        line = ref.panel_port_id if front else ref.line_port_id
        if line is not None:
            far = self.refs.get(line)
            own = ref.id if front else line
            link = LinkOut(type="leitung", id=own, name="", no=None)
            return (far, link, front) if far else None
        if front:
            cable = ref.cable_id or 0
            ends = self.cables.get(cable, [])
            link = LinkOut(type="kabel", id=cable, name="", no=None)
            link.fiber = self.cable_fibers.get(cable, "")
        else:
            run, no = ref.run_id or 0, ref.run_no or 0
            ends = self.runs.get((run, no), [])
            link = LinkOut(type="strecke", id=run, name=self.names.get(run, ""), no=no)
            link.fiber = self.run_fibers.get(run, "")
        far = next((end for end in ends if end.id != ref.id), None)
        return (far, link, not front) if far else None


def cable_fibers(db: Session) -> dict[int, str]:
    """Fasertyp je Kabel; bei einem aus einer Kassette gilt deren Typ. Ohne Angabe fehlt es."""
    own = select(RackCable.id, RackCable.fiber).where(RackCable.fiber != "")
    boxed = select(RackCassette.cable_id, RackCassette.cable).where(
        RackCassette.cable_id.is_not(None)
    )
    found = {cable_id: fiber for cable_id, fiber in db.execute(own)}
    found |= {cable_id or 0: fiber_in(cable) for cable_id, cable in db.execute(boxed)}
    return found


def read_net(db: Session) -> Net:
    net = Net()
    for run_id, name, fiber in db.execute(select(RackRun.id, RackRun.name, RackRun.fiber)):
        net.names[run_id], net.run_fibers[run_id] = name, fiber
    net.cable_fibers = cable_fibers(db)
    linked = or_(
        RackPort.cable_id.is_not(None),
        RackPort.run_id.is_not(None),
        RackPort.panel_port_id.is_not(None),
        has_line,
    )
    for ref in port_refs(db, linked):
        net.refs[ref.id] = ref
        if ref.cable_id is not None:
            net.cables.setdefault(ref.cable_id, []).append(ref)
        if ref.run_id is not None:
            net.runs.setdefault((ref.run_id, ref.run_no or 0), []).append(ref)
    return net


def end_of(ref: PortRef) -> CableEnd:
    return CableEnd(
        port_id=ref.id,
        port=ref.name,
        label=ref.label,
        device_id=ref.device_id,
        device=ref.device,
        device_kind=ref.device_kind,
        patch=ref.device_kind == PATCH,
        place=ref.place,
        plug=plug_name(ref.kind, ref.plug),
    )


@dataclass
class _Chain:
    """`links[n]` verbindet `refs[n]` mit `refs[n + 1]`"""

    refs: list[PortRef]
    links: list[LinkOut]
    ring: bool = False

    def turned(self) -> _Chain:
        return _Chain(self.refs[::-1], self.links[::-1], self.ring)


def _walk(net: Net, start: PortRef, front: bool) -> _Chain:
    chain = _Chain([start], [])
    seen = {start.id}
    while (found := net.step(chain.refs[-1], front)) is not None:
        far, link, front = found
        if far.id in seen:
            chain.ring = True
            break
        seen.add(far.id)
        chain.refs.append(far)
        chain.links.append(link)
    return chain


def _chain(net: Net, start: PortRef) -> _Chain:
    right = _walk(net, start, front=True)
    # Im Kreis verbunden: Die eine Richtung zeigt schon alles
    if right.ring:
        return right
    left = _walk(net, start, front=False).turned()
    return _Chain(left.refs[:-1] + right.refs, left.links + right.links)


def _first(ref: PortRef) -> tuple[int, str, int]:
    """Welches Ende vorn steht: das kleinere. Patchfelder nur, wenn es nichts anderes gibt."""
    if ref.device_kind == PATCH:
        rank = 3
    elif ref.kind == POWER:
        rank = SOURCES.get(ref.device_kind, 0)
    else:
        rank = int(ref.device_kind not in NETWORK_KINDS)
    return rank, ref.device.casefold(), ref.id


def _open(ref: PortRef) -> bool:
    return ref.device_kind == PATCH and not ref.plan_place and not ref.label


def _out(chain: _Chain, cables: dict[int, RackCable]) -> ConnectionOut:
    if _first(chain.refs[-1]) < _first(chain.refs[0]):
        chain = chain.turned()
    refs = chain.refs
    inside = [cables[link.id] for link in chain.links if link.type == "kabel" and link.id in cables]
    for link in chain.links:
        if link.type == "kabel" and link.id in cables:
            link.name = cables[link.id].label
    return ConnectionOut(
        id=min(ref.id for ref in refs),
        kind=refs[0].kind,
        kind_text=kind_text(refs[0].kind),
        stops=[
            ConnectionStop(
                **end_of(ref).model_dump(),
                kind_text=KINDS.get(ref.device_kind, ref.device_kind),
                room_id=ref.room_id,
                access_point=ref.plan_place or "",
                via=via,
            )
            for ref, via in zip(refs, [None, *chain.links], strict=True)
        ],
        open_ends=[] if chain.ring else [ref.id for ref in (refs[0], refs[-1]) if _open(ref)],
        areas=area_ids(refs),
        created_at=max((cable.created_at for cable in inside), default=None),
    )


def connections_of(net: Net, cables: Iterable[RackCable]) -> list[ConnectionOut]:
    """Nummern einer festen Leitung, an denen nirgends etwas steckt, sind keine Verbindung."""
    by_id = {cable.id: cable for cable in cables}
    done: set[int] = set()
    out = []
    for ref in net.refs.values():
        if ref.id in done:
            continue
        chain = _chain(net, ref)
        done |= {stop.id for stop in chain.refs}
        if any(link.type != "strecke" for link in chain.links):
            out.append(_out(chain, by_id))
    return out
