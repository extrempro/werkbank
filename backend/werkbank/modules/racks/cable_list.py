"""Liste aller Patchkabel und Verbindungen über alle Räume, mit Excel-Export.

Zu jedem Kabel steht dabei, wohin es hinter dem Patchfeld weitergeht: durch die feste Leitung
(runs.py) bis zum letzten Gerät des Wegs. Ganze Wege rechnet connections.py. Verbinden und trennen
geht am Gerät (cables.py).
"""

from collections.abc import Collection
from datetime import datetime

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.people import oid_of, user_oids
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.network.areas import NetAccess, OwnAreaRef
from werkbank.modules.network.responsible import Ref
from werkbank.modules.network.sites import SiteRef, site_refs
from werkbank.modules.racks.cables import PATCH, PortRef, may_cut
from werkbank.modules.racks.cassette_link import CassetteRef, frames_of, ref_text, refs_of
from werkbank.modules.racks.common import (
    DbId,
    Reader,
    RoomRef,
    area_ids,
    audit,
    device_rooms,
    may_care,
    rack_access,
    refs,
    request_ip,
)
from werkbank.modules.racks.connections import (
    CableEnd,
    ConnectionOut,
    ConnectionStop,
    Net,
    connections_of,
    end_of,
    read_net,
)
from werkbank.modules.racks.fiber import fiber_text, fibers_text
from werkbank.modules.racks.models import RackCable
from werkbank.modules.racks.ports import kind_text

router = APIRouter(prefix="/api/racks/kabel")
# Mehr als bei Mehrfachaktionen: Es gibt viel mehr Kabel als Geräte
EXPORT_MAX = 20_000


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
    # Fasertyp bei LWL; leer: nicht angegeben
    fiber: str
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
    connections: list[ConnectionOut]
    sites: list[SiteRef]
    # Räume, die in der Liste vorkommen
    rooms: list[RoomRef]
    # Zum Filtern, auch für die festen Leitungen
    areas: list[Ref]
    own_areas: list[OwnAreaRef]


# --- Lesen ------------------------------------------------------------------------------------


def _next(net: Net, ref: PortRef) -> CableNext | None:
    far = net.beyond(ref)
    last, runs = far or (ref, [])
    if far is None and not ref.plan_place:
        return None
    return CableNext(
        end=end_of(last) if far else None,
        room_id=last.room_id,
        runs=list(dict.fromkeys(runs)),
        access_point=last.plan_place or "",
        plugged=last.taken,
    )


def _onward(ref: PortRef) -> tuple[bool, bool]:
    onward = (ref.run_id, ref.plan_place, ref.line_port_id)
    return ref.device_kind == PATCH, any(value is not None for value in onward)


def _rows(db: Session, access: NetAccess, net: Net, cables: list[RackCable]) -> list[CableRow]:
    oids = user_oids(db, [cable.created_by_id for cable in cables])
    cassettes = refs_of(db, {cable.id for cable in cables})
    frames = frames_of(db, {cable.id for cable in cables})
    rows = []
    for cable in cables:
        ends = net.cables.get(cable.id, [])
        # Zwischen den Abfragen getrennt: Der nächste Abruf zeigt es nicht mehr
        if len(ends) != 2:
            continue
        # Das Patchfeld nach hinten; zwischen zweien das, hinter dem es weitergeht
        a, b = sorted(ends, key=_onward)
        can_edit = may_cut(access, ends, net.step)
        rows.append(
            CableRow(
                id=cable.id,
                label=cable.label,
                kind=a.kind,
                fiber=net.cable_fibers.get(cable.id, ""),
                kind_text=kind_text(a.kind),
                room_id=(home := b if a.loose else a).room_id,
                other_room_id=far
                if (far := (b if home is a else a).room_id) != home.room_id
                else None,
                areas=area_ids(ends),
                a=end_of(a),
                b=end_of(b),
                next=_next(net, b),
                back=_next(net, a),
                can_edit=can_edit,
                can_rename=can_edit
                and (cable.id not in frames or may_care(access, frames[cable.id])),
                cassette=cassettes.get(cable.id),
                created_at=cable.created_at,
                created_by=cable.created_by,
                created_by_oid=oid_of(oids, cable.created_by_id),
            )
        )
    return rows


def _cables(db: Session, ids: Collection[int] | None = None) -> list[RackCable]:
    query = select(RackCable).order_by(RackCable.id)
    if ids is not None:
        query = query.where(RackCable.id.in_(ids))
    return list(db.scalars(query))


@router.get("")
def list_cables(user: Reader, db: DbDep) -> CablesOut:
    access = rack_access(db, user)
    cables, net = _cables(db), read_net(db)
    rows, connections = _rows(db, access, net, cables), connections_of(net, cables)
    used = {room_id for row in rows for room_id in (row.room_id, row.other_room_id)}
    used |= {stop.room_id for row in connections for stop in row.stops}
    return CablesOut(
        cables=rows,
        connections=connections,
        sites=site_refs(db),
        rooms=[room for room_id, room in device_rooms(db).items() if room_id in used],
        areas=refs(access.areas),
        own_areas=access.own_areas(),
    )


# --- Export -----------------------------------------------------------------------------------


class ExportIn(BaseModel):
    # None: alle
    ids: list[DbId] | None = Field(default=None, max_length=EXPORT_MAX)


NEXT_HEAD = ("Gerät", "Anschluss", "Raum", "Feste Leitungen", "Access Point")
END_HEAD = ("Gerät", "Anschluss", "Stecker", "Platz")
HEAD = (
    "Bezeichnung",
    "Art",
    "Fasertyp",
    "Standort",
    "Raum",
    *(f"{side}: {part}" for side in ("Von", "Nach") for part in END_HEAD),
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
    found = _cables(db, set(body.ids) if body.ids is not None else None)
    data = _rows(db, rack_access(db, user), read_net(db), found)
    rooms = device_rooms(db)
    rows: list[list[Cell]] = [list(HEAD)]
    for row in data:
        room = rooms.get(row.room_id or 0)
        line: list[Cell] = [
            row.label or None,
            row.kind_text,
            fiber_text(row.fiber) or None,
            room.site if room else None,
            room.name if room else None,
        ]
        for end in (row.a, row.b):
            line += [end.device, end.port, end.plug or None, end.place]
        line.append((row.b.label or None) if row.b.patch else None)
        for far in (row.next, row.back):
            line += _next_cells(far, rooms)
        line.append(ref_text(row.cassette) or None)
        line += [row.created_at.date(), row.created_by or None]
        rows.append(line)
    count = len(data)
    ip = request_ip(request)
    audit(db, user, ip, "rack_kabel.exportiert", "rack_kabel", "mehrere", {"anzahl": count})
    db.commit()
    return download([Sheet(name="Patchkabel", rows=rows)], "patchkabel.xlsx")


CONNECTION_HEAD = (
    "Art",
    "Fasertyp",
    "Standort",
    *(
        f"{side}: {part}"
        for side in ("Von", "Nach")
        for part in (*END_HEAD, "Raum", "Dose", "Access Point")
    ),
    "Über Patchfelder",
    "Kabel",
    "Feste Leitungen",
    "Ziel offen",
    "Zuletzt verbunden am",
)


def _stop_cells(stop: ConnectionStop, rooms: dict[int, RoomRef]) -> list[Cell]:
    room = rooms.get(stop.room_id or 0)
    return [
        stop.device,
        stop.port,
        stop.plug or None,
        stop.place,
        room.name if room else None,
        (stop.label or None) if stop.patch else None,
        stop.access_point or None,
    ]


def _connection_cells(row: ConnectionOut, rooms: dict[int, RoomRef]) -> list[Cell]:
    first, last = row.stops[0], row.stops[-1]
    room = rooms.get(first.room_id or 0)
    links = [stop.via for stop in row.stops if stop.via]
    return [
        row.kind_text,
        fibers_text(link.fiber for link in links) or None,
        room.site if room else None,
        *_stop_cells(first, rooms),
        *_stop_cells(last, rooms),
        ", ".join(f"{stop.device} {stop.port}" for stop in row.stops[1:-1]) or None,
        ", ".join(link.name for link in links if link.type == "kabel" and link.name) or None,
        ", ".join(f"{link.name} Nr. {link.no}" for link in links if link.type == "strecke") or None,
        "ja" if row.open_ends else None,
        row.created_at.date() if row.created_at else None,
    ]


@router.post("/verbindungen/export")
def export_connections(request: Request, body: ExportIn, user: Reader, db: DbDep) -> Response:
    """Eine Zeile je Verbindung; die Auswahl in der Reihenfolge, in der sie kommt"""
    found = {row.id: row for row in connections_of(read_net(db), _cables(db))}
    ids = found if body.ids is None else dict.fromkeys(body.ids)
    chosen = [found[key] for key in ids if key in found]
    rooms = device_rooms(db)
    rows: list[list[Cell]] = [
        list(CONNECTION_HEAD),
        *(_connection_cells(row, rooms) for row in chosen),
    ]
    ip = request_ip(request)
    details = {"anzahl": len(chosen)}
    audit(db, user, ip, "rack_verbindungen.exportiert", "rack_kabel", "mehrere", details)
    db.commit()
    return download([Sheet(name="Verbindungen", rows=rows)], "verbindungen.xlsx")
