"""Geräte: Liste, Gerät mit Anschlüssen und Infos, anlegen, ein- und umbauen.

Ein verknüpftes Gerät zeigt Modell, Seriennummer, Garantie und Betriebssystem aus dem IT-Bestand.
Inventurnummer, Kaufdatum und Notiz von dort sieht nur, wer im IT-Bestand liest; dass das Gerät
einer Person zugeordnet ist, steht hier nur als Hinweis ohne Namen. IP-Adressen sieht nur, wer
„Netz“ lesen darf; zugeordnet werden sie in addresses.py.
"""

import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Annotated, Literal, Self

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_IDS
from werkbank.core.deps import DbDep
from werkbank.core.people import oid_of, user_oids
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.inventory.api import STATUS_ACTIVE, HardwareCreate, new_hardware
from werkbank.modules.inventory.departments import DepartmentRef
from werkbank.modules.inventory.models import (
    InventoryHardware,
    InventoryIssue,
    InventoryIssueItem,
    InventoryKind,
    InventoryLoanItem,
    InventoryMaker,
    InventoryModel,
    InventoryRoom,
    InventoryWarranty,
)
from werkbank.modules.inventory.rack_roles import NAME_MAX, clean_role_name
from werkbank.modules.network.areas import NetAccess, OwnAreaRef
from werkbank.modules.network.device_links import (
    HISTORY_FIELD,
    addresses_text,
    links_logged,
)
from werkbank.modules.network.ips import HistoryOut, _note
from werkbank.modules.network.responsible import (
    DepartmentIn,
    Ref,
    ResponsibleOut,
    assign_department,
    check_department,
    require_department,
    responsible_cell,
    responsible_text,
)
from werkbank.modules.network.service import plain_text
from werkbank.modules.network.sites import SiteRef, site_ref, site_refs
from werkbank.modules.network.subnets import Choice, _like
from werkbank.modules.racks import poe as power
from werkbank.modules.racks.access_point_links import release_devices, release_ports
from werkbank.modules.racks.activity import (
    ACTIVITY_TEXT,
    NETWORK,
    device_active,
    kind_label,
    passive_ids,
)
from werkbank.modules.racks.address_view import AddressOut, addresses_out
from werkbank.modules.racks.bundles import ClusterOut, ClusterRef, cluster_of, cluster_refs
from werkbank.modules.racks.cables import (
    check_no_run,
    cut_devices,
    cut_other_rooms,
    cut_ports,
    mark_connections,
)
from werkbank.modules.racks.catalog import (
    Kind,
    KindOut,
    ModelIn,
    fields_for,
    kinds_out,
    new_model,
)
from werkbank.modules.racks.common import (
    NETZ_ROLES,
    ROOM_KINDS,
    DbId,
    HalfUnits,
    Labels,
    Reader,
    RoomRef,
    area_name,
    audit,
    audit_values,
    check_area,
    conflict,
    device_rooms,
    forbidden,
    he_number,
    he_text,
    history,
    invalid,
    labels_for,
    lock_racks,
    log,
    maintainer,
    may_care,
    rack_access,
    refs,
    request_ip,
    touch,
)
from werkbank.modules.racks.found_devices import may_see_found, open_count
from werkbank.modules.racks.kind_change import (
    change_kind,
    chosen_passive,
    kind_problem,
    loses_ports,
)
from werkbank.modules.racks.model_change import (
    MODEL_GONE,
    ModelChangeOut,
    checked_groups,
    model_change,
)
from werkbank.modules.racks.model_names import change_model, former_inventory
from werkbank.modules.racks.models import (
    KINDS,
    RACK_ONLY,
    Rack,
    RackDevice,
    RackField,
    RackModel,
    RackPort,
    RackPortGroup,
)
from werkbank.modules.racks.photo_view import PhotosOut, photos_of_device
from werkbank.modules.racks.places import (
    STANDS_FREE,
    built_in,
    check_edge,
    check_place,
    free_hardware,
    place_text,
    sync_hardware_room,
    take_out,
)
from werkbank.modules.racks.port_use import port_use
from werkbank.modules.racks.port_vlans import (
    HISTORY_ORIGIN,
    HISTORY_PREFIX,
    WITH_VLANS,
    PortVlans,
    VlanRef,
    check_vlans,
    clear_vlans,
    mark_vlans,
    vlan_details,
    write_vlans,
)
from werkbank.modules.racks.ports import (
    GROUPS_MAX,
    NOT_AT_PATCH,
    PATCH,
    PortGroupIn,
    PortGroupOut,
    Side,
    groups_of,
    port_details,
    port_name,
    set_groups,
    text_of,
)
from werkbank.modules.racks.roles import (
    RoleRef,
    check_role,
    new_role,
    role_name,
    role_refs,
)
from werkbank.modules.racks.room_lines import (
    LinkIn,
    Uplink,
    cut_device_lines,
    cut_far_lines,
    cut_port_lines,
    link_device,
    uplink_states,
)
from werkbank.modules.racks.shared import (
    NOT_OWNED,
    ONLY_PASSIVE,
    can_share,
    check_owner,
    check_unplugged,
    locked_ids,
    share,
)
from werkbank.modules.racks.stack_view import (
    STACKABLE,
    StackOut,
    StackRef,
    drop_empty_stacks,
    stack_of,
    stack_refs,
    stack_text,
)

router = APIRouter(prefix="/api/racks")
ROOM_DIFFERS = "Raum weicht vom Rack ab: Im IT-Bestand steht ein anderer oder keiner."
STANDS_ELSEWHERE = "Raum weicht ab: Im IT-Bestand steht ein anderer oder keiner."
# Seitlicher Platz (models.EDGES); leer: in Höheneinheiten
Edge = Literal["", "links", "rechts"]
NAME_TAKEN = "Ein Gerät mit diesem Namen gibt es schon."


# --- Lesen ------------------------------------------------------------------------------------


class PlaceOut(BaseModel):
    rack_id: int
    rack: str
    # Leer, wenn es seitlich sitzt
    unit: float | None
    side: str
    # links, rechts oder leer
    edge: str
    room: RoomRef


class StandingOut(BaseModel):
    """Platz ohne Rack in einem Raum"""

    room: RoomRef
    # Wo im Raum, z. B. „Regal links“
    spot: str


class DeviceOut(BaseModel):
    id: int
    name: str
    kind: str
    kind_text: str
    # Falsch bei passiven Geräten: weder Firmware noch Wartung noch IP-Adressen (activity.py)
    active: bool
    model: str
    # Aufgabe aus den Stammdaten, z. B. „Core-Switch“
    role: RoleRef | None
    units: float
    half_depth: bool
    # Im Rack; None: siehe `standing`
    place: PlaceOut | None
    # Ohne Rack in einem Raum; auch None: nicht eingebaut
    standing: StandingOut | None
    # Nur ohne Rack: Es hängt laut Werkbank noch nicht am Netz (room_lines.py)
    uplink: Uplink
    # Gemeinsam genutzt: ohne Bereich und ohne zuständige Abteilung (shared.py)
    shared: bool
    # Gemeinsam genutzt und es steckt noch etwas: Was Kabel löst, darf diese Person nicht
    locked: bool
    area: Ref | None
    responsible: ResponsibleOut | None
    # Bei passiven leer, auch wenn von früher noch etwas eingetragen ist
    maintenance_until: date | None
    # Steht auch im IT-Bestand; dann kommt die Seriennummer von dort
    linked: bool
    serial: str
    hints: list[str]
    # Zahl der Anschlüsse, die PoE liefern bzw. brauchen
    poe_gives: int
    poe_needs: int
    # Freie Netzwerkanschlüsse; None: kein Switch oder noch ohne eingetragene Kabel
    free_ports: int | None
    # Switch, an dem noch kein einziges Kabel eingetragen ist
    uncabled: bool
    # Switch-Stack, zu dem es gehört
    stack: StackRef | None
    # HA-Cluster, zu dem die Firewall gehört
    cluster: ClusterRef | None
    can_edit: bool
    created_at: datetime
    updated_at: datetime
    updated_by: str
    updated_by_oid: str | None


class DevicesOut(BaseModel):
    devices: list[DeviceOut]
    areas: list[Ref]
    own_areas: list[OwnAreaRef]
    # Zur Auswahl für „Zuständig“
    departments: list[DepartmentRef]
    roles: list[RoleRef]
    # Standorte mit Farbe, für die Marke am Platz
    sites: list[SiteRef]
    # Arten zur Auswahl, mit der Regel für aktiv und passiv
    kinds: list[KindOut]
    without_area: bool
    can_create: bool
    can_manage: bool
    # Aus dem IT-Monitoring, was hier noch als Gerät fehlt; 0 ohne die Rechte dafür
    found_devices: int


@dataclass
class HardwareView:
    """Was der IT-Bestand zu den verknüpften Geräten weiß."""

    rows: dict[int, InventoryHardware] = field(default_factory=dict)
    # verliehen oder für eine Ausgabe reserviert
    busy: set[int] = field(default_factory=set)

    def taken(self, row: InventoryHardware) -> bool:
        """Vergeben, verliehen, reserviert oder ausgemustert: ab dann sagt der Name im IT-Bestand
        womöglich, wer es hat. Das sieht nur, wer dort lesen darf."""
        return (
            row.status != STATUS_ACTIVE
            or row.position_id is not None
            or row.workplace_id is not None
            or row.id in self.busy
        )

    def serial(self, device: RackDevice, inventory: bool) -> str:
        """Wie auf der Seite des Geräts: ist es vergeben, nur mit Recht im IT-Bestand"""
        row = self.rows.get(device.hardware_id or 0)
        if row is None:
            return device.serial
        return row.serial if inventory or not self.taken(row) else ""

    def hints(self, device: RackDevice, room_id: int | None) -> list[str]:
        row = self.rows.get(device.hardware_id or 0)
        if row is None:
            return []
        if row.status != STATUS_ACTIVE:
            return ["Im IT-Bestand ausgemustert."]
        if self.taken(row):
            return ["Im IT-Bestand inzwischen vergeben."]
        if room_id is not None and row.room_id != room_id:
            return [ROOM_DIFFERS if device.room_id is None else STANDS_ELSEWHERE]
        return []


def _hardware_view(db: Session, ids: set[int]) -> HardwareView:
    if not ids:
        return HardwareView()
    rows = {
        row.id: row
        for row in db.scalars(select(InventoryHardware).where(InventoryHardware.id.in_(ids)))
    }
    loans = select(InventoryLoanItem.hardware_id).where(
        InventoryLoanItem.hardware_id.in_(ids), InventoryLoanItem.returned_on.is_(None)
    )
    issues = (
        select(InventoryIssueItem.hardware_id)
        .join(InventoryIssue, InventoryIssue.id == InventoryIssueItem.issue_id)
        .where(InventoryIssueItem.hardware_id.in_(ids), InventoryIssueItem.active)
    )
    return HardwareView(rows=rows, busy={*db.scalars(loans), *db.scalars(issues)})


def _poe_counts(db: Session, ids: list[int]) -> dict[tuple[int, str], int]:
    """Je Gerät und Rolle die Zahl der Anschlüsse mit PoE"""
    return {
        (device_id, role): count
        for device_id, role, count in db.execute(
            select(RackPortGroup.device_id, RackPort.poe, func.count())
            .join(RackPort, RackPort.group_id == RackPortGroup.id)
            .where(RackPort.poe != "", RackPortGroup.device_id.in_(ids))
            .group_by(RackPortGroup.device_id, RackPort.poe)
        ).all()
    }


def _devices_out(
    db: Session, rows: list[RackDevice], labels: Labels, oids: dict[uuid.UUID, str]
) -> list[DeviceOut]:
    racks = {row.id: row for row in db.scalars(select(Rack))}
    rooms = device_rooms(db)
    view = _hardware_view(db, {row.hardware_id for row in rows if row.hardware_id})
    counts = _poe_counts(db, [row.id for row in rows])
    stacks = stack_refs(db, rows)
    clusters = cluster_refs(db, rows)
    switches = port_use(db)
    roles = role_refs(db)
    passive = passive_ids(db, [row.id for row in rows])
    uplinks = uplink_states(db, rows)
    locked = locked_ids(db, labels.access, rows)
    out = []
    for row in rows:
        rack = racks.get(row.rack_id or 0)
        place = (
            PlaceOut(
                rack_id=rack.id,
                rack=rack.name,
                unit=row.unit,
                side=row.side,
                edge=row.edge,
                room=rooms[rack.room_id],
            )
            if rack and rack.room_id in rooms
            else None
        )
        standing = rooms.get(row.room_id or 0)
        use = switches.get(row.id)
        out.append(
            DeviceOut(
                id=row.id,
                name=row.name,
                kind=row.kind,
                kind_text=KINDS.get(row.kind, row.kind),
                active=row.id not in passive,
                model=row.model,
                role=roles.get(row.role_id or 0),
                units=row.units,
                half_depth=row.half_depth,
                place=place,
                standing=StandingOut(room=standing, spot=row.spot) if standing else None,
                uplink=uplinks.get(row.id, ""),
                shared=row.shared,
                locked=row.id in locked,
                area=labels.area(row.area_id),
                responsible=labels.responsible(row),
                maintenance_until=None if row.id in passive else row.maintenance_until,
                linked=row.hardware_id is not None,
                serial=view.serial(row, labels.inventory),
                hints=view.hints(row, rack.room_id if rack else row.room_id),
                poe_gives=counts.get((row.id, power.GIVES), 0),
                poe_needs=counts.get((row.id, power.NEEDS), 0),
                free_ports=use.free if use and use.kept else None,
                uncabled=use is not None and not use.kept,
                stack=stacks.get(row.id),
                cluster=clusters.get(row.id),
                can_edit=may_care(labels.access, row),
                created_at=row.created_at,
                updated_at=row.updated_at,
                updated_by=row.updated_by,
                updated_by_oid=oid_of(oids, row.updated_by_id),
            )
        )
    return out


@router.get("/geraete")
def list_devices(user: Reader, db: DbDep) -> DevicesOut:
    rows = list(db.scalars(select(RackDevice).order_by(func.lower(RackDevice.name))))
    labels = labels_for(db, user)
    access = labels.access
    oids = user_oids(db, [row.updated_by_id for row in rows])
    return DevicesOut(
        devices=_devices_out(db, rows, labels, oids),
        areas=refs(access.areas),
        own_areas=access.own_areas(),
        departments=list(labels.departments.values()),
        roles=list(role_refs(db).values()),
        sites=site_refs(db),
        kinds=kinds_out(),
        without_area=access.may_place(None),
        can_create=access.any,
        can_manage=access.admin,
        found_devices=open_count(db) if access.any and may_see_found(user) else 0,
    )


class HardwareOut(BaseModel):
    """Aus dem IT-Bestand, geändert wird es dort."""

    id: int
    label: str
    maker_model: str
    serial: str
    warranty_until: date | None
    os: str
    # Nur mit Recht im IT-Bestand; sonst leer und ohne Link
    link: str | None
    inventory_no: str
    purchased_on: date | None
    note: str


class FieldValue(BaseModel):
    id: int
    name: str
    type: str
    value: str


class OutdatedOut(BaseModel):
    model_id: int
    # Anschlüsse am Gerät und am Modell, z. B. „48-mal Kupfer (RJ45)“
    before: str
    after: str


def _outdated(db: Session, user: CurrentUser, row: RackDevice) -> OutdatedOut | None:
    if not row.ports_outdated or not may_care(rack_access(db, user), row):
        return None
    model = db.scalar(select(RackModel).where(func.lower(RackModel.name) == func.lower(row.model)))
    if model is None:
        return None
    change = model_change(db, row, model)[0]
    if change.same:
        return None
    return OutdatedOut(model_id=model.id, before=change.ports_before, after=change.ports_after)


class DeviceDetailOut(BaseModel):
    device: DeviceOut
    # Standort mit Farbe, für die Marke; None: nicht eingebaut
    site_ref: SiteRef | None
    # Wie an `device`; ältere geöffnete Seiten lesen es hier
    active: bool
    serial: str
    hardware: HardwareOut | None
    note: str
    firmware: str
    firmware_on: date | None
    # Alle Adressen des Geräts samt DNS-Namen (nur mit „Netz“)
    addresses: list[AddressOut]
    can_see_addresses: bool
    # Passive Geräte bekommen keine neuen; was von früher daran hängt, steht in `addresses`
    has_addresses: bool
    fields: list[FieldValue]
    ports: list[PortGroupOut]
    # VLANs, die an den Anschlüssen vorkommen (nur mit „Netz“ und nur bei Switches)
    vlans: list[VlanRef]
    has_vlans: bool
    # Vom Modell
    photos: PhotosOut
    # Alle Mitglieder seines Stacks
    stack: StackOut | None
    # Alle Knoten seines HA-Clusters
    cluster: ClusterOut | None
    # Nur Switches bilden einen Stack
    stackable: bool
    # Beim Einbauen zieht der Raum im IT-Bestand mit (nur, wer dort bearbeiten darf)
    syncs_room: bool
    # Das Modell hat seither andere Anschlüsse bekommen (nur, wer das Gerät pflegt)
    outdated: OutdatedOut | None


def _maker_model(db: Session, model_id: int | None) -> str:
    row = db.execute(
        select(InventoryMaker.name, InventoryModel.name)
        .join(InventoryModel, InventoryModel.maker_id == InventoryMaker.id)
        .where(InventoryModel.id == model_id)
    ).first()
    return f"{row[0]} {row[1]}" if row else ""


def _hardware_label(row: InventoryHardware) -> str:
    return row.hostname or row.name


def _hardware_out(db: Session, hardware_id: int | None, inventory: bool) -> HardwareOut | None:
    row = db.get(InventoryHardware, hardware_id) if hardware_id is not None else None
    if row is None:
        return None
    if not inventory and _hardware_view(db, {row.id}).taken(row):
        return HardwareOut(
            id=row.id,
            label=f"Gerät Nr. {row.id}",
            maker_model="",
            serial="",
            warranty_until=None,
            os="",
            link=None,
            inventory_no="",
            purchased_on=None,
            note="",
        )
    warranty = db.get(InventoryWarranty, row.id)
    return HardwareOut(
        id=row.id,
        label=_hardware_label(row),
        maker_model=_maker_model(db, row.model_id),
        serial=row.serial,
        warranty_until=warranty.ends_on if warranty else None,
        os=plain_text((row.ninja_facts or {}).get("os"), 120),
        link=f"/bestand/hardware/{row.id}" if inventory else None,
        inventory_no=(row.inventory_no or "") if inventory else "",
        purchased_on=row.purchased_on if inventory else None,
        note=row.note if inventory else "",
    )


@router.get("/geraete/{device_id}")
def read_device(device_id: DbId, user: Reader, db: DbDep) -> DeviceDetailOut:
    row = _device(db, device_id)
    labels = labels_for(db, user)
    netz = user.has_any_role(*NETZ_ROLES)
    ports = groups_of(db, row.id)
    mark_connections(db, ports)
    active = device_active(db, row.id)
    has_vlans = netz and row.kind == WITH_VLANS
    device = _devices_out(db, [row], labels, user_oids(db, [row.updated_by_id]))[0]
    return DeviceDetailOut(
        device=device,
        site_ref=site_ref(db, seat.room.site_id)
        if (seat := device.place or device.standing)
        else None,
        active=active,
        serial=row.serial,
        hardware=_hardware_out(db, row.hardware_id, labels.inventory),
        note=row.note,
        firmware=row.firmware if active else "",
        firmware_on=row.firmware_on if active else None,
        addresses=addresses_out(db, row) if netz else [],
        can_see_addresses=netz,
        has_addresses=active,
        fields=[
            FieldValue(
                id=item.id, name=item.name, type=item.type, value=row.fields.get(str(item.id), "")
            )
            for item in fields_for(db, row.kind)
        ],
        ports=ports,
        vlans=mark_vlans(db, row.id, ports) if has_vlans else [],
        has_vlans=has_vlans,
        photos=photos_of_device(db, row, ports),
        stack=stack_of(db, row.stack_id, labels.access, addresses=netz),
        cluster=cluster_of(db, row),
        stackable=row.kind == STACKABLE,
        syncs_room=row.hardware_id is not None and user.has_any_role(Role.INVENTORY_EDITOR),
        outdated=_outdated(db, user, row),
    )


@router.get("/geraete/{device_id}/verlauf")
def device_history(device_id: DbId, user: Reader, db: DbDep) -> list[HistoryOut]:
    items = history(db, _device(db, device_id))
    if not user.has_any_role(*NETZ_ROLES):
        # Adressen und VLANs sieht nur, wer „Netz“ lesen darf
        for item in items:
            item.changes = [
                change
                for change in item.changes
                if change.feld not in (*ADDRESS_FIELDS, HISTORY_ORIGIN)
                and not change.feld.startswith(HISTORY_PREFIX)
            ]
        items = [item for item in items if item.changes or item.action == "angelegt"]
    return items


class LinkedOut(BaseModel):
    device_id: int
    name: str
    place: str
    hints: list[str]


@router.get("/hardware/{hardware_id}")
def of_hardware(hardware_id: DbId, user: Reader, db: DbDep) -> LinkedOut | None:
    """Eintrag zu einem Gerät aus dem IT-Bestand, für den Link auf dessen Seite."""
    row = db.scalars(select(RackDevice).where(RackDevice.hardware_id == hardware_id)).first()
    if row is None:
        return None
    rack = db.get(Rack, row.rack_id) if row.rack_id is not None else None
    hints = _hardware_view(db, {hardware_id}).hints(row, rack.room_id if rack else row.room_id)
    return LinkedOut(device_id=row.id, name=row.name, place=place_text(db, row), hints=hints)


# --- Auswahllisten ----------------------------------------------------------------------------


Search = Annotated[str, Query(max_length=120)]


class HardwareChoice(Choice):
    # Vorgeschlagene Vorlage, wenn das Modell im IT-Bestand zu einer gehört
    model_id: int | None


@router.get("/auswahl/hardware")
def hardware_choices(user: Reader, db: DbDep, q: Search = "") -> list[HardwareChoice]:
    """Freie Geräte aus dem IT-Bestand: aktiv, niemandem zugeordnet, nicht verliehen und noch in
    keinem Eintrag hier. Erst ab zwei Zeichen, höchstens 20."""
    maintainer(db, user)
    text = plain_text(q, 120)
    if len(text) < 2:
        return []
    pattern = _like(text)
    lent = select(InventoryLoanItem.hardware_id).where(InventoryLoanItem.returned_on.is_(None))
    reserved = select(InventoryIssueItem.hardware_id).where(InventoryIssueItem.active)
    used = select(RackDevice.hardware_id).where(RackDevice.hardware_id.is_not(None))
    models: dict[int | None, int] = dict(former_inventory(db).items())
    for model in db.scalars(select(RackModel).where(RackModel.inventory_model_id.is_not(None))):
        models[model.inventory_model_id] = model.id
    rows = db.execute(
        select(InventoryHardware, InventoryModel.name, InventoryMaker.name)
        .outerjoin(InventoryModel, InventoryModel.id == InventoryHardware.model_id)
        .outerjoin(InventoryMaker, InventoryMaker.id == InventoryModel.maker_id)
        .where(
            InventoryHardware.status == STATUS_ACTIVE,
            InventoryHardware.position_id.is_(None),
            InventoryHardware.workplace_id.is_(None),
            InventoryHardware.id.not_in(lent),
            InventoryHardware.id.not_in(reserved),
            InventoryHardware.id.not_in(used),
            or_(
                InventoryHardware.hostname.ilike(pattern, escape="\\"),
                InventoryHardware.name.ilike(pattern, escape="\\"),
                InventoryHardware.serial.ilike(pattern, escape="\\"),
                InventoryModel.name.ilike(pattern, escape="\\"),
            ),
        )
        .order_by(InventoryHardware.hostname, InventoryHardware.name, InventoryHardware.id)
        .limit(20)
    ).all()
    return [
        HardwareChoice(
            id=row.id,
            label=_hardware_label(row),
            detail=" · ".join(
                part
                for part in (
                    row.name if row.hostname else "",
                    f"{maker} {model}" if model else "",
                    row.serial,
                )
                if part
            ),
            model_id=models.get(row.model_id) if row.model_id is not None else None,
        )
        for row, model, maker in rows
    ]


@router.get("/auswahl/bestand-arten")
def inventory_kinds(user: Reader, db: DbDep) -> list[Ref]:
    """Hardware-Arten, um ein neues Gerät gleich im IT-Bestand anzulegen."""
    if not user.has_any_role(Role.INVENTORY_EDITOR):
        return []
    return [
        Ref(id=row.id, name=row.name)
        for row in db.scalars(select(InventoryKind).order_by(func.lower(InventoryKind.name)))
    ]


# --- Werte für Verlauf und Audit --------------------------------------------------------------

# Bis 0.338 stand nur die Verwaltungsadresse im Verlauf
ADDRESS_FIELDS = (HISTORY_FIELD, "Verwaltungsadresse")


def _date_text(value: date | None) -> str:
    return value.strftime("%d.%m.%Y") if value else ""


def port_values(db: Session, device_id: int) -> dict[str, str]:
    return {**port_details(db, device_id), **vlan_details(db, device_id)}


def device_values(db: Session, row: RackDevice) -> dict[str, str]:
    values = {
        "Name": row.name,
        "Art": kind_label(row.kind, row.passive),
        "Modell": row.model,
        "Rolle": role_name(db, row.role_id),
        "Größe": f"{he_text(row.units)} HE, {'halbe' if row.half_depth else 'ganze'} Tiefe",
        "Platz": place_text(db, row),
        "Grundriss": point_text(row),
        "Stack": stack_text(db, row),
        "Anschlüsse": text_of(db, row.id),
        "Gemeinsam genutzt": "ja" if row.shared else "",
        "Bereich": area_name(db, row.area_id),
        "Zuständig": responsible_text(db, row),
        # Namen von dort sieht nur, wer im IT-Bestand liest
        "IT-Bestand": f"Gerät Nr. {row.hardware_id}" if row.hardware_id else "",
        "Seriennummer": row.serial,
        HISTORY_FIELD: addresses_text(db, row),
        "Firmware": row.firmware,
        "Wartung bis": _date_text(row.maintenance_until),
        "Notiz": row.note,
    }
    for item in fields_for(db):
        if value := row.fields.get(str(item.id), ""):
            values[item.name if item.name not in values else f"{item.name} (Feld)"] = value
    return values


def point_text(row: RackDevice) -> str:
    """Punkt auf dem Grundriss für den Verlauf"""
    if row.point_x is None or row.point_y is None:
        return ""
    return f"{row.point_x:.0f} % von links, {row.point_y:.0f} % von oben im Raum"


def save_device(
    db: Session,
    request: Request,
    user: CurrentUser,
    row: RackDevice,
    before: dict[str, str],
    action: str = "geaendert",
    *,
    ports: bool = False,
    commit: bool = True,
) -> dict[str, int]:
    """Speichern mit Verlauf und Audit-Eintrag; ohne `commit` speichert der Aufrufer."""
    touch(row, user)
    _flush(db)
    after = device_values(db, row)
    if ports:
        after.update(port_values(db, row.id))
    log(db, user, row, before, after)
    details = {"vorher": audit_values(before), "nachher": audit_values(after)}
    ip = request_ip(request)
    audit(db, user, ip, f"rack_geraet.{action}", "rack_geraet", row.id, details)
    if commit:
        db.commit()
    return {"id": row.id}


def _flush(db: Session) -> None:
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        if "hardware_id" in str(exc.orig):
            raise conflict("Dieses Gerät aus dem IT-Bestand ist hier schon eingetragen.") from None
        raise conflict(NAME_TAKEN) from None


def _device(db: Session, device_id: int) -> RackDevice:
    row = db.get(RackDevice, device_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Dieses Gerät gibt es nicht.")
    return row


def own_device(db: Session, user: CurrentUser, device_id: int) -> tuple[RackDevice, NetAccess]:
    """Gerät zum Ändern: gesperrt und nur, wenn die Person es pflegt."""

    def checked(row: RackDevice | None) -> tuple[RackDevice, NetAccess]:
        if row is None:
            raise HTTPException(status_code=404, detail="Dieses Gerät gibt es nicht.")
        access = rack_access(db, user)
        if not may_care(access, row):
            raise forbidden("Dieses Gerät")
        return row, access

    # Vor und nach dem Warten: Bereich und Freigabe können sich inzwischen geändert haben
    checked(db.get(RackDevice, device_id))
    lock_racks(db)
    return checked(db.get(RackDevice, device_id, with_for_update=True, populate_existing=True))


# --- Anlegen und ändern -----------------------------------------------------------------------


class PlaceIn(BaseModel):
    """Entweder in Höheneinheiten (`unit`) oder seitlich (`edge`)"""

    # Zusammen mit einem Raum wäre offen, was gilt
    model_config = ConfigDict(extra="forbid")

    rack_id: DbId
    # Unterste Höheneinheit
    unit: Annotated[HalfUnits, Field(ge=1)] | None = None
    side: Side = "vorn"
    edge: Edge = ""

    @model_validator(mode="after")
    def one_place(self) -> Self:
        if (self.unit is None) == (self.edge == ""):
            raise ValueError("Bitte eine Höheneinheit oder einen seitlichen Platz angeben.")
        return self


class RoomPlaceIn(BaseModel):
    """Ohne Rack in einem Raum der Standorte"""

    # Zusammen mit einem Rack wäre offen, was gilt
    model_config = ConfigDict(extra="forbid")

    room_id: DbId
    spot: str = Field(default="", max_length=80)

    @field_validator("spot")
    @classmethod
    def clean_spot(cls, value: str) -> str:
        return plain_text(value, 80)


type AnyPlaceIn = PlaceIn | RoomPlaceIn


class DeviceBase(DepartmentIn):
    name: str = Field(min_length=1, max_length=80)
    area_id: DbId | None = None
    # Gemeinsam genutzt, dann ohne Bereich und Abteilung. Fehlt es beim Ändern (vor dem Update
    # geöffnete Seite), bleibt es, wie es ist
    shared: bool | None = None
    hardware_id: DbId | None = None
    # Fehlt sie beim Ändern (vor dem Update geöffnete Seite), bleibt die bisherige
    role_id: DbId | None = None
    # Statt `role_id`: Rolle dieses Namens gleich mit anlegen
    new_role: str | None = Field(default=None, min_length=1, max_length=NAME_MAX)
    serial: str = Field(default="", max_length=80)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        text = plain_text(value, 80)
        if not text:
            raise ValueError("Bitte einen Namen eintragen.")
        return text

    @field_validator("new_role")
    @classmethod
    def clean_new_role(cls, value: str | None) -> str | None:
        return None if value is None else clean_role_name(value)

    @model_validator(mode="after")
    def one_role(self) -> Self:
        if self.new_role is not None and self.role_id is not None:
            raise ValueError("Bitte eine Rolle wählen oder eine neue anlegen.")
        return self

    @model_validator(mode="after")
    def unowned(self) -> Self:
        if self.shared and (self.area_id is not None or self.department_id is not None):
            raise ValueError(NOT_OWNED)
        return self

    @field_validator("serial")
    @classmethod
    def clean_serial(cls, value: str) -> str:
        return plain_text(value, 80)


class InventoryNew(BaseModel):
    """Gleich im IT-Bestand mit anlegen (Hardware-Art von dort)."""

    kind_id: DbId


class DeviceCreate(DeviceBase):
    # Vorlage: Art, Höhe, Tiefe und Anschlüsse kommen von ihr. Genau eins von beiden
    model_id: DbId | None = None
    new_model: ModelIn | None = None
    inventory: InventoryNew | None = None
    place: AnyPlaceIn | None = None
    # Nur ohne Rack in einem Raum: gleich verbinden
    link: LinkIn | None = None

    @model_validator(mode="after")
    def one_source(self) -> Self:
        if (self.model_id is None) == (self.new_model is None):
            raise ValueError("Bitte ein Modell wählen oder ein neues anlegen.")
        if self.inventory is not None and self.hardware_id is not None:
            raise ValueError("Das Gerät ist entweder neu oder schon im IT-Bestand.")
        return self


def link_hardware(db: Session, row: RackDevice, hardware_id: int | None, serial: str) -> None:
    """Verknüpfung zum IT-Bestand; ohne gilt die eigene Seriennummer."""
    if hardware_id is not None and hardware_id != row.hardware_id:
        # Dieselbe Antwort für „gibt es nicht“ und „ist vergeben“: kein Ausfragen des Bestands
        if free_hardware(db, hardware_id) is None:
            raise conflict("Dieses Gerät ist im IT-Bestand nicht frei.")
        if db.scalars(select(RackDevice.id).where(RackDevice.hardware_id == hardware_id)).first():
            raise conflict("Dieses Gerät aus dem IT-Bestand ist hier schon eingetragen.")
    row.hardware_id = hardware_id
    row.serial = "" if hardware_id is not None else serial


def _seat(db: Session, rack: Rack, row: RackDevice, place: PlaceIn) -> None:
    if place.unit is None:
        check_edge(db, rack, row, place.side, place.edge)
    else:
        check_place(db, rack, place.unit, row, place.side)
    row.unit, row.side, row.edge = place.unit, place.side, place.edge


def _put(
    db: Session, user: CurrentUser, ip: str | None, row: RackDevice, place: AnyPlaceIn | None
) -> None:
    """An seinen Platz setzen (oder ausbauen). In fremde Racks und in jeden Raum der Standorte
    darf jedes eigene Gerät."""
    if place is None:
        take_out(row)
        return
    if isinstance(place, RoomPlaceIn):
        if row.kind in RACK_ONLY:
            raise conflict(f"{KINDS[row.kind]} gibt es nur im Rack.")
        # Festhalten, damit ihn niemand gleichzeitig löscht (Gegenstück: locations.py)
        room = db.get(InventoryRoom, place.room_id, with_for_update={"read": True})
        if room is None:
            raise conflict("Diesen Raum gibt es nicht mehr.")
        # Nur den Platz im Raum neu beschrieben: Der Punkt auf dem Grundriss bleibt
        point = (row.point_x, row.point_y) if row.room_id == room.id else (None, None)
        take_out(row)
        row.room_id, row.spot = room.id, place.spot
        row.point_x, row.point_y = point
        sync_hardware_room(db, user, ip, row, room.id, STANDS_FREE)
        return
    rack = db.get(Rack, place.rack_id)
    if rack is None:
        raise conflict("Dieses Rack gibt es nicht mehr.")
    _seat(db, rack, row, place)
    row.rack_id, row.room_id, row.spot = rack.id, None, ""
    sync_hardware_room(db, user, ip, row, rack.room_id, built_in(rack))


def device_of(
    model: RackModel, name: str, area_id: int | None, department_id: int | None
) -> RackDevice:
    """Neues Gerät mit den Angaben seines Modells"""
    return RackDevice(
        name=name,
        kind=model.kind,
        passive=model.passive,
        model=model.name,
        units=model.units,
        half_depth=model.half_depth,
        side="vorn",
        fields={},
        area_id=area_id,
        department_id=department_id,
    )


def add_device(
    db: Session,
    user: CurrentUser,
    ip: str | None,
    row: RackDevice,
    model: RackModel,
    place: AnyPlaceIn | None,
) -> None:
    """Einbauen und eintragen, mit Anschlüssen, Verlauf und Audit, ohne Commit. Rechte prüft und
    `lock_racks` hält der Aufrufer."""
    touch(row, user)
    with db.no_autoflush:
        _put(db, user, ip, row, place)
    db.add(row)
    _flush(db)
    set_groups(db, row.id, [PortGroupIn(**item) for item in model.ports])
    values = device_values(db, row)
    log(db, user, row, None, values)
    details = audit_values(values)
    audit(db, user, ip, "rack_geraet.angelegt", "rack_geraet", row.id, details)


@router.post("/geraete")
def create_device(request: Request, body: DeviceCreate, user: Reader, db: DbDep) -> dict[str, int]:
    maintainer(db, user)
    lock_racks(db)
    access = rack_access(db, user)
    if not body.shared:
        check_area(db, access, body.area_id)
        require_department(db, body.department_id)
    role_id = _role_for(db, request, user, body, None)
    if body.new_model is not None:
        model = new_model(db, user, request_ip(request), body.new_model)
    else:
        found = db.get(RackModel, body.model_id)
        if found is None:
            raise conflict(MODEL_GONE)
        model = found
    row = device_of(model, body.name, body.area_id, body.department_id)
    if body.shared:
        if not can_share(model.kind, model.passive):
            raise invalid(ONLY_PASSIVE)
        share(row)
    row.role_id = role_id
    if body.inventory is not None:
        if not user.has_any_role(Role.INVENTORY_EDITOR):
            raise HTTPException(
                status_code=403, detail="Im IT-Bestand anlegen kann nur, wer ihn bearbeiten darf."
            )
        hardware = new_hardware(
            db,
            request,
            user,
            HardwareCreate(
                kind_id=body.inventory.kind_id,
                model_id=model.inventory_model_id,
                name=model.name,
                hostname=body.name,
                serial=body.serial,
            ),
        )
        row.hardware_id = hardware.id
        row.serial = ""
    else:
        link_hardware(db, row, body.hardware_id, body.serial)
    add_device(db, user, request_ip(request), row, model, body.place)
    if body.link is not None:
        link_device(db, request, user, row, body.link)
    db.commit()
    return {"id": row.id}


def _role_for(
    db: Session, request: Request, user: CurrentUser, body: DeviceBase, row: RackDevice | None
) -> int | None:
    """Gewählte oder neue Rolle; ohne Angabe bleibt beim Ändern die bisherige."""
    if body.new_role is not None:
        area_id = body.area_id
        if area_id is None and (row.shared if body.shared is None and row else body.shared):
            # Die Rolle gehört dem Bereich, der sie anlegt; am gemeinsamen Gerät steht keiner
            area_id = next(iter(rack_access(db, user).choices()), None)
        return new_role(db, request, user, body.new_role, area_id)
    current = row.role_id if row is not None else None
    if "role_id" not in body.model_fields_set:
        return current
    if body.role_id != current:
        check_role(db, body.role_id)
    return body.role_id


class DeviceIn(DeviceBase):
    kind: Kind
    # Nur bei „Sonstiges“; fehlt es (vor dem Update geöffnete Seite), bleibt es
    passive: bool | None = None
    model: str = Field(default="", max_length=120)
    # Gewähltes Modell; geht vor `model`. None: der Text gilt (Datei, vorhandener Name)
    model_id: DbId | None = None
    # Auch die Anschlüsse des gewählten Modells übernehmen
    model_ports: bool = False
    # Prüfwert der gezeigten Vorschau (model_change.py)
    preview: str = Field(default="", max_length=64)
    units: HalfUnits
    half_depth: bool = False

    @field_validator("model")
    @classmethod
    def clean_model(cls, value: str) -> str:
        return plain_text(value, 120)

    @model_validator(mode="after")
    def ports_need_model(self) -> Self:
        if self.model_ports and self.model_id is None:
            raise ValueError("Ohne Modell gibt es keine Anschlüsse zu übernehmen.")
        return self


def _chosen_model(db: Session, model_id: int | None) -> RackModel | None:
    model = db.get(RackModel, model_id) if model_id is not None else None
    if model_id is not None and model is None:
        raise conflict(MODEL_GONE)
    return model


def replace_ports(
    db: Session, request: Request, user: CurrentUser, row: RackDevice, groups: list[PortGroupIn]
) -> None:
    """Neue Anschlüsse; Kabel und Access Points an denen, die wegfallen, werden gelöst."""
    check_unplugged(db, rack_access(db, user), row)
    _check_groups(db, row, groups)

    def cut(port_ids: list[int]) -> None:
        reason = f"Anschlüsse von {row.name} geändert"
        cut_ports(db, user, request_ip(request), port_ids, reason)
        cut_port_lines(db, user, request_ip(request), port_ids, reason)
        release_ports(db, user, request_ip(request), port_ids, reason)

    with links_logged(db, user, [row.id]):
        set_groups(db, row.id, groups, cut)
    clear_vlans(db, row.id, only_power=True)
    # Entschieden: Der Hinweis auf ein geändertes Modell ist erledigt
    row.ports_outdated = False


@router.get("/geraete/{device_id}/modell/{model_id}")
def preview_model(device_id: DbId, model_id: DbId, user: Reader, db: DbDep) -> ModelChangeOut:
    """Was aus den Anschlüssen wird; Kabel und Beschriftungen stehen auch auf der Geräteseite"""
    row, model = _device(db, device_id), db.get(RackModel, model_id)
    if model is None:
        raise HTTPException(status_code=404, detail=MODEL_GONE)
    return model_change(db, row, model)[0]


@router.put("/geraete/{device_id}")
def update_device(
    request: Request, device_id: DbId, body: DeviceIn, user: Reader, db: DbDep
) -> dict[str, int]:
    row, _ = own_device(db, user, device_id)
    if not wanted_shared(body, row):
        require_department(db, body.department_id)
    return change_device(request, device_id, body, user, db)


def wanted_shared(body: DeviceIn, row: RackDevice) -> bool:
    return row.shared if body.shared is None else body.shared


def change_device(
    request: Request, device_id: int, body: DeviceIn, user: CurrentUser, db: Session
) -> dict[str, int]:
    """Auch für den Import: Dort behalten vorhandene Geräte ihre Abteilung, auch keine."""
    row, access = own_device(db, user, device_id)
    shared = wanted_shared(body, row)
    passive = chosen_passive(row, body.kind, body.passive)
    check_owner(
        db, access, row, shared=shared, area_id=body.area_id, kind=body.kind, passive=passive
    )
    if body.kind != row.kind:
        check_unplugged(db, access, row)
    check_department(db, body.department_id)
    model = _chosen_model(db, body.model_id)
    before = device_values(db, row)
    groups = None
    if model is not None and body.model_ports:
        # Vor jeder Änderung: Eine andere Art nimmt schon PoE und VLANs mit
        groups = checked_groups(db, row, model, body.preview)
        before.update(port_values(db, row.id))
    network = any(group.kind in NETWORK for group in groups) if groups is not None else None
    if problem := kind_problem(db, row, body.kind, passive, network):
        raise conflict(problem.text)
    linked = row.hardware_id
    role_id = _role_for(db, request, user, body, row)
    with db.no_autoflush:
        link_hardware(db, row, body.hardware_id, body.serial)
        row.name = body.name
        before.update(change_kind(db, row, body.kind, passive))
        change_model(db, row, model.name if model is not None else body.model)
        row.units = body.units
        row.half_depth = body.half_depth
        if shared:
            share(row)
        else:
            row.shared = False
            row.area_id = body.area_id
            assign_department(row, body.department_id)
        row.role_id = role_id
        if row.rack_id is not None:
            # Größer als vorher oder eine andere Art? Dann muss der Platz noch passen
            rack = db.get_one(Rack, row.rack_id)
            if row.unit is None:
                check_edge(db, rack, row, row.side, row.edge)
            else:
                check_place(db, rack, row.unit, row, row.side)
            if row.hardware_id != linked:
                ip = request_ip(request)
                sync_hardware_room(db, user, ip, row, rack.room_id, built_in(rack))
        elif row.room_id is not None and row.hardware_id != linked:
            sync_hardware_room(db, user, request_ip(request), row, row.room_id, STANDS_FREE)
    if groups is not None:
        _flush(db)
        replace_ports(db, request, user, row, groups)
    return save_device(db, request, user, row, before, ports=body.model_ports)


class MoveIn(BaseModel):
    # None: ausbauen
    place: AnyPlaceIn | None
    # Platz, von dem aus umgesetzt wird (Ziehen, „Rückgängig“): Hat inzwischen jemand anderes das
    # Gerät umgesetzt, bleibt dessen Stand. Ausdrücklich None: Es war nicht eingebaut
    before: AnyPlaceIn | None = None
    # Nur ohne Rack in einem Raum: gleich verbinden. Fehlt es, bleibt, was dort noch hinreicht
    link: LinkIn | None = None


def _sits(row: RackDevice, place: AnyPlaceIn | None) -> bool:
    """Ob das Gerät noch genau dort ist; None: weder in einem Rack noch in einem Raum."""
    if isinstance(place, RoomPlaceIn) or row.room_id is not None:
        return isinstance(place, RoomPlaceIn) and row.room_id == place.room_id
    if place is None or row.rack_id is None:
        return place is None and row.rack_id is None
    return (place.rack_id, place.unit, place.side, place.edge) == (
        row.rack_id,
        row.unit,
        row.side,
        row.edge,
    )


def _room_id(db: Session, seat: RackDevice | AnyPlaceIn | None) -> int | None:
    """Raum eines Geräts oder eines Platzes; None: nicht eingebaut"""
    if seat is None or isinstance(seat, RoomPlaceIn):
        return seat.room_id if seat is not None else None
    if seat.rack_id is not None:
        rack = db.get(Rack, seat.rack_id)
        return rack.room_id if rack is not None else None
    return seat.room_id if isinstance(seat, RackDevice) else None


def relocate(
    db: Session, request: Request, user: CurrentUser, row: RackDevice, place: AnyPlaceIn | None
) -> None:
    """Umsetzen, ohne Commit; was vom neuen Platz aus nicht mehr hinreicht, wird gelöst."""
    # Ohne Rack reicht ein Kabel weiter: Auch der Wechsel dazwischen kann etwas lösen
    if (_room_id(db, place), isinstance(place, PlaceIn)) != (
        _room_id(db, row),
        row.rack_id is not None,
    ):
        check_unplugged(db, rack_access(db, user), row)
    with db.no_autoflush:
        _put(db, user, request_ip(request), row, place)
    _flush(db)
    cut_other_rooms(db, user, request_ip(request), row.id, f"{row.name} umgesetzt")
    cut_far_lines(db, user, request_ip(request), row.id, f"{row.name} umgesetzt")


@router.put("/geraete/{device_id}/platz")
def move_device(
    request: Request, device_id: DbId, body: MoveIn, user: Reader, db: DbDep
) -> dict[str, int]:
    row, access = own_device(db, user, device_id)
    if "before" in body.model_fields_set and not _sits(row, body.before):
        raise conflict(f"{row.name} hat inzwischen jemand umgesetzt. Schau dir den Platz neu an.")
    before = device_values(db, row)
    if body.place is None:
        check_unplugged(db, access, row)
        check_no_run(db, row.id)
        cut_devices(db, user, request_ip(request), [row.id], f"{row.name} ausgebaut")
        cut_device_lines(db, user, request_ip(request), [row.id], f"{row.name} ausgebaut")
        release_devices(db, user, request_ip(request), [row.id], f"{row.name} ausgebaut")
    relocate(db, request, user, row, body.place)
    if body.link is not None:
        link_device(db, request, user, row, body.link)
    return save_device(db, request, user, row, before, "umgebaut" if body.place else "ausgebaut")


class InfoIn(BaseModel):
    firmware: str = Field(default="", max_length=80)
    maintenance_until: date | None = None
    note: str = Field(default="", max_length=4000)
    # Kennung des Felds → Wert
    fields: dict[DbId, Annotated[str, Field(max_length=200)]] = Field(
        default_factory=dict, max_length=100
    )

    @field_validator("firmware")
    @classmethod
    def clean_firmware(cls, value: str) -> str:
        return plain_text(value, 80)

    @field_validator("note")
    @classmethod
    def clean_note(cls, value: str) -> str:
        return _note(value, 4000)


def _field_value(item: RackField, value: str) -> str:
    text = plain_text(value, 200)
    if text and item.type == "datum":
        try:
            return date.fromisoformat(text).isoformat()
        except ValueError:
            raise invalid(f"„{item.name}“ ist kein Datum.") from None
    return text


def _set_care(db: Session, row: RackDevice, body: InfoIn, from_file: bool) -> None:
    """Firmware und Wartung. An passiven Geräten bleibt gespeichert, was von früher da steht; neu
    eintragen lässt sich dort nichts. Eine Datei darf es: Der Export enthält das Gespeicherte, und
    der Netzwerkanschluss einer Steckdosenleiste folgt erst in einer späteren Liste."""
    if not from_file and not device_active(db, row.id):
        if body.firmware not in ("", row.firmware) or body.maintenance_until not in (
            None,
            row.maintenance_until,
        ):
            raise invalid("Passive Geräte haben weder Firmware noch Wartung.")
        return
    if body.firmware != row.firmware:
        row.firmware = body.firmware
        row.firmware_on = now_utc().date() if body.firmware else None
    row.maintenance_until = body.maintenance_until


@router.put("/geraete/{device_id}/infos")
def update_info(
    request: Request, device_id: DbId, body: InfoIn, user: Reader, db: DbDep
) -> dict[str, int]:
    return save_info(request, device_id, body, user, db)


def save_info(
    request: Request,
    device_id: int,
    body: InfoIn,
    user: CurrentUser,
    db: Session,
    *,
    from_file: bool = False,
) -> dict[str, int]:
    row, _ = own_device(db, user, device_id)
    before = device_values(db, row)
    _set_care(db, row, body, from_file)
    known = {item.id: item for item in fields_for(db, row.kind)}
    if unknown := set(body.fields) - set(known):
        raise conflict(f"Ein eigenes Feld gibt es nicht mehr (Nr. {min(unknown)}). Neu laden.")
    row.note = body.note
    values = dict(row.fields)
    for key, value in body.fields.items():
        values[str(key)] = _field_value(known[key], value)
    row.fields = {key: value for key, value in values.items() if value}
    return save_device(db, request, user, row, before)


class PortsIn(BaseModel):
    groups: list[PortGroupIn] = Field(max_length=GROUPS_MAX)


def _check_groups(db: Session, row: RackDevice, groups: list[PortGroupIn]) -> None:
    if problem := loses_ports(db, row, any(group.kind in NETWORK for group in groups)):
        raise conflict(problem.text)


@router.put("/geraete/{device_id}/anschluesse")
def update_ports(
    request: Request, device_id: DbId, body: PortsIn, user: Reader, db: DbDep
) -> dict[str, int]:
    row, _ = own_device(db, user, device_id)
    before = {**device_values(db, row), **port_values(db, row.id)}
    replace_ports(db, request, user, row, body.groups)
    return save_device(db, request, user, row, before, ports=True)


def import_ports(
    db: Session,
    request: Request,
    user: CurrentUser,
    device_id: int,
    groups: list[PortGroupIn] | None,
    labels: dict[str, LabelIn],
    vlans: Callable[[RackDevice], dict[str, PortVlans]] | None = None,
) -> None:
    """Für den Import: neue Gruppen und Beschriftungen eines Geräts in einem Schritt, mit einem
    Eintrag im Verlauf. `labels` nach dem Namen des Anschlusses; `groups` None: bleiben.
    `vlans`: liefert die VLANs nach dem Namen des Anschlusses."""
    row, access = own_device(db, user, device_id)
    before = {**device_values(db, row), **port_values(db, row.id)}
    if groups is not None:
        check_unplugged(db, access, row)
        _check_groups(db, row, groups)
        with links_logged(db, user, [row.id]):
            set_groups(db, row.id, groups)
        row.ports_outdated = False
    ports = {
        port_name(group.prefix, port.number): (port, group)
        for port, group in db.execute(
            select(RackPort, RackPortGroup)
            .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
            .where(RackPortGroup.device_id == row.id)
            .execution_options(populate_existing=True)
        ).all()
    }
    for name, body in labels.items():
        if name not in ports:
            raise conflict(f"Den Anschluss „{name}“ gibt es nicht mehr.")
        _set_label(row, *ports[name], body)
    db.flush()
    if wanted := vlans(row) if vlans is not None else {}:
        used = {key for item in wanted.values() for key in (*item.tagged, item.untagged) if key}
        check_vlans(db, row, used)
        write_vlans(db, {ports[name][0].id: item for name, item in wanted.items()})
    save_device(db, request, user, row, before, ports=True)


class LabelIn(BaseModel):
    label: str = Field(default="", max_length=80)
    # None: PoE bleibt, wie es ist
    poe: power.Role | None = None
    poe_standard: power.Standard = ""

    @field_validator("label")
    @classmethod
    def clean_label(cls, value: str) -> str:
        return plain_text(value, 80)


def _set_label(row: RackDevice, port: RackPort, group: RackPortGroup, body: LabelIn) -> None:
    role, standard = port.poe, port.poe_standard
    if body.poe is not None:
        role, standard = body.poe, body.poe_standard if body.poe else ""
    if role and not power.can_have(group.kind):
        raise invalid("PoE gibt es nur an Netzwerkanschlüssen.")
    if role == power.GIVES and row.kind == PATCH:
        raise invalid(NOT_AT_PATCH)
    port.label, port.poe, port.poe_standard = body.label, role, standard


@router.put("/anschluesse/{port_id}")
def label_port(
    request: Request, port_id: DbId, body: LabelIn, user: Reader, db: DbDep
) -> dict[str, int]:
    """Beschriftung eines Anschlusses, z. B. „Uplink“, und PoE."""
    found = db.scalar(
        select(RackPortGroup.device_id)
        .join(RackPort, RackPort.group_id == RackPortGroup.id)
        .where(RackPort.id == port_id)
    )
    if found is None:
        raise HTTPException(status_code=404, detail="Diesen Anschluss gibt es nicht mehr.")
    row, _ = own_device(db, user, found)
    port = db.get(RackPort, port_id, populate_existing=True)
    if port is None:
        raise HTTPException(status_code=404, detail="Diesen Anschluss gibt es nicht mehr.")
    group = db.get_one(RackPortGroup, port.group_id, populate_existing=True)
    name = port_name(group.prefix, port.number)

    def values() -> dict[str, str]:
        return {
            f"Anschluss {name}": port.label,
            f"PoE an {name}": power.poe_text(port.poe, port.poe_standard),
        }

    before = values()
    _set_label(row, port, group, body)
    after = values()
    if before == after:
        return {"id": port.id}
    touch(row, user)
    log(db, user, row, before, after)
    details = {"geraet": row.name, "vorher": before, "nachher": after}
    ip = request_ip(request)
    audit(db, user, ip, "rack_geraet.beschriftet", "rack_geraet", row.id, details)
    db.commit()
    return {"id": port.id}


@router.delete("/geraete/{device_id}")
def delete_device(request: Request, device_id: DbId, user: Reader, db: DbDep) -> dict[str, bool]:
    """Der Eintrag im IT-Bestand bleibt; hier geht das Gerät mit Anschlüssen und Verlauf."""
    row, access = own_device(db, user, device_id)
    check_unplugged(db, access, row)
    check_no_run(db, row.id)
    cut_devices(db, user, request_ip(request), [row.id], f"{row.name} gelöscht")
    cut_device_lines(db, user, request_ip(request), [row.id], f"{row.name} gelöscht")
    release_devices(db, user, request_ip(request), [row.id], f"{row.name} gelöscht")
    values = audit_values(device_values(db, row))
    audit(db, user, request_ip(request), "rack_geraet.geloescht", "rack_geraet", row.id, values)
    with links_logged(db, user, [row.id]):
        db.delete(row)
    drop_empty_stacks(db, user, request_ip(request))
    db.commit()
    return {"deleted": True}


# --- Excel ------------------------------------------------------------------------------------


class ExportIn(BaseModel):
    # None: alle
    ids: list[DbId] | None = Field(default=None, max_length=MAX_IDS)


@router.post("/geraete/export")
def export_devices(request: Request, body: ExportIn, user: Reader, db: DbDep) -> Response:
    query = select(RackDevice).order_by(func.lower(RackDevice.name))
    if body.ids is not None:
        query = query.where(RackDevice.id.in_(set(body.ids)))
    found = list(db.scalars(query))
    by_id = {row.id: row for row in found}
    view = _hardware_view(db, {row.hardware_id for row in found if row.hardware_id})
    rows: list[list[Cell]] = [
        [
            "Gerät",
            "Art",
            "Aktiv oder passiv",
            "Rolle",
            "Modell",
            "Standort",
            "Raum",
            "Art des Raums",
            "Rack",
            "HE",
            "Seite",
            "Seitlich",
            "Wo im Raum",
            "Höhe in HE",
            "Anschlüsse mit PoE (liefert)",
            "Anschlüsse mit PoE (braucht)",
            "Stack",
            "Nummer im Stack",
            "Master des Stacks",
            "HA-Cluster",
            "Gemeinsam genutzt",
            "Bereich",
            "Zuständig",
            "Seriennummer",
            "Firmware",
            "Wartung bis",
            "Hinweise",
            "Notiz",
        ]
    ]
    labels = labels_for(db, user)
    for item in _devices_out(db, found, labels, {}):
        row = by_id[item.id]
        hardware = view.rows.get(row.hardware_id or 0)
        if hardware and not labels.inventory and view.taken(hardware):
            hardware = None
        place = item.place
        seat = item.place or item.standing
        room = seat.room if seat else None
        rows.append(
            [
                item.name,
                item.kind_text,
                ACTIVITY_TEXT[item.active],
                item.role.name if item.role else None,
                item.model or None,
                room.site if room else None,
                room.name if room else None,
                ROOM_KINDS.get(room.kind) if room else None,
                place.rack if place else None,
                he_number(place.unit) if place and place.unit is not None else None,
                place.side if place else None,
                (place.edge or None) if place else None,
                (item.standing.spot or None) if item.standing else None,
                he_number(item.units),
                item.poe_gives or None,
                item.poe_needs or None,
                item.stack.name if item.stack else None,
                item.stack.number if item.stack else None,
                "ja" if item.stack and item.stack.master else None,
                item.cluster.name if item.cluster else None,
                "ja" if item.shared else None,
                item.area.name if item.area else None,
                responsible_cell(item.responsible),
                (hardware.serial if hardware else row.serial) or None,
                (row.firmware or None) if item.active else None,
                item.maintenance_until,
                " ".join(item.hints) or None,
                row.note or None,
            ]
        )
    ip = request_ip(request)
    details = {"geraete": len(found)}
    audit(db, user, ip, "rack_geraete.exportiert", "rack_geraet", "mehrere", details)
    db.commit()
    return download([Sheet(name="Geräte", rows=rows)], "geraete.xlsx")
