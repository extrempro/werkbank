"""Am Netzplan entscheiden: Punkte zu klären, gefundene Verbindungen als Kabel, Anordnung.

Lesen darf jedes Recht „Racks & Kabel“, entscheiden, wer das Gerät pflegt. Der Server rechnet den
Plan bei jeder Entscheidung neu und nimmt nur, was dort gerade steht: Aus dem Browser kommt nie
eine Verbindung, die kein Switch meldet. Geändert werden nur Kabel in der Werkbank. Ein Kabel
verlässt nie den Raum (cables.py); zwischen Räumen bleibt der Weg über Patchfelder Handarbeit.
"""

from collections.abc import Collection, Iterable
from collections.abc import Set as AbstractSet
from dataclasses import dataclass, field
from datetime import datetime
from typing import Annotated, Literal, Self

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, select, tuple_, update
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_DB_ID, BulkResult
from werkbank.core.deps import DbDep
from werkbank.core.people import oid_of, user_oids
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.monitoring.fortigate.models import FgDevice
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.cables import (
    PATCH,
    PortRef,
    any_own,
    apart,
    cable_ends,
    can_cut,
    free_for,
    join_problem,
    lay_cable,
    log_ends,
    log_unplugged,
    port_refs,
    remove_cables,
    sites_of_rooms,
)
from werkbank.modules.racks.clusters import Clusters
from werkbank.modules.racks.common import (
    FOREIGN,
    DbId,
    Reader,
    audit,
    conflict,
    device_rooms,
    lock_racks,
    maintainer,
    rack_access,
    request_ip,
)
from werkbank.modules.racks.models import RackCable, RackDevice, RackPort
from werkbank.modules.racks.neighbor_models import (
    TUNNEL_NAME,
    RackNeighborDecision,
    RackNeighborReading,
    RackPlanOffset,
    RackTunnelPeer,
    RackTunnelWay,
)
from werkbank.modules.racks.topology import (
    DIRECT,
    GATES,
    End,
    Point,
    State,
    Unit,
    ha_of,
    may_move,
    read_state,
    tunnels_of,
    units_of,
)
from werkbank.modules.racks.tunnels import ANY, Gate, Tunnel, TunnelRow, Way, sees_tunnels
from werkbank.modules.racks.vlan_compare import own_ports
from werkbank.modules.racks.vlan_links import visible_for
from werkbank.modules.racks.vlan_match import OwnPort, ReadPort, match_ports

router = APIRouter(prefix="/api/racks/topologie")
# Stacks tragen ihre Nummer mit Minus
UnitId = Annotated[int, Field(ge=-MAX_DB_ID, le=MAX_DB_ID)]
# So viele Kabel auf einmal; mehr gemeldete Verbindungen ohne Kabel hat kein Netz am Stück
CABLES_MAX = 500
LINES_MAX = 200
HISTORY_MAX = 50
REASON_MAX = 500
SAID_MAX = 300
# Weiter weg wäre die Zeichnung nicht mehr zu überblicken
FAR = 20_000
TAKEN, KEPT, REOPENED, THROUGH = "uebernommen", "gelassen", "geoeffnet", "firewall"
GONE = "Diesen Punkt gibt es so nicht mehr. Bitte neu laden."
NO_GATE = (
    "In diesem Raum hat keine Firewall einen freien Anschluss derselben Art, den du verbinden "
    "darfst. Steht sie in einem anderen Raum, trag den Weg über die Patchfelder am Anschluss ein. "
    "Der Punkt verschwindet dann von selbst."
)
OTHER_ROOM = (
    "Die Geräte stehen in verschiedenen Räumen. Dort trägst du den Weg über die Patchfelder ein."
)
THROUGH_PANEL = "Der eingetragene Weg führt über ein Patchfeld. Ändere ihn dort, wo er steckt."


# --- Anschlüsse und Kabel ---------------------------------------------------------------------


class _Ports:
    """Findet zu den Enden im Plan die Anschlüsse in der Werkbank"""

    def __init__(self, db: Session, state: State, ends: Iterable[End]) -> None:
        self.state = state
        rows = list(ends)
        # Eine Firewall meldet selbst nichts; ihren Anschluss nennt nur das Gegenüber. Was ein
        # Switch selbst meldet, ist schon zugeordnet oder bewusst offen
        self.silent = set(state.units) - {item.unit.id for item in state.reported}
        open_units = {end.unit for end in rows if end.port_id is None} & self.silent
        devices = {device.id for unit in open_units for device in state.units[unit].devices}
        self.own: dict[int, list[OwnPort]] = own_ports(db, devices) if devices else {}
        self.ids = {end: found for end in rows if (found := self._find(end)) is not None}
        found_ids = set(self.ids.values())
        refs = port_refs(db, RackPort.id.in_(found_ids)) if found_ids else []
        self.refs = {ref.id: ref for ref in refs}

    def _find(self, end: End) -> int | None:
        if end.port_id is not None or not end.port or end.unit not in self.silent:
            return end.port_id
        unit = self.state.units[end.unit]
        members = {row.stack_no: row.id for row in unit.devices if row.stack_no is not None}
        own = [port for device in unit.devices for port in self.own.get(device.id, [])]
        pairs = match_ports([ReadPort(end.port)], own, members if unit.id < 0 else {}, {}).pairs
        return next(iter(pairs), None)

    def ref(self, end: End) -> PortRef | None:
        return self.refs.get(self.ids.get(end, 0))

    def title(self, end: End) -> str:
        """„SW-1, Anschluss 5“; ohne Anschluss in der Werkbank so, wie er gemeldet wird"""
        if ref := self.ref(end):
            return ref.title
        name = self.state.units[end.unit].name
        return f"{name}, Anschluss {end.port}" if end.port else name


@dataclass
class _Join:
    """Ein Kabel, das sich aus dem Gelesenen eintragen lässt"""

    a: PortRef | None
    b: PortRef | None
    # Warum es nicht geht; leer: geht
    problem: str = ""
    # Es scheitert nur daran, dass die Geräte in verschiedenen Räumen stehen
    apart: bool = False
    # Kabel, die dafür getrennt werden: Kennung → Enden
    removes: dict[int, list[PortRef]] = field(default_factory=dict)


def _join(
    db: Session, access: NetAccess, ports: _Ports, near: End, far: End, replace: bool
) -> _Join:
    """`replace`: Ein Kabel, das laut Plan woanders steckt, darf dafür getrennt werden"""
    out = _Join(ports.ref(near), ports.ref(far))
    a, b = out.a, out.b
    if a is None or b is None:
        end = near if a is None else far
        out.problem = f"„{ports.title(end)}“ gibt es in der Werkbank nicht als Anschluss."
        if not end.port:
            out.problem = f"An welchem Anschluss von „{ports.title(end)}“ es steckt, ist offen."
        return out
    if not any_own(access, [a, b]):
        out.problem = "Beide Geräte gehören zu Bereichen, die du nicht pflegst."
        return out
    if replace and any(ref.panel_port_id is not None for ref in (a, b)):
        out.problem = THROUGH_PANEL
        return out
    if replace:
        out.removes = cable_ends(db, {ref.cable_id for ref in (a, b) if ref.cable_id is not None})
        for ends in out.removes.values():
            if any(end.device_kind == PATCH for end in ends):
                out.problem = THROUGH_PANEL
                return out
            if not can_cut(db, access, ends):
                titles = " und ".join(end.title for end in ends)
                out.problem = f"Das Kabel zwischen {titles} {FOREIGN}."
                return out
    placed = a.room_id is not None and b.room_id is not None
    if placed and apart([a, b], sites_of_rooms(db, [a.room_id, b.room_id])):
        out.problem, out.apart = OTHER_ROOM, True
        return out
    if taken := next((ref for ref in (a, b) if ref.taken and not replace), None):
        out.problem = f"An „{taken.title}“ steckt schon ein Kabel."
        return out
    out.problem = join_problem(db, a, b, out.removes)
    return out


# --- Punkte zu klären -------------------------------------------------------------------------


class PortLink(BaseModel):
    """Anschluss in der Werkbank, zum Öffnen am Gerät"""

    device_id: int
    port_id: int
    title: str


class GatePort(BaseModel):
    """Freier Anschluss an einer Firewall oder einem Router im selben Raum"""

    port_id: int
    title: str


class DecisionOut(BaseModel):
    at: datetime
    # uebernommen, gelassen, geoeffnet, direkt oder firewall
    action: str
    entered: str
    found: str
    reason: str
    by: str
    by_oid: str | None


class PointOut(BaseModel):
    """Was sich an einem Punkt entscheiden lässt"""

    # Lässt sich das Gelesene als Kabel eintragen? Bei einem unbekannten Gerät nie
    can_take: bool
    # Anderer Standort: freie Anschlüsse der Firewall, über die es geht
    gates: list[GatePort]
    # Warum sich dort nichts eintragen lässt
    gate_problem: str
    # Warum sie sich nicht als direkte Leitung bestätigen lässt; leer: geht
    direct_problem: str
    # Warum nicht; leer: geht oder kommt nicht in Frage
    problem: str
    # Das Kabel danach, z. B. „SW-1, Anschluss 3 und SW-2, Anschluss 1“
    cable: str
    # Kabel, die dafür getrennt werden
    removes: list[str]
    ends: list[PortLink]
    history: list[DecisionOut]


def _point(state: State, key: str) -> Point:
    found = next((point for point in state.points if point.out.key == key), None)
    if found is None:
        raise HTTPException(status_code=404, detail=GONE)
    return found


def _take(db: Session, access: NetAccess, state: State, point: Point) -> _Join | None:
    if point.far is None:
        return None
    ports = _Ports(db, state, [point.near, point.far])
    return _join(db, access, ports, point.near, point.far, replace=True)


def _gates(
    db: Session, access: NetAccess, state: State, point: Point
) -> tuple[PortRef | None, list[PortRef], str]:
    """Der eigene Anschluss, die freien der Firewall dazu und sonst, warum es nicht geht"""
    if point.out.kind != "entfernt":
        return None, [], ""
    ports = _Ports(db, state, [point.near])
    near = ports.ref(point.near)
    if near is None:
        title = ports.title(point.near)
        return None, [], f"„{title}“ gibt es in der Werkbank nicht als Anschluss."
    if near.taken:
        text = f"An „{near.title}“ steckt laut Werkbank schon ein Kabel. Ändere es am Anschluss."
        return near, [], text
    free = free_for(db, near, RackDevice.kind.in_(GATES)) if near.room_id is not None else []
    found = [ref for ref in free if any_own(access, [near, ref])]
    return near, found, "" if found else NO_GATE


def _pair(ends: Iterable[PortRef]) -> str:
    return " und ".join(end.title for end in ends)


def _history(db: Session, user: CurrentUser, point: Point) -> list[DecisionOut]:
    rows = list(
        db.scalars(
            select(RackNeighborDecision)
            .where(
                RackNeighborDecision.device_id == point.out.device_id,
                RackNeighborDecision.port == point.out.port,
            )
            .order_by(RackNeighborDecision.at.desc(), RackNeighborDecision.id.desc())
            .limit(HISTORY_MAX)
        )
    )
    visible = visible_for(db, user)
    oids = user_oids(db, [row.by_id for row in rows])
    return [
        DecisionOut(
            at=row.at,
            action=row.action,
            entered=row.entered,
            found=row.found
            if visible.sees(RackNeighborReading(kind=row.source, key=row.source_key))
            else "",
            reason=row.reason,
            by=row.by,
            by_oid=oid_of(oids, row.by_id),
        )
        for row in rows
    ]


Key = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]


@router.get("/klaeren/{key}")
def read_point(key: Key, user: Reader, db: DbDep) -> PointOut:
    state = read_state(db, user, now_utc())
    point = _point(state, key)
    access = rack_access(db, user)
    join = _take(db, access, state, point)
    ends = [ref for ref in (join.a, join.b) if ref is not None] if join else []
    _, gates, gate_problem = _gates(db, access, state, point)
    return PointOut(
        can_take=join is not None and not join.problem,
        problem=join.problem if join else "",
        gates=[GatePort(port_id=ref.id, title=ref.title) for ref in gates],
        gate_problem=gate_problem,
        direct_problem=point.clash,
        cable=_pair(ends) if len(ends) == 2 else "",
        removes=[_pair(refs) for refs in join.removes.values()] if join else [],
        ends=[PortLink(device_id=ref.device_id, port_id=ref.id, title=ref.title) for ref in ends],
        history=_history(db, user, point),
    )


class DecideIn(BaseModel):
    # direkt und firewall nur bei einer Meldung von einem anderen Standort
    action: Literal["uebernehmen", "lassen", "oeffnen", "direkt", "firewall"]
    # firewall: ihr Anschluss, aus `gates`
    gate_port_id: DbId | None = None
    reason: str = Field(default="", max_length=REASON_MAX)
    # Stand der Meldung und Kabel danach, wie die Person sie gesehen hat
    read_at: datetime | None = None
    cable: str = Field(default="", max_length=400)
    # Kabel, von denen die Person gesehen hat, dass sie getrennt werden
    removes: list[Annotated[str, Field(max_length=400)]] = Field(default_factory=list, max_length=2)

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, value: str) -> str:
        return plain_text(value, REASON_MAX)

    @model_validator(mode="after")
    def needs_reason(self) -> Self:
        if self.action == "lassen" and not self.reason:
            raise ValueError("Bitte einen Grund eintragen.")
        if (self.action == "firewall") != (self.gate_port_id is not None):
            raise ValueError("Bitte den Anschluss der Firewall wählen.")
        return self


@router.post("/klaeren/{key}")
def decide(request: Request, key: Key, body: DecideIn, user: Reader, db: DbDep) -> dict[str, bool]:
    maintainer(db, user)
    lock_racks(db)
    access = rack_access(db, user)
    state = read_state(db, user, now_utc())
    point = _point(state, key)
    out = point.out
    if not out.can_edit:
        raise HTTPException(status_code=403, detail=f"Der Switch {FOREIGN}.")
    if (out.kept is not None) != (body.action == "oeffnen"):
        raise conflict("Das hat inzwischen schon jemand entschieden. Bitte neu laden.")
    # Wer den Namen nicht sieht, erkennt nicht, ob sich dort inzwischen ein anderes Gerät meldet
    if body.read_at != out.read_at and not visible_for(db, user).sees(point.row):
        raise conflict("Der Switch hat inzwischen neu gemeldet. Bitte neu laden.")
    ip = request_ip(request)
    if body.action in ("direkt", "firewall") and out.kind != "entfernt":
        raise conflict(GONE)
    if body.action == "direkt" and point.clash:
        raise conflict(f"{point.clash} Ändere oder trenne es zuerst.")
    if body.action == "firewall":
        near, gates, problem = _gates(db, access, state, point)
        gate = next((ref for ref in gates if ref.id == body.gate_port_id), None)
        if near is None or gate is None:
            raise conflict(problem or "Dieser Anschluss ist inzwischen belegt. Bitte neu laden.")
        if problem := join_problem(db, near, gate):
            raise conflict(problem)
        _plug_in(db, user, ip, [(near, gate)], {})
    if body.action == "uebernehmen":
        join = _take(db, access, state, point)
        if join is None:
            raise conflict("Leg das Gerät zuerst an, dann lässt sich ein Kabel eintragen.")
        if join.problem or join.a is None or join.b is None:
            raise conflict(join.problem)
        removes = sorted(_pair(refs) for refs in join.removes.values())
        if removes != sorted(body.removes) or _pair([join.a, join.b]) != body.cable:
            raise conflict("Die Kabel haben sich inzwischen geändert. Bitte neu laden.")
        _plug_in(db, user, ip, [(join.a, join.b)], join.removes)
    _note(db, user, point, body)
    if body.action == "direkt":
        # Gilt für beide Enden, auch wenn später nur noch das andere meldet
        for twin in point.twins:
            if twin.out.kept is None:
                _note(db, user, twin, body)
    if body.action == "oeffnen" and out.kept is not None and out.kept.direct:
        _reopen_twins(db, state, point)
    details = {"anschluss": out.port, "art": out.kind, "grund_zeichen": len(body.reason)}
    done = _done(body)
    audit(db, user, ip, f"netzplan.{done}", "rack_geraet", out.device_id, details)
    db.commit()
    return {"ok": True}


def _done(body: DecideIn) -> str:
    return {
        "uebernehmen": TAKEN,
        "lassen": KEPT,
        "oeffnen": REOPENED,
        "direkt": DIRECT,
        "firewall": THROUGH,
    }[body.action]


def _reopen_twins(db: Session, state: State, point: Point) -> None:
    """Nimmt die Bestätigung auch am anderen Ende zurück, selbst wenn es gerade nichts meldet"""
    ends = {(twin.out.device_id, twin.out.port) for twin in point.twins}
    if point.far is not None:
        ends |= {(row.id, point.far.port) for row in state.units[point.far.unit].devices}
    db.execute(
        update(RackNeighborDecision)
        .where(
            tuple_(RackNeighborDecision.device_id, RackNeighborDecision.port).in_(ends),
            RackNeighborDecision.action == DIRECT,
            RackNeighborDecision.active.is_(True),
        )
        .values(active=False)
    )


def _note(db: Session, user: CurrentUser, point: Point, body: DecideIn) -> None:
    out = point.out
    db.execute(
        update(RackNeighborDecision)
        .where(
            RackNeighborDecision.device_id == out.device_id,
            RackNeighborDecision.port == out.port,
            RackNeighborDecision.value == point.value,
            RackNeighborDecision.active.is_(True),
        )
        .values(active=False)
    )
    db.add(
        RackNeighborDecision(
            device_id=out.device_id,
            port=out.port,
            action=_done(body),
            value=point.value,
            entered=out.entered[:SAID_MAX],
            found=out.found[:SAID_MAX],
            source=point.row.kind,
            source_key=point.row.key,
            reason=body.reason,
            active=body.action in ("lassen", "direkt"),
            at=now_utc(),
            by=user.display_name[:200],
            by_id=user.user_id,
        )
    )


def _plug_in(
    db: Session,
    user: CurrentUser,
    ip: str | None,
    pairs: Collection[tuple[PortRef, PortRef]],
    removes: dict[int, list[PortRef]],
) -> None:
    """Trennt und steckt Kabel, mit Verlauf an den Geräten und einem Eintrag im Protokoll.
    Geprüft hat der Aufrufer, `lock_racks` hält er auch."""
    query = select(RackCable).where(RackCable.id.in_(removes))
    labels = {row.id: row.label for row in db.scalars(query)}
    if removes:
        log_ends(db, user, [(ends, labels.get(key, ""), None) for key, ends in removes.items()])
        log_unplugged(db, user, removes)
        remove_cables(db, removes.keys())
    for a, b in pairs:
        lay_cable(db, user, a, b)
    log_ends(db, user, [([a, b], None, "") for a, b in pairs])
    lines = [_pair(pair) for pair in pairs]
    gone = [_pair(ends) for ends in removes.values()]
    for start in range(0, len(lines), LINES_MAX):
        details = {"grund": "aus dem Netzplan", "anzahl": len(lines)}
        details |= {"kabel": lines[start : start + LINES_MAX], "getrennt": gone}
        audit(db, user, ip, "rack_kabel.uebernommen", "rack_kabel", "mehrere", details)


# --- Gefundene Verbindungen als Kabel ---------------------------------------------------------


class OfferOut(BaseModel):
    """Gelesene Verbindung, für die noch kein Kabel eingetragen ist"""

    a: str
    b: str
    a_link: PortLink | None
    b_link: PortLink | None
    # geht; raum: verschiedene Räume, der Weg geht über Patchfelder; nicht: mit Grund
    state: Literal["geht", "raum", "nicht"]
    problem: str
    # Raum, bei zweien beide
    rooms: list[str]


def _offers(
    db: Session,
    access: NetAccess,
    state: State,
    wanted: AbstractSet[frozenset[int]] | None = None,
    device_id: int | None = None,
) -> list[tuple[OfferOut, _Join]]:
    """`wanted`: nur diese Paare von Anschlüssen; `device_id`: nur an diesem Gerät. Höchstens
    `CABLES_MAX`, die gehen; der Rest kommt, sobald sie eingetragen sind."""
    plugs = state.without_cable
    ports = _Ports(db, state, [end for plug in plugs for end in (plug.a, plug.b)])
    if wanted is not None:
        plugs = [p for p in plugs if {ports.ids.get(p.a, 0), ports.ids.get(p.b, 0)} in wanted]
    if device_id is not None:
        plugs = [
            plug
            for plug in plugs
            if any(ref and ref.device_id == device_id for ref in map(ports.ref, (plug.a, plug.b)))
        ]
    rooms = device_rooms(db)
    out = []
    good = 0
    for plug in plugs:
        if good == CABLES_MAX:
            break
        join = _join(db, access, ports, plug.a, plug.b, replace=False)
        good += not join.problem
        # Beim Stack zählt das Mitglied mit dem Anschluss
        places = [
            rooms[room_id].name if room_id in rooms else "ohne Raum"
            for room_id in dict.fromkeys(
                ref.room_id if ref else state.units[end.unit].room_id
                for end, ref in ((plug.a, join.a), (plug.b, join.b))
            )
        ]
        offer = OfferOut(
            a=ports.title(plug.a),
            b=ports.title(plug.b),
            a_link=_link(join.a),
            b_link=_link(join.b),
            state="raum" if join.apart else "nicht" if join.problem else "geht",
            problem=join.problem,
            rooms=places,
        )
        out.append((offer, join))
    return out


def _link(ref: PortRef | None) -> PortLink | None:
    if ref is None:
        return None
    return PortLink(device_id=ref.device_id, port_id=ref.id, title=ref.title)


@router.get("/kabel")
def read_offers(user: Reader, db: DbDep, device_id: DbId | None = None) -> list[OfferOut]:
    access = maintainer(db, user)
    state = read_state(db, user, now_utc())
    return [offer for offer, _ in _offers(db, access, state, device_id=device_id)]


class TakeIn(BaseModel):
    # Paare von Anschlüssen aus `GET /kabel`
    pairs: list[tuple[DbId, DbId]] = Field(min_length=1, max_length=CABLES_MAX)


@router.post("/kabel")
def take_offers(request: Request, body: TakeIn, user: Reader, db: DbDep) -> BulkResult:
    maintainer(db, user)
    lock_racks(db)
    access = rack_access(db, user)
    state = read_state(db, user, now_utc())
    wanted = {frozenset(pair) for pair in body.pairs}
    found = {
        frozenset({join.a.id, join.b.id}): (join.a, join.b)
        for offer, join in _offers(db, access, state, wanted)
        if offer.state == "geht" and join.a is not None and join.b is not None
    }
    used: set[int] = set()
    chosen = []
    # Zwei Verbindungen am selben Anschluss: Nur eine kann ein Kabel sein
    for ids, pair in found.items():
        if not ids & used:
            used |= ids
            chosen.append(pair)
    if not chosen:
        raise conflict("Diese Verbindungen haben sich inzwischen geändert. Bitte neu laden.")
    _plug_in(db, user, request_ip(request), chosen, {})
    db.commit()
    return BulkResult(affected=len(chosen), unchanged=0, skipped=len(wanted) - len(chosen))


# --- VPN-Tunnel -------------------------------------------------------------------------------


def _fortigates(user: CurrentUser) -> None:
    if not sees_tunnels(user):
        raise HTTPException(status_code=403, detail="Dafür brauchst du das Recht „FortiGate“.")


def _may_assign(access: NetAccess, units: dict[int, Unit], gate: Gate) -> bool:
    """Steht eine FortiGate mit HA als mehrere Geräte im Plan, muss man alle pflegen"""
    return bool(gate.units) and all(may_move(access, units[key]) for key in gate.units)


@router.get("/tunnel")
def read_tunnel_rows(user: Reader, db: DbDep) -> list[TunnelRow]:
    """Tunnel der Firewalls im Plan, offene zuerst"""
    _fortigates(user)
    access, units = rack_access(db, user), units_of(db)
    ha = ha_of(db, units)
    rows = tunnels_of(db, units, ha).rows
    chosen = [entry for row in rows for entry in (row.by, row.way_by) if entry]
    oids = user_oids(db, [entry.by_id for entry in chosen])

    def name(unit: int) -> str:
        cluster = ha.of.get(unit)
        return " / ".join(units[key].name for key in (cluster.units if cluster else (unit,)))

    out = [
        TunnelRow(
            gate_id=row.gate.id,
            unit_id=unit.id,
            name=row.name,
            interface=row.interface,
            remote="" if row.remote in ANY else row.remote,
            state=row.state,
            peer_id=row.unit,
            peer=name(row.unit) if row.unit else row.peer.name if row.peer else "",
            by=row.by.by if row.by else "",
            by_oid=oid_of(oids, row.by.by_id) if row.by else None,
            at=row.by.at if row.by else None,
            can_edit=_may_assign(access, units, row.gate),
            way=row.way,
            way_name=row.way_name,
            seen_way=row.seen_way,
            way_by=row.way_by.by if row.way_by else "",
            way_by_oid=oid_of(oids, row.way_by.by_id) if row.way_by else None,
            way_at=row.way_by.at if row.way_by else None,
        )
        for row in rows
        if (unit := units.get(row.gate.unit or 0)) is not None
    ]
    out.sort(key=lambda row: (row.state != "offen", units[row.unit_id].name, row.name))
    return out


def _own_tunnel(
    db: Session, user: CurrentUser, gate_id: int, name: str
) -> tuple[Tunnel, Unit, dict[int, Unit], Clusters]:
    """Der Tunnel und seine Firewall, wenn die Person sie pflegen darf"""
    maintainer(db, user)
    _fortigates(user)
    lock_racks(db)
    # Bis zum Speichern darf niemand die FortiGate löschen
    held = select(FgDevice.id).where(FgDevice.id == gate_id)
    if db.scalar(held.with_for_update(read=True, key_share=True)) is None:
        raise HTTPException(status_code=404, detail="Diesen Tunnel gibt es nicht mehr.")
    access, units = rack_access(db, user), units_of(db)
    ha = ha_of(db, units)
    rows = tunnels_of(db, units, ha).rows
    tunnel = next((r for r in rows if (r.gate.id, r.name) == (gate_id, name)), None)
    unit = units.get(tunnel.gate.unit or 0) if tunnel else None
    if tunnel is None or unit is None:
        raise HTTPException(status_code=404, detail="Diesen Tunnel gibt es nicht mehr.")
    if not _may_assign(access, units, tunnel.gate):
        raise HTTPException(status_code=403, detail=f"Die Firewall {FOREIGN}.")
    return tunnel, unit, units, ha


class PeerIn(BaseModel):
    gate_id: DbId
    tunnel: str = Field(min_length=1, max_length=TUNNEL_NAME)
    # zugeordnet: zu `peer_id`; fremd: gehört nicht zu uns; offen: Zuordnung aufheben
    state: Literal["zugeordnet", "fremd", "offen"]
    peer_id: UnitId | None = None

    @model_validator(mode="after")
    def one_meaning(self) -> Self:
        if (self.state == "zugeordnet") != (self.peer_id is not None):
            raise ValueError("Bitte eine Gegenseite wählen.")
        return self


@router.put("/tunnel")
def set_peer(request: Request, body: PeerIn, user: Reader, db: DbDep) -> dict[str, bool]:
    """Ordnet einem Tunnel seine Gegenseite zu. An den FortiGates ändert das nichts."""
    _, unit, units, ha = _own_tunnel(db, user, body.gate_id, body.tunnel)
    peer = units.get(body.peer_id) if body.peer_id is not None else None
    if body.state == "zugeordnet":
        if peer is None or peer.kind not in GATES:
            raise HTTPException(status_code=404, detail="Dieses Gerät gibt es nicht mehr.")
        if ha.anchors.get(peer.id, peer.id) == ha.anchors.get(unit.id, unit.id):
            raise HTTPException(status_code=422, detail="Die Gegenseite ist ein anderes Gerät.")
    before = db.scalars(
        select(RackTunnelPeer).where(
            RackTunnelPeer.fortigate_id == body.gate_id, RackTunnelPeer.tunnel == body.tunnel
        )
    ).first()
    if before is None and body.state == "offen":
        return {"ok": True}
    # Name des Tunnels nicht: Das Protokoll liest auch, wer die FortiGates nicht sehen darf. Die
    # Kennungen der Zuordnung verbinden die Einträge zu einem Tunnel.
    details: dict[str, object] = {
        "fortigate": body.gate_id,
        "gegenseite": body.state,
        "gegen_geraet": peer.main.id if peer else None,
        "vorher": before and {"zuordnung": before.id, "gegen_geraet": before.peer_id},
    }
    if before is not None:
        db.delete(before)
        db.flush()
    if body.state != "offen":
        row = RackTunnelPeer(
            fortigate_id=body.gate_id,
            tunnel=body.tunnel,
            peer_id=peer.main.id if peer else None,
            by=user.display_name[:200],
            by_id=user.user_id,
        )
        db.add(row)
        db.flush()
        details["zuordnung"] = row.id
    ip = request_ip(request)
    audit(db, user, ip, "netzplan.tunnel_zugeordnet", "rack_geraet", unit.main.id, details)
    db.commit()
    return {"ok": True}


class WayIn(BaseModel):
    gate_id: DbId
    tunnel: str = Field(min_length=1, max_length=TUNNEL_NAME)
    # leer: wieder nach den Adressen
    way: Way


@router.put("/tunnel/weg")
def set_way(request: Request, body: WayIn, user: Reader, db: DbDep) -> dict[str, bool]:
    """Legt fest, worüber ein Tunnel läuft. Das gilt für beide Enden, also ersetzt es auch, was am
    anderen festgelegt ist. An den FortiGates ändert das nichts."""
    tunnel, unit, _, _ = _own_tunnel(db, user, body.gate_id, body.tunnel)
    ends = [tunnel] if tunnel.partner is None else [tunnel, tunnel.partner]
    before = [
        row
        for end in ends
        for row in db.scalars(
            select(RackTunnelWay).where(
                RackTunnelWay.fortigate_id == end.gate.id, RackTunnelWay.tunnel == end.name
            )
        )
    ]
    if (tunnel.way_by.way if tunnel.way_by else "") == body.way:
        return {"ok": True}
    # Name des Tunnels nicht: Das Protokoll liest auch, wer die FortiGates nicht sehen darf
    details = {
        "fortigate": body.gate_id,
        "weg": body.way or "nach_adresse",
        "vorher": tunnel.way_by.way if tunnel.way_by else "nach_adresse",
    }
    if tunnel.partner is not None:
        details["gegenseite"] = tunnel.partner.gate.id
    for row in before:
        db.delete(row)
    db.flush()
    if body.way:
        db.add(
            RackTunnelWay(
                fortigate_id=body.gate_id,
                tunnel=body.tunnel,
                way=body.way,
                by=user.display_name[:200],
                by_id=user.user_id,
            )
        )
    audit(
        db, user, request_ip(request), "netzplan.tunnel_weg", "rack_geraet", unit.main.id, details
    )
    db.commit()
    return {"ok": True}


# --- Anordnung --------------------------------------------------------------------------------


class OffsetIn(BaseModel):
    id: UnitId
    # Gegenüber der automatischen Anordnung
    x: int = Field(ge=-FAR, le=FAR)
    y: int = Field(ge=-FAR, le=FAR)


@router.put("/lage")
def move(body: OffsetIn, user: Reader, db: DbDep) -> dict[str, bool]:
    """Gilt für alle. Wer zuletzt schiebt, bestimmt den Platz."""
    maintainer(db, user)
    lock_racks(db)
    units = units_of(db)
    unit = units.get(body.id)
    if unit is None:
        raise HTTPException(status_code=404, detail="Dieses Gerät gibt es nicht mehr.")
    if not may_move(rack_access(db, user), unit):
        raise HTTPException(status_code=403, detail=f"Das Gerät {FOREIGN}.")
    stack = body.id < 0
    column = RackPlanOffset.stack_id if stack else RackPlanOffset.device_id
    row = db.scalars(select(RackPlanOffset).where(column == abs(body.id))).first()
    if row is None:
        row = RackPlanOffset(
            device_id=None if stack else body.id, stack_id=-body.id if stack else None
        )
        db.add(row)
    row.x, row.y = body.x, body.y
    row.by, row.by_id = user.display_name[:200], user.user_id
    db.commit()
    return {"ok": True}


@router.post("/lage/automatisch")
def arrange(request: Request, user: Reader, db: DbDep) -> dict[str, int]:
    """Nimmt zurück, was von Hand verschoben ist, soweit die Person die Geräte pflegt"""
    maintainer(db, user)
    lock_racks(db)
    access = rack_access(db, user)
    own = {key for key, unit in units_of(db).items() if may_move(access, unit)}
    rows = [
        row.id
        for row in db.scalars(select(RackPlanOffset))
        if (row.device_id or -(row.stack_id or 0)) in own
    ]
    if rows:
        db.execute(delete(RackPlanOffset).where(RackPlanOffset.id.in_(rows)))
        details = {"anzahl": len(rows)}
        audit(db, user, request_ip(request), "netzplan.angeordnet", "netzplan", "mehrere", details)
        db.commit()
    return {"count": len(rows)}
