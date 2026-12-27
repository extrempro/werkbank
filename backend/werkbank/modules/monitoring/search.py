"""Suche im IT-Monitoring: Hosts aus Zabbix, NetBird und FortiGate.

NetBird und FortiGate liegen als Stand des letzten Abrufs in der Datenbank; gesucht wird darin im
Speicher, mit denselben Bereichen und Rollen wie auf den Seiten.
"""

from collections.abc import Mapping
from typing import Any
from urllib.parse import quote

from fastapi import HTTPException
from sqlalchemy import func, select

from werkbank.core.roles import Role
from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.monitoring.fortigate import analysis
from werkbank.modules.monitoring.fortigate.views import states
from werkbank.modules.monitoring.netbird.areas import readable
from werkbank.modules.monitoring.netbird.collector import latest_state
from werkbank.modules.monitoring.netbird.views import all_networks, public_services
from werkbank.modules.monitoring.zabbix.areas import readable_hosts
from werkbank.modules.monitoring.zabbix.models import ZbxHost

ZABBIX, NETBIRD, FORTIGATE = "Zabbix", "NetBird", "FortiGate"
OBJECT_KINDS = {
    "addresses": "Adresse",
    "address_groups": "Adressgruppe",
    "services": "Dienst",
    "service_groups": "Dienstgruppe",
    "vips": "VIP",
}


def monitoring_search(ctx: SearchContext) -> list[SearchHit]:
    hits: list[SearchHit] = []
    if ctx.user.has_any_role(Role.MONITORING_READER):
        hits += _hosts(ctx)
    if ctx.user.has_any_role(Role.NETBIRD_READER):
        hits += _netbird(ctx)
    if ctx.user.has_any_role(Role.FORTIGATE_READER):
        hits += _fortigate(ctx)
    return hits


def _best(ctx: SearchContext, hits: list[SearchHit]) -> list[SearchHit]:
    ordered = sorted(hits, key=lambda hit: (ctx.rank(hit.title), hit.title.casefold()))
    return ordered[:FETCH_PER_KIND]


def _hosts(ctx: SearchContext) -> list[SearchHit]:
    """Hosts der eigenen Bereiche nach Name, Adresse, Gruppe, Seriennummer und Modell."""
    try:
        scope = readable_hosts(ctx.db, ctx.user)
    except HTTPException:
        # Kein Bereich freigegeben: Die Seite zeigt dann auch nichts
        return []
    hits = []
    # Nur die nötigen Spalten: Es können Zehntausende Hosts sein
    rows = ctx.db.execute(
        select(
            ZbxHost.hostid,
            ZbxHost.name,
            ZbxHost.host,
            ZbxHost.serial,
            ZbxHost.model,
            ZbxHost.interfaces,
            ZbxHost.groups,
        ).order_by(func.lower(ZbxHost.name), ZbxHost.hostid)
    )
    for host in rows:
        if not scope.has(host.hostid):
            continue
        addresses = [str(item.get("address") or "") for item in host.interfaces]
        groups = [str(item.get("name") or "") for item in host.groups]
        if ctx.found((host.name, host.host, host.serial, host.model, *addresses, *groups)):
            hits.append(
                SearchHit(
                    module=ZABBIX,
                    kind="Host",
                    title=host.name,
                    subtitle=" · ".join(part for part in (*addresses[:1], host.model) if part),
                    link=f"/monitoring/zabbix/hosts/{quote(host.hostid, safe='')}",
                )
            )
    return _best(ctx, hits)


def _netbird(ctx: SearchContext) -> list[SearchHit]:
    """Peers, Netze, Dienste und Richtlinien der eigenen Bereiche."""
    state = latest_state(ctx.db)
    if state is None:
        return []
    data: Mapping[str, Any] = state.data
    try:
        scope = readable(ctx.db, ctx.user, data)
    except HTTPException:
        return []
    users = {user.get("id"): str(user.get("name") or "") for user in data.get("users") or []}
    peers, networks, services, policies = [], [], [], []
    for peer in data.get("peers") or []:
        person = users.get(peer.get("user_id") or "", "")
        name, address = str(peer.get("name") or ""), str(peer.get("ip") or "")
        if scope.has("peer", peer["id"]) and ctx.found(
            (name, person, address, str(peer.get("hostname") or ""))
        ):
            link = f"/monitoring/netbird/peers?auswahl={quote(peer['id'], safe='')}"
            subtitle = " · ".join(part for part in (person, address) if part)
            peers.append(SearchHit(NETBIRD, "Peer", name, link, subtitle))
    for network in all_networks(data):
        name = str(network.get("name") or network["id"])
        ranges = [
            str(item.get("address"))
            for item in network.get("resources") or []
            if item.get("enabled", True) and item.get("address")
        ]
        if scope.has("network", str(network["id"])) and ctx.found((name, *ranges)):
            networks.append(
                SearchHit(NETBIRD, "Netz", name, "/monitoring/netbird/netze", ", ".join(ranges[:3]))
            )
    for service in public_services(data):
        name = str(service.get("domain") or service.get("name") or "")
        hosts = [str(item.get("host") or "") for item in service.get("targets") or []]
        if scope.has("service", str(service["id"])) and ctx.found((name, *hosts)):
            services.append(SearchHit(NETBIRD, "Dienst", name, "/monitoring/netbird/netze"))
    for policy in data.get("policies") or []:
        name = str(policy.get("name") or "")
        if scope.has("policy", str(policy["id"])) and ctx.found((name,)):
            policies.append(
                SearchHit(NETBIRD, "Richtlinie", name, "/monitoring/netbird/richtlinien")
            )
    return [hit for kind in (peers, networks, services, policies) for hit in _best(ctx, kind)]


def _fortigate(ctx: SearchContext) -> list[SearchHit]:
    """Policies und Objekte aller Geräte. Ein einzelnes Wort gilt wie in der Suche der Seiten:
    Eine IP findet auch das Netz, in dem sie liegt, eine Zahl den Port oder die Policy-ID."""
    query = analysis.parse_query(ctx.text)
    special = query.ip is not None or query.port is not None or query.policy_id is not None
    policies: list[SearchHit] = []
    objects: dict[tuple[str, str], SearchHit] = {}
    for state in states(ctx.db):
        if state.snapshot is None:
            continue
        device, config = state.device.name, state.config
        resolver = analysis.Resolver(config)
        for row in analysis.policy_rows(device, config, {}):
            fields = (row["name"], row["comments"], row["group"], device)
            used = (*row["srcaddr"], *row["dstaddr"], *row["service"])
            if (special and analysis.policy_matches(row, query, resolver) is not None) or ctx.found(
                (*fields, *used)
            ):
                key = quote(f"{device}:{row['id']}", safe="")
                policies.append(
                    SearchHit(
                        FORTIGATE,
                        "Policy",
                        row["name"] or f"Policy {row['id']}",
                        f"/monitoring/fortigate/policies?geraet={quote(device, safe='')}"
                        f"&q=%23{row['id']}&auswahl={key}",
                        f"{device} · ID {row['id']}",
                    )
                )
        for kind, label in OBJECT_KINDS.items():
            for entry in config.get(kind) or []:
                name = str(entry.get("name") or "")
                value = analysis.object_value(kind, entry)
                if (kind, name) in objects or not (
                    (special and analysis.object_matches(kind, entry, query, resolver) is not None)
                    or ctx.found((name, value, str(entry.get("comment") or "")))
                ):
                    continue
                link = (
                    f"/monitoring/fortigate/objekte?art={kind}"
                    f"&q={quote(name, safe='')}&auswahl={quote(name, safe='')}"
                )
                objects[kind, name] = SearchHit(FORTIGATE, label, name, link, value)
    hits = _best(ctx, policies)
    for label in OBJECT_KINDS.values():
        hits += _best(ctx, [hit for hit in objects.values() if hit.kind == label])
    return hits
