"""Monitoring-Bereiche: wer welche Zabbix-Hosts sieht (spec.md 8b, „Monitoring-Bereiche“).

Ein Bereich fasst Hostgruppen zusammen, direkt gewählt oder über Präfixe ihrer Namen (auch für
später angelegte Hostgruppen); ein Host gehört zu jedem Bereich, in dem eine seiner
Gruppen liegt. Freigaben an Personen oder Berechtigungsprofile: „lesen“ (Übersicht, Hosts,
Warnungen, Wartungen, Berichte mit Details) oder „berichte“ (nur Berichte ohne Hostdetails),
dazu „others“: andere Bereiche einsehen, nur lesend. Die Stufe „System-Admin“
(`Monitoring.Admin`) sieht alles und pflegt die Bereiche.

Solange es keinen einzigen Bereich gibt (neue Installation), gelten die Rollen wie vor den
Bereichen: `Monitoring.Reader` sieht alles, `Monitoring.Berichte` nur die Berichte.
"""

import uuid
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Final, Literal

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from werkbank.core.models import UserPermissionProfile
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.monitoring.prefixes import matches, stored_prefixes
from werkbank.modules.monitoring.zabbix.models import ZbxArea, ZbxAreaGrant, ZbxHost

ROLE_READ: Final = "lesen"
ROLE_REPORTS: Final = "berichte"
# Lesen und dazu den Umfang (Hostgruppen, Präfixe) des Bereichs pflegen, ohne Überschneidung
ROLE_EDIT: Final = "pflegen"
ROLE_LABELS = {ROLE_READ: "Lesen", ROLE_REPORTS: "Nur Berichte", ROLE_EDIT: "Pflegen"}
Need = Literal["lesen", "berichte"]


def area_prefixes(area: ZbxArea) -> tuple[str, ...]:
    return stored_prefixes(area.prefixes)


def area_group_ids(area: ZbxArea, catalog: Mapping[str, str] | None = None) -> set[str]:
    """Hostgruppen des Bereichs: direkt gewählte und, mit ``catalog`` (ID → Name), alle, deren
    Name mit einem Präfix des Bereichs beginnt."""
    ids = {str(group.get("id")) for group in area.groups or [] if isinstance(group, dict)}
    prefixes = area_prefixes(area)
    if catalog and prefixes:
        ids |= {gid for gid, name in catalog.items() if matches(name, prefixes)}
    return ids


def host_catalog(hosts: Iterable[ZbxHost]) -> dict[str, str]:
    """ID → Name der Hostgruppen, an denen Hosts hängen."""
    out: dict[str, str] = {}
    for host in hosts:
        for group in host.groups or []:
            if isinstance(group, dict) and group.get("id") is not None:
                out.setdefault(str(group["id"]), str(group.get("name") or group["id"]))
    return out


def area_group_names(area: ZbxArea) -> set[str]:
    return {str(group.get("name")) for group in area.groups or [] if isinstance(group, dict)}


def host_group_ids(host: ZbxHost) -> set[str]:
    return {str(group.get("id")) for group in host.groups or [] if isinstance(group, dict)}


def host_in_area(host: ZbxHost, area: ZbxArea) -> bool:
    if area.all_groups:
        return True
    direct = area_group_ids(area)
    prefixes = area_prefixes(area)
    return any(
        str(group.get("id")) in direct or matches(str(group.get("name") or ""), prefixes)
        for group in host.groups or []
        if isinstance(group, dict)
    )


@dataclass
class Access:
    """Was eine Person im Monitoring darf. ``roles``: Bereich → lesen oder berichte („Pflegen“
    zählt als lesen); ``maintain``: Bereiche, deren Umfang sie pflegt."""

    admin: bool
    legacy: bool
    roles: dict[int, str] = field(default_factory=dict)
    others: bool = False
    areas: dict[int, ZbxArea] = field(default_factory=dict)
    maintain: set[int] = field(default_factory=set)

    def can(self, need: Need) -> bool:
        if self.admin:
            return True
        if need == ROLE_READ:
            return any(role == ROLE_READ for role in self.roles.values())
        return bool(self.roles)


def access_of(db: Session, user: CurrentUser) -> Access:
    areas = {area.id: area for area in db.scalars(select(ZbxArea).order_by(ZbxArea.name))}
    admin = user.has_any_role(Role.MONITORING_ADMIN)
    if admin:
        return Access(
            admin=True,
            legacy=False,
            roles=dict.fromkeys(areas, ROLE_READ),
            areas=areas,
            maintain=set(areas),
        )
    if not areas:
        # Neue Installation ohne Bereiche: Rollen wie bisher (0 steht für „alle Hosts“)
        legacy_roles: dict[int, str] = {}
        if user.has_any_role(Role.MONITORING_READER):
            legacy_roles = {0: ROLE_READ}
        elif user.has_any_role(Role.MONITORING_REPORTS):
            # Altes Recht „nur Berichte“ (z. B. aus einer Test-Anmeldung) bleibt so eng wie vorher
            legacy_roles = {0: ROLE_REPORTS}
        return Access(admin=False, legacy=True, roles=legacy_roles, areas={})
    profiles = select(UserPermissionProfile.profile_id).where(
        UserPermissionProfile.user_id == user.user_id
    )
    roles: dict[int, str] = {}
    maintain: set[int] = set()
    others = False
    for grant in db.scalars(
        select(ZbxAreaGrant).where(
            or_(ZbxAreaGrant.user_id == user.user_id, ZbxAreaGrant.profile_id.in_(profiles))
        )
    ):
        if grant.area_id not in areas:
            continue
        role = ROLE_READ if grant.role == ROLE_EDIT else grant.role
        if grant.role == ROLE_EDIT:
            maintain.add(grant.area_id)
        if roles.get(grant.area_id) != ROLE_READ:
            roles[grant.area_id] = role
        if grant.others and role == ROLE_READ:
            others = True
    return Access(
        admin=False, legacy=False, roles=roles, others=others, areas=areas, maintain=maintain
    )


@dataclass
class Scope:
    """Gewählte Bereiche einer Abfrage: welche Hosts (bzw. Gruppen in Berichten) zählen."""

    all_hosts: bool
    hostids: set[str]
    group_names: set[str]
    area_ids: list[int]
    # Freigabe „lesen“ in allen gewählten Bereichen (sonst Berichte ohne Details)
    detail: bool
    # Bereich eines anderen Teams (nur lesend eingesehen)
    foreign: bool = False

    def has(self, hostid: str | None) -> bool:
        return self.all_hosts or (hostid is not None and hostid in self.hostids)


def _forbidden(text: str) -> HTTPException:
    return HTTPException(status.HTTP_403_FORBIDDEN, text)


def parse_area(value: str) -> int | None:
    """``bereich`` aus der Adresse: leer oder „alle“ = alle eigenen, sonst die ID."""
    text = value.strip()
    if text in ("", "alle"):
        return None
    if not text.isdigit() or len(text) > 9:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unbekannter Bereich.")
    return int(text)


def scope_for(db: Session, user: CurrentUser, bereich: str, need: Need) -> Scope:
    """Die Hosts, die eine Abfrage zeigen darf. 403 ohne passende Freigabe, 404 bei
    unbekanntem Bereich."""
    access = access_of(db, user)
    wanted = parse_area(bereich)
    if access.legacy:
        if not access.can(need):
            raise _forbidden("Dafür fehlt dir das Recht im IT-Monitoring.")
        return Scope(True, set(), set(), [], detail=access.roles.get(0) == ROLE_READ)
    if wanted is not None and wanted not in access.areas:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diesen Monitoring-Bereich gibt es nicht.")
    foreign = False
    if access.admin:
        ids = list(access.areas) if wanted is None else [wanted]
        if wanted is None:
            return Scope(True, set(), set(), ids, detail=True)
    elif wanted is None:
        ids = [
            area_id
            for area_id, role in access.roles.items()
            if need == ROLE_REPORTS or role == ROLE_READ
        ]
    elif wanted in access.roles and (need == ROLE_REPORTS or access.roles[wanted] == ROLE_READ):
        ids = [wanted]
    elif access.others:
        ids = [wanted]
        foreign = True
    else:
        raise _forbidden("Dieser Monitoring-Bereich ist für dich nicht freigegeben.")
    if not ids:
        raise _forbidden("Für dich ist kein Monitoring-Bereich freigegeben.")
    chosen = [access.areas[area_id] for area_id in ids]
    detail = access.admin or foreign or all(access.roles.get(i) == ROLE_READ for i in ids)
    if any(area.all_groups for area in chosen):
        return Scope(True, set(), set(), ids, detail=detail, foreign=foreign)
    hosts = list(db.scalars(select(ZbxHost)))
    catalog = host_catalog(hosts)
    groups = set().union(*(area_group_ids(area, catalog) for area in chosen))
    names = set().union(*(area_group_names(area) for area in chosen))
    names |= {catalog[gid] for gid in groups if gid in catalog}
    hostids = {host.hostid for host in hosts if host_group_ids(host) & groups}
    return Scope(False, hostids, names, ids, detail=detail, foreign=foreign)


def readable_hosts(db: Session, user: CurrentUser) -> Scope:
    """Alle Hosts, die die Person lesen darf: eigene Bereiche mit „lesen“ und, mit „andere
    einsehen“, alle Bereiche (für Hostdetails aus Wartungen und Links)."""
    access = access_of(db, user)
    if access.legacy or access.admin:
        return scope_for(db, user, "", ROLE_READ)
    if access.others:
        groups: set[str] = set()
        for area in access.areas.values():
            if area.all_groups:
                return Scope(True, set(), set(), list(access.areas), detail=True)
        hosts = list(db.scalars(select(ZbxHost)))
        catalog = host_catalog(hosts)
        for area in access.areas.values():
            groups |= area_group_ids(area, catalog)
        hostids = {host.hostid for host in hosts if host_group_ids(host) & groups}
        return Scope(False, hostids, set(), list(access.areas), detail=True)
    return scope_for(db, user, "", ROLE_READ)


def readers_of(db: Session, area: ZbxArea) -> set[uuid.UUID]:
    """Personen mit „lesen“ in einem Bereich (direkt oder über ein Profil)."""
    users: set[uuid.UUID] = set()
    profiles: list[int] = []
    for grant in db.scalars(
        select(ZbxAreaGrant).where(
            ZbxAreaGrant.area_id == area.id, ZbxAreaGrant.role.in_((ROLE_READ, ROLE_EDIT))
        )
    ):
        if grant.user_id is not None:
            users.add(grant.user_id)
        elif grant.profile_id is not None:
            profiles.append(grant.profile_id)
    if profiles:
        users |= set(
            db.scalars(
                select(UserPermissionProfile.user_id).where(
                    UserPermissionProfile.profile_id.in_(profiles)
                )
            )
        )
    return users
