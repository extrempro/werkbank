"""Adressen an Rack-Geräten: welche einem Gerät gehören, an welchem Anschluss und wofür.

Zuordnen kann beide Seiten: am Gerät, wer das Gerät pflegt und „Netz“ lesen darf
(racks/addresses.py), an der Adresse, wer die Adresse pflegt und „Racks & Kabel“ lesen darf.
Vom Gerät aus lässt sich eine Adresse keinem anderen Gerät wegnehmen. DNS-Namen stehen nie hier,
sie kommen immer aus den Zonen.
"""

import ipaddress
from collections import defaultdict
from collections.abc import Collection, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field

from fastapi import HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from werkbank.core.bulk import MAX_DB_ID
from werkbank.core.locks import WAIT_SECONDS
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.network.models import PURPOSE_TEXT, NetHost, NetIpAddress
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.activity import NO_ADDRESS_TEXT, POWER, device_active
from werkbank.modules.racks.models import RackDevice, RackPort, RackPortGroup

RACK_ROLES = (Role.RACKS_READER, Role.RACKS_EDITOR, Role.RACKS_ADMIN)
PURPOSE_MAX = 60
PURPOSES_MAX = 200
# Name im Verlauf eines Geräts; sehen darf ihn nur, wer „Netz“ lesen darf
HISTORY_FIELD = "IP-Adressen"
# Name im Verlauf einer Adresse
# Steht so in gespeicherten Verläufen und entscheidet, was ohne „Racks & Kabel“ verborgen bleibt:
# nicht umbenennen, angezeigt wird LINK_LABEL
LINK_FIELD = "Rack-Gerät"
LINK_LABEL = "Infrastruktur-Gerät"
# Gerät aus dem IT-Bestand im Verlauf; steuert ebenso, was ohne das Recht verborgen bleibt
HARDWARE_FIELD = "Gerät"


class LinkIn(BaseModel):
    """Teil der Eingabe einer Adresse; ohne Recht „Racks & Kabel“ bleibt die Zuordnung"""

    rack_device_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    rack_port_id: int | None = Field(default=None, ge=1, le=MAX_DB_ID)
    # Gerät, das beim Öffnen der Maske an der Adresse stand: Hat sie inzwischen jemand am Gerät
    # zugeordnet, bleibt dessen Stand. Fehlt die Angabe, wird nicht verglichen.
    rack_device_before: int | None = Field(default=None, ge=1, le=MAX_DB_ID)


class DeviceRef(BaseModel):
    id: int
    name: str
    port_id: int | None
    port: str
    # Verwaltungsadresse des Geräts
    management: bool


def lock_devices(db: Session, wait_seconds: int = WAIT_SECONDS) -> None:
    """Zusätzlich zu `lock_nets`, immer danach und bevor Adressen gesperrt werden: Sonst warten
    das Ändern einer Adresse und das Löschen ihres Geräts aufeinander."""
    from werkbank.modules.racks.common import lock_racks

    lock_racks(db, wait_seconds)


def clean_purpose(value: str) -> str:
    return plain_text(value, PURPOSE_MAX)


def may_read_racks(user: CurrentUser) -> bool:
    return bool(user.has_any_role(*RACK_ROLES))


def port_names(db: Session, ids: Collection[int]) -> dict[int, str]:
    # Racks & Kabel baut auf diesem Bereich auf, darum erst hier
    from werkbank.modules.racks.ports import port_name

    rows = db.execute(
        select(RackPort.id, RackPortGroup.prefix, RackPort.number)
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .where(RackPort.id.in_(ids))
    ).all()
    return {port_id: port_name(prefix, number) for port_id, prefix, number in rows}


def device_refs(
    db: Session, user: CurrentUser, rows: Collection[NetHost | NetIpAddress]
) -> dict[int, DeviceRef]:
    """Kennung der Adresse → Gerät; leer ohne Recht „Racks & Kabel“"""
    linked = [row for row in rows if row.rack_device_id is not None]
    if not linked or not may_read_racks(user):
        return {}
    devices = {
        device_id: (name, host_id)
        for device_id, name, host_id in db.execute(
            select(RackDevice.id, RackDevice.name, RackDevice.host_id).where(
                RackDevice.id.in_({row.rack_device_id for row in linked})
            )
        ).all()
    }
    ports = port_names(db, {row.rack_port_id for row in linked if row.rack_port_id is not None})
    out = {}
    for row in linked:
        device_id = row.rack_device_id
        if device_id is None or device_id not in devices:
            continue
        name, host_id = devices[device_id]
        out[row.id] = DeviceRef(
            id=device_id,
            name=name,
            port_id=row.rack_port_id,
            port=ports.get(row.rack_port_id or 0, ""),
            management=isinstance(row, NetHost) and host_id == row.id,
        )
    return out


def check_port(db: Session, device_id: int, port_id: int | None) -> None:
    if port_id is None:
        return
    found = db.execute(
        select(RackPortGroup.device_id, RackPortGroup.kind)
        .join(RackPort, RackPort.group_id == RackPortGroup.id)
        .where(RackPort.id == port_id)
    ).first()
    if found is None or found.device_id != device_id:
        raise HTTPException(status_code=422, detail="Diesen Anschluss hat das Gerät nicht.")
    if found.kind == POWER:
        raise HTTPException(status_code=422, detail="An einem Stromanschluss liegt keine Adresse.")


def set_link(db: Session, user: CurrentUser, row: NetHost | NetIpAddress, body: LinkIn) -> None:
    """Zuordnung von der Adresse aus, die der Aufrufer schon pflegen darf"""
    wanted = (body.rack_device_id, body.rack_port_id)
    current = (row.rack_device_id, row.rack_port_id)
    if not may_read_racks(user):
        # Ohne das Recht nimmt der Server keine Angabe an, die Zuordnung bleibt stehen
        if wanted != (None, None):
            raise HTTPException(
                status_code=403,
                detail="Ein Infrastruktur-Gerät wählen kann nur, wer „Racks & Kabel“ lesen darf.",
            )
        return
    if wanted == current:
        return
    if (
        "rack_device_before" in body.model_fields_set
        and body.rack_device_before != row.rack_device_id
    ):
        raise HTTPException(
            status_code=409,
            detail="Das Infrastruktur-Gerät dieser Adresse hat inzwischen jemand geändert. "
            "Neu laden.",
        )
    device_id, port_id = wanted
    if device_id is None:
        if port_id is not None:
            raise HTTPException(status_code=422, detail="Zum Anschluss fehlt das Gerät.")
    else:
        if db.scalar(select(RackDevice.id).where(RackDevice.id == device_id)) is None:
            raise HTTPException(status_code=422, detail="Dieses Infrastruktur-Gerät gibt es nicht.")
        if device_id != row.rack_device_id and not device_active(db, device_id):
            raise HTTPException(status_code=422, detail=NO_ADDRESS_TEXT)
        check_port(db, device_id, port_id)
    if row.rack_device_id != device_id:
        release_management(db, row, device_id if row.rack_device_id is None else None)
    row.rack_device_id, row.rack_port_id = device_id, port_id


def release_management(db: Session, row: NetHost | NetIpAddress, keep: int | None) -> None:
    """Gehört die Adresse nicht mehr zum Gerät, ist sie auch nicht mehr seine Verwaltungsadresse.
    Bis 0.338 konnten mehrere Geräte dieselbe nennen; `keep` behält sie."""
    if not isinstance(row, NetHost) or row.id is None:
        return
    for device in managed_by(db, row):
        if device.id != keep:
            device.host_id = None


def managed_by(db: Session, host: NetHost) -> list[RackDevice]:
    return list(
        db.scalars(
            select(RackDevice)
            .where(RackDevice.host_id == host.id)
            .order_by(RackDevice.id)
            .with_for_update()
        )
    )


def link_text(db: Session, row: NetHost | NetIpAddress) -> str:
    """Für den Verlauf der Adresse: Den Namen des Geräts sieht nur, wer „Racks & Kabel“ liest"""
    if row.rack_device_id is None:
        return ""
    port = port_names(db, {row.rack_port_id}).get(row.rack_port_id) if row.rack_port_id else None
    return f"Rack-Gerät Nr. {row.rack_device_id}" + (f", Anschluss {port}" if port else "")


# --- Adressen eines Geräts --------------------------------------------------------------------


def _sort_key(row: NetHost | NetIpAddress) -> tuple[int, int]:
    address = ipaddress.ip_address(row.address)
    return address.version, int(address)


@dataclass
class Addresses:
    """Adressen eines Geräts, sortiert; `management` ist die Kennung der Verwaltungsadresse"""

    hosts: list[NetHost] = field(default_factory=list)
    public: list[NetIpAddress] = field(default_factory=list)
    management: int | None = None


def addresses_of(db: Session, device: RackDevice, *, inventory: bool = False) -> Addresses:
    """Zugeordnete Adressen samt Verwaltungsadresse. Mit `inventory` auch die, die nur über
    dasselbe Gerät im IT-Bestand verknüpft sind."""
    own = or_(NetHost.rack_device_id == device.id, NetHost.id == device.host_id)
    if inventory and device.hardware_id is not None:
        # Ausdrücklich einem anderen Rack-Gerät zugeordnet zählt mehr als der IT-Bestand
        own = or_(
            own,
            (NetHost.hardware_id == device.hardware_id) & NetHost.rack_device_id.is_(None),
        )
    return Addresses(
        hosts=sorted(db.scalars(select(NetHost).where(own)), key=_sort_key),
        public=sorted(
            db.scalars(select(NetIpAddress).where(NetIpAddress.rack_device_id == device.id)),
            key=_sort_key,
        ),
        management=device.host_id,
    )


def purpose_of(row: NetHost | NetIpAddress) -> str:
    if isinstance(row, NetHost):
        return row.purpose
    return PURPOSE_TEXT.get(row.purpose, row.purpose)


def addresses_text(db: Session, device: RackDevice) -> str:
    """Für den Verlauf eines Geräts, z. B. „10.0.0.10 (Verwaltungsadresse, Anschluss 1)“"""
    found = addresses_of(db, device)
    rows: list[NetHost | NetIpAddress] = [*found.hosts, *found.public]
    ports = port_names(db, {row.rack_port_id for row in rows if row.rack_port_id is not None})
    out = []
    for row in rows:
        port = ports.get(row.rack_port_id or 0) if row.rack_device_id == device.id else None
        notes = [
            "Verwaltungsadresse" if isinstance(row, NetHost) and row.id == found.management else "",
            f"Anschluss {port}" if port else "",
        ]
        text = ", ".join(note for note in notes if note)
        out.append(f"{row.address} ({text})" if text else row.address)
    return ", ".join(out)


@contextmanager
def logged(
    db: Session, user: CurrentUser, rows: Collection[NetHost | NetIpAddress], *wanted: int | None
) -> Iterator[None]:
    """Ändert sich hierin, welche Adressen ein Gerät hat, steht das auch in dessen Verlauf.
    `wanted`: Geräte, die neu dazukommen können."""
    from werkbank.modules.racks.common import log

    ids = {device_id for device_id in wanted if device_id is not None}
    ids |= {row.rack_device_id for row in rows if row.rack_device_id is not None}
    host_ids = {row.id for row in rows if isinstance(row, NetHost)}
    devices = (
        list(
            db.scalars(
                select(RackDevice)
                .where(or_(RackDevice.id.in_(ids), RackDevice.host_id.in_(host_ids)))
                .order_by(RackDevice.id)
            )
        )
        if ids or host_ids
        else []
    )
    before = {device.id: addresses_text(db, device) for device in devices}
    yield
    db.flush()
    for device in devices:
        db.refresh(device, ["host_id"])
        after = addresses_text(db, device)
        log(db, user, device, {HISTORY_FIELD: before[device.id]}, {HISTORY_FIELD: after})


@contextmanager
def links_logged(db: Session, user: CurrentUser, device_ids: Collection[int]) -> Iterator[None]:
    """Fallen hierin Geräte oder Anschlüsse weg, löst die Datenbank die Adressen daran; das steht
    dann auch im Verlauf jeder Adresse."""
    from werkbank.modules.network.ips import _add_history

    rows: list[NetHost | NetIpAddress] = [
        *db.scalars(select(NetHost).where(NetHost.rack_device_id.in_(device_ids))),
        *db.scalars(select(NetIpAddress).where(NetIpAddress.rack_device_id.in_(device_ids))),
    ]
    before = [link_text(db, row) for row in rows]
    yield
    db.flush()
    for row, old in zip(rows, before, strict=True):
        db.refresh(row, ["rack_device_id", "rack_port_id"])
        new = link_text(db, row)
        _add_history(db, user, row.address, "geaendert", {LINK_FIELD: old}, {LINK_FIELD: new})


def has_addresses(db: Session, device: RackDevice) -> bool:
    found = addresses_of(db, device)
    return bool(found.hosts or found.public)


def known_purposes(db: Session) -> list[str]:
    """Schon verwendete Zwecke, häufige zuerst; gleiche in anderer Schreibweise nur einmal"""
    counts: dict[str, int] = defaultdict(int)
    names: dict[str, str] = {}
    for text, count in db.execute(
        select(NetHost.purpose, func.count())
        .where(NetHost.purpose != "")
        .group_by(NetHost.purpose)
        .order_by(func.count().desc(), NetHost.purpose)
    ).all():
        counts[text.casefold()] += count
        names.setdefault(text.casefold(), text)
    ordered = sorted(counts, key=lambda key: (-counts[key], key))
    return [names[key] for key in ordered[:PURPOSES_MAX]]
