"""Berechtigungen mit Profilen (spec.md, 6.1a): wirksame Stufen aus Profilen und Abweichungen.

Eine Person hat beliebig viele Profile. Je Bereich gilt die höchste Stufe aus ihren Profilen;
eine Abweichung geht vor, auch wenn sie niedriger ist (entschieden). Eine Abweichung wird nur
gespeichert, wenn sie sich von den Profilen unterscheidet; gleicht sie ihnen nach einer Änderung,
fällt sie weg. Die Rollen der Person (`User.permissions`) werden aus den wirksamen Stufen
berechnet, sodass die Bereiche nichts von Profilen wissen müssen.

Personen von vor der Umstellung haben noch keine Abweichungen gespeichert (NULL): Dann gelten
ihre bisherigen Rechte als Abweichungen ohne Profil (entschieden), niemand verliert etwas.
"""

from collections.abc import Iterable
from typing import Any

from sqlalchemy import Select, delete, select
from sqlalchemy.orm import Session

from werkbank.core.locks import advisory_lock
from werkbank.core.models import PermissionProfile, User, UserPermissionProfile
from werkbank.core.permissions import (
    AREA_BY_KEY,
    AREAS,
    levels_from_roles,
    roles_from_levels,
    set_permissions,
)

REASON_MAX = 200
# Schlüssel der Sperre für Änderungen an Rechten und Profilen
RIGHTS_LOCK = 715_401
Override = dict[str, Any]


def lock_changes(db: Session) -> None:
    """Änderungen an Rechten und Profilen laufen nacheinander.

    Die Rechte einer Person hängen von ihren Profilen ab. Ändern zwei Personen in der Verwaltung
    gleichzeitig ein Profil und ein Mitglied, würde sonst die eine mit dem alten Stand der anderen
    rechnen, und entzogene Rechte kämen zurück.
    """
    advisory_lock(db, RIGHTS_LOCK)
    # Vor dem Warten Gelesenes kann veraltet sein
    db.expire_all()


def _valid_level(key: str, value: object) -> bool:
    area = AREA_BY_KEY.get(key)
    return (
        area is not None
        and isinstance(value, int)
        and not isinstance(value, bool)
        and 0 <= value < len(area.levels)
    )


def clean_levels(levels: dict[str, int]) -> dict[str, int]:
    """Nur bekannte Bereiche und gültige Stufen; „kein Zugriff“ wird nicht gespeichert."""
    return {key: value for key, value in levels.items() if _valid_level(key, value) and value > 0}


def overrides_of(user: User) -> dict[str, Override]:
    if user.permission_overrides is None:
        return {
            key: {"level": level, "reason": ""}
            for key, level in levels_from_roles(user.permissions or []).items()
        }
    return {
        key: {"level": int(value.get("level", 0)), "reason": str(value.get("reason", ""))}
        for key, value in user.permission_overrides.items()
        if isinstance(value, dict) and _valid_level(key, value.get("level"))
    }


def profiles_of(db: Session, user_id: object) -> list[PermissionProfile]:
    return list(
        db.scalars(
            select(PermissionProfile)
            .join(UserPermissionProfile, UserPermissionProfile.profile_id == PermissionProfile.id)
            .where(UserPermissionProfile.user_id == user_id)
            .order_by(PermissionProfile.name)
        )
    )


def baseline(profiles: Iterable[PermissionProfile]) -> dict[str, int]:
    """Höchste Stufe je Bereich aus den Profilen."""
    result: dict[str, int] = {}
    for profile in profiles:
        for key, value in clean_levels(dict(profile.levels or {})).items():
            result[key] = max(result.get(key, 0), value)
    return result


def effective(base: dict[str, int], overrides: dict[str, Override]) -> dict[str, int]:
    result: dict[str, int] = {}
    for area in AREAS:
        level = overrides[area.key]["level"] if area.key in overrides else base.get(area.key, 0)
        if level > 0:
            result[area.key] = level
    return result


def _store(user: User, base: dict[str, int], overrides: dict[str, Override]) -> None:
    """Abweichungen ohne Unterschied zu den Profilen fallen weg; Rollen neu berechnen."""
    kept = {
        key: {"level": value["level"], "reason": value["reason"][:REASON_MAX]}
        for key, value in overrides.items()
        if value["level"] != base.get(key, 0)
    }
    user.permission_overrides = kept
    set_permissions(user, roles_from_levels(effective(base, kept)))


def refresh(db: Session, user: User) -> None:
    """Nach einer Änderung an den Profilen der Person neu berechnen."""
    _store(user, baseline(profiles_of(db, user.id)), overrides_of(user))


def set_levels(db: Session, user: User, levels: dict[str, int], reasons: dict[str, str]) -> None:
    """Gewünschte Stufen je Bereich (fehlend = kein Zugriff); Unterschiede werden Abweichungen."""
    base = baseline(profiles_of(db, user.id))
    previous = overrides_of(user)
    wanted = {area.key: levels.get(area.key, 0) for area in AREAS}
    overrides = {
        key: {"level": level, "reason": reasons.get(key, previous.get(key, {}).get("reason", ""))}
        for key, level in wanted.items()
        if level != base.get(key, 0)
    }
    _store(user, base, overrides)


def set_profiles(db: Session, user: User, profile_ids: list[int]) -> None:
    db.execute(delete(UserPermissionProfile).where(UserPermissionProfile.user_id == user.id))
    for profile_id in sorted(set(profile_ids)):
        db.add(UserPermissionProfile(user_id=user.id, profile_id=profile_id))
    db.flush()
    refresh(db, user)


def members(db: Session, profile_id: int) -> list[User]:
    return list(db.scalars(_members_query(profile_id).order_by(User.display_name)))


def _members_query(profile_id: int) -> Select[User]:
    return (
        select(User)
        .join(UserPermissionProfile, UserPermissionProfile.user_id == User.id)
        .where(UserPermissionProfile.profile_id == profile_id)
    )


def locked_members(db: Session, profile_id: int) -> list[User]:
    """Zum Ändern: gesperrt wie bei der Anmeldung, die den Stand der Verwaltung ändern kann."""
    query = _members_query(profile_id).order_by(User.id)
    return list(
        db.scalars(
            query.with_for_update(key_share=True, of=User),
            execution_options={"populate_existing": True},
        )
    )


def preview(
    db: Session, profile: PermissionProfile | None, levels: dict[str, int] | None
) -> list[dict[str, Any]]:
    """Wer durch neue Stufen eines Profils welche Stufe gewinnt oder verliert."""
    if profile is None:
        return []
    changes: list[dict[str, Any]] = []
    for person in members(db, profile.id):
        others = [p for p in profiles_of(db, person.id) if p.id != profile.id]
        overrides = overrides_of(person)
        before = effective(baseline([*others, profile]), overrides)
        if levels is None:
            # Löschen: die Stufen bleiben als Abweichungen (entschieden)
            continue
        changed = PermissionProfile(levels=clean_levels(levels))
        after = effective(baseline([*others, changed]), overrides)
        for area in AREAS:
            old, new = before.get(area.key, 0), after.get(area.key, 0)
            if old != new:
                changes.append(
                    {
                        "user_id": str(person.id),
                        "name": person.display_name,
                        "area": area.key,
                        "before": old,
                        "after": new,
                    }
                )
    return changes


def remove_profile(db: Session, profile: PermissionProfile) -> int:
    """Profil löschen; was es den Personen gab, bleibt als Abweichung (entschieden)."""
    people = locked_members(db, profile.id)
    for person in people:
        overrides = overrides_of(person)
        before = effective(baseline(profiles_of(db, person.id)), overrides)
        others = [p for p in profiles_of(db, person.id) if p.id != profile.id]
        base = baseline(others)
        merged = dict(overrides)
        for area in AREAS:
            level = before.get(area.key, 0)
            if area.key not in overrides and level != base.get(area.key, 0):
                merged[area.key] = {"level": level, "reason": f"aus Profil „{profile.name}“"}
        db.execute(
            delete(UserPermissionProfile).where(
                UserPermissionProfile.user_id == person.id,
                UserPermissionProfile.profile_id == profile.id,
            )
        )
        _store(person, base, merged)
    db.delete(profile)
    return len(people)


def missing_areas(db: Session) -> list[str]:
    """Bereiche, die in einem Profil noch nie eingestellt wurden (neu hinzugekommen)."""
    profiles = list(db.scalars(select(PermissionProfile)))
    if not profiles:
        return []
    known = [set(p.known_areas or []) for p in profiles]
    return [area.key for area in AREAS if any(area.key not in k for k in known)]
