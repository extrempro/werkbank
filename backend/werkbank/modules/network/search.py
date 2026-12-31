"""Suche im Netz: Netze (auch übergeordnete), VLANs, Adressen, öffentliche IPs und DNS."""

import ipaddress
from dataclasses import replace

from sqlalchemy import ColumnElement, case, func, select
from sqlalchemy.types import String

from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.inventory.models import InventorySite
from werkbank.modules.network.ips import READ_ROLES as PUBLIC_ROLES
from werkbank.modules.network.models import (
    KIND_INTERNAL,
    PURPOSE_TEXT,
    NetHost,
    NetIpAddress,
    NetIpBlock,
    NetParent,
    NetRecord,
    NetSubnet,
    NetVlan,
    NetZone,
)
from werkbank.modules.network.service import fqdn_of
from werkbank.modules.network.subnets import KIND_TEXT, READ_ROLES, net_index

MODULE = "Netz"
VALUE_MAX = 120


def network_search(ctx: SearchContext) -> list[SearchHit]:
    """Mit denselben Rollen wie die Seiten; öffentliche IPs und DNS ohne die reine Verwaltung."""
    wanted = _address(ctx.text)
    if wanted is not None:
        # Gespeichert ist die kurze Schreibweise, z. B. „fd00::1“
        ctx = replace(ctx, text=str(wanted), words=(str(wanted),))
    hits: list[SearchHit] = []
    if ctx.user.has_any_role(*READ_ROLES):
        hits += [*_vlans(ctx), *_parents(ctx), *_subnets(ctx, wanted), *_hosts(ctx)]
    if ctx.user.has_any_role(*PUBLIC_ROLES):
        hits += [*_public(ctx), *_zones(ctx), *_records(ctx)]
    return hits


def _address(text: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    try:
        return ipaddress.ip_address(text)
    except ValueError:
        return None


def _subnets(
    ctx: SearchContext, wanted: ipaddress.IPv4Address | ipaddress.IPv6Address | None
) -> list[SearchHit]:
    """Netze nach Adresse, Name, VLAN und Notiz; bei einer ganzen Adresse das Netz, in dem sie
    liegt, auch wenn sie dort nicht eingetragen ist."""
    condition = ctx.where(
        NetSubnet.cidr,
        NetSubnet.name,
        NetSubnet.note,
        case((NetVlan.id.is_not(None), _vlan_text()), else_=""),
    )
    if wanted is not None:
        span = net_index(ctx.db, public=False).of(wanted)
        if span is not None and span.subnet_id is not None:
            condition = condition | (NetSubnet.id == span.subnet_id)
    rows = ctx.db.execute(
        select(NetSubnet, NetVlan.number)
        .outerjoin(NetVlan, NetVlan.id == NetSubnet.vlan_id)
        .where(condition)
        .order_by(ctx.order(NetSubnet.name), func.lower(NetSubnet.name), NetSubnet.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Netz",
            title=f"{row.name} · {row.cidr}" if row.name else row.cidr,
            subtitle=f"VLAN {number}" if number is not None else None,
            link=f"/bestand/netz/netze/{row.id}",
        )
        for row, number in rows
    ]


def _vlan_text() -> ColumnElement[str]:
    return func.concat("VLAN ", NetVlan.number, " ", NetVlan.name, type_=String)


def _vlans(ctx: SearchContext) -> list[SearchHit]:
    rows = ctx.db.execute(
        select(NetVlan, InventorySite.name)
        .outerjoin(InventorySite, InventorySite.id == NetVlan.site_id)
        .where(ctx.where(_vlan_text(), NetVlan.note))
        .order_by(ctx.order(NetVlan.name), NetVlan.number, NetVlan.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="VLAN",
            title=f"VLAN {row.number} · {row.name}",
            subtitle=site or "überall",
            link=f"/bestand/netz/vlans/{row.id}",
        )
        for row, site in rows
    ]


def _parents(ctx: SearchContext) -> list[SearchHit]:
    rows = ctx.db.execute(
        select(NetParent, InventorySite.name)
        .outerjoin(InventorySite, InventorySite.id == NetParent.site_id)
        .where(ctx.where(NetParent.cidr, NetParent.name, NetParent.note))
        .order_by(ctx.order(NetParent.name), func.lower(NetParent.name), NetParent.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Übergeordnetes Netz",
            title=f"{row.name} · {row.cidr}",
            subtitle=site,
            link=f"/bestand/netz/netze/uebergeordnet/{row.id}",
        )
        for row, site in rows
    ]


def _hosts(ctx: SearchContext) -> list[SearchHit]:
    rows = ctx.db.execute(
        select(NetHost, NetSubnet.name)
        .join(NetSubnet, NetSubnet.id == NetHost.subnet_id)
        .where(ctx.where(NetHost.address, NetHost.name, NetHost.purpose, NetHost.note))
        .order_by(ctx.order(NetHost.address), ctx.order(NetHost.name), NetHost.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="IP-Adresse",
            title=f"{host.address} · {host.name}" if host.name else host.address,
            subtitle=" · ".join(
                part for part in (net, host.purpose or KIND_TEXT.get(host.kind, "")) if part
            ),
            link=f"/bestand/netz/netze/{host.subnet_id}?auswahl={host.address}",
        )
        for host, net in rows
    ]


def _public(ctx: SearchContext) -> list[SearchHit]:
    rows = ctx.db.execute(
        select(NetIpAddress, NetIpBlock.cidr)
        .join(NetIpBlock, NetIpBlock.id == NetIpAddress.block_id)
        .outerjoin(InventorySite, InventorySite.id == NetIpBlock.site_id)
        .where(
            ctx.where(
                NetIpAddress.address,
                NetIpAddress.service,
                NetIpAddress.target,
                NetIpAddress.note,
                NetIpBlock.cidr,
                NetIpBlock.label,
                NetIpBlock.provider,
                InventorySite.name,
            )
        )
        .order_by(ctx.order(NetIpAddress.address), ctx.order(NetIpAddress.service))
        .order_by(NetIpAddress.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="Öffentliche IP",
            title=f"{item.address} · {item.service}" if item.service else item.address,
            subtitle=f"{PURPOSE_TEXT.get(item.purpose, item.purpose)} · Block {cidr}",
            link=f"/bestand/netz/ips?auswahl=ip-{item.id}",
        )
        for item, cidr in rows
    ]


def _zones(ctx: SearchContext) -> list[SearchHit]:
    rows = ctx.db.scalars(
        select(NetZone)
        .where(ctx.where(NetZone.name, NetZone.provider, NetZone.note))
        .order_by(ctx.order(NetZone.name), NetZone.name)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="DNS-Zone",
            title=zone.name,
            subtitle="interne Zone" if zone.kind == KIND_INTERNAL else "öffentliche Zone",
            link=f"/bestand/netz/dns/{zone.id}",
        )
        for zone in rows
    ]


def _records(ctx: SearchContext) -> list[SearchHit]:
    # Wie fqdn_of: „www“ in example.com ist als „www.example.com“ zu finden
    full = case(
        (NetRecord.name.in_(("", "@")), NetZone.name),
        else_=NetRecord.name + "." + NetZone.name,
    )
    rows = ctx.db.execute(
        select(NetRecord, NetZone)
        .join(NetZone, NetZone.id == NetRecord.zone_id)
        .where(ctx.where(full, NetRecord.type, NetRecord.value, NetRecord.note))
        .order_by(NetRecord.active.desc(), ctx.order(full), full, NetRecord.id)
        .limit(FETCH_PER_KIND)
    ).all()
    return [
        SearchHit(
            module=MODULE,
            kind="DNS-Eintrag",
            title=f"{fqdn_of(record.name, zone.name)} · {record.type}",
            subtitle=("" if record.active else "nicht aktiv · ") + record.value[:VALUE_MAX],
            link=f"/bestand/netz/dns/{zone.id}?auswahl={record.id}",
        )
        for record, zone in rows
    ]
