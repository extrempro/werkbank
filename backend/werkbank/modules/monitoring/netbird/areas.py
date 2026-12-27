"""NetBird-Bereiche: wer welche Peers, Netze, Richtlinien und Änderungen sieht
(spec.md 8b, „NetBird-Bereiche“).

Ein Bereich fasst Gruppen aus NetBird zusammen (nie „All“), direkt gewählt oder über Präfixe
ihrer Namen (auch für später angelegte Gruppen); ein Peer gehört zu jedem Bereich, in
dem eine seiner Gruppen liegt. Daraus folgen die übrigen Objekte:

- Netze, deren Routing-Peer im Bereich liegt (direkt oder über eine Gruppe), mit ihren Ressourcen
- Dienste am Reverse Proxy, deren Ziel ein Peer oder eine Ressource des Bereichs ist
- Richtlinien, deren Quelle oder Ziel eine Gruppe oder Ressource des Bereichs ist
- Änderungen an Gruppen und Richtlinien des Bereichs, Ereignisse zu seinen Objekten

Freigaben an Personen oder Berechtigungsprofile: „lesen“ oder „bestaetigen“, dazu „others“:
andere Bereiche einsehen (nur lesend, Peers nur mit Namen). Die Stufe „Verwalten“
(`NetBird.Admin`) sieht und bestätigt alles und pflegt die Bereiche.

Solange es keinen einzigen Bereich gibt (neue Installation), gelten die Rollen wie vor den
Bereichen: `NetBird.Reader` sieht alles, `NetBird.Approver` bestätigt.
"""

import contextlib
import ipaddress
import re
import uuid
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field, replace
from typing import Any, Final

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from werkbank.core.models import User, UserPermissionProfile
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser
from werkbank.modules.monitoring.netbird.config import stored
from werkbank.modules.monitoring.netbird.models import NbArea, NbAreaGrant, NbChange, NbEvent
from werkbank.modules.monitoring.netbird.watch import WatchSettings, load_watch
from werkbank.modules.monitoring.prefixes import matches, stored_prefixes

ROLE_READ: Final = "lesen"
ROLE_CONFIRM: Final = "bestaetigen"
ROLE_LABELS = {ROLE_READ: "Lesen", ROLE_CONFIRM: "Bestätigen"}
ALL_GROUP = "All"
AREA_PATTERN = re.compile(r"^\d{1,9}$")


def area_prefixes(area: NbArea) -> tuple[str, ...]:
    return stored_prefixes(area.prefixes)


def area_policy_prefixes(area: NbArea) -> tuple[str, ...]:
    return stored_prefixes(area.policy_prefixes)


def area_group_ids(area: NbArea, catalog: Mapping[str, str] | None = None) -> set[str]:
    """Gruppen des Bereichs: direkt gewählte und, mit ``catalog`` (ID → Name der Gruppen aus
    NetBird), alle, deren Name mit einem Präfix des Bereichs beginnt (nie „All“)."""
    ids = {str(group.get("id")) for group in area.groups or [] if isinstance(group, dict)}
    prefixes = area_prefixes(area)
    if catalog and prefixes:
        ids |= {
            gid for gid, name in catalog.items() if name != ALL_GROUP and matches(name, prefixes)
        }
    return ids


def group_catalog(data: Mapping[str, Any]) -> dict[str, str]:
    """ID → Name der Gruppen im Stand von NetBird."""
    return {
        str(group["id"]): str(group.get("name") or group["id"])
        for group in data.get("groups") or []
        if group.get("id")
    }


def area_group_names(area: NbArea) -> set[str]:
    return {str(group.get("name")) for group in area.groups or [] if isinstance(group, dict)}


@dataclass
class Access:
    """Was eine Person in NetBird darf. ``roles``: Bereich → lesen oder bestaetigen."""

    admin: bool
    legacy: bool
    # Nur ohne Bereiche: NetBird.Approver bestätigt wie früher
    legacy_confirm: bool = False
    roles: dict[int, str] = field(default_factory=dict)
    others: bool = False
    areas: dict[int, NbArea] = field(default_factory=dict)

    @property
    def everything(self) -> bool:
        """Sicht auf alle Peers (Stufe „Verwalten“ oder noch keine Bereiche)."""
        return self.admin or self.legacy

    def confirm_areas(self) -> list[int]:
        return [area_id for area_id, role in self.roles.items() if role == ROLE_CONFIRM]

    def may_confirm_any(self) -> bool:
        if self.admin:
            return True
        if self.legacy:
            return self.legacy_confirm
        return bool(self.confirm_areas())


def access_of(db: Session, user: CurrentUser) -> Access:
    areas = {area.id: area for area in db.scalars(select(NbArea).order_by(NbArea.name))}
    if user.has_any_role(Role.NETBIRD_ADMIN):
        return Access(
            admin=True, legacy=False, roles=dict.fromkeys(areas, ROLE_CONFIRM), areas=areas
        )
    if not areas:
        return Access(
            admin=False, legacy=True, legacy_confirm=user.has_any_role(Role.NETBIRD_APPROVER)
        )
    profiles = select(UserPermissionProfile.profile_id).where(
        UserPermissionProfile.user_id == user.user_id
    )
    roles: dict[int, str] = {}
    others = False
    for grant in db.scalars(
        select(NbAreaGrant).where(
            or_(NbAreaGrant.user_id == user.user_id, NbAreaGrant.profile_id.in_(profiles))
        )
    ):
        if grant.area_id not in areas:
            continue
        if roles.get(grant.area_id) != ROLE_CONFIRM:
            roles[grant.area_id] = grant.role
        others = others or grant.others
    return Access(admin=False, legacy=False, roles=roles, others=others, areas=areas)


@dataclass
class Scope:
    """Was eine Abfrage zeigen darf: Objekte der gewählten Bereiche (oder alles)."""

    everything: bool
    area_ids: list[int] = field(default_factory=list)
    groups: set[str] = field(default_factory=set)
    group_names: set[str] = field(default_factory=set)
    peers: set[str] = field(default_factory=set)
    networks: set[str] = field(default_factory=set)
    resources: set[str] = field(default_factory=set)
    services: set[str] = field(default_factory=set)
    policies: set[str] = field(default_factory=set)
    # Präfixe der Bereiche: auch gelöschte Gruppen mit passendem Namen gehören dazu
    prefixes: tuple[str, ...] = ()
    # Präfixe der Policy-Namen (auch gelöschte Policies mit passendem Namen)
    policy_prefixes: tuple[str, ...] = ()
    # Bereich eines anderen Teams (andere einsehen): nur lesend, Peers nur mit Namen
    foreign: bool = False

    def has(self, kind: str, object_id: str) -> bool:
        if self.everything:
            return True
        return object_id in {
            "peer": self.peers,
            "group": self.groups,
            "network": self.networks,
            "service": self.services,
            "policy": self.policies,
            "resource": self.resources,
        }.get(kind, set())

    def has_subject(self, subject: str) -> bool:
        """Betreff eines Hinweises oder Befunds (``peer:…``, ``netz:…``, ``dienst:…`` usw.).
        Was keinem Objekt eines Bereichs gehört (Setup-Keys, Server, SCIM), sieht nur, wer alles
        sieht."""
        if self.everything:
            return True
        kind, _, object_id = subject.partition(":")
        mapping = {
            "peer": "peer",
            "netz": "network",
            "dienst": "service",
            "policy": "policy",
            "group": "group",
        }
        return kind in mapping and self.has(mapping[kind], object_id)

    def has_change(self, change: NbChange) -> bool:
        if self.everything:
            return True
        if change.kind == "group":
            return change.object_id in self.groups or (
                change.object_name != ALL_GROUP and matches(change.object_name, self.prefixes)
            )
        if change.object_id in self.policies or matches(
            change.object_name or "", self.policy_prefixes
        ):
            return True
        # Gelöschte Richtlinie: über die Gruppennamen in den Feldern von vorher
        return _mentions(change.fields, self.group_names, self.prefixes)

    def has_event(self, event: NbEvent) -> bool:
        if self.everything:
            return True
        target = event.target_id
        if any(
            target in items
            for items in (
                self.peers,
                self.groups,
                self.networks,
                self.services,
                self.policies,
                self.resources,
            )
        ):
            return True
        return str((event.meta or {}).get("group_id") or "") in self.groups


def _mentions(fields: Iterable[Any], names: set[str], prefixes: tuple[str, ...] = ()) -> bool:
    if not names and not prefixes:
        return False
    for entry in fields or []:
        if not isinstance(entry, list):
            continue
        for value in entry[1:3]:
            parts = {part.strip() for part in str(value or "").replace(";", ",").split(",")}
            if parts & names or any(
                part != ALL_GROUP and matches(part, prefixes) for part in parts if part
            ):
                return True
    return False


def _peer_hosts(peer: Mapping[str, Any]) -> set[str]:
    hosts = set()
    for key in ("ip", "hostname", "dns_label"):
        value = str(peer.get(key) or "").strip().lower()
        if value:
            hosts |= {value, _short_name(value)}
    return hosts


def _short_name(host: str) -> str:
    """Teil vor dem ersten Punkt; eine IP-Adresse hat keinen Kurznamen und bleibt ganz."""
    try:
        ipaddress.ip_address(host)
    except ValueError:
        return host.split(".")[0]
    return host


def build_scope(
    data: Mapping[str, Any], areas: Iterable[NbArea], *, foreign: bool = False
) -> Scope:
    """Objekte der Bereiche aus dem jüngsten Stand von NetBird."""
    chosen = list(areas)
    ids = [area.id for area in chosen]
    if any(area.all_groups for area in chosen):
        return Scope(True, ids, foreign=foreign)
    catalog = group_catalog(data)
    groups = set().union(*(area_group_ids(area, catalog) for area in chosen)) if chosen else set()
    names = set().union(*(area_group_names(area) for area in chosen)) if chosen else set()
    prefixes = tuple(dict.fromkeys(p for area in chosen for p in area_prefixes(area)))
    policy_prefixes = tuple(dict.fromkeys(p for area in chosen for p in area_policy_prefixes(area)))
    # Aktuelle Namen aus NetBird gehen vor (umbenannte Gruppen)
    for group in data.get("groups") or []:
        if group.get("id") in groups and group.get("name"):
            names.add(str(group["name"]))
    peers = {
        str(peer["id"])
        for peer in data.get("peers") or []
        if peer.get("id") and set(peer.get("groups") or []) & groups
    }
    hosts: set[str] = set()
    for peer in data.get("peers") or []:
        if peer.get("id") in peers:
            hosts |= _peer_hosts(peer)
    networks: set[str] = set()
    resources: set[str] = set()
    ranges: list[ipaddress.IPv4Network | ipaddress.IPv6Network] = []
    for network in list(data.get("networks") or []) + list(data.get("legacy_routes") or []):
        if any(
            (router.get("peer") and router["peer"] in peers)
            or set(router.get("peer_groups") or []) & groups
            for router in network.get("routers") or []
        ):
            networks.add(str(network.get("id")))
            for item in network.get("resources") or []:
                if item.get("id"):
                    resources.add(str(item["id"]))
                address = str(item.get("address") or "").strip().lower()
                if address:
                    hosts.add(address)
                    # Eine Domain statt einer Adresse zählt nur als Name
                    with contextlib.suppress(ValueError):
                        ranges.append(ipaddress.ip_network(address, strict=False))

    def reaches(host: str) -> bool:
        host = host.strip().lower()
        if host in hosts or _short_name(host) in hosts:
            return True
        try:
            address = ipaddress.ip_address(host)
        except ValueError:
            return False
        return any(address in net for net in ranges if net.version == address.version)

    services = {
        str(item["id"])
        for item in data.get("services") or []
        if item.get("id")
        and any(reaches(str(target.get("host") or "")) for target in item.get("targets") or [])
    }
    policies = set()
    for policy in data.get("policies") or []:
        if matches(str(policy.get("name") or ""), policy_prefixes):
            policies.add(str(policy["id"]))
            continue
        for rule in policy.get("rules") or []:
            sides = set(rule.get("sources") or []) | set(rule.get("destinations") or [])
            refs = {
                str((rule.get(key) or {}).get("id") or "")
                for key in ("source_resource", "destination_resource")
            }
            if sides & groups or refs & (resources | peers):
                policies.add(str(policy["id"]))
                break
    return Scope(
        False,
        ids,
        groups=groups,
        group_names=names,
        peers=peers,
        networks=networks,
        resources=resources,
        services=services,
        policies=policies,
        prefixes=prefixes,
        policy_prefixes=policy_prefixes,
        foreign=foreign,
    )


def parse_area(value: str) -> int | None:
    value = (value or "").strip()
    if not value:
        return None
    if not AREA_PATTERN.match(value):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Ungültiger Bereich.")
    return int(value)


def _forbidden(text: str) -> HTTPException:
    return HTTPException(status.HTTP_403_FORBIDDEN, text)


def scope_for(
    db: Session, user: CurrentUser, bereich: str, data: Mapping[str, Any]
) -> tuple[Scope, Access]:
    """Die Objekte, die eine Abfrage zeigen darf. 403 ohne Freigabe, 404 bei unbekanntem
    Bereich. Ohne Wahl: alle eigenen Bereiche."""
    access = access_of(db, user)
    wanted = parse_area(bereich)
    if access.legacy:
        return Scope(True), access
    if wanted is not None and wanted not in access.areas:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diesen NetBird-Bereich gibt es nicht.")
    if access.admin:
        if wanted is None:
            return Scope(True, list(access.areas)), access
        return build_scope(data, [access.areas[wanted]]), access
    if wanted is None:
        ids = list(access.roles)
        if not ids:
            raise _forbidden("Für dich ist kein NetBird-Bereich freigegeben.")
        return build_scope(data, [access.areas[i] for i in ids]), access
    if wanted in access.roles:
        return build_scope(data, [access.areas[wanted]]), access
    if access.others:
        return build_scope(data, [access.areas[wanted]], foreign=True), access
    raise _forbidden("Dieser NetBird-Bereich ist für dich nicht freigegeben.")


def readable(db: Session, user: CurrentUser, data: Mapping[str, Any]) -> Scope:
    """Alles, was die Person mit Details lesen darf: ihre eigenen Bereiche (fremde Bereiche
    zeigen Peers nur mit Namen)."""
    scope, _ = scope_for(db, user, "", data)
    return scope


def confirm_scope(db: Session, user: CurrentUser, data: Mapping[str, Any]) -> Scope | None:
    """Wo die Person bestätigen darf; None: nirgends."""
    access = access_of(db, user)
    if not access.may_confirm_any():
        return None
    if access.everything:
        return Scope(True)
    return build_scope(data, [access.areas[i] for i in access.confirm_areas()])


def _users_of(db: Session, grants: Iterable[NbAreaGrant]) -> set[uuid.UUID]:
    users: set[uuid.UUID] = set()
    profiles: list[int] = []
    for grant in grants:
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


def admins(db: Session) -> set[uuid.UUID]:
    """Personen mit der Stufe „Verwalten“ in NetBird."""
    return {
        row.id
        for row in db.execute(select(User.id, User.last_roles))
        if Role.NETBIRD_ADMIN in (row.last_roles or [])
    }


def people_of(db: Session, area_ids: Iterable[int], *, confirm: bool) -> set[uuid.UUID]:
    """Personen mit Freigabe in diesen Bereichen (mit ``confirm`` nur „Bestätigen“)."""
    ids = list(area_ids)
    if not ids:
        return set()
    query = select(NbAreaGrant).where(NbAreaGrant.area_id.in_(ids))
    if confirm:
        query = query.where(NbAreaGrant.role == ROLE_CONFIRM)
    return _users_of(db, db.scalars(query))


def area_scopes(db: Session, data: Mapping[str, Any]) -> list[tuple[NbArea, Scope]]:
    return [(area, build_scope(data, [area])) for area in db.scalars(select(NbArea))]


def watched_by_areas(
    areas: Iterable[NbArea],
) -> tuple[tuple[str, ...], frozenset[str], tuple[str, ...]]:
    """Gruppen-Präfixe, direkt gewählte Gruppen und Policy-Präfixe aller Bereiche. „Alle
    Gruppen“ regelt nur die Sichtbarkeit und macht keine Gruppe zusätzlich überwacht
    (entschieden); Policy-Präfixe zählen auch dort."""
    prefixes: dict[str, str] = {}
    policy_prefixes: dict[str, str] = {}
    ids: set[str] = set()
    for area in areas:
        for prefix in area_policy_prefixes(area):
            policy_prefixes.setdefault(prefix.casefold(), prefix)
        if area.all_groups:
            continue
        for prefix in area_prefixes(area):
            prefixes.setdefault(prefix.casefold(), prefix)
        ids |= area_group_ids(area)
    return tuple(prefixes.values()), frozenset(ids), tuple(policy_prefixes.values())


def watch_of(db: Session, watch: WatchSettings | None = None) -> WatchSettings:
    """Einstellungen der Überwachung mit Gruppen und Policies aus den NetBird-Bereichen: jede
    Policy mit passendem Namen oder einer Gruppe eines Bereichs (seit 0.254.0 immer beides).
    Ohne einen einzigen Bereich (wie bei den Rechten) bleiben die gespeicherten Werte, z. B. der
    Beispieldaten."""
    stored_watch = load_watch(stored(db))
    base = watch if watch is not None else stored_watch
    areas = list(db.scalars(select(NbArea)))
    if not areas:
        return replace(
            base,
            group_prefixes=stored_watch.group_prefixes,
            group_ids=frozenset(),
            policy_prefixes=stored_watch.policy_prefixes,
            by_prefix=stored_watch.by_prefix,
            by_group=stored_watch.by_group,
        )
    prefixes, ids, policy_prefixes = watched_by_areas(areas)
    return replace(
        base,
        group_prefixes=prefixes,
        group_ids=ids,
        policy_prefixes=policy_prefixes,
        by_prefix=True,
        by_group=True,
    )
