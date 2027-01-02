"""Genutzte Adressen gesammelt übernehmen: eintragen, mit Gerät, soweit bekannt.

Lesen: jedes Recht „Netz“, gezeigt werden nur Netze, die die Person pflegt. Übernommen wird alles
oder nichts; Netz, Gerät und Rechte prüft der Server je Zeile neu. Die Liste im Fenster ist die
Vorschau: Übernommen wird genau, was dort gewählt ist.
"""

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.sessions import CurrentUser
from werkbank.modules.network.areas import access_of
from werkbank.modules.network.device_links import lock_devices, logged
from werkbank.modules.network.ips import _ip, lock_nets, parse_address
from werkbank.modules.network.models import NetHost, NetSubnet
from werkbank.modules.network.subnets import (
    USED_MAX,
    DbId,
    HostDeviceIn,
    HostIn,
    HostKind,
    Reader,
    UsedOut,
    _all_subnets,
    _audit_many,
    _forbidden,
    _link_device,
    _maintainer,
    _states,
    enter_host,
    outside_view,
    used_rows,
)

router = APIRouter(prefix="/api/netz")


class UsedListOut(BaseModel):
    # Höchstens USED_MAX; `total` zählt alle
    rows: list[UsedOut]
    total: int


@router.get("/genutzt")
def list_used(user: Reader, db: DbDep) -> UsedListOut:
    access = access_of(db, user)
    nets = [row for row in _all_subnets(db) if access.may_edit(row.area_id)]
    if not nets:
        return UsedListOut(rows=[], total=0)
    outside = outside_view(db)
    states = _states(db, nets, outside)
    rows = used_rows(db, user, [(net, states[net.id]) for net in nets], outside)
    return UsedListOut(rows=rows[:USED_MAX], total=len(rows))


class TakeIn(BaseModel):
    subnet_id: DbId
    address: str = Field(min_length=1, max_length=60)
    # Schon eingetragen: nur das Gerät kommt dazu, der Name bleibt
    host_id: DbId | None = None
    name: str = Field(default="", max_length=120)
    kind: HostKind = "vergeben"
    device: HostDeviceIn | None = None


class TakeManyIn(BaseModel):
    rows: list[TakeIn] = Field(min_length=1, max_length=USED_MAX)

    @field_validator("rows")
    @classmethod
    def _once(cls, rows: list[TakeIn]) -> list[TakeIn]:
        for row in rows:
            try:
                parse_address(row.address)
            except ValueError as problem:
                raise ValueError(f"{row.address}: {problem}") from problem
        if len({str(parse_address(row.address)) for row in rows}) < len(rows):
            raise ValueError("Eine Adresse steht doppelt in der Auswahl.")
        return rows


class TakenOut(BaseModel):
    count: int
    # davon mit Gerät
    devices: int


def _line(host: NetHost, row: TakeIn, what: str) -> str:
    """Zeile im Audit-Log; Geräte nur mit Nummer und wie im gespeicherten Verlauf benannt"""
    device = ""
    if row.device:
        kind = "Rack-Gerät" if row.device.source == "rack" else "Gerät"
        device = f", {kind} Nr. {row.device.id}"
    return f"{host.id}: {host.address} {host.name} ({what}{device})"


def _take_known(db: Session, user: CurrentUser, net: NetSubnet, row: TakeIn) -> str:
    host = db.get(NetHost, row.host_id, with_for_update=True, populate_existing=True)
    if host is None or host.subnet_id != net.id or host.address != str(parse_address(row.address)):
        raise HTTPException(
            status_code=409, detail=f"{row.address} ist inzwischen nicht mehr eingetragen."
        )
    if host.rack_device_id is not None or host.hardware_id is not None:
        raise HTTPException(
            status_code=409, detail=f"Mit {row.address} ist inzwischen ein Gerät verknüpft."
        )
    if host.kind == "reserviert":
        raise HTTPException(status_code=409, detail=f"{row.address} ist inzwischen reserviert.")
    if row.device is None:
        raise HTTPException(status_code=422, detail=f"Für {row.address} fehlt das Gerät.")
    _link_device(db, user, host, row.device.source, row.device.id)
    return _line(host, row, "nur das Gerät")


def _take_new(db: Session, user: CurrentUser, ip: str | None, net: NetSubnet, row: TakeIn) -> str:
    device = row.device
    try:
        body = HostIn(
            address=row.address,
            name=row.name,
            kind=row.kind,
            rack_device_id=device.id if device and device.source == "rack" else None,
            hardware_id=device.id if device and device.source == "bestand" else None,
        )
    except ValueError as problem:
        raise HTTPException(
            status_code=422, detail=f"Trag für {row.address} einen Namen ein."
        ) from problem
    try:
        host, _ = enter_host(db, user, ip, net, body)
    except HTTPException as problem:
        # Bei vielen Zeilen muss klar sein, welche nicht geht
        raise HTTPException(
            status_code=problem.status_code, detail=f"{row.address}: {problem.detail}"
        ) from problem
    return _line(host, row, "neu")


@router.post("/genutzt")
def take_used(request: Request, body: TakeManyIn, user: Reader, db: DbDep) -> TakenOut:
    _maintainer(db, user)
    lock_nets(db)
    lock_devices(db)
    # Nach dem Warten: Bereiche und Freigaben können sich geändert haben
    access = access_of(db, user)
    wanted = {row.subnet_id for row in body.rows}
    nets = {
        net.id: net
        for net in db.scalars(select(NetSubnet).where(NetSubnet.id.in_(wanted)).with_for_update())
    }
    if len(nets) < len(wanted):
        raise HTTPException(status_code=404, detail="Eines der Netze gibt es nicht mehr.")
    if not all(access.may_edit(net.area_id) for net in nets.values()):
        raise _forbidden()
    ip = _ip(request)
    racks = {row.device.id for row in body.rows if row.device and row.device.source == "rack"}
    lines = []
    with logged(db, user, [], *racks):
        for row in body.rows:
            net = nets[row.subnet_id]
            lines.append(
                _take_new(db, user, ip, net, row)
                if row.host_id is None
                else _take_known(db, user, net, row)
            )
    devices = sum(row.device is not None for row in body.rows)
    details = {"netze": sorted(net.cidr for net in nets.values()), "mit_geraet": devices}
    _audit_many(db, user, ip, "netz_adresse.genutzte_uebernommen", "netz_adresse", details, lines)
    db.commit()
    return TakenOut(count=len(body.rows), devices=devices)
