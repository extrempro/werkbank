"""Liste aller Patchkabel über alle Räume, mit Excel-Export.

Zu jedem Kabel steht dabei, wohin es hinter dem Patchfeld weitergeht: durch die feste Leitung
(runs.py) bis zum letzten Gerät des Wegs. Verbinden und trennen geht am Gerät (cables.py).
"""

from collections.abc import Collection
from dataclasses import dataclass, field
from datetime import datetime

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.people import oid_of, user_oids
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.network.areas import OwnAreaRef
from werkbank.modules.network.responsible import Ref
from werkbank.modules.racks.cables import MAX_STOPS, PATCH, PortRef, port_refs
from werkbank.modules.racks.cassette_link import CassetteRef, frame_areas, ref_text, refs_of
from werkbank.modules.racks.common import (
    DbId,
    Reader,
    RoomRef,
    area_ids,
    audit,
    device_rooms,
    rack_access,
    refs,
    request_ip,
)
from werkbank.modules.racks.models import RackCable, RackPort, RackRun
from werkbank.modules.racks.ports import kind_text

router = APIRouter(prefix="/api/racks/kabel")
# Mehr als bei Mehrfachaktionen: Es gibt viel mehr Kabel als Geräte
EXPORT_MAX = 20_000


class CableEnd(BaseModel):
    port_id: int
    # Name des Anschlusses, z. B. „SFP 1“ oder „5“
    port: str
    # Beschriftung, z. B. die Nummer der Dose
    label: str
    device_id: int
    device: str
    patch: bool
    place: str


class CableNext(BaseModel):
    """Wohin es hinter einem Patchfeld weitergeht"""

    # Letzte Station des Wegs; None: Gleich hinter dem Anschluss liegt der Access Point
    end: CableEnd | None
    room_id: int | None
    # Namen der festen Leitungen auf dem Weg dorthin, jede einmal
    runs: list[str]
    # Access Point auf dem Grundriss, der dort aufgelegt ist
    access_point: str
    # An der letzten Station steckt vorn ein Kabel
    plugged: bool


class CableRow(BaseModel):
    id: int
    label: str
    kind: str
    kind_text: str
    # Raum des Endes im Rack; bei einem Gerät ohne Rack kann das andere woanders sein
    room_id: int | None
    other_room_id: int | None
    # Bereiche der beiden Geräte
    areas: list[int]
    # Geht es nur an einem Ende weiter, ist es `b`
    a: CableEnd
    b: CableEnd
    next: CableNext | None
    # Hinter `a`; nur zwischen zwei Patchfeldern, die beide weiterführen
    back: CableNext | None
    can_edit: bool
    # Aus einer Kassette: nur, wer auch den Rahmen pflegt
    can_rename: bool
    # Kassette, aus der es kommt; leer: loses Patchkabel
    cassette: CassetteRef | None
    created_at: datetime
    created_by: str
    created_by_oid: str | None


class CablesOut(BaseModel):
    cables: list[CableRow]
    # Räume, die in der Liste vorkommen
    rooms: list[RoomRef]
    # Zum Filtern, auch für die festen Leitungen
    areas: list[Ref]
    own_areas: list[OwnAreaRef]


# --- Weiter hinter dem Patchfeld --------------------------------------------------------------


@dataclass
class _Net:
    """Alle Anschlüsse mit Kabel oder fester Leitung, einmal gelesen. Der Weg jedes einzelnen
    Kabels aus der Datenbank (cables.py) wären bei einer ganzen Liste zu viele Abfragen."""

    cables: dict[int, list[PortRef]] = field(default_factory=dict)
    runs: dict[tuple[int, int], list[PortRef]] = field(default_factory=dict)
    # Anschluss am Patchfeld → Gerät ohne Rack, dessen Leitung dort hinten aufliegt
    lines: dict[int, PortRef] = field(default_factory=dict)
    names: dict[int, str] = field(default_factory=dict)

    def beyond(self, start: PortRef) -> tuple[PortRef, list[str]] | None:
        """Ab der Rückseite von `start` bis zum letzten Anschluss des Wegs"""
        ref, front, seen, passed = start, False, {start.id}, list[str]()
        while len(seen) < MAX_STOPS:
            if not front and (loose := self.lines.get(ref.id)) is not None:
                return loose, passed
            ends = (
                self.cables.get(ref.cable_id or 0, [])
                if front
                else self.runs.get((ref.run_id or 0, ref.run_no or 0), [])
            )
            far = next((end for end in ends if end.id != ref.id), None)
            # Im Kreis gesteckt: beim ersten bekannten Anschluss ist Schluss
            if far is None or far.id in seen:
                break
            if not front:
                passed.append(self.names.get(ref.run_id or 0, ""))
            seen.add(far.id)
            ref, front = far, not front
        return (ref, passed) if ref is not start else None


def _net(db: Session) -> _Net:
    net = _Net(
        names={run_id: name for run_id, name in db.execute(select(RackRun.id, RackRun.name))}
    )
    linked = or_(
        RackPort.cable_id.is_not(None),
        RackPort.run_id.is_not(None),
        RackPort.panel_port_id.is_not(None),
    )
    for ref in port_refs(db, linked):
        if ref.cable_id is not None:
            net.cables.setdefault(ref.cable_id, []).append(ref)
        if ref.run_id is not None:
            net.runs.setdefault((ref.run_id, ref.run_no or 0), []).append(ref)
        if ref.panel_port_id is not None:
            net.lines[ref.panel_port_id] = ref
    return net


# --- Lesen ------------------------------------------------------------------------------------


def _end(ref: PortRef) -> CableEnd:
    return CableEnd(
        port_id=ref.id,
        port=ref.name,
        label=ref.label,
        device_id=ref.device_id,
        device=ref.device,
        patch=ref.device_kind == PATCH,
        place=ref.place,
    )


def _next(net: _Net, ref: PortRef) -> CableNext | None:
    far = net.beyond(ref)
    last, runs = far or (ref, [])
    if far is None and not ref.plan_place:
        return None
    return CableNext(
        end=_end(last) if far else None,
        room_id=last.room_id,
        runs=list(dict.fromkeys(runs)),
        access_point=last.plan_place or "",
        plugged=last.taken,
    )


def _onward(ref: PortRef) -> tuple[bool, bool]:
    onward = (ref.run_id, ref.plan_place, ref.line_port_id)
    return ref.device_kind == PATCH, any(value is not None for value in onward)


def list_of(db: Session, user: CurrentUser, ids: Collection[int] | None = None) -> CablesOut:
    query = select(RackCable).order_by(RackCable.id)
    if ids is not None:
        query = query.where(RackCable.id.in_(ids))
    cables = list(db.scalars(query))
    access = rack_access(db, user)
    areas, own = refs(access.areas), access.own_areas()
    if not cables:
        return CablesOut(cables=[], rooms=[], areas=areas, own_areas=own)
    net = _net(db)
    oids = user_oids(db, [cable.created_by_id for cable in cables])
    cassettes = refs_of(db, {cable.id for cable in cables})
    frames = frame_areas(db, {cable.id for cable in cables})
    rows = []
    for cable in cables:
        ends = net.cables.get(cable.id, [])
        # Zwischen den Abfragen getrennt: Der nächste Abruf zeigt es nicht mehr
        if len(ends) != 2:
            continue
        # Das Patchfeld nach hinten; zwischen zweien das, hinter dem es weitergeht
        a, b = sorted(ends, key=_onward)
        can_edit = any(access.may_edit(ref.area_id) for ref in ends)
        rows.append(
            CableRow(
                id=cable.id,
                label=cable.label,
                kind=a.kind,
                kind_text=kind_text(a.kind),
                room_id=(home := b if a.loose else a).room_id,
                other_room_id=far
                if (far := (b if home is a else a).room_id) != home.room_id
                else None,
                areas=area_ids(ends),
                a=_end(a),
                b=_end(b),
                next=_next(net, b),
                back=_next(net, a),
                can_edit=can_edit,
                can_rename=can_edit
                and (cable.id not in frames or access.may_edit(frames[cable.id])),
                cassette=cassettes.get(cable.id),
                created_at=cable.created_at,
                created_by=cable.created_by,
                created_by_oid=oid_of(oids, cable.created_by_id),
            )
        )
    used = {room_id for row in rows for room_id in (row.room_id, row.other_room_id)}
    used |= {far.room_id for row in rows for far in (row.next, row.back) if far}
    return CablesOut(
        cables=rows,
        rooms=[room for room_id, room in device_rooms(db).items() if room_id in used],
        areas=areas,
        own_areas=own,
    )


@router.get("")
def list_cables(user: Reader, db: DbDep) -> CablesOut:
    return list_of(db, user)


# --- Export -----------------------------------------------------------------------------------


class ExportIn(BaseModel):
    # None: alle
    ids: list[DbId] | None = Field(default=None, max_length=EXPORT_MAX)


NEXT_HEAD = ("Gerät", "Anschluss", "Raum", "Feste Leitungen", "Access Point")
HEAD = (
    "Bezeichnung",
    "Art",
    "Standort",
    "Raum",
    *(f"{side}: {part}" for side in ("Von", "Nach") for part in ("Gerät", "Anschluss", "Platz")),
    "Dose",
    *(f"{side}: {part}" for side in ("Weiter nach", "Davor") for part in NEXT_HEAD),
    "Kassette",
    "Eingetragen am",
    "Eingetragen von",
)


def _next_cells(far: CableNext | None, rooms: dict[int, RoomRef]) -> list[Cell]:
    if far is None:
        return [None] * len(NEXT_HEAD)
    room = rooms.get(far.room_id or 0) if far.end else None
    return [
        far.end.device if far.end else None,
        far.end.port if far.end else None,
        room.name if room else None,
        ", ".join(far.runs) or None,
        far.access_point or None,
    ]


@router.post("/export")
def export_cables(request: Request, body: ExportIn, user: Reader, db: DbDep) -> Response:
    data = list_of(db, user, set(body.ids) if body.ids is not None else None)
    rooms = {room.id: room for room in data.rooms}
    rows: list[list[Cell]] = [list(HEAD)]
    for row in data.cables:
        room = rooms.get(row.room_id or 0)
        line: list[Cell] = [
            row.label or None,
            row.kind_text,
            room.site if room else None,
            room.name if room else None,
        ]
        for end in (row.a, row.b):
            line += [end.device, end.port, end.place]
        line.append((row.b.label or None) if row.b.patch else None)
        for far in (row.next, row.back):
            line += _next_cells(far, rooms)
        line.append(ref_text(row.cassette) or None)
        line += [row.created_at.date(), row.created_by or None]
        rows.append(line)
    count = len(data.cables)
    ip = request_ip(request)
    audit(db, user, ip, "rack_kabel.exportiert", "rack_kabel", "mehrere", {"anzahl": count})
    db.commit()
    return download([Sheet(name="Patchkabel", rows=rows)], "patchkabel.xlsx")
