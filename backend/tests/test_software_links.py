# ruff: noqa: F811  (Fixtures aus test_tickets)
"""Software: Tickets (Vorschlag, Verknüpfen), Doku-Verweise, Projekte und Abschluss-Vorschläge."""

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from tests.test_budget import HEADERS
from tests.test_tickets import areas, client_for, db, new_ticket  # noqa: F401
from werkbank.modules.doku.refs import Rights, resolve
from werkbank.modules.projects.models import Project
from werkbank.modules.software.models import Software, SoftwareComponent

SW = "/api/software"
MANAGER = ["Tickets.Nutzer", "Software.Reader", "Software.Manager"]


@pytest.fixture(autouse=True)
def tidy(db_session: Session) -> Iterator[None]:
    """Nach jedem Test: Tickets und Bereiche weg, damit andere Tests sie nicht sehen."""
    yield
    from werkbank.modules.tickets import models as t

    db_session.rollback()
    clean(db_session)
    for table in (
        t.TicketAchievementEvent,
        t.TicketAchievementProfile,
        t.TicketParticipant,
        t.TicketEntry,
        t.Ticket,
        t.TicketAreaGrant,
        t.TicketArea,
        t.TicketGroupMember,
        t.TicketMembershipCache,
        t.TicketAudit,
        t.TicketRetention,
        t.TicketRetentionRun,
    ):
        db_session.execute(delete(table))
    db_session.commit()


def clean(db: Session) -> None:
    db.execute(delete(Software))
    db.execute(delete(Project).where(Project.name.like("SW-Test%")))
    db.commit()


def software(client: TestClient, **extra: Any) -> dict[str, Any]:
    response = client.post(SW, json={"name": "Zeiterfassung Plus", **extra}, headers=HEADERS)
    assert response.status_code == 201, response.text
    data: dict[str, Any] = response.json()
    return data


def test_ticket_suggestion_link_and_dismiss(db: Session, areas: dict[str, int]) -> None:
    clean(db)
    ina = client_for("Ina Beispiel", MANAGER)
    created = software(ina, keywords=["stempeln"])
    sid = created["id"]
    suite = software(ina, name="Kreativ-Suite", is_package=True)
    part = ina.post(
        f"{SW}/{suite['id']}/components", json={"name": "Layout"}, headers=HEADERS
    ).json()["components"][0]
    ticket = new_ticket(
        ina,
        areas["it"],
        subject="Kann nicht stempeln",
        body="In der Zeiterfassung Plus fehlt meine Lizenz. Layout geht auch nicht.",
    )
    number = ticket["number"]
    data = ina.get(f"{SW}/tickets/{number}").json()
    assert data["can_edit"] is True
    names = {s["name"]: s for s in data["suggestions"]}
    assert set(names) == {"Zeiterfassung Plus", "Kreativ-Suite"}
    assert {r["word"] for r in names["Zeiterfassung Plus"]["reasons"]} == {
        "Zeiterfassung Plus",
        "stempeln",
    }
    assert names["Kreativ-Suite"]["component_id"] == part["id"]

    linked = ina.post(
        f"{SW}/tickets/{number}/links", json={"software_id": sid}, headers=HEADERS
    ).json()
    assert [entry["name"] for entry in linked["linked"]] == ["Zeiterfassung Plus"]
    assert linked["linked"][0]["details"]["quantity"] is None
    assert all(s["software_id"] != sid for s in linked["suggestions"])
    after = ina.post(f"{SW}/tickets/{number}/dismiss/{suite['id']}", headers=HEADERS).json()
    assert after["suggestions"] == []

    # Bei der Software: Ticket aus dem eigenen Bereich einzeln
    listed = ina.get(f"{SW}/{sid}/tickets").json()
    assert [t["number"] for t in listed["items"]] == [number]
    assert ina.get(f"{SW}/{sid}").json()["counts"]["tickets"] == 1

    # Wer das Ticket nur sieht, ohne Software-Rechte: Name ja, Angaben nein
    max_muster = client_for("Max Muster", ["Tickets.Nutzer"])
    seen = max_muster.get(f"{SW}/tickets/{number}").json()
    assert seen["linked"][0]["name"] == "Zeiterfassung Plus"
    assert seen["linked"][0]["details"] is None
    # Wer den Bereich nicht sieht: kein Ticket
    hans = client_for("Hans Haus", ["Tickets.Nutzer"])
    assert hans.get(f"{SW}/tickets/{number}").status_code == 404
    assert (
        hans.post(
            f"{SW}/tickets/{number}/links", json={"software_id": sid}, headers=HEADERS
        ).status_code
        == 404
    )
    # Lösen
    gone = ina.delete(f"{SW}/tickets/{number}/links/{sid}", headers=HEADERS).json()
    assert gone["linked"] == []


def test_retired_software_is_not_suggested(db: Session, areas: dict[str, int]) -> None:
    clean(db)
    ina = client_for("Ina Beispiel", MANAGER)
    sid = software(ina)["id"]
    assert ina.post(f"{SW}/{sid}/retire", json={}, headers=HEADERS).status_code == 200
    again = ina.post(f"{SW}/{sid}/retire", json={}, headers=HEADERS)
    assert again.status_code == 409
    ticket = new_ticket(ina, areas["it"], subject="Zeiterfassung Plus kaputt")
    assert ina.get(f"{SW}/tickets/{ticket['number']}").json()["suggestions"] == []
    back = ina.post(f"{SW}/{sid}/reactivate", headers=HEADERS).json()
    assert back["status"] == "betrieb"


def test_doku_refs_show_name_without_rights(db: Session, areas: dict[str, int]) -> None:
    clean(db)
    ina = client_for("Ina Beispiel", MANAGER)
    suite = software(ina, name="Kreativ-Suite", is_package=True)
    part = ina.post(
        f"{SW}/{suite['id']}/components", json={"name": "Layout"}, headers=HEADERS
    ).json()["components"][0]

    class FakeUser:
        roles: tuple[str, ...] = ()

        def has_any_role(self, *roles: str) -> bool:
            return False

    rights = Rights(user=FakeUser(), oid="", db=db, settings=None)  # type: ignore[arg-type]
    found = resolve(rights, [("software", str(suite["id"])), ("bestandteil", str(part["id"]))])
    assert [(f.title, f.href, f.status) for f in found] == [
        ("Kreativ-Suite", "", ""),
        ("Kreativ-Suite: Layout", "", ""),
    ]
    # Entfernen ohne Doku-Verweis löscht den Bestandteil ganz
    ina.delete(f"{SW}/{suite['id']}/components/{part['id']}", headers=HEADERS)
    assert db.scalar(select(SoftwareComponent).where(SoftwareComponent.id == part["id"])) is None


def project(client: TestClient, name: str, modules: list[str]) -> int:
    created = client.post(
        "/api/projects", json={"name": name, "status": "aktiv"}, headers=HEADERS
    ).json()
    pid: int = created["id"]
    response = client.put(
        f"/api/projects/{pid}/team",
        json={"members_only": False, "modules": modules, "members": []},
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text
    return pid


def test_projects_and_completion_proposals(db: Session, areas: dict[str, int]) -> None:
    clean(db)
    roles = [*MANAGER, "Projekte.Editor", "Projekte.Reader"]
    ina = client_for("Ina Beispiel", roles)
    old = software(ina, name="Zeiterfassung Plus")["id"]
    new = software(ina, name="Zeiterfassung Neo", status="einfuehrung")["id"]
    off = project(ina, "SW-Test ohne Modul", ["budget"])
    assert ina.get(f"{SW}/projects/{off}").status_code == 404
    pid = project(ina, "SW-Test Neue Zeiterfassung", ["software"])
    ina.post(
        f"{SW}/projects/{pid}/links",
        json={"software_id": new, "kind": "einfuehrung"},
        headers=HEADERS,
    )
    module = ina.post(
        f"{SW}/projects/{pid}/links",
        json={"software_id": old, "kind": "abloesung", "replaced_by_id": new},
        headers=HEADERS,
    ).json()
    kinds = {i["name"]: (i["kind"], i["replaced_by"]) for i in module["items"]}
    assert kinds["Zeiterfassung Plus"] == ("abloesung", {"id": new, "name": "Zeiterfassung Neo"})
    assert [p["name"] for p in ina.get(f"{SW}/{old}/projects").json()] == [
        "SW-Test Neue Zeiterfassung"
    ]

    proposals = ina.get(f"{SW}/projects/{pid}/proposals").json()
    actions = {p["name"]: p["action"] for p in proposals["items"]}
    assert actions == {"Zeiterfassung Neo": "in_betrieb", "Zeiterfassung Plus": "ausser_betrieb"}
    assert proposals["can_apply"] is True

    # Aufgabe für „Software verwalten“, sobald das Projekt abgeschlossen ist
    db.execute(update(Project).where(Project.id == pid).values(status="abgeschlossen"))
    db.commit()
    tasks = ina.get("/api/tasks").json()["tasks"]
    assert any("Neue Zeiterfassung" in t["title"] for t in tasks)

    ids = [p["link_id"] for p in proposals["items"]]
    done = ina.post(f"{SW}/projects/{pid}/proposals", json={"accept": ids}, headers=HEADERS).json()
    assert done["items"] == []
    assert ina.get(f"{SW}/{new}").json()["status"] == "betrieb"
    retired = ina.get(f"{SW}/{old}").json()
    assert retired["status"] == "ausser_betrieb"
    assert retired["replaced_by"] == {"id": new, "name": "Zeiterfassung Neo"}
    tasks = ina.get("/api/tasks").json()["tasks"]
    assert not any("Neue Zeiterfassung" in t["title"] for t in tasks)

    # Ohne „Software verwalten“ nur ansehen
    reader = client_for("Max Muster", ["Projekte.Reader", "Tickets.Nutzer"])
    seen = reader.get(f"{SW}/projects/{pid}").json()
    assert seen["can_edit"] is False and seen["items"][0]["details"] is None
    assert (
        reader.post(
            f"{SW}/projects/{pid}/proposals", json={"accept": []}, headers=HEADERS
        ).status_code
        == 403
    )
