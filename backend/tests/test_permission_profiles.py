"""Berechtigungsprofile: Profile, Abweichungen, Überschneidungen, Löschen, Vorschau, Export."""

import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_auth import ORIGIN, client_for, login_as, make_app, make_settings
from werkbank.core import profiles as prof
from werkbank.core.models import AuditLog, PermissionProfile, User
from werkbank.core.permissions import AREAS, SECTION_OF, SECTIONS, levels_from_roles

H = {"Origin": ORIGIN}


# --- ohne Datenbank -------------------------------------------------------------------


def test_every_area_has_one_section() -> None:
    keys = [key for _, keys in SECTIONS for key in keys]
    assert sorted(keys) == sorted(area.key for area in AREAS)
    assert len(keys) == len(set(keys))
    assert SECTION_OF["budget"] == "Finanzen"


def test_highest_level_of_profiles_wins() -> None:
    it = PermissionProfile(levels={"budget": 1, "tools": 1})
    controlling = PermissionProfile(levels={"budget": 3, "unbekannt": 2, "doku": 9})
    assert prof.baseline([it, controlling]) == {"budget": 3, "tools": 1}


def test_override_wins_even_when_lower() -> None:
    base = {"budget": 3, "tools": 1}
    overrides = {"budget": {"level": 1, "reason": ""}, "doku": {"level": 2, "reason": "x"}}
    assert prof.effective(base, overrides) == {"budget": 1, "tools": 1, "doku": 2}
    # Abweichung auf „Kein Zugriff“ nimmt den Bereich ganz weg
    assert prof.effective(base, {"tools": {"level": 0, "reason": ""}}) == {"budget": 3}


def test_old_rights_count_as_overrides() -> None:
    user = User(permissions=["Budget.Reader"], permission_overrides=None)
    assert prof.overrides_of(user) == {"budget": {"level": 1, "reason": ""}}
    user.permission_overrides = {"tools": {"level": 1, "reason": "Test"}, "x": {"level": 1}}
    assert prof.overrides_of(user) == {"tools": {"level": 1, "reason": "Test"}}


# --- mit Datenbank --------------------------------------------------------------------


def admin_client() -> TestClient:
    client = client_for(make_app(make_settings(step_up_minutes=15)))
    login_as(client, ["Werkbank.Admin"], oid="profil-admin")
    return client


def new_person(db: Session, roles: list[str] | None = None) -> User:
    user = User(
        entra_oid=str(uuid.uuid4()),
        display_name="Ina Beispiel",
        permissions=roles or [],
        last_roles=roles or [],
    )
    db.add(user)
    db.commit()
    return user


def make_profile(admin: TestClient, name: str, levels: dict[str, int]) -> int:
    # Die Datenbank bleibt zwischen den Tests bestehen: Namen eindeutig machen
    name = f"{name} {uuid.uuid4().hex[:6]}"
    response = admin.post(
        "/api/admin/permissions/profiles", json={"name": name, "levels": levels}, headers=H
    )
    assert response.status_code == 201, response.text
    return int(response.json()["id"])


def assign(admin: TestClient, user: User, profile_ids: list[int]) -> dict[str, Any]:
    response = admin.put(
        f"/api/admin/permissions/{user.id}/profiles", json={"profile_ids": profile_ids}, headers=H
    )
    assert response.status_code == 200, response.text
    return dict(response.json())


def reload(db: Session, user: User) -> User:
    db.expire_all()
    found = db.get(User, user.id)
    assert found is not None
    return found


@pytest.mark.db
def test_migration_keeps_rights_and_prunes_equal_overrides(
    migrated_db: None, db_session: Session
) -> None:
    admin = admin_client()
    user = new_person(db_session, ["Budget.Reader", "Tools.User"])
    pid = make_profile(admin, "IT-Team", {"tools": 1, "doku": 1})
    person = assign(admin, user, [pid])
    # Niemand verliert etwas; was dem Profil gleicht, ist keine Abweichung mehr
    assert person["levels"] == {"budget": 1, "tools": 1, "doku": 1}
    assert person["overrides"] == {"budget": {"level": 1, "reason": ""}}
    assert person["profile_ids"] == [pid]


@pytest.mark.db
def test_overlap_and_deviations(migrated_db: None, db_session: Session) -> None:
    admin = admin_client()
    user = new_person(db_session)
    it = make_profile(admin, "IT", {"budget": 1, "tools": 1})
    controlling = make_profile(admin, "Controlling", {"budget": 3})
    person = assign(admin, user, [it, controlling])
    assert person["levels"] == {"budget": 3, "tools": 1}
    assert person["overrides"] == {}

    # Niedriger als das Profil, mit Begründung
    response = admin.put(
        f"/api/admin/permissions/{user.id}",
        json={"levels": {"budget": 1, "tools": 1}, "reasons": {"budget": "nur Einblick"}},
        headers=H,
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["levels"] == {"budget": 1, "tools": 1}
    assert body["overrides"] == {"budget": {"level": 1, "reason": "nur Einblick"}}

    # Zurück auf das Profil: die Abweichung fällt weg
    response = admin.put(
        f"/api/admin/permissions/{user.id}", json={"levels": {"budget": 3, "tools": 1}}, headers=H
    )
    assert response.json()["overrides"] == {}
    assert reload(db_session, user).permissions_origin == "verwaltung"


@pytest.mark.db
def test_profile_change_applies_and_preview_shows_it(
    migrated_db: None, db_session: Session
) -> None:
    admin = admin_client()
    user = new_person(db_session)
    pid = make_profile(admin, "Team", {"doku": 1})
    assign(admin, user, [pid])

    preview = admin.post(
        "/api/admin/permissions/profiles/preview",
        json={"profile_id": pid, "levels": {"doku": 2, "tools": 1}},
        headers=H,
    ).json()
    assert {(c["area"], c["before"], c["after"]) for c in preview} == {
        ("doku", 1, 2),
        ("tools", 0, 1),
    }
    response = admin.put(
        f"/api/admin/permissions/profiles/{pid}",
        json={"name": f"Team {pid}", "levels": {"doku": 2, "tools": 1}},
        headers=H,
    )
    assert response.status_code == 200, response.text
    assert response.json()["member_count"] == 1
    assert levels_from_roles(reload(db_session, user).permissions) == {"doku": 2, "tools": 1}


@pytest.mark.db
def test_override_equal_to_new_profile_is_pruned(migrated_db: None, db_session: Session) -> None:
    admin = admin_client()
    user = new_person(db_session)
    pid = make_profile(admin, "Team", {"doku": 1})
    assign(admin, user, [pid])
    admin.put(f"/api/admin/permissions/{user.id}", json={"levels": {"doku": 2}}, headers=H)
    admin.put(
        f"/api/admin/permissions/profiles/{pid}",
        json={"name": f"Team {pid}", "levels": {"doku": 2}},
        headers=H,
    )
    assert prof.overrides_of(reload(db_session, user)) == {}


@pytest.mark.db
def test_delete_keeps_levels_as_deviations(migrated_db: None, db_session: Session) -> None:
    admin = admin_client()
    user = new_person(db_session)
    pid = make_profile(admin, "Weg", {"budget": 2, "tools": 1})
    other = make_profile(admin, "Bleibt", {"tools": 1})
    assign(admin, user, [pid, other])
    response = admin.delete(f"/api/admin/permissions/profiles/{pid}", headers=H)
    assert response.status_code == 200
    assert response.json() == {"members": 1}
    fresh = reload(db_session, user)
    assert levels_from_roles(fresh.permissions) == {"budget": 2, "tools": 1}
    # tools kommt weiter aus „Bleibt“, budget wird Abweichung mit Hinweis
    overrides = prof.overrides_of(fresh)
    assert list(overrides) == ["budget"]
    assert overrides["budget"]["level"] == 2
    assert overrides["budget"]["reason"].startswith("aus Profil „Weg")
    actions = db_session.scalars(select(AuditLog.action)).all()
    assert "berechtigungen.profil_geloescht" in actions


@pytest.mark.db
def test_profile_validation(migrated_db: None, db_session: Session) -> None:
    admin = admin_client()
    url = "/api/admin/permissions/profiles"
    name = f"Doppelt {uuid.uuid4().hex[:6]}"
    assert admin.post(url, json={"name": name, "levels": {}}, headers=H).status_code == 201
    dup = admin.post(url, json={"name": name.lower(), "levels": {}}, headers=H)
    assert dup.status_code == 409
    assert admin.post(url, json={"name": " ", "levels": {}}, headers=H).status_code == 422
    assert admin.post(url, json={"name": "X", "levels": {"doku": 9}}, headers=H).status_code == 422
    assert (
        admin.put(f"{url}/999999", json={"name": "Y", "levels": {}}, headers=H).status_code == 404
    )
    user = new_person(db_session)
    bad = admin.put(
        f"/api/admin/permissions/{user.id}/profiles", json={"profile_ids": [999999]}, headers=H
    )
    assert bad.status_code == 404


@pytest.mark.db
def test_profiles_need_admin(migrated_db: None) -> None:
    client = client_for(make_app())
    login_as(client, ["Budget.Manager"], oid="profil-kein-admin")
    url = "/api/admin/permissions/profiles"
    assert client.post(url, json={"name": "X", "levels": {}}, headers=H).status_code == 403
    assert client.post("/api/admin/permissions/export", headers=H).status_code == 403


@pytest.mark.db
def test_overview_and_export(migrated_db: None, db_session: Session) -> None:
    admin = admin_client()
    user = new_person(db_session)
    pid = make_profile(admin, "Übersicht", {"doku": 1})
    assign(admin, user, [pid])
    overview = admin.get("/api/admin/permissions").json()
    assert overview["areas"][0]["section"] == "Betrieb"
    assert overview["sections"][0] == "Betrieb"
    profile = next(p for p in overview["profiles"] if p["id"] == pid)
    assert profile["member_count"] == 1
    response = admin.post("/api/admin/permissions/export", headers=H)
    assert response.status_code == 200
    assert response.headers["content-disposition"].endswith('berechtigungen.xlsx"')


@pytest.mark.db
def test_task_for_new_areas(migrated_db: None, db_session: Session) -> None:
    admin = admin_client()
    pid = make_profile(admin, "Alt", {})
    profile = db_session.get(PermissionProfile, pid)
    assert profile is not None
    profile.known_areas = [area.key for area in AREAS if area.key != "budget"]
    db_session.commit()
    tasks = admin.get("/api/tasks").json()["tasks"]
    assert any("in den Profilen festlegen" in task["title"] for task in tasks)
    admin.put(
        f"/api/admin/permissions/profiles/{pid}",
        json={"name": f"Alt {pid}", "levels": {}},
        headers=H,
    )
    tasks = admin.get("/api/tasks").json()["tasks"]
    assert not any("in den Profilen festlegen" in task["title"] for task in tasks)
