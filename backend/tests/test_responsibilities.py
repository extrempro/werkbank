"""Zuständigkeiten im IT-Bestand: Rechte, Laufwerke, Personen, Rollen, Mehrfach, Export."""

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_budget import HEADERS
from tests.test_m365_api import client_for
from werkbank.core.models import AuditLog
from werkbank.modules.budget.models import BudgetContact, BudgetPartner
from werkbank.modules.responsibilities.models import Drive, ResponsibilityRole
from werkbank.modules.software.models import Software

pytestmark = pytest.mark.db

BASE = "/api/responsibilities"
INA = "00000000-0000-0000-0000-0000000000b1"
TOM = "00000000-0000-0000-0000-0000000000b2"
DEFAULT_ROLES = {
    "verantwortlich",
    "gibt Zugriffe frei",
    "Vertretung",
    "IT-Betreuung",
    "Hersteller-Support",
}


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        db_session.execute(delete(Software))
        db_session.execute(delete(Drive))
        db_session.execute(delete(BudgetContact))
        db_session.execute(delete(BudgetPartner))
        db_session.execute(
            delete(ResponsibilityRole).where(ResponsibilityRole.name.not_in(DEFAULT_ROLES))
        )
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


def client(*roles: str, oid: str = "00000000-0000-0000-0000-0000000000c9") -> TestClient:
    """Jede Rollenkombination mit eigener Objekt-ID: dieselbe ID würde die Rollen überschreiben."""
    return client_for(list(roles), oid)


def inventory_editor() -> TestClient:
    return client("Bestand.Reader", "Bestand.Editor", oid="00000000-0000-0000-0000-0000000000c1")


def software_manager() -> TestClient:
    return client("Software.Reader", "Software.Manager", oid="00000000-0000-0000-0000-0000000000c2")


def roles(c: TestClient) -> dict[str, int]:
    return {role["name"]: role["id"] for role in c.get(f"{BASE}/roles").json()}


def drive(c: TestClient, name: str = "Planung Neubau", path: str = r"\\nas-a\Planung") -> int:
    response = c.post(f"{BASE}/drives", json={"name": name, "path": path}, headers=HEADERS)
    assert response.status_code == 201, response.text
    result: int = response.json()["id"]
    return result


def software(c: TestClient, name: str = "Zeiterfassung Plus") -> int:
    response = c.post("/api/software", json={"name": name, "kind": "cloud"}, headers=HEADERS)
    assert response.status_code == 201, response.text
    software_id = response.json()["id"]
    items = c.get(BASE).json()["items"]
    result: int = next(i["id"] for i in items if i["link"] == f"/bestand/software/{software_id}")
    return result


def add(
    c: TestClient, subject: int, role_id: int, oid: str = INA, name: str = "Ina Beispiel"
) -> Any:
    return c.post(
        f"{BASE}/subjects/{subject}/people",
        json={"role_id": role_id, "kind": "intern", "oid": oid, "name": name},
        headers=HEADERS,
    )


def test_rights(db: Session) -> None:
    assert client("Tickets.Nutzer").get(BASE).status_code == 403
    readers = (
        client("Bestand.Reader", oid="00000000-0000-0000-0000-0000000000c3"),
        client("Software.Reader", oid="00000000-0000-0000-0000-0000000000c4"),
    )
    for reader in readers:
        assert reader.get(BASE).status_code == 200
    editor = inventory_editor()
    manager = software_manager()
    drive_id = drive(editor)
    software_id = software(manager)
    role = roles(editor)
    # Laufwerke pflegt der IT-Bestand, Software die Software-Verwaltung
    assert add(manager, drive_id, role["gibt Zugriffe frei"]).status_code == 403
    assert add(editor, software_id, role["verantwortlich"]).status_code == 403
    assert add(editor, drive_id, role["gibt Zugriffe frei"]).status_code == 201
    assert add(manager, software_id, role["verantwortlich"]).status_code == 201
    assert manager.post(f"{BASE}/drives", json={"name": "X"}, headers=HEADERS).status_code == 403
    assert (
        client("Bestand.Reader")
        .post(f"{BASE}/roles", json={"name": "Neu"}, headers=HEADERS)
        .status_code
        == 403
    )
    # Lesen: ohne Personensuche
    assert readers[0].get(f"{BASE}/choices/contacts?q=ab").status_code == 403
    listing = readers[1].get(BASE).json()
    assert listing["can_edit_roles"] is False and listing["can_add_drives"] is False
    assert {item["can_edit"] for item in listing["items"]} == {False}
    assert {i["can_edit"] for i in editor.get(BASE).json()["items"] if i["kind"] == "laufwerk"} == {
        True
    }


def test_drives_and_people(db: Session) -> None:
    editor = inventory_editor()
    drive_id = drive(editor)
    role = roles(editor)
    # Pflichtrolle fehlt: Hinweis
    item = editor.get(f"{BASE}/subjects/{drive_id}").json()
    assert item["hints"] == ["fehlt: gibt Zugriffe frei"]
    assert item["drive"]["path"] == r"\\nas-a\Planung"
    assert drive(editor, "Ablage Verwaltung") != drive_id
    duplicate = editor.post(f"{BASE}/drives", json={"name": "planung neubau"}, headers=HEADERS)
    assert duplicate.status_code == 409
    broken = editor.post(f"{BASE}/drives", json={"name": "A\nB"}, headers=HEADERS)
    assert broken.status_code == 422
    # Rolle nur für Software passt nicht zu Laufwerken
    assert add(editor, drive_id, role["Hersteller-Support"]).status_code == 422
    item = add(editor, drive_id, role["gibt Zugriffe frei"]).json()
    assert item["hints"] == []
    assert add(editor, drive_id, role["gibt Zugriffe frei"]).status_code == 409
    item = add(editor, drive_id, role["Vertretung"], TOM, "Tom Muster").json()
    assert [p["name"] for p in item["people"]] == ["Ina Beispiel", "Tom Muster"]
    tom = item["people"][1]["id"]
    # Rolle ändern auf eine, die Tom schon hat, geht nicht; auf eine neue schon
    changed = editor.put(
        f"{BASE}/subjects/{drive_id}/people/{tom}",
        json={"role_id": role["IT-Betreuung"]},
        headers=HEADERS,
    ).json()
    assert changed["people"][1]["role"] == "IT-Betreuung"
    # Fremde Zuständigkeit über einen anderen Gegenstand: nicht gefunden
    other = drive(editor, "Transfer")
    assert (
        editor.delete(f"{BASE}/subjects/{other}/people/{tom}", headers=HEADERS).status_code == 404
    )
    after = editor.delete(f"{BASE}/subjects/{drive_id}/people/{tom}", headers=HEADERS).json()
    assert len(after["people"]) == 1
    updated = editor.put(
        f"{BASE}/subjects/{drive_id}/drive",
        json={"name": "Planung", "path": r"\\nas-b\Planung", "note": "nur Planer"},
        headers=HEADERS,
    ).json()
    assert updated["title"] == "Planung" and updated["detail"] == r"\\nas-b\Planung"
    deleted = editor.delete(f"{BASE}/subjects/{drive_id}", headers=HEADERS)
    assert deleted.status_code == 200 and deleted.json() == {"title": "Planung"}
    assert editor.get(f"{BASE}/subjects/{drive_id}").status_code == 404
    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.module == "zustaendigkeiten")))
    assert {"zustaendigkeiten.laufwerk_angelegt", "zustaendigkeiten.person_eingetragen"} <= actions
    assert "zustaendigkeiten.laufwerk_geloescht" in actions


def test_software_subject(db: Session) -> None:
    manager = software_manager()
    subject = software(manager)
    role = roles(manager)
    item = manager.get(f"{BASE}/subjects/{subject}").json()
    assert item["kind"] == "software" and item["hints"] == ["fehlt: verantwortlich"]
    # Software löscht man nicht hier
    assert manager.delete(f"{BASE}/subjects/{subject}", headers=HEADERS).status_code == 422
    assert (
        inventory_editor().delete(f"{BASE}/subjects/{subject}", headers=HEADERS).status_code == 422
    )
    add(manager, subject, role["verantwortlich"])
    # Eintrag aus der Liste erscheint auf der Seite der Software und umgekehrt
    software_id = int(item["link"].rsplit("/", 1)[1])
    page = manager.get(f"/api/software/{software_id}").json()
    assert [c["name"] for c in page["contacts"]] == ["Ina Beispiel"]
    assert page["contacts"][0]["role"] == "verantwortlich"


def test_external_people(db: Session) -> None:
    manager = software_manager()
    subject = software(manager)
    partner = BudgetPartner(name="Firma A GmbH")
    db.add(partner)
    db.flush()
    contact = BudgetContact(partner_id=partner.id, name="Support Firma A")
    db.add(contact)
    db.commit()
    role = roles(manager)
    found = manager.get(f"{BASE}/choices/contacts?q=firma").json()
    assert [c["name"] for c in found] == ["Support Firma A"]
    body = {"role_id": role["verantwortlich"], "kind": "extern", "budget_contact_id": contact.id}
    response = manager.post(f"{BASE}/subjects/{subject}/people", json=body, headers=HEADERS)
    assert response.status_code == 422
    body["role_id"] = role["Hersteller-Support"]
    item = manager.post(f"{BASE}/subjects/{subject}/people", json=body, headers=HEADERS).json()
    assert item["people"][0]["partner_name"] == "Firma A GmbH"
    # Im IT-Budget lässt sich der Kontakt nicht löschen, solange er hier steht
    budget = client("Budget.Reader", "Budget.Editor", oid="00000000-0000-0000-0000-0000000000c5")
    response = budget.delete(f"/api/budget/contacts/{contact.id}", headers=HEADERS)
    assert response.status_code == 409
    assert "Zuständigkeit" in response.json()["detail"]


def test_roles(db: Session) -> None:
    editor = inventory_editor()
    listed = editor.get(f"{BASE}/roles").json()
    assert {role["name"] for role in listed} >= DEFAULT_ROLES
    bad = editor.post(
        f"{BASE}/roles",
        json={"name": "Neu", "for_drive": False, "required_drive": True},
        headers=HEADERS,
    )
    assert bad.status_code == 422
    assert (
        editor.post(f"{BASE}/roles", json={"name": "vertretung"}, headers=HEADERS).status_code
        == 409
    )
    created = editor.post(
        f"{BASE}/roles", json={"name": "Datenschutz", "description": "prüft"}, headers=HEADERS
    ).json()
    role = {r["name"]: r for r in created}
    new_id = role["Datenschutz"]["id"]
    drive_id = drive(editor)
    add(editor, drive_id, new_id)
    # Vergebene Rolle: nicht löschen und nicht den Laufwerken entziehen
    assert editor.delete(f"{BASE}/roles/{new_id}", headers=HEADERS).status_code == 409
    response = editor.put(
        f"{BASE}/roles/{new_id}",
        json={"name": "Datenschutz", "for_drive": False},
        headers=HEADERS,
    )
    assert response.status_code == 422
    # Nicht mehr anbieten: bleibt stehen, neu eintragen geht nicht
    editor.put(
        f"{BASE}/roles/{new_id}", json={"name": "Datenschutz", "offered": False}, headers=HEADERS
    )
    assert add(editor, drive_id, new_id, TOM, "Tom Muster").status_code == 422
    # Zusammenlegen: Einträge wandern, Doppelte fallen weg
    add(editor, drive_id, role["Vertretung"]["id"])
    merged = editor.post(
        f"{BASE}/roles/{new_id}/merge",
        json={"target_id": role["Vertretung"]["id"]},
        headers=HEADERS,
    ).json()
    assert "Datenschutz" not in {r["name"] for r in merged}
    people = editor.get(f"{BASE}/subjects/{drive_id}").json()["people"]
    assert [(p["name"], p["role"]) for p in people] == [("Ina Beispiel", "Vertretung")]
    # Reihenfolge
    ids = [r["id"] for r in merged]
    reordered = editor.put(
        f"{BASE}/roles-order", json={"ids": list(reversed(ids))}, headers=HEADERS
    ).json()
    assert [r["id"] for r in reordered] == list(reversed(ids))
    assert (
        editor.put(f"{BASE}/roles-order", json={"ids": ids[:1]}, headers=HEADERS).status_code == 422
    )
    editor.put(f"{BASE}/roles-order", json={"ids": ids}, headers=HEADERS)


def test_bulk(db: Session) -> None:
    editor = inventory_editor()
    manager = software_manager()
    drives = [drive(editor, f"Laufwerk {n}") for n in range(3)]
    soft = software(manager)
    role = roles(editor)
    ina = {"oid": INA, "name": "Ina Beispiel"}
    tom = {"oid": TOM, "name": "Tom Muster"}
    body: dict[str, Any] = {
        "ids": [*drives, soft],
        "action": "hinzufuegen",
        "role_id": role["gibt Zugriffe frei"],
        "person": ina,
    }
    preview = editor.post(f"{BASE}/bulk/preview", json=body, headers=HEADERS).json()
    assert preview["affected"] == 3
    reasons = {g["reason"] for g in preview["groups"] if g["kind"] == "nicht_moeglich"}
    assert reasons == {"keine Berechtigung für Software"}
    result = editor.post(f"{BASE}/bulk/apply", json=body, headers=HEADERS).json()
    assert result["affected"] == 3 and result["skipped"] == 1
    again = editor.post(f"{BASE}/bulk/preview", json=body, headers=HEADERS).json()
    assert again["affected"] == 0
    # Ersetzen behält die Rolle
    swap = {"ids": drives, "action": "ersetzen", "person": ina, "new_person": tom}
    assert editor.post(f"{BASE}/bulk/apply", json=swap, headers=HEADERS).json()["affected"] == 3
    people = editor.get(f"{BASE}/subjects/{drives[0]}").json()["people"]
    assert [(p["name"], p["role"]) for p in people] == [("Tom Muster", "gibt Zugriffe frei")]
    remove = {"ids": drives[:1], "action": "entfernen", "person": tom}
    assert editor.post(f"{BASE}/bulk/apply", json=remove, headers=HEADERS).json()["affected"] == 1
    # Löschen: nur Laufwerke
    gone = {"ids": [drives[2], soft], "action": "loeschen"}
    preview = manager.post(f"{BASE}/bulk/preview", json=gone, headers=HEADERS).json()
    reasons = {g["reason"] for g in preview["groups"] if g["kind"] == "nicht_moeglich"}
    assert reasons == {"keine Berechtigung für Laufwerk", "Software löschst du unter Software"}
    assert editor.post(f"{BASE}/bulk/apply", json=gone, headers=HEADERS).json()["affected"] == 1
    assert editor.get(f"{BASE}/subjects/{drives[2]}").status_code == 404
    missing = {"ids": [drives[2]], "action": "loeschen"}
    assert editor.post(f"{BASE}/bulk/preview", json=missing, headers=HEADERS).status_code == 422


def test_export(db: Session) -> None:
    editor = inventory_editor()
    drive_id = drive(editor)
    add(editor, drive_id, roles(editor)["gibt Zugriffe frei"])
    response = editor.post(f"{BASE}/export", json={"ids": [drive_id]}, headers=HEADERS)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument"
    )
    assert db.scalar(select(AuditLog.id).where(AuditLog.action == "zustaendigkeiten.exportiert"))


def test_attacks_from_review(db: Session) -> None:
    """Angriffstests aus der Nachprüfung (docs/security/asvs-l2.md, P89 bis P95)."""
    editor = inventory_editor()
    drive_id = drive(editor)
    role = roles(editor)
    # P89: frühere (inaktive) Ansprechpartner aus dem IT-Budget lassen sich nicht eintragen
    partner = BudgetPartner(name="Firma Z GmbH")
    db.add(partner)
    db.flush()
    old = BudgetContact(partner_id=partner.id, name="Früher Z", active=False)
    db.add(old)
    db.commit()
    extern = editor.post(
        f"{BASE}/roles",
        json={"name": "Externe Laufwerke", "for_software": False, "allow_external": True},
        headers=HEADERS,
    ).json()
    extern_id = next(r["id"] for r in extern if r["name"] == "Externe Laufwerke")
    response = editor.post(
        f"{BASE}/subjects/{drive_id}/people",
        json={"role_id": extern_id, "kind": "extern", "budget_contact_id": old.id},
        headers=HEADERS,
    )
    assert response.status_code == 422
    # P91: sehr große Kennungen in Listen ergeben 422 statt 500
    big: list[tuple[str, dict[str, Any]]] = [
        ("/export", {"ids": [9_223_372_036_854_775_808]}),
        ("/bulk/preview", {"ids": [2_147_483_648], "action": "loeschen"}),
    ]
    for path, payload in big:
        assert editor.post(f"{BASE}{path}", json=payload, headers=HEADERS).status_code == 422
    # P92: Zeilentrenner, C1-Steuerzeichen, Schreibrichtung und Nullbreite werden abgelehnt
    for name in ("x\u2028y", "x\u0085y", "x\u009b31m", "PR \u202eexe.fdp", "\u200b"):
        for body in ({"name": name}, {"name": "Gut", "path": name}):
            response = editor.post(f"{BASE}/drives", json=body, headers=HEADERS)
            assert response.status_code == 422, (repr(name), body)
        response = editor.post(f"{BASE}/roles", json={"name": name}, headers=HEADERS)
        assert response.status_code == 422, repr(name)
        response = add(editor, drive_id, role["Vertretung"], TOM, name)
        assert response.status_code == 422, repr(name)
    # P96: Platzhalter in der Kontaktsuche gelten als Text
    assert editor.get(f"{BASE}/choices/contacts?q=%25%25").json() == []


def test_parallel_requests_stay_within_limits(db: Session) -> None:
    """P90 und P94: Höchstzahl und Doppelte auch bei gleichzeitigen Anfragen, nie 500."""
    from concurrent.futures import ThreadPoolExecutor

    from werkbank.modules.responsibilities.service import PEOPLE_MAX

    editor = inventory_editor()
    drive_id = drive(editor)
    role_id = roles(editor)["Vertretung"]

    def post(index: int) -> int:
        oid = f"test:parallel-{index}"
        code: int = add(editor, drive_id, role_id, oid, f"Person {index}").status_code
        return code

    with ThreadPoolExecutor(max_workers=12) as pool:
        codes = list(pool.map(post, range(PEOPLE_MAX + 12)))
    assert 500 not in codes
    assert codes.count(201) == PEOPLE_MAX
    assert len(editor.get(f"{BASE}/subjects/{drive_id}").json()["people"]) == PEOPLE_MAX

    other = drive(editor, "Parallel doppelt")
    with ThreadPoolExecutor(max_workers=10) as pool:
        codes = list(pool.map(lambda _: add(editor, other, role_id, INA).status_code, range(15)))
    assert 500 not in codes
    assert codes.count(201) == 1


TEAM_NEUBAU = "10000000-0000-4000-8000-000000000001"
TEAM_EMPFANG = "10000000-0000-4000-8000-000000000002"


@pytest.fixture
def teams_clean(db: Session) -> Iterator[None]:
    from werkbank.modules.responsibilities.models import Team

    db.execute(delete(Team))
    db.commit()
    yield
    db.execute(delete(Team))
    db.commit()


def test_teams_from_entra(db: Session, teams_clean: None) -> None:
    """Teams eintragen (nachgestellte Teams der Testumgebung), Besitzer, Hinweise, Rechte."""
    editor = inventory_editor()
    manager = software_manager()
    assert manager.get(f"{BASE}/choices/teams?q=team").status_code == 403
    hits = editor.get(f"{BASE}/choices/teams?q=team").json()
    assert {hit["name"] for hit in hits} >= {"Team Projekt Neubau", "Team Empfang"}
    assert all(hit["taken"] is False for hit in hits)
    created = editor.post(f"{BASE}/teams", json={"group_oid": TEAM_NEUBAU}, headers=HEADERS)
    assert created.status_code == 201, created.text
    team = created.json()
    assert team["kind"] == "team" and team["title"] == "Team Projekt Neubau"
    assert [o["name"] for o in team["owners"]] == ["Ina Beispiel", "Max Kurz"]
    assert team["hints"] == [] and team["team"]["synced_at"]
    again = editor.post(f"{BASE}/teams", json={"group_oid": TEAM_NEUBAU}, headers=HEADERS)
    assert again.status_code == 409
    unknown = "10000000-0000-4000-8000-0000000000ff"
    assert (
        editor.post(f"{BASE}/teams", json={"group_oid": unknown}, headers=HEADERS).status_code
        == 422
    )
    assert (
        editor.post(f"{BASE}/teams", json={"group_oid": "kein-oid"}, headers=HEADERS).status_code
        == 422
    )
    assert (
        manager.post(f"{BASE}/teams", json={"group_oid": TEAM_EMPFANG}, headers=HEADERS).status_code
        == 403
    )
    empfang = editor.post(f"{BASE}/teams", json={"group_oid": TEAM_EMPFANG}, headers=HEADERS)
    assert empfang.json()["hints"] == ["kein aktiver Besitzer"]
    assert empfang.json()["owners"][0]["enabled"] is False
    # Rollen: nur solche für Teams
    role = roles(editor)
    assert add(editor, team["id"], role["gibt Zugriffe frei"]).status_code == 422
    assert add(editor, team["id"], role["verantwortlich"]).status_code == 201
    assert add(manager, team["id"], role["Vertretung"]).status_code == 403
    # Abgleich auf Knopfdruck
    refreshed = editor.post(f"{BASE}/subjects/{team['id']}/team/refresh", headers=HEADERS)
    assert refreshed.status_code == 200
    assert len(refreshed.json()["owners"]) == 2
    listing = editor.get(BASE).json()
    assert listing["can_add_teams"] is True
    assert {i["title"] for i in listing["items"] if i["kind"] == "team"} == {
        "Team Projekt Neubau",
        "Team Empfang",
    }
    hits = editor.get(f"{BASE}/choices/teams?q=neubau").json()
    assert hits[0]["taken"] is True
    # Austragen (in Entra ändert sich nichts) und Mehrfach löschen
    removed = editor.delete(f"{BASE}/subjects/{team['id']}", headers=HEADERS)
    assert removed.json() == {"title": "Team Projekt Neubau"}
    gone = {"ids": [empfang.json()["id"]], "action": "loeschen"}
    assert editor.post(f"{BASE}/bulk/apply", json=gone, headers=HEADERS).json()["affected"] == 1
    assert [i for i in editor.get(BASE).json()["items"] if i["kind"] == "team"] == []
    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.module == "zustaendigkeiten")))
    assert {"zustaendigkeiten.team_eingetragen", "zustaendigkeiten.team_ausgetragen"} <= actions


def test_team_sync_marks_gone_and_errors(db: Session, teams_clean: None) -> None:
    from werkbank.modules.responsibilities.models import Team, TeamOwner
    from werkbank.modules.responsibilities.teams import (
        Owner,
        TeamInfo,
        TeamsError,
        refresh_team,
    )

    class Directory:
        def __init__(self) -> None:
            self.info: TeamInfo | None = TeamInfo(TEAM_NEUBAU, "Neubau", "", True)
            self.fail = False

        def search(self, query: str) -> list[TeamInfo]:
            return []

        def team(self, oid: str) -> TeamInfo | None:
            if self.fail:
                raise TeamsError("nicht erreichbar")
            return self.info

        def owners(self, oid: str) -> list[Owner]:
            return [Owner("20000000-0000-4000-8000-000000000001", "Max Kurz", True)]

    team = Team(group_oid=TEAM_NEUBAU, name="Alt")
    db.add(team)
    db.flush()
    directory = Directory()
    refresh_team(db, team, directory)
    assert team.name == "Neubau" and team.sync_error == "" and not team.gone
    # Fehler: Besitzer vom letzten Mal bleiben stehen
    directory.fail = True
    refresh_team(db, team, directory)
    db.flush()
    assert team.sync_error == "nicht erreichbar"
    assert db.scalar(select(TeamOwner.name).where(TeamOwner.team_id == team.id)) == "Max Kurz"
    # Gelöscht in Entra
    directory.fail = False
    directory.info = None
    refresh_team(db, team, directory)
    db.flush()
    assert team.gone is True
    assert db.scalar(select(TeamOwner.oid).where(TeamOwner.team_id == team.id)) is None
    db.commit()


def test_team_attacks_from_review(db: Session, teams_clean: None) -> None:
    """Angriffstests der Nachprüfung zu Teams (docs/security/asvs-l2.md, P100 bis P105)."""
    from concurrent.futures import ThreadPoolExecutor

    editor = inventory_editor()
    manager = software_manager()
    reader = client("Bestand.Reader", oid="00000000-0000-0000-0000-0000000000c6")
    team = editor.post(f"{BASE}/teams", json={"group_oid": TEAM_NEUBAU}, headers=HEADERS).json()
    drive_id = drive(editor)
    # P100: gleichzeitiger Abgleich desselben Teams ohne 500
    with ThreadPoolExecutor(max_workers=8) as pool:
        codes = list(
            pool.map(
                lambda _: (
                    editor.post(
                        f"{BASE}/subjects/{team['id']}/team/refresh", headers=HEADERS
                    ).status_code
                ),
                range(16),
            )
        )
    assert 500 not in codes
    assert len(editor.get(f"{BASE}/subjects/{team['id']}").json()["owners"]) == 2
    # Abgleich nur für Teams und nur mit „IT-Bestand bearbeiten“
    assert (
        editor.post(f"{BASE}/subjects/{drive_id}/team/refresh", headers=HEADERS).status_code == 404
    )
    assert (
        reader.post(f"{BASE}/subjects/{team['id']}/team/refresh", headers=HEADERS).status_code
        == 403
    )
    assert manager.delete(f"{BASE}/subjects/{team['id']}", headers=HEADERS).status_code == 403
    # P101: Zusammenlegen einer Rolle, die an Teams vergeben ist, nur mit Recht für Teams
    created = editor.post(f"{BASE}/roles", json={"name": "Prüfrolle Team"}, headers=HEADERS).json()
    role_id = next(r["id"] for r in created if r["name"] == "Prüfrolle Team")
    assert add(editor, team["id"], role_id).status_code == 201
    vertretung = roles(editor)["Vertretung"]
    merge = {"target_id": vertretung}
    response = manager.post(f"{BASE}/roles/{role_id}/merge", json=merge, headers=HEADERS)
    assert response.status_code == 403 and "Team" in response.json()["detail"]
    assert (
        editor.post(f"{BASE}/roles/{role_id}/merge", json=merge, headers=HEADERS).status_code == 200
    )
    # P105: Steuerzeichen in der Suche
    assert editor.get(f"{BASE}/choices/teams?q=te%00am").status_code == 422
    # P104: Audit nennt die Gruppe
    entry = db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "zustaendigkeiten.team_eingetragen")
        .order_by(AuditLog.id.desc())
    ).first()
    assert entry is not None and (entry.details or {}).get("gruppe") == TEAM_NEUBAU


def test_team_errors_stay_short(db: Session, teams_clean: None) -> None:
    """P102: Fehler aus Graph stehen am Team nur als kurzer Text ohne Interna."""
    from werkbank.modules.m365_config.utcm import UtcmError
    from werkbank.modules.responsibilities.models import Team
    from werkbank.modules.responsibilities.teams import TeamsError, _Guarded, refresh_team

    guarded = _Guarded(lambda: "token", quick=True)

    def failing(_client: object) -> None:
        raise UtcmError("Graph 403 Authorization_RequestDenied request-id abc", status=403)

    try:
        guarded._run(failing)
    except TeamsError as exc:
        assert str(exc) == "Die Werkbank darf die Gruppe in Entra nicht lesen."
    else:
        raise AssertionError("TeamsError erwartet")

    def broken(_client: object) -> None:
        raise ValueError("msal invalid_client secret")

    try:
        guarded._run(broken)
    except TeamsError as exc:
        assert "invalid_client" not in str(exc)

    class Failing:
        def search(self, query: str) -> list[object]:
            return []

        def team(self, oid: str) -> None:
            raise TeamsError("Entra ist nicht erreichbar.")

        def owners(self, oid: str) -> list[object]:
            return []

    team = Team(group_oid=TEAM_NEUBAU, name="Neubau")
    db.add(team)
    db.flush()
    refresh_team(db, team, Failing())  # type: ignore[arg-type]
    assert team.sync_error == "Entra ist nicht erreichbar."
    db.commit()
