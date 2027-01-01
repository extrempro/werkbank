"""Access Points zum Ansehen: Plätze auf den Etagen, neue Geräte aus der FortiGate, Anschlüsse.

Sehen darf sie, wer Standorte sieht („Racks & Kabel“ oder „IT-Bestand“). Wie in plans.py geht von
Büros nur die Nummer hinaus, wenn das Recht „IT-Bestand“ fehlt. Notiz und Gerät im IT-Bestand sieht
nur, wer ihn lesen darf, den Anschluss nur, wer „Racks & Kabel“ lesen darf, den Namen der Firewall
nur, wer FortiGate lesen darf.
"""

from collections.abc import Collection, Iterable
from dataclasses import dataclass
from datetime import datetime

from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.people import oid_of, user_oids
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import (
    InventoryFloor,
    InventoryHardware,
    InventoryRoom,
    InventorySection,
    InventorySite,
)
from werkbank.modules.inventory.staff import format_number
from werkbank.modules.monitoring.fortigate.models import FgDevice
from werkbank.modules.network.areas import NetAccess, OwnAreaRef
from werkbank.modules.network.ips import HistoryChange, HistoryOut
from werkbank.modules.network.responsible import Ref
from werkbank.modules.network.subnets import INVENTORY_ROLES
from werkbank.modules.racks.access_point_links import PORT_FIELD
from werkbank.modules.racks.access_point_sites import sites_by_gate
from werkbank.modules.racks.cables import PATCH, PortRef, cable_ends, port_refs
from werkbank.modules.racks.common import (
    FREE_TEXT,
    HISTORY_ROWS,
    RACK_ROLES,
    RoomRef,
    device_rooms,
    rack_access,
    refs,
)
from werkbank.modules.racks.models import RackDevice, RackPort
from werkbank.modules.racks.names import access_point_prefix, next_number_of
from werkbank.modules.racks.plan_models import (
    ACCESS_POINT,
    BY_HAND,
    FORTIGATE,
    MISSING,
    OFFLINE,
    UNKNOWN,
    PlanDevice,
    PlanPlace,
    PlanPlaceHistory,
)
from werkbank.modules.racks.plans import tree_room
from werkbank.modules.racks.poe import can_have, poe_text


class PlanDeviceOut(BaseModel):
    id: int
    # Name in der FortiGate
    name: str
    model: str
    serial: str
    firmware: str
    by_hand: bool
    # online, offline, fehlt, unbekannt; von Hand eingetragen: leer
    state: str
    seen_at: datetime | None
    # FortiGate, die das Gerät meldet; leer: von Hand, keine mehr oder ohne Recht „FortiGate“
    firewall: str


class NewDeviceOut(PlanDeviceOut):
    """Gerät aus der FortiGate, das noch keinen Platz hat."""

    # Gleichnamiger Platz, dessen Gerät weg ist: Dort wurde es vermutlich getauscht
    swap_place_id: int | None
    # Standorte, die seine Firewall versorgt; leer: nicht bekannt
    site_ids: list[int]


class PlacePort(BaseModel):
    id: int
    # „PP-1, Anschluss 7“
    title: str


class PlaceOut(BaseModel):
    id: int
    name: str
    x: float | None
    y: float | None
    floor_id: int
    floor: str
    section_id: int
    site_id: int
    site: str
    city_id: int
    room: Ref | None
    area: Ref | None
    needs_poe: bool
    device: PlanDeviceOut | None
    port: PlacePort | None
    can_edit: bool


class AccessPointsOut(BaseModel):
    places: list[PlaceOut]
    # Nur für die IT: Neue Geräte haben noch keinen Bereich
    new_devices: list[NewDeviceOut]
    sees_new: bool
    # Standorte, zu denen eine Firewall mit Access Points gehört, auch wenn nichts mehr offen ist
    gate_sites: list[int]
    areas: list[Ref]
    own_areas: list[OwnAreaRef]
    can_create: bool
    # Vorschlag für den nächsten Namen; leer ohne Recht zum Anlegen
    next_name: str


class HardwareRef(BaseModel):
    id: int
    label: str


class PlaceDetailOut(PlaceOut):
    # None: nicht zu sehen
    note: str | None
    hardware: HardwareRef | None
    history: list[HistoryOut]
    updated_at: datetime
    updated_by: str
    updated_by_oid: str | None


def sees_stock(user: CurrentUser) -> bool:
    return user.has_any_role(*INVENTORY_ROLES)


def access_for(db: Session, user: CurrentUser) -> NetAccess:
    """Wie bei den Racks. Ohne „Racks & Kabel“ pflegt niemand etwas, auch nicht mit Freigabe."""
    access = rack_access(db, user)
    if user.has_any_role(*RACK_ROLES):
        return access
    return NetAccess(admin=False, editor=False, areas=access.areas)


def sees_new(user: CurrentUser) -> bool:
    """Neue Geräte ohne Bereich zeigt die Werkbank nur der IT."""
    return sees_stock(user) or user.has_any_role(Role.RACKS_ADMIN)


# --- Raum zur Lage ----------------------------------------------------------------------------


def _inside(corners: list[list[float]], x: float, y: float) -> bool:
    """Liegt der Punkt im Vieleck? Zählt, wie oft eine Linie nach rechts den Rand kreuzt."""
    inside = False
    for index, (ax, ay) in enumerate(corners):
        bx, by = corners[index - 1]
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
            inside = not inside
    return inside


def room_at(rooms: Iterable[InventoryRoom], x: float, y: float) -> InventoryRoom | None:
    """Der kleinste Raum an dieser Stelle; außerhalb aller Räume keiner."""
    found = [
        room
        for room in rooms
        if room.x <= x <= room.x + room.w
        and room.y <= y <= room.y + room.h
        and (not room.corners or _inside(room.corners, x, y))
    ]
    return min(found, key=lambda room: (room.w * room.h, room.id), default=None)


def _rooms_of(db: Session, floor_ids: Collection[int]) -> dict[int, list[InventoryRoom]]:
    out: dict[int, list[InventoryRoom]] = {}
    for room in db.scalars(select(InventoryRoom).where(InventoryRoom.floor_id.in_(floor_ids))):
        out.setdefault(room.floor_id, []).append(room)
    return out


# --- Geräte -----------------------------------------------------------------------------------


@dataclass(frozen=True)
class Gates:
    """Namen der FortiGates, die abgefragt werden; andere liefern keinen Stand mehr."""

    names: dict[int, str]
    # Alle Namen, auch abgeschaltete; leer ohne Recht „FortiGate“
    shown: dict[int, str]

    def state(self, row: PlanDevice) -> str:
        if row.source == BY_HAND:
            return ""
        return row.state if row.fortigate_id in self.names and row.state else UNKNOWN


def gates(db: Session, user: CurrentUser) -> Gates:
    rows = db.execute(select(FgDevice.id, FgDevice.name, FgDevice.enabled)).all()
    may_see = user.has_any_role(Role.FORTIGATE_READER)
    return Gates(
        names={gate_id: name for gate_id, name, enabled in rows if enabled},
        shown={gate_id: name for gate_id, name, _ in rows} if may_see else {},
    )


def device_out(row: PlanDevice, known: Gates) -> PlanDeviceOut:
    return PlanDeviceOut(
        id=row.id,
        name=row.name,
        model=row.model,
        serial=row.serial,
        firmware=row.firmware,
        by_hand=row.source == BY_HAND,
        state=known.state(row),
        seen_at=row.seen_at,
        firewall=known.shown.get(row.fortigate_id or 0, ""),
    )


def _new_devices(
    devices: Iterable[PlanDevice],
    places: list[PlaceOut],
    known: Gates,
    sites: dict[int, list[int]],
) -> list[NewDeviceOut]:
    used = {place.device.id for place in places if place.device}
    # Nur, wo sicher kein Gerät läuft: Bei unbekanntem Stand hinge dort vielleicht noch das alte
    empty = {
        place.name.lower(): place.id
        for place in places
        if place.device is None or place.device.state in (MISSING, OFFLINE)
    }
    return [
        NewDeviceOut(
            **device_out(row, known).model_dump(),
            swap_place_id=empty.get(row.name.lower()),
            site_ids=sites.get(row.fortigate_id or 0, []),
        )
        for row in sorted(devices, key=lambda row: (row.name.lower(), row.id))
        if row.source == FORTIGATE
        and row.id not in used
        and row.state != MISSING
        and row.fortigate_id in known.names
    ]


# --- Plätze -----------------------------------------------------------------------------------


def places_out(
    db: Session, user: CurrentUser, access: NetAccess, rows: list[PlanPlace]
) -> list[PlaceOut]:
    known, stock = gates(db, user), sees_stock(user)
    devices = {
        row.id: row
        for row in db.scalars(
            select(PlanDevice).where(PlanDevice.id.in_({row.device_id for row in rows}))
        )
    }
    ports = (
        {ref.id: ref for ref in port_refs(db, RackPort.id.in_({row.port_id for row in rows}))}
        if user.has_any_role(*RACK_ROLES)
        else {}
    )
    floors = {
        floor.id: (floor, section, site)
        for floor, section, site in db.execute(
            select(InventoryFloor, InventorySection, InventorySite)
            .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
            .join(InventorySite, InventorySite.id == InventorySection.site_id)
            .where(InventoryFloor.id.in_({row.floor_id for row in rows}))
        ).all()
    }
    rooms = _rooms_of(db, floors.keys())
    out = []
    for row in rows:
        floor, section, site = floors[row.floor_id]
        room = (
            room_at(rooms.get(row.floor_id, []), row.x, row.y)
            if row.x is not None and row.y is not None
            else None
        )
        name = ""
        if room is not None:
            name = room.name if stock else tree_room(room.id, room.name, "", room.kind).name
        device, port = devices.get(row.device_id or 0), ports.get(row.port_id or 0)
        area = access.areas.get(row.area_id or 0)
        out.append(
            PlaceOut(
                id=row.id,
                name=row.name,
                x=row.x,
                y=row.y,
                floor_id=floor.id,
                floor=floor.name,
                section_id=section.id,
                site_id=site.id,
                site=site.name,
                city_id=site.city_id,
                room=Ref(id=room.id, name=name) if room else None,
                area=Ref(id=row.area_id, name=area) if row.area_id is not None and area else None,
                needs_poe=row.needs_poe,
                device=device_out(device, known) if device else None,
                port=PlacePort(id=port.id, title=port.title) if port else None,
                can_edit=access.may_edit(row.area_id),
            )
        )
    return out


def next_name(db: Session) -> str:
    prefix = access_point_prefix(db)
    return format_number(prefix, next_number_of(db, PlanPlace.name, prefix))


def access_points_out(db: Session, user: CurrentUser) -> AccessPointsOut:
    access = access_for(db, user)
    rows = db.scalars(
        select(PlanPlace)
        .where(PlanPlace.kind == ACCESS_POINT)
        .order_by(func.lower(PlanPlace.name), PlanPlace.id)
    ).all()
    places = places_out(db, user, access, list(rows))
    may_see = sees_new(user)
    fresh = (
        list(db.scalars(select(PlanDevice).where(PlanDevice.kind == ACCESS_POINT)))
        if may_see
        else []
    )
    known = gates(db, user)
    found = sites_by_gate(db) if may_see else {}
    # Eine Firewall ohne Access Points sagt hier nichts
    useful = {row.fortigate_id for row in fresh} & known.names.keys()
    sites = {key: ids for key, ids in found.items() if key in useful}
    return AccessPointsOut(
        places=places,
        new_devices=_new_devices(fresh, places, known, sites),
        sees_new=may_see,
        gate_sites=sorted({site for ids in sites.values() for site in ids}) if may_see else [],
        areas=refs(access.areas),
        own_areas=access.own_areas(),
        can_create=access.any,
        next_name=next_name(db) if access.any else "",
    )


def _history(db: Session, place_id: int, hidden: Collection[str]) -> list[HistoryOut]:
    """`hidden`: Felder, die die Person am Platz nicht sieht; Einträge nur mit ihnen fehlen ganz."""
    rows = db.scalars(
        select(PlanPlaceHistory)
        .where(PlanPlaceHistory.place_id == place_id)
        .order_by(PlanPlaceHistory.at.desc(), PlanPlaceHistory.id.desc())
        .limit(HISTORY_ROWS)
    ).all()
    oids = user_oids(db, [row.by_id for row in rows])
    out = []
    for row in rows:
        changes = [
            HistoryChange(**change)
            for change in row.changes or []
            if change.get("feld") not in hidden
        ]
        if changes or row.action == "angelegt":
            out.append(
                HistoryOut(
                    at=row.at,
                    action=row.action,
                    changes=changes,
                    by=row.by,
                    by_oid=oid_of(oids, row.by_id),
                )
            )
    return out


def _hardware(db: Session, serial: str) -> HardwareRef | None:
    if not serial:
        return None
    row = db.scalars(
        select(InventoryHardware)
        .where(func.lower(InventoryHardware.serial) == serial.lower())
        .order_by(InventoryHardware.id)
        .limit(1)
    ).first()
    return HardwareRef(id=row.id, label=row.hostname or row.name) if row else None


def place_detail(db: Session, user: CurrentUser, row: PlanPlace) -> PlaceDetailOut:
    place = places_out(db, user, access_for(db, user), [row])[0]
    stock = sees_stock(user)
    oids = user_oids(db, [row.updated_by_id])
    hidden = [] if stock else [FREE_TEXT]
    if not user.has_any_role(*RACK_ROLES):
        hidden.append(PORT_FIELD)
    return PlaceDetailOut(
        **place.model_dump(),
        note=row.note if stock else None,
        hardware=_hardware(db, place.device.serial) if stock and place.device else None,
        history=_history(db, row.id, hidden),
        updated_at=row.updated_at,
        updated_by=row.updated_by,
        updated_by_oid=oid_of(oids, row.updated_by_id),
    )


# --- Anschlüsse zur Auswahl -------------------------------------------------------------------


class SocketOut(BaseModel):
    id: int
    name: str
    label: str
    # Anderes Ende des Kabels, das vorn steckt, z. B. „SW-1, Anschluss 5“
    leads_to: str
    # Was dort über PoE eingetragen ist, z. B. „liefert PoE+ (at)“
    poe: str
    # Access Point, der hier schon aufgelegt ist
    taken_by: str
    taken_by_id: int | None


class SocketPanel(BaseModel):
    id: int
    name: str
    place: str
    room: str
    # Auf derselben Etage wie der Platz
    same_floor: bool
    ports: list[SocketOut]


def fits(ref: PortRef) -> bool:
    """Am Patchfeld, für Netzwerkkabel, und hinten liegt keine Leitung."""
    behind = ref.run_id is not None or ref.line_port_id is not None
    return ref.device_kind == PATCH and can_have(ref.kind) and not behind


def sockets_out(db: Session, floor_id: int) -> list[SocketPanel]:
    """Patchfelder mit ihren Anschlüssen, die nächsten zuerst: Etage, Gebäude, Standort, übrige."""
    rooms = device_rooms(db)
    own = db.execute(
        select(InventorySection.name, InventorySection.site_id)
        .join(InventoryFloor, InventoryFloor.section_id == InventorySection.id)
        .where(InventoryFloor.id == floor_id)
    ).one_or_none()

    def distance(room: RoomRef) -> int:
        if room.floor_id == floor_id:
            return 0
        if own is None or room.site_id != own.site_id:
            return 3
        return 1 if room.section == own.name else 2

    all_refs = [ref for ref in port_refs(db, RackDevice.kind == PATCH) if fits(ref)]
    ends = cable_ends(db, {ref.cable_id for ref in all_refs if ref.cable_id is not None})
    panels: dict[int, tuple[int, SocketPanel]] = {}
    for ref in all_refs:
        room = rooms.get(ref.room_id or 0)
        if room is None:
            continue
        far = next((end for end in ends.get(ref.cable_id or 0, []) if end.id != ref.id), None)
        _, panel = panels.setdefault(
            ref.device_id,
            (
                distance(room),
                SocketPanel(
                    id=ref.device_id,
                    name=ref.device,
                    place=ref.place,
                    room=room.name,
                    same_floor=room.floor_id == floor_id,
                    ports=[],
                ),
            ),
        )
        panel.ports.append(
            SocketOut(
                id=ref.id,
                name=ref.name,
                label=ref.label,
                leads_to=far.title if far else "",
                poe=poe_text(far.poe, far.poe_standard) if far else "",
                taken_by=ref.plan_place or "",
                taken_by_id=ref.plan_place_id,
            )
        )
    return [panel for _, panel in sorted(panels.values(), key=lambda entry: entry[0])]
