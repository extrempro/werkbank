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
from werkbank.modules.inventory.models import InventoryHardware, InventoryMaker, InventoryModel
from werkbank.modules.monitoring.zabbix.models import ZbxHost
from werkbank.modules.racks.common import DbId, rack_access
from werkbank.modules.racks.models import RackDevice
from werkbank.modules.racks.port_vlans import WITH_VLANS
from werkbank.modules.racks.vlan_check_api import BothReader, Labels, mates_of, own_switch
from werkbank.modules.racks.vlan_commands import (
    Family,
    NoCommandsError,
    commands_for,
    family_of,
)
from werkbank.modules.racks.vlan_compare import SwitchState, Vlans, switch_states
from werkbank.modules.racks.vlan_match import ReadPort, member_of, read_ports
from werkbank.modules.racks.vlan_models import FORTIGATE, RackVlanReading
from werkbank.modules.racks.vlan_uplink import GATEWAYS
from werkbank.modules.racks.way_ends import uplinks

router = APIRouter(prefix="/api/racks/vlan-abgleich")


class CommandsOut(BaseModel):
    family: Family
    # Wie am Gerät eingetragen; leer: steht nur im Bestand oder in Zabbix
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
    # So heißt der Uplink in den Befehlen, und dorthin führt er: „SW-2, SFP 1“
    uplink: str
    uplink_to: str
    # Kabel zu weiteren Switches, an denen hier VLAN 1 steht: „5 zu SW-3, 1“
    switches: list[str]
    was_tagged: list[str]
    default_tagged: list[str]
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
    _check_members(mates, whole, reads)
    models = _models(db, [row.device for row in whole])
    family = family_of([*models, _reported(db, reading)], [read.name for read in reads])
    if family is None:
        raise NoCommandsError(
            "Die Werkbank erkennt am Modell nicht, ob der Switch mit AOS-CX oder AOS-S läuft."
            " Trag am Gerät das genaue Modell mit Hersteller ein, z. B. „Aruba 2930F“."
        )
    labels, rows = Labels(vlans), vlans.at(number, state.site_id)
    ups = _uplink_ports(state, whole)
    found = commands_for(
        family,
        reads,
        set(ups.values()),
        number,
        rows[0].name if len(rows) == 1 else "",
        # Ohne Liste der VLANs ist offen, ob es dort schon einen Namen hat
        known=number in state.on_switch or not state.on_switch,
        stack=device.stack_id is not None,
    )
    more: dict[str, Any] = asdict(found) | {
        "model": device.model,
        "uplink_to": next(way.to for way in state.uplink.ways if way.port_id in ups),
        "switches": _other_switches(db, whole, ups),
        "vlan": labels.one(number, state.site_id),
        "read_at": reading.read_at,
        "tagged": [labels.one(tagged, state.site_id) for tagged in found.tagged],
        "others": [f"{port} (VLAN {vlan})" for port, vlan in found.others],
    }
    return CommandsOut(**more)


def _uplink_ports(state: SwitchState, whole: list[SwitchState]) -> dict[int, str]:
    """Anschlüsse nach oben mit dem Namen, den der Switch meldet"""
    ways = state.uplink.ways if state.uplink is not None else ()
    names = {port.port.id: port.read.name for row in whole for port in row.ports}
    own = {way.port_id: names[way.port_id] for way in ways if way.port_id in names}
    if not own and ways:
        # Hier zuerst umzustellen träfe auf VLAN 1 am anderen Ende
        raise NoCommandsError(
            f"Der Weg nach oben führt über {ways[0].device}, und dort steht auch noch VLAN 1."
            " Stell zuerst diesen Switch um."
        )
    return own


def _check_members(
    mates: list[RackDevice], whole: list[SwitchState], reads: list[ReadPort]
) -> None:
    """Meldet der Stack ein Mitglied, das hier fehlt, weiß niemand, wer es pflegt"""
    members = {member_of(read.name) for read in reads} - {None}
    if len(members) < 2 or members <= {row.device.stack_no for row in whole}:
        return
    if members <= {row.stack_no for row in mates}:
        raise NoCommandsError(
            "Der Switch meldet den ganzen Stack, die gelesenen VLANs gelten hier aber nicht für"
            " alle Mitglieder. Öffne „Stack bearbeiten“ und speichere einmal. Hat ein Mitglied eine"
            " eigene Quelle oder „Nichts lesen“, ändere das zuerst."
        )
    raise NoCommandsError(
        "Der Switch meldet Mitglieder eines Stacks, die in der Werkbank nicht dazugehören."
        " Leg den Stack vollständig an."
    )


def _other_switches(db: Session, whole: list[SwitchState], ups: dict[int, str]) -> list[str]:
    """Kabel zu weiteren Switches in VLAN 1. Meist führen sie nach unten; wissen kann das nur, wer
    das Netz kennt. Zu einer Firewall oder einem Router geht es sicher nach oben."""
    ports = {
        port.port.id: port.read.name
        for row in whole
        for port in row.on_default
        if port.port.id not in ups
    }
    ends = uplinks(db, ports.keys())
    # Weitere Kabel desselben Bündels gehören zum Uplink
    bundles = {port.read.lag for row in whole for port in row.ports if port.port.id in ups} - {""}
    mates = {port.port.id for row in whole for port in row.ports if port.read.lag in bundles}
    if any(end.device_kind in GATEWAYS for end in ends.values()):
        raise NoCommandsError(
            "Ein Kabel an VLAN 1 führt zu einer Firewall oder einem Router, ein anderes zum Switch"
            " darüber. Welcher Anschluss der Uplink ist, steht damit nicht fest."
        )
    return [
        f"{ports[port_id]} zu {end.title}"
        for port_id, end in ends.items()
        if end.device_kind == WITH_VLANS and port_id not in mates
    ]


def _models(db: Session, devices: list[RackDevice]) -> list[str]:
    """Eingetragen am Gerät, bei verknüpften auch im Bestand"""
    linked = {row.hardware_id for row in devices if row.hardware_id is not None}
    stocked = db.scalars(
        select(InventoryMaker.name + " " + InventoryModel.name)
        .join(InventoryModel, InventoryModel.maker_id == InventoryMaker.id)
        .join(InventoryHardware, InventoryHardware.model_id == InventoryModel.id)
        .where(InventoryHardware.id.in_(linked))
    )
    return [text for text in (*(row.model for row in devices), *stocked) if text]


def _reported(db: Session, reading: RackVlanReading) -> str:
    """Modell laut Zabbix. Es entscheidet nur mit; gezeigt wird es nicht, weil es nicht jede
    Person sehen darf."""
    host = db.get(ZbxHost, reading.key)
    return host.model if host is not None else ""
