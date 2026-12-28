"""Berechtigungsprofile: Profile, Abweichungen, Überschneidungen, Löschen, Vorschau, Export."""

import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.conftest import wait_until_blocked
from tests.test_auth import ORIGIN, client_for, login_as, make_app, make_settings
from werkbank.core import profiles as prof
from werkbank.core.models import AuditLog, PermissionProfile, User
from werkbank.core.permission_grants import Grant, person_grants, profile_grants
from werkbank.core.permissions import AREAS, SECTION_OF, SECTIONS, levels_from_roles
from werkbank.modules.doku.models import DokuSpace, DokuSpaceMember
from werkbank.modules.monitoring.netbird.models import NbArea, NbAreaGrant
from werkbank.modules.monitoring.zabbix.models import ZbxArea, ZbxAreaGrant
from werkbank.modules.network.models import NetArea, NetAreaGrant
from werkbank.modules.projects.models import Project, ProjectMember
from werkbank.modules.tickets import access
from werkbank.modules.tickets.models import TicketArea, TicketAreaGrant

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


def test_account_page_knows_every_level() -> None:
    """Die Rechteliste im Konto nennt jede Stufe, die es in der Verwaltung gibt."""
    source = (Path(__file__).parents[2] / "frontend/src/user.ts").read_text("utf-8")
    missing = [
        f"{area.name}: {level.label}"
        for area in AREAS
        for level in area.levels
        if level.roles and not any(f'"{role}"' in source for role in level.roles)
    ]
    assert missing == []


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


# --- Freigaben für die Vorschau -------------------------------------------------------


@pytest.mark.db
def test_grants_of_a_profile(migrated_db: None, db_session: Session) -> None:
    admin = admin_client()
    pid = make_profile(admin, "Netzteam", {"netz": 2, "monitoring": 1})
    tag = uuid.uuid4().hex[:6]
    zabbix = ZbxArea(name=f"Bereich A {tag}", groups=[])
    netbird = NbArea(name=f"Bereich B {tag}", groups=[])
    net = NetArea(name=f"Bereich C {tag}")
    foreign = NetArea(name=f"Bereich D {tag}")
    db_session.add_all([zabbix, netbird, net, foreign])
    db_session.flush()
    db_session.add_all(
        [
            ZbxAreaGrant(area_id=zabbix.id, profile_id=pid, role="lesen", others=True),
            NbAreaGrant(area_id=netbird.id, profile_id=pid, role="bestaetigen"),
            NetAreaGrant(area_id=net.id, profile_id=pid),
        ]
    )
    db_session.commit()

    body = admin.get(f"/api/admin/permissions/profiles/{pid}/grants").json()
    [area] = body["monitoring"]["areas"]
    assert (area["name"], area["right"], area["others"]) == (zabbix.name, "Lesen", True)
    assert area["profile"].startswith("Netzteam")
    assert [a["name"] for a in body["netbird"]["areas"]] == [netbird.name]
    # Netze und Racks teilen sich die Bereiche; der fremde Bereich fehlt
    for key in ("netz", "racks"):
        assert body[key]["count"] == 1
        assert body[key]["areas_exist"] is True
        assert [(a["name"], a["right"]) for a in body[key]["areas"]] == [(net.name, "Pflegen")]
    # Hängt an der Person, nicht am Profil
    for key in ("tickets", "doku", "projekte"):
        assert body[key]["count"] is None

    new = admin.get("/api/admin/permissions/profiles/grants").json()
    assert new["netz"] == {
        "count": 0,
        "areas_exist": True,
        "areas": [],
        "manages": False,
        "groups_missing": False,
    }
    assert new["tickets"]["count"] is None


@pytest.mark.db
def test_grants_without_any_net_area(migrated_db: None, db_session: Session) -> None:
    """Ohne Netz-Bereiche gilt die Stufe ohne Freigaben, die Vorschau warnt dann nicht."""
    db_session.query(NetArea).delete()
    grants = profile_grants(db_session, None)
    db_session.rollback()
    assert grants["netz"] == grants["racks"] == Grant(count=0, areas_exist=False)


@pytest.mark.db
def test_grants_of_a_person(migrated_db: None, db_session: Session) -> None:
    admin = admin_client()
    user = new_person(db_session)
    other = new_person(db_session)
    pid = make_profile(admin, "Leser", {"monitoring": 1})
    assign(admin, user, [pid])
    tag = uuid.uuid4().hex[:6]
    first, second = (ZbxArea(name=f"Bereich {x} {tag}", groups=[]) for x in "AB")
    tickets = TicketArea(name=f"Service {tag}")
    space = DokuSpace(name=f"Geheimer Raum {tag}")
    project = Project(name=f"Geheimes Projekt {tag}")
    db_session.add_all([first, second, tickets, space, project])
    db_session.flush()
    db_session.add_all(
        [
            ZbxAreaGrant(area_id=first.id, profile_id=pid, role="lesen"),
            ZbxAreaGrant(area_id=second.id, user_id=user.id, role="lesen"),
            TicketAreaGrant(area_id=tickets.id, role="admin", kind="person", oid=user.entra_oid),
            DokuSpaceMember(space_id=space.id, oid=user.entra_oid, role="lesen"),
            ProjectMember(project_id=project.id, oid=user.entra_oid, role="lesen"),
        ]
    )
    db_session.commit()

    response = admin.get(f"/api/admin/permissions/{user.id}/grants")
    assert response.status_code == 200, response.text
    body = response.json()
    areas = body["monitoring"]["areas"]
    assert [a["name"] for a in areas] == [first.name, second.name]
    # Herkunft: einmal über das Profil, einmal direkt
    assert areas[0]["profile"].startswith("Leser")
    assert areas[1]["profile"] is None
    assert body["tickets"]["manages"] is True
    assert [(a["name"], a["right"]) for a in body["tickets"]["areas"]] == [
        (tickets.name, "Bereichsverwaltung")
    ]
    # Arbeitsbereiche und Projekte nur als Zahl, ihre Namen sind schon Inhalt
    assert body["doku"]["count"] == body["projekte"]["count"] == 1
    assert body["doku"]["areas"] == body["projekte"]["areas"] == []
    assert "Geheim" not in response.text

    # Nichts davon steht bei einer anderen Person
    body = admin.get(f"/api/admin/permissions/{other.id}/grants").json()
    assert all(grant["count"] == 0 for grant in body.values())
    assert body["tickets"]["manages"] is False


@pytest.mark.db
def test_grants_need_admin_with_fresh_login(migrated_db: None, db_session: Session) -> None:
    user = new_person(db_session)
    pid = make_profile(admin_client(), "Gesperrt", {})
    base = "/api/admin/permissions"
    paths = [f"{base}/profiles/grants", f"{base}/profiles/{pid}/grants", f"{base}/{user.id}/grants"]

    reader = client_for(make_app())
    login_as(reader, ["Budget.Manager"], oid="vorschau-kein-admin")
    stale = client_for(make_app(make_settings(step_up_minutes=0)))
    login_as(stale, ["Werkbank.Admin"], oid="vorschau-alt")
    anonymous = client_for(make_app())
    for path in paths:
        assert anonymous.get(path).status_code == 401
        assert reader.get(path).status_code == 403
        assert stale.get(path).status_code == 403


@pytest.mark.db
def test_grants_of_unknown_subjects(migrated_db: None) -> None:
    admin = admin_client()
    base = "/api/admin/permissions"
    assert admin.get(f"{base}/profiles/999999999/grants").status_code == 404
    # Zu groß für die Datenbank: abgelehnt statt Serverfehler
    for wrong in (0, 2**31, 10**20):
        assert admin.get(f"{base}/profiles/{wrong}/grants").status_code == 422
        assert admin.delete(f"{base}/profiles/{wrong}", headers=H).status_code == 422
        body = {"name": "X", "levels": {}}
        assert admin.put(f"{base}/profiles/{wrong}", json=body, headers=H).status_code == 422
        preview = {"profile_id": wrong, "levels": {}}
        assert admin.post(f"{base}/profiles/preview", json=preview, headers=H).status_code == 422
    assert admin.get(f"{base}/{uuid.uuid4()}/grants").status_code == 404
    assert admin.get(f"{base}/keine-id/grants").status_code == 422


@pytest.mark.db
def test_overview_names_roles_per_level(migrated_db: None) -> None:
    """Aus den Rollen je Stufe baut die Vorschau dasselbe Menü wie nach der Anmeldung."""
    areas = admin_client().get("/api/admin/permissions").json()["areas"]
    budget = next(area for area in areas if area["key"] == "budget")
    assert budget["levels"][0]["roles"] == []
    assert "Budget.Reader" in budget["levels"][1]["roles"]


@pytest.mark.db
def test_grants_name_unavailable_groups(
    migrated_db: None, db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Fällt Entra aus, nennt die Vorschau den Grund statt „keine Rolle“."""
    user = new_person(db_session)
    area = TicketArea(name=f"Service {uuid.uuid4().hex[:6]}")
    db_session.add(area)
    db_session.flush()
    grant = TicketAreaGrant(area_id=area.id, role="edit", kind="group", oid=str(uuid.uuid4()))
    db_session.add(grant)
    db_session.commit()

    class Down:
        def member_of(self, oid: str) -> set[str]:
            raise access.GroupSourceError("nicht erreichbar")

    monkeypatch.setattr(access, "group_source", lambda db, settings: Down())
    tickets = person_grants(db_session, make_settings(), user)["tickets"]
    assert (tickets.count, tickets.groups_missing) == (0, True)


@pytest.mark.db
@pytest.mark.parametrize("removal", ["Kein Zugriff", "Profile entfernen"])
def test_removed_rights_stay_removed_while_profile_changes(
    migrated_db: None, db_session: Session, removal: str
) -> None:
    """Ein Profil und die Rechte seiner Mitglieder gleichzeitig ändern: Entzogen bleibt entzogen."""
    app = make_app(make_settings(step_up_minutes=15))
    first, second = client_for(app), client_for(app)
    login_as(first, ["Werkbank.Admin"], oid="gleichzeitig-1")
    login_as(second, ["Werkbank.Admin"], oid="gleichzeitig-2")
    created = first.post(
        "/api/admin/permissions/profiles",
        json={"name": f"Gleichzeitig {removal}", "levels": {"budget": 1, "tools": 1}},
        headers=H,
    ).json()
    people = [User(entra_oid=str(uuid.uuid4()), display_name=f"Person {n}") for n in range(6)]
    db_session.add_all(people)
    db_session.commit()
    ids = [str(person.id) for person in people]
    profile = f"/api/admin/permissions/profiles/{created['id']}"
    body: dict[str, Any] = {"levels": {}} if removal == "Kein Zugriff" else {"profile_ids": []}
    path = "" if removal == "Kein Zugriff" else "/profiles"

    for level in (3, 2, 1, 3, 2, 1):
        for person in ids:
            url = f"/api/admin/permissions/{person}/profiles"
            assert first.put(url, json={"profile_ids": [created["id"]]}, headers=H).is_success
        change = {"name": created["name"], "levels": {"budget": level, "tools": 1}}
        with ThreadPoolExecutor(2) as pool:
            changed = pool.submit(first.put, profile, json=change, headers=H)
            for person in ids:
                url = f"/api/admin/permissions/{person}{path}"
                assert second.put(url, json=body, headers=H).json()["levels"] == {}
            assert changed.result().status_code == 200
        db_session.expire_all()
        assert [db_session.get_one(User, uuid.UUID(p)).permissions for p in ids] == [[]] * 6


@pytest.mark.db
def test_changes_to_rights_run_one_after_another(migrated_db: None, db_session: Session) -> None:
    """Zuordnen wartet auf das Löschen des Profils und meldet dann 404 statt Serverfehler."""
    app = make_app(make_settings(step_up_minutes=15))
    admin = client_for(app)
    login_as(admin, ["Werkbank.Admin"], oid="nacheinander")
    profile = PermissionProfile(name="Wird gelöscht", levels={"budget": 1}, known_areas=[])
    person = User(entra_oid=str(uuid.uuid4()), display_name="Ina Beispiel")
    db_session.add_all([profile, person])
    db_session.commit()
    url = f"/api/admin/permissions/{person.id}/profiles"
    body: dict[str, Any] = {"profile_ids": [profile.id]}
    prof.lock_changes(db_session)
    db_session.delete(db_session.get_one(PermissionProfile, profile.id))
    db_session.flush()
    with ThreadPoolExecutor(1) as pool:
        answer = pool.submit(admin.put, url, json=body, headers=H)
        wait_until_blocked(db_session)
        db_session.commit()
        assert answer.result().status_code == 404


@pytest.mark.db
def test_profile_change_waits_for_a_login(migrated_db: None, db_session: Session) -> None:
    """Wird ein Mitglied bei der Anmeldung gerade Verwaltung, bleibt das in den letzten Rollen."""
    admin = client_for(make_app(make_settings(step_up_minutes=15)))
    login_as(admin, ["Werkbank.Admin"], oid="wartet")
    profile = PermissionProfile(name="Wartet", levels={"budget": 1}, known_areas=[])
    person = User(entra_oid=str(uuid.uuid4()), display_name="Ina Beispiel")
    db_session.add_all([profile, person])
    db_session.flush()
    prof.set_profiles(db_session, person, [profile.id])
    db_session.commit()
    person.is_admin = True
    db_session.flush()
    change = {"name": "Wartet", "levels": {"budget": 2}}
    url = f"/api/admin/permissions/profiles/{profile.id}"
    with ThreadPoolExecutor(1) as pool:
        answer = pool.submit(admin.put, url, json=change, headers=H)
        wait_until_blocked(db_session)
        db_session.commit()
        assert answer.result().status_code == 200
    db_session.refresh(person)
    assert "Werkbank.Admin" in person.last_roles
