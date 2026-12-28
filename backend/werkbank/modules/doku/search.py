"""Suche in der Dokumentation: Titel, Text und was eine Seite einbindet.

Namen aus Verweisen und Live-Bausteinen stehen nicht im Suchtext der Seite: Sonst ließe sich über
die Suche herausfinden, was dort steht, auch ohne Recht im jeweiligen Bereich. Sie werden bei jeder
Suche mit den Rechten der Person geholt, die sucht (wie beim Anzeigen der Seite).
"""

import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy import and_, cast, func, literal, or_, select, true
from sqlalchemy.dialects.postgresql import JSONB, JSONPATH

from werkbank.core.roles import Role
from werkbank.core.search import FETCH_PER_KIND, SearchContext, SearchHit
from werkbank.modules.doku.access import (
    LEVEL,
    DokuAccess,
    RightsResolver,
    load_access,
    space_pages,
)
from werkbank.modules.doku.live_racks import may_see
from werkbank.modules.doku.models import ROLE_READ, DokuPage, DokuSpace
from werkbank.modules.doku.refs import Rights, int_or_none, resolve
from werkbank.modules.network.models import NetHost, NetSubnet, NetVlan
from werkbank.modules.racks.models import Rack, RackDevice

MODULE = "Dokumentation"
SNIPPET_BEFORE = 60
SNIPPET_AFTER = 100
# Grenzen, damit einzelne Seiten mit Tausenden Verweisen die Suche nicht für alle bremsen: je Seite
# und zusammen (die zuletzt geänderten Seiten zuerst). Seiten aus der Praxis liegen weit darunter.
EMBEDDED_PER_PAGE = 500
EMBEDDED_TOTAL = 20_000
# Verweise und Live-Bausteine einer Seite, egal wie tief
EMBEDDED = 'strict $.** ? (@.type == "werkbankRef" || @.type == "liveBlock")'
# Live-Baustein → Eigenschaft mit der Kennung seines Objekts. Listen (Tickets, Geräte, Verträge)
# haben keins.
LIVE_KEYS = {
    "geraet": "device",
    "rack": "rack",
    "netz": "subnet",
    "projekt": "project",
    "dns": "zone",
    "softwarekarte": "software",
}
# Live-Bausteine, deren Objekt es auch als Verweis gibt
LIVE_REFS = {"projekt": "projekt", "dns": "zone", "softwarekarte": "software"}
# Art und Kennung; bei Live-Bausteinen mit „live-“ davor
Target = tuple[str, str]


@dataclass(frozen=True)
class PageHit:
    id: uuid.UUID
    title: str
    icon: str
    space: str
    snippet: str


def find_pages(ctx: SearchContext, access: DokuAccess, limit: int) -> list[PageHit]:
    """Seiten, die die Person lesen darf und die alle Wörter enthalten; Treffer im Titel zuerst."""
    spaces = _readable(ctx, access)
    readable = [page_id for page_ids in spaces.values() for page_id in page_ids]
    if not readable:
        return []
    embedded = _embedded(ctx, access, readable)
    condition = and_(
        *(
            or_(
                DokuPage.title.icontains(word, autoescape=True),
                DokuPage.text.icontains(word, autoescape=True),
                DokuPage.id.in_([key for key, names in embedded.items() if _naming(names, word)]),
            )
            for word in ctx.words
        )
    )
    rows = ctx.db.execute(
        select(DokuPage.id, DokuPage.title, DokuPage.icon, DokuSpace.name, DokuPage.text)
        .join(DokuSpace, DokuSpace.id == DokuPage.space_id)
        .where(DokuPage.id.in_(readable), DokuPage.deleted_at.is_(None), condition)
        .order_by(ctx.order(DokuPage.title), DokuPage.updated_at.desc(), DokuPage.id)
        .limit(limit)
    ).all()
    return [
        PageHit(page_id, title, icon, space, _snippet(ctx, text, embedded.get(page_id, [])))
        for page_id, title, icon, space, text in rows
    ]


def doku_search(ctx: SearchContext) -> list[SearchHit]:
    if not ctx.user.has_any_role(Role.DOKU_USER, Role.DOKU_ADMIN):
        return []
    return [
        SearchHit(
            module=MODULE,
            kind="Seite",
            title=f"{page.icon} {page.title}".strip(),
            subtitle=" · ".join(part for part in (page.space, page.snippet) if part),
            link=f"/doku/seite/{page.id}",
        )
        for page in find_pages(ctx, load_access(ctx.db, ctx.user), FETCH_PER_KIND)
    ]


def _readable(ctx: SearchContext, access: DokuAccess) -> dict[int, list[uuid.UUID]]:
    result: dict[int, list[uuid.UUID]] = {}
    for space_id in sorted(access.space_ids):
        pages = space_pages(ctx.db, space_id)
        resolver = RightsResolver(ctx.db, access, pages)
        result[space_id] = [p.id for p in pages if LEVEL[resolver.role(p)] >= LEVEL[ROLE_READ]]
    return result


def _naming(names: list[str], word: str) -> list[str]:
    return [name for name in names if word.casefold() in name.casefold()]


def _snippet(ctx: SearchContext, text: str, names: list[str]) -> str:
    """Stelle im Text; steht dort keines der Wörter, das eingebundene Objekt."""
    lowered = text.lower()
    found = [at for at in (lowered.find(word.lower()) for word in ctx.words) if at >= 0]
    if found:
        start = min(found)
        return text[max(start - SNIPPET_BEFORE, 0) : start + SNIPPET_AFTER]
    shown = [name for word in ctx.words for name in _naming(names, word)]
    if shown:
        return "Eingebunden: " + ", ".join(list(dict.fromkeys(shown))[:3])
    return text[: SNIPPET_BEFORE + SNIPPET_AFTER]


# --- Eingebundene Objekte ---------------------------------------------------------------------


def _embedded(
    ctx: SearchContext, access: DokuAccess, readable: list[uuid.UUID]
) -> dict[uuid.UUID, list[str]]:
    """Seite → Namen der eingebundenen Objekte, die die Person in deren Bereich sehen darf."""
    found_nodes = (
        select(
            func.jsonb_path_query(
                DokuPage.content,
                cast(literal(EMBEDDED), JSONPATH),
                literal({}, type_=JSONB),
                True,
                type_=JSONB,
            ).label("node")
        )
        .correlate(DokuPage)
        .distinct()
        .limit(EMBEDDED_PER_PAGE)
        .lateral()
    )
    nodes = ctx.db.execute(
        select(DokuPage.id, found_nodes.c.node)
        .join(found_nodes, true())
        .where(DokuPage.id.in_(readable))
        .order_by(DokuPage.updated_at.desc())
        .limit(EMBEDDED_TOTAL)
    ).all()
    targets: dict[uuid.UUID, set[Target]] = {}
    for page_id, node in nodes:
        target = _target(node)
        if target is not None:
            targets.setdefault(page_id, set()).add(target)
    if not targets:
        return {}
    rights = Rights(user=ctx.user, oid=access.oid, db=ctx.db, settings=ctx.settings)
    names = _names(rights, set().union(*targets.values()))
    return {
        page_id: [name for target in sorted(found) for name in names.get(target, [])]
        for page_id, found in targets.items()
    }


def _target(node: dict[str, Any]) -> Target | None:
    attrs = node.get("attrs") or {}
    kind = str(attrs.get("kind"))
    if node.get("type") == "werkbankRef":
        return kind, str(attrs.get("id"))
    value = int_or_none(attrs.get(LIVE_KEYS.get(kind, "")))
    return (f"live-{kind}", str(value)) if value else None


def _names(rights: Rights, targets: set[Target]) -> dict[Target, list[str]]:
    # Unter welchem Verweis ein Ziel zu finden ist; Live-Bausteine nur, wenn die Person sie sieht
    refs = {target: target for target in targets if not target[0].startswith("live-")}
    for live_kind, ref_kind in LIVE_REFS.items():
        if rights.allowed(live_kind):
            refs |= {t: (ref_kind, t[1]) for t in targets if t[0] == f"live-{live_kind}"}
    titles = {
        (ref.kind, ref.id): ref.title
        for ref in resolve(rights, sorted(set(refs.values())))
        if ref.allowed and ref.found
    }
    result = {target: [titles[ref]] for target, ref in refs.items() if ref in titles}
    live = {
        kind: [int(value) for name, value in targets if name == f"live-{kind}"]
        for kind in ("geraet", "rack", "netz")
    }
    if may_see(rights.user, "rack"):
        for device_id, name in rights.db.execute(
            select(RackDevice.id, RackDevice.name).where(RackDevice.id.in_(live["geraet"]))
        ):
            result["live-geraet", str(device_id)] = [name]
        # Die Rackansicht zeigt das Rack mit seinen Geräten
        for rack_id, rack, device in rights.db.execute(
            select(Rack.id, Rack.name, RackDevice.name)
            .outerjoin(RackDevice, RackDevice.rack_id == Rack.id)
            .where(Rack.id.in_(live["rack"]))
            .order_by(Rack.id, RackDevice.unit.desc(), RackDevice.id)
        ):
            shown = result.setdefault(("live-rack", str(rack_id)), [rack])
            if device:
                shown.append(device)
    if may_see(rights.user, "netz"):
        for net_id, net, cidr, vlan, address, host in rights.db.execute(
            select(
                NetSubnet.id,
                NetSubnet.name,
                NetSubnet.cidr,
                NetVlan.number,
                NetHost.address,
                NetHost.name,
            )
            .outerjoin(NetVlan, NetVlan.id == NetSubnet.vlan_id)
            .outerjoin(NetHost, NetHost.subnet_id == NetSubnet.id)
            .where(NetSubnet.id.in_(live["netz"]))
            .order_by(NetSubnet.id, NetHost.id)
        ):
            title = f"{net} · {cidr}" + (f" · VLAN {vlan}" if vlan is not None else "")
            shown = result.setdefault(("live-netz", str(net_id)), [title])
            if address:
                shown.append(f"{address} · {host}" if host else address)
    return result
