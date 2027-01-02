"""IT-Bestand, Netz: interne Netze und ihre Adressen (IPAM).

Lesen: jedes Recht „Netz“. Pflegen: je Netz nach seinem Bereich (areas.py), bei jeder Anfrage
und jedem Eintrag neu geprüft. Netze überschneiden sich nie, auch nicht mit den öffentlichen
Blöcken. Namen aus dem DNS kommen aus allen Zonen der Werkbank, Hinweise zusätzlich aus dem
Monitoring (ohne den Namen des Geräts, den sieht nur, wer es im Monitoring sieht).
"""

import ipaddress
import re
import uuid
from bisect import bisect_left, bisect_right, insort
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep, require_roles
from werkbank.core.people import oid_of, user_oids
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.inventory.departments import DepartmentRef, department_refs
from werkbank.modules.inventory.models import (
    InventoryHardware,
    InventoryPosition,
    InventorySite,
)
from werkbank.modules.network.areas import NetAccess, OwnAreaRef, access_of
from werkbank.modules.network.behind import (
    BehindDevice,
    BehindOut,
    behind_hosts,
    device_cells,
    suggested,
)
from werkbank.modules.network.device_links import (
    HARDWARE_FIELD,
    LINK_FIELD,
    PURPOSE_MAX,
    DeviceRef,
    LinkIn,
    clean_purpose,
    device_refs,
    known_purposes,
    link_text,
    lock_devices,
    logged,
    may_read_racks,
    set_link,
)
from werkbank.modules.network.internal_dns import ALLOWED
from werkbank.modules.network.ips import (
    BULK_WAIT_SECONDS,
    ID_MAX,
    MODULE,
    TILES_MAX,
    Address,
    DnsOut,
    DnsView,
    HistoryChange,
    HistoryOut,
    ItemId,
    Network,
    _add_history,
    _dns_out,
    _documentation,
    _flush,
    _ip,
    _note,
    _sort_key,
    dns_view,
    drop_history,
    hints_for,
    lock_nets,
    parse_address,
    parse_block,
    reserved_text,
    usable,
)
from werkbank.modules.network.models import (
    KIND_INTERNAL,
    VLAN_MAX,
    NetHost,
    NetIpAddress,
    NetIpBlock,
    NetParent,
    NetSubnet,
    NetSubnetHistory,
    NetVlan,
    NetZone,
)
from werkbank.modules.network.parents import Node, Tree
from werkbank.modules.network.responsible import (
    DepartmentIn,
    Ref,
    ResponsibleOut,
    assign_department,
    check_department,
    clear_responsible,
    department_names,
    require_department,
    responsible_cell,
    responsible_out,
    responsible_text,
)
from werkbank.modules.network.service import plain_text
from werkbank.modules.network.sites import SiteRef, check_site, site_names, site_refs
from werkbank.modules.network.used_hosts import (
    Finding,
    GateAddress,
    find,
    gate_addresses,
    host_addresses,
)
from werkbank.modules.network.vlans import (
    Numbers,
    check_choice,
    interface_vlan,
    same_place,
    vlan_text,
)

router = APIRouter(prefix="/api/netz")
READ_ROLES = (Role.NETZ_READER, Role.NETZ_EDITOR, Role.NETZ_ADMIN)
INVENTORY_ROLES = (Role.INVENTORY_READER, Role.INVENTORY_EDITOR)

Reader = Annotated[CurrentUser, Depends(require_roles(*READ_ROLES))]

KIND_TEXT = {"vergeben": "vergeben", "gateway": "Gateway", "reserviert": "reserviert"}
HostKind = Literal["vergeben", "gateway", "reserviert"]
DbId = Annotated[int, Field(ge=1, le=ID_MAX)]
# Höchstzahl nicht eingetragener, aber genutzter Adressen in der Antwort
SEEN_MAX = 200
# So viele genutzte Adressen lassen sich auf einmal übernehmen
USED_MAX = 500
SEARCH_MAX = 50
NO_PURPOSE = "ohne Zweck"
LIST_ROWS_MAX = 1000
LIST_TEXT_MAX = 200_000
# Offene Punkte über der Liste; alle weiteren stehen am Netz
TODO_MAX = 100


# --- Netze finden -----------------------------------------------------------------------------


@dataclass(order=True, frozen=True)
class Span:
    start: int
    end: int
    label: str = field(compare=False, default="")
    # Kennung des internen Netzes; None bei öffentlichen Blöcken
    subnet_id: int | None = field(compare=False, default=None)


class NetIndex:
    """Überschneidungsfreie Netze, sortiert: findet das Netz zu einer Adresse und ob ein neues
    Netz auf ein vorhandenes trifft, ohne alle zu vergleichen. Übergeordnete Netze stehen getrennt
    davon: Sie nehmen keine Adressen auf und zählen nur in `problem`."""

    def __init__(self) -> None:
        self._spans: dict[int, list[Span]] = {4: [], 6: []}
        self._parents: dict[int, list[Span]] = {4: [], 6: []}

    def add(self, network: Network, label: str, subnet_id: int | None = None) -> None:
        span = Span(int(network.network_address), int(network.broadcast_address), label, subnet_id)
        insort(self._spans[network.version], span)

    def add_parent(self, network: Network, label: str) -> None:
        span = Span(int(network.network_address), int(network.broadcast_address), label)
        insort(self._parents[network.version], span)

    def hit(self, network: Network) -> Span | None:
        spans = self._spans[network.version]
        start, end = int(network.network_address), int(network.broadcast_address)
        index = bisect_right(spans, Span(start, 1 << 128))
        if index > 0 and spans[index - 1].end >= start:
            return spans[index - 1]
        if index < len(spans) and spans[index].start <= end:
            return spans[index]
        return None

    def of(self, address: Address) -> Span | None:
        return self.hit(ipaddress.ip_network(address))

    def parent_of(self, address: Address) -> str | None:
        """Das kleinste übergeordnete Netz um eine Adresse"""
        number = int(address)
        around = [
            span for span in self._parents[address.version] if span.start <= number <= span.end
        ]
        return min(around, key=lambda span: span.end - span.start).label if around else None

    def problem(self, network: Network) -> str | None:
        """Was einem neuen Netz im Weg steht. In einem übergeordneten Netz darf es liegen, eins
        enthalten nicht: Es nähme dessen Netzen ihre Adressen."""
        start, end = int(network.network_address), int(network.broadcast_address)
        span = self.hit(network)
        if span is not None:
            inside = span.start >= start and span.end <= end and span != Span(start, end)
            if inside and span.subnet_id is not None:
                return f"Darin liegt schon {span.label}. Leg {network} als übergeordnetes Netz an."
            return f"Das Netz überschneidet sich mit {span.label}."
        parents = self._parents[network.version]
        for parent in parents[bisect_left(parents, Span(start, 0)) :]:
            if parent.start > end:
                break
            if parent.end <= end:
                if parent == Span(start, end):
                    return f"Das gibt es schon als übergeordnetes Netz: {parent.label}."
                return f"Darin liegt schon das übergeordnete Netz {parent.label}."
        return None

    def parent_problem(self, network: Network) -> str | None:
        """Was einem neuen übergeordneten Netz im Weg steht"""
        wanted = Span(int(network.network_address), int(network.broadcast_address))
        for parent in self._parents[network.version]:
            if parent == wanted:
                return f"Das übergeordnete Netz gibt es schon: {parent.label}."
        for span in self._spans[network.version]:
            if span.start > wanted.end:
                break
            if span.end < wanted.start:
                continue
            if span.subnet_id is None:
                return f"Das übergeordnete Netz überschneidet sich mit {span.label}."
            if span == wanted:
                return f"Das gibt es schon als Netz: {span.label}."
            if span.start <= wanted.start and span.end >= wanted.end:
                return f"Es läge im Netz {span.label}, und das nimmt selbst Adressen auf."
        return None


def net_index(
    db: Session, *, skip: int | None = None, skip_parent: int | None = None, public: bool = True
) -> NetIndex:
    index = NetIndex()
    for parent_id, cidr, name in db.execute(
        select(NetParent.id, NetParent.cidr, NetParent.name)
    ).all():
        if parent_id != skip_parent:
            index.add_parent(ipaddress.ip_network(cidr), f"{cidr} ({name})")
    for subnet_id, cidr, name in db.execute(
        select(NetSubnet.id, NetSubnet.cidr, NetSubnet.name)
    ).all():
        if subnet_id != skip:
            index.add(ipaddress.ip_network(cidr), f"{cidr} ({name})", subnet_id)
    if public:
        for cidr in db.scalars(select(NetIpBlock.cidr)):
            index.add(ipaddress.ip_network(cidr), f"{cidr} (öffentlicher Block)")
    return index


def zabbix_addresses(db: Session) -> set[str]:
    """Adressen der überwachten Geräte aus Zabbix (nur die Adressen, keine Namen)."""
    from werkbank.modules.monitoring.zabbix.models import ZbxHost

    found = (host_addresses(row) for row in db.scalars(select(ZbxHost.interfaces)))
    return set().union(*found)


@dataclass
class Dhcp:
    start: int = 0
    end: int = -1

    @classmethod
    def of(cls, subnet: NetSubnet) -> Dhcp:
        if not subnet.dhcp_from or not subnet.dhcp_to:
            return cls()
        return cls(
            int(ipaddress.ip_address(subnet.dhcp_from)), int(ipaddress.ip_address(subnet.dhcp_to))
        )

    @property
    def size(self) -> int:
        return self.end - self.start + 1

    def __contains__(self, address: Address) -> bool:
        return self.start <= int(address) <= self.end


@dataclass
class Outside:
    """Was andere Quellen über Adressen wissen."""

    dns: DnsView
    monitored: set[str]
    # Interfaces der FortiGates
    gates: dict[str, list[GateAddress]] = field(default_factory=dict)

    def addresses(self) -> list[str]:
        return sorted(set(self.dns.names) | self.monitored | set(self.gates), key=_sort_key)

    def seen_hints(self, address: str) -> list[str]:
        """Hinweise zu einer Adresse, die nicht eingetragen ist."""
        out = []
        names = self.dns.names.get(address, [])
        if names:
            out.append(f"Nicht eingetragen, aber {', '.join(names[:3])} zeigt hierher.")
        # Ob Zabbix oder FortiGate, steht nur da, wer es sehen darf (used_hosts.py)
        if address in self.monitored or address in self.gates:
            out.append("Nicht eingetragen, aber ein überwachtes Gerät hat diese Adresse.")
        return out


def outside_view(db: Session) -> Outside:
    return Outside(
        dns=dns_view(db, all_zones=True),
        monitored=zabbix_addresses(db),
        gates=gate_addresses(db),
    )


def _addressable(network: Network, address: Address) -> bool:
    return reserved_text(network, address) is None


def next_free(network: Network, dhcp: Dhcp, taken: set[int]) -> str | None:
    """Erste freie Adresse außerhalb des DHCP-Bereichs, die auch sonst niemand nutzt."""
    first, last = int(network.network_address), int(network.broadcast_address)
    if network.version == 4 and network.prefixlen < 31:
        first, last = first + 1, last - 1
    elif network.version == 6 and network.prefixlen < 127:
        first += 1  # die erste Adresse gehört den Routern (Subnet-Router-Anycast)
    current = first
    while current <= last:
        if dhcp.start <= current <= dhcp.end:
            current = dhcp.end + 1
        elif current in taken:
            current += 1
        else:
            return str(
                ipaddress.IPv4Address(current)
                if network.version == 4
                else ipaddress.IPv6Address(current)
            )
    return None


# --- Lesen ------------------------------------------------------------------------------------


class VlanRef(BaseModel):
    id: int
    number: int
    name: str
    color: str


class VlanChoice(VlanRef):
    """Zur Auswahl am Netz"""

    # None: überall
    site_id: int | None


class ParentRef(BaseModel):
    id: int
    cidr: str
    name: str


class SubnetOut(BaseModel):
    id: int
    # Übergeordnete Netze, in denen es liegt, das größte zuerst
    within: list[ParentRef]
    cidr: str
    version: int
    name: str
    # Nur die Nummer, damit eine vor dem Update geöffnete Seite weiter läuft
    vlan: int | None
    vlan_ref: VlanRef | None
    dhcp_from: str
    dhcp_to: str
    note: str
    area: Ref | None
    site: Ref | None
    responsible: ResponsibleOut | None
    usable: int
    used: int
    # frei zum Vergeben (ohne DHCP-Bereich)
    free: int
    hints: int
    next_free: str | None
    can_edit: bool
    created_at: datetime
    updated_at: datetime
    updated_by: str
    updated_by_oid: str | None


class TodoOut(BaseModel):
    """Eine Adresse mit Hinweisen, zum Klären über der Liste"""

    subnet_id: int
    address: str
    # Leer, wenn die Adresse nicht eingetragen ist
    name: str
    registered: bool
    # Netz- oder Broadcast-Adresse, sie lässt sich nicht vergeben
    reserved: bool
    hints: list[str]


class ParentOut(BaseModel):
    """Übergeordnetes Netz: gliedert nur, Adressen stehen in den Netzen darin."""

    id: int
    within: list[ParentRef]
    cidr: str
    version: int
    name: str
    note: str
    area: Ref | None
    site: Ref | None
    department: DepartmentRef | None
    # Netze darin, über alle Stufen, und wie viel Prozent der Adressen sie belegen
    nets: int
    share: float
    can_edit: bool
    created_at: datetime
    updated_at: datetime
    updated_by: str
    updated_by_oid: str | None


class PublicOut(BaseModel):
    """Öffentlicher Block in der gemeinsamen Liste; gepflegt wird er unter „Öffentliche IPs“."""

    id: int
    cidr: str
    label: str
    provider: str
    # None: keinem Standort zugeordnet
    site: Ref | None
    department: DepartmentRef | None
    usable: int
    used: int


class SubnetsOut(BaseModel):
    subnets: list[SubnetOut]
    # Höchstens TODO_MAX; `todo_total` zählt alle Adressen mit Hinweisen
    todo: list[TodoOut]
    todo_total: int
    parents: list[ParentOut]
    public: list[PublicOut]
    areas: list[Ref]
    # Bereiche, in die die Person Netze legen darf
    own_areas: list[OwnAreaRef]
    sites: list[SiteRef]
    # Zur Auswahl für „Zuständig“
    departments: list[DepartmentRef]
    vlans: list[VlanChoice]
    # Darf die Person ein Netz ohne Bereich anlegen?
    without_area: bool
    can_create: bool
    can_manage: bool
    can_firewall: bool


@dataclass
class Labels:
    """Namen, die zu einem Netz gehören, und was die lesende Person darf."""

    access: NetAccess
    inventory: bool
    sites: dict[int, str]
    departments: dict[int, DepartmentRef]
    # Nur für ältere Einträge ohne Abteilung
    positions: dict[int, InventoryPosition]
    vlans: dict[int, NetVlan]

    def vlan(self, row: NetSubnet) -> VlanRef | None:
        found = self.vlans.get(row.vlan_id or 0)
        if found is None:
            return None
        return VlanRef(id=found.id, number=found.number, name=found.name, color=found.color)

    def responsible(self, row: NetSubnet) -> ResponsibleOut | None:
        return responsible_out(row, self.departments, self.positions, self.inventory)

    def ref(self, names: dict[int, str], key: int | None) -> Ref | None:
        return Ref(id=key, name=names[key]) if key is not None and key in names else None


def _labels(db: Session, user: CurrentUser) -> Labels:
    used = select(NetSubnet.position_id).where(
        NetSubnet.position_id.is_not(None), NetSubnet.department_id.is_(None)
    )
    return Labels(
        access=access_of(db, user),
        inventory=user.has_any_role(*INVENTORY_ROLES),
        sites=site_names(db),
        departments=department_refs(db),
        positions={
            row.id: row
            for row in db.scalars(select(InventoryPosition).where(InventoryPosition.id.in_(used)))
        },
        vlans={
            row.id: row for row in db.scalars(select(NetVlan).order_by(NetVlan.number, NetVlan.id))
        },
    )


@dataclass
class NetState:
    """Stand eines Netzes: seine Adressen und was dort sonst auffällt."""

    network: Network
    dhcp: Dhcp
    hosts: list[NetHost]
    # nicht eingetragen (und nicht im DHCP-Bereich), aber im DNS oder Monitoring
    seen: list[str]

    def next_free(self) -> str | None:
        used = [*(host.address for host in self.hosts), *self.seen]
        taken = {int(ipaddress.ip_address(text)) for text in used}
        return next_free(self.network, self.dhcp, taken)


def _states(
    db: Session, subnets: Iterable[NetSubnet], outside: Outside, *, only: int | None = None
) -> dict[int, NetState]:
    states = {
        row.id: NetState(ipaddress.ip_network(row.cidr), Dhcp.of(row), [], []) for row in subnets
    }
    query = select(NetHost)
    if only is not None:
        query = query.where(NetHost.subnet_id == only)
    known: set[str] = set()
    for host in db.scalars(query):
        known.add(host.address)
        if host.subnet_id in states:
            states[host.subnet_id].hosts.append(host)
    index = NetIndex()
    for key, state in states.items():
        index.add(state.network, "", key)
    for text in outside.addresses():
        if text in known:
            continue
        address = ipaddress.ip_address(text)
        span = index.of(address)
        if span is None or span.subnet_id is None:
            continue
        state = states[span.subnet_id]
        if address not in state.dhcp:
            state.seen.append(text)
    for state in states.values():
        state.hosts.sort(key=lambda host: _sort_key(host.address))
    return states


def free_count(network: Network, dhcp: Dhcp, hosts: Iterable[NetHost]) -> int:
    """Frei zum Vergeben: ohne den DHCP-Bereich und ohne feste Adressen außerhalb davon."""
    fixed = sum(ipaddress.ip_address(host.address) not in dhcp for host in hosts)
    return max(usable(network) - fixed - dhcp.size, 0)


def _subnet_out(
    row: NetSubnet,
    state: NetState,
    outside: Outside,
    labels: Labels,
    oids: dict[uuid.UUID, str],
    tree: Tree,
) -> SubnetOut:
    vlan = labels.vlan(row)
    return SubnetOut(
        id=row.id,
        within=path_refs(tree.subnets[row.id]),
        cidr=row.cidr,
        version=row.version,
        name=row.name,
        vlan=vlan.number if vlan else None,
        vlan_ref=vlan,
        dhcp_from=row.dhcp_from,
        dhcp_to=row.dhcp_to,
        note=row.note,
        area=labels.ref(labels.access.areas, row.area_id),
        site=labels.ref(labels.sites, row.site_id),
        responsible=labels.responsible(row),
        usable=usable(state.network),
        used=len(state.hosts),
        free=free_count(state.network, state.dhcp, state.hosts),
        hints=len(state.seen)
        + sum(
            len(hints_for(ipaddress.ip_address(host.address), True, outside.dns))
            for host in state.hosts
        ),
        next_free=state.next_free(),
        can_edit=labels.access.may_edit(row.area_id),
        created_at=row.created_at,
        updated_at=row.updated_at,
        updated_by=row.updated_by,
        updated_by_oid=oid_of(oids, row.updated_by_id),
    )


def _todo(
    states: dict[int, NetState], outside: Outside, own: set[int]
) -> tuple[list[TodoOut], int]:
    """Adressen mit Hinweisen in der Reihenfolge der Netze: die ersten und wie viele es sind.
    Was die Person übernehmen kann (`own`: Netze, die sie pflegt), steht in used_api.py."""
    out: list[TodoOut] = []
    total = 0
    for subnet_id, state in states.items():
        found: list[tuple[str, NetHost | None]] = [
            (text, None)
            for text in state.seen
            if subnet_id not in own or not _addressable(state.network, ipaddress.ip_address(text))
        ]
        found += [
            (host.address, host)
            for host in state.hosts
            if hints_for(ipaddress.ip_address(host.address), True, outside.dns)
        ]
        total += len(found)
        if len(out) >= TODO_MAX:
            continue
        found.sort(key=lambda item: _sort_key(item[0]))
        for text, host in found[: TODO_MAX - len(out)]:
            address = ipaddress.ip_address(text)
            out.append(
                TodoOut(
                    subnet_id=subnet_id,
                    address=text,
                    name=host.name if host else "",
                    registered=host is not None,
                    reserved=reserved_text(state.network, address) is not None,
                    hints=hints_for(address, True, outside.dns)
                    if host
                    else outside.seen_hints(text),
                )
            )
    return out, total


def path_refs(node: Node) -> list[ParentRef]:
    return [
        ParentRef(id=above.row.id, cidr=above.row.cidr, name=above.row.name)
        for above in node.path()
    ]


def net_tree(db: Session) -> Tree:
    return Tree(db.scalars(select(NetParent)), db.scalars(select(NetSubnet)))


def parent_out(row: NetParent, node: Node, labels: Labels, oids: dict[uuid.UUID, str]) -> ParentOut:
    return ParentOut(
        id=row.id,
        within=path_refs(node),
        cidr=row.cidr,
        version=row.version,
        name=row.name,
        note=row.note,
        area=labels.ref(labels.access.areas, row.area_id),
        site=labels.ref(labels.sites, row.site_id),
        department=labels.departments.get(row.department_id or 0),
        nets=node.nets,
        share=node.share,
        can_edit=labels.access.may_edit(row.area_id),
        created_at=row.created_at,
        updated_at=row.updated_at,
        updated_by=row.updated_by,
        updated_by_oid=oid_of(oids, row.updated_by_id),
    )


def _all_subnets(db: Session) -> list[NetSubnet]:
    def key(row: NetSubnet) -> tuple[int, int]:
        network = ipaddress.ip_network(row.cidr)
        return network.version, int(network.network_address)

    return sorted(db.scalars(select(NetSubnet)), key=key)


def _public(db: Session, labels: Labels) -> list[PublicOut]:
    counts = {
        block_id: int(count)
        for block_id, count in db.execute(
            select(NetIpAddress.block_id, func.count()).group_by(NetIpAddress.block_id)
        ).all()
    }
    return [
        PublicOut(
            id=block.id,
            cidr=block.cidr,
            label=block.label,
            provider=block.provider,
            site=labels.ref(labels.sites, block.site_id),
            department=labels.departments.get(block.department_id or 0),
            usable=usable(ipaddress.ip_network(block.cidr)),
            used=counts.get(block.id, 0),
        )
        for block in sorted(
            db.scalars(select(NetIpBlock)), key=lambda b: _sort_key(b.cidr.split("/")[0])
        )
    ]


def _refs(names: dict[int, str]) -> list[Ref]:
    return [Ref(id=key, name=name) for key, name in names.items()]


@router.get("/netze")
def list_subnets(user: Reader, db: DbDep) -> SubnetsOut:
    rows = _all_subnets(db)
    outside = outside_view(db)
    states = _states(db, rows, outside)
    labels = _labels(db, user)
    parents = list(db.scalars(select(NetParent)))
    tree = Tree(parents, rows)
    oids = user_oids(
        db, [*(row.updated_by_id for row in rows), *(row.updated_by_id for row in parents)]
    )
    access = labels.access
    own = {row.id for row in rows if access.may_edit(row.area_id)}
    todo, todo_total = _todo(states, outside, own)
    return SubnetsOut(
        subnets=[_subnet_out(row, states[row.id], outside, labels, oids, tree) for row in rows],
        todo=todo,
        todo_total=todo_total,
        parents=[
            parent_out(node.row, node, labels, oids)
            for node in tree.nodes
            if isinstance(node.row, NetParent)
        ],
        public=_public(db, labels),
        areas=_refs(access.areas),
        own_areas=access.own_areas(),
        sites=site_refs(db),
        departments=list(labels.departments.values()),
        vlans=[
            VlanChoice(
                id=row.id, number=row.number, name=row.name, color=row.color, site_id=row.site_id
            )
            for row in labels.vlans.values()
        ],
        without_area=access.may_place(None),
        can_create=access.any,
        can_manage=access.admin,
        can_firewall=access.any and user.has_any_role(Role.FORTIGATE_READER),
    )


class SearchHit(BaseModel):
    kind: Literal["intern", "oeffentlich"]
    # Netz oder Block, in dem die Adresse liegt
    net_id: int
    net: str
    # Eintrag der Adresse; None, wenn sie nicht eingetragen ist
    item_id: int | None
    address: str
    text: str


def _like(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


@router.get("/netze/suche")
def search_addresses(
    user: Reader, db: DbDep, q: Annotated[str, Query(min_length=1, max_length=120)]
) -> list[SearchHit]:
    """Adressen nach Adresse, Name, Notiz oder DNS-Name, intern und öffentlich. Bei einer
    ganzen Adresse zusätzlich das Netz, in dem sie liegt."""
    text = plain_text(q, 120)
    if len(text) < 2:
        return []
    nets = {key: cidr for key, cidr in db.execute(select(NetSubnet.id, NetSubnet.cidr)).all()}
    blocks = {key: cidr for key, cidr in db.execute(select(NetIpBlock.id, NetIpBlock.cidr)).all()}
    try:
        wanted = str(ipaddress.ip_address(text))
    except ValueError:
        wanted = ""
    view = dns_view(db, all_zones=True)
    by_dns = {
        address: name
        for address, names in view.names.items()
        for name in names
        if text.lower() in name
    }
    pattern = _like(wanted or text)
    hits: list[SearchHit] = []
    for host in db.scalars(
        select(NetHost).where(
            or_(
                NetHost.address.ilike(pattern, escape="\\"),
                NetHost.name.ilike(pattern, escape="\\"),
                NetHost.note.ilike(pattern, escape="\\"),
                NetHost.purpose.ilike(pattern, escape="\\"),
                NetHost.address.in_(list(by_dns)[:1000]),
            )
        )
    ):
        hits.append(
            SearchHit(
                kind="intern",
                net_id=host.subnet_id,
                net=nets.get(host.subnet_id, ""),
                item_id=host.id,
                address=host.address,
                text=f"{host.name} · {host.purpose}" if host.purpose else host.name,
            )
        )
    for item in db.scalars(
        select(NetIpAddress).where(
            or_(
                NetIpAddress.address.ilike(pattern, escape="\\"),
                NetIpAddress.service.ilike(pattern, escape="\\"),
                NetIpAddress.target.ilike(pattern, escape="\\"),
                NetIpAddress.address.in_(list(by_dns)[:1000]),
            )
        )
    ):
        hits.append(
            SearchHit(
                kind="oeffentlich",
                net_id=item.block_id,
                net=blocks.get(item.block_id, ""),
                item_id=item.id,
                address=item.address,
                text=item.service or item.target,
            )
        )
    known = {hit.address for hit in hits}
    index = net_index(db, public=False)
    for address in [wanted, *by_dns]:
        if not address or address in known:
            continue
        known.add(address)
        span = index.of(ipaddress.ip_address(address))
        if span is not None and span.subnet_id is not None:
            hits.append(
                SearchHit(
                    kind="intern",
                    net_id=span.subnet_id,
                    net=nets.get(span.subnet_id, ""),
                    item_id=None,
                    address=address,
                    text=by_dns.get(address, "nicht eingetragen"),
                )
            )
    hits.sort(key=lambda hit: (hit.address != wanted, _sort_key(hit.address)))
    return hits[:SEARCH_MAX]


# --- Auswahllisten ----------------------------------------------------------------------------


def _maintainer(db: Session, user: CurrentUser) -> NetAccess:
    access = access_of(db, user)
    if not access.any:
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")
    return access


class Choice(BaseModel):
    id: int
    label: str
    detail: str


def _hardware_label(row: InventoryHardware) -> str:
    return row.hostname or row.name


@router.get("/netze/auswahl/hardware")
def hardware_choices(
    user: Reader, db: DbDep, q: Annotated[str, Query(max_length=120)] = ""
) -> list[Choice]:
    """Geräte aus dem IT-Bestand, nur mit Leserecht dort."""
    _maintainer(db, user)
    if not user.has_any_role(*INVENTORY_ROLES):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")
    pattern = _like(plain_text(q, 120))
    return [
        Choice(
            id=row.id,
            label=_hardware_label(row),
            detail=" · ".join(
                part
                for part in (row.name if row.hostname else "", row.inventory_no or "", row.serial)
                if part
            ),
        )
        for row in db.scalars(
            select(InventoryHardware)
            .where(
                InventoryHardware.status == "aktiv",
                or_(
                    InventoryHardware.hostname.ilike(pattern, escape="\\"),
                    InventoryHardware.name.ilike(pattern, escape="\\"),
                    InventoryHardware.inventory_no.ilike(pattern, escape="\\"),
                    InventoryHardware.serial.ilike(pattern, escape="\\"),
                ),
            )
            .order_by(InventoryHardware.hostname, InventoryHardware.name, InventoryHardware.id)
            .limit(20)
        )
    ]


# --- Netze anlegen und ändern -----------------------------------------------------------------


@router.get("/netze/auswahl/zwecke")
def purpose_choices(user: Reader, db: DbDep) -> list[str]:
    """Schon verwendete Zwecke als Vorschläge"""
    return known_purposes(db)


class Placement(DepartmentIn):
    """Wozu ein Netz gehört; gilt beim Einfügen einer Liste für alle Zeilen."""

    area_id: DbId | None = None
    site_id: DbId | None = None


class SubnetIn(Placement):
    cidr: str = Field(min_length=1, max_length=60)
    name: str = Field(min_length=1, max_length=120)
    vlan_id: DbId | None = None
    dhcp_from: str = Field(default="", max_length=60)
    dhcp_to: str = Field(default="", max_length=60)
    note: str = Field(default="", max_length=2000)

    @model_validator(mode="before")
    @classmethod
    def no_number(cls, data: Any) -> Any:
        """Eine vor dem Update geöffnete Seite schickt noch die Nummer. Angenommen, nähme das
        Speichern das VLAN unbemerkt heraus."""
        if isinstance(data, dict) and "vlan" in data:
            # Kein ValueError: Den Text daraus zeigt die Oberfläche nicht
            raise HTTPException(
                status_code=409,
                detail="Die Werkbank wurde aktualisiert. Bitte lade die Seite neu.",
            )
        return data

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        text = plain_text(value, 120)
        if not text:
            raise ValueError("Bitte einen Namen eintragen.")
        return text

    @field_validator("note")
    @classmethod
    def clean_note(cls, value: str) -> str:
        return _note(value, 2000)


def _forbidden() -> HTTPException:
    return HTTPException(status_code=403, detail="Dieses Netz gehört nicht zu deinen Bereichen.")


def _check_area(access: NetAccess, area_id: int | None) -> None:
    """Darf die Person ein Netz oder VLAN in diesen Bereich legen?"""
    if area_id is not None and area_id not in access.areas:
        raise HTTPException(status_code=422, detail="Diesen Bereich gibt es nicht.")
    if not access.may_place(area_id):
        if area_id is None and access.any:
            raise HTTPException(status_code=422, detail="Bitte einen Bereich wählen.")
        raise HTTPException(status_code=403, detail="Diesen Bereich pflegst du nicht.")


def _range_problem(access: NetAccess, network: Network) -> str | None:
    """Wer nur einen Bereich pflegt, bleibt bei privaten Adressen und üblichen Größen. Sonst
    sperrte ein Netz andere Bereiche oder die Pflege der öffentlichen Blöcke."""
    if access.admin or access.editor:
        return None
    if not any(
        net.version == network.version
        and network.prefixlen >= net.prefixlen
        and network.network_address in net
        for net in ALLOWED
    ):
        return "Netze außerhalb der privaten Adressbereiche legt nur an, wer „Pflegen“ hat."
    if network.prefixlen < (16 if network.version == 4 else 48):
        return "So große Netze legt nur an, wer „Pflegen“ hat."
    return None


def _check_range(access: NetAccess, network: Network) -> None:
    if problem := _range_problem(access, network):
        raise HTTPException(status_code=422, detail=problem)


def _check_placement(db: Session, body: Placement) -> None:
    # Standort und Abteilung festhalten, damit sie nicht gleichzeitig gelöscht werden
    check_site(db, body.site_id)
    check_department(db, body.department_id)


def _check_dhcp(network: Network, start: str, end: str) -> tuple[str, str]:
    if not start.strip() and not end.strip():
        return "", ""
    if not start.strip() or not end.strip():
        raise HTTPException(
            status_code=422, detail="Beim DHCP-Bereich fehlt die erste oder die letzte Adresse."
        )
    first, last = parse_address(start), parse_address(end)
    for address in (first, last):
        if address.version != network.version or address not in network:
            raise HTTPException(status_code=422, detail="Der DHCP-Bereich liegt nicht im Netz.")
        if not _addressable(network, address):
            raise HTTPException(
                status_code=422,
                detail="Netz- und Broadcast-Adresse gehören nicht in den DHCP-Bereich.",
            )
    if int(first) > int(last):
        raise HTTPException(
            status_code=422, detail="Die letzte Adresse des DHCP-Bereichs liegt vor der ersten."
        )
    return str(first), str(last)


def _no_overlap(index: NetIndex, network: Network) -> None:
    if problem := index.problem(network):
        raise HTTPException(status_code=409, detail=problem)


def _values(db: Session, row: NetSubnet) -> dict[str, str]:
    from werkbank.modules.network.models import NetArea

    area = db.get(NetArea, row.area_id) if row.area_id else None
    site = db.get(InventorySite, row.site_id) if row.site_id else None
    vlan = db.get(NetVlan, row.vlan_id) if row.vlan_id else None
    return {
        "Netz": row.cidr,
        "Name": row.name,
        "VLAN": vlan_text(vlan) if vlan else "",
        "DHCP-Bereich": f"{row.dhcp_from} bis {row.dhcp_to}" if row.dhcp_from else "",
        "Bereich": area.name if area else "",
        "Standort": site.name if site else "",
        "Zuständig": responsible_text(db, row),
        "Notiz": row.note[:200],
    }


def _log_subnet(
    db: Session,
    user: CurrentUser,
    row: NetSubnet,
    before: dict[str, str] | None,
    after: dict[str, str],
) -> None:
    changes = [
        {"feld": key, "vorher": (before or {}).get(key, ""), "nachher": value}
        for key, value in after.items()
        if (before or {}).get(key, "") != value
    ]
    if before is not None and not changes:
        return
    db.add(
        NetSubnetHistory(
            subnet_id=row.id,
            action="angelegt" if before is None else "geaendert",
            changes=changes,
            by=user.display_name[:200],
            by_id=user.user_id,
        )
    )


def _audit(
    db: Session,
    user: CurrentUser,
    ip: str | None,
    action: str,
    object_type: str,
    object_id: str,
    details: dict[str, Any],
) -> None:
    write_audit(
        db,
        module=MODULE,
        action=action,
        user_id=user.user_id,
        object_type=object_type,
        object_id=object_id,
        ip=ip,
        details=details,
    )


def _audit_many(
    db: Session,
    user: CurrentUser,
    ip: str | None,
    action: str,
    object_type: str,
    details: dict[str, Any],
    lines: list[str],
) -> None:
    """Vorgang über viele Einträge: alle Kennungen und Namen, je 200 in einem Audit-Eintrag.
    Nach dem Löschen steht sonst nirgends mehr, was es war."""
    parts = [lines[start : start + 200] for start in range(0, len(lines), 200)] or [[]]
    for number, part in enumerate(parts, start=1):
        extra = {"teil": f"{number} von {len(parts)}"} if len(parts) > 1 else {}
        values = {**details, "anzahl": len(lines), **extra, "liste": part}
        _audit(db, user, ip, action, object_type, "mehrere", values)


def _audit_vlans(db: Session, user: CurrentUser, ip: str | None, numbers: Numbers) -> None:
    """VLANs, die mit neuen Netzen entstanden sind"""
    if numbers.added:
        lines = [f"{row.id}: {vlan_text(row)}" for row in numbers.added]
        _audit_many(db, user, ip, "netz_vlan.mit_netz_angelegt", "netz_vlan", {}, lines)


def _audit_values(values: dict[str, str]) -> dict[str, Any]:
    """Werte fürs Audit-Log: Notizen sind Freitext und stehen dort nur mit ihrer Länge."""
    out: dict[str, Any] = {key: value for key, value in values.items() if key != "Notiz"}
    out["notiz_zeichen"] = len(values.get("Notiz", ""))
    return out


def _touch(row: NetSubnet | NetHost, user: CurrentUser) -> None:
    row.updated_by = user.display_name[:200]
    row.updated_by_id = user.user_id


def _new_subnet(
    db: Session,
    user: CurrentUser,
    network: Network,
    name: str,
    vlan_id: int | None,
    place: Placement,
    note: str = "",
    dhcp: tuple[str, str] = ("", ""),
) -> NetSubnet:
    row = NetSubnet(
        cidr=str(network),
        version=network.version,
        name=name,
        vlan_id=vlan_id,
        dhcp_from=dhcp[0],
        dhcp_to=dhcp[1],
        note=note,
        area_id=place.area_id,
        site_id=place.site_id,
        department_id=place.department_id,
    )
    _touch(row, user)
    db.add(row)
    _flush(db, "Dieses Netz gibt es schon.")
    _log_subnet(db, user, row, None, _values(db, row))
    return row


@router.post("/netze")
def create_subnet(request: Request, body: SubnetIn, user: Reader, db: DbDep) -> dict[str, int]:
    _maintainer(db, user)
    lock_nets(db)
    access = access_of(db, user)
    _check_area(access, body.area_id)
    network = parse_block(body.cidr, "Das Netz")
    _check_range(access, network)
    dhcp = _check_dhcp(network, body.dhcp_from, body.dhcp_to)
    _no_overlap(net_index(db), network)
    require_department(db, body.department_id)
    _check_placement(db, body)
    check_choice(db, body.vlan_id, body.site_id)
    row = _new_subnet(db, user, network, body.name, body.vlan_id, body, body.note, dhcp)
    _audit(
        db,
        user,
        _ip(request),
        "netz.angelegt",
        "netz",
        str(row.id),
        _audit_values(_values(db, row)),
    )
    db.commit()
    return {"id": row.id}


def _subnet(db: Session, subnet_id: int, *, lock: bool = False) -> NetSubnet:
    row = db.get(NetSubnet, subnet_id, with_for_update=lock or None, populate_existing=lock)
    if row is None:
        raise HTTPException(status_code=404, detail="Dieses Netz gibt es nicht.")
    return row


def _own_subnet(db: Session, user: CurrentUser, subnet_id: int) -> tuple[NetSubnet, NetAccess]:
    """Netz zum Ändern: gesperrt und nur, wenn die Person seinen Bereich pflegt."""
    if not access_of(db, user).may_edit(_subnet(db, subnet_id).area_id):
        raise _forbidden()
    lock_nets(db)
    # Nach dem Warten erneut: Bereich und Freigabe können sich geändert haben
    row = _subnet(db, subnet_id, lock=True)
    access = access_of(db, user)
    if not access.may_edit(row.area_id):
        raise _forbidden()
    return row, access


@router.put("/netze/{subnet_id}")
def update_subnet(
    request: Request, subnet_id: ItemId, body: SubnetIn, user: Reader, db: DbDep
) -> dict[str, int]:
    _own_subnet(db, user, subnet_id)
    require_department(db, body.department_id)
    return change_subnet(request, subnet_id, body, user, db)


def change_subnet(
    request: Request, subnet_id: int, body: SubnetIn, user: CurrentUser, db: Session
) -> dict[str, int]:
    """Auch für den Import: Dort behalten vorhandene Netze ihre Abteilung, auch keine."""
    row, access = _own_subnet(db, user, subnet_id)
    if body.area_id is None or body.area_id != row.area_id:
        _check_area(access, body.area_id)
    network = parse_block(body.cidr, "Das Netz")
    dhcp = _check_dhcp(network, body.dhcp_from, body.dhcp_to)
    if str(network) != row.cidr:
        _check_range(access, network)
        _no_overlap(net_index(db, skip=row.id), network)
        lost = [
            text
            for text in db.scalars(select(NetHost.address).where(NetHost.subnet_id == row.id))
            if (address := ipaddress.ip_address(text)).version != network.version
            or address not in network
            or not _addressable(network, address)
        ]
        if lost:
            raise HTTPException(
                status_code=409,
                detail=f"{len(lost)} eingetragene Adressen passten nicht mehr, z. B. {lost[0]}.",
            )
    _check_placement(db, body)
    check_choice(db, body.vlan_id, body.site_id)
    before = _values(db, row)
    row.cidr = str(network)
    row.version = network.version
    row.name = body.name
    row.vlan_id = body.vlan_id
    row.dhcp_from, row.dhcp_to = dhcp
    row.note = body.note
    row.area_id = body.area_id
    row.site_id = body.site_id
    assign_department(row, body.department_id)
    _touch(row, user)
    _flush(db, "Dieses Netz gibt es schon.")
    after = _values(db, row)
    _log_subnet(db, user, row, before, after)
    details = {"vorher": _audit_values(before), "nachher": _audit_values(after)}
    _audit(db, user, _ip(request), "netz.geaendert", "netz", str(row.id), details)
    db.commit()
    return {"id": row.id}


def move_position(db: Session, user: CurrentUser, old_id: int, new_id: int) -> None:
    """Zwei Stellen werden eine: Netze, an denen noch die alte steht, gehören danach zur neuen,
    mit Verlauf. Ist eine Abteilung gewählt, ändert sich an der Zuständigkeit nichts."""
    lock_nets(db)
    for row in db.scalars(
        select(NetSubnet).where(NetSubnet.position_id == old_id).with_for_update()
    ).all():
        before = _values(db, row)
        row.position_id = new_id
        if row.department_id is None:
            _touch(row, user)
        _log_subnet(db, user, row, before, _values(db, row))


@router.delete("/netze/{subnet_id}")
def delete_subnet(request: Request, subnet_id: ItemId, user: Reader, db: DbDep) -> dict[str, int]:
    row, _ = _own_subnet(db, user, subnet_id)
    count = (
        db.scalar(select(func.count()).select_from(NetHost).where(NetHost.subnet_id == row.id)) or 0
    )
    details = {**_audit_values(_values(db, row)), "adressen": count}
    _audit(db, user, _ip(request), "netz.geloescht", "netz", str(row.id), details)
    drop_history(db, [(ipaddress.ip_network(row.cidr), row.created_at)])
    lock_devices(db)
    with logged(db, user, db.scalars(select(NetHost).where(NetHost.subnet_id == row.id)).all()):
        db.delete(row)
    db.commit()
    return {"adressen": count}


@router.get("/netze/{subnet_id}/verlauf")
def subnet_history(subnet_id: ItemId, user: Reader, db: DbDep) -> list[HistoryOut]:
    row = _subnet(db, subnet_id)
    rows = list(
        db.scalars(
            select(NetSubnetHistory)
            .where(NetSubnetHistory.subnet_id == row.id)
            .order_by(NetSubnetHistory.at.desc(), NetSubnetHistory.id.desc())
            .limit(200)
        )
    )
    oids = user_oids(db, [item.by_id for item in rows])
    return [
        HistoryOut(
            at=item.at,
            action=item.action,
            changes=[HistoryChange(**change) for change in item.changes or []],
            by=item.by,
            by_oid=oid_of(oids, item.by_id),
        )
        for item in rows
    ]


# --- Adressen eines Netzes --------------------------------------------------------------------


class HardwareRef(BaseModel):
    id: int
    label: str
    link: str


class HostOut(BaseModel):
    id: int
    address: str
    name: str
    kind: str
    # Frei gewählt, leer: keiner
    purpose: str
    note: str
    # Rack-Gerät; `device_hidden`: ohne Recht „Racks & Kabel“ nicht zu sehen
    device: DeviceRef | None
    device_hidden: bool
    hardware: HardwareRef | None
    # Ein Gerät ist verknüpft, aber ohne Recht im IT-Bestand nicht zu sehen
    hardware_hidden: bool
    # Verknüpftes Gerät mit Art und Ort oder ein Vorschlag
    behind: BehindOut
    in_dhcp: bool
    dns: DnsOut
    hints: list[str]
    created_at: datetime
    updated_at: datetime
    updated_by: str
    updated_by_oid: str | None


class SeenOut(BaseModel):
    """Nicht eingetragene Adresse, die im DNS oder im Monitoring vorkommt."""

    address: str
    names: list[str]
    hints: list[str]


class UsedOut(Finding):
    """Genutzte Adresse zum Übernehmen: nicht eingetragen oder noch ohne Gerät (used_api.py)"""

    subnet_id: int
    cidr: str
    net: str
    address: str
    # Schon eingetragen: nur das Gerät kommt dazu
    host_id: int | None


def used_rows(
    db: Session,
    user: CurrentUser,
    nets: Iterable[tuple[NetSubnet, NetState]],
    outside: Outside,
) -> list[UsedOut]:
    """Was sich übernehmen lässt, je Netz nach Adresse. Eingetragene Adressen nur, wenn ihr Gerät
    sicher ist; im DHCP-Bereich nie, dort gehört eine Adresse keinem Gerät fest."""
    rows: list[tuple[NetSubnet, str, NetHost | None]] = []
    for net, state in nets:
        found: list[tuple[str, NetHost | None]] = [
            (text, None)
            for text in state.seen
            if _addressable(state.network, ipaddress.ip_address(text))
        ]
        found += [
            (host.address, host)
            for host in state.hosts
            if host.rack_device_id is None
            and host.hardware_id is None
            and host.kind != "reserviert"
            and (host.address in outside.monitored or host.address in outside.gates)
            and ipaddress.ip_address(host.address) not in state.dhcp
        ]
        rows += [(net, *one) for one in sorted(found, key=lambda one: _sort_key(one[0]))]
    findings = find(db, user, [text for _, text, _ in rows], outside.dns.names, outside.gates)
    return [
        UsedOut(
            **findings[text].model_dump(exclude={"name"}),
            name=host.name if host else findings[text].name,
            subnet_id=net.id,
            cidr=net.cidr,
            net=net.name,
            address=text,
            host_id=host.id if host else None,
        )
        for net, text, host in rows
        if host is None or findings[text].level == "sicher"
    ]


class SubnetDetailOut(BaseModel):
    subnet: SubnetOut
    # Standort mit Kurzname und Farbe für die Marke
    site: SiteRef | None
    hosts: list[HostOut]
    seen: list[SeenOut]
    # Dieselben Adressen mit Gerät und Grund, dazu eingetragene, denen nur das Gerät fehlt
    used: list[UsedOut]
    # Alle; `used` sind höchstens USED_MAX
    used_total: int
    next_free: str | None
    # Kacheln zeigen (IPv4 bis 256 Adressen)
    tiles: bool
    kinds: dict[str, str]
    # Interne Zonen, in denen die Person beim Vergeben gleich einen Eintrag anlegen darf
    dns_zones: list[Ref]
    can_pick_hardware: bool
    can_pick_device: bool


class SuggestionOut(BaseModel):
    cidr: str
    # Adresse der Firewall im Netz (wird als Gateway eingetragen)
    gateway: str
    name: str
    vlan: int | None
    device: str
    interface: str
    # leer: kann übernommen werden
    problem: str | None


@router.get("/netze/firewall")
def firewall_suggestions(user: Reader, db: DbDep) -> list[SuggestionOut]:
    """Netze der Interfaces aus dem FortiGate-Abruf, mit dem Grund, wenn eins nicht geht."""
    _maintainer(db, user)
    _need_firewall(user)
    return list(_suggestions(db).values())


@router.get("/netze/{subnet_id}")
def get_subnet(subnet_id: ItemId, user: Reader, db: DbDep) -> SubnetDetailOut:
    row = _subnet(db, subnet_id)
    outside = outside_view(db)
    state = _states(db, [row], outside, only=row.id)[row.id]
    labels = _labels(db, user)
    oids = user_oids(db, [row.updated_by_id, *(host.updated_by_id for host in state.hosts)])
    tree = net_tree(db)
    if row.id not in tree.subnets:  # inzwischen gelöscht
        raise HTTPException(status_code=404, detail="Dieses Netz gibt es nicht.")
    subnet = _subnet_out(row, state, outside, labels, oids, tree)
    devices: dict[int, str] = {}
    if labels.inventory:
        wanted = {host.hardware_id for host in state.hosts if host.hardware_id}
        devices = {
            item.id: _hardware_label(item)
            for item in db.scalars(
                select(InventoryHardware).where(InventoryHardware.id.in_(wanted))
            )
        }
    linked = device_refs(db, user, state.hosts)
    behind = behind_hosts(db, user, state.hosts)
    editor = subnet.can_edit and user.has_any_role(Role.NETZ_EDITOR)
    used = used_rows(db, user, [(row, state)], outside)
    return SubnetDetailOut(
        subnet=subnet,
        site=next((site for site in site_refs(db) if site.id == row.site_id), None),
        hosts=[
            HostOut(
                id=host.id,
                address=host.address,
                name=host.name,
                kind=host.kind,
                purpose=host.purpose,
                note=host.note,
                device=linked.get(host.id),
                device_hidden=host.rack_device_id is not None and host.id not in linked,
                hardware=HardwareRef(
                    id=host.hardware_id,
                    label=devices[host.hardware_id],
                    link=f"/bestand/hardware/{host.hardware_id}",
                )
                if host.hardware_id in devices and host.hardware_id is not None
                else None,
                hardware_hidden=host.hardware_id is not None and not labels.inventory,
                behind=behind[host.id],
                in_dhcp=ipaddress.ip_address(host.address) in state.dhcp,
                dns=_dns_out(host.address, outside.dns),
                hints=hints_for(ipaddress.ip_address(host.address), True, outside.dns),
                created_at=host.created_at,
                updated_at=host.updated_at,
                updated_by=host.updated_by,
                updated_by_oid=oid_of(oids, host.updated_by_id),
            )
            for host in state.hosts
        ],
        seen=[
            SeenOut(
                address=text,
                names=outside.dns.names.get(text, []),
                hints=outside.seen_hints(text),
            )
            for text in state.seen[:SEEN_MAX]
        ],
        used=used[:USED_MAX],
        used_total=len(used),
        next_free=subnet.next_free,
        tiles=state.network.version == 4 and state.network.num_addresses <= TILES_MAX,
        kinds=KIND_TEXT,
        dns_zones=[
            Ref(id=zone.id, name=zone.name)
            for zone in db.scalars(
                select(NetZone).where(NetZone.kind == KIND_INTERNAL).order_by(NetZone.name)
            )
            if not zone.name.endswith((".in-addr.arpa", ".ip6.arpa"))
        ]
        if editor
        else [],
        can_pick_hardware=subnet.can_edit and labels.inventory,
        can_pick_device=subnet.can_edit and may_read_racks(user),
    )


class DnsIn(BaseModel):
    zone_id: DbId
    name: str = Field(min_length=1, max_length=253)


class HostIn(LinkIn):
    address: str = Field(min_length=1, max_length=60)
    name: str = Field(min_length=1, max_length=120)
    kind: HostKind = "vergeben"
    hardware_id: DbId | None = None
    purpose: str = Field(default="", max_length=PURPOSE_MAX)
    note: str = Field(default="", max_length=1000)
    # Nur beim Vergeben: dazu einen A- bzw. AAAA-Eintrag in einer internen Zone anlegen
    dns: DnsIn | None = None

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        text = plain_text(value, 120)
        if not text:
            raise ValueError("Bitte einen Namen eintragen.")
        return text

    @field_validator("purpose")
    @classmethod
    def _purpose(cls, value: str) -> str:
        return clean_purpose(value)

    @field_validator("note")
    @classmethod
    def clean_note(cls, value: str) -> str:
        return _note(value, 1000)


def _host_values(db: Session, host: NetHost) -> dict[str, str]:
    device = db.get(InventoryHardware, host.hardware_id) if host.hardware_id else None
    return {
        "Adresse": host.address,
        "Name": host.name,
        "Art": KIND_TEXT.get(host.kind, host.kind),
        # Vor dem ersten Speichern noch leer
        "Zweck": host.purpose or "",
        LINK_FIELD: link_text(db, host),
        # Den Namen des Geräts sieht nur, wer im IT-Bestand liest; der Verlauf nennt ihn nicht
        HARDWARE_FIELD: f"Gerät Nr. {device.id}" if device else "",
        "Notiz": host.note[:200],
    }


def _host_problem(network: Network, address: Address) -> str | None:
    if address.version != network.version or address not in network:
        return "Die Adresse liegt nicht in diesem Netz."
    reserved = reserved_text(network, address)
    return f"Das ist die {reserved}-Adresse des Netzes." if reserved else None


def _host_address(db: Session, subnet: NetSubnet, value: str, host_id: int | None) -> str:
    address = parse_address(value)
    problem = _host_problem(ipaddress.ip_network(subnet.cidr), address)
    if problem:
        raise HTTPException(status_code=422, detail=problem)
    taken = db.scalars(select(NetHost.id).where(NetHost.address == str(address))).first()
    if taken is not None and taken != host_id:
        raise HTTPException(status_code=409, detail="Diese Adresse ist schon eingetragen.")
    return str(address)


def _check_hardware(
    db: Session, user: CurrentUser, wanted: int | None, current: int | None
) -> int | None:
    """Ohne Recht im IT-Bestand bleibt das Gerät, wie es ist; eine Angabe nimmt der Server dann
    nicht an."""
    if not user.has_any_role(*INVENTORY_ROLES):
        if wanted is not None:
            raise HTTPException(
                status_code=403, detail="Ein Gerät wählen kann nur, wer im IT-Bestand lesen darf."
            )
        return current
    if wanted is not None and wanted != current and db.get(InventoryHardware, wanted) is None:
        raise HTTPException(status_code=422, detail="Dieses Gerät gibt es nicht.")
    return wanted


def _add_dns(db: Session, user: CurrentUser, address: str, body: DnsIn, ip: str | None) -> None:
    """Eintrag in einer internen Zone; das Recht dazu ist das der DNS-Zonen."""
    from werkbank.modules.network.api import RecordIn, add_record

    if not user.has_any_role(Role.NETZ_EDITOR):
        raise HTTPException(status_code=403, detail="DNS-Einträge pflegst du nicht.")
    zone = db.scalars(select(NetZone).where(NetZone.id == body.zone_id).with_for_update()).first()
    if zone is None or zone.kind != KIND_INTERNAL:
        raise HTTPException(status_code=422, detail="Bitte eine interne Zone wählen.")
    kind = "A" if ipaddress.ip_address(address).version == 4 else "AAAA"
    add_record(db, user, zone, RecordIn(name=body.name, type=kind, value=address), ip)


@router.post("/netze/{subnet_id}/adressen")
def create_host(
    request: Request, subnet_id: ItemId, body: HostIn, user: Reader, db: DbDep
) -> dict[str, int]:
    subnet, _ = _own_subnet(db, user, subnet_id)
    lock_devices(db)
    host = add_host(db, user, _ip(request), subnet, body)
    db.commit()
    return {"id": host.id}


def own_subnet(db: Session, user: CurrentUser, subnet_id: int) -> NetSubnet:
    """Netz, in dem die Person Adressen vergeben darf, gesperrt"""
    return _own_subnet(db, user, subnet_id)[0]


def enter_host(
    db: Session, user: CurrentUser, ip: str | None, subnet: NetSubnet, body: HostIn
) -> tuple[NetHost, dict[str, str]]:
    """Adresse samt ihrem Verlauf anlegen; Verlauf des Geräts und Audit-Log schreibt der
    Aufrufer. Zurück kommen auch die eingetragenen Werte."""
    host = NetHost(
        subnet_id=subnet.id,
        address=_host_address(db, subnet, body.address, None),
        name=body.name,
        kind=body.kind,
        hardware_id=_check_hardware(db, user, body.hardware_id, None),
        purpose=body.purpose,
        note=body.note,
    )
    _touch(host, user)
    set_link(db, user, host, body)
    db.add(host)
    _flush(db, "Diese Adresse ist schon eingetragen.")
    if body.dns is not None:
        _add_dns(db, user, host.address, body.dns, ip)
    values = _host_values(db, host)
    _add_history(db, user, host.address, "eingetragen", None, values)
    return host, values


def add_host(
    db: Session, user: CurrentUser, ip: str | None, subnet: NetSubnet, body: HostIn
) -> NetHost:
    """Vergibt eine Adresse, ohne Commit. Netz und Geräte sperrt der Aufrufer."""
    with logged(db, user, [], body.rack_device_id):
        host, values = enter_host(db, user, ip, subnet, body)
    details = {"netz": subnet.cidr, **_audit_values(values)}
    _audit(db, user, ip, "netz_adresse.angelegt", "netz_adresse", str(host.id), details)
    return host


def _own_host(db: Session, user: CurrentUser, host_id: int) -> tuple[NetHost, NetSubnet]:
    _maintainer(db, user)
    lock_nets(db)
    lock_devices(db)
    host = db.get(NetHost, host_id, with_for_update=True, populate_existing=True)
    if host is None:
        raise HTTPException(status_code=404, detail="Diese Adresse ist nicht mehr eingetragen.")
    subnet = _subnet(db, host.subnet_id)
    if not access_of(db, user).may_edit(subnet.area_id):
        raise _forbidden()
    return host, subnet


@router.put("/netze/adressen/{host_id}")
def update_host(
    request: Request, host_id: ItemId, body: HostIn, user: Reader, db: DbDep
) -> dict[str, int]:
    host, subnet = _own_host(db, user, host_id)
    if body.dns is not None:
        raise HTTPException(
            status_code=422, detail="Einen DNS-Eintrag gibt es nur beim Vergeben einer Adresse."
        )
    address = _host_address(db, subnet, body.address, host.id)
    before = _host_values(db, host)
    old = host.address
    with logged(db, user, [host], body.rack_device_id):
        set_link(db, user, host, body)
        host.address = address
        _flush(db, "Diese Adresse ist schon eingetragen.")
    host.name = body.name
    host.kind = body.kind
    host.hardware_id = _check_hardware(db, user, body.hardware_id, host.hardware_id)
    host.purpose = body.purpose
    host.note = body.note
    _touch(host, user)
    after = _host_values(db, host)
    if old != host.address:
        _add_history(db, user, old, "freigegeben", before, None)
        _add_history(db, user, host.address, "eingetragen", None, after)
    else:
        _add_history(db, user, host.address, "geaendert", before, after)
    _audit(
        db,
        user,
        _ip(request),
        "netz_adresse.geaendert",
        "netz_adresse",
        str(host.id),
        {
            "netz": subnet.cidr,
            "vorher": _audit_values(before),
            "nachher": _audit_values(after),
        },
    )
    db.commit()
    return {"id": host.id}


class HostDeviceIn(BaseModel):
    source: Literal["rack", "bestand"]
    id: DbId


def _link_device(
    db: Session, user: CurrentUser, host: NetHost, source: str, device_id: int
) -> tuple[dict[str, str], dict[str, str]]:
    """Verknüpft eine Adresse ohne Gerät und schreibt ihren Verlauf: (vorher, nachher)"""
    before = _host_values(db, host)
    if source == "rack":
        set_link(db, user, host, LinkIn(rack_device_id=device_id))
    else:
        host.hardware_id = _check_hardware(db, user, device_id, host.hardware_id)
    _touch(host, user)
    after = _host_values(db, host)
    _add_history(db, user, host.address, "geaendert", before, after)
    return before, after


@router.post("/netze/adressen/{host_id}/geraet")
def link_host(
    request: Request, host_id: ItemId, body: HostDeviceIn, user: Reader, db: DbDep
) -> dict[str, int]:
    """Gerät an einer Adresse, die noch keins hat (Vorschlag mit demselben Namen übernehmen)"""
    host, subnet = _own_host(db, user, host_id)
    if host.rack_device_id is not None or host.hardware_id is not None:
        raise HTTPException(
            status_code=409, detail="Mit dieser Adresse ist inzwischen ein Gerät verknüpft."
        )
    with logged(db, user, [], body.id if body.source == "rack" else None):
        before, after = _link_device(db, user, host, body.source, body.id)
    _audit(
        db,
        user,
        _ip(request),
        "netz_adresse.geaendert",
        "netz_adresse",
        str(host.id),
        {
            "netz": subnet.cidr,
            "vorher": _audit_values(before),
            "nachher": _audit_values(after),
        },
    )
    db.commit()
    return {"id": host.id}


@router.delete("/netze/adressen/{host_id}")
def delete_host(request: Request, host_id: ItemId, user: Reader, db: DbDep) -> dict[str, bool]:
    host, subnet = _own_host(db, user, host_id)
    values = _host_values(db, host)
    _add_history(db, user, host.address, "freigegeben", values, None)
    _audit(
        db,
        user,
        _ip(request),
        "netz_adresse.freigegeben",
        "netz_adresse",
        str(host.id),
        {"netz": subnet.cidr, **_audit_values(values)},
    )
    with logged(db, user, [host]):
        db.delete(host)
    db.commit()
    return {"deleted": True}


# --- Liste einfügen ---------------------------------------------------------------------------


class ListRow(BaseModel):
    line: int
    # Netz bzw. Adresse, wie sie gespeichert würde (oder wie eingegeben, wenn sie nicht stimmt)
    value: str
    name: str
    vlan: int | None = None
    note: str
    problem: str | None


class ListPreview(BaseModel):
    rows: list[ListRow]
    problems: int
    # Nummern, die es am Standort noch nicht gibt: Diese VLANs entstehen mit
    new_vlans: list[int] = []


HEADINGS = {"netz", "subnetz", "subnet", "cidr", "prefix", "präfix", "network"}
HOST_HEADINGS = {"adresse", "ip", "ip-adresse", "address"}


def split_lines(text: str, headings: set[str]) -> list[tuple[int, list[str]]]:
    """Zeilen einer eingefügten Liste: Tabulator (aus Excel), sonst Semikolon, sonst Komma.
    Leere Zeilen und eine Kopfzeile fallen weg."""
    out: list[tuple[int, list[str]]] = []
    for number, line in enumerate(text.splitlines(), start=1):
        if not line.strip():
            continue
        separator = next((char for char in ("\t", ";", ",") if char in line), "\t")
        cells = [plain_text(cell.strip().strip('"'), 300) for cell in line.split(separator)]
        if not out and cells[0].lower() in headings:
            continue
        out.append((number, cells))
    if not out:
        raise HTTPException(status_code=422, detail="Die Liste ist leer.")
    if len(out) > LIST_ROWS_MAX:
        raise HTTPException(status_code=422, detail=f"Höchstens {LIST_ROWS_MAX} Zeilen auf einmal.")
    return out


def _vlan(value: str) -> int | None:
    """VLAN-Nummer aus „20“ oder „VLAN 20“; ValueError, wenn es keine ist."""
    text = re.sub(r"^vlan\s*", "", value.strip(), flags=re.IGNORECASE)
    if not text:
        return None
    if not re.fullmatch(r"[0-9]{1,4}", text) or not 1 <= int(text) <= VLAN_MAX:
        raise ValueError(value)
    return int(text)


def subnet_rows(
    index: NetIndex,
    text: str,
    access: NetAccess,
    numbers: Numbers | None = None,
    site_id: int | None = None,
) -> list[ListRow]:
    """Spalten: Netz, Name, VLAN, Notiz. Prüft gegen vorhandene Netze und die Zeilen davor."""
    rows = []
    if numbers is not None:
        numbers.load()
    for number, cells in split_lines(text, HEADINGS):
        cells = [*cells, "", "", ""][: max(4, len(cells))]
        value, name, problem, vlan = cells[0], cells[1][:120], None, None
        try:
            vlan = _vlan(cells[2])
            if numbers is not None and vlan is not None:
                numbers.find(vlan, site_id)
        except HTTPException as exc:
            problem = str(exc.detail)
        except ValueError:
            problem = "Das VLAN ist keine Zahl von 1 bis 4094."
        try:
            network = parse_block(value, "Das Netz")
            value = str(network)
            if trouble := index.problem(network):
                problem = trouble
            else:
                index.add(network, f"{value} (Zeile {number})")
                problem = _range_problem(access, network) or problem
        except HTTPException as exc:
            problem = str(exc.detail)
        if problem is None and not name:
            problem = "Der Name fehlt."
        rows.append(
            ListRow(
                line=number,
                value=value[:60],
                name=name,
                vlan=vlan,
                note=cells[3][:300],
                problem=problem,
            )
        )
    return rows


class SubnetListIn(Placement):
    text: str = Field(min_length=1, max_length=LIST_TEXT_MAX)


def _preview(rows: list[ListRow]) -> ListPreview:
    return ListPreview(rows=rows, problems=sum(row.problem is not None for row in rows))


def _all_good(rows: list[ListRow]) -> None:
    """Alles oder nichts: eine Zeile mit Fehler hält die ganze Liste auf."""
    bad = next((row for row in rows if row.problem), None)
    if bad is not None:
        raise HTTPException(status_code=409, detail=f"Zeile {bad.line}: {bad.problem}")


@router.post("/netze/liste/preview")
def subnet_list_preview(body: SubnetListIn, user: Reader, db: DbDep) -> ListPreview:
    access = access_of(db, user)
    _check_area(access, body.area_id)
    require_department(db, body.department_id)
    numbers = Numbers(db, user)
    out = _preview(subnet_rows(net_index(db), body.text, access, numbers, body.site_id))
    wanted = {row.vlan for row in out.rows if row.vlan is not None and row.problem is None}
    out.new_vlans = [nr for nr in sorted(wanted) if numbers.find(nr, body.site_id) is None]
    return out


@router.post("/netze/liste/apply")
def subnet_list_apply(
    request: Request, body: SubnetListIn, user: Reader, db: DbDep
) -> dict[str, int]:
    _maintainer(db, user)
    lock_nets(db)
    access = access_of(db, user)
    _check_area(access, body.area_id)
    numbers = Numbers(db, user)
    rows = subnet_rows(net_index(db), body.text, access, numbers, body.site_id)
    _all_good(rows)
    require_department(db, body.department_id)
    _check_placement(db, body)
    lines = []
    for row in rows:
        network = ipaddress.ip_network(row.value)
        vlan_id = numbers.get(row.vlan, body.site_id, body.area_id, body.department_id)
        new = _new_subnet(db, user, network, row.name, vlan_id, body, note=row.note)
        lines.append(f"{new.id}: {new.cidr} {new.name}")
    _audit_vlans(db, user, _ip(request), numbers)
    _audit_many(db, user, _ip(request), "netz.liste_eingefuegt", "netz", {}, lines)
    db.commit()
    return {"count": len(rows)}


def host_rows(network: Network, known: set[str], text: str) -> list[ListRow]:
    """Spalten: Adresse, Name, Notiz."""
    rows = []
    seen: set[str] = set()
    for number, cells in split_lines(text, HOST_HEADINGS):
        cells = [*cells, "", ""][: max(3, len(cells))]
        value, name, problem = cells[0], cells[1][:120], None
        try:
            address = parse_address(value)
            value = str(address)
            problem = _host_problem(network, address)
            if problem is None and value in known:
                problem = "Diese Adresse ist schon eingetragen."
            if problem is None and value in seen:
                problem = "Diese Adresse steht schon weiter oben in der Liste."
            seen.add(value)
        except HTTPException as exc:
            problem = str(exc.detail)
        if problem is None and not name:
            problem = "Der Name fehlt."
        rows.append(
            ListRow(line=number, value=value[:60], name=name, note=cells[2][:300], problem=problem)
        )
    return rows


class HostListIn(BaseModel):
    text: str = Field(min_length=1, max_length=LIST_TEXT_MAX)


def _host_list(db: Session, subnet: NetSubnet, body: HostListIn) -> list[ListRow]:
    known = set(db.scalars(select(NetHost.address).where(NetHost.subnet_id == subnet.id)))
    return host_rows(ipaddress.ip_network(subnet.cidr), known, body.text)


@router.post("/netze/{subnet_id}/adressen/liste/preview")
def host_list_preview(subnet_id: ItemId, body: HostListIn, user: Reader, db: DbDep) -> ListPreview:
    subnet, _ = _own_subnet(db, user, subnet_id)
    return _preview(_host_list(db, subnet, body))


@router.post("/netze/{subnet_id}/adressen/liste/apply")
def host_list_apply(
    request: Request, subnet_id: ItemId, body: HostListIn, user: Reader, db: DbDep
) -> dict[str, int]:
    subnet, _ = _own_subnet(db, user, subnet_id)
    rows = _host_list(db, subnet, body)
    _all_good(rows)
    for row in rows:
        host = NetHost(subnet_id=subnet.id, address=row.value, name=row.name, note=row.note)
        host.kind = "vergeben"
        _touch(host, user)
        db.add(host)
        _add_history(db, user, host.address, "eingetragen", None, _host_values(db, host))
    _flush(db, "Eine der Adressen ist inzwischen eingetragen.")
    _audit_many(
        db,
        user,
        _ip(request),
        "netz_adresse.liste_eingefuegt",
        "netz",
        {"netz": subnet.cidr},
        [f"{row.value} {row.name}" for row in rows],
    )
    db.commit()
    return {"count": len(rows)}


# --- Aus der Firewall -------------------------------------------------------------------------


def _need_firewall(user: CurrentUser) -> None:
    if not user.has_any_role(Role.FORTIGATE_READER):
        raise HTTPException(
            status_code=403, detail="Netze der Firewall sieht nur, wer FortiGate lesen darf."
        )


def _suggestions(db: Session) -> dict[str, SuggestionOut]:
    from werkbank.modules.monitoring.fortigate.collector import latest_snapshot
    from werkbank.modules.monitoring.fortigate.models import FgDevice

    index = net_index(db)
    existing = set(db.scalars(select(NetSubnet.cidr)))
    out: dict[str, SuggestionOut] = {}
    for device in db.scalars(
        select(FgDevice).where(FgDevice.enabled.is_(True)).order_by(FgDevice.position, FgDevice.id)
    ):
        snapshot = latest_snapshot(db, device.id)
        data = snapshot.data if snapshot is not None else None
        for item in (data.get("interfaces") or []) if isinstance(data, dict) else []:
            if not isinstance(item, dict):
                continue
            try:
                address = ipaddress.ip_interface(str(item.get("ip") or ""))
            except ValueError:
                continue
            network = address.network
            if network.num_addresses <= 2 or address.ip.is_global or _documentation(address.ip):
                continue  # einzelne Adressen, Tunnel und öffentliche Netze gehören nicht hierher
            cidr = str(network)
            try:
                parse_block(cidr, "Das Netz")
            except HTTPException:
                continue
            if cidr in out:
                continue
            name = plain_text(item.get("name"), 120)
            problem = "Ist schon eingetragen." if cidr in existing else index.problem(network)
            out[cidr] = SuggestionOut(
                cidr=cidr,
                gateway=str(address.ip) if _addressable(network, address.ip) else "",
                name=plain_text(item.get("alias"), 120) or name or cidr,
                vlan=interface_vlan(item),
                device=device.name,
                interface=name,
                problem=problem,
            )
    return dict(sorted(out.items(), key=lambda pair: _sort_key(pair[0].split("/")[0])))


class FirewallPick(BaseModel):
    cidr: str = Field(min_length=1, max_length=60)
    name: str = Field(min_length=1, max_length=120)
    vlan: int | None = Field(default=None, ge=1, le=VLAN_MAX)


class FirewallIn(Placement):
    items: list[FirewallPick] = Field(min_length=1, max_length=LIST_ROWS_MAX)


@router.post("/netze/firewall/apply")
def firewall_apply(request: Request, body: FirewallIn, user: Reader, db: DbDep) -> dict[str, int]:
    _need_firewall(user)
    _maintainer(db, user)
    lock_nets(db)
    _check_area(access_of(db, user), body.area_id)
    known = _suggestions(db)
    index = net_index(db)
    require_department(db, body.department_id)
    _check_placement(db, body)
    numbers = Numbers(db, user)
    lines = []
    for pick in body.items:
        found = known.get(pick.cidr)
        if found is None:
            raise HTTPException(
                status_code=409, detail=f"{pick.cidr[:60]} steht nicht mehr in der Firewall."
            )
        network = ipaddress.ip_network(found.cidr)
        _no_overlap(index, network)
        index.add(network, found.cidr)
        name = plain_text(pick.name, 120) or found.name
        # Ein neues VLAN heißt wie sein Interface
        vlan_id = numbers.get(pick.vlan, body.site_id, body.area_id, body.department_id, found.name)
        row = _new_subnet(db, user, network, name, vlan_id, body)
        lines.append(f"{row.id}: {row.cidr} {row.name}")
        if found.gateway:
            host = NetHost(
                subnet_id=row.id, address=found.gateway, name="Firewall", kind="gateway", note=""
            )
            _touch(host, user)
            db.add(host)
            _add_history(db, user, host.address, "eingetragen", None, _host_values(db, host))
    _flush(db, "Eine Gateway-Adresse ist schon eingetragen.")
    _audit_vlans(db, user, _ip(request), numbers)
    _audit_many(db, user, _ip(request), "netz.aus_firewall", "netz", {}, lines)
    db.commit()
    return {"count": len(body.items)}


# --- Excel ------------------------------------------------------------------------------------


class ExportIn(BaseModel):
    # None: alle Netze
    ids: list[ItemId] | None = Field(default=None, max_length=MAX_IDS)
    # Übergeordnete Netze, die zur Suche passen; die um die Netze herum kommen immer mit
    parent_ids: list[ItemId] = Field(default=[], max_length=MAX_IDS)


def _parent_sheet(
    tree: Tree, labels: Labels, subnets: set[int] | None, extra: list[int]
) -> list[list[Cell]]:
    """Alle übergeordneten Netze, bei einer Auswahl nur die um ihre Netze herum"""
    around = (
        None
        if subnets is None
        else {above.row.id for key in subnets for above in tree.subnets[key].path()} | set(extra)
    )
    rows: list[list[Cell]] = [
        [
            "Übergeordnetes Netz",
            "Name",
            "Standort",
            "Bereich",
            "Zuständig",
            "Netze darin",
            "Verplant in %",
            "Liegt in",
            "Notiz",
        ]
    ]
    for node in tree.nodes:
        if not isinstance(node.row, NetParent):
            continue
        if around is not None and node.row.id not in around:
            continue
        out = parent_out(node.row, node, labels, {})
        rows.append(
            [
                out.cidr,
                out.name,
                out.site.name if out.site else None,
                out.area.name if out.area else None,
                out.department.name if out.department else None,
                out.nets,
                round(out.share, 1),
                ", ".join(above.cidr for above in out.within) or None,
                out.note or None,
            ]
        )
    return rows


@router.post("/netze/export")
def export_subnets(request: Request, body: ExportIn, user: Reader, db: DbDep) -> Response:
    wanted = None if body.ids is None else set(body.ids)
    everything = _all_subnets(db)
    # Aus denselben Zeilen: Ein inzwischen gelöschtes Netz fehlte sonst im Baum
    tree = Tree(db.scalars(select(NetParent)), everything)
    rows = [row for row in everything if wanted is None or row.id in wanted]
    outside = outside_view(db)
    states = _states(db, rows, outside)
    hosts = [host for row in rows for host in states[row.id].hosts]
    linked = device_refs(db, user, hosts)
    behind = behind_hosts(db, user, hosts)
    labels = _labels(db, user)
    nets: list[list[Cell]] = [
        [
            "Netz",
            "Name",
            "VLAN",
            "VLAN-Name",
            "Standort",
            "Bereich",
            "Zuständig",
            "DHCP von",
            "DHCP bis",
            "Vergeben",
            "Frei",
            "Liegt in",
            "Notiz",
        ]
    ]
    addresses: list[list[Cell]] = [
        [
            "Adresse",
            "Netz",
            "Name",
            "Zweck",
            "Gerät",
            "Geräteart",
            "Ort",
            "Anschluss",
            "Art",
            "DNS",
            "Hinweise",
            "Notiz",
        ]
    ]
    for row in rows:
        out = _subnet_out(row, states[row.id], outside, labels, {}, tree)
        nets.append(
            [
                out.cidr,
                out.name,
                out.vlan,
                out.vlan_ref.name if out.vlan_ref else None,
                out.site.name if out.site else None,
                out.area.name if out.area else None,
                responsible_cell(out.responsible),
                out.dhcp_from or None,
                out.dhcp_to or None,
                out.used,
                # sehr große Netze (IPv6) sprengen die Zahl in Excel
                out.free if out.version == 4 else None,
                ", ".join(above.cidr for above in out.within) or None,
                out.note or None,
            ]
        )
        for host in states[row.id].hosts:
            device = linked.get(host.id)
            hints = hints_for(ipaddress.ip_address(host.address), True, outside.dns)
            addresses.append(
                [
                    host.address,
                    row.cidr,
                    host.name,
                    host.purpose or None,
                    *device_cells(behind[host.id]),
                    (device.port or None) if device else None,
                    KIND_TEXT.get(host.kind, host.kind),
                    ", ".join(outside.dns.names.get(host.address, [])) or None,
                    " ".join(hints) or None,
                    host.note or None,
                ]
            )
    chosen = None if wanted is None else {row.id for row in rows}
    parents = _parent_sheet(tree, labels, chosen, body.parent_ids)
    details = {
        "netze": len(rows),
        "adressen": len(addresses) - 1,
        "uebergeordnete": len(parents) - 1,
    }
    _audit(db, user, _ip(request), "netze.exportiert", "netz", "mehrere", details)
    db.commit()
    return download(
        [
            Sheet(name="Netze", rows=nets),
            Sheet(name="Adressen", rows=addresses),
            Sheet(name="Übergeordnete Netze", rows=parents),
        ],
        "netze.xlsx",
    )


# --- Mehrfachbearbeitung: Netze ---------------------------------------------------------------


class SubnetBulk(BaseModel):
    ids: list[ItemId] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["bereich", "standort", "abteilung", "vlan", "loeschen"]
    # Neuer Bereich, Standort, neue Abteilung oder neues VLAN; None: keins
    value: DbId | None = None


FOREIGN = "gehört nicht zu deinen Bereichen"


def _bulk_target(db: Session, access: NetAccess, body: SubnetBulk) -> str:
    """Neuer Wert als Text; prüft, ob es ihn gibt und die Person ihn setzen darf."""
    if body.action == "bereich":
        _check_area(access, body.value)
        return access.areas.get(body.value or 0, "ohne Bereich")
    if body.action == "standort" and body.value is not None:
        _check_placement(db, Placement(site_id=body.value))
        return site_names(db)[body.value]
    if body.action == "abteilung":
        require_department(db, body.value)
        return department_names(db).get(body.value or 0, "ohne")
    if body.action == "vlan" and body.value is not None:
        check_choice(db, body.value, None)
        return vlan_text(db.get_one(NetVlan, body.value))
    return "ohne"


def _host_counts(db: Session, subnets: set[int]) -> dict[int, int]:
    return {
        key: int(count)
        for key, count in db.execute(
            select(NetHost.subnet_id, func.count())
            .where(NetHost.subnet_id.in_(subnets))
            .group_by(NetHost.subnet_id)
        ).all()
    }


def _subnet_plan(db: Session, access: NetAccess, body: SubnetBulk) -> tuple[Plan, list[NetSubnet]]:
    target = _bulk_target(db, access, body)
    found = list(
        db.scalars(select(NetSubnet).where(NetSubnet.id.in_(set(body.ids))).order_by(NetSubnet.id))
    )
    plan = Plan(delete=body.action == "loeschen")
    known = {row.id for row in found}
    for missing in dict.fromkeys(body.ids):
        if missing not in known:
            plan.add_blocked(missing, "gibt es nicht mehr")
    counts = _host_counts(db, known)
    sites = site_names(db)
    vlans = {row.id: row for row in db.scalars(select(NetVlan))}
    for row in found:
        title = f"{row.cidr} {row.name}"
        vlan = vlans.get(row.vlan_id or 0)
        wanted = vlans.get(body.value or 0) if body.action == "vlan" else None
        if not access.may_edit(row.area_id):
            plan.add_blocked(row.id, FOREIGN)
        elif body.action == "standort" and vlan and not same_place(vlan.site_id, body.value):
            plan.add_blocked(row.id, "hat ein VLAN eines anderen Standorts")
        elif wanted and not same_place(wanted.site_id, row.site_id):
            plan.add_blocked(row.id, "liegt an einem anderen Standort als das VLAN")
        elif body.action == "loeschen":
            number = counts.get(row.id, 0)
            text = "1 Adresse" if number == 1 else f"{number} Adressen"
            plan.add_change(row.id, title, text, "gelöscht")
        else:
            current, before = {
                "bereich": (row.area_id, access.areas.get(row.area_id or 0, "ohne Bereich")),
                "standort": (row.site_id, sites.get(row.site_id or 0, "ohne")),
                "abteilung": (row.department_id, responsible_text(db, row) or "ohne"),
                "vlan": (row.vlan_id, vlan_text(vlan) if vlan else "ohne"),
            }[body.action]
            # Eine ältere Stelle ist noch eingetragen: „ohne“ ändert dann etwas
            old = body.action == "abteilung" and body.value is None and row.position_id is not None
            if current == body.value and not old:
                plan.same.append(row.id)
            else:
                plan.add_change(row.id, title, before, target)
    return plan, found


@router.post("/netze/bulk/preview")
def subnet_bulk_preview(body: SubnetBulk, user: Reader, db: DbDep) -> BulkPreview:
    plan, _ = _subnet_plan(db, _maintainer(db, user), body)
    preview = plan.preview(len(set(body.ids)))
    if body.action == "loeschen" and plan.change:
        preview.warning = "Mit den Netzen verschwinden auch ihre Adressen und deren Verlauf."
    return preview


@router.post("/netze/bulk/apply")
def subnet_bulk_apply(
    request: Request, body: SubnetBulk, user: Reader, db: DbDep, settings: SettingsDep
) -> BulkResult:
    _maintainer(db, user)
    lock_nets(db)
    plan, _ = _subnet_plan(db, _maintainer(db, user), body)
    return run_bulk(db, settings, "netz.subnetz", user, body, _ip(request), plan)


@register_bulk("netz.subnetz", SubnetBulk, ("Netz", "Netze"), "/bestand/netz/netze", READ_ROLES)
def _apply_subnets(
    db: Session, settings: Settings, user: CurrentUser, body: SubnetBulk, ip: str | None
) -> BulkResult:
    lock_nets(db, BULK_WAIT_SECONDS)
    lock_devices(db, BULK_WAIT_SECONDS)
    # Rechte je Netz jetzt prüfen, auch wenn die Aktion erst später im Hintergrund läuft
    plan, found = _subnet_plan(db, _maintainer(db, user), body)
    chosen = set(plan.change)
    plan_hosts = _host_counts(db, chosen) if body.action == "loeschen" else {}
    gone: list[tuple[Network, datetime]] = []
    lines: list[str] = []
    deleted = chosen if body.action == "loeschen" else set()
    hosts = db.scalars(select(NetHost).where(NetHost.subnet_id.in_(deleted))).all()
    with logged(db, user, hosts):
        for row in found:
            if row.id not in chosen:
                continue
            if body.action == "loeschen":
                gone.append((ipaddress.ip_network(row.cidr), row.created_at))
                lines.append(
                    f"{row.id}: {row.cidr} {row.name}, Adressen: {plan_hosts.get(row.id, 0)}"
                )
                db.delete(row)
                continue
            before = _values(db, row)
            if body.action == "bereich":
                row.area_id = body.value
            elif body.action == "standort":
                row.site_id = body.value
            elif body.action == "vlan":
                row.vlan_id = body.value
            elif body.value is None:
                clear_responsible(row)
            else:
                assign_department(row, body.value)
            _touch(row, user)
            _log_subnet(db, user, row, before, _values(db, row))
            lines.append(f"{row.id}: {row.cidr} {row.name}")
    if gone:
        drop_history(db, gone)
    result = plan.result()
    details = {"wert": body.value, "gleich": result.unchanged}
    _audit_many(db, user, ip, f"netz.mehrfach_{body.action}", "netz", details, lines)
    db.commit()
    return result


# --- Mehrfachbearbeitung: Adressen ------------------------------------------------------------


class HostBulk(BaseModel):
    ids: list[ItemId] = Field(min_length=1, max_length=MAX_IDS)
    # verknuepfen: je Adresse mit dem einzigen Gerät, das genau so heißt
    action: Literal["art", "zweck", "verknuepfen", "freigeben"]
    kind: HostKind = "vergeben"
    # Bei „zweck“; leer: Zweck entfernen
    purpose: str = Field(default="", max_length=PURPOSE_MAX)

    @field_validator("purpose")
    @classmethod
    def _purpose(cls, value: str) -> str:
        return clean_purpose(value)


def _host_plan(
    db: Session, user: CurrentUser, body: HostBulk
) -> tuple[Plan, list[NetHost], dict[int, BehindDevice]]:
    access = _maintainer(db, user)
    found = db.execute(
        select(NetHost, NetSubnet.area_id)
        .join(NetSubnet, NetSubnet.id == NetHost.subnet_id)
        .where(NetHost.id.in_(set(body.ids)))
        .order_by(NetHost.id)
    ).all()
    plan = Plan(delete=body.action == "freigeben")
    known = {host.id for host, _ in found}
    hints = suggested(db, user, [host for host, _ in found]) if body.action == "verknuepfen" else {}
    for missing in dict.fromkeys(body.ids):
        if missing not in known:
            plan.add_blocked(missing, "ist nicht mehr eingetragen")
    for host, area_id in found:
        title = f"{host.address} {host.name}"
        now = KIND_TEXT.get(host.kind, host.kind)
        if not access.may_edit(area_id):
            plan.add_blocked(host.id, FOREIGN)
        elif body.action == "freigeben":
            plan.add_change(host.id, title, now, "frei")
        elif body.action == "verknuepfen":
            if host.id in hints:
                plan.add_change(host.id, title, "kein Gerät", hints[host.id].name)
            elif host.rack_device_id is not None or host.hardware_id is not None:
                plan.add_blocked(host.id, "hat schon ein Gerät")
            else:
                plan.add_blocked(host.id, "kein Gerät heißt eindeutig genauso")
        elif body.action == "zweck":
            if host.purpose == body.purpose:
                plan.same.append(host.id)
            else:
                plan.add_change(
                    host.id, title, host.purpose or NO_PURPOSE, body.purpose or NO_PURPOSE
                )
        elif host.kind == body.kind:
            plan.same.append(host.id)
        else:
            plan.add_change(host.id, title, now, KIND_TEXT[body.kind])
    return plan, [host for host, _ in found], hints


@router.post("/netze/adressen/bulk/preview")
def host_bulk_preview(body: HostBulk, user: Reader, db: DbDep) -> BulkPreview:
    plan, _, _ = _host_plan(db, user, body)
    return plan.preview(len(set(body.ids)))


@router.post("/netze/adressen/bulk/apply")
def host_bulk_apply(
    request: Request, body: HostBulk, user: Reader, db: DbDep, settings: SettingsDep
) -> BulkResult:
    _maintainer(db, user)
    lock_nets(db)
    plan, _, _ = _host_plan(db, user, body)
    return run_bulk(db, settings, "netz.adresse", user, body, _ip(request), plan)


@register_bulk("netz.adresse", HostBulk, ("Adresse", "Adressen"), "/bestand/netz/netze", READ_ROLES)
def _apply_hosts(
    db: Session, settings: Settings, user: CurrentUser, body: HostBulk, ip: str | None
) -> BulkResult:
    lock_nets(db, BULK_WAIT_SECONDS)
    lock_devices(db, BULK_WAIT_SECONDS)
    plan, found, hints = _host_plan(db, user, body)
    chosen = set(plan.change)
    lines = []
    gone = [host for host in found if host.id in chosen] if body.action == "freigeben" else []
    racks = [hint.id for hint in hints.values() if hint.source == "rack"]
    with logged(db, user, gone, *racks):
        for host in found:
            if host.id not in chosen:
                continue
            lines.append(f"{host.address} {host.name}")
            if body.action == "verknuepfen":
                _link_device(db, user, host, hints[host.id].source, hints[host.id].id)
                continue
            before = _host_values(db, host)
            if body.action == "freigeben":
                _add_history(db, user, host.address, "freigegeben", before, None)
                db.delete(host)
                continue
            if body.action == "zweck":
                host.purpose = body.purpose
            else:
                host.kind = body.kind
            _touch(host, user)
            _add_history(db, user, host.address, "geaendert", before, _host_values(db, host))
    result = plan.result()
    details = {
        "art": body.kind if body.action == "art" else None,
        "zweck": body.purpose if body.action == "zweck" else None,
        "gleich": result.unchanged,
    }
    action = f"netz_adresse.mehrfach_{body.action}"
    _audit_many(db, user, ip, action, "netz_adresse", details, lines)
    db.commit()
    return result
