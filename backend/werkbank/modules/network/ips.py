"""IT-Bestand, Netz: öffentliche IP-Adressen.

Blöcke vom Provider und je Adresse Zweck und Dienst. Das DNS wird aus den Zonen der Werkbank
dazugelesen (A, AAAA, CNAME, PTR), nicht gepflegt. Daraus entstehen Hinweise (frei eingetragen,
aber das DNS zeigt hierher; Reverse-Eintrag fehlt oder passt nicht) und die Liste der Einträge
öffentlicher Zonen, die auf Adressen außerhalb der eigenen Blöcke zeigen.

Lesen: Netz.Reader oder Netz.Editor. Ändern: Netz.Editor.
"""

import ipaddress
import uuid
from bisect import bisect_right
from dataclasses import dataclass, field
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import ARRAY, Integer, any_, cast, delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.admin_settings import client_ip
from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep, require_roles
from werkbank.core.locks import WAIT_SECONDS, advisory_lock
from werkbank.core.people import oid_of, user_oids
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.budget.models import BudgetContract
from werkbank.modules.inventory.departments import DepartmentRef, department_refs
from werkbank.modules.network.behind import INVENTORY_ROLES, BehindOut, behind_public, device_cells
from werkbank.modules.network.device_links import (
    HARDWARE_FIELD,
    LINK_FIELD,
    LINK_LABEL,
    DeviceRef,
    LinkIn,
    device_refs,
    link_text,
    lock_devices,
    logged,
    may_read_racks,
    set_link,
)
from werkbank.modules.network.models import (
    KIND_PUBLIC,
    PURPOSE_TEXT,
    PURPOSES,
    NetIpAddress,
    NetIpBlock,
    NetIpExternal,
    NetIpHistory,
    NetParent,
    NetRecord,
    NetSubnet,
    NetZone,
)
from werkbank.modules.network.responsible import (
    DepartmentBulk,
    DepartmentIn,
    Ref,
    apply_departments,
    check_department,
    department_plan,
    require_department,
    wanted_department,
)
from werkbank.modules.network.service import address_from_reverse, fqdn_of, plain_text
from werkbank.modules.network.sites import SiteRef, check_site, site_refs

router = APIRouter(prefix="/api/netz")
MODULE = "netz"
READ_ROLES = (Role.NETZ_READER, Role.NETZ_EDITOR)
BUDGET_ROLES = (Role.BUDGET_READER, Role.BUDGET_EDITOR, Role.BUDGET_MANAGER)
ID_MAX = 2_147_483_647
# Läuft auch im Hintergrund und darf dort länger auf seine Reihe warten
BULK_WAIT_SECONDS = 30
# Kacheln im Browser nur bis zu dieser Größe; größere Blöcke als Liste
TILES_MAX = 256

Reader = Annotated[CurrentUser, Depends(require_roles(*READ_ROLES))]
Editor = Annotated[CurrentUser, Depends(require_roles(Role.NETZ_EDITOR))]
ItemId = Annotated[int, Field(ge=1, le=ID_MAX)]

Network = ipaddress.IPv4Network | ipaddress.IPv6Network
Address = ipaddress.IPv4Address | ipaddress.IPv6Address


def _ip(request: Request) -> str | None:
    return client_ip(request)


def _one_line(value: str, limit: int) -> str:
    return plain_text(value, limit)


def _note(value: str, limit: int) -> str:
    return "".join(char for char in value if char == "\n" or char.isprintable())[:limit]


# --- Adressen und Netze prüfen ----------------------------------------------------------------


def parse_block(value: str, noun: str = "Der Block", largest_v6: int = 16) -> Network:
    """Netz eines Blocks, internen oder übergeordneten Netzes; Fehler als 422."""
    text = value.strip()
    if "/" not in text or "%" in text or len(text) > 50:
        raise HTTPException(status_code=422, detail="Bitte ein Netz mit Präfix eintragen.")
    try:
        network = ipaddress.ip_network(text, strict=True)
    except ValueError:
        raise HTTPException(
            status_code=422,
            detail="Das ist kein gültiges Netz (Adresse muss am Anfang des Netzes liegen).",
        ) from None
    first = network.network_address
    if first.is_loopback or first.is_link_local or first.is_multicast or first.is_unspecified:
        raise HTTPException(status_code=422, detail="Dieses Netz ist hier nicht erlaubt.")
    if isinstance(network, ipaddress.IPv6Network) and network.network_address.ipv4_mapped:
        raise HTTPException(status_code=422, detail="Dieses Netz ist hier nicht erlaubt.")
    if network.prefixlen < (8 if network.version == 4 else largest_v6):
        raise HTTPException(status_code=422, detail=f"{noun} ist zu groß.")
    return network


def parse_address(value: str) -> Address:
    text = value.strip()
    if "%" in text or len(text) > 45:
        raise HTTPException(status_code=422, detail="Bitte eine IP-Adresse eintragen.")
    try:
        address = ipaddress.ip_address(text)
    except ValueError:
        raise HTTPException(status_code=422, detail="Bitte eine IP-Adresse eintragen.") from None
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped is not None:
        raise HTTPException(status_code=422, detail="Bitte die IPv4-Adresse direkt eintragen.")
    return address


def usable(network: Network) -> int:
    """Nutzbare Adressen: bei IPv4 ohne Netz- und Broadcast-Adresse (außer /31 und /32)."""
    if network.version == 4 and network.prefixlen < 31:
        return network.num_addresses - 2
    return network.num_addresses


def reserved_text(network: Network, address: Address) -> str | None:
    """„Netz“ oder „Broadcast“ für die Randadressen eines IPv4-Blocks."""
    if network.version != 4 or network.prefixlen >= 31:
        return None
    if address == network.network_address:
        return "Netz"
    if address == network.broadcast_address:
        return "Broadcast"
    return None


def reverse_name(address: Address) -> str:
    return address.reverse_pointer.lower()


def _sort_key(value: str) -> tuple[int, int]:
    address = ipaddress.ip_address(value)
    return (address.version, int(address))


# --- DNS aus den Zonen ------------------------------------------------------------------------


@dataclass
class DnsView:
    # Adresse → Namen mit A bzw. AAAA (aktive Einträge öffentlicher Zonen)
    names: dict[str, list[str]] = field(default_factory=dict)
    # Adresse → Namen, die per CNAME auf einen dieser Namen zeigen
    via_cname: dict[str, list[str]] = field(default_factory=dict)
    # Adresse → Ziele der PTR-Einträge
    ptr: dict[str, list[str]] = field(default_factory=dict)
    # Reverse-Zonen der Werkbank (Namen)
    reverse_zones: list[str] = field(default_factory=list)
    # (Name, Adresse, Zone) aller A/AAAA öffentlicher Zonen
    pointers: list[tuple[str, str, str]] = field(default_factory=list)

    def has_reverse_zone(self, address: Address) -> bool:
        name = reverse_name(address)
        return any(name == zone or name.endswith("." + zone) for zone in self.reverse_zones)


def dns_view(db: Session, *, all_zones: bool = False) -> DnsView:
    """Namen je Adresse aus den öffentlichen Zonen, mit `all_zones` auch aus den internen."""
    view = DnsView()
    zones = {zone.id: zone for zone in db.scalars(select(NetZone))}
    view.reverse_zones = sorted(
        zone.name for zone in zones.values() if zone.name.endswith((".in-addr.arpa", ".ip6.arpa"))
    )
    cnames: list[tuple[str, str]] = []
    records = db.scalars(
        select(NetRecord).where(
            NetRecord.active.is_(True), NetRecord.type.in_(("A", "AAAA", "CNAME", "PTR"))
        )
    )
    for record in records:
        zone = zones.get(record.zone_id)
        if zone is None:
            continue
        name = fqdn_of(record.name, zone.name)
        value = record.value.strip().lower().removesuffix(".")
        if record.type in ("A", "AAAA"):
            if zone.kind != KIND_PUBLIC and not all_zones:
                continue
            try:
                address = str(ipaddress.ip_address(value))
            except ValueError:
                continue
            view.names.setdefault(address, []).append(name)
            view.pointers.append((name, address, zone.name))
        elif record.type == "CNAME" and (zone.kind == KIND_PUBLIC or all_zones):
            target = value if "." in value else f"{value}.{zone.name}"
            cnames.append((name, target))
        elif record.type == "PTR":
            address_text = address_from_reverse(name)
            if address_text is not None:
                target = value if "." in value else f"{value}.{zone.name}"
                view.ptr.setdefault(address_text, []).append(target)
    by_name: dict[str, list[str]] = {}
    for address, names in view.names.items():
        for name in names:
            by_name.setdefault(name, []).append(address)
    for name, target in cnames:
        for address in by_name.get(target, []):
            view.via_cname.setdefault(address, []).append(name)
    for values in (*view.names.values(), *view.via_cname.values(), *view.ptr.values()):
        values.sort()
    return view


# --- Firewall aus dem FortiGate-Abruf (nur Anzeige) ------------------------------------------

# Bereiche (VIP, IP-Pool) mit mehr Adressen werden nicht aufgelöst
RANGE_MAX = 256


@dataclass
class FwUse:
    kind: str  # „vip“, „ippool“ oder „interface“
    device: str
    name: str
    # z. B. „→ 10.0.20.15:443“ bei VIPs, „ausgehend (SNAT)“ bei IP-Pools
    detail: str


@dataclass
class FirewallView:
    uses: dict[str, list[FwUse]] = field(default_factory=dict)
    # ältester jüngster Stand der Geräte (für „Stand vom …“)
    taken_at: datetime | None = None


def _range_addresses(value: str) -> list[str]:
    """Adressen eines Werts „a“, „a/nn“ oder „a-b“ (nur IPv4, höchstens RANGE_MAX)."""
    text = value.strip()
    try:
        if "-" in text:
            start, _, end = text.partition("-")
            first = ipaddress.IPv4Address(start.strip())
            last = ipaddress.IPv4Address(end.strip())
            if int(last) < int(first) or int(last) - int(first) >= RANGE_MAX:
                return []
            return [str(ipaddress.IPv4Address(n)) for n in range(int(first), int(last) + 1)]
        network = ipaddress.IPv4Network(text, strict=False)
    except ValueError:
        return []
    if network.num_addresses > RANGE_MAX:
        return []
    if network.num_addresses == 1:
        return [str(network.network_address)]
    return [str(item) for item in network]


def firewall_view(db: Session) -> FirewallView:
    """Welche Adressen die FortiGates nutzen: externe Adressen von VIPs, IP-Pools und eigene
    Adressen der Interfaces, aus dem jüngsten Stand je eingeschaltetem Gerät."""
    from werkbank.modules.monitoring.fortigate.collector import latest_snapshot
    from werkbank.modules.monitoring.fortigate.models import FgDevice

    view = FirewallView()
    devices = db.scalars(
        select(FgDevice).where(FgDevice.enabled.is_(True)).order_by(FgDevice.position, FgDevice.id)
    )
    for device in devices:
        snapshot = latest_snapshot(db, device.id)
        if snapshot is None or not isinstance(snapshot.data, dict):
            continue
        if view.taken_at is None or snapshot.taken_at < view.taken_at:
            view.taken_at = snapshot.taken_at
        data = snapshot.data
        for vip in data.get("vips") or []:
            if not isinstance(vip, dict):
                continue
            mapped = ", ".join(str(value) for value in vip.get("mapped") or [])
            port = (
                f":{vip.get('mappedport') or vip.get('extport')}"
                if vip.get("portforward") and (vip.get("mappedport") or vip.get("extport"))
                else ""
            )
            detail = f"→ {mapped}{port}" if mapped else ""
            for address in _range_addresses(str(vip.get("extip") or "")):
                view.uses.setdefault(address, []).append(
                    FwUse("vip", device.name, str(vip.get("name") or ""), detail)
                )
        for pool in data.get("ippools") or []:
            if not isinstance(pool, dict):
                continue
            value = f"{pool.get('start') or ''}-{pool.get('end') or pool.get('start') or ''}"
            for address in _range_addresses(value):
                view.uses.setdefault(address, []).append(
                    FwUse("ippool", device.name, str(pool.get("name") or ""), "ausgehend (SNAT)")
                )
        for interface in data.get("interfaces") or []:
            if not isinstance(interface, dict):
                continue
            ip = str(interface.get("ip") or "").split("/")[0]
            if not ip:
                continue
            try:
                address = str(ipaddress.ip_address(ip))
            except ValueError:
                continue
            view.uses.setdefault(address, []).append(
                FwUse(
                    "interface",
                    device.name,
                    str(interface.get("name") or ""),
                    "Adresse der Firewall",
                )
            )
    return view


def _fw_label(use: FwUse) -> str:
    kind = {"vip": "VIP", "ippool": "IP-Pool", "interface": "Interface"}.get(use.kind, use.kind)
    return f"{kind} „{use.name}“ auf {use.device}"


def hints_for(
    address: Address,
    registered: bool,
    view: DnsView,
    firewall: FirewallView | None = None,
    details: bool = True,
) -> list[str]:
    """Hinweise zu einer Adresse eines Blocks. Ohne `details` ohne Namen aus der Firewall."""
    key = str(address)
    names = view.names.get(key, [])
    out: list[str] = []
    if not registered and names:
        out.append(f"Hier als frei eingetragen, aber {', '.join(names[:3])} zeigt hierher.")
    uses = firewall.uses.get(key, []) if firewall else []
    if not registered and uses:
        if details:
            out.append(f"Hier als frei eingetragen, aber genutzt: {_fw_label(uses[0])}.")
        else:
            out.append("Hier als frei eingetragen, aber auf der Firewall genutzt.")
    ptr = view.ptr.get(key, [])
    if names and not ptr and view.has_reverse_zone(address):
        out.append("Der Reverse-Eintrag (PTR) fehlt, obwohl ein Name hierher zeigt.")
    elif ptr and names and not set(ptr) & set(names):
        out.append(f"Der Reverse-Eintrag zeigt auf {ptr[0]}, kein Name zeigt mit A hierher.")
    return out


# --- Lesen ------------------------------------------------------------------------------------


class ContractOut(BaseModel):
    id: int
    title: str
    link: str | None


class DnsOut(BaseModel):
    names: list[str]
    via_cname: list[str]
    ptr: list[str]
    # Gibt es in der Werkbank eine Reverse-Zone für die Adresse?
    reverse_zone: bool


class FwUseOut(BaseModel):
    kind: str
    device: str
    name: str
    detail: str


class FirewallOut(BaseModel):
    # Einträge auf der Firewall; leer ohne Recht „FortiGate lesen“ (dann nur `count`)
    uses: list[FwUseOut]
    count: int


class SoftwareRef(BaseModel):
    id: int
    name: str
    # Seite der Software nur mit Recht auf die Software
    link: str | None


class ResponsibleOut(BaseModel):
    role: str
    # Person (bei Stellen: wer sie besetzt); leer bei unbesetzter Stelle
    name: str
    oid: str | None
    external: bool
    vacant: bool
    position: str


class AddressOut(BaseModel):
    id: int
    address: str
    block_id: int
    block: str
    purpose: str
    service: str
    target: str
    note: str
    # Rack-Gerät; None ohne Recht „Racks & Kabel“, dann sagt `device_hidden`, dass es eins gibt
    device: DeviceRef | None
    device_hidden: bool
    # Gerät dahinter, auch über das Ziel im eigenen Netz
    behind: BehindOut
    dns: DnsOut
    firewall: FirewallOut
    software: SoftwareRef | None
    # Zuständige aus den Zuständigkeiten der Software; None ohne Recht (nur die IT)
    responsible: list[ResponsibleOut] | None
    # Eintrag in den Zuständigkeiten (Link), None ohne Recht oder ohne Software
    responsible_link: str | None
    hints: list[str]
    created_at: datetime
    updated_at: datetime
    updated_by: str
    updated_by_oid: str | None


class FreeUse(BaseModel):
    """Eine nicht eingetragene Adresse eines Blocks, auf die das DNS oder die Firewall zeigt."""

    address: str
    dns: DnsOut
    firewall: FirewallOut
    hints: list[str]


class BlockOut(BaseModel):
    id: int
    cidr: str
    version: int
    label: str
    provider: str
    # None: keinem Standort zugeordnet
    site: Ref | None
    # Zuständige Abteilung; None nur bei Blöcken von vor 0.484 oder ohne Abteilungen
    department: DepartmentRef | None
    contract: ContractOut | None
    note: str
    usable: int
    used: int
    hints: int
    # Kacheln zeigen (IPv4 bis 256 Adressen)
    tiles: bool
    # nicht eingetragene Adressen, die das DNS oder die Firewall nutzt
    free_used: list[FreeUse]
    created_at: datetime
    updated_at: datetime
    updated_by: str
    updated_by_oid: str | None


class ExternalOut(BaseModel):
    key: str
    name: str
    address: str
    zone: str
    accepted: bool
    reason: str
    accepted_by: str
    accepted_by_oid: str | None
    accepted_at: datetime | None


class IpsOut(BaseModel):
    # Darf die Person Einzelheiten der Firewall sehen (FortiGate lesen)?
    firewall_details: bool
    # Stand des FortiGate-Abrufs (ältester jüngster Stand der Geräte); None ohne Abruf
    firewall_at: datetime | None
    blocks: list[BlockOut]
    addresses: list[AddressOut]
    external: list[ExternalOut]
    purposes: dict[str, str]
    sites: list[SiteRef]
    # Zur Auswahl für „Zuständig“
    departments: list[DepartmentRef]
    can_edit: bool
    can_pick_contract: bool
    # Rack-Gerät wählen: nur mit Recht „Racks & Kabel“
    can_pick_device: bool


def _contract(db: Session, user: CurrentUser, contract_id: int | None) -> ContractOut | None:
    if contract_id is None:
        return None
    if not user.has_any_role(*BUDGET_ROLES):
        return ContractOut(id=0, title="", link=None)
    contract = db.get(BudgetContract, contract_id)
    if contract is None:
        return None
    return ContractOut(
        id=contract.id, title=contract.title, link=f"/budget/vertraege/{contract.id}"
    )


def _dns_out(address: str, view: DnsView) -> DnsOut:
    return DnsOut(
        names=view.names.get(address, []),
        via_cname=view.via_cname.get(address, []),
        ptr=view.ptr.get(address, []),
        reverse_zone=view.has_reverse_zone(ipaddress.ip_address(address)),
    )


def _blocks(db: Session) -> list[tuple[NetIpBlock, Network]]:
    return sorted(
        ((block, ipaddress.ip_network(block.cidr)) for block in db.scalars(select(NetIpBlock))),
        key=lambda pair: (pair[1].version, int(pair[1].network_address)),
    )


def _block_of(blocks: list[tuple[NetIpBlock, Network]], address: Address) -> NetIpBlock | None:
    for block, network in blocks:
        if address.version == network.version and address in network:
            return block
    return None


def _firewall_out(address: str, firewall: FirewallView, details: bool) -> FirewallOut:
    uses = firewall.uses.get(address, [])
    return FirewallOut(
        uses=[FwUseOut(kind=u.kind, device=u.device, name=u.name, detail=u.detail) for u in uses]
        if details
        else [],
        count=len(uses),
    )


@dataclass
class SoftwareView:
    names: dict[int, str] = field(default_factory=dict)
    # Software → (Eintrag der Zuständigkeiten, Zuständige); leer ohne Recht
    responsible: dict[int, tuple[int, list[ResponsibleOut]]] = field(default_factory=dict)
    may_see: bool = False
    may_open: bool = False


def software_view(db: Session, user: CurrentUser, ids: set[int]) -> SoftwareView:
    """Namen der Software (für alle, entschieden) und ihre Zuständigen (nur für die IT, wie
    in den Zuständigkeiten: Recht im IT-Bestand oder auf die Software)."""
    from werkbank.modules.software.models import Software

    view = SoftwareView(
        may_see=user.has_any_role(
            Role.INVENTORY_READER,
            Role.INVENTORY_EDITOR,
            Role.SOFTWARE_READER,
            Role.SOFTWARE_MANAGER,
        ),
        may_open=user.has_any_role(Role.SOFTWARE_READER, Role.SOFTWARE_MANAGER),
    )
    if not ids:
        return view
    view.names = {
        row.id: row.name for row in db.scalars(select(Software).where(Software.id.in_(ids)))
    }
    if view.may_see:
        from werkbank.modules.responsibilities.api import _subjects
        from werkbank.modules.responsibilities.models import Subject

        subject_ids = {
            subject_id: software_id
            for subject_id, software_id in db.execute(
                select(Subject.id, Subject.software_id).where(Subject.software_id.in_(ids))
            )
        }
        for subject, out in _subjects(db, user, set(subject_ids)):
            software_id = subject_ids.get(subject.id)
            if software_id is None:
                continue
            view.responsible[software_id] = (
                subject.id,
                [
                    ResponsibleOut(
                        role=person.role,
                        name=person.name,
                        oid=person.oid,
                        external=person.kind == "extern",
                        vacant=person.vacant,
                        position=person.position_label,
                    )
                    for person in out.people
                ],
            )
    return view


def _address_out(
    item: NetIpAddress,
    block: str,
    view: DnsView,
    oids: dict[uuid.UUID, str],
    firewall: FirewallView,
    details: bool,
    behind: BehindOut,
    software: SoftwareView | None = None,
    device: DeviceRef | None = None,
) -> AddressOut:
    soft = software or SoftwareView()
    name = soft.names.get(item.software_id) if item.software_id else None
    entry = soft.responsible.get(item.software_id) if item.software_id else None
    return AddressOut(
        id=item.id,
        address=item.address,
        block_id=item.block_id,
        block=block,
        purpose=item.purpose,
        service=item.service,
        target=item.target,
        note=item.note,
        device=device,
        device_hidden=item.rack_device_id is not None and device is None,
        behind=behind,
        dns=_dns_out(item.address, view),
        firewall=_firewall_out(item.address, firewall, details),
        software=SoftwareRef(
            id=item.software_id,
            name=name,
            link=f"/bestand/software/{item.software_id}" if soft.may_open else None,
        )
        if item.software_id and name is not None
        else None,
        responsible=(entry[1] if entry else []) if soft.may_see and item.software_id else None,
        responsible_link=f"/bestand/zustaendigkeiten?auswahl={entry[0]}"
        if soft.may_see and entry
        else None,
        hints=hints_for(ipaddress.ip_address(item.address), True, view, firewall, details),
        created_at=item.created_at,
        updated_at=item.updated_at,
        updated_by=item.updated_by,
        updated_by_oid=oid_of(oids, item.updated_by_id),
    )


def overview(db: Session, user: CurrentUser) -> IpsOut:
    view = dns_view(db)
    firewall = firewall_view(db)
    details = user.has_any_role(Role.FORTIGATE_READER)
    blocks = _blocks(db)
    names = {block.id: block.cidr for block, _ in blocks}
    sites = site_refs(db)
    site_of = {site.id: Ref(id=site.id, name=site.name) for site in sites}
    departments = department_refs(db)
    items = sorted(db.scalars(select(NetIpAddress)), key=lambda item: _sort_key(item.address))
    oids = user_oids(
        db,
        [item.updated_by_id for item in items]
        + [block.updated_by_id for block, _ in blocks]
        + [ok.accepted_by_id for ok in db.scalars(select(NetIpExternal))],
    )
    soft = software_view(db, user, {item.software_id for item in items if item.software_id})
    devices = device_refs(db, user, items)
    behind = behind_public(db, user, items)
    addresses = [
        _address_out(
            item,
            names.get(item.block_id, ""),
            view,
            oids,
            firewall,
            details,
            behind[item.id],
            soft,
            devices.get(item.id),
        )
        for item in items
    ]
    registered = {item.address for item in items}
    by_block: dict[int, list[AddressOut]] = {}
    for item in addresses:
        by_block.setdefault(item.block_id, []).append(item)

    out_blocks: list[BlockOut] = []
    for block, network in blocks:
        free: list[FreeUse] = []
        for text in sorted(set(view.names) | set(firewall.uses), key=_sort_key):
            address = ipaddress.ip_address(text)
            if address.version != network.version or address not in network:
                continue
            if text in registered:
                continue
            free.append(
                FreeUse(
                    address=text,
                    dns=_dns_out(text, view),
                    firewall=_firewall_out(text, firewall, details),
                    hints=hints_for(address, False, view, firewall, details)
                    + (
                        [f"{reserved_text(network, address)}-Adresse des Blocks."]
                        if reserved_text(network, address)
                        else []
                    ),
                )
            )
        own = by_block.get(block.id, [])
        out_blocks.append(
            BlockOut(
                id=block.id,
                cidr=block.cidr,
                version=network.version,
                label=block.label,
                provider=block.provider,
                site=site_of.get(block.site_id or 0),
                department=departments.get(block.department_id or 0),
                contract=_contract(db, user, block.contract_id),
                note=block.note,
                usable=usable(network),
                used=len(own),
                hints=sum(len(item.hints) for item in own) + sum(len(f.hints) for f in free),
                tiles=network.version == 4 and network.num_addresses <= TILES_MAX,
                free_used=free,
                created_at=block.created_at,
                updated_at=block.updated_at,
                updated_by=block.updated_by,
                updated_by_oid=oid_of(oids, block.updated_by_id),
            )
        )

    accepted = {ok.key: ok for ok in db.scalars(select(NetIpExternal))}
    external: list[ExternalOut] = []
    seen: set[str] = set()
    for name, text, zone in sorted(view.pointers, key=lambda row: (row[0], _sort_key(row[1]))):
        address = ipaddress.ip_address(text)
        if not address.is_global and not _documentation(address):
            continue  # private Adressen in öffentlichen Zonen meldet der Abgleich nicht hier
        if _block_of(blocks, address) is not None:
            continue
        key = f"{name}|{text}"
        if key in seen:
            continue
        seen.add(key)
        ok = accepted.get(key)
        external.append(
            ExternalOut(
                key=key,
                name=name,
                address=text,
                zone=zone,
                accepted=ok is not None,
                reason=ok.reason if ok else "",
                accepted_by=ok.accepted_by if ok else "",
                accepted_by_oid=oid_of(oids, ok.accepted_by_id) if ok else None,
                accepted_at=ok.accepted_at if ok else None,
            )
        )
    return IpsOut(
        firewall_details=details,
        firewall_at=firewall.taken_at,
        blocks=out_blocks,
        addresses=addresses,
        external=external,
        purposes=PURPOSE_TEXT,
        sites=sites,
        departments=list(departments.values()),
        can_edit=user.has_any_role(Role.NETZ_EDITOR),
        can_pick_contract=user.has_any_role(Role.NETZ_EDITOR) and user.has_any_role(*BUDGET_ROLES),
        can_pick_device=user.has_any_role(Role.NETZ_EDITOR) and may_read_racks(user),
    )


# Dokumentationsnetze zählen hier als „fremd“, damit Beispiele und Tests sie nutzen können
_DOC_NETS = tuple(
    ipaddress.ip_network(net)
    for net in ("192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24", "2001:db8::/32")
)


def _documentation(address: Address) -> bool:
    return any(address.version == net.version and address in net for net in _DOC_NETS)


@router.get("/ips")
def get_ips(user: Reader, db: DbDep) -> IpsOut:
    return overview(db, user)


# --- Blöcke -----------------------------------------------------------------------------------


class BlockIn(DepartmentIn):
    cidr: str = Field(min_length=1, max_length=60)
    label: str = Field(default="", max_length=120)
    provider: str = Field(default="", max_length=120)
    contract_id: int | None = Field(default=None, ge=1, le=ID_MAX)
    site_id: int | None = Field(default=None, ge=1, le=ID_MAX)
    note: str = Field(default="", max_length=2000)

    @field_validator("label", "provider")
    @classmethod
    def one_line(cls, value: str) -> str:
        return _one_line(value, 120)

    @field_validator("note")
    @classmethod
    def note_text(cls, value: str) -> str:
        return _note(value, 2000)


def _check_contract(
    db: Session, user: CurrentUser, wanted: int | None, current: int | None
) -> int | None:
    """Ohne Recht im IT-Budget bleibt der Vertrag, wie er ist."""
    if not user.has_any_role(*BUDGET_ROLES):
        if wanted not in (None, current):
            raise HTTPException(
                status_code=403,
                detail="Einen Vertrag wählen kann nur, wer im IT-Budget lesen darf.",
            )
        return current
    if wanted is not None and wanted != current and db.get(BudgetContract, wanted) is None:
        raise HTTPException(status_code=422, detail="Diesen Vertrag gibt es nicht.")
    return wanted


def _no_overlap(db: Session, network: Network, block_id: int | None) -> None:
    for block, other in _blocks(db):
        if block.id != block_id and other.version == network.version and other.overlaps(network):
            raise HTTPException(
                status_code=409, detail=f"Der Block überschneidet sich mit {block.cidr}."
            )
    for cidr in db.scalars(select(NetSubnet.cidr).order_by(NetSubnet.id)):
        other = ipaddress.ip_network(cidr)
        if other.version == network.version and other.overlaps(network):
            raise HTTPException(
                status_code=409,
                detail=f"Der Block überschneidet sich mit dem internen Netz {cidr}.",
            )
    for cidr in db.scalars(select(NetParent.cidr).order_by(NetParent.id)):
        other = ipaddress.ip_network(cidr)
        if other.version == network.version and other.overlaps(network):
            raise HTTPException(
                status_code=409,
                detail=f"Der Block überschneidet sich mit dem übergeordneten Netz {cidr}.",
            )


def _block_audit(block: NetIpBlock) -> dict[str, object]:
    return {
        "block": block.cidr,
        "bezeichnung": block.label,
        "anbieter": block.provider,
        "vertrag": block.contract_id,
        "standort": block.site_id,
        "abteilung": block.department_id,
        "notiz_zeichen": len(block.note),
    }


def _flush(db: Session, text: str) -> None:
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail=text) from None


# Blöcke und interne Netze ändern nacheinander, damit sich nie zwei überschneiden
NETS_LOCK = 715_301


def lock_nets(db: Session, wait_seconds: int = WAIT_SECONDS) -> None:
    """Erst nach der Prüfung der Rechte aufrufen: Wer nichts darf, soll niemanden aufhalten."""
    advisory_lock(db, NETS_LOCK, wait_seconds)


def _lock_blocks(db: Session) -> None:
    """Blöcke anlegen und ändern nacheinander, damit sich keine zwei überschneiden."""
    lock_nets(db)
    db.execute(select(NetIpBlock.id).order_by(NetIpBlock.id).with_for_update())


@router.post("/ip-blocks")
def create_block(request: Request, body: BlockIn, user: Editor, db: DbDep) -> dict[str, int]:
    require_department(db, body.department_id)
    return add_block(request, body, user, db)


def add_block(request: Request, body: BlockIn, user: CurrentUser, db: Session) -> dict[str, int]:
    """Block prüfen und anlegen (auch beim Import)."""
    network = parse_block(body.cidr)
    _lock_blocks(db)
    _no_overlap(db, network, None)
    check_site(db, body.site_id)
    check_department(db, body.department_id)
    block = NetIpBlock(
        cidr=str(network),
        version=network.version,
        label=body.label,
        provider=body.provider,
        contract_id=_check_contract(db, user, body.contract_id, None),
        site_id=body.site_id,
        department_id=body.department_id,
        note=body.note,
        updated_by=user.display_name[:200],
        updated_by_id=user.user_id,
    )
    db.add(block)
    _flush(db, "Diesen Block gibt es schon.")
    write_audit(
        db,
        module=MODULE,
        action="ip_block.angelegt",
        user_id=user.user_id,
        object_type="ip_block",
        object_id=str(block.id),
        ip=_ip(request),
        details=_block_audit(block),
    )
    db.commit()
    return {"id": block.id}


def _block(db: Session, block_id: int, *, lock: bool = False) -> NetIpBlock:
    query = select(NetIpBlock).where(NetIpBlock.id == block_id)
    block = db.scalars(query.with_for_update() if lock else query).first()
    if block is None:
        raise HTTPException(status_code=404, detail="Diesen Block gibt es nicht.")
    return block


@router.put("/ip-blocks/{block_id}")
def update_block(
    request: Request, block_id: ItemId, body: BlockIn, user: Editor, db: DbDep
) -> dict[str, int]:
    _lock_blocks(db)
    block = _block(db, block_id, lock=True)
    require_department(db, wanted_department(body, block.department_id))
    return change_block(request, block.id, body, user, db)


def change_block(
    request: Request, block_id: int, body: BlockIn, user: CurrentUser, db: Session
) -> dict[str, int]:
    """Block ändern. Die Abteilung ist hier nicht Pflicht: Der Import ändert auch ältere Blöcke,
    die noch keine haben."""
    _lock_blocks(db)
    block = _block(db, block_id, lock=True)
    network = parse_block(body.cidr)
    _no_overlap(db, network, block.id)
    if str(network) != block.cidr:
        outside = [
            item.address
            for item in db.scalars(select(NetIpAddress).where(NetIpAddress.block_id == block.id))
            if ipaddress.ip_address(item.address) not in network
        ]
        if outside:
            raise HTTPException(
                status_code=409,
                detail=f"{len(outside)} eingetragene Adressen lägen außerhalb, z. B. {outside[0]}.",
            )
    # Fehlt die Angabe (noch offene ältere Seite nach einem Update), bleibt der Standort
    if "site_id" in body.model_fields_set and body.site_id != block.site_id:
        check_site(db, body.site_id)
        site_id = body.site_id
    else:
        site_id = block.site_id
    check_department(db, body.department_id)
    before = _block_audit(block)
    block.cidr = str(network)
    block.version = network.version
    block.label = body.label
    block.provider = body.provider
    block.contract_id = _check_contract(db, user, body.contract_id, block.contract_id)
    block.site_id = site_id
    block.department_id = wanted_department(body, block.department_id)
    block.note = body.note
    block.updated_by = user.display_name[:200]
    block.updated_by_id = user.user_id
    _flush(db, "Diesen Block gibt es schon.")
    write_audit(
        db,
        module=MODULE,
        action="ip_block.geaendert",
        user_id=user.user_id,
        object_type="ip_block",
        object_id=str(block.id),
        ip=_ip(request),
        details={"vorher": before, "nachher": _block_audit(block)},
    )
    db.commit()
    return {"id": block.id}


@router.delete("/ip-blocks/{block_id}")
def delete_block(request: Request, block_id: ItemId, user: Editor, db: DbDep) -> dict[str, int]:
    _lock_blocks(db)
    lock_devices(db)
    block = _block(db, block_id, lock=True)
    count = len(list(db.scalars(select(NetIpAddress.id).where(NetIpAddress.block_id == block.id))))
    write_audit(
        db,
        module=MODULE,
        action="ip_block.geloescht",
        user_id=user.user_id,
        object_type="ip_block",
        object_id=str(block.id),
        ip=_ip(request),
        details={**_block_audit(block), "adressen": count},
    )
    # Der Verlauf der Adressen des Blocks geht mit
    drop_history(db, [(ipaddress.ip_network(block.cidr), block.created_at)])
    linked = db.scalars(
        select(NetIpAddress).where(
            NetIpAddress.block_id == block.id, NetIpAddress.rack_device_id.is_not(None)
        )
    ).all()
    with logged(db, user, linked):
        db.delete(block)
    db.commit()
    return {"adressen": count}


# --- Mehrere Blöcke ---------------------------------------------------------------------------


def _block_plan(
    db: Session, body: DepartmentBulk, *, lock: bool = False
) -> tuple[Plan, list[tuple[NetIpBlock, str]]]:
    query = select(NetIpBlock).where(NetIpBlock.id.in_(set(body.ids))).order_by(NetIpBlock.id)
    found = list(db.scalars(query.with_for_update() if lock else query))
    titles = [(block, f"{block.cidr} {block.label}".strip()) for block in found]
    return department_plan(db, body, titles), titles


@router.post("/ip-blocks/bulk/preview")
def block_bulk_preview(body: DepartmentBulk, user: Editor, db: DbDep) -> BulkPreview:
    return _block_plan(db, body)[0].preview(len(set(body.ids)))


@router.post("/ip-blocks/bulk/apply")
def block_bulk_apply(
    request: Request, body: DepartmentBulk, user: Editor, db: DbDep, settings: SettingsDep
) -> BulkResult:
    # Hier nur kurz warten; im Hintergrund darf es länger dauern
    lock_nets(db)
    plan = _block_plan(db, body)[0]
    return run_bulk(db, settings, "netz.ip_block", user, body, _ip(request), plan)


@register_bulk(
    "netz.ip_block", DepartmentBulk, ("Block", "Blöcke"), "/bestand/netz/ips", (Role.NETZ_EDITOR,)
)
def _apply_blocks(
    db: Session, settings: Settings, user: CurrentUser, body: DepartmentBulk, ip: str | None
) -> BulkResult:
    lock_nets(db, BULK_WAIT_SECONDS)
    plan, found = _block_plan(db, body, lock=True)
    return apply_departments(db, user, ip, "ip_block", body, plan, found)


# --- Adressen ---------------------------------------------------------------------------------


class AddressIn(LinkIn):
    address: str = Field(min_length=1, max_length=60)
    purpose: Literal["nat", "dienst", "gateway", "vpn", "mail", "reserviert", "sonstiges"]
    service: str = Field(default="", max_length=120)
    target: str = Field(default="", max_length=200)
    software_id: int | None = Field(default=None, ge=1, le=ID_MAX)
    note: str = Field(default="", max_length=1000)

    @field_validator("service")
    @classmethod
    def service_line(cls, value: str) -> str:
        return _one_line(value, 120)

    @field_validator("target")
    @classmethod
    def target_line(cls, value: str) -> str:
        return _one_line(value, 200)

    @field_validator("note")
    @classmethod
    def note_text(cls, value: str) -> str:
        return _note(value, 1000)


def _address_audit(item: NetIpAddress) -> dict[str, object]:
    return {
        "adresse": item.address,
        "zweck": item.purpose,
        "dienst": item.service,
        "ziel": item.target,
        "software": item.software_id,
        "rack_geraet": item.rack_device_id,
        "notiz_zeichen": len(item.note),
    }


# --- Verlauf je Adresse -----------------------------------------------------------------------

HISTORY_TEXT_MAX = 200


def drop_history(db: Session, networks: list[tuple[Network, datetime]]) -> None:
    """Verlauf aller Adressen dieser Netze löschen (Block oder Netz ist gelöscht). Zu jedem Netz
    gehört, seit wann es eingetragen ist: Was davor war, stammt von einem anderen Netz oder Block
    und bleibt. Die Netze überschneiden sich nie, darum genügt eine Suche je Adresse."""
    spans = sorted(
        (net.version, int(net.network_address), int(net.broadcast_address), since)
        for net, since in networks
    )
    starts = [span[:2] for span in spans]
    gone = []
    for row_id, value, at in db.execute(
        select(NetIpHistory.id, NetIpHistory.address, NetIpHistory.at)
    ).all():
        key = _sort_key(value)
        position = bisect_right(starts, key) - 1
        if position < 0:
            continue
        version, _, last, since = spans[position]
        if version == key[0] and key[1] <= last and at >= since:
            gone.append(row_id)
    if gone:
        db.execute(delete(NetIpHistory).where(NetIpHistory.id == any_(cast(gone, ARRAY(Integer)))))


def _software_name(db: Session, software_id: int | None) -> str:
    from werkbank.modules.software.models import Software

    if software_id is None:
        return ""
    software = db.get(Software, software_id)
    return software.name if software is not None else ""


def _history_values(db: Session, item: NetIpAddress) -> dict[str, str]:
    return {
        "Adresse": item.address,
        "Zweck": PURPOSE_TEXT.get(item.purpose, item.purpose),
        "Dienst": item.service,
        "Ziel intern": item.target,
        "Software": _software_name(db, item.software_id),
        LINK_FIELD: link_text(db, item),
        "Notiz": item.note[:HISTORY_TEXT_MAX],
    }


def _add_history(
    db: Session,
    user: CurrentUser,
    address: str,
    action: str,
    before: dict[str, str] | None,
    after: dict[str, str] | None,
) -> None:
    changes = [
        {"feld": key, "vorher": (before or {}).get(key, ""), "nachher": (after or {}).get(key, "")}
        for key in (after or before or {})
        if (before or {}).get(key, "") != (after or {}).get(key, "")
    ]
    if action == "geaendert" and not changes:
        return
    db.add(
        NetIpHistory(
            address=address,
            action=action,
            changes=changes,
            by=user.display_name[:200],
            by_id=user.user_id,
        )
    )


def _place(db: Session, value: str) -> tuple[str, NetIpBlock]:
    """Adresse in einheitlicher Schreibweise und ihr Block; sonst 422."""
    address = parse_address(value)
    blocks = _blocks(db)
    block = _block_of(blocks, address)
    if block is None:
        raise HTTPException(
            status_code=422, detail="Die Adresse liegt in keinem eingetragenen Block."
        )
    network = ipaddress.ip_network(block.cidr)
    reserved = reserved_text(network, address)
    if reserved:
        raise HTTPException(status_code=422, detail=f"Das ist die {reserved}-Adresse des Blocks.")
    return str(address), block


def _check_software(db: Session, software_id: int | None) -> None:
    from werkbank.modules.software.models import Software

    if software_id is not None and db.get(Software, software_id) is None:
        raise HTTPException(status_code=422, detail="Diese Software gibt es nicht.")


def _fill(item: NetIpAddress, body: AddressIn, user: CurrentUser) -> None:
    item.software_id = body.software_id
    item.purpose = body.purpose if body.purpose in PURPOSES else "sonstiges"
    item.service = body.service
    item.target = body.target
    item.note = body.note
    item.updated_by = user.display_name[:200]
    item.updated_by_id = user.user_id


@router.post("/ips")
def create_address(request: Request, body: AddressIn, user: Editor, db: DbDep) -> dict[str, int]:
    _lock_blocks(db)
    lock_devices(db)
    address, block = _place(db, body.address)
    if db.scalars(select(NetIpAddress.id).where(NetIpAddress.address == address)).first():
        raise HTTPException(status_code=409, detail="Diese Adresse ist schon eingetragen.")
    _check_software(db, body.software_id)
    item = NetIpAddress(address=address, block_id=block.id)
    _fill(item, body, user)
    with logged(db, user, [], body.rack_device_id):
        set_link(db, user, item, body)
        db.add(item)
        _flush(db, "Diese Adresse ist schon eingetragen.")
    _add_history(db, user, item.address, "eingetragen", None, _history_values(db, item))
    write_audit(
        db,
        module=MODULE,
        action="ip.angelegt",
        user_id=user.user_id,
        object_type="ip",
        object_id=str(item.id),
        ip=_ip(request),
        details=_address_audit(item),
    )
    db.commit()
    return {"id": item.id}


def _item(db: Session, item_id: int) -> NetIpAddress:
    item = db.scalars(
        select(NetIpAddress).where(NetIpAddress.id == item_id).with_for_update()
    ).first()
    if item is None:
        raise HTTPException(status_code=404, detail="Diese Adresse ist nicht mehr eingetragen.")
    return item


@router.put("/ips/{item_id}")
def update_address(
    request: Request, item_id: ItemId, body: AddressIn, user: Editor, db: DbDep
) -> dict[str, int]:
    _lock_blocks(db)
    lock_devices(db)
    item = _item(db, item_id)
    address, block = _place(db, body.address)
    if (
        address != item.address
        and db.scalars(select(NetIpAddress.id).where(NetIpAddress.address == address)).first()
    ):
        raise HTTPException(status_code=409, detail="Diese Adresse ist schon eingetragen.")
    _check_software(db, body.software_id)
    before = _address_audit(item)
    old_values = _history_values(db, item)
    old_address = item.address
    with logged(db, user, [item], body.rack_device_id):
        item.address = address
        item.block_id = block.id
        _fill(item, body, user)
        set_link(db, user, item, body)
        _flush(db, "Diese Adresse ist schon eingetragen.")
    new_values = _history_values(db, item)
    if old_address != item.address:
        # Neue Adresse: Verlauf der alten endet, die neue beginnt mit „eingetragen“
        _add_history(db, user, old_address, "freigegeben", old_values, None)
        _add_history(db, user, item.address, "eingetragen", None, new_values)
    else:
        _add_history(db, user, item.address, "geaendert", old_values, new_values)
    write_audit(
        db,
        module=MODULE,
        action="ip.geaendert",
        user_id=user.user_id,
        object_type="ip",
        object_id=str(item.id),
        ip=_ip(request),
        details={"vorher": before, "nachher": _address_audit(item)},
    )
    db.commit()
    return {"id": item.id}


@router.delete("/ips/{item_id}")
def delete_address(request: Request, item_id: ItemId, user: Editor, db: DbDep) -> dict[str, bool]:
    lock_nets(db)
    lock_devices(db)
    item = _item(db, item_id)
    write_audit(
        db,
        module=MODULE,
        action="ip.geloescht",
        user_id=user.user_id,
        object_type="ip",
        object_id=str(item.id),
        ip=_ip(request),
        details=_address_audit(item),
    )
    _add_history(db, user, item.address, "freigegeben", _history_values(db, item), None)
    with logged(db, user, [item]):
        db.delete(item)
    db.commit()
    return {"deleted": True}


class HistoryChange(BaseModel):
    feld: str
    vorher: str
    nachher: str


class HistoryOut(BaseModel):
    at: datetime
    action: str
    changes: list[HistoryChange]
    by: str
    by_oid: str | None
    # Nur bei „gelesen“: Die Änderung liegt zwischen diesem Zeitpunkt und `at`
    read_from: datetime | None = None


def _hidden_fields(user: CurrentUser) -> set[str]:
    """Geräte aus „Racks & Kabel“ und aus dem IT-Bestand haben je ihr eigenes Recht"""
    hidden = set()
    if not may_read_racks(user):
        hidden.add(LINK_FIELD)
    if not user.has_any_role(*INVENTORY_ROLES):
        hidden.add(HARDWARE_FIELD)
    return hidden


def _without_device(change: HistoryChange, hidden: set[str]) -> HistoryChange | None:
    """Ohne das Recht nur, ob die Adresse zu einem Gerät gehört, nicht zu welchem"""
    field = change.feld
    if field not in hidden:
        return change
    before, after = (field if text else "" for text in (change.vorher, change.nachher))
    return None if before == after else HistoryChange(feld=field, vorher=before, nachher=after)


def _labelled(change: HistoryChange) -> HistoryChange:
    """Gespeichert ist der frühere Name „Rack-Gerät“, angezeigt wird der heutige"""
    if change.feld != LINK_FIELD:
        return change
    return HistoryChange(
        feld=LINK_LABEL,
        vorher=change.vorher.replace(LINK_FIELD, LINK_LABEL, 1),
        nachher=change.nachher.replace(LINK_FIELD, LINK_LABEL, 1),
    )


@router.get("/ip-verlauf")
def address_history(
    user: Reader, db: DbDep, adresse: Annotated[str, Query(min_length=1, max_length=45)]
) -> list[HistoryOut]:
    """Verlauf einer Adresse (auch nach dem Freigeben), neueste zuerst."""
    address = str(parse_address(adresse))
    rows = list(
        db.scalars(
            select(NetIpHistory)
            .where(NetIpHistory.address == address)
            .order_by(NetIpHistory.at.desc(), NetIpHistory.id.desc())
            .limit(200)
        )
    )
    oids = user_oids(db, [row.by_id for row in rows])
    hidden = _hidden_fields(user)
    out = []
    for row in rows:
        changes = [HistoryChange(**change) for change in row.changes or []]
        if hidden:
            shown = (_without_device(change, hidden) for change in changes)
            changes = [change for change in shown if change is not None]
            if row.changes and not changes:
                continue
        out.append(
            HistoryOut(
                at=row.at,
                action=row.action,
                changes=[_labelled(change) for change in changes],
                by=row.by,
                by_oid=oid_of(oids, row.by_id),
            )
        )
    return out


class SoftwareChoice(BaseModel):
    id: int
    name: str


@router.get("/choices/software")
def software_choices(user: Editor, db: DbDep) -> list[SoftwareChoice]:
    """Software zum Verknüpfen (Namen sieht jede Person, entschieden); ohne außer Betrieb."""
    from werkbank.modules.software.models import STATUS_RETIRED, Software

    return [
        SoftwareChoice(id=row.id, name=row.name)
        for row in db.scalars(
            select(Software).where(Software.status != STATUS_RETIRED).order_by(Software.name)
        )
    ]


# --- Excel und Mehrfachbearbeitung ------------------------------------------------------------


class ExportIn(BaseModel):
    # None: alle Adressen
    ids: list[ItemId] | None = Field(default=None, max_length=MAX_IDS)


@router.post("/ips/export")
def export_addresses(request: Request, body: ExportIn, user: Reader, db: DbDep) -> Response:
    data = overview(db, user)
    wanted = None if body.ids is None else set(body.ids)
    rows = [item for item in data.addresses if wanted is None or item.id in wanted]
    site_of = {block.id: block.site.name for block in data.blocks if block.site}
    owners = {block.id: block.department.name for block in data.blocks if block.department}
    table: list[list[Cell]] = [
        [
            "Adresse",
            "Block",
            "Standort",
            "Zuständig",
            "Zweck",
            "Dienst",
            "Ziel intern",
            "Gerät",
            "Geräteart",
            "Ort",
            "Software",
            "DNS",
            "Reverse",
            "Firewall",
            "Hinweise",
            "Notiz",
        ]
    ]
    for item in rows:
        table.append(
            [
                item.address,
                item.block,
                site_of.get(item.block_id),
                owners.get(item.block_id),
                PURPOSE_TEXT.get(item.purpose, item.purpose),
                item.service or None,
                item.target or None,
                *device_cells(item.behind),
                item.software.name if item.software else None,
                ", ".join(item.dns.names + item.dns.via_cname) or None,
                ", ".join(item.dns.ptr) or None,
                "; ".join(
                    f"{use.name} ({use.device}) {use.detail}".strip() for use in item.firewall.uses
                )
                or (f"{item.firewall.count} Einträge" if item.firewall.count else None),
                " ".join(item.hints) or None,
                item.note or None,
            ]
        )
    write_audit(
        db,
        module=MODULE,
        action="ips.exportiert",
        user_id=user.user_id,
        object_type="ip",
        object_id="mehrere",
        ip=_ip(request),
        details={"adressen": len(rows)},
    )
    db.commit()
    return download([Sheet(name="Öffentliche IPs", rows=table)], "oeffentliche-ips.xlsx")


class AddressBulk(BaseModel):
    ids: list[ItemId] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["zweck", "loeschen"]
    purpose: Literal["nat", "dienst", "gateway", "vpn", "mail", "reserviert", "sonstiges"] = (
        "sonstiges"
    )


def _bulk_items(db: Session, ids: list[int]) -> list[NetIpAddress]:
    return list(
        db.scalars(
            select(NetIpAddress).where(NetIpAddress.id.in_(set(ids))).order_by(NetIpAddress.id)
        )
    )


def _bulk_plan(body: AddressBulk, found: list[NetIpAddress]) -> Plan:
    plan = Plan(delete=body.action == "loeschen")
    known = {item.id for item in found}
    for missing in dict.fromkeys(body.ids):
        if missing not in known:
            plan.add_blocked(missing, "ist nicht mehr eingetragen")
    for item in found:
        if body.action == "loeschen":
            plan.add_change(
                item.id, item.address, PURPOSE_TEXT.get(item.purpose, item.purpose), "frei"
            )
        elif item.purpose == body.purpose:
            plan.same.append(item.id)
        else:
            plan.add_change(
                item.id,
                item.address,
                PURPOSE_TEXT.get(item.purpose, item.purpose),
                PURPOSE_TEXT[body.purpose],
            )
    return plan


@router.post("/ips/bulk/preview")
def bulk_preview(body: AddressBulk, user: Editor, db: DbDep) -> BulkPreview:
    return _bulk_plan(body, _bulk_items(db, body.ids)).preview(len(set(body.ids)))


@router.post("/ips/bulk/apply")
def bulk_apply(
    request: Request, body: AddressBulk, user: Editor, db: DbDep, settings: SettingsDep
) -> BulkResult:
    plan = _bulk_plan(body, _bulk_items(db, body.ids))
    return run_bulk(db, settings, "netz.ip", user, body, _ip(request), plan)


@register_bulk(
    "netz.ip", AddressBulk, ("Adresse", "Adressen"), "/bestand/netz/ips", (Role.NETZ_EDITOR,)
)
def _apply(
    db: Session, settings: Settings, user: CurrentUser, body: AddressBulk, ip: str | None
) -> BulkResult:
    lock_nets(db, BULK_WAIT_SECONDS)
    lock_devices(db, BULK_WAIT_SECONDS)
    db.execute(
        select(NetIpAddress.id)
        .where(NetIpAddress.id.in_(set(body.ids)))
        .order_by(NetIpAddress.id)
        .with_for_update()
    )
    found = _bulk_items(db, body.ids)
    plan = _bulk_plan(body, found)
    chosen = set(plan.change)
    gone = [item for item in found if item.id in chosen] if body.action == "loeschen" else []
    with logged(db, user, gone):
        for item in found:
            if item.id not in chosen:
                continue
            if body.action == "loeschen":
                _add_history(db, user, item.address, "freigegeben", _history_values(db, item), None)
                db.delete(item)
                continue
            old_values = _history_values(db, item)
            item.purpose = body.purpose
            item.updated_by = user.display_name[:200]
            item.updated_by_id = user.user_id
            _add_history(db, user, item.address, "geaendert", old_values, _history_values(db, item))
    result = plan.result()
    write_audit(
        db,
        module=MODULE,
        action=f"ip.mehrfach_{body.action}",
        user_id=user.user_id,
        object_type="ip",
        object_id="mehrere",
        ip=ip,
        details={
            "zweck": body.purpose if body.action == "zweck" else None,
            "adressen": result.affected,
            "gleich": result.unchanged,
            "ids": sorted(chosen)[:200],
        },
    )
    db.commit()
    return result


# --- Fremde Adressen in den Zonen -------------------------------------------------------------


class ExternalAccept(BaseModel):
    key: str = Field(min_length=3, max_length=320)
    reason: str = Field(min_length=1, max_length=500)

    @field_validator("reason")
    @classmethod
    def reason_line(cls, value: str) -> str:
        text = _note(value, 500).strip()
        if not text:
            raise ValueError("Bitte einen Grund angeben.")
        return text


class ExternalKey(BaseModel):
    key: str = Field(min_length=3, max_length=320)


def _external(db: Session, user: CurrentUser, key: str) -> ExternalOut:
    for item in overview(db, user).external:
        if item.key == key:
            return item
    raise HTTPException(status_code=404, detail="Diesen Eintrag gibt es nicht mehr.")


@router.post("/ips/extern/accept")
def accept_external(
    request: Request, body: ExternalAccept, user: Editor, db: DbDep
) -> dict[str, bool]:
    item = _external(db, user, body.key)
    if item.accepted:
        raise HTTPException(status_code=409, detail="Das ist schon bestätigt.")
    db.add(
        NetIpExternal(
            key=item.key,
            reason=body.reason,
            accepted_by=user.display_name[:200],
            accepted_by_id=user.user_id,
        )
    )
    _flush(db, "Das ist schon bestätigt.")
    write_audit(
        db,
        module=MODULE,
        action="ip_extern.bestaetigt",
        user_id=user.user_id,
        object_type="ip_extern",
        object_id=item.key[:100],
        ip=_ip(request),
        details={"name": item.name, "adresse": item.address, "grund": body.reason},
    )
    db.commit()
    return {"accepted": True}


@router.post("/ips/extern/reopen")
def reopen_external(
    request: Request, body: ExternalKey, user: Editor, db: DbDep
) -> dict[str, bool]:
    ok = db.get(NetIpExternal, body.key)
    if ok is None:
        raise HTTPException(status_code=404, detail="Das ist nicht bestätigt.")
    db.delete(ok)
    write_audit(
        db,
        module=MODULE,
        action="ip_extern.wieder_offen",
        user_id=user.user_id,
        object_type="ip_extern",
        object_id=body.key[:100],
        ip=_ip(request),
        details={"schluessel": body.key},
    )
    db.commit()
    return {"accepted": False}
