"""Berechtigungen in der Werkbank: Stufen, Gruppen bei der Anmeldung, Verwaltung."""

import json
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.conftest import wait_until_blocked
from tests.test_auth import (
    ORIGIN,
    FakeEntra,
    client_for,
    good_claims,
    login_as,
    make_app,
    make_settings,
)
from werkbank.config import Settings
from werkbank.core.auth import get_entra_client
from werkbank.core.groups import (
    GRAPH_CHECK_URL,
    GroupCheckError,
    get_group_checker,
    graph_group_checker,
)
from werkbank.core.models import AuditLog, User
from werkbank.core.permissions import (
    AREAS,
    levels_from_roles,
    normalize,
    roles_from_levels,
    set_permissions,
)
from werkbank.core.sessions import now_utc

ADMIN_GROUP = "aaaaaaaa-0000-0000-0000-000000000001"
ACCESS_GROUP = "aaaaaaaa-0000-0000-0000-000000000002"


# --- ohne Datenbank -------------------------------------------------------------------


def test_levels_round_trip() -> None:
    for area in AREAS:
        for index in range(1, len(area.levels)):
            assert levels_from_roles(roles_from_levels({area.key: index})) == {area.key: index}
    assert roles_from_levels({"unbekannt": 1, "tools": 9}) == []


def test_every_level_is_described() -> None:
    """Jede Stufe sagt in ein bis zwei Sätzen, was sie darf (Anzeige in der Verwaltung)."""
    for area in AREAS:
        for level in area.levels:
            assert level.text, (area.key, level.label)
            assert len(level.text) <= 240, (area.key, level.label)
            assert level.text.count(". ") <= 1, (area.key, level.label)
            assert " Sie " not in level.text and " Ihr" not in level.text


def test_level_names_are_uniform() -> None:
    """Ein fester Satz Namen, aufsteigend; „Verwalten“ ist immer die höchste Stufe."""
    order = ["Kein Zugriff", "Nutzen", "Lesen", "Pflegen", "Bearbeiten", "Prüfen", "Verwalten"]
    for area in AREAS:
        labels = [level.label for level in area.levels]
        assert set(labels) <= set(order), area.key
        assert labels == sorted(labels, key=order.index), area.key
    # Nur der Name ist neu: Die Stufen tragen dieselben Rollen wie zuvor
    assert roles_from_levels({"monitoring": 1}) == ["Monitoring.Reader"]
    assert roles_from_levels({"monitoring": 2}) == ["Monitoring.Admin", "Monitoring.Reader"]
    assert roles_from_levels({"netbird": 1}) == ["NetBird.Reader"]
    assert roles_from_levels({"netbird": 2}) == [
        "NetBird.Admin",
        "NetBird.Approver",
        "NetBird.Reader",
    ]


def test_old_app_roles_become_whole_levels() -> None:
    # Die wichtigste Rolle einer Stufe genügt, die Stufe bringt die übrigen mit
    assert normalize(["Budget.Manager"]) == ["Budget.Editor", "Budget.Manager", "Budget.Reader"]
    assert normalize(["Bestand.Editor"]) == ["Bestand.Editor", "Bestand.Reader"]
    # Tenant gehört zu M365 Lesen
    assert normalize(["Tenant.Reader"]) == ["Config.Reader", "Tenant.Reader"]
    # IT-Monitoring: „Nutzen“ und „Verwalten“; „Nur Berichte“ gilt je Bereich
    assert levels_from_roles(["Monitoring.Reader"]) == {"monitoring": 1}
    assert levels_from_roles(["Monitoring.Reader", "Monitoring.Admin"]) == {"monitoring": 2}
    assert levels_from_roles(["Monitoring.Berichte"]) == {}
    # Die Verwaltung ist kein Bereichsrecht
    assert normalize(["Werkbank.Admin", "Unbekannt"]) == []


def test_groups_must_be_complete_and_valid() -> None:
    with pytest.raises(RuntimeError, match="zusammen"):
        Settings(entra_admin_group_id=ADMIN_GROUP).validate_for_startup()
    with pytest.raises(RuntimeError, match="keine Objekt-IDs"):
        Settings(
            entra_admin_group_id="admins", entra_access_group_id=ACCESS_GROUP
        ).validate_for_startup()
    with pytest.raises(RuntimeError, match="verschiedene"):
        Settings(
            entra_admin_group_id=ADMIN_GROUP, entra_access_group_id=ADMIN_GROUP.upper()
        ).validate_for_startup()
    settings = Settings(entra_admin_group_id=ADMIN_GROUP, entra_access_group_id=ACCESS_GROUP)
    settings.validate_for_startup()
    assert settings.entra_groups_configured


def test_graph_group_checker() -> None:
    seen: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == GRAPH_CHECK_URL
        assert request.headers["Authorization"] == "Bearer zugriff"
        seen.append(json.loads(request.content))
        return httpx.Response(200, json={"value": [ACCESS_GROUP.upper(), "fremd"]})

    result = graph_group_checker(
        "zugriff", [ADMIN_GROUP, ACCESS_GROUP], httpx.MockTransport(handler)
    )
    assert result == {ACCESS_GROUP}
    assert seen == [{"groupIds": [ADMIN_GROUP, ACCESS_GROUP]}]

    for response in (
        httpx.Response(403),
        httpx.Response(200, json={"value": "x"}),
        httpx.Response(200, json=["x"]),
    ):
        with pytest.raises(GroupCheckError):
            graph_group_checker(
                "zugriff", [ADMIN_GROUP], httpx.MockTransport(lambda _r, r=response: r)
            )


# --- mit Datenbank --------------------------------------------------------------------


class TokenEntra(FakeEntra):
    def acquire_token_by_auth_code_flow(
        self, auth_code_flow: dict[str, Any], auth_response: dict[str, Any], **kwargs: Any
    ) -> dict[str, Any]:
        return {"id_token_claims": self.claims, "access_token": "zugriff"}


def group_login(
    groups: set[str] | Exception, *, roles: list[str] | None = None, oid: str | None = None
) -> tuple[TestClient, int]:
    """Anmeldung über Entra mit Gruppen; `groups` ist die Antwort der Gruppenprüfung."""
    claims = good_claims(roles=roles or [], **({"oid": oid} if oid else {}))
    app = make_app(
        make_settings(entra_admin_group_id=ADMIN_GROUP, entra_access_group_id=ACCESS_GROUP)
    )

    def checker(token: str, group_ids: list[str]) -> set[str]:
        assert token == "zugriff"  # noqa: S105 - Testwert
        assert group_ids == [ADMIN_GROUP, ACCESS_GROUP]
        if isinstance(groups, Exception):
            raise groups
        return groups

    app.dependency_overrides[get_entra_client] = lambda: TokenEntra(claims)
    app.dependency_overrides[get_group_checker] = lambda: checker
    client = client_for(app)
    assert client.get("/auth/login").status_code == 303
    response = client.get("/auth/callback", params={"code": "x", "state": "abc"})
    return client, response.status_code


def person(db: Session, oid: str) -> User:
    db.expire_all()
    return db.execute(select(User).where(User.entra_oid == oid)).scalar_one()


@pytest.mark.db
def test_group_login_takes_over_app_roles_once(migrated_db: None, db_session: Session) -> None:
    oid = "22222222-0000-0000-0000-000000000001"
    client, code = group_login({ACCESS_GROUP}, roles=["Budget.Manager", "Werkbank.Admin"], oid=oid)
    assert code == 303
    me = client.get("/api/me").json()
    # Übernommen als ganze Stufe; die Verwaltung kommt nicht aus der App-Rolle
    assert me["roles"] == ["Budget.Editor", "Budget.Manager", "Budget.Reader"]
    user = person(db_session, oid)
    assert user.permissions_origin == "app_rollen"
    assert user.is_admin is False

    # Später zählen die App-Rollen nicht mehr
    client, code = group_login({ACCESS_GROUP, ADMIN_GROUP}, roles=["Tools.User"], oid=oid)
    assert code == 303
    assert client.get("/api/me").json()["roles"] == [
        "Budget.Editor",
        "Budget.Manager",
        "Budget.Reader",
        "Werkbank.Admin",
    ]


@pytest.mark.db
def test_group_login_rules(migrated_db: None, db_session: Session) -> None:
    # Nur Admin-Gruppe genügt zum Anmelden, bringt aber keine Bereichsrechte
    client, code = group_login({ADMIN_GROUP}, oid="22222222-0000-0000-0000-000000000002")
    assert code == 303
    assert client.get("/api/me").json()["roles"] == ["Werkbank.Admin"]
    # Zugangs-Gruppe ohne Rechte: Anmeldung klappt, nur die Startseite
    client, code = group_login({ACCESS_GROUP}, oid="22222222-0000-0000-0000-000000000003")
    assert code == 303
    assert client.get("/api/me").json()["roles"] == []
    # Keine der Gruppen, oder Graph antwortet nicht: abgelehnt
    _, code = group_login(set(), roles=["Tools.User"], oid="22222222-0000-0000-0000-000000000004")
    assert code == 403
    _, code = group_login(GroupCheckError("x"), oid="22222222-0000-0000-0000-000000000005")
    assert code == 403
    reasons = db_session.scalars(
        select(AuditLog.details).where(AuditLog.action == "anmeldung.abgelehnt")
    ).all()
    assert {"grund": "keine_gruppe"} in reasons
    assert {"grund": "gruppen_nicht_pruefbar"} in reasons


def admin_client() -> TestClient:
    client = client_for(make_app(make_settings(step_up_minutes=15)))
    login_as(client, ["Werkbank.Admin"], oid="rechte-admin")
    return client


@pytest.mark.db
def test_admin_sets_levels_and_they_apply_at_once(migrated_db: None, db_session: Session) -> None:
    worker = client_for(make_app())
    login_as(worker, ["Tools.User"], oid="rechte-person")
    assert worker.get("/api/me").json()["roles"] == ["Tools.User"]

    admin = admin_client()
    overview = admin.get("/api/admin/permissions").json()
    assert [area["key"] for area in overview["areas"]][:2] == ["tickets", "doku"]
    tickets = overview["areas"][0]["levels"]
    assert tickets[0]["text"] and "Bereichsverwaltung" in tickets[2]["text"]
    # Genau diese Person: Andere Tests legen auch Konten nur mit den IT-Tools an
    own = db_session.scalars(select(User.id).where(User.entra_oid == "test:rechte-person")).one()
    target = next(p for p in overview["people"] if p["id"] == str(own))
    assert target["levels"] == {"tools": 1}
    response = admin.put(
        f"/api/admin/permissions/{target['id']}",
        json={"levels": {"budget": 2, "tools": 0}},
        headers={"Origin": ORIGIN},
    )
    assert response.status_code == 200, response.text
    assert response.json()["levels"] == {"budget": 2}
    # Die laufende Sitzung hat die neuen Rechte ohne neue Anmeldung
    assert worker.get("/api/me").json()["roles"] == ["Budget.Editor", "Budget.Reader"]

    audit = db_session.scalars(
        select(AuditLog)
        .where(AuditLog.action == "berechtigungen.geaendert")
        # Ohne Reihenfolge liefert Postgres die Zeilen beliebig (Einträge anderer Tests)
        .order_by(AuditLog.id)
    ).all()
    assert audit[-1].details is not None
    assert audit[-1].details["nachher"] == {"IT-Budget": "Bearbeiten"}

    bad = admin.put(
        f"/api/admin/permissions/{target['id']}",
        json={"levels": {"budget": 7}},
        headers={"Origin": ORIGIN},
    )
    assert bad.status_code == 422


@pytest.mark.db
def test_permissions_need_admin(migrated_db: None) -> None:
    client = client_for(make_app())
    login_as(client, ["Budget.Manager"], oid="rechte-kein-admin")
    assert client.get("/api/admin/permissions").status_code == 403
    assert client.get("/api/admin/permissions/candidates", params={"q": "ab"}).status_code == 403


@pytest.mark.db
def test_set_by_admin_is_not_overwritten_by_takeover(
    migrated_db: None, db_session: Session
) -> None:
    oid = "22222222-0000-0000-0000-000000000006"
    db_session.add(User(entra_oid=oid, display_name="Ina Beispiel"))
    db_session.commit()
    user = person(db_session, oid)
    admin = admin_client()
    response = admin.put(
        f"/api/admin/permissions/{user.id}",
        json={"levels": {"doku": 1}},
        headers={"Origin": ORIGIN},
    )
    assert response.status_code == 200
    client, code = group_login({ACCESS_GROUP}, roles=["Budget.Manager"], oid=oid)
    assert code == 303
    assert client.get("/api/me").json()["roles"] == ["Doku.Nutzer"]


@pytest.mark.db
@pytest.mark.parametrize(
    ("path", "body"), [("", {"levels": {}}), ("/profiles", {"profile_ids": []})]
)
def test_no_access_wins_over_takeover_at_the_same_time(
    migrated_db: None, db_session: Session, path: str, body: dict[str, Any]
) -> None:
    """Übernimmt eine Anmeldung gerade die App-Rollen, wartet die Verwaltung darauf."""
    oid = f"22222222-0000-0000-0000-00000000001{len(path) % 10}"
    db_session.add(User(entra_oid=oid, display_name="Ina Beispiel"))
    db_session.commit()
    user = db_session.scalar(
        select(User).where(User.entra_oid == oid).with_for_update(key_share=True)
    )
    assert user is not None
    url = f"/api/admin/permissions/{user.id}{path}"
    set_permissions(user, ["Budget.Manager"])
    user.permission_overrides = None
    user.permissions_since = now_utc()
    user.permissions_origin = "app_rollen"
    db_session.flush()
    admin = admin_client()
    with ThreadPoolExecutor(1) as pool:
        answer = pool.submit(admin.put, url, json=body, headers={"Origin": ORIGIN})
        wait_until_blocked(db_session)
        db_session.commit()
        assert answer.result().status_code == 200, answer.result().text
    shown = answer.result().json()["levels"]
    stored = person(db_session, oid).permissions
    assert levels_from_roles(stored or []) == shown
    if not path:
        assert stored == []


@pytest.mark.db
def test_candidates_without_entra_connection(migrated_db: None) -> None:
    admin = admin_client()
    response = admin.get("/api/admin/permissions/candidates", params={"q": "Ina"})
    assert response.status_code == 409
    assert admin.get("/api/admin/permissions/candidates", params={"q": "I"}).json() == []


@pytest.mark.db
def test_add_person_from_entra(migrated_db: None, monkeypatch: pytest.MonkeyPatch) -> None:
    from werkbank.modules.inventory import people

    oid = "22222222-0000-0000-0000-000000000007"
    found = people.Person(
        oid=oid,
        name="Tom Beispielmann",
        upn="tom@example.com",
        department="Technik",
        job_title="",
        enabled=True,
        mail="tom@example.com",
    )
    monkeypatch.setattr(people, "graph_people_finder", lambda _s: lambda _q: [found])
    monkeypatch.setattr(
        people, "graph_person_lookup", lambda _s: lambda o: found if o == oid else None
    )
    admin = admin_client()
    hits = admin.get("/api/admin/permissions/candidates", params={"q": "Tom"}).json()
    assert [hit["display_name"] for hit in hits] == ["Tom Beispielmann"]
    added = admin.post(
        "/api/admin/permissions/people", json={"oid": oid}, headers={"Origin": ORIGIN}
    )
    assert added.status_code == 201, added.text
    assert added.json()["levels"] == {}
    assert added.json()["permissions_origin"] == "verwaltung"
    # Bekannte Personen stehen nicht mehr in der Suche, doppelt aufnehmen geht nicht
    assert admin.get("/api/admin/permissions/candidates", params={"q": "Tom"}).json() == []
    again = admin.post(
        "/api/admin/permissions/people", json={"oid": oid}, headers={"Origin": ORIGIN}
    )
    assert again.status_code == 409


@pytest.mark.db
def test_add_person_who_signs_in_meanwhile(
    migrated_db: None, db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Meldet sich die Person während der Abfrage in Entra selbst an: 409 statt Serverfehler."""
    from werkbank.modules.inventory import people

    oid = "22222222-0000-0000-0000-000000000008"

    def lookup(_oid: str) -> people.Person:
        db_session.add(User(entra_oid=oid, display_name="Tom Beispielmann"))
        db_session.commit()
        return people.Person(
            oid=oid,
            name="Tom Beispielmann",
            upn="tom@example.com",
            department="",
            job_title="",
            enabled=True,
        )

    monkeypatch.setattr(people, "graph_person_lookup", lambda _s: lookup)
    answer = admin_client().post(
        "/api/admin/permissions/people", json={"oid": oid}, headers={"Origin": ORIGIN}
    )
    assert answer.status_code == 409
