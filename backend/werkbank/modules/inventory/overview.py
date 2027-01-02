"""Statistik im IT-Bestand, Reiter „Überblick“: je Thema eine Karte, dazu eine Tabelle je Standort.

Jede Zahl trägt den Link zur Liste, die sie aufzählt, und zählt mit denselben Regeln wie sie.
Eine Karte gibt es nur mit dem Leserecht ihrer Liste. Ein Pflegebereich steht nur an Netzen, VLANs,
Racks, Rack-Geräten und Access Points; Kabel und Anschlüsse zählen über ihr Rack-Gerät. Ist einer
gewählt, bleiben die übrigen Karten weg, sonst sähe es aus, als gehörten sie dazu.
"""

import ipaddress
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date
from typing import Annotated

from fastapi import Depends, Query
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep, require_roles
from werkbank.core.navigation import INVENTORY, NETZ, RACKS, SOFTWARE
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.age import start_of
from werkbank.modules.inventory.api import (
    STATUS_ACTIVE,
    HardwareSummary,
    KindChoice,
    all_hardware,
    state_matches,
)
from werkbank.modules.inventory.entries import ENTRY_OPEN
from werkbank.modules.inventory.entries_api import visible_entries
from werkbank.modules.inventory.exits import EXIT_OPEN
from werkbank.modules.inventory.exits_api import visible_exits
from werkbank.modules.inventory.issues import filtered_issues, filtered_returns
from werkbank.modules.inventory.loans import filtered_loans, local_today
from werkbank.modules.inventory.models import InventoryHardware, InventoryKind
from werkbank.modules.inventory.overview_parts import (
    OWN_AREAS,
    Card,
    Column,
    Fact,
    Part,
    Scope,
    SiteTable,
    Tone,
    count,
    site_table,
)
from werkbank.modules.inventory.overview_planning import (
    FillOut,
    OutageOut,
    RoomSpace,
    fill,
    outages,
    room_space,
)
from werkbank.modules.inventory.places import site_names
from werkbank.modules.inventory.staff import (
    chosen_positions,
    filtered_workplaces,
    position_summaries,
    workplace_summaries,
)
from werkbank.modules.network.areas import access_of
from werkbank.modules.network.ips import usable
from werkbank.modules.network.models import (
    NetHost,
    NetIpAddress,
    NetIpBlock,
    NetSubnet,
    NetVlan,
    NetZone,
)
from werkbank.modules.network.subnets import Dhcp, free_count
from werkbank.modules.racks.access_point_view import AccessPointsOut, access_points_out
from werkbank.modules.racks.activity import passive_ids
from werkbank.modules.racks.common import RoomRef, device_rooms
from werkbank.modules.racks.models import Rack, RackDevice, RackPort, RackPortGroup, RackRun
from werkbank.modules.racks.places import used_units
from werkbank.modules.racks.port_use import port_use
from werkbank.modules.software.api import list_software

# Lesen darf, wer mindestens eins der vier Rechte hat; jeder Teil prüft seins selbst
Viewer = Annotated[CurrentUser, Depends(require_roles(*INVENTORY, *NETZ, *RACKS, *SOFTWARE))]
AreaKey = Annotated[str, Query(pattern=r"^(meine|[1-9][0-9]{0,8})?$")]

HARDWARE = "/bestand/hardware"
WORKPLACES = "/bestand/arbeitsplaetze"
POSITIONS = "/bestand/stellen"
SOFTWARE_PAGE = "/bestand/software"
SUBNETS = "/bestand/netz/netze"
RACKS_PAGE = "/bestand/racks"
DEVICES = "/bestand/racks/geraete"
CABLES = "/bestand/racks/kabel"
ACCESS_POINTS = "/bestand/racks/access-points"
DETAILS = "/bestand/statistik?reiter=geraete"
TOP_KINDS = 3


class OverviewOut(BaseModel):
    # Zur Auswahl; Bereiche nur mit „Netz“ oder „Racks & Kabel“
    sites: list[KindChoice]
    areas: list[KindChoice]
    # Ist der Person selbst ein Bereich freigegeben?
    own_areas: bool
    cards: list[Card]
    by_site: SiteTable


class PlanningOut(BaseModel):
    # None: ohne das Recht dazu
    nets: FillOut | None
    rooms: list[RoomSpace] | None
    outages: OutageOut | None


@dataclass
class Page:
    """Was die Karten gemeinsam brauchen."""

    db: Session
    user: CurrentUser
    scope: Scope
    today: date
    cards: list[Card] = field(default_factory=list)
    columns: list[Column] = field(default_factory=list)


def scope_of(db: Session, user: CurrentUser, site: int | None, bereich: str) -> Scope:
    if not bereich or not user.has_any_role(*NETZ, *RACKS):
        return Scope(site=site)
    areas = access_of(db, user).own if bereich == OWN_AREAS else frozenset({int(bereich)})
    return Scope(site=site, areas=areas, area_key=bereich)


# --- Bestand ----------------------------------------------------------------------------------


# Verwendung laut Liste, Name und Farbe; die ohne Eintrag bleiben bis auf die ersten drei weg
USES: tuple[tuple[str, str, Tone], ...] = (
    ("zugeordnet", "In Benutzung", "1"),
    ("frei", "Frei im Lager", "2"),
    ("verliehen", "Verliehen", "3"),
    ("rack", "Im Rack", "4"),
    ("reserviert", "Reserviert", "rest"),
    ("ungeklaert", "Zu klären", "warn"),
)
ALWAYS = {"zugeordnet", "frei", "verliehen"}


def _average_age(db: Session, shown: set[int], today: date) -> float | None:
    starts = [
        start
        for row in db.scalars(select(InventoryHardware))
        if row.id in shown and (start := start_of(row)) is not None and start <= today
    ]
    if not starts:
        return None
    return round(sum((today - start).days for start in starts) / len(starts) / 365.25, 1)


def _hardware_facts(page: Page, rows: list[HardwareSummary]) -> list[Fact]:
    link, facts = page.scope.site_link, []
    kinds = Counter((row.kind_id, row.kind) for row in rows)
    ranked = sorted(kinds.items(), key=lambda item: (-item[1], item[0][1].casefold()))
    for (kind_id, name), number in ranked[:TOP_KINDS]:
        facts.append(Fact(label=name, count=number, link=link(HARDWARE, art=kind_id)))
    if rest := sum(number for _, number in ranked[TOP_KINDS:]):
        facts.append(Fact(label="Weitere Arten", count=rest, link=DETAILS))
    age = _average_age(page.db, {row.id for row in rows}, page.today)
    if age is not None:
        facts.append(Fact(label="Durchschnittliches Alter", count=age, unit="Jahre", link=DETAILS))
    if page.db.scalar(
        select(func.count(InventoryKind.id)).where(InventoryKind.lifetime_years.is_not(None))
    ):
        due = count(rows, lambda row: row.renewal_due)
        facts.append(
            Fact(
                label="Zu ersetzen",
                count=due,
                link=link(HARDWARE, erneuerung="faellig"),
                warn=due > 0,
            )
        )
    return facts


def _hardware_card(page: Page) -> None:
    everything = [row for row in all_hardware(page.db) if row.status == STATUS_ACTIVE]
    page.columns.append(Column.of("Geräte", HARDWARE, [row.site_id for row in everything]))
    rows = [row for row in everything if page.scope.at(row.site_id)]
    parts = []
    for use, label, tone in USES:
        number = count(rows, lambda row, use=use: state_matches(row, use))  # type: ignore[misc]
        if number or use in ALWAYS:
            link = page.scope.site_link(HARDWARE, ansicht=use)
            parts.append(Part(label=label, count=number, tone=tone, link=link))
    page.cards.append(
        Card(
            key="geraete",
            title="Geräte",
            total=len(rows),
            unit="im Bestand",
            parts=parts,
            facts=_hardware_facts(page, rows),
        )
    )


def _staff_card(page: Page) -> None:
    db, link = page.db, page.scope.site_link
    everything = workplace_summaries(db)
    page.columns.append(Column.of("Arbeitsplätze", WORKPLACES, [row.site_id for row in everything]))

    def places(view: str) -> int:
        return len(filtered_workplaces(everything, view, "", site=page.scope.site))

    positions = position_summaries(db)
    filled, empty = (
        len(chosen_positions(positions, view, "", "", False)) for view in ("besetzt", "unbesetzt")
    )
    gaps = places("unvollstaendig")
    page.cards.append(
        Card(
            key="stellen",
            title="Stellen & Arbeitsplätze",
            total=filled + empty,
            unit="Stellen",
            parts=[
                Part(label="Besetzt", count=filled, tone="1", link=f"{POSITIONS}?ansicht=besetzt"),
                Part(
                    label="Unbesetzt",
                    count=empty,
                    tone="rest",
                    link=f"{POSITIONS}?ansicht=unbesetzt",
                ),
            ],
            facts=[
                Fact(label="Arbeitsplätze", count=places("alle"), link=link(WORKPLACES)),
                Fact(
                    label="Vollständig ausgestattet",
                    count=places("vollstaendig"),
                    link=link(WORKPLACES, ansicht="vollstaendig"),
                ),
                Fact(
                    label="Es fehlt etwas",
                    count=gaps,
                    link=link(WORKPLACES, ansicht="unvollstaendig"),
                    warn=gaps > 0,
                ),
            ],
        )
    )


def _process_card(page: Page) -> None:
    db, user = page.db, page.user
    overdue = len(filtered_loans(db, "ueberfaellig", ""))
    open_ = "?ansicht=offen"
    parts = [
        Part(
            label="Verleihe",
            count=len(filtered_loans(db, "offen", "")),
            tone="1",
            link=f"/bestand/verleih{open_}",
        ),
        Part(
            label="Ausgaben",
            count=len(filtered_issues(db, "laufend", "")),
            tone="2",
            link="/bestand/ausgaben?ansicht=laufend",
        ),
        Part(
            label="Rückgaben",
            count=len(filtered_returns(db, "offen", "")),
            tone="3",
            link=f"/bestand/rueckgaben{open_}",
        ),
        Part(
            label="Eintritte",
            count=count(visible_entries(db, user), lambda row: row.state == ENTRY_OPEN),
            tone="4",
            link=f"/bestand/eintritte{open_}",
        ),
        Part(
            label="Austritte",
            count=count(visible_exits(db, user), lambda row: row.state == EXIT_OPEN),
            tone="5",
            link=f"/bestand/austritte{open_}",
        ),
    ]
    page.cards.append(
        Card(
            key="vorgaenge",
            title="Laufende Vorgänge",
            total=sum(part.count for part in parts),
            unit="offen",
            parts=parts,
            facts=[
                Fact(
                    label="Verleihe überfällig",
                    count=overdue,
                    link="/bestand/verleih?ansicht=ueberfaellig",
                    warn=overdue > 0,
                )
            ],
        )
    )


def _software_card(page: Page) -> None:
    rows = [row for row in list_software(page.user, page.db) if row.status != "ausser_betrieb"]
    fixed = [(row.assigned, row.quantity) for row in rows if row.quantity]
    full = count(fixed, lambda pair: pair[0] >= pair[1])

    def part(label: str, number: int, tone: Tone, view: str) -> Part:
        return Part(label=label, count=number, tone=tone, link=f"{SOFTWARE_PAGE}?ansicht={view}")

    page.cards.append(
        Card(
            key="software",
            title="Software",
            total=len(rows),
            unit="Programme und Dienste",
            parts=[
                part("Mit freien Lizenzen", len(fixed) - full, "1", "mit_freien"),
                part("Voll vergeben", full, "warn", "voll"),
                part("Ohne feste Lizenzzahl", len(rows) - len(fixed), "rest", "ohne_zahl"),
            ],
            facts=[
                Fact(
                    label="Lizenzen vergeben",
                    count=sum(used for used, _ in fixed),
                    of=sum(quantity for _, quantity in fixed),
                    link=SOFTWARE_PAGE,
                )
            ],
        )
    )


# --- Netz -------------------------------------------------------------------------------------


@dataclass
class _Space:
    """Adressen über mehrere Netze zusammen"""

    fixed: int = 0
    dhcp: int = 0
    free: int = 0
    tight: int = 0


def _space(db: Session, nets: list[NetSubnet]) -> _Space:
    """Nur IPv4: In einem IPv6-Netz sind so viele Adressen frei, dass jede Summe nichts mehr sagt.
    „Fast voll“ wie in der Liste (subnetsApi.ts, `isTight`)."""
    hosts: dict[int, list[NetHost]] = {}
    for host in db.scalars(select(NetHost)):
        hosts.setdefault(host.subnet_id, []).append(host)
    out = _Space()
    for row in nets:
        network, dhcp, own = ipaddress.ip_network(row.cidr), Dhcp.of(row), hosts.get(row.id, [])
        size, free = usable(network), free_count(network, dhcp, own)
        by_hand = len(own) + free
        out.tight += size > 2 and by_hand > size / 2 and free < by_hand / 10
        if row.version == 4:
            out.fixed += count(own, lambda one, dhcp=dhcp: _outside(one, dhcp))  # type: ignore[misc]
            out.dhcp += dhcp.size
            out.free += free
    return out


def _outside(host: NetHost, dhcp: Dhcp) -> bool:
    return ipaddress.ip_address(host.address) not in dhcp


def _public_fact(db: Session) -> Fact:
    blocks = [ipaddress.ip_network(cidr) for cidr in db.scalars(select(NetIpBlock.cidr))]
    used = db.scalar(
        select(func.count(NetIpAddress.id)).where(NetIpAddress.address.not_like("%:%"))
    )
    return Fact(
        label="Öffentliche IPv4 belegt",
        count=used or 0,
        of=sum(usable(block) for block in blocks if block.version == 4),
        link="/bestand/netz/ips",
    )


def _net_card(page: Page) -> None:
    db, scope = page.db, page.scope
    everything = [row for row in db.scalars(select(NetSubnet)) if scope.cares(row.area_id)]
    page.columns.append(
        Column.of("Netze", SUBNETS, [row.site_id for row in everything], ansicht="intern")
    )
    nets = [row for row in everything if scope.at(row.site_id)]
    space = _space(db, nets)
    # Ohne Standort heißt bei VLANs: gilt überall, also auch am gewählten
    vlans = count(
        db.scalars(select(NetVlan)),
        lambda row: scope.cares(row.area_id) and (row.site_id is None or scope.at(row.site_id)),
    )
    link = scope.link(SUBNETS, ansicht="intern")
    facts = [
        Fact(
            label="Fast voll",
            count=space.tight,
            link=scope.link(SUBNETS, ansicht="eng"),
            warn=space.tight > 0,
        ),
        Fact(label="VLANs", count=vlans, link=scope.link("/bestand/netz/vlans")),
    ]
    if scope.areas is None:
        zones = db.scalar(select(func.count(NetZone.id))) or 0
        facts.append(Fact(label="DNS-Zonen", count=zones, link="/bestand/netz/dns"))
        facts.append(_public_fact(db))
    page.cards.append(
        Card(
            key="netz",
            title="Netz",
            total=len(nets),
            unit="Netze",
            parts=[
                Part(label="IPv4 fest vergeben", count=space.fixed, tone="1", link=link),
                Part(label="IPv4 per DHCP", count=space.dhcp, tone="2", link=link),
                Part(label="IPv4 frei", count=space.free, tone="rest", link=link),
            ],
            facts=facts,
        )
    )


# --- Racks und Kabel --------------------------------------------------------------------------


@dataclass
class Hall:
    """Racks und Geräte darin, einmal geladen"""

    rooms: dict[int, RoomRef]
    racks: dict[int, Rack]
    devices: dict[int, RackDevice]

    def room_of(self, device: RackDevice) -> RoomRef | None:
        rack = self.racks.get(device.rack_id or 0)
        return self.rooms.get((rack.room_id if rack else device.room_id) or 0)

    def site_of(self, device: RackDevice) -> int | None:
        room = self.room_of(device)
        return room.site_id if room else None


def hall_of(db: Session) -> Hall:
    rooms = device_rooms(db)
    return Hall(
        rooms=rooms,
        racks={row.id: row for row in db.scalars(select(Rack)) if row.room_id in rooms},
        devices={row.id: row for row in db.scalars(select(RackDevice))},
    )


def _rack_card(page: Page, hall: Hall) -> None:
    db, scope = page.db, page.scope
    racks = [row for row in hall.racks.values() if scope.cares(row.area_id)]
    devices = [row for row in hall.devices.values() if scope.cares(row.area_id)]
    page.columns += [
        Column.of(
            "Racks", RACKS_PAGE, [hall.rooms[row.room_id].site_id for row in racks], liste="racks"
        ),
        Column.of("Infrastruktur", DEVICES, [hall.site_of(row) for row in devices]),
    ]
    racks = [row for row in racks if scope.at(hall.rooms[row.room_id].site_id)]
    devices = [row for row in devices if scope.at(hall.site_of(row))]
    inside: dict[int, list[RackDevice]] = {}
    for device in hall.devices.values():
        inside.setdefault(device.rack_id or 0, []).append(device)
    units = sum(row.units for row in racks)
    # Halbe Höheneinheiten gibt es; für die Summe zählt die nächste ganze
    used = round(sum(used_units(inside.get(row.id, [])) for row in racks))
    passive = passive_ids(db, [row.id for row in devices])
    expired = count(
        devices,
        lambda row: (
            row.id not in passive
            and row.maintenance_until is not None
            and row.maintenance_until < page.today
        ),
    )
    kinds = Counter(row.kind for row in devices)
    rooms = len({row.room_id for row in racks})
    link = scope.link(RACKS_PAGE, liste="racks")
    page.cards.append(
        Card(
            key="racks",
            title="Racks",
            total=len(racks),
            unit=f"{'Rack' if len(racks) == 1 else 'Racks'} in {rooms} "
            f"{'Raum' if rooms == 1 else 'Räumen'}",
            parts=[
                Part(label="Höheneinheiten belegt", count=used, tone="1", link=link),
                Part(label="Höheneinheiten frei", count=units - used, tone="rest", link=link),
            ],
            facts=[
                Fact(label="Infrastruktur", count=len(devices), link=scope.link(DEVICES)),
                *(
                    Fact(label=label, count=kinds[kind], link=scope.link(DEVICES, art=kind))
                    for kind, label in (
                        ("switch", "Switches"),
                        ("server", "Server"),
                        ("firewall", "Firewalls"),
                    )
                ),
                Fact(
                    label="Wartung abgelaufen",
                    count=expired,
                    link=scope.link(DEVICES, ansicht="wartung"),
                    warn=expired > 0,
                ),
            ],
        )
    )


def _cable_count(db: Session, inside: Callable[[int], bool]) -> int:
    """Patchkabel, von denen mindestens ein Ende an einem dieser Geräte steckt"""
    rows = db.execute(
        select(RackPort.cable_id, RackPortGroup.device_id)
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .where(RackPort.cable_id.is_not(None))
    ).all()
    ends = Counter(cable_id for cable_id, _ in rows)
    # Zwischen zwei Abfragen getrennte zeigt auch die Liste nicht
    return len({cable for cable, device in rows if ends[cable] == 2 and inside(device)})


def _touches(hall: Hall, scope: Scope, ends: tuple[int, int]) -> bool:
    """Wie in der Liste: Standort und Bereich dürfen an verschiedenen Enden passen"""
    devices = [hall.devices[key] for key in ends if key in hall.devices]
    return any(scope.at(hall.site_of(row)) for row in devices) and any(
        scope.cares(row.area_id) for row in devices
    )


def _cable_card(page: Page, hall: Hall) -> None:
    db, scope = page.db, page.scope

    def inside(device_id: int) -> bool:
        row = hall.devices.get(device_id)
        return row is not None and scope.fits(hall.site_of(row), row.area_id)

    uses = [use for device_id, use in port_use(db).items() if inside(device_id)]
    kept = [use for use in uses if use.kept]
    runs = [
        row
        for row in db.scalars(select(RackRun))
        if _touches(hall, scope, (row.a_device_id, row.b_device_id))
    ]
    lines = dict(
        db.execute(
            select(RackPort.run_id, func.count(RackPort.run_no.distinct()))
            .where(RackPort.run_id.is_not(None), RackPort.cable_id.is_not(None))
            .group_by(RackPort.run_id)
        ).all()
    )
    runs_link = scope.link(CABLES, reiter="fest")
    page.cards.append(
        Card(
            key="kabel",
            title="Anschlüsse & Kabel",
            total=sum(use.ports for use in uses),
            unit="Anschlüsse an Switches",
            parts=[
                Part(
                    label="Mit Kabel",
                    count=sum(use.cabled for use in kept),
                    tone="1",
                    link=scope.link(DEVICES, art="switch"),
                ),
                Part(
                    label="Frei",
                    count=sum(use.free for use in kept),
                    tone="rest",
                    link=scope.link(DEVICES, ansicht="freie-anschluesse"),
                ),
                Part(
                    label="An Switches ohne eingetragene Kabel",
                    count=sum(use.ports for use in uses if not use.kept),
                    tone="4",
                    link=scope.link(DEVICES, ansicht="ohne-kabel"),
                ),
            ],
            facts=[
                Fact(
                    label="Patchkabel",
                    count=_cable_count(db, inside),
                    link=scope.link(CABLES, reiter="liste"),
                ),
                Fact(label="Feste Leitungen", count=len(runs), link=runs_link),
                Fact(
                    label="Darin belegt",
                    count=sum(lines.get(row.id, 0) for row in runs),
                    of=sum(row.count for row in runs),
                    link=runs_link,
                ),
            ],
        )
    )


def _access_point_card(page: Page, points: AccessPointsOut) -> None:
    scope = page.scope
    placed = [row for row in points.places if scope.cares(row.area.id if row.area else None)]
    # Neue Geräte haben noch keinen Bereich
    fresh = points.new_devices if scope.areas is None else []
    page.columns.append(
        Column(
            "Access Points",
            ACCESS_POINTS,
            [
                *(frozenset({row.site_id}) for row in placed),
                *(frozenset(r.site_ids) for r in fresh),
            ],
            {},
        )
    )
    placed = [row for row in placed if scope.at(row.site_id)]
    fresh = [row for row in fresh if scope.site is None or scope.site in row.site_ids]
    states = Counter(row.device.state if row.device else "" for row in placed)
    states.update(row.state for row in fresh)
    total, online = len(placed) + len(fresh), states["online"]
    down = states["offline"] + states["fehlt"]
    link = scope.link

    def part(label: str, number: int, tone: Tone, view: str) -> Part:
        return Part(label=label, count=number, tone=tone, link=link(ACCESS_POINTS, ansicht=view))

    parts = [
        part("Online", online, "1", "online"),
        part("Offline oder fehlt", down, "warn", "offline"),
    ]
    if total > online + down:
        parts.append(part("Ohne Status", total - online - down, "rest", "ohne-status"))
    facts = [
        Fact(
            label="Ohne Anschluss",
            count=count(placed, lambda row: row.port is None),
            link=link(ACCESS_POINTS, ansicht="ohne-anschluss"),
        )
    ]
    if points.sees_new and scope.areas is None:
        facts.insert(
            0,
            Fact(
                label="Nicht eingezeichnet",
                count=len(fresh),
                link=link(ACCESS_POINTS, ansicht="neu"),
            ),
        )
    page.cards.append(
        Card(
            key="access-points",
            title="Access Points",
            total=total,
            unit="erfasst",
            parts=parts,
            facts=facts,
        )
    )


# --- Schnittstellen (eingehängt in statistics.py) ---------------------------------------------


def overview(
    user: Viewer,
    db: DbDep,
    site: Annotated[int | None, Query(ge=1, le=2_000_000_000)] = None,
    bereich: AreaKey = "",
) -> OverviewOut:
    """Karten und Tabelle je Standort, jeweils nur mit dem Recht für die Liste dahinter."""
    scope = scope_of(db, user, site, bereich)
    page = Page(db, user, scope, local_today())
    stock = user.has_any_role(*INVENTORY)
    if stock and scope.areas is None:
        _hardware_card(page)
        _staff_card(page)
    if user.has_any_role(*SOFTWARE) and scope.areas is None:
        _software_card(page)
    if stock and scope.areas is None:
        _process_card(page)
    if user.has_any_role(*NETZ):
        _net_card(page)
    if user.has_any_role(*RACKS):
        hall = hall_of(db)
        _rack_card(page, hall)
        _cable_card(page, hall)
        _access_point_card(page, access_points_out(db, user))
    names = site_names(db)
    access = access_of(db, user) if user.has_any_role(*NETZ, *RACKS) else None
    return OverviewOut(
        # Nur Software: Sie steht an keinem Standort
        sites=[KindChoice(id=key, name=name) for key, name in names.items()]
        if page.columns or scope.areas is not None
        else [],
        areas=[KindChoice(id=key, name=name) for key, name in access.areas.items()]
        if access
        else [],
        own_areas=bool(access and access.own),
        cards=page.cards,
        by_site=site_table(page.columns, names, scope),
    )


def planning(
    user: Viewer,
    db: DbDep,
    site: Annotated[int | None, Query(ge=1, le=2_000_000_000)] = None,
    bereich: AreaKey = "",
) -> PlanningOut:
    """Welches Netz läuft voll, wo passt etwas hin, was fällt aus, wenn eine USV oder ein Switch
    ausfällt."""
    scope = scope_of(db, user, site, bereich)
    racks = user.has_any_role(*RACKS)
    return PlanningOut(
        nets=fill(db, scope) if user.has_any_role(*NETZ) else None,
        rooms=room_space(db, scope) if racks else None,
        outages=outages(db, user, scope) if racks else None,
    )
