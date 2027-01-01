"""Live-Bausteine „Gerätekarte“, „Rackansicht“ und „Netz“ (spec.md 8f, D3).

Gelesen wird wie auf den Seiten von „Racks & Kabel“ und „Netz“, mit denselben Rechten. Heraus
gehen nur die Angaben, die der Baustein zeigt: keine Notiz, keine Seriennummer, kein Bearbeiter.
"""

import ipaddress
from typing import Any

from sqlalchemy import func, select

from werkbank.core.sessions import CurrentUser
from werkbank.modules.doku.refs import LIVE_ROWS, SEP, LiveOut, Rights, int_or_none
from werkbank.modules.inventory.models import InventoryRoom
from werkbank.modules.network.ips import usable
from werkbank.modules.network.models import NetHost, NetSubnet, NetVlan
from werkbank.modules.network.responsible import ResponsibleOut
from werkbank.modules.network.subnets import KIND_TEXT, READ_ROLES, Dhcp, free_count
from werkbank.modules.racks.activity import passive_ids
from werkbank.modules.racks.common import RACK_ROLES, RoomRef, room_refs
from werkbank.modules.racks.devices import read_device
from werkbank.modules.racks.models import KINDS, Rack, RackDevice
from werkbank.modules.racks.places import sorted_upright, used_units
from werkbank.modules.racks.room_names import room_title
from werkbank.modules.racks.stack_view import stack_refs

RACK_KINDS = ("geraet", "rack")


def may_see(user: CurrentUser, kind: str) -> bool:
    return user.has_any_role(*(RACK_ROLES if kind in RACK_KINDS else READ_ROLES))


def _room_path(room: RoomRef) -> str:
    return SEP.join((room.site, room.section, room.floor))


def _responsible(found: ResponsibleOut | None) -> str:
    """Abteilung, bei älteren Einträgen die Stelle; nie der Name der Person darauf."""
    if found is None:
        return ""
    return found.department.name if found.department else found.position


# --- Gerätekarte ------------------------------------------------------------------------------


def live_device(rights: Rights, attrs: dict[str, Any]) -> LiveOut:
    device_id = int_or_none(attrs.get("device"))
    if device_id is None or rights.db.get(RackDevice, device_id) is None:
        return LiveOut("geraet", True, note="Dieses Gerät gibt es nicht mehr.")
    # Dieselbe Prüfung wie auf der Geräteseite: Adressen nur mit „Netz“, Angaben aus dem
    # IT-Bestand nur, soweit die Person sie dort sehen darf
    detail = read_device(device_id, rights.user, rights.db)
    device, place, standing = detail.device, detail.device.place, detail.device.standing
    stack = detail.stack
    own = next((m for m in stack.members if m.device_id == device_id), None) if stack else None
    return LiveOut(
        "geraet",
        True,
        f"{device.name} · {device.kind_text}",
        device={
            "place": {
                "room": place.room.name,
                "path": _room_path(place.room),
                "rack": place.rack,
                "unit": place.unit,
                "units": device.units,
                "side": place.side,
                "edge": place.edge,
                "href": f"/bestand/racks/raum/{place.room.id}?geraet={device_id}",
            }
            if place
            else None,
            # Ohne Rack in einem Raum
            "standing": {
                "room": room_title(standing.room.name),
                "path": _room_path(standing.room),
                "spot": standing.spot,
            }
            if standing
            else None,
            "address": next((a.address for a in detail.addresses if a.management), ""),
            "stack": {
                "name": stack.name,
                "number": own.number,
                "master": own.master,
                "others": [m.name for m in stack.members if m.device_id != device_id],
            }
            if stack and own
            else None,
            "model": (detail.hardware.maker_model if detail.hardware else "") or device.model,
            "firmware": detail.firmware if detail.active else "",
            "firmware_on": detail.firmware_on if detail.active else None,
            "maintenance_until": device.maintenance_until if detail.active else None,
            "responsible": _responsible(device.responsible),
            # Farbe und Kürzel, nur bei einer Abteilung
            "department": device.responsible.department.model_dump()
            if device.responsible and device.responsible.department
            else None,
        },
        total=1,
        href=f"/bestand/racks/geraete/{device_id}",
    )


# --- Rackansicht ------------------------------------------------------------------------------


def live_rack(rights: Rights, attrs: dict[str, Any]) -> LiveOut:
    db = rights.db
    rack_id = int_or_none(attrs.get("rack"))
    rack = db.get(Rack, rack_id) if rack_id else None
    room = room_refs(db).get(rack.room_id) if rack else None
    if rack is None or room is None:
        return LiveOut("rack", True, note="Dieses Rack gibt es nicht mehr.")
    devices = list(
        db.scalars(
            select(RackDevice)
            .where(RackDevice.rack_id == rack.id)
            .order_by(RackDevice.unit.desc(), RackDevice.id)
        )
    )
    stacks = stack_refs(db, devices)
    passive = passive_ids(db, [device.id for device in devices])
    return LiveOut(
        "rack",
        True,
        f"{rack.name} · {_room_path(room)}{SEP}{room.name}",
        rack={
            "name": rack.name,
            "units": rack.units,
            "free": rack.units - used_units(devices),
            "devices": [
                {
                    "id": device.id,
                    "name": device.name,
                    "kind": device.kind,
                    "kind_text": KINDS.get(device.kind, device.kind),
                    "active": device.id not in passive,
                    "unit": device.unit,
                    "units": device.units,
                    "side": device.side,
                    "half_depth": device.half_depth,
                    "stack": f"{stacks[device.id].name} · {stacks[device.id].number}"
                    if device.id in stacks
                    else "",
                }
                for device in devices
                if not device.edge
            ],
            "upright": [
                {
                    "id": device.id,
                    "name": device.name,
                    "kind_text": KINDS.get(device.kind, device.kind),
                    "active": device.id not in passive,
                    "side": device.side,
                    "edge": device.edge,
                }
                for device in sorted_upright(devices)
            ],
        },
        total=len(devices),
        href=f"/bestand/racks/raum/{room.id}?rack={rack.id}",
    )


# --- Netz -------------------------------------------------------------------------------------


def live_subnet(rights: Rights, attrs: dict[str, Any]) -> LiveOut:
    db = rights.db
    subnet_id = int_or_none(attrs.get("subnet"))
    subnet = db.get(NetSubnet, subnet_id) if subnet_id else None
    if subnet is None:
        return LiveOut("netz", True, note="Dieses Netz gibt es nicht mehr.")
    network, dhcp = ipaddress.ip_network(subnet.cidr), Dhcp.of(subnet)
    hosts = sorted(
        db.scalars(select(NetHost).where(NetHost.subnet_id == subnet.id)),
        key=lambda host: int(ipaddress.ip_address(host.address)),
    )
    purpose = str(attrs.get("purpose") or "").strip()
    shown = [host for host in hosts if not purpose or host.purpose == purpose]
    title = [subnet.name]
    if vlan := db.get(NetVlan, subnet.vlan_id) if subnet.vlan_id else None:
        title.append(f"VLAN {vlan.number}")
    if purpose:
        title.append(f"Zweck „{purpose}“")
    href = f"/bestand/netz/netze/{subnet.id}"
    return LiveOut(
        "netz",
        True,
        " · ".join(title),
        [
            {
                "number": host.address,
                "title": host.name,
                # Gateway und reserviert sind eine Art, kein Zweck; sie gehen vor
                "status": host.purpose if host.kind == "vergeben" else KIND_TEXT[host.kind],
                "state": host.kind,
                "who": "",
                "href": f"{href}?auswahl={host.address}",
            }
            for host in shown[:LIVE_ROWS]
        ],
        subnet={
            "cidr": subnet.cidr,
            "usable": usable(network),
            "used": len(hosts),
            "free": free_count(network, dhcp, hosts),
            "dhcp": dhcp.size,
            "dhcp_from": subnet.dhcp_from,
            "dhcp_to": subnet.dhcp_to,
        },
        total=len(shown),
        href=href,
    )


# --- Auswahl ----------------------------------------------------------------------------------


def live_choices(rights: Rights) -> dict[str, Any]:
    """Racks, Geräte und Netze für die Einstellungen; ohne Recht jeweils leer."""
    db = rights.db
    result: dict[str, Any] = {"racks": [], "devices": [], "subnets": []}
    if may_see(rights.user, "rack"):
        result["racks"] = [
            {"id": rack_id, "name": f"{name} · {room}"}
            for rack_id, name, room in db.execute(
                select(Rack.id, Rack.name, InventoryRoom.name)
                .join(InventoryRoom, InventoryRoom.id == Rack.room_id)
                .order_by(func.lower(Rack.name), Rack.id)
            )
        ]
        result["devices"] = [
            {"id": device_id, "name": f"{name} · {KINDS.get(kind, kind)}"}
            for device_id, name, kind in db.execute(
                select(RackDevice.id, RackDevice.name, RackDevice.kind).order_by(
                    func.lower(RackDevice.name)
                )
            )
        ]
    if may_see(rights.user, "netz"):
        purposes: dict[int, list[str]] = {}
        for subnet_id, purpose in db.execute(
            select(NetHost.subnet_id, NetHost.purpose)
            .where(NetHost.purpose != "")
            .distinct()
            .order_by(NetHost.purpose)
        ):
            purposes.setdefault(subnet_id, []).append(purpose)
        result["subnets"] = [
            {"id": subnet_id, "name": f"{name} · {cidr}", "purposes": purposes.get(subnet_id, [])}
            for subnet_id, name, cidr in db.execute(
                select(NetSubnet.id, NetSubnet.name, NetSubnet.cidr).order_by(
                    func.lower(NetSubnet.name), NetSubnet.id
                )
            )
        ]
    return result
