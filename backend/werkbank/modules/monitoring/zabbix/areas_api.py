"""Monitoring-Bereiche: eigene Bereiche (für alle im Monitoring) und Pflege (Stufe „Verwalten“).

Pflegen darf nur die Stufe „Verwalten“ (`Monitoring.Admin`) mit frischer Anmeldung; jede
Änderung steht im Audit-Log (spec.md 8b, „Monitoring-Bereiche“). Wer im Bereich „Pflegen“ hat,
ändert dessen Hostgruppen und Präfixe, aber nur ohne Überschneidung mit anderen Bereichen
(„Umfang“ unten).
"""

import uuid
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.admin_settings import client_ip
from werkbank.core.audit import write_audit
from werkbank.core.deps import DbDep, require_recent_login, require_roles
from werkbank.core.models import PermissionProfile, User
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.tasks import TaskItem, counted
from werkbank.modules.monitoring.area_overlap import group_conflicts
from werkbank.modules.monitoring.prefixes import PREFIX_LEN, PREFIX_MAX, clean_prefixes
from werkbank.modules.monitoring.zabbix.areas import (
    ROLE_EDIT,
    ROLE_LABELS,
    ROLE_READ,
    access_of,
    area_group_ids,
    area_prefixes,
    host_catalog,
    host_group_ids,
    host_in_area,
)
from werkbank.modules.monitoring.zabbix.models import (
    ZbxArea,
    ZbxAreaGrant,
    ZbxGroupSite,
    ZbxHost,
)

router = APIRouter(prefix="/api/monitoring/zabbix/areas")
MODULE = "monitoring"
GROUPS_MAX = 500
GRANTS_MAX = 200

MonitoringUser = Annotated[
    CurrentUser, Depends(require_roles(Role.MONITORING_READER, Role.MONITORING_REPORTS))
]
AreaAdmin = Annotated[CurrentUser, Depends(require_roles(Role.MONITORING_ADMIN))]
AreaWriter = Annotated[CurrentUser, Depends(require_recent_login(Role.MONITORING_ADMIN))]
ScopeWriter = Annotated[
    CurrentUser,
    Depends(require_recent_login(Role.MONITORING_READER, Role.MONITORING_REPORTS)),
]


# ---------- Eigene Bereiche ----------


class MyAreaOut(BaseModel):
    id: int
    name: str
    # lesen, berichte; bei fremden Bereichen (andere einsehen) „lesen“ mit own=False
    role: str
    own: bool
    # Umfang des Bereichs pflegen („Pflegen“, ohne die Stufe „Verwalten“)
    maintain: bool = False


class MyAreasOut(BaseModel):
    # Noch keine Bereiche angelegt: Rollen wie bisher
    legacy: bool
    admin: bool
    others: bool
    areas: list[MyAreaOut]


@router.get("/me")
def my_areas(user: MonitoringUser, db: DbDep) -> MyAreasOut:
    """Bereiche für die Auswahl oben in Übersicht, Hosts, Wartungen und Berichten."""
    access = access_of(db, user)
    areas = [
        MyAreaOut(
            id=area_id,
            name=access.areas[area_id].name,
            role=role,
            own=True,
            maintain=not access.admin and area_id in access.maintain,
        )
        for area_id, role in access.roles.items()
        if area_id in access.areas
    ]
    if access.others:
        areas += [
            MyAreaOut(id=area.id, name=area.name, role=ROLE_READ, own=False)
            for area in access.areas.values()
            if area.id not in access.roles
        ]
    areas.sort(key=lambda item: (not item.own, item.name.lower()))
    return MyAreasOut(legacy=access.legacy, admin=access.admin, others=access.others, areas=areas)


# ---------- Pflege ----------


class GroupRef(BaseModel):
    id: str = Field(min_length=1, max_length=20, pattern=r"^\d+$")
    name: str = Field(default="", max_length=255)


class GrantOut(BaseModel):
    kind: Literal["person", "profil"]
    user_id: uuid.UUID | None
    oid: str | None
    profile_id: int | None
    name: str
    role: str
    role_label: str
    others: bool


class AreaOut(BaseModel):
    id: int
    name: str
    all_groups: bool
    # Direkt gewählte Hostgruppen
    groups: list[GroupRef]
    # Präfixe der Hostgruppen-Namen und die Hostgruppen, die sie heute treffen
    prefixes: list[str]
    prefix_groups: list[GroupRef]
    hosts: int
    # Hosts, die auch in einem anderen Bereich liegen
    shared: int
    notify: bool
    min_severity: int
    grants: list[GrantOut]
    updated_at: datetime


class GroupOut(BaseModel):
    id: str
    name: str
    hosts: int
    areas: list[int]


class PersonOut(BaseModel):
    id: uuid.UUID
    oid: str
    name: str


class ProfileOut(BaseModel):
    id: int
    name: str


class AreasAdminOut(BaseModel):
    areas: list[AreaOut]
    groups: list[GroupOut]
    # Hostgruppen ohne Bereich (Hosts sieht nur „Verwalten“)
    unassigned: list[GroupOut]
    people: list[PersonOut]
    profiles: list[ProfileOut]


def _catalog(db: Session) -> tuple[dict[str, str], dict[str, int], list[ZbxHost]]:
    """Hostgruppen aus Zabbix (Name, Zahl der Hosts) und die Hosts."""
    hosts = list(db.scalars(select(ZbxHost)))
    names: dict[str, str] = {
        row.groupid: row.group_name for row in db.scalars(select(ZbxGroupSite))
    }
    counts: dict[str, int] = {}
    for host in hosts:
        for group in host.groups or []:
            if isinstance(group, dict) and group.get("id") is not None:
                gid = str(group["id"])
                names.setdefault(gid, str(group.get("name", gid)))
                counts[gid] = counts.get(gid, 0) + 1
    return names, counts, hosts


def _overview(db: Session) -> AreasAdminOut:
    names, counts, hosts = _catalog(db)
    areas = list(db.scalars(select(ZbxArea).order_by(ZbxArea.name)))
    grants = list(db.scalars(select(ZbxAreaGrant)))
    users = {
        row.id: row
        for row in db.scalars(
            select(User).where(User.id.in_([g.user_id for g in grants if g.user_id]))
        )
    }
    profiles = {row.id: row.name for row in db.scalars(select(PermissionProfile))}
    members: dict[str, list[int]] = {}
    for area in areas:
        for gid in area_group_ids(area, names):
            members.setdefault(gid, []).append(area.id)
    out: list[AreaOut] = []
    for area in areas:
        inside = [host for host in hosts if host_in_area(host, area)]
        shared = sum(
            1
            for host in inside
            if any(other.id != area.id and host_in_area(host, other) for other in areas)
        )
        own = []
        for grant in grants:
            if grant.area_id != area.id:
                continue
            person = users.get(grant.user_id) if grant.user_id else None
            own.append(
                GrantOut(
                    kind="person" if grant.user_id else "profil",
                    user_id=grant.user_id,
                    oid=person.entra_oid.lower() if person else None,
                    profile_id=grant.profile_id,
                    name=(person.display_name if person else profiles.get(grant.profile_id or 0))
                    or "-",
                    role=grant.role,
                    role_label=ROLE_LABELS.get(grant.role, grant.role),
                    others=grant.others,
                )
            )
        own.sort(key=lambda item: (item.kind != "profil", item.name.lower()))
        direct = area_group_ids(area)
        out.append(
            AreaOut(
                id=area.id,
                name=area.name,
                all_groups=area.all_groups,
                groups=[
                    GroupRef(id=gid, name=names.get(gid, str(group.get("name", gid))))
                    for group in area.groups or []
                    if isinstance(group, dict) and (gid := str(group.get("id")))
                ],
                prefixes=list(area_prefixes(area)),
                prefix_groups=sorted(
                    (
                        GroupRef(id=gid, name=names[gid])
                        for gid in area_group_ids(area, names) - direct
                        if gid in names
                    ),
                    key=lambda item: item.name.lower(),
                ),
                hosts=len(inside),
                shared=shared,
                notify=area.notify,
                min_severity=area.min_severity,
                grants=own,
                updated_at=area.updated_at,
            )
        )
    all_area = any(area.all_groups for area in areas)
    groups = sorted(
        (
            GroupOut(id=gid, name=name, hosts=counts.get(gid, 0), areas=members.get(gid, []))
            for gid, name in names.items()
        ),
        key=lambda item: item.name.lower(),
    )
    unassigned = (
        []
        if all_area or not areas
        else [group for group in groups if not group.areas and group.hosts > 0]
    )
    people = [
        PersonOut(id=row.id, oid=row.entra_oid.lower(), name=row.display_name)
        for row in db.scalars(select(User).order_by(User.display_name))
    ]
    return AreasAdminOut(
        areas=out,
        groups=groups,
        unassigned=unassigned,
        people=people,
        profiles=[
            ProfileOut(id=pid, name=name)
            for pid, name in sorted(profiles.items(), key=lambda item: item[1].lower())
        ],
    )


@router.get("")
def list_areas(user: AreaAdmin, db: DbDep) -> AreasAdminOut:
    """Alle Bereiche mit Hostgruppen, Freigaben und den Hostgruppen ohne Bereich."""
    return _overview(db)


class GrantIn(BaseModel):
    user_id: uuid.UUID | None = None
    profile_id: int | None = Field(default=None, ge=1)
    role: Literal["lesen", "berichte", "pflegen"]
    others: bool = False


class AreaIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    all_groups: bool = False
    groups: list[GroupRef] = Field(default_factory=list, max_length=GROUPS_MAX)
    prefixes: list[Annotated[str, Field(max_length=PREFIX_LEN)]] = Field(
        default_factory=list, max_length=PREFIX_MAX
    )
    notify: bool = False
    min_severity: int = Field(default=4, ge=0, le=5)
    grants: list[GrantIn] = Field(default_factory=list, max_length=GRANTS_MAX)


def _invalid(text: str) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, text)


def _apply(db: Session, area: ZbxArea, body: AreaIn) -> None:
    name = " ".join(body.name.split())
    if not name:
        raise _invalid("Der Bereich braucht einen Namen.")
    other = db.scalars(
        select(ZbxArea).where(func.lower(ZbxArea.name) == name.lower(), ZbxArea.id != area.id)
    ).first()
    if other is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Einen Bereich mit diesem Namen gibt es.")
    names, _, _ = _catalog(db)
    groups: dict[str, str] = {}
    for group in body.groups:
        if group.id not in names:
            raise _invalid(f"Die Hostgruppe {group.id} gibt es in Zabbix nicht.")
        groups[group.id] = names[group.id]
    prefixes = clean_prefixes(body.prefixes)
    if not body.all_groups and not groups and not prefixes:
        raise _invalid("Wähle mindestens eine Hostgruppe, ein Präfix oder „Alle Hostgruppen“.")
    seen_users: set[uuid.UUID] = set()
    seen_profiles: set[int] = set()
    for grant in body.grants:
        if (grant.user_id is None) == (grant.profile_id is None):
            raise _invalid("Eine Freigabe gilt für eine Person oder ein Profil.")
        if grant.user_id is not None:
            if grant.user_id in seen_users or db.get(User, grant.user_id) is None:
                raise _invalid("Unbekannte oder doppelte Person in den Freigaben.")
            seen_users.add(grant.user_id)
        if grant.profile_id is not None:
            if (
                grant.profile_id in seen_profiles
                or db.get(PermissionProfile, grant.profile_id) is None
            ):
                raise _invalid("Unbekanntes oder doppeltes Profil in den Freigaben.")
            seen_profiles.add(grant.profile_id)
    was_notifying = area.notify
    area.name = name
    area.all_groups = body.all_groups
    area.groups = [] if body.all_groups else [{"id": k, "name": v} for k, v in groups.items()]
    area.prefixes = [] if body.all_groups else prefixes
    area.notify = body.notify
    area.min_severity = body.min_severity
    if body.notify and (not was_notifying or area.notify_since is None):
        # Nur Warnungen, die ab jetzt beginnen
        area.notify_since = now_utc()
    if not body.notify:
        area.notify_since = None
    db.flush()
    db.execute(delete(ZbxAreaGrant).where(ZbxAreaGrant.area_id == area.id))
    for grant in body.grants:
        db.add(
            ZbxAreaGrant(
                area_id=area.id,
                user_id=grant.user_id,
                profile_id=grant.profile_id,
                role=grant.role,
                others=grant.others and grant.role in (ROLE_READ, ROLE_EDIT),
            )
        )


def _audit(db: Session, request: Request, user: CurrentUser, action: str, area: ZbxArea) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"zabbix.bereich_{action}",
        user_id=user.user_id,
        object_type="monitoring_bereich",
        object_id=str(area.id),
        ip=client_ip(request),
        details={
            "name": area.name,
            "alle_hostgruppen": area.all_groups,
            "hostgruppen": len(area.groups or []),
            "praefixe": list(area_prefixes(area)),
            "benachrichtigung": area.notify,
        },
    )


@router.post("", status_code=status.HTTP_201_CREATED)
def create_area(body: AreaIn, request: Request, user: AreaWriter, db: DbDep) -> AreasAdminOut:
    area = ZbxArea(name="", groups=[])
    db.add(area)
    _apply(db, area, body)
    _audit(db, request, user, "angelegt", area)
    db.commit()
    return _overview(db)


def _area(db: Session, area_id: int) -> ZbxArea:
    area = db.get(ZbxArea, area_id)
    if area is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diesen Monitoring-Bereich gibt es nicht.")
    return area


@router.put("/{area_id}")
def update_area(
    area_id: int, body: AreaIn, request: Request, user: AreaWriter, db: DbDep
) -> AreasAdminOut:
    area = _area(db, area_id)
    _apply(db, area, body)
    _audit(db, request, user, "geaendert", area)
    db.commit()
    return _overview(db)


@router.delete("/{area_id}")
def delete_area(area_id: int, request: Request, user: AreaWriter, db: DbDep) -> AreasAdminOut:
    """Löscht den Bereich samt Freigaben. Wer nur darüber Zugriff hatte, sieht die Hosts nicht
    mehr."""
    area = _area(db, area_id)
    _audit(db, request, user, "geloescht", area)
    db.delete(area)
    db.commit()
    return _overview(db)


# ---------- Umfang („Pflegen“ im Bereich) ----------


class ScopeGroupOut(BaseModel):
    id: str
    name: str
    hosts: int
    # Gehört schon zu einem anderen Bereich (ohne dessen Namen)
    taken: bool


class ScopeOut(BaseModel):
    id: int
    name: str
    all_groups: bool
    groups: list[GroupRef]
    prefixes: list[str]
    prefix_groups: list[GroupRef]
    catalog: list[ScopeGroupOut]


class ScopeIn(BaseModel):
    groups: list[GroupRef] = Field(default_factory=list, max_length=GROUPS_MAX)
    prefixes: list[Annotated[str, Field(max_length=PREFIX_LEN)]] = Field(
        default_factory=list, max_length=PREFIX_MAX
    )


def _maintained(db: Session, user: CurrentUser, area_id: int) -> ZbxArea:
    """Bereich, den die Person pflegt (oder Stufe „Verwalten“); fremd 404, ohne „Pflegen“ 403."""
    access = access_of(db, user)
    area = access.areas.get(area_id)
    if area is None or (not access.admin and area_id not in access.roles):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diesen Monitoring-Bereich gibt es nicht.")
    if area_id not in access.maintain:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "Den Umfang pflegt, wer im Bereich „Pflegen“ hat."
        )
    return area


def _others(db: Session, area: ZbxArea) -> list[ZbxArea]:
    return [
        other
        for other in db.scalars(select(ZbxArea).where(ZbxArea.id != area.id))
        if not other.all_groups
    ]


def _scope(db: Session, area: ZbxArea) -> ScopeOut:
    names, counts, _ = _catalog(db)
    taken = set().union(set(), *(area_group_ids(other, names) for other in _others(db, area)))
    direct = area_group_ids(area)
    return ScopeOut(
        id=area.id,
        name=area.name,
        all_groups=area.all_groups,
        groups=[
            GroupRef(id=gid, name=names.get(gid, str(group.get("name", gid))))
            for group in area.groups or []
            if isinstance(group, dict) and (gid := str(group.get("id")))
        ],
        prefixes=list(area_prefixes(area)),
        prefix_groups=sorted(
            (
                GroupRef(id=gid, name=names[gid])
                for gid in area_group_ids(area, names) - direct
                if gid in names
            ),
            key=lambda item: item.name.lower(),
        ),
        catalog=sorted(
            (
                ScopeGroupOut(id=gid, name=name, hosts=counts.get(gid, 0), taken=gid in taken)
                for gid, name in names.items()
            ),
            key=lambda item: item.name.lower(),
        ),
    )


@router.get("/{area_id}/scope")
def read_scope(area_id: int, user: MonitoringUser, db: DbDep) -> ScopeOut:
    """Umfang des Bereichs zum Pflegen, mit den Hostgruppen aus Zabbix."""
    return _scope(db, _maintained(db, user, area_id))


@router.put("/{area_id}/scope")
def update_scope(
    area_id: int, body: ScopeIn, request: Request, user: ScopeWriter, db: DbDep
) -> ScopeOut:
    """Hostgruppen und Präfixe ändern („Pflegen“ im Bereich, frische Anmeldung). Was neu
    dazukommt, darf keinen anderen Bereich treffen."""
    area = _maintained(db, user, area_id)
    if area.all_groups:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Der Bereich umfasst alle Hostgruppen. Das ändert nur, wer im IT-Monitoring "
            "„Verwalten“ hat.",
        )
    names, _, _ = _catalog(db)
    groups: dict[str, str] = {}
    for group in body.groups:
        if group.id not in names:
            raise _invalid(f"Die Hostgruppe {group.id} gibt es in Zabbix nicht.")
        groups[group.id] = names[group.id]
    prefixes = clean_prefixes(body.prefixes)
    if not groups and not prefixes:
        raise _invalid("Wähle mindestens eine Hostgruppe oder ein Präfix.")
    others = _others(db, area)
    problems = group_conflicts(
        names=names,
        before=area_group_ids(area, names),
        groups=groups,
        prefixes=prefixes,
        old_prefixes=area_prefixes(area),
        taken=set().union(set(), *(area_group_ids(other, names) for other in others)),
        other_prefixes=[p for other in others for p in area_prefixes(other)],
        noun="Hostgruppe",
        nouns="Hostgruppen",
    )
    if problems:
        raise _invalid(" ".join(problems))
    area.groups = [{"id": k, "name": v} for k, v in groups.items()]
    area.prefixes = prefixes
    area.updated_at = now_utc()
    _audit(db, request, user, "umfang_geaendert", area)
    db.commit()
    return _scope(db, area)


# ---------- Aufgabe ----------


def area_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Für die Stufe „Verwalten“: Hostgruppen mit Hosts, die in keinem Bereich liegen."""
    if not user.has_any_role(Role.MONITORING_ADMIN):
        return []
    areas = list(db.scalars(select(ZbxArea)))
    if not areas or any(area.all_groups for area in areas):
        return []
    hosts = list(db.scalars(select(ZbxHost)))
    catalog = host_catalog(hosts)
    assigned = set().union(*(area_group_ids(area, catalog) for area in areas))
    loose: set[str] = set()
    for host in hosts:
        groups = host_group_ids(host)
        if groups and not groups & assigned:
            loose |= groups
    if not loose:
        return []
    return [
        TaskItem(
            module="IT-Monitoring",
            area="Zabbix",
            title=counted(
                len(loose),
                "Zabbix-Hostgruppe einem Bereich zuordnen",
                "Zabbix-Hostgruppen einem Bereich zuordnen",
            ),
            subtitle="Ihre Hosts sieht sonst nur, wer im IT-Monitoring „Verwalten“ hat.",
            link="/monitoring/zabbix/bereiche",
            count=len(loose),
        )
    ]
