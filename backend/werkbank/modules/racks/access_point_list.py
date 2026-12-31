"""Alle Access Points über alle Standorte als Liste und als Excel.

Rechte wie in access_point_view.py, von dort kommen die Angaben. Dazu der Anschluss am Switch: Vom
Patchfeld geht es über Kabel und feste Leitungen weiter bis zum ersten Gerät, das kein
Patchfeld ist.
"""

from collections.abc import Collection

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session, undefer

from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import Cell
from werkbank.modules.inventory.models import InventorySection
from werkbank.modules.network.responsible import Ref
from werkbank.modules.network.sites import site_refs
from werkbank.modules.racks.access_point_sites import site_names
from werkbank.modules.racks.access_point_view import (
    AccessPointsOut,
    PlaceOut,
    PlacePort,
    PlanDeviceOut,
    access_points_out,
)
from werkbank.modules.racks.access_point_wlan import Check, CheckState, Seat, check_all
from werkbank.modules.racks.cables import MAX_STOPS, PATCH, PortRef, cable_ends, port_refs
from werkbank.modules.racks.common import NETZ_ROLES, RACK_ROLES
from werkbank.modules.racks.models import RackPort
from werkbank.modules.racks.plan_models import PlanDevice
from werkbank.modules.racks.vlan_check_api import Labels
from werkbank.modules.racks.vlan_compare import Vlans

STATES = {
    "online": "online",
    "offline": "offline",
    "fehlt": "fehlt in der FortiGate",
    "unbekannt": "Status unbekannt",
    "": "von Hand gepflegt",
}


# So viele vermutliche Standorte nennt der Export, der Rest steht als Zahl da
SITES_SHOWN = 10

CHECKS: dict[str, str] = {
    "liegt_an": "liegen an",
    "teilweise": "teilweise nicht prüfbar",
    "nicht_pruefbar": "nicht prüfbar",
}


class VlanState(BaseModel):
    state: CheckState
    # Fehlende VLANs, z. B. „30 Geräte“; „untagged“, wenn das ohne Kennzeichnung fehlt
    missing: list[str]
    reason: str


class MarkedSite(Ref):
    """Ein Standort mit der Farbe seiner Marke."""

    color: str


class ListRow(BaseModel):
    # Platz: seine Nummer. Gerät ohne Platz: seine Nummer mit Minus, damit sich beide nie gleichen
    id: int
    name: str
    # None: noch nicht eingezeichnet
    floor_id: int | None
    floor: str
    site: str
    # Standort des Platzes; ohne Platz die, die seine Firewall versorgt (leer: nicht bekannt)
    sites: list[MarkedSite]
    # Nur, wenn der Standort mehrere Abschnitte hat
    section: str
    room: Ref | None
    area: Ref | None
    # Der Bereich ist der Person freigegeben
    own_area: bool = False
    needs_poe: bool
    device: PlanDeviceOut | None
    # Noch nicht eingezeichnet, und die Person darf Access Points anlegen
    can_place: bool
    # Anschluss am Patchfeld
    port: PlacePort | None
    # Anschluss, an dem der Weg ankommt, meist am Switch; None: Er endet vorher
    uplink: PlacePort | None
    # Liegen dort die nötigen VLANs an? None: kein Recht dazu oder nichts zu prüfen
    vlans: VlanState | None = None


def may_check(user: CurrentUser) -> bool:
    """SSIDs kommen aus der FortiGate, gelesene VLANs verlangen „Racks & Kabel“ und „Netz“."""
    return (
        user.has_any_role(Role.FORTIGATE_READER)
        and user.has_any_role(*RACK_ROLES)
        and user.has_any_role(*NETZ_ROLES)
    )


def uplinks(db: Session, port_ids: Collection[int]) -> dict[int, PortRef]:
    """Je Anschluss am Patchfeld das Ende des Wegs nach vorn. Geht für alle Wege zugleich eine
    Station weiter; so bleiben es wenige Abfragen, auch bei vielen Access Points."""
    out: dict[int, PortRef] = {}
    at = {ref.id: ref for ref in port_refs(db, RackPort.id.in_(port_ids))} if port_ids else {}
    for _ in range(MAX_STOPS):
        ends = cable_ends(db, {ref.cable_id for ref in at.values() if ref.cable_id is not None})
        behind: dict[int, PortRef] = {}
        for start, ref in at.items():
            far = next((end for end in ends.get(ref.cable_id or 0, []) if end.id != ref.id), None)
            if far is None:
                continue
            if far.device_kind == PATCH:
                behind[start] = far
            else:
                out[start] = far
        at = _through_runs(db, behind)
        if not at:
            break
    return out


def _through_runs(db: Session, at: dict[int, PortRef]) -> dict[int, PortRef]:
    """Durch das Patchfeld und die feste Leitung dahinter zum anderen Patchfeld."""
    run_ids = {ref.run_id for ref in at.values() if ref.run_id is not None}
    if not run_ids:
        return {}
    sides: dict[tuple[int | None, int | None], list[PortRef]] = {}
    for ref in port_refs(db, RackPort.run_id.in_(run_ids)):
        sides.setdefault((ref.run_id, ref.run_no), []).append(ref)
    return {
        start: side
        for start, ref in at.items()
        if ref.run_id is not None
        for side in sides.get((ref.run_id, ref.run_no), [])
        if side.id != ref.id
    }


def _sections(db: Session, places: list[PlaceOut]) -> dict[int, str]:
    """Namen der Abschnitte, aber nur an Standorten mit mehreren."""
    by_site: dict[int, dict[int, str]] = {}
    for section_id, site_id, name in db.execute(
        select(InventorySection.id, InventorySection.site_id, InventorySection.name).where(
            InventorySection.site_id.in_({place.site_id for place in places})
        )
    ).all():
        by_site.setdefault(site_id, {})[section_id] = name
    return {
        section_id: name
        for names in by_site.values()
        if len(names) > 1
        for section_id, name in names.items()
    }


def _ends(db: Session, data: AccessPointsOut) -> dict[int, PortRef]:
    return uplinks(db, {place.port.id for place in data.places if place.port})


def seats_of(
    db: Session, data: AccessPointsOut, ends: dict[int, PortRef] | None = None
) -> dict[int, Seat]:
    """Nummer der Zeile → Gerät mit seinem Weg. Nur, was die Person in `data` sieht."""
    if ends is None:
        ends = _ends(db, data)
    shown = {device.id for device in data.new_devices} | {
        place.device.id for place in data.places if place.device
    }
    devices = {
        row.id: row
        for row in db.scalars(
            select(PlanDevice).where(PlanDevice.id.in_(shown)).options(undefer(PlanDevice.wlan))
        )
    }
    out = {}
    for place in data.places:
        if place.device and place.device.id in devices:
            out[place.id] = Seat(
                device=devices[place.device.id],
                state=place.device.state,
                placed=True,
                patched=place.port is not None,
                end=ends.get(place.port.id) if place.port else None,
            )
    for device in data.new_devices:
        if device.id in devices:
            out[-device.id] = Seat(devices[device.id], device.state, False, False, None)
    return out


def _vlan_states(
    db: Session, user: CurrentUser, data: AccessPointsOut, ends: dict[int, PortRef]
) -> dict[int, VlanState]:
    if not may_check(user):
        return {}
    vlans, seats = Vlans(db), seats_of(db, data, ends)
    labels, checks = Labels(vlans), check_all(db, vlans, seats.values(), now_utc())

    def out(check: Check) -> VlanState:
        missing = [labels.one(n, check.site_id) if n else "untagged" for n in check.missing]
        return VlanState(state=check.state, missing=missing, reason=check.reason)

    return {
        row_id: out(check)
        for row_id, seat in seats.items()
        if (check := checks[seat.device.id]).state
    }


def list_rows(db: Session, user: CurrentUser) -> list[ListRow]:
    data = access_points_out(db, user)
    ends = _ends(db, data)
    checked = _vlan_states(db, user, data, ends)
    sections, names = _sections(db, data.places), site_names(db)
    marks = {
        site.id: MarkedSite(id=site.id, name=names.get(site.id, site.name), color=site.color)
        for site in site_refs(db)
    }
    own = {area.id for area in data.own_areas if area.member}
    rows = []
    for place in data.places:
        end = ends.get(place.port.id) if place.port else None
        rows.append(
            ListRow(
                id=place.id,
                name=place.name,
                floor_id=place.floor_id,
                floor=place.floor,
                site=place.site,
                sites=[marks[place.site_id]] if place.site_id in marks else [],
                section=sections.get(place.section_id, ""),
                room=place.room,
                area=place.area,
                own_area=place.area is not None and place.area.id in own,
                needs_poe=place.needs_poe,
                device=place.device,
                can_place=False,
                port=place.port,
                uplink=PlacePort(id=end.id, title=end.title) if end else None,
                vlans=checked.get(place.id),
            )
        )
    return rows + [
        ListRow(
            id=-device.id,
            name=device.name or device.serial,
            floor_id=None,
            floor="",
            site="",
            sites=[marks[site] for site in device.site_ids if site in marks],
            section="",
            room=None,
            area=None,
            needs_poe=True,
            device=PlanDeviceOut(**device.model_dump(exclude={"swap_place_id", "site_ids"})),
            can_place=data.can_create,
            port=None,
            uplink=None,
            vlans=checked.get(-device.id),
        )
        for device in data.new_devices
    ]


def _vlan_text(state: VlanState | None) -> str | None:
    if state is None:
        return None
    if state.missing:
        return f"fehlt: {', '.join(state.missing)}"
    text = CHECKS.get(state.state, "")
    return f"{text}: {state.reason}" if state.reason else text


def _unplaced_text(row: ListRow) -> str:
    names, more = [site.name for site in row.sites[:SITES_SHOWN]], len(row.sites) - SITES_SHOWN
    sites = ", ".join(names) + (f" + {more} weitere" if more > 0 else "")
    return "noch nicht eingezeichnet" + (f", vermutlich {sites}" if sites else "")


def sheet_rows(
    rows: list[ListRow], sees_firewall: bool, sees_vlans: bool = False
) -> list[list[Cell]]:
    """Ohne Recht „FortiGate“ fehlt die Spalte „Firewall“, statt leer zu sein; ebenso „Nötige
    VLANs“ ohne die Rechte dafür."""
    head = ["Name", "Standort", "Abschnitt", "Etage", "Raum", "Bereich"]
    head += ["Modell", "Seriennummer", "Firmware", "Status"]
    head += ["Firewall"] if sees_firewall else []
    head += ["Braucht PoE", "Patchfeld", "Switch-Anschluss"]
    out: list[list[Cell]] = [[*head, "Nötige VLANs"] if sees_vlans else [*head]]
    for row in rows:
        device, placed = row.device, row.floor_id is not None
        line: list[Cell] = [
            row.name,
            row.site or _unplaced_text(row),
            row.section or None,
            row.floor or None,
            row.room.name if row.room else None,
            row.area.name if row.area else None,
            (device.model or None) if device else None,
            (device.serial or None) if device else None,
            (device.firmware or None) if device else None,
            STATES.get(device.state, device.state) if device else "kein Gerät",
        ]
        if sees_firewall:
            line.append((device.firewall or None) if device else None)
        line += [
            ("ja" if row.needs_poe else "nein") if placed else None,
            row.port.title if row.port else None,
            row.uplink.title if row.uplink else None,
        ]
        if sees_vlans:
            line.append(_vlan_text(row.vlans))
        out.append(line)
    return out
