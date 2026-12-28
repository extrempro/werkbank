"""Verwaltung, Seite Berechtigungen: Bereichsrechte je Person (spec.md, Kapitel 6.1a).

Nur für Mitglieder der Admin-Gruppe und nur kurz nach einer Anmeldung (Step-up). Die
Verwaltung selbst lässt sich hier nicht vergeben; sie kommt aus der Admin-Gruppe in Entra.
"""

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from werkbank.core import profiles as prof
from werkbank.core.audit import write_audit
from werkbank.core.avatar import avatar_etags, avatar_url
from werkbank.core.bulk import MAX_DB_ID
from werkbank.core.deps import DbDep, SettingsDep, require_recent_login
from werkbank.core.models import PermissionProfile, User, UserPermissionProfile
from werkbank.core.permission_grants import Grant, person_grants, profile_grants
from werkbank.core.permissions import AREA_BY_KEY, AREAS, SECTION_OF, SECTIONS, levels_from_roles
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import download, table

router = APIRouter(prefix="/api/admin/permissions")

AdminUser = Annotated[CurrentUser, Depends(require_recent_login(Role.WERKBANK_ADMIN))]
ProfilePath = Annotated[int, Path(ge=1, le=MAX_DB_ID)]
ProfileId = Annotated[int, Field(ge=1, le=MAX_DB_ID)]


class LevelOut(BaseModel):
    label: str
    # Was die Stufe darf (für die Anzeige unter der Auswahl)
    text: str
    # Interne Rollen der Stufe: Die Vorschau baut daraus das Menü
    roles: list[str]


class AreaOut(BaseModel):
    key: str
    name: str
    hint: str
    # Abschnitt der Seite (Betrieb, Bestand, …)
    section: str
    levels: list[LevelOut]


class ProfileOut(BaseModel):
    id: int
    name: str
    description: str
    levels: dict[str, int]
    member_count: int


class OverrideOut(BaseModel):
    level: int
    reason: str


class PersonOut(BaseModel):
    id: uuid.UUID
    # Objekt-ID aus Entra (Profilseite)
    oid: str
    display_name: str
    email: str | None
    avatar_url: str | None
    last_login_at: datetime | None
    is_admin: bool
    # Stufe je Bereich (nur Bereiche mit Zugriff)
    levels: dict[str, int]
    # Seit wann die Rechte in der Werkbank stehen; leer: Übernahme der App-Rollen steht aus
    permissions_since: datetime | None
    permissions_origin: str | None
    # Release Notes („Neuigkeiten“, „Was ist neu“) eingeschaltet
    release_notes: bool
    # Profile der Person und Abweichungen von ihnen (Stufe und optionale Begründung)
    profile_ids: list[int]
    overrides: dict[str, OverrideOut]


class OverviewOut(BaseModel):
    groups_configured: bool
    # Abschnitte in ihrer Reihenfolge auf der Seite
    sections: list[str]
    areas: list[AreaOut]
    profiles: list[ProfileOut]
    people: list[PersonOut]


def _profile_ids(db: DbDep, user_ids: list[uuid.UUID]) -> dict[uuid.UUID, list[int]]:
    result: dict[uuid.UUID, list[int]] = {uid: [] for uid in user_ids}
    if not user_ids:
        return result
    for user_id, profile_id in db.execute(
        select(UserPermissionProfile.user_id, UserPermissionProfile.profile_id).where(
            UserPermissionProfile.user_id.in_(user_ids)
        )
    ):
        result.setdefault(user_id, []).append(profile_id)
    return result


def _person_out(db: DbDep, user: User) -> PersonOut:
    return _person(
        user, avatar_etags(db, [user.id]).get(user.id), _profile_ids(db, [user.id])[user.id]
    )


def _person(user: User, etag: str | None, profile_ids: list[int]) -> PersonOut:
    return PersonOut(
        id=user.id,
        oid=user.entra_oid.lower(),
        display_name=user.display_name,
        email=user.email,
        avatar_url=avatar_url(user.id, etag),
        last_login_at=user.last_login_at,
        is_admin=user.is_admin,
        levels=levels_from_roles(user.permissions or []),
        permissions_since=user.permissions_since,
        permissions_origin=user.permissions_origin,
        release_notes=user.release_notes,
        profile_ids=sorted(profile_ids),
        overrides={
            key: OverrideOut(level=value["level"], reason=value["reason"])
            for key, value in prof.overrides_of(user).items()
        },
    )


def _profiles(db: DbDep) -> list[ProfileOut]:
    counts = dict(
        db.execute(
            select(UserPermissionProfile.profile_id, func.count()).group_by(
                UserPermissionProfile.profile_id
            )
        ).all()
    )
    return [
        ProfileOut(
            id=profile.id,
            name=profile.name,
            description=profile.description,
            levels=prof.clean_levels(dict(profile.levels or {})),
            member_count=counts.get(profile.id, 0),
        )
        for profile in db.scalars(select(PermissionProfile).order_by(PermissionProfile.name))
    ]


@router.get("")
def overview(_: AdminUser, db: DbDep, settings: SettingsDep) -> OverviewOut:
    """Bereiche mit ihren Stufen und alle Personen, die die Werkbank kennt."""
    people = db.scalars(select(User).order_by(User.display_name, User.id)).all()
    etags = avatar_etags(db, [person.id for person in people])
    ids = _profile_ids(db, [person.id for person in people])
    return OverviewOut(
        groups_configured=settings.entra_groups_configured,
        sections=[name for name, _ in SECTIONS],
        areas=[
            AreaOut(
                key=area.key,
                name=area.name,
                hint=area.hint,
                section=SECTION_OF[area.key],
                levels=[
                    LevelOut(label=level.label, text=level.text, roles=sorted(level.roles))
                    for level in area.levels
                ],
            )
            for area in AREAS
        ],
        profiles=_profiles(db),
        people=[_person(person, etags.get(person.id), ids[person.id]) for person in people],
    )


class PermissionsIn(BaseModel):
    levels: dict[str, int] = Field(max_length=len(AREAS))
    # Optionale Begründung je Abweichung
    reasons: dict[str, Annotated[str, Field(max_length=prof.REASON_MAX)]] = Field(
        default_factory=dict, max_length=len(AREAS)
    )


def _check_levels(levels: dict[str, int]) -> None:
    for key, index in levels.items():
        area = AREA_BY_KEY.get(key)
        if area is None or not 0 <= index < len(area.levels):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unbekannte Stufe.")


def _get_person(db: DbDep, user_id: uuid.UUID) -> User:
    person = db.get(User, user_id)
    if person is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diese Person gibt es nicht.")
    return person


def _get_person_locked(db: DbDep, user_id: uuid.UUID) -> User:
    """Zum Ändern: gesperrt wie bei der Anmeldung, die gleichzeitig Rechte übernehmen kann.

    Ohne die Sperre bliebe eine gerade übernommene Rolle trotz „Kein Zugriff“ stehen.
    """
    person = db.get(User, user_id, with_for_update={"key_share": True}, populate_existing=True)
    if person is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diese Person gibt es nicht.")
    return person


def _mark_managed(person: User) -> None:
    if person.permissions_since is None:
        # Ab jetzt zählt die Verwaltung; die App-Rollen werden nicht mehr übernommen
        person.permissions_since = now_utc()
        person.permissions_origin = "verwaltung"


def _ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def _audit_levels(levels: dict[str, int]) -> dict[str, str]:
    return {
        AREA_BY_KEY[key].name: AREA_BY_KEY[key].levels[index].label
        for key, index in levels.items()
        if index > 0
    }


@router.put("/{user_id}")
def update(
    user_id: uuid.UUID, body: PermissionsIn, user: AdminUser, db: DbDep, request: Request
) -> PersonOut:
    """Setzt die gewünschten Stufen einer Person; was von ihren Profilen abweicht, wird
    Abweichung. Fehlende Bereiche heißen „Kein Zugriff“. Wirkt sofort."""
    prof.lock_changes(db)
    person = _get_person_locked(db, user_id)
    _check_levels(body.levels)
    before = levels_from_roles(person.permissions or [])
    reasons = {key: value.strip() for key, value in body.reasons.items() if key in AREA_BY_KEY}
    prof.set_levels(db, person, body.levels, reasons)
    after = levels_from_roles(person.permissions)
    _mark_managed(person)
    write_audit(
        db,
        module="kern",
        action="berechtigungen.geaendert",
        user_id=user.user_id,
        object_type="person",
        object_id=str(person.id),
        ip=request.client.host if request.client else None,
        details={
            "person": person.display_name,
            "vorher": _audit_levels(before),
            "nachher": _audit_levels(after),
            "abweichungen": {
                AREA_BY_KEY[key].name: AREA_BY_KEY[key].levels[value["level"]].label
                for key, value in prof.overrides_of(person).items()
            },
        },
    )
    db.commit()
    return _person_out(db, person)


class ProfilesIn(BaseModel):
    profile_ids: list[ProfileId] = Field(max_length=50)


@router.put("/{user_id}/profiles")
def set_person_profiles(
    user_id: uuid.UUID, body: ProfilesIn, user: AdminUser, db: DbDep, request: Request
) -> PersonOut:
    """Profile einer Person setzen. Abweichungen, die nun den Profilen gleichen, fallen weg."""
    prof.lock_changes(db)
    person = _get_person_locked(db, user_id)
    wanted = sorted(set(body.profile_ids))
    found = db.scalars(select(PermissionProfile).where(PermissionProfile.id.in_(wanted))).all()
    if len(found) != len(wanted):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Dieses Profil gibt es nicht.")
    before_profiles = sorted(p.name for p in prof.profiles_of(db, person.id))
    before = levels_from_roles(person.permissions or [])
    prof.set_profiles(db, person, wanted)
    _mark_managed(person)
    write_audit(
        db,
        module="kern",
        action="berechtigungen.profile_geaendert",
        user_id=user.user_id,
        object_type="person",
        object_id=str(person.id),
        ip=_ip(request),
        details={
            "person": person.display_name,
            "profile_vorher": before_profiles,
            "profile_nachher": sorted(p.name for p in found),
            "vorher": _audit_levels(before),
            "nachher": _audit_levels(levels_from_roles(person.permissions)),
        },
    )
    db.commit()
    return _person_out(db, person)


class ReleaseNotesIn(BaseModel):
    enabled: bool


@router.put("/{user_id}/release-notes")
def set_release_notes(
    user_id: uuid.UUID, body: ReleaseNotesIn, user: AdminUser, db: DbDep, request: Request
) -> PersonOut:
    """Release Notes für eine Person ein- oder ausschalten (Neuigkeiten und „Was ist neu“)."""
    person = db.get(User, user_id)
    if person is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diese Person gibt es nicht.")
    if person.release_notes != body.enabled:
        person.release_notes = body.enabled
        write_audit(
            db,
            module="kern",
            action="release_notes.geaendert",
            user_id=user.user_id,
            object_type="person",
            object_id=str(person.id),
            ip=request.client.host if request.client else None,
            details={"eingeschaltet": body.enabled},
        )
        db.commit()
    return _person_out(db, person)


class CandidateOut(BaseModel):
    oid: str
    display_name: str
    email: str
    department: str


def _lookup_unavailable() -> HTTPException:
    return HTTPException(
        status.HTTP_409_CONFLICT,
        "Die Suche in Entra ist nicht eingerichtet. Die Person erscheint nach ihrer ersten "
        "Anmeldung in der Liste.",
    )


@router.get("/candidates")
def candidates(
    _: AdminUser, db: DbDep, settings: SettingsDep, q: Annotated[str, Query(max_length=60)] = ""
) -> list[CandidateOut]:
    """Personen aus Entra, die die Werkbank noch nicht kennt (Suche ab zwei Zeichen)."""
    from werkbank.modules.inventory.people import PeopleError, graph_people_finder

    if len(q.strip()) < 2:
        return []
    try:
        found = graph_people_finder(settings)(q)
    except PeopleError:
        raise _lookup_unavailable() from None
    known = set(db.scalars(select(User.entra_oid)).all())
    return [
        CandidateOut(
            oid=person.oid,
            display_name=person.name,
            email=person.mail or person.upn,
            department=person.department,
        )
        for person in found
        if person.enabled and person.oid not in known
    ]


class AddIn(BaseModel):
    oid: str = Field(pattern=r"^[0-9a-fA-F-]{36}$")


@router.post("/people", status_code=status.HTTP_201_CREATED)
def add_person(
    body: AddIn, user: AdminUser, db: DbDep, settings: SettingsDep, request: Request
) -> PersonOut:
    """Nimmt eine Person aus Entra auf, bevor sie sich das erste Mal anmeldet (ohne Rechte)."""
    from werkbank.modules.inventory.people import PeopleError, graph_person_lookup

    oid = body.oid.lower()
    if db.execute(select(User).where(User.entra_oid == oid)).scalar_one_or_none() is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Diese Person steht schon in der Liste.")
    try:
        found = graph_person_lookup(settings)(oid)
    except PeopleError:
        raise _lookup_unavailable() from None
    if found is None or not found.enabled:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Diese Person gibt es in Entra nicht.")
    person = User(
        entra_oid=oid,
        display_name=found.name or found.upn,
        email=(found.mail or found.upn) or None,
        permissions=[],
        last_roles=[],
        permissions_since=now_utc(),
        permissions_origin="verwaltung",
    )
    db.add(person)
    try:
        db.flush()
    except IntegrityError:
        # Inzwischen selbst angemeldet oder von jemand anderem aufgenommen
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Diese Person steht schon in der Liste."
        ) from None
    write_audit(
        db,
        module="kern",
        action="berechtigungen.person_aufgenommen",
        user_id=user.user_id,
        object_type="person",
        object_id=str(person.id),
        ip=request.client.host if request.client else None,
        details={"person": person.display_name},
    )
    db.commit()
    return _person(person, None, [])


class AreaGrantOut(BaseModel):
    name: str
    right: str
    # Name des Profils, aus dem die Freigabe kommt; leer: direkt an der Person
    profile: str | None
    others: bool


class GrantOut(BaseModel):
    # Zahl der Freigaben bzw. Mitgliedschaften; leer: hängt an der Person, nicht am Profil
    count: int | None
    # False: noch keine Bereiche angelegt, die Stufe gilt dann ohne Freigaben
    areas_exist: bool
    # Freigegebene Bereiche; bei Dokumentation und Projekten leer (nur die Zahl)
    areas: list[AreaGrantOut]
    # Nur Tickets: verwaltet mindestens einen Bereich
    manages: bool
    # Nur Tickets: Gruppen aus Entra gerade nicht abrufbar
    groups_missing: bool


def _grants_out(grants: dict[str, Grant]) -> dict[str, GrantOut]:
    return {
        key: GrantOut(
            count=grant.count,
            areas_exist=grant.areas_exist,
            areas=[
                AreaGrantOut(
                    name=area.name, right=area.right, profile=area.profile, others=area.others
                )
                for area in grant.areas
            ],
            manages=grant.manages,
            groups_missing=grant.groups_missing,
        )
        for key, grant in grants.items()
    }


@router.get("/profiles/grants")
def new_profile_grants(_: AdminUser, db: DbDep) -> dict[str, GrantOut]:
    """Freigaben für die Vorschau eines neuen Profils (es hat noch keine)."""
    return _grants_out(profile_grants(db, None))


@router.get("/profiles/{profile_id}/grants")
def saved_profile_grants(profile_id: ProfilePath, _: AdminUser, db: DbDep) -> dict[str, GrantOut]:
    """Freigaben für die Vorschau eines gespeicherten Profils."""
    return _grants_out(profile_grants(db, _get_profile(db, profile_id).id))


@router.get("/{user_id}/grants")
def grants_of_person(
    user_id: uuid.UUID, _: AdminUser, db: DbDep, settings: SettingsDep
) -> dict[str, GrantOut]:
    """Freigaben und Mitgliedschaften einer Person für die Vorschau."""
    return _grants_out(person_grants(db, settings, _get_person(db, user_id)))


class ProfileIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=300)
    levels: dict[str, int] = Field(max_length=len(AREAS))


class ProfilePreviewIn(BaseModel):
    profile_id: ProfileId | None = None
    levels: dict[str, int] = Field(max_length=len(AREAS))


class ChangeOut(BaseModel):
    user_id: str
    name: str
    area: str
    before: int
    after: int


def _get_profile(db: DbDep, profile_id: int) -> PermissionProfile:
    profile = db.get(PermissionProfile, profile_id)
    if profile is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Dieses Profil gibt es nicht.")
    return profile


def _unique_name(db: DbDep, name: str, own_id: int | None) -> str:
    clean = name.strip()
    if not clean:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Das Profil braucht einen Namen."
        )
    other = db.scalars(
        select(PermissionProfile).where(func.lower(PermissionProfile.name) == clean.lower())
    ).first()
    if other is not None and other.id != own_id:
        raise HTTPException(status.HTTP_409_CONFLICT, "Ein Profil mit diesem Namen gibt es schon.")
    return clean


def _profile_out(db: DbDep, profile_id: int) -> ProfileOut:
    return next(p for p in _profiles(db) if p.id == profile_id)


@router.post("/profiles/preview")
def preview_profile(body: ProfilePreviewIn, _: AdminUser, db: DbDep) -> list[ChangeOut]:
    """Wer durch die neuen Stufen eines Profils welche Stufe gewinnt oder verliert."""
    _check_levels(body.levels)
    if body.profile_id is None:
        return []
    profile = _get_profile(db, body.profile_id)
    return [ChangeOut(**change) for change in prof.preview(db, profile, body.levels)]


@router.post("/profiles", status_code=status.HTTP_201_CREATED)
def create_profile(body: ProfileIn, user: AdminUser, db: DbDep, request: Request) -> ProfileOut:
    _check_levels(body.levels)
    prof.lock_changes(db)
    profile = PermissionProfile(
        name=_unique_name(db, body.name, None),
        description=body.description.strip(),
        levels=prof.clean_levels(body.levels),
        known_areas=[area.key for area in AREAS],
    )
    db.add(profile)
    db.flush()
    write_audit(
        db,
        module="kern",
        action="berechtigungen.profil_angelegt",
        user_id=user.user_id,
        object_type="berechtigungsprofil",
        object_id=str(profile.id),
        ip=_ip(request),
        details={"profil": profile.name, "stufen": _audit_levels(profile.levels)},
    )
    db.commit()
    return _profile_out(db, profile.id)


@router.put("/profiles/{profile_id}")
def update_profile(
    profile_id: ProfilePath, body: ProfileIn, user: AdminUser, db: DbDep, request: Request
) -> ProfileOut:
    """Profil ändern; wirkt sofort für alle Personen mit diesem Profil."""
    _check_levels(body.levels)
    prof.lock_changes(db)
    profile = _get_profile(db, profile_id)
    before = {"name": profile.name, "stufen": _audit_levels(dict(profile.levels or {}))}
    changes = prof.preview(db, profile, body.levels)
    profile.name = _unique_name(db, body.name, profile.id)
    profile.description = body.description.strip()
    profile.levels = prof.clean_levels(body.levels)
    profile.known_areas = [area.key for area in AREAS]
    db.flush()
    for person in prof.locked_members(db, profile.id):
        prof.refresh(db, person)
    write_audit(
        db,
        module="kern",
        action="berechtigungen.profil_geaendert",
        user_id=user.user_id,
        object_type="berechtigungsprofil",
        object_id=str(profile.id),
        ip=_ip(request),
        details={
            "vorher": before,
            "nachher": {"name": profile.name, "stufen": _audit_levels(profile.levels)},
            "betroffene_aenderungen": len(changes),
        },
    )
    db.commit()
    return _profile_out(db, profile.id)


@router.delete("/profiles/{profile_id}")
def delete_profile(
    profile_id: ProfilePath, user: AdminUser, db: DbDep, request: Request
) -> dict[str, int]:
    """Profil löschen. Was es den Personen gab, bleibt bei ihnen als Abweichung."""
    prof.lock_changes(db)
    profile = _get_profile(db, profile_id)
    name = profile.name
    count = prof.remove_profile(db, profile)
    write_audit(
        db,
        module="kern",
        action="berechtigungen.profil_geloescht",
        user_id=user.user_id,
        object_type="berechtigungsprofil",
        object_id=str(profile_id),
        ip=_ip(request),
        details={"profil": name, "personen": count},
    )
    db.commit()
    return {"members": count}


def _origin(
    key: str, level: int, overrides: dict[str, prof.Override], profiles: list[PermissionProfile]
) -> str:
    if key in overrides:
        reason = overrides[key]["reason"]
        return f"Abweichung ({reason})" if reason else "Abweichung"
    names = [
        p.name for p in profiles if prof.clean_levels(dict(p.levels or {})).get(key, 0) == level
    ]
    return ", ".join(names)


@router.post("/export")
def export(user: AdminUser, db: DbDep, request: Request) -> Response:
    """Wer darf was: je Person und Bereich die wirksame Stufe mit Herkunft (Excel)."""
    rows: list[list[object]] = [["Person", "E-Mail", "Abschnitt", "Bereich", "Stufe", "Herkunft"]]
    people = db.scalars(select(User).order_by(User.display_name, User.id)).all()
    for person in people:
        profiles = prof.profiles_of(db, person.id)
        overrides = prof.overrides_of(person)
        levels = levels_from_roles(person.permissions or [])
        for area in AREAS:
            level = levels.get(area.key, 0)
            if level == 0 and area.key not in overrides:
                continue
            rows.append(
                [
                    person.display_name,
                    person.email or "",
                    SECTION_OF[area.key],
                    area.name,
                    area.levels[level].label,
                    _origin(area.key, level, overrides, profiles),
                ]
            )
    write_audit(
        db,
        module="kern",
        action="berechtigungen.exportiert",
        user_id=user.user_id,
        object_type="berechtigungen",
        object_id="",
        ip=_ip(request),
        details={"zeilen": len(rows) - 1},
    )
    db.commit()
    return download([table("Wer darf was", rows)], "berechtigungen.xlsx")
