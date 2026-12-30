"""IP-Adressen eines Geräts zuordnen, ändern und lösen.

Verlangt: das Gerät pflegen und „Netz“ lesen. Wer eine Adresse so zuordnet, darf auch ihren Zweck
eintragen; alles andere an ihr pflegt, wer sie pflegt. Eine Adresse, die schon zu einem anderen
Gerät gehört, lässt sich hier nicht wegnehmen. Neue vergibt hier, wer das Netz pflegt.
"""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.sessions import CurrentUser
from werkbank.modules.network import ips, subnets
from werkbank.modules.network.device_links import (
    PURPOSE_MAX,
    check_port,
    clean_purpose,
    managed_by,
    purpose_of,
)
from werkbank.modules.network.ips import lock_nets
from werkbank.modules.network.models import NetHost, NetIpAddress, NetIpBlock, NetSubnet
from werkbank.modules.network.service import plain_text
from werkbank.modules.network.subnets import Choice, _like
from werkbank.modules.racks.activity import NO_ADDRESS_TEXT, device_active, is_passive
from werkbank.modules.racks.address_view import AddressKind
from werkbank.modules.racks.common import (
    NETZ_ROLES,
    DbId,
    Reader,
    conflict,
    invalid,
    maintainer,
    request_ip,
)
from werkbank.modules.racks.devices import device_values, own_device, save_device
from werkbank.modules.racks.models import KINDS, RackDevice

router = APIRouter(prefix="/api/racks")
Search = Annotated[str, Query(max_length=120)]
CHOICES_MAX = 20


def _check_rights(db: Session, user: CurrentUser) -> None:
    maintainer(db, user)
    if not user.has_any_role(*NETZ_ROLES):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")


# --- Auswahl ----------------------------------------------------------------------------------


class AddressChoice(Choice):
    kind: AddressKind
    purpose: str
    # Gerät, zu dem sie schon gehört; dort erst lösen
    taken: str


@router.get("/auswahl/adressen")
def address_choices(user: Reader, db: DbDep, q: Search = "") -> list[AddressChoice]:
    """Eingetragene interne und öffentliche Adressen nach Adresse, Name oder Dienst"""
    _check_rights(db, user)
    text = plain_text(q, 120)
    if len(text) < 2:
        return []
    pattern = _like(text)
    hosts = db.execute(
        select(NetHost, NetSubnet.cidr, RackDevice.name)
        .join(NetSubnet, NetSubnet.id == NetHost.subnet_id)
        .outerjoin(RackDevice, RackDevice.id == NetHost.rack_device_id)
        .where(
            or_(
                NetHost.address.ilike(pattern, escape="\\"),
                NetHost.name.ilike(pattern, escape="\\"),
            )
        )
        # Eine genau getroffene Adresse steht oben, auch wenn viele so anfangen
        .order_by((NetHost.address == text).desc(), NetHost.name, NetHost.id)
        .limit(CHOICES_MAX)
    ).all()
    public = db.execute(
        select(NetIpAddress, NetIpBlock.cidr, RackDevice.name)
        .join(NetIpBlock, NetIpBlock.id == NetIpAddress.block_id)
        .outerjoin(RackDevice, RackDevice.id == NetIpAddress.rack_device_id)
        .where(
            or_(
                NetIpAddress.address.ilike(pattern, escape="\\"),
                NetIpAddress.service.ilike(pattern, escape="\\"),
            )
        )
        .order_by((NetIpAddress.address == text).desc(), NetIpAddress.id)
        .limit(CHOICES_MAX)
    ).all()
    found: list[tuple[NetHost | NetIpAddress, str, str | None]] = [
        *((row, cidr, name) for row, cidr, name in hosts),
        *((row, cidr, name) for row, cidr, name in public),
    ]
    found.sort(key=lambda entry: entry[0].address != text)
    return [
        AddressChoice(
            id=row.id,
            kind="intern" if isinstance(row, NetHost) else "oeffentlich",
            label=row.address,
            detail=" · ".join(
                part
                for part in (
                    row.name if isinstance(row, NetHost) else row.service,
                    cidr,
                    f"gehört zu {taken}" if taken else "",
                )
                if part
            ),
            purpose=purpose_of(row),
            taken=taken or "",
        )
        for row, cidr, taken in found[:CHOICES_MAX]
    ]


@router.get("/auswahl/geraete")
def device_choices(user: Reader, db: DbDep, q: Search = "") -> list[Choice]:
    """Geräte, denen sich eine Adresse zuordnen lässt; lesen dürfen sie alle mit dem Recht
    „Racks & Kabel“, ändern lässt sich darüber nichts."""
    text = plain_text(q, 120)
    query = select(RackDevice).where(~is_passive())
    if text:
        query = query.where(RackDevice.name.ilike(_like(text), escape="\\"))
    rows = db.scalars(query.order_by(func.lower(RackDevice.name)).limit(CHOICES_MAX))
    return [
        Choice(
            id=row.id,
            label=row.name,
            detail=" · ".join(part for part in (KINDS.get(row.kind, row.kind), row.model) if part),
        )
        for row in rows
    ]


# --- Zuordnen und lösen -----------------------------------------------------------------------


class AddressLink(BaseModel):
    # Freiwillig: Anschluss, an dem sie liegt
    port_id: DbId | None = None
    # None: bleibt; bei öffentlichen steht der Zweck fest an der Adresse
    purpose: str | None = Field(default=None, max_length=PURPOSE_MAX)
    management: bool = False

    @field_validator("purpose")
    @classmethod
    def _purpose(cls, value: str | None) -> str | None:
        return None if value is None else clean_purpose(value)


def _open(
    db: Session, user: CurrentUser, device_id: int, kind: AddressKind, address_id: int
) -> tuple[RackDevice, NetHost | NetIpAddress]:
    """Gerät und Adresse, beide gesperrt; Reihenfolge der Sperren wie in device_links.py"""
    _check_rights(db, user)
    lock_nets(db)
    device, _ = own_device(db, user, device_id)
    row: NetHost | NetIpAddress | None
    if kind == "intern":
        row = db.get(NetHost, address_id, with_for_update=True, populate_existing=True)
    else:
        row = db.get(NetIpAddress, address_id, with_for_update=True, populate_existing=True)
    if row is None:
        raise HTTPException(status_code=404, detail="Diese Adresse ist nicht mehr eingetragen.")
    return device, row


def _values(db: Session, row: NetHost | NetIpAddress) -> dict[str, str]:
    if isinstance(row, NetHost):
        return subnets._host_values(db, row)
    return ips._history_values(db, row)


def _save(
    db: Session,
    request: Request,
    user: CurrentUser,
    device: RackDevice,
    row: NetHost | NetIpAddress,
    before: tuple[dict[str, str], dict[str, str]],
    action: str,
) -> dict[str, int]:
    """Verlauf der Adresse und des Geräts, dazu ein Eintrag im Audit-Log"""
    device_before, row_before = before
    row_after = _values(db, row)
    if row_before != row_after:
        row.updated_by = user.display_name[:200]
        row.updated_by_id = user.user_id
        ips._add_history(db, user, row.address, "geaendert", row_before, row_after)
    if row_before == row_after and device_before == device_values(db, device):
        return {"id": device.id}
    return save_device(db, request, user, device, device_before, action)


class AddressNew(BaseModel):
    subnet_id: DbId
    address: str = Field(min_length=1, max_length=60)
    port_id: DbId | None = None
    purpose: str = Field(default="", max_length=PURPOSE_MAX)
    management: bool = False


@router.post("/geraete/{device_id}/adressen")
def give_address(
    request: Request, device_id: DbId, body: AddressNew, user: Reader, db: DbDep
) -> dict[str, int]:
    """Vergibt eine neue Adresse und ordnet sie dem Gerät zu; sie heißt wie das Gerät"""
    _check_rights(db, user)
    # Sperren wie beim Vergeben im Netz: erst die Netze, dann die Geräte
    subnet = subnets.own_subnet(db, user, body.subnet_id)
    device, _ = own_device(db, user, device_id)
    host = subnets.add_host(
        db,
        user,
        request_ip(request),
        subnet,
        subnets.HostIn(
            address=body.address,
            name=device.name,
            purpose=body.purpose,
            rack_device_id=device.id,
            rack_port_id=body.port_id,
        ),
    )
    if body.management:
        before = device_values(db, device)
        device.host_id = host.id
        db.flush()
        save_device(db, request, user, device, before, "adresse_zugeordnet", commit=False)
    db.commit()
    return {"id": host.id}


@router.put("/geraete/{device_id}/adressen/{kind}/{address_id}")
def link_address(
    request: Request,
    device_id: DbId,
    kind: AddressKind,
    address_id: DbId,
    body: AddressLink,
    user: Reader,
    db: DbDep,
) -> dict[str, int]:
    """Ordnet eine Adresse zu oder ändert Anschluss, Zweck und Verwaltungsadresse"""
    device, row = _open(db, user, device_id, kind, address_id)
    # Was von früher schon daran hängt, lässt sich weiter ändern
    mine = row.rack_device_id == device.id or device.host_id == row.id
    if not mine and not device_active(db, device.id):
        raise invalid(NO_ADDRESS_TEXT)
    if row.rack_device_id not in (None, device.id):
        owner = db.get(RackDevice, row.rack_device_id)
        name = owner.name if owner else "einem anderen Gerät"
        raise conflict(f"{row.address} gehört schon zu {name}. Löse sie zuerst dort.")
    if isinstance(row, NetHost):
        for other in managed_by(db, row):
            if other.id != device.id:
                raise conflict(
                    f"{row.address} ist Verwaltungsadresse von {other.name}. Löse sie zuerst dort."
                )
    check_port(db, device.id, body.port_id)
    before = device_values(db, device), _values(db, row)
    if isinstance(row, NetHost):
        if body.purpose is not None:
            row.purpose = body.purpose
        if body.management:
            device.host_id = row.id
        elif device.host_id == row.id:
            device.host_id = None
    elif body.management:
        raise invalid("Verwaltungsadresse kann nur eine interne Adresse sein.")
    elif body.purpose is not None:
        raise invalid("Den Zweck einer öffentlichen Adresse änderst du unter „Öffentliche IPs“.")
    row.rack_device_id, row.rack_port_id = device.id, body.port_id
    db.flush()
    return _save(db, request, user, device, row, before, "adresse_zugeordnet")


@router.delete("/geraete/{device_id}/adressen/{kind}/{address_id}")
def unlink_address(
    request: Request,
    device_id: DbId,
    kind: AddressKind,
    address_id: DbId,
    user: Reader,
    db: DbDep,
) -> dict[str, int]:
    """Löst die Adresse vom Gerät; eingetragen bleibt sie, auch mit ihrem Zweck"""
    device, row = _open(db, user, device_id, kind, address_id)
    management = isinstance(row, NetHost) and device.host_id == row.id
    if row.rack_device_id != device.id and not management:
        raise HTTPException(status_code=404, detail="Diese Adresse gehört nicht zu dem Gerät.")
    before = device_values(db, device), _values(db, row)
    if management:
        device.host_id = None
    if row.rack_device_id == device.id:
        row.rack_device_id = row.rack_port_id = None
    db.flush()
    return _save(db, request, user, device, row, before, "adresse_geloest")
