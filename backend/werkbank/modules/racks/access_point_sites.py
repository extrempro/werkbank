"""Welche Standorte eine FortiGate mit Access Points versorgt.

Was jemand von Hand wählt, gilt allein. Sonst erkennt die Werkbank es selbst: am Standort, an dem
die Firewall im Rack steht, und überall, wo schon Access Points von ihr eingezeichnet sind. Das
hilft nur beim Einzeichnen neuer Geräte und beschränkt nichts: Jedes lässt sich weiter überall
einzeichnen.
"""

from collections import Counter, defaultdict

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.inventory.models import (
    InventoryCity,
    InventoryFloor,
    InventoryRoom,
    InventorySection,
    InventorySite,
)
from werkbank.modules.racks.found_devices import firewall_devices
from werkbank.modules.racks.models import Rack, RackDevice, device_room
from werkbank.modules.racks.plan_models import PlanDevice, PlanGateSite, PlanPlace


def chosen_sites(db: Session) -> dict[int, list[PlanGateSite]]:
    """FortiGate → von Hand gewählte Standorte"""
    out: dict[int, list[PlanGateSite]] = defaultdict(list)
    for row in db.scalars(select(PlanGateSite).order_by(PlanGateSite.site_id)):
        out[row.fortigate_id].append(row)
    return dict(out)


def detected_sites(db: Session) -> dict[int, set[int]]:
    """FortiGate → Standorte ihres Raums und ihrer schon eingezeichneten Access Points"""
    out: dict[int, set[int]] = defaultdict(set)
    placed = (
        select(PlanDevice.fortigate_id, InventorySection.site_id)
        .join(PlanPlace, PlanPlace.device_id == PlanDevice.id)
        .join(InventoryFloor, InventoryFloor.id == PlanPlace.floor_id)
        .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
        .distinct()
    )
    for gate_id, site_id in db.execute(placed).all():
        if gate_id is not None:
            out[gate_id].add(site_id)
    racked = firewall_devices(db)
    mounted = (
        select(RackDevice.id, InventorySection.site_id)
        .outerjoin(Rack, Rack.id == RackDevice.rack_id)
        .join(InventoryRoom, InventoryRoom.id == device_room)
        .join(InventoryFloor, InventoryFloor.id == InventoryRoom.floor_id)
        .join(InventorySection, InventorySection.id == InventoryFloor.section_id)
        .where(RackDevice.id.in_({key for ids in racked.values() for key in ids}))
    )
    site_of = {device_id: site_id for device_id, site_id in db.execute(mounted).all()}
    for gate_id, device_ids in racked.items():
        out[gate_id] |= {site_of[key] for key in device_ids if key in site_of}
    return dict(out)


def sites_by_gate(db: Session) -> dict[int, list[int]]:
    found = {gate_id: sorted(ids) for gate_id, ids in detected_sites(db).items()}
    chosen = {gate_id: [row.site_id for row in rows] for gate_id, rows in chosen_sites(db).items()}
    return found | chosen


def site_names(db: Session) -> dict[int, str]:
    """Alle Standorte nach Namen; die Stadt steht nur dabei, wenn zwei gleich heißen."""
    rows = db.execute(
        select(InventorySite.id, InventorySite.name, InventoryCity.name).join(
            InventoryCity, InventoryCity.id == InventorySite.city_id
        )
    ).all()
    same = Counter(name.casefold() for _, name, _ in rows)
    names = {
        site_id: f"{name}, {city}" if same[name.casefold()] > 1 else name
        for site_id, name, city in rows
    }
    return dict(sorted(names.items(), key=lambda entry: (entry[1].casefold(), entry[0])))
