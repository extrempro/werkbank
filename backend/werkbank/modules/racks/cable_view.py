"""Raumansicht mit Kabeln: alle Anschlüsse eines Raums, was darin steckt, wohin es weitergeht.

Die Anordnung zeichnet der Browser; hier steht nur, was zusammengehört. Lesen darf das, wer Racks
lesen darf, wie beim Weg eines einzelnen Anschlusses.
"""

from typing import NamedTuple

from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from werkbank.modules.inventory.models import InventoryRoom
from werkbank.modules.racks.cables import port_refs
from werkbank.modules.racks.cassette_link import FrameOut, fibers_of, frames_in
from werkbank.modules.racks.models import (
    Rack,
    RackCable,
    RackDevice,
    RackPort,
    RackPortGroup,
    RackRun,
)
from werkbank.modules.racks.ports import port_name
from werkbank.modules.racks.room_names import room_title, shown_name


class WiredPort(BaseModel):
    id: int
    device_id: int
    group_id: int
    number: int
    name: str
    label: str
    kind: str
    # Seite des Geräts, nicht des Racks
    side: str
    rows: int
    cable_id: int | None
    # Fasertyp des Kabels darin; leer: Kupfer, Strom, nicht angegeben oder frei
    fiber: str


class WiredCable(BaseModel):
    id: int
    label: str
    a: int
    b: int


class WiredLine(BaseModel):
    """Eine Nummer einer festen Leitung, von einem Anschluss in diesem Raum aus."""

    run_id: int
    run: str
    no: int
    a: int
    b: int
    # Raum am anderen Ende; None: auch in diesem Raum
    room_id: int | None
    room: str
    fiber: str


class WiredOutside(BaseModel):
    """Kabel oder Leitung zu einem Gerät, das ohne Rack in diesem oder einem anderen Raum steht;
    im Rack ist es nicht zu zeichnen."""

    # None: Leitung, hinten am Patchfeld aufgelegt
    cable_id: int | None
    label: str
    a: int
    b: int
    device: str
    port: str
    room: str


class WiringOut(BaseModel):
    ports: list[WiredPort]
    cables: list[WiredCable]
    lines: list[WiredLine]
    outside: list[WiredOutside]
    # Rahmen mit Kassetten; das Kabel läuft durch seine Kassette
    frames: list[FrameOut] = []


class _Port(NamedTuple):
    """Nur die nötigen Spalten: Ein Raum kann viele tausend Anschlüsse haben."""

    id: int
    number: int
    label: str
    cable_id: int | None
    run_id: int | None
    run_no: int | None
    group_id: int
    device_id: int
    prefix: str
    kind: str
    side: str
    rows: int


def _ports(db: Session, room_id: int) -> list[_Port]:
    rows = db.execute(
        select(
            RackPort.id,
            RackPort.number,
            RackPort.label,
            RackPort.cable_id,
            RackPort.run_id,
            RackPort.run_no,
            RackPortGroup.id,
            RackPortGroup.device_id,
            RackPortGroup.prefix,
            RackPortGroup.kind,
            RackPortGroup.side,
            RackPortGroup.rows,
        )
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .join(RackDevice, RackDevice.id == RackPortGroup.device_id)
        .join(Rack, Rack.id == RackDevice.rack_id)
        .where(Rack.room_id == room_id)
        .order_by(RackDevice.id, RackPortGroup.sort, RackPortGroup.id, RackPort.number)
    )
    return [_Port._make(row) for row in rows]


def _cables(db: Session, ports: list[_Port]) -> list[WiredCable]:
    ends: dict[int, list[int]] = {}
    for port in ports:
        if port.cable_id is not None:
            ends.setdefault(port.cable_id, []).append(port.id)
    labels = {
        row.id: row.label for row in db.scalars(select(RackCable).where(RackCable.id.in_(ends)))
    }
    # Fehlt ein Ende, steht das Gerät dort in keinem Rack dieses Raums (_outside)
    return [
        WiredCable(id=cable_id, label=labels[cable_id], a=pair[0], b=pair[1])
        for cable_id, pair in sorted(ends.items())
        if len(pair) == 2 and cable_id in labels
    ]


def _lines(db: Session, ports: list[_Port], room_id: int, rooms: dict[int, str]) -> list[WiredLine]:
    here = [(port, port.run_id) for port in ports if port.run_id is not None]
    run_ids = {run_id for _, run_id in here}
    if not run_ids:
        return []
    runs = {run.id: run for run in db.scalars(select(RackRun).where(RackRun.id.in_(run_ids)))}
    ends: dict[tuple[int | None, int | None], list[tuple[int, int | None, str]]] = {}
    for port_id, run_id, run_no, port_room, room_name, room_kind in db.execute(
        select(
            RackPort.id,
            RackPort.run_id,
            RackPort.run_no,
            Rack.room_id,
            InventoryRoom.name,
            InventoryRoom.kind,
        )
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .join(RackDevice, RackDevice.id == RackPortGroup.device_id)
        .outerjoin(Rack, Rack.id == RackDevice.rack_id)
        # Nur ohne Rack: Dieses Ende ist nicht zu zeichnen, der Raum steht als Text dabei
        .outerjoin(InventoryRoom, InventoryRoom.id == RackDevice.room_id)
        .where(RackPort.run_id.in_(run_ids))
    ).all():
        loose = room_title(shown_name(room_name, room_kind)) if room_name is not None else ""
        ends.setdefault((run_id, run_no), []).append((port_id, port_room, loose))
    out = []
    for port, run in here:
        for other, end_room, loose in ends.get((run, port.run_no), []):
            inside = end_room == room_id
            # Liegt beides hier, genügt die Leitung einmal
            if other == port.id or (inside and other < port.id) or run not in runs:
                continue
            out.append(
                WiredLine(
                    run_id=run,
                    run=runs[run].name,
                    no=port.run_no or 0,
                    a=port.id,
                    b=other,
                    room_id=None if inside else end_room,
                    room="" if inside else loose or rooms.get(end_room or 0, "ohne Raum"),
                    fiber=runs[run].fiber,
                )
            )
    return out


def _outside(db: Session, ports: list[_Port], cables: list[WiredCable]) -> list[WiredOutside]:
    own = {port.id for port in ports}
    whole = {cable.id for cable in cables}
    half = {
        port.cable_id: port.id
        for port in ports
        if port.cable_id is not None and port.cable_id not in whole
    }
    far = port_refs(
        db,
        or_(RackPort.cable_id.in_(half), RackPort.panel_port_id.in_(own)),
        RackPort.id.not_in(own),
    )
    labels = {
        row.id: row.label for row in db.scalars(select(RackCable).where(RackCable.id.in_(half)))
    }
    out = []
    for ref in far:
        ends = [(ref.cable_id, half.get(ref.cable_id or 0))]
        ends.append((None, ref.panel_port_id if ref.panel_port_id in own else None))
        out += [
            WiredOutside(
                cable_id=cable_id,
                label=labels.get(cable_id or 0, ""),
                a=port_id,
                b=ref.id,
                device=ref.device,
                port=ref.name,
                room=ref.room_text,
            )
            for cable_id, port_id in ends
            if port_id is not None
        ]
    return out


def _fibers(db: Session, cable_ids: set[int]) -> dict[int, str]:
    """Fasertyp je Kabel, soweit angegeben; bei einem aus einer Kassette gilt deren Typ."""
    rows = db.execute(
        select(RackCable.id, RackCable.fiber).where(
            RackCable.id.in_(cable_ids), RackCable.fiber != ""
        )
    )
    return {cable_id: fiber for cable_id, fiber in rows} | fibers_of(db, cable_ids)


def wiring_of(db: Session, room_id: int, rooms: dict[int, str]) -> WiringOut:
    ports = _ports(db, room_id)
    cables = _cables(db, ports)
    fibers = _fibers(db, {port.cable_id for port in ports if port.cable_id is not None})
    return WiringOut(
        ports=[
            WiredPort(
                id=port.id,
                device_id=port.device_id,
                group_id=port.group_id,
                number=port.number,
                name=port_name(port.prefix, port.number),
                label=port.label,
                kind=port.kind,
                side=port.side,
                rows=port.rows,
                cable_id=port.cable_id,
                fiber=fibers.get(port.cable_id or 0, ""),
            )
            for port in ports
        ],
        cables=cables,
        lines=_lines(db, ports, room_id, rooms),
        outside=_outside(db, ports, cables),
        frames=frames_in(db, room_id),
    )
