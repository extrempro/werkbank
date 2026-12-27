"""Raumansicht mit Kabeln: alle Anschlüsse eines Raums, was darin steckt und wohin Strecken führen.

Die Anordnung zeichnet der Browser; hier steht nur, was zusammengehört. Lesen darf das, wer Racks
lesen darf, wie beim Weg eines einzelnen Anschlusses.
"""

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.racks.models import (
    Rack,
    RackCable,
    RackDevice,
    RackPort,
    RackPortGroup,
    RackRun,
)
from werkbank.modules.racks.ports import port_name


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


class WiredCable(BaseModel):
    id: int
    label: str
    a: int
    b: int


class WiredLine(BaseModel):
    """Eine Nummer einer Strecke, von einem Anschluss in diesem Raum aus."""

    run_id: int
    run: str
    no: int
    a: int
    b: int
    # Raum am anderen Ende; None: auch in diesem Raum
    room_id: int | None
    room: str


class WiringOut(BaseModel):
    ports: list[WiredPort]
    cables: list[WiredCable]
    lines: list[WiredLine]


def _ports(db: Session, room_id: int) -> list[tuple[RackPort, RackPortGroup]]:
    rows = db.execute(
        select(RackPort, RackPortGroup)
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .join(RackDevice, RackDevice.id == RackPortGroup.device_id)
        .join(Rack, Rack.id == RackDevice.rack_id)
        .where(Rack.room_id == room_id)
        .order_by(RackDevice.id, RackPortGroup.sort, RackPortGroup.id, RackPort.number)
    )
    return [(port, group) for port, group in rows]


def _cables(db: Session, ports: list[RackPort]) -> list[WiredCable]:
    ends: dict[int, list[int]] = {}
    for port in ports:
        if port.cable_id is not None:
            ends.setdefault(port.cable_id, []).append(port.id)
    labels = {
        row.id: row.label for row in db.scalars(select(RackCable).where(RackCable.id.in_(ends)))
    }
    # Beide Enden stecken im selben Raum; ein halbes Kabel entsteht nur zwischen zwei Abfragen
    return [
        WiredCable(id=cable_id, label=labels[cable_id], a=pair[0], b=pair[1])
        for cable_id, pair in sorted(ends.items())
        if len(pair) == 2 and cable_id in labels
    ]


def _lines(
    db: Session, ports: list[RackPort], room_id: int, rooms: dict[int, str]
) -> list[WiredLine]:
    here = [(port, port.run_id) for port in ports if port.run_id is not None]
    run_ids = {run_id for _, run_id in here}
    if not run_ids:
        return []
    names = {run.id: run.name for run in db.scalars(select(RackRun).where(RackRun.id.in_(run_ids)))}
    ends: dict[tuple[int | None, int | None], list[tuple[int, int | None]]] = {}
    for port_id, run_id, run_no, port_room in db.execute(
        select(RackPort.id, RackPort.run_id, RackPort.run_no, Rack.room_id)
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .join(RackDevice, RackDevice.id == RackPortGroup.device_id)
        .outerjoin(Rack, Rack.id == RackDevice.rack_id)
        .where(RackPort.run_id.in_(run_ids))
    ).all():
        ends.setdefault((run_id, run_no), []).append((port_id, port_room))
    out = []
    for port, run in here:
        for other, end_room in ends.get((run, port.run_no), []):
            inside = end_room == room_id
            # Liegt beides hier, genügt die Strecke einmal
            if other == port.id or (inside and other < port.id) or run not in names:
                continue
            out.append(
                WiredLine(
                    run_id=run,
                    run=names[run],
                    no=port.run_no or 0,
                    a=port.id,
                    b=other,
                    room_id=None if inside else end_room,
                    room="" if inside else rooms.get(end_room or 0, "ohne Raum"),
                )
            )
    return out


def wiring_of(db: Session, room_id: int, rooms: dict[int, str]) -> WiringOut:
    rows = _ports(db, room_id)
    ports = [port for port, _ in rows]
    return WiringOut(
        ports=[
            WiredPort(
                id=port.id,
                device_id=group.device_id,
                group_id=group.id,
                number=port.number,
                name=port_name(group.prefix, port.number),
                label=port.label,
                kind=group.kind,
                side=group.side,
                rows=group.rows,
                cable_id=port.cable_id,
            )
            for port, group in rows
        ],
        cables=_cables(db, ports),
        lines=_lines(db, ports, room_id, rooms),
    )
