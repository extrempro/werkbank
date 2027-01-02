"""Kabel: zwei Anschlüsse verbinden oder trennen, und der Weg eines Anschlusses.

Ein Kabel steckt zwischen zwei Anschlüssen derselben Art im selben Raum. In andere Räume geht es
über feste Leitungen (runs.py): Vorn am Patchfeld steckt das Kabel, hinten liegt die Leitung auf.
Nur ein Gerät, das ohne Rack in einem Raum steht, reicht mit einem Netzwerkkabel auch in andere
Räume seines Standorts, direkt oder hinten aufgelegt an einem Patchfeld (room_lines.py).
Verbinden und trennen darf, wer mindestens eins der beiden Geräte pflegt.
"""

from collections.abc import Callable, Collection, Iterable
from dataclasses import dataclass, replace
from typing import Any, Literal, cast

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import ColumnElement, Select, and_, delete, func, or_, select, true, update
from sqlalchemy.orm import Session, aliased

from werkbank.core.deps import DbDep
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import InventoryFloor, InventoryRoom, InventorySection
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.network.responsible import Ref
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks import cable_numbers, cassette_link, supply
from werkbank.modules.racks.activity import NETWORK
from werkbank.modules.racks.cassette_link import CassetteRef, FrameOut
from werkbank.modules.racks.common import (
    CABLES,
    DbId,
    Reader,
    RoomRef,
    audit,
    conflict,
    device_rooms,
    invalid,
    lock_racks,
    log,
    maintainer,
    may_care,
    none_own,
    rack_access,
    request_ip,
)
from werkbank.modules.racks.fiber import LWL, Fiber, check_fiber, fiber_text
from werkbank.modules.racks.models import (
    KINDS,
    Rack,
    RackCable,
    RackCassette,
    RackDevice,
    RackPort,
    RackPortGroup,
    RackRun,
    device_room,
)
from werkbank.modules.racks.places import seat_text
from werkbank.modules.racks.plan_models import PlanPlace
from werkbank.modules.racks.poe import GIVES, NEEDS, mismatch, poe_text, strongest
from werkbank.modules.racks.ports import PortGroupOut, RunRef, kind_text, port_name
from werkbank.modules.racks.reach import Reach, way_reach
from werkbank.modules.racks.room_names import room_title, shown_name

router = APIRouter(prefix="/api/racks")
router.add_api_route("/kabelnummern", cable_numbers.numbers, methods=["GET"])
router.add_api_route("/kabelnummern", cable_numbers.save_numbers, methods=["PUT"])
PATCH = "patchfeld"
# So viele Stationen zeigt der Weg in jede Richtung; mehr hat kein echtes Kabel
MAX_STOPS = 40
NOT_YOUR_FRAME = "Die Nummer gehört zur Kassette, und ihr Rahmen gehört nicht zu deinen Bereichen."
NOT_MOUNTED = (
    "Bau das Gerät zuerst in ein Rack ein oder gib seinen Raum an, dann lässt es sich verbinden."
)
# Anschluss am Gerät, dessen Leitung hinten an diesem Patchfeld-Anschluss aufgelegt ist
_Line = aliased(RackPort)
# Zum Filtern in `port_refs`: Hinten liegt so eine Leitung auf
has_line = _Line.id.is_not(None)


# --- Anschlüsse mit ihrem Ort -----------------------------------------------------------------


@dataclass(frozen=True)
class PortRef:
    """Ein Anschluss mit Gerät und Platz, frisch aus der Datenbank gelesen."""

    id: int
    number: int
    label: str
    poe: str
    poe_standard: str
    cable_id: int | None
    run_id: int | None
    run_no: int | None
    kind: str
    prefix: str
    device_id: int
    device: str
    device_kind: str
    area_id: int | None
    # Gerät gemeinsam genutzt (shared.py)
    shared: bool
    rack: str | None
    unit: float | None
    side: str
    edge: str
    rack_id: int | None
    room_id: int | None
    # Access Point, dessen Dose hinten aufgelegt ist (plan_models.py)
    plan_place_id: int | None
    plan_place: str | None
    plan_needs_poe: bool | None
    plan_floor_id: int | None
    # Steht ohne Rack in diesem Raum; sonst None
    own_room_id: int | None
    room_name: str | None
    room_kind: str | None
    # Leitung aus dem Raum (room_lines.py): am Gerät der Anschluss am Patchfeld, am Patchfeld der
    # am Gerät
    panel_port_id: int | None
    line_port_id: int | None
    # Steckerform der Gruppe; leer: nicht angegeben
    plug: str

    @property
    def loose(self) -> bool:
        """Steht ohne Rack in einem Raum"""
        return self.own_room_id is not None

    @property
    def taken(self) -> bool:
        """Vorn steckt schon etwas"""
        return self.cable_id is not None or self.panel_port_id is not None

    @property
    def room_text(self) -> str:
        """„Raum 2.14“; leer, wenn es weder eingebaut ist noch in einem Raum steht"""
        if self.room_id is None:
            return ""
        return room_title(shown_name(self.room_name or "", self.room_kind or ""))

    @property
    def name(self) -> str:
        return port_name(self.prefix, self.number)

    @property
    def title(self) -> str:
        """„SW-1, SFP 1“ oder „SW-1, Anschluss 5“"""
        return f"{self.device}, {self.name if self.prefix else f'Anschluss {self.name}'}"

    @property
    def place(self) -> str:
        if self.loose:
            return f"{self.room_text}, ohne Rack"
        if self.rack is None:
            return "nicht eingebaut"
        return seat_text(self.rack, self.unit, self.side, self.edge, facing=False)


def port_refs(db: Session, *where: ColumnElement[bool]) -> list[PortRef]:
    rows = db.execute(
        select(
            RackPort.id,
            RackPort.number,
            RackPort.label,
            RackPort.poe,
            RackPort.poe_standard,
            RackPort.cable_id,
            RackPort.run_id,
            RackPort.run_no,
            RackPortGroup.kind,
            RackPortGroup.prefix,
            RackDevice.id,
            RackDevice.name,
            RackDevice.kind,
            RackDevice.area_id,
            RackDevice.shared,
            Rack.name,
            RackDevice.unit,
            RackDevice.side,
            RackDevice.edge,
            Rack.id,
            device_room,
            PlanPlace.id,
            PlanPlace.name,
            PlanPlace.needs_poe,
            PlanPlace.floor_id,
            RackDevice.room_id,
            InventoryRoom.name,
            InventoryRoom.kind,
            RackPort.panel_port_id,
            _Line.id,
            RackPortGroup.plug,
        )
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .join(RackDevice, RackDevice.id == RackPortGroup.device_id)
        .outerjoin(Rack, Rack.id == RackDevice.rack_id)
        .outerjoin(InventoryRoom, InventoryRoom.id == device_room)
        .outerjoin(PlanPlace, PlanPlace.port_id == RackPort.id)
        .outerjoin(_Line, _Line.panel_port_id == RackPort.id)
        .where(*where)
        .order_by(
            func.lower(RackDevice.name), RackPortGroup.sort, RackPortGroup.id, RackPort.number
        )
    ).all()
    return [PortRef(*cast("tuple[Any, ...]", row)) for row in rows]


def _port(db: Session, port_id: int) -> PortRef:
    found = port_refs(db, RackPort.id == port_id)
    if not found:
        raise HTTPException(status_code=404, detail="Diesen Anschluss gibt es nicht mehr.")
    return found[0]


def by_cable(refs: Iterable[PortRef]) -> dict[int, list[PortRef]]:
    out: dict[int, list[PortRef]] = {}
    for ref in refs:
        if ref.cable_id is not None:
            out.setdefault(ref.cable_id, []).append(ref)
    return out


def cable_ends(db: Session, cable_ids: Collection[int]) -> dict[int, list[PortRef]]:
    return by_cable(port_refs(db, RackPort.cable_id.in_(cable_ids))) if cable_ids else {}


def mark_connections(db: Session, groups: list[PortGroupOut]) -> None:
    """Trägt an den Anschlüssen eines Geräts ein, was vorn steckt und hinten aufgelegt ist."""
    ports = {port.id: port for group in groups for port in group.ports}
    own = port_refs(db, RackPort.id.in_(ports))
    ends = cable_ends(db, {ref.cable_id for ref in own if ref.cable_id is not None})
    runs = {
        run.id: run
        for run in db.scalars(select(RackRun).where(RackRun.id.in_({ref.run_id for ref in own})))
    }
    far_ids = {far for ref in own for far in (ref.panel_port_id, ref.line_port_id) if far}
    lines = {ref.id: ref.title for ref in port_refs(db, RackPort.id.in_(far_ids))}
    for ref in own:
        port = ports[ref.id]
        port.connected = lines.get(ref.panel_port_id or 0, "")
        port.lined = ref.panel_port_id is not None
        port.line = lines.get(ref.line_port_id or 0, "")
        for end in ends.get(ref.cable_id or 0, []):
            if end.id != ref.id:
                port.connected = end.title
        run = runs.get(ref.run_id or 0)
        if run is not None:
            port.run = RunRef(id=run.id, name=run.name, no=ref.run_no or 0)
        port.access_point = ref.plan_place or ""


# --- Weg --------------------------------------------------------------------------------------


class ViaOut(BaseModel):
    """Womit es zur Station geht: ein gestecktes Kabel, die Nummer einer festen Leitung oder die
    Leitung aus einem Raum zum Patchfeld (dann ist `id` der Anschluss am Gerät)."""

    type: Literal["kabel", "strecke", "leitung"]
    id: int
    # Bezeichnung des Kabels (darf fehlen) oder Name der festen Leitung
    name: str
    no: int | None
    kind: str
    # Fasertyp bei LWL; leer: nicht angegeben
    fiber: str = ""
    # Nur bei Kabeln, die aus einer Kassette kommen
    cassette: CassetteRef | None = None


class PlanRef(BaseModel):
    """Access Point auf dem Grundriss, der am Patchfeld aufgelegt ist."""

    id: int
    name: str
    floor_id: int


class StopOut(BaseModel):
    port_id: int
    port: str
    label: str
    device_id: int
    device: str
    kind_text: str
    patch: bool
    poe: str
    poe_standard: str
    place: str
    room: RoomRef | None
    access_point: PlanRef | None
    # Verbindung von der Station davor; bei der ersten leer
    via: ViaOut | None


class CableOut(BaseModel):
    id: int
    label: str
    fiber: str
    # Anderes Ende, z. B. „SW-1, Anschluss 5“
    other: str
    can_edit: bool
    # Aus einer Kassette: nur, wer auch den Rahmen pflegt
    can_rename: bool
    cassette: CassetteRef | None


class LineOut(BaseModel):
    """Leitung aus einem Raum, die hinten am Patchfeld aufgelegt ist"""

    # Anschluss am Gerät im Raum; damit wird sie gelöst
    port_id: int
    # Anderes Ende, z. B. „PF-1, Anschluss 5“
    other: str
    can_edit: bool


class RouteOut(BaseModel):
    """Vom Verbraucher zur Quelle. `via` leer: weiter durch dasselbe Gerät, z. B. von der Dose zum
    Eingang der Leiste."""

    stops: list[StopOut]
    end: supply.End


class SupplyOut(BaseModel):
    """Stromweg über Steckdosenleisten bis zur USV; ohne Weg ist die Richtung des Kabels offen."""

    routes: list[RouteOut]
    cut: bool


class WayOut(BaseModel):
    port_id: int
    port: str
    label: str
    kind: str
    kind_text: str
    device_id: int
    device: str
    can_label: bool
    cable: CableOut | None
    line: LineOut | None
    stops: list[StopOut]
    # Patchfeld am Ende des Wegs, an dem vorn noch nichts steckt
    open_ends: list[int]
    # Darf die Person hier grundsätzlich etwas verbinden?
    can_connect: bool
    # Der Weg ist länger als gezeigt
    cut: bool
    # An den Enden passen Bedarf und Angebot an PoE nicht zusammen; leer: alles in Ordnung
    poe_hint: str
    # Nur, wenn an einem Stromanschluss ein Kabel steckt
    supply: SupplyOut | None
    # Was der ganze Weg voraussichtlich überträgt; nur bei verbundenem LWL
    reach: Reach | None


@dataclass
class _Walk:
    """Stationen in eine Richtung: abwechselnd vorn (Kabel) und hinten (feste Leitung). Die Leitung
    eines Geräts ohne Rack geht vorn ab und kommt hinten am Patchfeld an."""

    stops: list[tuple[PortRef, ViaOut]]
    ring: bool = False
    cut: bool = False


def _next(db: Session, ref: PortRef, front: bool) -> tuple[PortRef, ViaOut, bool] | None:
    """Nächste Station, die Verbindung dorthin und ob es dort vorn weitergeht"""
    if (line := ref.panel_port_id if front else ref.line_port_id) is not None:
        found = port_refs(db, RackPort.id == line)
        own = ref.id if front else line
        via = ViaOut(type="leitung", id=own, name="", no=None, kind=ref.kind)
        return (found[0], via, front) if found else None
    if front:
        cable = db.get(RackCable, ref.cable_id) if ref.cable_id is not None else None
        if cable is None:
            return None
        found = port_refs(db, RackPort.cable_id == cable.id, RackPort.id != ref.id)
        via = ViaOut(type="kabel", id=cable.id, name=cable.label, no=None, kind=ref.kind)
        via.fiber = cable.fiber
    else:
        run = db.get(RackRun, ref.run_id) if ref.run_id is not None else None
        if run is None:
            return None
        found = port_refs(
            db, RackPort.run_id == run.id, RackPort.run_no == ref.run_no, RackPort.id != ref.id
        )
        via = ViaOut(type="strecke", id=run.id, name=run.name, no=ref.run_no, kind=ref.kind)
        via.fiber = run.fiber
    return (found[0], via, not front) if found else None


def _walk(db: Session, start: PortRef, front: bool, seen: Collection[int] = frozenset()) -> _Walk:
    """`seen`: Stationen der anderen Richtung; dort schließt sich ein sehr langer Ring."""
    walk = _Walk([])
    ref = start
    while (step := _next(db, ref, front)) is not None:
        if step[0].id == start.id or step[0].id in seen:
            walk.ring = True
            break
        if len(walk.stops) == MAX_STOPS:
            walk.cut = True
            break
        walk.stops.append(step[:2])
        ref, front = step[0], step[2]
    return walk


def _name_cassettes(db: Session, stops: list[tuple[PortRef, ViaOut]]) -> None:
    """Trägt an den Kabeln des Wegs ein, aus welcher Kassette sie kommen; deren Fasertyp gilt."""
    cables = [via for _, via in stops if via.type == "kabel"]
    refs = cassette_link.refs_of(db, {via.id for via in cables})
    fibers = cassette_link.fibers_of(db, refs)
    for via in cables:
        via.cassette = refs.get(via.id)
        via.fiber = fibers.get(via.id, via.fiber)


def _stop(ref: PortRef, via: ViaOut | None, rooms: dict[int, RoomRef]) -> StopOut:
    return StopOut(
        port_id=ref.id,
        port=ref.name,
        label=ref.label,
        device_id=ref.device_id,
        device=ref.device,
        kind_text=KINDS.get(ref.device_kind, ref.device_kind),
        patch=ref.device_kind == PATCH,
        poe=ref.poe,
        poe_standard=ref.poe_standard,
        place=ref.place,
        room=rooms.get(ref.room_id or 0),
        access_point=PlanRef(
            id=ref.plan_place_id, name=ref.plan_place or "", floor_id=ref.plan_floor_id or 0
        )
        if ref.plan_place_id is not None
        else None,
        via=via,
    )


def _poe_hint(chain: list[PortRef]) -> str:
    """Passt PoE auf dem Weg? Nur ein Hinweis: Ein Injektor dazwischen ist erlaubt. Es zählen die
    Enden; sagt dort niemand „braucht“, gilt die Angabe an einem Patchfeld unterwegs. Ein Access
    Point am Patchfeld steht für dieses Ende."""

    def end(ref: PortRef) -> tuple[str, str, str, bool]:
        if ref.plan_needs_poe:
            return ref.plan_place or ref.title, NEEDS, ref.poe_standard, False
        return ref.title, ref.poe, ref.poe_standard, ref.device_kind == PATCH and not ref.poe

    ends = [end(chain[0]), end(chain[-1])]
    needs = [ref for ref in chain[1:-1] if ref.poe == NEEDS]
    if not needs or any(role == NEEDS for _, role, _, _ in ends):
        return mismatch(ends[0], ends[1])
    # Wer liefern soll: das Ende, das liefert, sonst eins, von dem man weiß, dass es nichts liefert
    known = sorted((one for one in ends if not one[3]), key=lambda one: one[1] != GIVES)
    if not known:
        return ""
    standard = strongest([ref.poe_standard for ref in needs])
    need = next(ref for ref in needs if ref.poe_standard == standard)
    return mismatch(end(need), known[0])


def _supply(db: Session, start: PortRef, rooms: dict[int, RoomRef]) -> SupplyOut | None:
    if start.kind != supply.POWER or start.cable_id is None or start.room_id is None:
        return None
    routes = supply.net_of_room(db, start.room_id).routes(start.cable_id)
    ports = {port_id for route in routes for port_id in route.ports}
    refs = {ref.id: ref for ref in port_refs(db, RackPort.id.in_(ports))} if ports else {}
    ids = {ref.cable_id for ref in refs.values()}
    cables = {row.id: row for row in db.scalars(select(RackCable).where(RackCable.id.in_(ids)))}

    def stops(route: supply.Route) -> list[StopOut]:
        out = []
        for index, port_id in enumerate(route.ports):
            ref = refs[port_id]
            # Erst der Eingang, dann über das Kabel der Ausgang davor
            cable = cables.get(ref.cable_id or 0) if index % 2 else None
            via = (
                ViaOut(type="kabel", id=cable.id, name=cable.label, no=None, kind=ref.kind)
                if cable
                else None
            )
            out.append(_stop(ref, via, rooms))
        return out

    # Zwischen zwei Abfragen kann ein Gerät gelöscht worden sein
    whole = [route for route in routes if all(port_id in refs for port_id in route.ports)]
    return SupplyOut(
        routes=[RouteOut(stops=stops(route), end=route.end) for route in whole],
        cut=len(routes) >= supply.MAX_ROUTES,
    )


def _reach(db: Session, chain: list[PortRef], vias: list[ViaOut | None]) -> Reach | None:
    if chain[0].kind.lower() != LWL or len(chain) == 1:
        return None
    links = [via for via in vias if via is not None]
    return way_reach(
        db,
        [(via.id, via.no) for via in links if via.type == "strecke" and via.no is not None],
        plugs=sum(ref.device_kind == PATCH for ref in chain),
        fibers=[via.fiber for via in links if via.type == "kabel"],
    )


def _line_out(db: Session, access: NetAccess, start: PortRef) -> LineOut | None:
    far_id = start.panel_port_id or start.line_port_id
    found = port_refs(db, RackPort.id == far_id) if far_id is not None else []
    if not found:
        return None
    return LineOut(
        port_id=start.id if start.panel_port_id is not None else found[0].id,
        other=found[0].title,
        can_edit=own_line(access, [start, found[0]]),
    )


@router.get("/anschluesse/{port_id}")
def read_way(port_id: DbId, user: Reader, db: DbDep) -> WayOut:
    """Wohin führt der Anschluss? Alle Stationen, durch Patchfelder und feste Leitungen hindurch."""
    start = _port(db, port_id)
    access = rack_access(db, user)
    right = _walk(db, start, front=True)
    # Im Kreis verbunden: Die eine Richtung zeigt schon alles
    seen = {ref.id for ref, _ in right.stops}
    left = _Walk([]) if right.ring else _walk(db, start, front=False, seen=seen)
    _name_cassettes(db, [*left.stops, *right.stops])
    rooms = device_rooms(db)
    # Links steht der Weg umgekehrt: Jede Station bekommt die Verbindung von ihrer linken Seite
    chain = [ref for ref, _ in reversed(left.stops)] + [start] + [ref for ref, _ in right.stops]
    vias: list[ViaOut | None] = [None]
    vias += [via for _, via in reversed(left.stops)]
    vias += [via for _, via in right.stops]
    ends = {chain[0].id: chain[0], chain[-1].id: chain[-1]}
    other = right.stops[0][0] if right.stops else None
    cable = db.get(RackCable, start.cable_id) if start.cable_id is not None else None
    can_edit = can_cut(db, access, [start, *([other] if other else [])])
    return WayOut(
        port_id=start.id,
        port=start.name,
        label=start.label,
        kind=start.kind,
        kind_text=kind_text(start.kind),
        device_id=start.device_id,
        device=start.device,
        can_label=may_care(access, start),
        cable=CableOut(
            id=cable.id,
            label=cable.label,
            fiber=cassette_link.fibers_of(db, [cable.id]).get(cable.id, cable.fiber),
            other=other.title if other else "",
            can_edit=can_edit,
            can_rename=can_edit and cassette_link.may_rename(db, access, cable.id),
            cassette=cassette_link.refs_of(db, [cable.id]).get(cable.id),
        )
        if cable is not None
        else None,
        line=_line_out(db, access, start),
        stops=[_stop(ref, via, rooms) for ref, via in zip(chain, vias, strict=True)],
        open_ends=[ref.id for ref in ends.values() if ref.device_kind == PATCH and not ref.cable_id]
        if len(chain) > 1
        else [],
        can_connect=access.any,
        cut=(right.cut or left.cut) and not left.ring,
        poe_hint="" if len(chain) == 1 or right.ring or right.cut or left.cut else _poe_hint(chain),
        supply=_supply(db, start, rooms),
        reach=None if right.cut or left.cut else _reach(db, chain, vias),
    )


# --- Strom eines Geräts -----------------------------------------------------------------------


class PoweredOut(BaseModel):
    """Ein Gerät, das an einer USV oder Leiste hängt."""

    id: int
    name: str
    kind_text: str
    place: str
    # Leisten, an denen es steckt; leer: direkt
    via: list[str]
    # Alle USVs, an denen es hängt, auch diese
    ups: list[str]
    # An einer USV: was ohne sie wäre; an einer Leiste der ungünstigste Fall
    safety: supply.Safety
    # Selbst eine USV: hat eine Batterie
    is_ups: bool
    free_inputs: int


class PowerOut(BaseModel):
    ups: list[str]
    safety: supply.Safety
    # Bekommt es laut den Kabeln überhaupt Strom?
    fed: bool
    free_inputs: int
    # Geräte auf dem Weg, bei denen die Stromrichtung fehlt; bis dahin ist die Anzeige unvollständig
    unclear: list[Ref]
    loads: list[PoweredOut]


@router.get("/geraete/{device_id}/strom")
def read_power(device_id: DbId, user: Reader, db: DbDep) -> PowerOut:
    """Woher ein Gerät seinen Strom hat und was an ihm hängt, soweit Kabel eingetragen sind."""
    found = db.execute(
        select(RackDevice.kind, device_room)
        .outerjoin(Rack, Rack.id == RackDevice.rack_id)
        .where(RackDevice.id == device_id)
    ).first()
    if found is None:
        raise HTTPException(status_code=404, detail="Dieses Gerät gibt es nicht mehr.")
    kind, room_id = found
    net = supply.net_of_room(db, room_id) if room_id is not None else supply.Net([])
    loads, passed = net.below(device_id)
    reach = net.reach()
    inputs = {one: net.inputs(one, reach) for one in (device_id, *loads)}
    ups = {one: {source for each in feeds for source in each.ups} for one, feeds in inputs.items()}
    unclear = net.missing(passed | net.above(device_id))
    shown = {*loads, *unclear, *(one for via in loads.values() for one in via)}
    shown.update(one for sources in ups.values() for one in sources)
    devices = {
        row.id: (row, rack)
        for row, rack in db.execute(
            select(RackDevice, Rack.name)
            .outerjoin(Rack, Rack.id == RackDevice.rack_id)
            .where(RackDevice.id.in_(shown))
        ).all()
    }

    def names(ids: Iterable[int]) -> list[str]:
        return sorted((devices[one][0].name for one in ids if one in devices), key=str.lower)

    def safety(one: int) -> supply.Safety:
        return (
            supply.safety(inputs[one], device_id)
            if kind == supply.UPS
            else supply.worst(inputs[one])
        )

    out = [
        PoweredOut(
            id=row.id,
            name=row.name,
            kind_text=KINDS.get(row.kind, row.kind),
            place=seat_text(rack, row.unit, row.side, row.edge, facing=False)
            if rack
            else "ohne Rack",
            via=names(loads[row.id]),
            ups=names(ups[row.id]),
            safety=safety(row.id),
            is_ups=row.kind == supply.UPS,
            free_inputs=net.free_inputs(row.id),
        )
        for row, rack in (devices[one] for one in loads if one in devices)
    ]
    # Fehlt die Angabe an einer Leiste, ist sie dort einzutragen, nicht am Gerät daran
    spreaders = {one for one in unclear if net.kinds[one] in supply.SPREADERS}
    refs = [devices[one][0] for one in spreaders or unclear if one in devices]
    return PowerOut(
        ups=names(ups[device_id]),
        safety=supply.worst(inputs[device_id]),
        fed=bool(net.into.get(device_id)),
        free_inputs=net.free_inputs(device_id),
        unclear=[Ref(id=row.id, name=row.name) for row in sorted(refs, key=lambda r: r.name)],
        loads=sorted(out, key=lambda one: one.name.lower()),
    )


# --- Verbinden und trennen --------------------------------------------------------------------

# Nächste Station, die Verbindung dorthin und ob es dort vorn weitergeht
type Step = Callable[[PortRef, bool], tuple[PortRef, object, bool] | None]


def any_own(access: NetAccess, refs: Iterable[PortRef]) -> bool:
    """Darf die Person ein Kabel zwischen diesen Anschlüssen stecken, lösen oder ändern? Ein Ende
    muss ihr gehören. Ein gemeinsam genutztes Gerät zählt dabei nicht, sonst zöge dort jeder fremde
    Kabel ab; nur zwischen zwei gemeinsamen darf es jeder, der einen Bereich pflegt."""
    ends = list(refs)
    return any(access.may_edit(ref.area_id) for ref in ends) or (
        access.any and bool(ends) and all(ref.shared for ref in ends)
    )


def may_cut(access: NetAccess, ends: list[PortRef], step: Step) -> bool:
    """Darf die Person dieses Kabel lösen, umbenennen oder ändern? Zwischen zwei gemeinsamen
    Geräten zählt der ganze Weg: Hängt dahinter ein anderes Gerät oder ein Access Point, muss
    ihr eins der Geräte gehören."""
    if not any_own(access, ends) or any(access.may_edit(ref.area_id) for ref in ends):
        return any_own(access, ends)
    seen = {ref.id for ref in ends}
    owned: list[PortRef] = []
    # Auch ein Access Point hinter einem Patchfeld gehört jemandem
    others = any(ref.plan_place_id is not None for ref in ends)
    for end in ends:
        ref, front = end, False
        while (found := step(ref, front)) is not None and found[0].id not in seen:
            if len(seen) > 2 * MAX_STOPS:
                return False
            ref, front = found[0], found[2]
            seen.add(ref.id)
            owned += [] if ref.shared else [ref]
            others = others or ref.plan_place_id is not None
    if not owned and not others:
        return True
    return any(access.may_edit(ref.area_id) for ref in owned)


def can_cut(db: Session, access: NetAccess, ends: list[PortRef]) -> bool:
    return may_cut(access, ends, lambda ref, front: _next(db, ref, front))


def own_line(access: NetAccess, refs: Iterable[PortRef]) -> bool:
    """Leitungen in einen Raum wie feste Leitungen: Ein Ende muss der Person gehören"""
    return any(access.may_edit(ref.area_id) for ref in refs)


class FreePort(BaseModel):
    id: int
    name: str
    label: str
    # Raum am anderen Ende der festen Leitung, die hinten aufgelegt ist
    leads_to: str
    # z. B. „liefert PoE+ (at)“
    poe: str


class FreeDevice(BaseModel):
    id: int
    name: str
    kind_text: str
    place: str
    # Nur, wenn es in einem anderen Raum ist, z. B. „Raum 2.02“
    room: str
    # Für die Strecke bis zur Kassette; leer: sitzt seitlich
    rack_id: int | None
    unit: float | None
    ports: list[FreePort]


class FreeOut(BaseModel):
    kind: str
    kind_text: str
    room: str
    # Nummer, die das Kabel voraussichtlich bekommt; leer: Diese Art hat keine
    number: str
    devices: list[FreeDevice]
    # Wo der Anschluss sitzt, von dem es losgeht
    rack_id: int | None
    unit: float | None
    # Rahmen im Raum, in denen eine passende Kassette frei ist
    frames: list[FrameOut]


def leads_to(db: Session, refs: Iterable[PortRef], rooms: dict[int, RoomRef]) -> dict[int, str]:
    """Je Anschluss mit einer Leitung dahinter: wohin sie führt, z. B. „Serverraum 2 (S1)“ oder
    „Raum 2.14 (SW-9, Anschluss 8)“."""
    refs = list(refs)
    far_ids = {ref.line_port_id: ref.id for ref in refs if ref.line_port_id is not None}
    refs = [ref for ref in refs if ref.run_id is not None]
    runs = {
        run.id: run
        for run in db.scalars(select(RackRun).where(RackRun.id.in_({ref.run_id for ref in refs})))
    }
    devices = {
        device_id for run in runs.values() for device_id in (run.a_device_id, run.b_device_id)
    }
    places = {
        device_id: rooms[room_id].name
        for device_id, room_id in db.execute(
            select(RackDevice.id, device_room)
            .outerjoin(Rack, Rack.id == RackDevice.rack_id)
            .where(RackDevice.id.in_(devices))
        ).all()
        if room_id in rooms
    }
    out = {
        far_ids[ref.id]: f"{ref.room_text} ({ref.title})"
        for ref in port_refs(db, RackPort.id.in_(far_ids))
    }
    for ref in refs:
        run = runs.get(ref.run_id or 0)
        if run is not None:
            far = run.b_device_id if run.a_device_id == ref.device_id else run.a_device_id
            out[ref.id] = f"{places.get(far, 'ohne Raum')} ({run.name})"
    return out


def same_kind(kind: str) -> ColumnElement[bool]:
    # Gleich geschrieben zählt immer: Datenbank und Python wandeln seltene Buchstaben
    # verschieden in Kleinbuchstaben um
    return or_(RackPortGroup.kind == kind, func.lower(RackPortGroup.kind) == kind.lower())


def at_site_of(room_id: int) -> ColumnElement[bool]:
    """Das Gerät steht am Standort dieses Raums"""

    def rooms(*where: ColumnElement[bool]) -> Select[int, int]:
        return (
            select(InventoryRoom.id, InventorySection.site_id)
            .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
            .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
            .where(*where)
        )

    own = rooms(InventoryRoom.id == room_id).with_only_columns(InventorySection.site_id)
    return device_room.in_(
        rooms(InventorySection.site_id == own.scalar_subquery()).with_only_columns(InventoryRoom.id)
    )


def in_reach(kind: str, room_id: int | None, loose: bool) -> ColumnElement[bool]:
    """Wohin ein Kabel aus diesem Raum reicht (`apart` ist dieselbe Regel für zwei Enden)."""
    here = device_room == room_id
    if room_id is None or kind not in NETWORK:
        return here
    without_rack = true() if loose else RackDevice.room_id.is_not(None)
    return or_(here, and_(without_rack, at_site_of(room_id)))


def _goes_with(start: PortRef) -> list[ColumnElement[bool]]:
    """Womit sich ein Anschluss verbinden lässt: gleiche Art, in Reichweite. Zwei Anschlüsse
    desselben Geräts nur am Patchfeld, um zwei feste Leitungen aneinanderzuhängen."""
    return [
        RackPort.id != start.id,
        same_kind(start.kind),
        in_reach(start.kind, start.room_id, start.loose),
        or_(RackDevice.id != start.device_id, RackDevice.kind == PATCH),
    ]


# Vorn steckt nichts
FREE = (RackPort.cable_id.is_(None), RackPort.panel_port_id.is_(None))


def free_for(db: Session, start: PortRef, *where: ColumnElement[bool]) -> list[PortRef]:
    """Freie Anschlüsse, die zu diesem passen: gleiche Art, in Reichweite"""
    return port_refs(db, *FREE, *_goes_with(start), *where)


@router.get("/anschluesse/{port_id}/freie")
def free_ports(port_id: DbId, user: Reader, db: DbDep) -> FreeOut:
    """Freie Anschlüsse, die zu diesem passen und die die Person verbinden darf."""
    access = maintainer(db, user)
    start = _port(db, port_id)
    if start.room_id is None:
        raise conflict(NOT_MOUNTED)
    rooms = device_rooms(db)
    refs = [ref for ref in free_for(db, start) if any_own(access, [start, ref])]
    room = rooms.get(start.room_id)
    return FreeOut(
        kind=start.kind,
        kind_text=kind_text(start.kind),
        room=room.name if room else "",
        number=cable_numbers.next_number(db, start.kind),
        devices=free_devices(db, refs, rooms, start.room_id),
        rack_id=start.rack_id,
        unit=start.unit,
        frames=cassette_link.frames_for(db, start.kind, start.room_id),
    )


def free_devices(
    db: Session, refs: list[PortRef], rooms: dict[int, RoomRef], room_id: int | None
) -> list[FreeDevice]:
    """Freie Anschlüsse nach Gerät, mit dem Ziel der Leitung dahinter. `room_id`: von wo aus"""
    leads = leads_to(db, refs, rooms)
    devices: dict[int, FreeDevice] = {}
    for ref in refs:
        device = devices.setdefault(
            ref.device_id,
            FreeDevice(
                id=ref.device_id,
                name=ref.device,
                kind_text=KINDS.get(ref.device_kind, ref.device_kind),
                place=ref.place,
                room="" if ref.room_id == room_id else ref.room_text,
                rack_id=ref.rack_id,
                unit=ref.unit,
                ports=[],
            ),
        )
        device.ports.append(
            FreePort(
                id=ref.id,
                name=ref.name,
                label=ref.label,
                leads_to=leads.get(ref.id, ""),
                poe=poe_text(ref.poe, ref.poe_standard),
            )
        )
    return list(devices.values())


class PoeCheckOut(BaseModel):
    hint: str
    # Fasertypen, die hinter den beiden Anschlüssen schon auf dem Weg liegen
    fibers: list[str]


@router.get("/anschluesse/{port_id}/poe")
def check_poe(port_id: DbId, other: DbId, user: Reader, db: DbDep) -> PoeCheckOut:
    """Passt PoE, wenn man die beiden Anschlüsse verbindet? Geprüft an den Enden des Wegs, der so
    entsteht, auch hinter Patchfeldern. Dazu die Fasertypen auf diesem Weg."""
    halves: list[list[PortRef]] = []
    passed: list[tuple[PortRef, ViaOut]] = []
    for start in (_port(db, port_id), _port(db, other)):
        walk = _walk(db, start, front=False)
        if walk.cut or walk.ring or port_id == other:
            return PoeCheckOut(hint="", fibers=[])
        halves.append([start, *(ref for ref, _ in walk.stops)])
        passed += walk.stops
    _name_cassettes(db, passed)
    return PoeCheckOut(
        hint=_poe_hint([*reversed(halves[0]), *halves[1]]),
        fibers=sorted({via.fiber for _, via in passed if via.fiber}),
    )


def _clean_label(value: str) -> str:
    return plain_text(value, 40)


class CableIn(BaseModel):
    label: str = Field(default="", max_length=40)
    # null: bleibt, wie er ist
    fiber: Fiber | None = None

    @field_validator("label")
    @classmethod
    def clean_label(cls, value: str) -> str:
        return _clean_label(value)


class ConnectIn(BaseModel):
    port_id: DbId
    other_id: DbId
    # null: Die Werkbank vergibt die nächste Nummer; leer: ohne Bezeichnung
    label: str | None = Field(default=None, max_length=40)
    # Kabel aus dieser Kassette, mit ihrer Nummer; null: loses Patchkabel
    cassette_id: DbId | None = None
    # Nur bei LWL; aus einer Kassette gilt deren Typ
    fiber: Fiber = ""

    @field_validator("label")
    @classmethod
    def clean_label(cls, value: str | None) -> str | None:
        return None if value is None else _clean_label(value)


class ConnectOut(BaseModel):
    id: int
    # Wie das Kabel heißt, auch wenn inzwischen jemand die angekündigte Nummer bekommen hat
    label: str


def _text(ref: PortRef, label: str) -> str:
    return f"{ref.title} ({label})" if label else ref.title


def log_ends(
    db: Session,
    user: CurrentUser,
    cables: Iterable[tuple[list[PortRef], str | None, str | None]],
) -> None:
    """Verlauf an beiden Geräten, je Gerät ein Eintrag. Je Kabel seine Enden und die Bezeichnung
    vorher und nachher, None: kein Kabel."""
    values: dict[int, tuple[dict[str, str], dict[str, str]]] = {}
    for ends, old, new in cables:
        for ref in ends:
            others = [end for end in ends if end.id != ref.id]
            if not others:
                continue
            before, after = values.setdefault(ref.device_id, ({}, {}))
            key = f"Kabel an {ref.name}"
            if old is not None:
                before[key] = _text(others[0], old)
            if new is not None:
                after[key] = _text(others[0], new)
    for device in db.scalars(select(RackDevice).where(RackDevice.id.in_(values))):
        log(db, user, device, *values[device.id], CABLES)


@router.post("/kabel")
def connect(request: Request, body: ConnectIn, user: Reader, db: DbDep) -> ConnectOut:
    return plug_in(request, body, user, db)


def plug_in(
    request: Request, body: ConnectIn, user: CurrentUser, db: Session, *, unique: bool = True
) -> ConnectOut:
    """Prüft und verbindet. `unique` aus: Beim Einlesen zählt, was auf dem Kabel steht, auch wenn
    eine Nummer nach Vorgabe dort doppelt vorkommt; sonst fehlte das Kabel."""

    def checked() -> list[PortRef]:
        access = maintainer(db, user)
        ends = [_port(db, body.port_id), _port(db, body.other_id)]
        if not any_own(access, ends):
            raise none_own("Geräte")
        return ends

    # Vor und nach dem Warten: Bereich und Anschlüsse können sich inzwischen geändert haben
    checked()
    lock_racks(db)
    start, other = checked()
    if start.id == other.id:
        raise invalid("Ein Kabel braucht zwei verschiedene Anschlüsse.")
    if problem := join_problem(db, start, other):
        raise conflict(problem)
    check_fiber(start.kind, body.fiber)
    cassette: RackCassette | None
    across = start.room_id != other.room_id
    if body.cassette_id is not None:
        if across:
            raise conflict(CASSETTE_STAYS)
        cassette, _ = cassette_link.check_seat(db, body.cassette_id, start.kind, start.room_id)
    else:
        # Eine Datei kennt nur die Nummer
        cassette = (
            None
            if unique or across
            else cassette_link.by_label(db, body.label or "", start.kind, start.room_id)
        )
    if cassette is not None:
        label = cassette.label
    elif body.label is None:
        label = cable_numbers.take_number(db, user, start.kind)
    else:
        label = body.label
        if unique:
            cable_numbers.check_number(db, label)
    cable = lay_cable(db, user, start, other, label)
    cable.fiber = body.fiber if cassette is None else ""
    log_ends(db, user, [([start, other], None, cable.label)])
    if cassette is not None:
        cassette.cable_id = cable.id
        db.flush()
        cassette_link.log_plugged(db, user, {cable.id: [start.title, other.title]})
    audit_cable(db, request, user, "verbunden", cable, [start, other])
    db.commit()
    return ConnectOut(id=cable.id, label=cable.label)


CASSETTE_STAYS = "Ein Kabel aus einer Kassette reicht nicht in einen anderen Raum."


def join_problem(db: Session, start: PortRef, other: PortRef, free: Collection[int] = ()) -> str:
    """Warum sich zwei Anschlüsse nicht verbinden lassen; leer: Es geht. `free`: Kabel, die vorher
    getrennt werden."""
    for ref in (start, other):
        if ref.panel_port_id is not None or (ref.cable_id is not None and ref.cable_id not in free):
            return f"„{ref.title}“ ist inzwischen belegt."
    if start.room_id is None or other.room_id is None:
        return NOT_MOUNTED
    if not port_refs(db, RackPort.id == other.id, *_goes_with(start)):
        return (
            "Verbinden lassen sich nur Anschlüsse derselben Art an zwei Geräten im selben Raum. "
            "In andere Räume geht es über ein Patchfeld. Nur ein Gerät ohne Rack erreicht mit "
            "einem Netzwerkkabel auch andere Räume am selben Standort."
        )
    return ""


def lay_cable(
    db: Session, user: CurrentUser, start: PortRef, other: PortRef, label: str = ""
) -> RackCable:
    """Steckt ein Kabel. Geprüft hat der Aufrufer, `lock_racks`, Verlauf und Protokoll auch."""
    cable = RackCable(label=label, created_by=user.display_name[:200], created_by_id=user.user_id)
    db.add(cable)
    db.flush()
    db.execute(
        update(RackPort).where(RackPort.id.in_([start.id, other.id])).values(cable_id=cable.id)
    )
    return cable


def audit_cable(
    db: Session,
    request: Request,
    user: CurrentUser,
    action: str,
    cable: RackCable,
    ends: list[PortRef],
    **more: Any,
) -> None:
    details: dict[str, Any] = {"enden": [ref.title for ref in ends], "bezeichnung": cable.label}
    if cable.fiber:
        details["fasertyp"] = fiber_text(cable.fiber)
    details |= more
    if ref := cassette_link.refs_of(db, [cable.id]).get(cable.id):
        details["kassette"] = cassette_link.ref_text(ref)
    ip = request_ip(request)
    audit(db, user, ip, f"rack_kabel.{action}", "rack_kabel", cable.id, details)


def _own_cable(db: Session, user: CurrentUser, cable_id: int) -> tuple[RackCable, list[PortRef]]:
    def checked(row: RackCable | None) -> tuple[RackCable, list[PortRef]]:
        if row is None:
            raise HTTPException(status_code=404, detail="Dieses Kabel gibt es nicht mehr.")
        ends = port_refs(db, RackPort.cable_id == row.id)
        if not can_cut(db, rack_access(db, user), ends):
            raise none_own("Geräte")
        return row, ends

    checked(db.get(RackCable, cable_id))
    lock_racks(db)
    return checked(db.get(RackCable, cable_id, with_for_update=True, populate_existing=True))


@router.put("/kabel/{cable_id}")
def rename_cable(
    request: Request, cable_id: DbId, body: CableIn, user: Reader, db: DbDep
) -> dict[str, int]:
    return set_label(request, cable_id, body, user, db)


def set_label(
    request: Request,
    cable_id: int,
    body: CableIn,
    user: CurrentUser,
    db: Session,
    *,
    unique: bool = True,
) -> dict[str, int]:
    """Ändert Bezeichnung und Fasertyp; `unique` wie bei `plug_in`"""
    cable, ends = _own_cable(db, user, cable_id)
    if body.fiber is not None and body.fiber != cable.fiber:
        _set_fiber(db, request, user, cable, ends, body.fiber)
    before = cable.label
    if before != body.label:
        frames = cassette_link.frames_of(db, [cable.id])
        if not cassette_link.may_rename(db, rack_access(db, user), cable.id):
            raise HTTPException(status_code=403, detail=NOT_YOUR_FRAME)
        # Kassetten sind auch beim Einlesen nie doppelt: Ihre Nummer ist ein Etikett
        if unique or frames:
            cable_numbers.check_number(db, body.label, cable.id)
        elif len({ref.room_id for ref in ends}) == 1 and (
            seat := cassette_link.by_label(db, body.label, ends[0].kind, ends[0].room_id)
        ):
            seat.cable_id = cable.id
            db.flush()
            cassette_link.log_plugged(db, user, {cable.id: [ref.title for ref in ends]})
        cable.label = body.label
        if frames:
            cassette_link.rename(db, user, cable.id, body.label)
        log_ends(db, user, [(ends, before, body.label)])
        audit_cable(db, request, user, "geaendert", cable, ends, vorher=before)
    db.commit()
    return {"id": cable.id}


def _set_fiber(
    db: Session,
    request: Request,
    user: CurrentUser,
    cable: RackCable,
    ends: list[PortRef],
    fiber: str,
) -> None:
    check_fiber(ends[0].kind if ends else "", fiber)
    if cassette_link.fibers_of(db, [cable.id]):
        raise conflict("Der Fasertyp steht an der Kassette, aus der dieses Kabel kommt.")
    before, cable.fiber = cable.fiber, fiber
    names = {ref.device_id: f"Fasertyp des Kabels an {ref.name}" for ref in ends}
    for device in db.scalars(select(RackDevice).where(RackDevice.id.in_(names))):
        key = names[device.id]
        log(db, user, device, {key: fiber_text(before)}, {key: fiber_text(fiber)}, CABLES)
    more = {"fasertyp": fiber_text(fiber), "fasertyp_vorher": fiber_text(before)}
    audit_cable(db, request, user, "geaendert", cable, ends, **more)


@router.delete("/kabel/{cable_id}")
def disconnect(request: Request, cable_id: DbId, user: Reader, db: DbDep) -> dict[str, bool]:
    cable, ends = _own_cable(db, user, cable_id)
    log_ends(db, user, [(ends, cable.label, None)])
    audit_cable(db, request, user, "getrennt", cable, ends)
    log_unplugged(db, user, {cable.id: ends})
    remove_cables(db, [cable.id])
    db.commit()
    return {"deleted": True}


def log_unplugged(db: Session, user: CurrentUser, cables: dict[int, list[PortRef]]) -> None:
    """Verlauf an den Rahmen, vor `remove_cables`; die Kassetten sind danach frei."""
    titles = {key: [ref.title for ref in ends] for key, ends in cables.items()}
    cassette_link.log_plugged(db, user, titles, gone=True)


def remove_cables(db: Session, cable_ids: Collection[int]) -> None:
    db.execute(update(RackPort).where(RackPort.cable_id.in_(cable_ids)).values(cable_id=None))
    db.execute(delete(RackCable).where(RackCable.id.in_(cable_ids)))


# --- Wenn sich Geräte ändern ------------------------------------------------------------------


def cut_cables(
    db: Session, user: CurrentUser, ip: str | None, cables: dict[int, list[PortRef]], reason: str
) -> None:
    """Trennt Kabel, weil ein Gerät oder Anschluss wegfällt oder umzieht. `lock_racks` hält der
    Aufrufer; ein Ende gehört zu dem Gerät, das er pflegt."""
    if not cables:
        return
    labels = {
        row.id: row.label
        for row in db.scalars(select(RackCable).where(RackCable.id.in_(cables.keys())))
    }
    log_ends(db, user, [(ends, labels.get(key, ""), None) for key, ends in cables.items()])
    lines = []
    for cable_id, ends in cables.items():
        titles = " und ".join(ref.title for ref in ends)
        lines.append(f"{titles} ({labels[cable_id]})" if labels.get(cable_id) else titles)
    for start in range(0, len(lines), 200):
        details = {"grund": reason, "anzahl": len(lines), "kabel": lines[start : start + 200]}
        audit(db, user, ip, "rack_kabel.mitgetrennt", "rack_kabel", "mehrere", details)
    log_unplugged(db, user, cables)
    remove_cables(db, cables.keys())


def _cables_of(db: Session, device_ids: Collection[int]) -> dict[int, list[PortRef]]:
    """Kabel, die an diesen Geräten stecken oder aus ihren Kassetten kommen"""
    ids: set[int] = {
        cable_id
        for cable_id in db.scalars(
            select(RackPort.cable_id)
            .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
            .where(RackPortGroup.device_id.in_(device_ids))
        )
        if cable_id is not None
    }
    for from_frame in cassette_link.plugged_in(db, device_ids).values():
        ids.update(from_frame)
    return cable_ends(db, ids)


def cut_devices(
    db: Session, user: CurrentUser, ip: str | None, device_ids: Collection[int], reason: str
) -> None:
    """Alle Kabel dieser Geräte, vor dem Löschen oder Ausbauen."""
    cut_cables(db, user, ip, _cables_of(db, device_ids), reason)


def cut_ports(
    db: Session, user: CurrentUser, ip: str | None, port_ids: Collection[int], reason: str
) -> None:
    used = db.scalars(
        select(RackPort.cable_id).where(RackPort.id.in_(port_ids), RackPort.cable_id.is_not(None))
    )
    cut_cables(db, user, ip, cable_ends(db, {cable_id for cable_id in used if cable_id}), reason)


def sites_of_rooms(db: Session, room_ids: Iterable[int | None]) -> dict[int | None, int]:
    """Raum → Standort"""
    return {
        room_id: site_id
        for room_id, site_id in db.execute(
            select(InventoryRoom.id, InventorySection.site_id)
            .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
            .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
            .where(InventoryRoom.id.in_({room_id for room_id in room_ids if room_id is not None}))
        ).all()
    }


def apart(ends: Collection[PortRef], sites: dict[int | None, int]) -> bool:
    """Liegen die Enden so, dass kein Kabel dazwischen stecken kann? Dieselbe Regel wie
    `in_reach`."""
    rooms = {ref.room_id for ref in ends}
    if None in rooms:
        return True
    if len(rooms) == 1:
        return False
    return (
        not any(ref.loose for ref in ends)
        or any(ref.kind not in NETWORK for ref in ends)
        or len({sites.get(room_id) for room_id in rooms}) > 1
    )


def cut_other_rooms(
    db: Session, user: CurrentUser, ip: str | None, device_id: int, reason: str
) -> None:
    """Nach dem Umsetzen: Kabel, deren Enden zu weit auseinanderliegen oder deren Kassette in
    einem anderen Raum sitzt als eins davon."""
    cables = _cables_of(db, [device_id])
    frames = cassette_link.frame_rooms(db, cables.keys())
    sites = sites_of_rooms(db, (ref.room_id for ends in cables.values() for ref in ends))
    gone = {
        key: ends
        for key, ends in cables.items()
        if apart(ends, sites)
        or (key in frames and {ref.room_id for ref in ends} != {frames[key][1]})
    }
    cut_cables(db, user, ip, gone, reason)


def cables_leaving(db: Session, device_ids: Collection[int], room_id: int) -> int:
    """Kabel, die nicht mehr stecken könnten, wenn diese Geräte in ihrem Rack in den Raum
    umziehen: Ein Ende bleibt zurück, oder die Kassette sitzt in einem anderen Rack."""
    inside = set(device_ids)
    cables = _cables_of(db, inside)
    frames = cassette_link.frame_rooms(db, cables.keys())
    sites = sites_of_rooms(db, [room_id, *(ref.room_id for e in cables.values() for ref in e)])
    count = 0
    for key, ends in cables.items():
        after = [replace(ref, room_id=room_id) if ref.device_id in inside else ref for ref in ends]
        stays = any(ref.device_id not in inside for ref in ends)
        count += (stays and apart(after, sites)) or (
            key in frames and (stays or frames[key][0] not in inside)
        )
    return count


def cable_counts(db: Session, device_ids: Collection[int]) -> dict[int, int]:
    rows = db.execute(
        select(RackPortGroup.device_id, func.count())
        .join(RackPort, RackPort.group_id == RackPortGroup.id)
        .where(RackPortGroup.device_id.in_(device_ids), RackPort.cable_id.is_not(None))
        .group_by(RackPortGroup.device_id)
    ).all()
    counts = {device_id: int(count) for device_id, count in rows}
    # Ein Rahmen hat keine Anschlüsse; bei ihm zählen die gesteckten Kassetten
    for device_id, cables in cassette_link.plugged_in(db, device_ids).items():
        counts[device_id] = counts.get(device_id, 0) + len(cables)
    return counts


def run_names(db: Session, device_ids: Collection[int]) -> dict[int, str]:
    """Geräte mit fester Leitung und deren Name; sie bleiben, bis die Leitung gelöscht ist."""
    out: dict[int, str] = {}
    for run in db.scalars(select(RackRun).order_by(func.lower(RackRun.name))):
        for device_id in (run.a_device_id, run.b_device_id):
            if device_id in device_ids:
                out.setdefault(device_id, run.name)
    return out


def patch_problem(db: Session, device_id: int) -> tuple[str, str] | None:
    """Vor dem Wechsel der Art: Nur ein Patchfeld hat feste Leitungen und Kabel zu sich
    selbst. Der Grund als Satz und kurz für die Mehrfachbearbeitung."""
    if text := _run_text(db, device_id):
        return text, "eine feste Leitung ist noch aufgelegt"
    refs = port_refs(db, RackDevice.id == device_id)
    if any(ref.line_port_id or ref.panel_port_id for ref in refs):
        return (
            "Hier ist noch eine Leitung zwischen einem Raum und einem Patchfeld eingetragen. Lös "
            "sie zuerst.",
            "eine Leitung aus einem Raum ist noch aufgelegt",
        )
    if any(ref.plan_place_id for ref in refs):
        return (
            "Hier ist noch ein Access Point aufgelegt. Nimm dort den Anschluss heraus.",
            "ein Access Point ist noch aufgelegt",
        )
    if any(
        len({ref.device_id for ref in ends}) == 1 for ends in _cables_of(db, [device_id]).values()
    ):
        return (
            "Ein Kabel verbindet zwei Anschlüsse dieses Patchfelds. Trenn es zuerst.",
            "ein Kabel verbindet zwei seiner Anschlüsse",
        )
    return None


def _run_text(db: Session, device_id: int) -> str:
    name = run_names(db, [device_id]).get(device_id)
    if name is None:
        return ""
    return f"Hinten ist noch die feste Leitung „{name}“ aufgelegt. Lösch sie zuerst."


def check_no_run(db: Session, device_id: int) -> None:
    if text := _run_text(db, device_id):
        raise conflict(text)
