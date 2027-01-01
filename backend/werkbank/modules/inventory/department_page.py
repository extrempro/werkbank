"""Abteilungen: Liste und Seite je Abteilung, was sie nutzt und wofür sie zuständig ist.

Hier wird nur zusammengestellt, was an anderer Stelle steht, mit denselben Regeln wie dort:
Stellen ohne Konto, Arbeitsplatz und Gerät zählen nicht (Liste der Stellen), Geräte haben die
Abteilung der Hardware-Liste, Kosten rechnen wie „Kosten je Abteilung“ an der Software.

Lesen darf, wer den IT-Bestand liest. Was ein eigenes Recht hat (Netz, Racks, Software,
Kontingente, Konten ohne Stelle, M365-Einstellungen), fehlt ohne dieses Recht ganz, auch die
Anzahl. Tickets liefert tickets/work_api.py.
"""

import ipaddress
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from typing import Any

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.navigation import LICENSES, NETZ, RACKS, SOFTWARE
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.api import (
    STATUS_ACTIVE,
    HardwareSummary,
    ObjectId,
    Reader,
    all_hardware,
)
from werkbank.modules.inventory.departments import DepartmentRef, department_refs
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.inventory.position_links import (
    ACCOUNT_ROLES,
    SETTING_ROLES,
    account_link,
    setting_link,
)
from werkbank.modules.inventory.staff import (
    PositionSummary,
    WorkplaceSummary,
    position_summaries,
    workplace_summaries,
)
from werkbank.modules.inventory.workplace_usage import KindCount
from werkbank.modules.licensing.models import LicPackage, LicPosition, LicQuota, LicQuotaMember
from werkbank.modules.licensing.quotas_api import quota_rows
from werkbank.modules.network.models import NetIpBlock, NetParent, NetSubnet, NetVlan, NetZone
from werkbank.modules.racks.common import name_order
from werkbank.modules.racks.models import KINDS as RACK_KINDS
from werkbank.modules.racks.models import Rack, RackDevice
from werkbank.modules.responsibilities.models import (
    Drive,
    Responsibility,
    ResponsibilityRole,
    Subject,
    Team,
)
from werkbank.modules.responsibilities.positions import (
    accounts_by_department,
    settings_by_department,
)
from werkbank.modules.software.api import contract_price
from werkbank.modules.software.models import Software, SoftwareQuota, SoftwareUser
from werkbank.modules.software.persons_api import positions_of

router = APIRouter(prefix="/api/inventory")

SUBNETS = "/bestand/netz/netze"
PARENTS = "/bestand/netz/netze/uebergeordnet"
VLANS = "/bestand/netz/vlans"
ZONES = "/bestand/netz/dns"
BLOCKS = "/bestand/netz/ips"
RACKS_PAGE = "/bestand/racks"
DEVICES = "/bestand/racks/geraete"
RESPONSIBILITIES = "/bestand/zustaendigkeiten"


class DutyItem(BaseModel):
    """Ein Eintrag, für den die Abteilung zuständig ist."""

    name: str
    # Zweite Zeile, z. B. Raum oder Rolle
    sub: str
    link: str


class Duty(BaseModel):
    """Einträge einer Art, z. B. Netze."""

    key: str
    items: list[DutyItem]


class DutyCount(BaseModel):
    key: str
    count: int


class DepartmentRow(DepartmentRef):
    positions: int
    # davon ohne Person
    vacant: int
    workplaces: int
    pool: int
    kinds: list[KindCount]
    duties: list[DutyCount]


class DepartmentList(BaseModel):
    items: list[DepartmentRow]
    # Was keiner Abteilung zugeordnet ist und deshalb in keiner Zeile steht
    positions_without: int
    duties_without: list[DutyCount]


class PlannedPackages(BaseModel):
    """Geplante M365-Pakete einer Stelle, sonst das des Kontingents ihrer Person."""

    names: list[str]
    quota: bool = False


class DepartmentPosition(PositionSummary):
    packages: PlannedPackages


class PackageCount(BaseModel):
    name: str
    # Stellen, an denen es geplant ist
    count: int


class QuotaRow(BaseModel):
    id: int
    name: str
    package: str | None
    amount: int
    used: int


class SoftwareRow(BaseModel):
    id: int
    name: str
    # Personen der Abteilung mit mindestens einer Lizenz
    persons: int
    # Netto je Lizenz und Jahr; None: unbekannt oder je Kontingent verschieden
    price_cents: int | None
    # Netto im Jahr; None: für keine der Lizenzen ist ein Preis bekannt
    cents: int | None
    # Ein Teil der Lizenzen hat keinen Preis und fehlt in der Summe
    incomplete: bool


class DepartmentPage(DepartmentRef):
    positions: list[DepartmentPosition]
    # Stellen ohne Konto, Arbeitsplatz und Gerät: in der Liste der Stellen ausgeblendet
    hidden: int
    # Arbeitsplätze ihrer Stellen und die Pool-Arbeitsplätze
    workplaces: list[WorkplaceSummary]
    pool: list[WorkplaceSummary]
    devices: list[HardwareSummary]
    # Geräte, die auch bei einer anderen Abteilung zählen (geteilte Arbeitsplätze)
    shared_devices: int
    kinds: list[KindCount]
    packages: list[PackageCount]
    # None ohne das Recht dazu
    quotas: list[QuotaRow] | None
    software: list[SoftwareRow] | None
    duties: list[Duty]
    # Arten, die die Person wegen ihrer Rechte sieht; ohne Einträge fehlen sie in `duties`
    duty_keys: list[str]


def _devices(db: Session) -> dict[int, list[HardwareSummary]]:
    """Abteilung → Geräte, die sie nutzt; wie die Hardware-Liste ohne die ausgemusterten."""
    found: dict[int, list[HardwareSummary]] = defaultdict(list)
    for row in all_hardware(db):
        if row.status == STATUS_ACTIVE:
            for department in row.departments:
                found[department.id].append(row)
    return found


def kind_counts(kinds: Iterable[str]) -> list[KindCount]:
    counter = Counter(kinds)
    return [KindCount(kind=kind, count=counter[kind]) for kind in sorted(counter, key=str.casefold)]


# --- Zuständigkeiten ----------------------------------------------------------------------------


@dataclass(frozen=True)
class DutySource:
    """Woher eine Art von Einträgen kommt: Abteilung (None: ohne) und Eintrag."""

    key: str
    roles: tuple[str, ...]
    load: Callable[[Session], list[tuple[int | None, DutyItem]]]


def _cidr_key(cidr: str) -> tuple[int, int, int]:
    net = ipaddress.ip_network(cidr)
    return net.version, int(net.network_address), net.prefixlen


def _nets(path: str, model: type[NetSubnet] | type[NetParent]) -> Any:
    def load(db: Session) -> list[tuple[int | None, DutyItem]]:
        rows = db.execute(select(model.id, model.cidr, model.name, model.department_id)).all()
        return [
            (department, DutyItem(name=cidr, sub=name, link=f"{path}/{row_id}"))
            for row_id, cidr, name, department in sorted(rows, key=lambda row: _cidr_key(row.cidr))
        ]

    return load


def _vlans(db: Session) -> list[tuple[int | None, DutyItem]]:
    rows = db.scalars(select(NetVlan).order_by(NetVlan.number, NetVlan.id))
    return [
        (
            row.department_id,
            DutyItem(name=f"VLAN {row.number}", sub=row.name, link=f"{VLANS}/{row.id}"),
        )
        for row in rows
    ]


def _zones(db: Session) -> list[tuple[int | None, DutyItem]]:
    rows = db.execute(
        select(NetZone.id, NetZone.name, NetZone.provider, NetZone.department_id).order_by(
            NetZone.name
        )
    )
    return [
        (department, DutyItem(name=name, sub=provider, link=f"{ZONES}/{row_id}"))
        for row_id, name, provider, department in rows
    ]


def _blocks(db: Session) -> list[tuple[int | None, DutyItem]]:
    """Ein Block hat keine eigene Seite: Der Link führt zu den Blöcken seiner Abteilung."""
    rows = db.execute(
        select(NetIpBlock.cidr, NetIpBlock.label, NetIpBlock.provider, NetIpBlock.department_id)
    ).all()
    return [
        (
            department,
            DutyItem(
                name=cidr, sub=label or provider, link=f"{BLOCKS}?abteilung={department or 'ohne'}"
            ),
        )
        for cidr, label, provider, department in sorted(rows, key=lambda row: _cidr_key(row.cidr))
    ]


def _racks(db: Session) -> list[tuple[int | None, DutyItem]]:
    rows = sorted(db.scalars(select(Rack)), key=lambda row: (name_order(row.name), row.id))
    return [
        (
            row.department_id,
            DutyItem(
                name=row.name,
                sub=f"{row.units} HE",
                link=f"{RACKS_PAGE}/raum/{row.room_id}?rack={row.id}",
            ),
        )
        for row in rows
    ]


def _rack_devices(db: Session) -> list[tuple[int | None, DutyItem]]:
    racks = dict(db.execute(select(Rack.id, Rack.name)).all())
    rows = sorted(db.scalars(select(RackDevice)), key=lambda row: (name_order(row.name), row.id))
    return [
        (
            row.department_id,
            DutyItem(
                name=row.name,
                sub=", ".join(
                    part
                    for part in (
                        RACK_KINDS.get(row.kind, row.kind),
                        f"Rack {racks[row.rack_id]}" if row.rack_id in racks else "",
                    )
                    if part
                ),
                link=f"{DEVICES}/{row.id}",
            ),
        )
        for row in rows
    ]


def _subjects(kind: str) -> Callable[[Session], list[tuple[int | None, DutyItem]]]:
    """Software, Laufwerke und Teams: zuständig über eine ihrer Stellen. Ohne Abteilung gibt es
    hier nicht: Zuständig sind Stellen, Personen oder Externe."""

    def load(db: Session) -> list[tuple[int | None, DutyItem]]:
        title = func.coalesce(Software.name, Drive.name, Team.name)
        found: dict[tuple[int, int], tuple[str, list[str]]] = {}
        for subject_id, name, department, position, role in db.execute(
            select(
                Subject.id,
                title,
                InventoryPosition.department_id,
                InventoryPosition.name,
                ResponsibilityRole.name,
            )
            .join(Responsibility, Responsibility.subject_id == Subject.id)
            .join(ResponsibilityRole, ResponsibilityRole.id == Responsibility.role_id)
            .join(InventoryPosition, InventoryPosition.id == Responsibility.inventory_position_id)
            .outerjoin(Software, Software.id == Subject.software_id)
            .outerjoin(Drive, Drive.id == Subject.drive_id)
            .outerjoin(Team, Team.id == Subject.team_id)
            .where(Subject.kind == kind)
            .order_by(func.lower(title), Subject.id, ResponsibilityRole.position, Responsibility.id)
        ):
            if department is None:
                continue
            _, roles = found.setdefault((department, subject_id), (name or "Ohne Namen", []))
            roles.append(f"{role}: {position}")
        return [
            (
                department,
                DutyItem(
                    name=name,
                    sub=", ".join(roles),
                    link=f"{RESPONSIBILITIES}?auswahl={subject_id}",
                ),
            )
            for (department, subject_id), (name, roles) in found.items()
        ]

    return load


def _accounts(db: Session) -> list[tuple[int | None, DutyItem]]:
    return [
        (
            department,
            DutyItem(
                name=row.name or row.upn, sub=f"zuständig: {position}", link=account_link(row.id)
            ),
        )
        for department, position, row in accounts_by_department(db)
    ]


def _settings(db: Session) -> list[tuple[int | None, DutyItem]]:
    return [
        (
            department,
            DutyItem(name=row.path, sub=f"verantwortlich: {position}", link=setting_link(row.id)),
        )
        for department, position, row in settings_by_department(db)
    ]


# Zuständigkeiten sieht jeder mit IT-Bestand (responsibilities/service.py)
DUTIES = (
    DutySource("netze", NETZ, _nets(SUBNETS, NetSubnet)),
    DutySource("uebergeordnet", NETZ, _nets(PARENTS, NetParent)),
    DutySource("vlans", NETZ, _vlans),
    DutySource("zonen", NETZ, _zones),
    DutySource("bloecke", NETZ, _blocks),
    DutySource("racks", RACKS, _racks),
    DutySource("geraete", RACKS, _rack_devices),
    DutySource("software", (), _subjects("software")),
    DutySource("laufwerke", (), _subjects("laufwerk")),
    DutySource("teams", (), _subjects("team")),
    DutySource("konten", ACCOUNT_ROLES, _accounts),
    DutySource("einstellungen", SETTING_ROLES, _settings),
)


def visible_duties(db: Session, user: CurrentUser) -> dict[str, dict[int | None, list[DutyItem]]]:
    """Art → Abteilung → Einträge, nur Arten, die die Person lesen darf."""
    found: dict[str, dict[int | None, list[DutyItem]]] = {}
    for source in DUTIES:
        if source.roles and not user.has_any_role(*source.roles):
            continue
        rows: dict[int | None, list[DutyItem]] = defaultdict(list)
        for department, item in source.load(db):
            rows[department].append(item)
        found[source.key] = rows
    return found


def _duty_counts(
    duties: dict[str, dict[int | None, list[DutyItem]]], department: int | None
) -> list[DutyCount]:
    return [
        DutyCount(key=key, count=len(rows[department]))
        for key, rows in duties.items()
        if department in rows
    ]


# --- Lizenzen und Software ----------------------------------------------------------------------


def _planned(db: Session, positions: list[PositionSummary]) -> dict[int, PlannedPackages]:
    """Wie an der Stelle (licensing/bestand_api.py): Plant sie nichts, gilt das Kontingent."""
    ids = [row.id for row in positions]
    found = {
        row.inventory_position_id: [
            pack.name
            for pack in sorted(row.packages, key=lambda p: (p.kind != "basis", p.name.lower()))
        ]
        for row in db.scalars(select(LicPosition).where(LicPosition.inventory_position_id.in_(ids)))
    }
    oids = {row.person.oid for row in positions if row.person}
    by_quota: dict[str, str | None] = {}
    for oid, name in db.execute(
        select(LicQuotaMember.person_oid, LicPackage.name)
        .join(LicQuota, LicQuota.id == LicQuotaMember.quota_id)
        .outerjoin(LicPackage, LicPackage.id == LicQuota.package_id)
        .where(LicQuotaMember.person_oid.in_(oids))
        .order_by(LicQuotaMember.id)
    ):
        by_quota.setdefault(oid, name)
    result: dict[int, PlannedPackages] = {}
    for row in positions:
        quota = by_quota.get(row.person.oid) if row.person else None
        if names := found.get(row.id):
            result[row.id] = PlannedPackages(names=names)
        else:
            result[row.id] = PlannedPackages(names=[quota] if quota else [], quota=bool(quota))
    return result


def _quotas(db: Session, department_id: int) -> list[QuotaRow]:
    rows = quota_rows(db, department_id)
    names = dict(db.execute(select(LicPackage.id, LicPackage.name)).all())
    used = dict(
        db.execute(
            select(LicQuotaMember.quota_id, func.count())
            .where(LicQuotaMember.quota_id.in_([row.id for row in rows]))
            .group_by(LicQuotaMember.quota_id)
        ).all()
    )
    return [
        QuotaRow(
            id=row.id,
            name=row.name,
            package=names.get(row.package_id) if row.package_id else None,
            amount=row.amount,
            used=used.get(row.id, 0),
        )
        for row in rows
    ]


def _software(db: Session, department_id: int) -> list[SoftwareRow]:
    """Software der Personen dieser Abteilung, gerechnet wie „Kosten je Abteilung“ dort."""
    users = db.execute(select(SoftwareUser.quota_id, SoftwareUser.oid)).all()
    positions = positions_of(db, {oid for _, oid in users})
    own: dict[int, list[str]] = defaultdict(list)
    for quota_id, oid in users:
        department = positions.get(oid, ("", None))[1]
        if department and department.id == department_id:
            own[quota_id].append(oid)
    if not own:
        return []
    quotas: dict[int, list[SoftwareQuota]] = defaultdict(list)
    for quota in db.scalars(select(SoftwareQuota)):
        quotas[quota.software_id].append(quota)
    result: list[SoftwareRow] = []
    for row in db.scalars(select(Software).order_by(func.lower(Software.name), Software.id)):
        mine = [quota for quota in quotas[row.id] if quota.id in own]
        if not mine or row.status == "ausser_betrieb":
            continue
        # Den Vertrag nur lesen, wo ein eigener Preis fehlt
        open_price = any(quota.price_cents is None for quota in mine)
        derived = contract_price(db, row, quotas[row.id]) if open_price else None
        prices = {q.id: q.price_cents if q.price_cents is not None else derived for q in mine}
        known = {key: price for key, price in prices.items() if price is not None}
        single = len(set(prices.values())) == 1
        result.append(
            SoftwareRow(
                id=row.id,
                name=row.name,
                persons=len({oid for quota in mine for oid in own[quota.id]}),
                price_cents=next(iter(known.values())) if known and single else None,
                cents=sum(price * len(own[key]) for key, price in known.items()) if known else None,
                incomplete=len(known) < len(prices),
            )
        )
    return result


# --- Schnittstelle ------------------------------------------------------------------------------


@router.get("/departments")
def list_departments(user: Reader, db: DbDep) -> DepartmentList:
    """Alle Abteilungen mit dem, was sie nutzen und wofür sie zuständig sind."""
    positions = [row for row in position_summaries(db) if not row.hidden]
    workplaces: Counter[int] = Counter()
    pool: Counter[int] = Counter()
    for seat in workplace_summaries(db):
        if seat.pool:
            pool.update(seat.departments)
        else:
            # Ein geteilter Arbeitsplatz zählt bei jeder Abteilung, die dort sitzt
            workplaces.update(seat.departments)
    devices = _devices(db)
    duties = visible_duties(db, user)
    return DepartmentList(
        items=[
            DepartmentRow(
                **ref.model_dump(),
                positions=len(own := [row for row in positions if row.department_id == key]),
                vacant=sum(not (row.person or row.person_text) for row in own),
                workplaces=workplaces[key],
                pool=pool[key],
                kinds=kind_counts(row.kind for row in devices[key]),
                duties=_duty_counts(duties, key),
            )
            for key, ref in department_refs(db).items()
        ],
        positions_without=sum(row.department_id is None for row in positions),
        duties_without=_duty_counts(duties, None),
    )


@router.get("/departments/{department_id}")
def read_department(department_id: ObjectId, user: Reader, db: DbDep) -> DepartmentPage:
    """Seite einer Abteilung: was sie nutzt und wofür sie zuständig ist."""
    ref = department_refs(db).get(department_id)
    if ref is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    everyone = [row for row in position_summaries(db) if row.department_id == department_id]
    positions = [row for row in everyone if not row.hidden]
    seats = [seat for seat in workplace_summaries(db) if department_id in seat.departments]
    devices = _devices(db)[department_id]
    # Auch an ausgeblendeten Stellen ist ein Paket geplant und kostet
    planned = _planned(db, everyone)
    duties = visible_duties(db, user)
    counted = Counter(name for entry in planned.values() if not entry.quota for name in entry.names)
    return DepartmentPage(
        **ref.model_dump(),
        positions=[
            DepartmentPosition(**row.model_dump(), packages=planned[row.id]) for row in positions
        ],
        hidden=len(everyone) - len(positions),
        workplaces=[seat for seat in seats if not seat.pool],
        pool=[seat for seat in seats if seat.pool],
        devices=devices,
        shared_devices=sum(len(row.departments) > 1 for row in devices),
        kinds=kind_counts(row.kind for row in devices),
        packages=[
            PackageCount(name=name, count=count)
            for name, count in sorted(counted.items(), key=lambda item: (-item[1], item[0].lower()))
        ],
        quotas=_quotas(db, department_id) if user.has_any_role(*LICENSES) else None,
        software=_software(db, department_id) if user.has_any_role(*SOFTWARE) else None,
        duties=[
            Duty(key=key, items=rows[department_id])
            for key, rows in duties.items()
            if department_id in rows
        ],
        duty_keys=list(duties),
    )
