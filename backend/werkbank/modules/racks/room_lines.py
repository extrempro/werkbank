"""Leitung aus einem Raum zum Patchfeld: Ein Gerät, das ohne Rack in einem Raum steht, hängt über
die verlegte Leitung hinten an einem Patchfeld am selben Standort. Vorn am Patchfeld geht es mit
einem Kabel weiter.

Eine Dose im Raum ist kein eigener Eintrag. Eintragen und lösen darf, wer mindestens eins der
beiden Geräte pflegt.
"""

from collections.abc import Collection, Iterable
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import ColumnElement, or_, select, update
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.sessions import CurrentUser
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.racks import cable_numbers, cassette_link
from werkbank.modules.racks.activity import NETWORK
from werkbank.modules.racks.cables import (
    FREE,
    PATCH,
    FreeDevice,
    PortRef,
    any_own,
    apart,
    at_site_of,
    audit_cable,
    cable_ends,
    cut_cables,
    free_devices,
    in_reach,
    join_problem,
    lay_cable,
    log_ends,
    own_line,
    port_refs,
    same_kind,
    sites_of_rooms,
)
from werkbank.modules.racks.common import (
    CABLES,
    DbId,
    Reader,
    all_rooms,
    audit,
    conflict,
    device_rooms,
    invalid,
    lock_racks,
    log,
    maintainer,
    none_own,
    rack_access,
    request_ip,
)
from werkbank.modules.racks.fiber import Fiber, check_fiber
from werkbank.modules.racks.models import (
    RackCable,
    RackDevice,
    RackPort,
    RackPortGroup,
    device_room,
)
from werkbank.modules.racks.shared import check_unplugged
from werkbank.modules.racks.way_ends import uplinks

router = APIRouter(prefix="/api/racks")
LINES = "rack_leitung"
# Daran kann ein Gerät im Netz hängen
UPSTREAM = ("switch", "router", "firewall")
Uplink = Literal["", "fehlt", "patchfeld"]


# --- Eintragen und lösen ----------------------------------------------------------------------


def _is_free_behind(ref: PortRef) -> bool:
    return ref.run_id is None and ref.plan_place_id is None and ref.line_port_id is None


def _line_problem(db: Session, start: PortRef, panel: PortRef) -> str:
    """Warum die Leitung nicht geht; leer: Sie geht."""
    if not start.loose or start.device_kind == PATCH:
        return (
            "Eine Leitung zum Patchfeld gibt es nur an Geräten, die ohne Rack in einem Raum sind."
        )
    if start.taken:
        return f"„{start.title}“ ist inzwischen belegt."
    if panel.device_kind != PATCH:
        return f"{panel.device} ist kein Patchfeld."
    if not _is_free_behind(panel):
        return f"Hinter „{panel.title}“ liegt inzwischen schon eine Leitung."
    if start.kind not in NETWORK or start.kind.lower() != panel.kind.lower():
        return "Die Arten der beiden Anschlüsse passen nicht zusammen."
    if apart([start, panel], sites_of_rooms(db, [start.room_id, panel.room_id])):
        return "Das Patchfeld ist nicht am selben Standort."
    return ""


def _log(
    db: Session, user: CurrentUser, pairs: Iterable[tuple[PortRef, PortRef]], *, gone: bool = False
) -> None:
    """Verlauf an beiden Geräten, je Gerät ein Eintrag"""
    values: dict[int, dict[str, str]] = {}
    for start, panel in pairs:
        for ref, far in ((start, panel), (panel, start)):
            values.setdefault(ref.device_id, {})[f"Leitung an {ref.name}"] = far.title
    for device in db.scalars(select(RackDevice).where(RackDevice.id.in_(values))):
        texts = values[device.id]
        before, after = (texts, {}) if gone else ({}, texts)
        log(db, user, device, before, after, CABLES)


def _lay(db: Session, user: CurrentUser, ip: str | None, start: PortRef, panel: PortRef) -> None:
    if problem := _line_problem(db, start, panel):
        raise conflict(problem)
    db.execute(update(RackPort).where(RackPort.id == start.id).values(panel_port_id=panel.id))
    _log(db, user, [(start, panel)])
    details = {"enden": [start.title, panel.title]}
    audit(db, user, ip, f"{LINES}.verbunden", LINES, start.id, details)


def _cut(
    db: Session, user: CurrentUser, ip: str | None, starts: list[PortRef], reason: str
) -> None:
    """Löst Leitungen; `starts` sind die Anschlüsse an den Geräten im Raum."""
    panels = {
        ref.id: ref for ref in port_refs(db, RackPort.id.in_({ref.panel_port_id for ref in starts}))
    }
    pairs = [(ref, panels[ref.panel_port_id]) for ref in starts if ref.panel_port_id in panels]
    if not pairs:
        return
    _log(db, user, pairs, gone=True)
    lines = [f"{start.title} und {panel.title}" for start, panel in pairs]
    for first in range(0, len(lines), 200):
        part = lines[first : first + 200]
        details = {"grund": reason, "anzahl": len(lines), "leitungen": part}
        audit(db, user, ip, f"{LINES}.mitgetrennt", LINES, "mehrere", details)
    ids = [ref.id for ref in starts]
    db.execute(update(RackPort).where(RackPort.id.in_(ids)).values(panel_port_id=None))


def _lines_at(db: Session, port_ids: Collection[int]) -> list[PortRef]:
    """Leitungen, die an diesen Anschlüssen beginnen oder enden"""
    if not port_ids:
        return []
    return port_refs(
        db,
        RackPort.panel_port_id.is_not(None),
        or_(RackPort.id.in_(port_ids), RackPort.panel_port_id.in_(port_ids)),
    )


def _ports_of(db: Session, device_ids: Collection[int]) -> list[int]:
    return list(
        db.scalars(
            select(RackPort.id)
            .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
            .where(RackPortGroup.device_id.in_(device_ids))
        )
    )


def cut_port_lines(
    db: Session, user: CurrentUser, ip: str | None, port_ids: Collection[int], reason: str
) -> None:
    """Vor dem Wegfall von Anschlüssen. `lock_racks` hält der Aufrufer, auch bei den folgenden."""
    _cut(db, user, ip, _lines_at(db, port_ids), reason)


def cut_device_lines(
    db: Session, user: CurrentUser, ip: str | None, device_ids: Collection[int], reason: str
) -> None:
    """Vor dem Löschen oder Ausbauen"""
    cut_port_lines(db, user, ip, _ports_of(db, device_ids), reason)


def _broken(
    db: Session, starts: list[PortRef], moved: dict[int, int] | None = None
) -> list[PortRef]:
    """Leitungen, deren Gerät nicht mehr ohne Rack in einem Raum am selben Standort steht.
    `moved`: Gerät → Raum, in den es gleich umzieht"""
    panels = {
        ref.id: ref for ref in port_refs(db, RackPort.id.in_({ref.panel_port_id for ref in starts}))
    }
    room_of = {
        ref.device_id: (moved or {}).get(ref.device_id, ref.room_id)
        for ref in (*starts, *panels.values())
    }
    sites = sites_of_rooms(db, room_of.values())
    out = []
    for start in starts:
        panel = panels.get(start.panel_port_id or 0)
        ends = {sites.get(room_of[ref.device_id]) for ref in (start, panel) if ref is not None}
        if not start.loose or len(ends) != 1 or None in ends:
            out.append(start)
    return out


def cut_far_lines(
    db: Session, user: CurrentUser, ip: str | None, device_id: int, reason: str
) -> None:
    """Nach dem Umsetzen: was vom neuen Platz aus nicht mehr geht"""
    starts = _lines_at(db, _ports_of(db, [device_id]))
    _cut(db, user, ip, _broken(db, starts), reason)


def line_counts(db: Session, device_ids: Collection[int]) -> dict[int, int]:
    """Leitungen je Gerät, gleich ob sie dort beginnen oder enden"""
    query = (
        select(RackPort.id, RackPortGroup.device_id)
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .where(RackPortGroup.device_id.in_(device_ids))
    )
    owner = {port_id: device_id for port_id, device_id in db.execute(query).all()}
    out: dict[int, int] = {}
    for start in _lines_at(db, owner):
        for port_id in (start.id, start.panel_port_id or 0):
            if port_id in owner:
                out[owner[port_id]] = out.get(owner[port_id], 0) + 1
    return out


def lines_leaving(db: Session, device_ids: Collection[int], room_id: int) -> int:
    """Leitungen, die es nicht mehr gäbe, wenn diese Geräte in den Raum umziehen"""
    starts = _lines_at(db, _ports_of(db, device_ids))
    return len(_broken(db, starts, dict.fromkeys(device_ids, room_id)))


class LineIn(BaseModel):
    # Am Gerät im Raum
    port_id: DbId
    panel_port_id: DbId


def _pair(db: Session, user: CurrentUser, port_id: int, panel_id: int) -> tuple[PortRef, PortRef]:
    found = {ref.id: ref for ref in port_refs(db, RackPort.id.in_([port_id, panel_id]))}
    if port_id not in found or panel_id not in found:
        raise HTTPException(status_code=404, detail="Diesen Anschluss gibt es nicht mehr.")
    ends = found[port_id], found[panel_id]
    if not own_line(rack_access(db, user), ends):
        raise none_own("Geräte")
    return ends


@router.post("/leitung")
def lay_line(request: Request, body: LineIn, user: Reader, db: DbDep) -> dict[str, int]:
    maintainer(db, user)
    # Vor und nach dem Warten: Bereich und Anschlüsse können sich inzwischen geändert haben
    _pair(db, user, body.port_id, body.panel_port_id)
    lock_racks(db)
    start, panel = _pair(db, user, body.port_id, body.panel_port_id)
    _lay(db, user, request_ip(request), start, panel)
    db.commit()
    return {"id": start.id}


@router.delete("/leitung/{port_id}")
def remove_line(request: Request, port_id: DbId, user: Reader, db: DbDep) -> dict[str, bool]:
    def checked() -> tuple[PortRef, PortRef]:
        found = port_refs(db, RackPort.id == port_id, RackPort.panel_port_id.is_not(None))
        if not found:
            raise HTTPException(status_code=404, detail="Diese Leitung gibt es nicht mehr.")
        return _pair(db, user, port_id, found[0].panel_port_id or 0)

    maintainer(db, user)
    checked()
    lock_racks(db)
    start, panel = checked()
    _log(db, user, [(start, panel)], gone=True)
    details = {"enden": [start.title, panel.title]}
    audit(db, user, request_ip(request), f"{LINES}.getrennt", LINES, port_id, details)
    db.execute(update(RackPort).where(RackPort.id == port_id).values(panel_port_id=None))
    db.commit()
    return {"deleted": True}


# --- Gleich beim Anlegen und Umsetzen verbinden -----------------------------------------------


class LinkIn(BaseModel):
    """Womit das Gerät am Netz hängt: über ein Patchfeld oder direkt an einem anderen Gerät"""

    way: Literal["patchfeld", "direkt"]
    # Eigener Anschluss; beim Anlegen gibt es ihn noch nicht, dann mit Bezeichnung und Nummer
    port_id: DbId | None = None
    prefix: str = Field(default="", max_length=20)
    number: int | None = Field(default=None, ge=1, le=1000)
    # Anschluss am Patchfeld oder am anderen Gerät
    target_id: DbId
    # Fasertyp des neuen Kabels; eine Leitung aus dem Raum hat keinen
    fiber: Fiber = ""

    @model_validator(mode="after")
    def one_port(self) -> LinkIn:
        if (self.port_id is None) == (self.number is None):
            raise ValueError("Bitte einen eigenen Anschluss wählen.")
        if self.fiber and self.way != "direkt":
            raise ValueError("Einen Fasertyp gibt es hier nur bei einem direkten Kabel.")
        return self


def _own_port(db: Session, device_id: int, link: LinkIn) -> PortRef:
    where = (
        [RackPort.id == link.port_id]
        if link.port_id is not None
        else [RackPort.number == link.number, RackPortGroup.prefix == link.prefix]
    )
    found = port_refs(db, RackDevice.id == device_id, *where)
    if not found:
        raise conflict("Den gewählten Anschluss gibt es an diesem Gerät nicht.")
    return found[0]


def _relay(db: Session, user: CurrentUser, start: PortRef, panel: PortRef) -> bool:
    """Steckt das bisherige Kabel vom Gerät an den Anschluss am Patchfeld um, wenn es dort hinpasst.
    So bleibt beim Umzug aus einem Rack in den Raum die Verbindung zum Switch."""
    if start.cable_id is None or panel.cable_id is not None:
        return False
    ends = cable_ends(db, [start.cable_id]).get(start.cable_id, [])
    far = next((ref for ref in ends if ref.id != start.id), None)
    if far is None or far.id == panel.id or not takes_cable(db, rack_access(db, user), far, panel):
        return False
    label = db.get_one(RackCable, start.cable_id).label
    log_ends(db, user, [([start, far], label, None), ([panel, far], None, label)])
    db.execute(update(RackPort).where(RackPort.id == start.id).values(cable_id=None))
    db.execute(update(RackPort).where(RackPort.id == panel.id).values(cable_id=start.cable_id))
    return True


def takes_cable(db: Session, access: NetAccess, far: PortRef, panel: PortRef) -> bool:
    """Lässt sich das Kabel von `far` vorn an dieses Patchfeld umstecken? Danach verbindet es diese
    beiden, also gelten dieselben Regeln wie beim Stecken."""
    if far.cable_id is None or cassette_link.refs_of(db, [far.cable_id]):
        return False
    if not any_own(access, [far, panel]):
        return False
    return not apart([far, panel], sites_of_rooms(db, [far.room_id, panel.room_id]))


def link_device(
    db: Session, request: Request, user: CurrentUser, device: RackDevice, link: LinkIn
) -> None:
    """Verbindet das Gerät wie gewählt. Was am eigenen Anschluss steckt, weicht. Dass die Person
    das Gerät pflegt, hat der Aufrufer geprüft; `lock_racks` hält er auch."""
    if device.room_id is None:
        raise invalid("Das geht nur bei einem Gerät, das ohne Rack in einem Raum steht.")
    ip, reason = request_ip(request), f"{device.name} neu verbunden"
    start = _own_port(db, device.id, link)
    check_fiber(start.kind, link.fiber)
    if link.target_id == start.id:
        raise invalid("Ein Kabel braucht zwei verschiedene Anschlüsse.")
    if link.way == "patchfeld" and link.target_id == start.panel_port_id:
        return
    found = port_refs(db, RackPort.id == link.target_id)
    if not found:
        raise HTTPException(status_code=404, detail="Diesen Anschluss gibt es nicht mehr.")
    target = found[0]
    if device.shared:
        # Pflegen heißt hier nicht besitzen: Es gilt dasselbe wie beim Stecken von Hand
        access = rack_access(db, user)
        check_unplugged(db, access, device)
        allowed = own_line if link.way == "patchfeld" else any_own
        if not allowed(access, [start, target]):
            raise none_own("Geräte")
    if link.way == "direkt" and start.cable_id is not None and start.cable_id == target.cable_id:
        if link.fiber:
            raise conflict("Dieses Kabel steckt schon. Den Fasertyp änderst du am Kabel.")
        return
    if start.panel_port_id is not None:
        _cut(db, user, ip, [start], reason)
    if start.cable_id is not None and not (
        link.way == "patchfeld" and _relay(db, user, start, target)
    ):
        cut_cables(db, user, ip, cable_ends(db, [start.cable_id]), reason)
    start = _own_port(db, device.id, link)
    if link.way == "patchfeld":
        _lay(db, user, ip, start, target)
        return
    if problem := join_problem(db, start, target):
        raise conflict(problem)
    label = cable_numbers.take_number(db, user, start.kind)
    cable = lay_cable(db, user, start, target, label)
    cable.fiber = link.fiber
    log_ends(db, user, [([start, target], None, cable.label)])
    audit_cable(db, request, user, "verbunden", cable, [start, target])


class PanelPort(BaseModel):
    id: int
    name: str
    label: str
    # Wohin es vorn weitergeht, z. B. „SW-1, Anschluss 5“; leer: Dort steckt noch nichts
    onward: str


class Panel(BaseModel):
    id: int
    name: str
    place: str
    room: str
    # Das bisherige Kabel ließe sich hierhin umstecken
    takes_cable: bool
    ports: list[PanelPort]


class TargetsOut(BaseModel):
    """Womit sich ein Gerät in diesem Raum verbinden ließe"""

    room: str
    panels: list[Panel]
    devices: list[FreeDevice]


@router.get("/raum/{room_id}/ziele")
def read_targets(
    room_id: DbId,
    user: Reader,
    db: DbDep,
    kind: Annotated[str, Query(max_length=30)],
    port_id: DbId | None = None,
) -> TargetsOut:
    """`port_id`: Anschluss des Geräts, das dorthin umzieht"""
    maintainer(db, user)
    room = all_rooms(db, [room_id]).get(room_id)
    if room is None:
        raise HTTPException(status_code=404, detail="Diesen Raum gibt es nicht.")
    if kind not in NETWORK:
        return TargetsOut(room=room.name, panels=[], devices=[])
    own = next(iter(port_refs(db, RackPort.id == port_id)), None) if port_id is not None else None
    others = [same_kind(kind), *([RackDevice.id != own.device_id] if own else [])]
    return TargetsOut(
        room=room.name,
        panels=_panels(db, rack_access(db, user), room_id, others, own),
        devices=free_devices(
            db,
            port_refs(
                db,
                *FREE,
                in_reach(kind, room_id, loose=True),
                or_(RackDevice.kind != PATCH, device_room == room_id),
                *others,
            ),
            device_rooms(db),
            room_id,
        ),
    )


def _panels(
    db: Session,
    access: NetAccess,
    room_id: int,
    others: list[ColumnElement[bool]],
    own: PortRef | None,
) -> list[Panel]:
    refs = [
        ref
        for ref in port_refs(db, RackDevice.kind == PATCH, at_site_of(room_id), *others)
        if _is_free_behind(ref) or (own is not None and ref.line_port_id == own.id)
    ]
    ends = cable_ends(db, {ref.cable_id for ref in refs if ref.cable_id is not None})
    cable = cable_ends(db, [own.cable_id]) if own is not None and own.cable_id is not None else {}
    far = next((ref for pair in cable.values() for ref in pair if own and ref.id != own.id), None)
    out: dict[int, Panel] = {}
    for ref in refs:
        panel = out.get(ref.device_id)
        if panel is None:
            panel = out[ref.device_id] = Panel(
                id=ref.device_id,
                name=ref.device,
                place=ref.place,
                room=ref.room_text,
                takes_cable=far is not None and takes_cable(db, access, far, ref),
                ports=[],
            )
        onward = next(
            (end.title for end in ends.get(ref.cable_id or 0, []) if end.id != ref.id), ""
        )
        panel.ports.append(PanelPort(id=ref.id, name=ref.name, label=ref.label, onward=onward))
    return list(out.values())


# --- Hinweis, wenn der Uplink fehlt -----------------------------------------------------------


def uplink_states(db: Session, rows: Iterable[RackDevice]) -> dict[int, Uplink]:
    """Geräte ohne Rack, die laut Werkbank an keinem Switch, Router und keiner Firewall hängen.
    „fehlt“ gibt es nur bei Switches, „patchfeld“ bei allen: Der Weg endet an einem Patchfeld,
    vorn steckt noch nichts. Im Stack genügt ein Mitglied mit Uplink."""
    loose = [row for row in rows if row.room_id is not None and row.kind != PATCH]
    if not loose:
        return {}
    stacks = {row.stack_id for row in loose if row.stack_id is not None}
    refs = port_refs(
        db,
        or_(RackDevice.id.in_({row.id for row in loose}), RackDevice.stack_id.in_(stacks)),
        or_(RackPort.cable_id.is_not(None), RackPort.panel_port_id.is_not(None)),
        RackPortGroup.kind.in_(NETWORK),
    )
    team = {
        device_id: stack_id
        for device_id, stack_id in db.execute(
            select(RackDevice.id, RackDevice.stack_id).where(RackDevice.stack_id.in_(stacks))
        ).all()
    }
    device_of = {ref.id: ref.device_id for ref in refs}
    up = set()
    ends = uplinks(db, set(device_of))
    for port_id, end in ends.items():
        own = device_of[port_id]
        same = team.get(own) is not None and team.get(own) == team.get(end.device_id)
        if end.device_kind in UPSTREAM and end.device_id != own and not same:
            up |= {own, -(team.get(own) or 0)}
    lined = {ref.device_id for ref in refs if ref.panel_port_id is not None and ref.id not in ends}
    out: dict[int, Uplink] = {}
    for row in loose:
        if row.id in up or (row.stack_id is not None and -row.stack_id in up):
            continue
        if row.id in lined:
            out[row.id] = "patchfeld"
        elif row.kind == "switch":
            out[row.id] = "fehlt"
    return out
