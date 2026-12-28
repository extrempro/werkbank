"""Alle Access Points über alle Standorte als Liste und als Excel.

Rechte wie in access_point_view.py, von dort kommen die Angaben. Dazu der Anschluss am Switch: Vom
Patchfeld geht es über Kabel und Strecken weiter bis zum ersten Gerät, das kein Patchfeld ist.
"""

from collections.abc import Collection

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import Cell
from werkbank.modules.inventory.models import InventorySection
from werkbank.modules.network.responsible import Ref
from werkbank.modules.racks.access_point_view import (
    PlaceOut,
    PlacePort,
    PlanDeviceOut,
    access_points_out,
)
from werkbank.modules.racks.cables import MAX_STOPS, PATCH, PortRef, cable_ends, port_refs
from werkbank.modules.racks.models import RackPort

STATES = {
    "online": "online",
    "offline": "offline",
    "fehlt": "fehlt in der FortiGate",
    "unbekannt": "Status unbekannt",
    "": "von Hand gepflegt",
}


class ListRow(BaseModel):
    # Platz: seine Nummer. Gerät ohne Platz: seine Nummer mit Minus, damit sich beide nie gleichen
    id: int
    name: str
    # None: noch nicht eingezeichnet
    floor_id: int | None
    floor: str
    site: str
    # Nur, wenn der Standort mehrere Abschnitte hat
    section: str
    room: Ref | None
    area: Ref | None
    needs_poe: bool
    device: PlanDeviceOut | None
    # Noch nicht eingezeichnet, und die Person darf Access Points anlegen
    can_place: bool
    # Anschluss am Patchfeld
    port: PlacePort | None
    # Anschluss, an dem der Weg ankommt, meist am Switch; None: Er endet vorher
    uplink: PlacePort | None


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
    """Durch das Patchfeld und die Strecke dahinter zum anderen Patchfeld."""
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


def list_rows(db: Session, user: CurrentUser) -> list[ListRow]:
    data = access_points_out(db, user)
    ends = uplinks(db, {place.port.id for place in data.places if place.port})
    sections = _sections(db, data.places)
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
                section=sections.get(place.section_id, ""),
                room=place.room,
                area=place.area,
                needs_poe=place.needs_poe,
                device=place.device,
                can_place=False,
                port=place.port,
                uplink=PlacePort(id=end.id, title=end.title) if end else None,
            )
        )
    return rows + [
        ListRow(
            id=-device.id,
            name=device.name or device.serial,
            floor_id=None,
            floor="",
            site="",
            section="",
            room=None,
            area=None,
            needs_poe=True,
            device=PlanDeviceOut(**device.model_dump(exclude={"swap_place_id"})),
            can_place=data.can_create,
            port=None,
            uplink=None,
        )
        for device in data.new_devices
    ]


def sheet_rows(rows: list[ListRow], sees_firewall: bool) -> list[list[Cell]]:
    """Ohne Recht „FortiGate“ fehlt die Spalte „Firewall“, statt leer zu sein."""
    head = ["Name", "Standort", "Abschnitt", "Etage", "Raum", "Bereich"]
    head += ["Modell", "Seriennummer", "Firmware", "Status"]
    head += ["Firewall"] if sees_firewall else []
    out: list[list[Cell]] = [[*head, "Braucht PoE", "Patchfeld", "Switch-Anschluss"]]
    for row in rows:
        device, placed = row.device, row.floor_id is not None
        line: list[Cell] = [
            row.name,
            row.site or "noch nicht eingezeichnet",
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
        out.append(line)
    return out
