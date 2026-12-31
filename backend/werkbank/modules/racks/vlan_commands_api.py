"""Befehle zum Umstellen eines Switches von VLAN 1 (vlan_commands.py), nur zum Anzeigen.

Mit denselben Rechten wie jede Änderung im Abgleich: „Racks & Kabel“ und „Netz“ lesen, den Switch
pflegen, bei einem Stack alle Mitglieder.
"""

from dataclasses import asdict
from datetime import datetime
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.models import InventoryHardware, InventoryModel
from werkbank.modules.monitoring.zabbix.models import ZbxHost
from werkbank.modules.racks.common import DbId, rack_access
from werkbank.modules.racks.models import RackDevice
from werkbank.modules.racks.vlan_check_api import BothReader, Labels, mates_of, own_switch
from werkbank.modules.racks.vlan_commands import (
    Family,
    NoCommandsError,
    commands_for,
    family_of,
)
from werkbank.modules.racks.vlan_compare import SwitchState, Vlans, switch_states
from werkbank.modules.racks.vlan_match import read_ports
from werkbank.modules.racks.vlan_models import FORTIGATE, RackVlanReading

router = APIRouter(prefix="/api/racks/vlan-abgleich")


class CommandsOut(BaseModel):
    family: Family
    # Wie am Gerät eingetragen; leer: nur Zabbix kennt es
    model: str
    # „20 Clients“
    vlan: str
    stack: bool
    read_at: datetime
    check: list[str]
    timer: str
    change: list[str]
    keep: list[str]
    back: list[str]
    bundle: str
    bundle_ports: list[str]
    tagged: list[str]
    count: int
    # „12 (VLAN 40)“
    others: list[str]


class OfferOut(BaseModel):
    # Warum es keine Befehle gibt, als Satz; leer: Es gibt welche
    problem: str
    commands: CommandsOut | None


@router.get("/geraete/{device_id}/befehle")
def read_commands(device_id: DbId, user: BothReader, db: DbDep) -> OfferOut:
    device = own_switch(db, user, device_id)
    mates, access = mates_of(db, device), rack_access(db, user)
    try:
        if any(not access.may_edit(row.area_id) for row in mates):
            raise NoCommandsError("Zum Stack gehören Switches, die du nicht pflegst.")
        return OfferOut(problem="", commands=_commands(db, device, mates))
    except NoCommandsError as problem:
        return OfferOut(problem=str(problem), commands=None)


def _commands(db: Session, device: RackDevice, mates: list[RackDevice]) -> CommandsOut:
    vlans = Vlans(db)
    states = switch_states(db, vlans, now_utc(), [row.id for row in mates])
    state = next((row for row in states if row.device.id == device.id), None)
    if state is None or state.uplink is None or state.uplink_state != "vlan1":
        raise NoCommandsError("Es steht nicht fest, in welches VLAN der Uplink führt.")
    number, reading = state.uplink.number, state.reading
    if number is None or reading is None or reading.read_at is None or not state.usable:
        raise NoCommandsError("Vom Switch gibt es keinen aktuellen Stand.")
    if reading.kind == FORTIGATE:
        raise NoCommandsError("Befehle gibt es bisher nur für Switches von Aruba.")
    # Alle, die derselbe Stand beschreibt: der Switch allein oder sein Stack
    whole = [row for row in states if row.reading is not None and row.reading.id == reading.id]
    reads = read_ports(reading.data or {})
    models = _models(db, [row.device for row in whole])
    family = family_of([*models, _reported(db, reading)], [read.name for read in reads])
    if family is None:
        raise NoCommandsError(
            "Die Werkbank erkennt am Modell nicht, ob der Switch mit AOS-CX oder AOS-S läuft."
            " Trag am Gerät das genaue Modell ein."
        )
    labels, rows = Labels(vlans), vlans.at(number, state.site_id)
    found = commands_for(
        family,
        reads,
        _uplink_ports(state, whole),
        number,
        rows[0].name if len(rows) == 1 else "",
        known=number in state.on_switch,
    )
    more: dict[str, Any] = asdict(found) | {
        "model": next(iter(models), ""),
        "vlan": labels.one(number, state.site_id),
        "read_at": reading.read_at,
        "tagged": [labels.one(tagged, state.site_id) for tagged in found.tagged],
        "others": [f"{port} (VLAN {vlan})" for port, vlan in found.others],
    }
    return CommandsOut(**more)


def _uplink_ports(state: SwitchState, whole: list[SwitchState]) -> set[str]:
    """Namen der Anschlüsse nach oben, wie der Switch sie meldet"""
    ways = state.uplink.ways if state.uplink is not None else ()
    names = {port.port.id: port.read.name for row in whole for port in row.ports}
    own = {names[way.port_id] for way in ways if way.port_id in names}
    if not own and ways:
        # Hier zuerst umzustellen träfe auf VLAN 1 am anderen Ende
        raise NoCommandsError(
            f"Der Weg nach oben führt über {ways[0].device}, und dort steht auch noch VLAN 1."
            " Stell zuerst diesen Switch um."
        )
    return own


def _models(db: Session, devices: list[RackDevice]) -> list[str]:
    """Eingetragen am Gerät, bei verknüpften auch im Bestand"""
    linked = {row.hardware_id for row in devices if row.hardware_id is not None}
    stocked = db.scalars(
        select(InventoryModel.name)
        .join(InventoryHardware, InventoryHardware.model_id == InventoryModel.id)
        .where(InventoryHardware.id.in_(linked))
    )
    return [text for text in (*(row.model for row in devices), *stocked) if text]


def _reported(db: Session, reading: RackVlanReading) -> str:
    """Modell laut Zabbix. Es entscheidet nur mit; gezeigt wird es nicht, weil es nicht jede
    Person sehen darf."""
    host = db.get(ZbxHost, reading.key)
    return host.model if host is not None else ""
