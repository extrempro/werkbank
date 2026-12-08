"""NetBird-Bereiche: eigene Bereiche (für alle in NetBird) und Pflege (System-Admin).

Pflegen darf nur die Stufe „System-Admin“ (`NetBird.Admin`) mit frischer Anmeldung; jede
Änderung steht im Audit-Log (spec.md 8b, „NetBird-Bereiche“). Wer im Bereich „Bestätigen“ hat,
darf dessen Umfang (Gruppen, Präfixe für Gruppen und Policies) pflegen, aber nur so, dass nichts
dazukommt, was schon zu einem anderen Bereich gehört („Umfang“ unten).
"""

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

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
from werkbank.core.tasks import TaskItem
from werkbank.modules.monitoring.netbird.areas import (
    ALL_GROUP,
    ROLE_CONFIRM,
    ROLE_LABELS,
    ROLE_READ,
    access_of,
    area_group_ids,
    area_policy_prefixes,
    area_prefixes,
)
from werkbank.modules.monitoring.netbird.collector import latest_state
from werkbank.modules.monitoring.netbird.models import NbArea, NbAreaGrant
from werkbank.modules.monitoring.prefixes import PREFIX_LEN, PREFIX_MAX, clean_prefixes, matches

router = APIRouter(prefix="/api/monitoring/netbird/areas")
MODULE = "monitoring"
GROUPS_MAX = 500
GRANTS_MAX = 200

ReaderUser = Annotated[CurrentUser, Depends(require_roles(Role.NETBIRD_READER))]
AreaAdmin = Annotated[CurrentUser, Depends(require_roles(Role.NETBIRD_ADMIN))]
AreaWriter = Annotated[CurrentUser, Depends(require_recent_login(Role.NETBIRD_ADMIN))]
ScopeWriter = Annotated[CurrentUser, Depends(require_recent_login(Role.NETBIRD_READER))]


# ---------- Eigene Bereiche ----------


class MyAreaOut(BaseModel):
    id: int
    name: str
    # lesen, bestaetigen; bei fremden Bereichen (andere einsehen) „lesen“ mit own=False
    role: str
    own: bool


class MyAreasOut(BaseModel):
    # Noch keine Bereiche angelegt: Rollen wie bisher
    legacy: bool
    admin: bool
    others: bool
    areas: list[MyAreaOut]


@router.get("/me")
def my_areas(user: ReaderUser, db: DbDep) -> MyAreasOut:
    """Bereiche für die Auswahl oben auf den Seiten von NetBird."""
    access = access_of(db, user)
    areas = [
        MyAreaOut(id=area_id, name=access.areas[area_id].name, role=role, own=True)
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
    id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_.:-]+$")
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
    # Direkt gewählte Gruppen
    groups: list[GroupRef]
    # Präfixe der Gruppennamen und die Gruppen, die sie heute treffen
    prefixes: list[str]
    prefix_groups: list[GroupRef]
    # Präfixe der Policy-Namen und die Policies, die sie heute treffen
    policy_prefixes: list[str]
    prefix_policies: list[GroupRef]
    peers: int
    # Peers, die auch in einem anderen Bereich liegen
    shared: int
    grants: list[GrantOut]
    updated_at: datetime


class GroupOut(BaseModel):
    id: str
    name: str
    peers: int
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
    # Gruppen mit Peers ohne Bereich (die Peers sieht nur der System-Admin)
    unassigned: list[GroupOut]
    # Policies aus NetBird (für die Vorschau der Policy-Präfixe)
    policies: list[GroupRef]
    people: list[PersonOut]
    profiles: list[ProfileOut]


def _catalog(db: Session) -> tuple[dict[str, str], dict[str, int], list[dict[str, Any]]]:
    """Gruppen aus NetBird ohne „All“ (Name, Zahl der Peers) und die Peers."""
    state = latest_state(db)
    data = state.data if state else {}
    names = {
        str(group["id"]): str(group.get("name") or group["id"])
        for group in data.get("groups") or []
        if group.get("id") and group.get("name") != ALL_GROUP
    }
    peers = [peer for peer in data.get("peers") or [] if peer.get("id")]
    counts: dict[str, int] = {}
    for peer in peers:
        for gid in peer.get("groups") or []:
            if gid in names:
                counts[gid] = counts.get(gid, 0) + 1
    return names, counts, peers


def _peer_in(peer: dict[str, Any], area: NbArea, catalog: dict[str, str]) -> bool:
    return area.all_groups or bool(set(peer.get("groups") or []) & area_group_ids(area, catalog))


def _overview(db: Session) -> AreasAdminOut:
    names, counts, peers = _catalog(db)
    state = latest_state(db)
    policy_list = sorted(
        (
            GroupRef(id=str(policy["id"]), name=str(policy.get("name") or policy["id"]))
            for policy in (state.data if state else {}).get("policies") or []
            if policy.get("id")
        ),
        key=lambda item: item.name.lower(),
    )
    areas = list(db.scalars(select(NbArea).order_by(NbArea.name)))
    grants = list(db.scalars(select(NbAreaGrant)))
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
        inside = [peer for peer in peers if _peer_in(peer, area, names)]
        shared = sum(
            1
            for peer in inside
            if any(other.id != area.id and _peer_in(peer, other, names) for other in areas)
        )
        direct = area_group_ids(area)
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
                policy_prefixes=list(area_policy_prefixes(area)),
                prefix_policies=[
                    policy
                    for policy in policy_list
                    if matches(policy.name, area_policy_prefixes(area))
                ],
                peers=len(inside),
                shared=shared,
                grants=own,
                updated_at=area.updated_at,
            )
        )
    all_area = any(area.all_groups for area in areas)
    groups = sorted(
        (
            GroupOut(id=gid, name=name, peers=counts.get(gid, 0), areas=members.get(gid, []))
            for gid, name in names.items()
        ),
        key=lambda item: item.name.lower(),
    )
    unassigned = (
        []
        if all_area or not areas
        else [group for group in groups if not group.areas and group.peers > 0]
    )
    people = [
        PersonOut(id=row.id, oid=row.entra_oid.lower(), name=row.display_name)
        for row in db.scalars(select(User).order_by(User.display_name))
    ]
    return AreasAdminOut(
        areas=out,
        groups=groups,
        unassigned=unassigned,
        policies=policy_list,
        people=people,
        profiles=[
            ProfileOut(id=pid, name=name)
            for pid, name in sorted(profiles.items(), key=lambda item: item[1].lower())
        ],
    )


@router.get("")
def list_areas(user: AreaAdmin, db: DbDep) -> AreasAdminOut:
    """Alle Bereiche mit Gruppen, Freigaben und den Gruppen ohne Bereich."""
    return _overview(db)


class GrantIn(BaseModel):
    user_id: uuid.UUID | None = None
    profile_id: int | None = Field(default=None, ge=1)
    role: Literal["lesen", "bestaetigen"]
    others: bool = False


class AreaIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    all_groups: bool = False
    groups: list[GroupRef] = Field(default_factory=list, max_length=GROUPS_MAX)
    prefixes: list[Annotated[str, Field(max_length=PREFIX_LEN)]] = Field(
        default_factory=list, max_length=PREFIX_MAX
    )
    policy_prefixes: list[Annotated[str, Field(max_length=PREFIX_LEN)]] = Field(
        default_factory=list, max_length=PREFIX_MAX
    )
    grants: list[GrantIn] = Field(default_factory=list, max_length=GRANTS_MAX)


def _invalid(text: str) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, text)


def _apply(db: Session, area: NbArea, body: AreaIn) -> None:
    name = " ".join(body.name.split())
    if not name:
        raise _invalid("Der Bereich braucht einen Namen.")
    other = db.scalars(
        select(NbArea).where(func.lower(NbArea.name) == name.lower(), NbArea.id != area.id)
    ).first()
    if other is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Einen Bereich mit diesem Namen gibt es.")
    names, _, _ = _catalog(db)
    groups: dict[str, str] = {}
    for group in body.groups:
        if group.id not in names:
            raise _invalid(f"Die Gruppe {group.id} gibt es in NetBird nicht (oder sie ist „All“).")
        groups[group.id] = names[group.id]
    prefixes = clean_prefixes(body.prefixes)
    policy_prefixes = clean_prefixes(body.policy_prefixes)
    if not body.all_groups and not groups and not prefixes and not policy_prefixes:
        raise _invalid("Wähle mindestens eine Gruppe, ein Präfix oder „Alle Gruppen“.")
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
    area.name = name
    area.all_groups = body.all_groups
    area.groups = [] if body.all_groups else [{"id": k, "name": v} for k, v in groups.items()]
    area.prefixes = [] if body.all_groups else prefixes
    area.policy_prefixes = policy_prefixes
    area.updated_at = now_utc()
    db.flush()
    db.execute(delete(NbAreaGrant).where(NbAreaGrant.area_id == area.id))
    for grant in body.grants:
        db.add(
            NbAreaGrant(
                area_id=area.id,
                user_id=grant.user_id,
                profile_id=grant.profile_id,
                role=grant.role,
                others=grant.others,
            )
        )


def _audit(db: Session, request: Request, user: CurrentUser, action: str, area: NbArea) -> None:
    write_audit(
        db,
        module=MODULE,
        action=f"netbird.bereich_{action}",
        user_id=user.user_id,
        object_type="netbird_bereich",
        object_id=str(area.id),
        ip=client_ip(request),
        details={
            "name": area.name,
            "alle_gruppen": area.all_groups,
            "gruppen": len(area.groups or []),
            "praefixe": list(area_prefixes(area)),
            "policy_praefixe": list(area_policy_prefixes(area)),
        },
    )


@router.post("", status_code=status.HTTP_201_CREATED)
def create_area(body: AreaIn, request: Request, user: AreaWriter, db: DbDep) -> AreasAdminOut:
    area = NbArea(name="", groups=[])
    db.add(area)
    _apply(db, area, body)
    _audit(db, request, user, "angelegt", area)
    db.commit()
    return _overview(db)


def _area(db: Session, area_id: int) -> NbArea:
    area = db.get(NbArea, area_id)
    if area is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diesen NetBird-Bereich gibt es nicht.")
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
    """Löscht den Bereich samt Freigaben. Wer nur darüber Zugriff hatte, sieht die Peers nicht
    mehr."""
    area = _area(db, area_id)
    _audit(db, request, user, "geloescht", area)
    db.delete(area)
    db.commit()
    return _overview(db)


# ---------- Umfang (Bestätigen im Bereich) ----------


class ScopeGroupOut(BaseModel):
    id: str
    name: str
    peers: int
    # Gehört schon zu einem anderen Bereich (ohne dessen Namen)
    taken: bool


class ScopeOut(BaseModel):
    id: int
    name: str
    all_groups: bool
    groups: list[GroupRef]
    prefixes: list[str]
    prefix_groups: list[GroupRef]
    policy_prefixes: list[str]
    prefix_policies: list[GroupRef]
    catalog: list[ScopeGroupOut]
    policies: list[GroupRef]
    # Präfixe anderer Bereiche treffen diese Policies schon
    taken_policies: list[str]


class ScopeIn(BaseModel):
    groups: list[GroupRef] = Field(default_factory=list, max_length=GROUPS_MAX)
    prefixes: list[Annotated[str, Field(max_length=PREFIX_LEN)]] = Field(
        default_factory=list, max_length=PREFIX_MAX
    )
    policy_prefixes: list[Annotated[str, Field(max_length=PREFIX_LEN)]] = Field(
        default_factory=list, max_length=PREFIX_MAX
    )


def _confirm_area(db: Session, user: CurrentUser, area_id: int) -> NbArea:
    """Bereich, in dem die Person bestätigt (oder System-Admin ist); sonst 404 bzw. 403."""
    access = access_of(db, user)
    area = access.areas.get(area_id)
    if area is None or (not access.admin and area_id not in access.roles):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diesen NetBird-Bereich gibt es nicht.")
    if access.roles.get(area_id) != ROLE_CONFIRM:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Den Umfang pflegt, wer im Bereich bestätigen darf.",
        )
    return area


def _others(db: Session, area: NbArea) -> list[NbArea]:
    """Andere Bereiche für die Prüfung auf Überschneidung; „Alle Gruppen“ zählt nicht mit,
    sonst ließe sich nie etwas ergänzen."""
    return [
        other
        for other in db.scalars(select(NbArea).where(NbArea.id != area.id))
        if not other.all_groups
    ]


def _policies(db: Session) -> list[GroupRef]:
    state = latest_state(db)
    return sorted(
        (
            GroupRef(id=str(policy["id"]), name=str(policy.get("name") or policy["id"]))
            for policy in (state.data if state else {}).get("policies") or []
            if policy.get("id")
        ),
        key=lambda item: item.name.lower(),
    )


def _overlap(a: str, b: str) -> bool:
    """Zwei Präfixe treffen dieselben (auch künftige) Namen, wenn eines mit dem anderen
    beginnt."""
    x, y = a.casefold(), b.casefold()
    return x.startswith(y) or y.startswith(x)


def _scope(db: Session, area: NbArea) -> ScopeOut:
    names, counts, _ = _catalog(db)
    others = _others(db, area)
    taken = set().union(set(), *(area_group_ids(other, names) for other in others))
    other_policy_prefixes = [p for other in others for p in area_policy_prefixes(other)]
    policies = _policies(db)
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
        policy_prefixes=list(area_policy_prefixes(area)),
        prefix_policies=[p for p in policies if matches(p.name, area_policy_prefixes(area))],
        catalog=sorted(
            (
                ScopeGroupOut(id=gid, name=name, peers=counts.get(gid, 0), taken=gid in taken)
                for gid, name in names.items()
            ),
            key=lambda item: item.name.lower(),
        ),
        policies=policies,
        taken_policies=[p.id for p in policies if matches(p.name, other_policy_prefixes)],
    )


@router.get("/{area_id}/scope")
def read_scope(area_id: int, user: ReaderUser, db: DbDep) -> ScopeOut:
    """Umfang des Bereichs zum Pflegen, mit den Gruppen aus NetBird und was schon vergeben ist."""
    return _scope(db, _confirm_area(db, user, area_id))


def _check_scope(
    db: Session, area: NbArea, body: ScopeIn
) -> tuple[dict[str, str], list[str], list[str]]:
    """Neues prüfen: nur, was dazukommt, darf keinen anderen Bereich treffen. Was schon da war
    (von der Verwaltung so eingestellt), bleibt erlaubt."""
    names, _, _ = _catalog(db)
    others = _others(db, area)
    groups: dict[str, str] = {}
    for group in body.groups:
        if group.id not in names:
            raise _invalid(f"Die Gruppe {group.id} gibt es in NetBird nicht (oder sie ist „All“).")
        groups[group.id] = names[group.id]
    prefixes = clean_prefixes(body.prefixes)
    policy_prefixes = clean_prefixes(body.policy_prefixes)
    if not groups and not prefixes and not policy_prefixes:
        raise _invalid("Wähle mindestens eine Gruppe oder ein Präfix.")
    before = area_group_ids(area, names)
    old_prefixes = {p.casefold() for p in area_prefixes(area)}
    old_policy = {p.casefold() for p in area_policy_prefixes(area)}
    taken = set().union(set(), *(area_group_ids(other, names) for other in others))
    problems: list[str] = []
    for gid in sorted(set(groups) - before, key=lambda g: names[g].lower()):
        if gid in taken:
            problems.append(f"Gruppe „{names[gid]}“ gehört schon zu einem anderen Bereich.")
    for prefix in prefixes:
        if prefix.casefold() in old_prefixes:
            continue
        hit = sorted(names[gid] for gid in taken if gid in names and matches(names[gid], [prefix]))
        if hit:
            problems.append(
                f"Präfix „{prefix}“ trifft Gruppen anderer Bereiche: {', '.join(hit[:3])}"
                + (f" und {len(hit) - 3} weitere" if len(hit) > 3 else "")
                + "."
            )
        elif any(_overlap(prefix, p) for other in others for p in area_prefixes(other)):
            problems.append(
                f"Präfix „{prefix}“ überschneidet sich mit dem Präfix eines anderen Bereichs."
            )
    other_policy_prefixes = [p for other in others for p in area_policy_prefixes(other)]
    for prefix in policy_prefixes:
        if prefix.casefold() in old_policy:
            continue
        if any(_overlap(prefix, p) for p in other_policy_prefixes):
            problems.append(
                f"Policy-Präfix „{prefix}“ überschneidet sich mit dem eines anderen Bereichs."
            )
    if problems:
        raise _invalid(" ".join(problems))
    return groups, prefixes, policy_prefixes


@router.put("/{area_id}/scope")
def update_scope(
    area_id: int, body: ScopeIn, request: Request, user: ScopeWriter, db: DbDep
) -> ScopeOut:
    """Gruppen und Präfixe des Bereichs ändern (Bestätigen im Bereich, frische Anmeldung)."""
    area = _confirm_area(db, user, area_id)
    if area.all_groups:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Der Bereich umfasst alle Gruppen. Das ändert nur die NetBird-Verwaltung.",
        )
    groups, prefixes, policy_prefixes = _check_scope(db, area, body)
    area.groups = [{"id": k, "name": v} for k, v in groups.items()]
    area.prefixes = prefixes
    area.policy_prefixes = policy_prefixes
    area.updated_at = now_utc()
    _audit(db, request, user, "umfang_geaendert", area)
    db.commit()
    return _scope(db, area)


# ---------- Aufgabe ----------


def area_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """System-Admins: Gruppen mit Peers, deren Peers in keinem Bereich liegen."""
    if not user.has_any_role(Role.NETBIRD_ADMIN):
        return []
    areas = list(db.scalars(select(NbArea)))
    if not areas or any(area.all_groups for area in areas):
        return []
    names, _, peers = _catalog(db)
    assigned = set().union(*(area_group_ids(area, names) for area in areas))
    loose: set[str] = set()
    for peer in peers:
        groups = set(peer.get("groups") or []) & set(names)
        if groups and not groups & assigned:
            loose |= groups
    if not loose:
        return []
    return [
        TaskItem(
            module="IT-Monitoring",
            title="NetBird-Gruppen ohne Bereich zuordnen",
            subtitle="Ihre Peers sieht sonst nur der System-Admin.",
            link="/monitoring/netbird/bereiche",
            count=len(loose),
        )
    ]
