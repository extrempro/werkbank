"""„Gefundene Geräte“: Switches und Firewalls aus dem IT-Monitoring gesammelt als Rack-Geräte
anlegen (spec.md 8d).

Sehen und anlegen darf, wer Geräte pflegt und zugleich die FortiGates lesen darf: Namen und
Seriennummern stammen von dort. Angelegt wird alles oder nichts.
"""

from datetime import datetime
from typing import Annotated, Self

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_IDS
from werkbank.core.deps import DbDep
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.inventory.models import InventoryHardware
from werkbank.modules.network.responsible import DepartmentIn, require_department
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.catalog import ModelIn, new_model
from werkbank.modules.racks.common import (
    DbId,
    HalfUnits,
    Reader,
    audit,
    check_area,
    conflict,
    invalid,
    lock_racks,
    maintainer,
    rack_access,
    request_ip,
)
from werkbank.modules.racks.devices import (
    AnyPlaceIn,
    PlaceIn,
    RoomPlaceIn,
    add_device,
    device_of,
    link_hardware,
)
from werkbank.modules.racks.found_devices import (
    NAME_MAX,
    SWITCH,
    Found,
    Kind,
    Socket,
    fits_model,
    found_devices,
    groups_from,
    light_from,
    may_see_found,
    models_by_type,
    port_labels,
    sockets_of,
    suggested_name,
)
from werkbank.modules.racks.models import (
    KINDS,
    PORTS_MAX,
    RackDevice,
    RackModel,
    RackPort,
    RackPortGroup,
)
from werkbank.modules.racks.places import free_hardware
from werkbank.modules.racks.ports import Side, model_summary
from werkbank.modules.racks.vlan_links import link_by_serial
from werkbank.modules.racks.vlan_readings import FRESH_FOR, hold_reading

router = APIRouter(prefix="/api/racks/gefunden")
# So viele auf einmal; mehr passen auch nicht in ein Rack
DEVICES_MAX = 60
Serial = Annotated[str, Field(min_length=1, max_length=80)]
Type = tuple[Kind, str]


def _with_fortigate(user: Reader, db: DbDep) -> CurrentUser:
    maintainer(db, user)
    if not may_see_found(user):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")
    return user


Finder = Annotated[CurrentUser, Depends(_with_fortigate)]


# --- Lesen ------------------------------------------------------------------------------------


class KnownOut(BaseModel):
    id: int
    name: str


class FoundOut(BaseModel):
    serial: str
    name: str
    kind: Kind
    kind_text: str
    # Je Modell gleich: Anfang der Seriennummer bzw. das gemeldete Modell
    type: str
    # FortiGate, die den Switch verwaltet, bzw. der Cluster einer Firewall
    gate: str
    read_at: datetime | None
    # Seit über einem Tag nicht mehr gelesen
    old: bool
    # Rack-Gerät, das wahrscheinlich schon dieses ist; dann nicht noch einmal anlegen
    known: KnownOut | None


class TypeOut(BaseModel):
    kind: Kind
    key: str
    # Modell, das vorhandene Geräte dieses Typs haben
    model_id: int | None
    # Für ein neues Modell: Name, Buchsen insgesamt und davon LWL, soweit gemeldet
    name: str
    ports: int
    light: int
    ports_text: str


class FoundListOut(BaseModel):
    devices: list[FoundOut]
    types: list[TypeOut]


def _sockets_by_type(db: Session, rows: list[Found]) -> dict[Type, list[Socket]]:
    """Je Typ die Buchsen des Geräts, das die meisten meldet"""
    out: dict[Type, list[Socket]] = {}
    for row in rows:
        key = row.kind, row.type
        found = sockets_of(db, row)
        if not fits_model(found):
            found = []
        if len(found) >= len(out.get(key, [])):
            out[key] = found
    return out


def _rows_out(rows: list[Found]) -> list[FoundOut]:
    now = now_utc()
    return [
        FoundOut(
            serial=row.serial,
            name=row.name,
            kind=row.kind,
            kind_text=KINDS[row.kind],
            type=row.type,
            gate=row.gate,
            read_at=row.read_at,
            old=row.read_at is None or now - row.read_at > FRESH_FOR,
            known=KnownOut(id=row.known.id, name=row.known.name) if row.known else None,
        )
        for row in rows
    ]


@router.get("")
def read_found(user: Finder, db: DbDep) -> FoundListOut:
    rows = found_devices(db)
    models = models_by_type(db)
    return FoundListOut(
        devices=_rows_out(rows),
        types=[
            TypeOut(
                kind=kind,
                key=key,
                model_id=models[kind, key].id if (kind, key) in models else None,
                name=suggested_name(kind, key),
                ports=len(found),
                light=sum(row.light for row in found),
                ports_text=model_summary([item.model_dump() for item in groups_from(found)]),
            )
            for (kind, key), found in sorted(_sockets_by_type(db, rows).items())
        ],
    )


class ExportIn(BaseModel):
    # None: alle
    serials: list[Serial] | None = Field(default=None, max_length=MAX_IDS)


@router.post("/export")
def export_found(request: Request, body: ExportIn, user: Finder, db: DbDep) -> Response:
    wanted = None if body.serials is None else set(body.serials)
    found = [row for row in _rows_out(found_devices(db)) if wanted is None or row.serial in wanted]
    rows: list[list[Cell]] = [
        ["Gerät", "Art", "Seriennummer", "Typ", "FortiGate", "Vermutlich schon"]
    ]
    rows += [
        [
            row.name,
            row.kind_text,
            row.serial,
            row.type,
            row.gate or None,
            row.known.name if row.known else None,
        ]
        for row in found
    ]
    ip = request_ip(request)
    details = {"geraete": len(found)}
    audit(db, user, ip, "rack_gefunden.exportiert", "rack_geraet", "mehrere", details)
    db.commit()
    return download([Sheet(name="Gefundene Geräte", rows=rows)], "gefundene-geraete.xlsx")


# --- Anlegen ----------------------------------------------------------------------------------


class NewModelIn(BaseModel):
    """Neues Modell aus den gelesenen Buchsen"""

    name: str = Field(min_length=1, max_length=80)
    units: HalfUnits = 1
    # Wie viele der Buchsen für LWL sind
    light: int = Field(default=0, ge=0, le=PORTS_MAX * 2)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        text = plain_text(value, 80)
        if not text:
            raise ValueError("Bitte dem Modell einen Namen geben.")
        return text


class TypeIn(BaseModel):
    kind: Kind
    key: str = Field(min_length=1, max_length=NAME_MAX)
    model_id: DbId | None = None
    new_model: NewModelIn | None = None

    @model_validator(mode="after")
    def one_source(self) -> Self:
        if (self.model_id is None) == (self.new_model is None):
            raise ValueError("Bitte je Typ ein Modell wählen oder ein neues anlegen.")
        return self


class ItemIn(BaseModel):
    serial: Serial
    name: str = Field(min_length=1, max_length=NAME_MAX)
    # Unterste Höheneinheit; nur mit Rack
    unit: Annotated[HalfUnits, Field(ge=1)] | None = None

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        text = plain_text(value, NAME_MAX)
        if not text:
            raise ValueError("Bitte jedem Gerät einen Namen geben.")
        return text


class CreateIn(DepartmentIn):
    area_id: DbId | None = None
    # Beides None: noch nicht einbauen
    rack_id: DbId | None = None
    # Ohne Rack in diesem Raum
    room_id: DbId | None = None
    side: Side = "vorn"
    types: list[TypeIn] = Field(min_length=1, max_length=DEVICES_MAX)
    devices: list[ItemIn] = Field(min_length=1, max_length=DEVICES_MAX)

    @model_validator(mode="after")
    def complete(self) -> Self:
        if len({(row.kind, row.key) for row in self.types}) != len(self.types):
            raise ValueError("Jeder Typ darf nur einmal vorkommen.")
        if len({row.serial for row in self.devices}) != len(self.devices):
            raise ValueError("Jedes Gerät darf nur einmal vorkommen.")
        if len({row.name.lower() for row in self.devices}) != len(self.devices):
            raise ValueError("Zwei Geräte haben denselben Namen.")
        if any((row.unit is None) != (self.rack_id is None) for row in self.devices):
            raise ValueError("Mit Rack braucht jedes Gerät eine Höheneinheit.")
        if self.rack_id is not None and self.room_id is not None:
            raise ValueError("Bitte entweder ein Rack oder einen Raum wählen.")
        return self


class CreatedOut(BaseModel):
    ids: list[int]


def _wanted(db: Session, body: CreateIn, rows: list[Found]) -> list[tuple[ItemIn, Found]]:
    """Die gewählten Geräte, wenn es sie noch gibt und sie noch niemand angelegt hat"""
    found = {row.serial: row for row in rows}
    out = []
    for item in body.devices:
        row = found.get(item.serial)
        # Gehalten bis zum Commit: Sonst räumt den Switch ein Abruf der FortiGate gerade weg
        if row is None or (row.reading_id is not None and not hold_reading(db, row.reading_id)):
            raise conflict(
                f"„{item.name}“ ist inzwischen angelegt oder wird nicht mehr gemeldet. "
                "Bitte neu laden."
            )
        if row.known is not None:
            raise conflict(f"„{item.name}“ gibt es wahrscheinlich schon als „{row.known.name}“.")
        out.append((item, row))
    names = [item.name.lower() for item in body.devices]
    taken = db.scalars(select(RackDevice.name).where(func.lower(RackDevice.name).in_(names)))
    if name := taken.first():
        raise conflict(f"Ein Gerät mit dem Namen „{name}“ gibt es schon. Nimm einen anderen.")
    return out


def _models(
    db: Session, user: CurrentUser, ip: str | None, body: CreateIn, types: dict[Type, list[Socket]]
) -> dict[Type, RackModel]:
    given = {(row.kind, row.key): row for row in body.types}
    if set(given) != set(types):
        raise invalid("Bitte für jeden Typ ein Modell wählen.")
    out = {}
    for (kind, key), choice in given.items():
        if choice.new_model is None:
            model = db.get(RackModel, choice.model_id)
            if model is None:
                raise conflict("Dieses Modell gibt es nicht mehr.")
            if model.kind != kind:
                raise invalid(f"„{model.name}“ ist ein Modell für eine andere Art.")
            out[kind, key] = model
            continue
        rows, new = types[kind, key], choice.new_model
        # Eine FortiGate nennt ihre Steckplätze selbst
        light = new.light if kind == SWITCH else sum(row.light for row in rows)
        if light > len(rows):
            raise invalid(f"{key} hat nur {len(rows)} Anschlüsse.")
        ports = groups_from(light_from(rows, light))
        wanted = ModelIn(name=new.name, kind=kind, units=new.units, ports=ports)
        out[kind, key] = new_model(db, user, ip, wanted)
    return out


def _hardware(db: Session, serial: str) -> int | None:
    """Dasselbe Gerät im IT-Bestand, wenn es dort genau einmal steht und frei ist"""
    plain = func.upper(func.regexp_replace(InventoryHardware.serial, r"\s", "", "g"))
    ids = db.scalars(select(InventoryHardware.id).where(plain == serial).limit(2)).all()
    row = free_hardware(db, ids[0]) if len(ids) == 1 else None
    return row.id if row is not None else None


def _label_ports(db: Session, device_id: int, rows: list[Socket]) -> None:
    ports = {
        port.id: (port, group)
        for port, group in db.execute(
            select(RackPort, RackPortGroup)
            .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
            .where(RackPortGroup.device_id == device_id)
            .order_by(RackPortGroup.sort, RackPortGroup.id, RackPort.number)
        ).all()
    }
    own = [(key, group.kind, group.prefix, port.number) for key, (port, group) in ports.items()]
    for key, name in port_labels(rows, own).items():
        ports[key][0].label = name


@router.post("")
def create_found(request: Request, body: CreateIn, user: Finder, db: DbDep) -> CreatedOut:
    ip = request_ip(request)
    lock_racks(db)
    check_area(db, rack_access(db, user), body.area_id)
    require_department(db, body.department_id)
    rows = found_devices(db)
    wanted = _wanted(db, body, rows)
    # Aus allen dieses Typs wie in der Liste: Sonst entstünde ein anderes Modell als gezeigt
    chosen = {(row.kind, row.type) for _, row in wanted}
    sockets = _sockets_by_type(db, [row for row in rows if (row.kind, row.type) in chosen])
    models = _models(db, user, ip, body, sockets)
    fresh = {(row.kind, row.key) for row in body.types if row.new_model is not None}
    ids = []
    for item, found in wanted:
        model = models[found.kind, found.type]
        row = device_of(model, item.name, body.area_id, body.department_id)
        link_hardware(db, row, _hardware(db, found.key), found.serial)
        place: AnyPlaceIn | None = None
        if body.rack_id is not None:
            place = PlaceIn(rack_id=body.rack_id, unit=item.unit, side=body.side)
        elif body.room_id is not None:
            place = RoomPlaceIn(room_id=body.room_id)
        try:
            add_device(db, user, ip, row, model, place)
        except HTTPException as problem:
            raise HTTPException(problem.status_code, f"{item.name}: {problem.detail}") from None
        # Bei einer Firewall nur am Modell aus ihren Buchsen: An einem anderen ist die Reihenfolge
        # nicht bekannt
        if found.kind == SWITCH or (found.kind, found.type) in fresh:
            _label_ports(db, row.id, sockets_of(db, found))
        ids.append(row.id)
    db.flush()
    # Damit VLANs und Nachbarn gleich da sind und nicht erst beim nächsten Abgleich
    link_by_serial(db)
    db.commit()
    return CreatedOut(ids=ids)
