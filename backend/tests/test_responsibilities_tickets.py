# ruff: noqa: F811  (Fixtures aus test_tickets)
"""Zuständigkeiten an Tickets: Vorschlag aus Name und Pfad, Verknüpfen, „Passt nicht“, Rechte."""

from collections.abc import Iterator

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_budget import HEADERS
from tests.test_tickets import areas, client_for, db, new_ticket  # noqa: F401
from werkbank.core.models import AuditLog
from werkbank.modules.responsibilities.models import Drive, Team

BASE = "/api/responsibilities"
IT_EDITOR = ["Tickets.Nutzer", "Bestand.Reader", "Bestand.Editor"]


@pytest.fixture(autouse=True)
def tidy(db_session: Session) -> Iterator[None]:
    """Nach jedem Test: Tickets, Bereiche, Laufwerke und Teams weg."""
    yield
    from werkbank.modules.tickets import models as t

    db_session.rollback()
    db_session.execute(delete(Drive))
    db_session.execute(delete(Team))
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


def test_suggest_link_dismiss_and_rights(db: Session, areas: dict[str, int]) -> None:
    db.execute(delete(Drive))
    db.execute(delete(Team))
    db.commit()
    ina = client_for("Ina Beispiel", IT_EDITOR)
    planung = ina.post(
        f"{BASE}/drives", json={"name": "Planung Neubau", "path": r"\\nas-a\Planung"}
    ).json()
    ablage = ina.post(f"{BASE}/drives", json={"name": "Ablage", "path": ""}).json()
    kurz = ina.post(f"{BASE}/drives", json={"name": "Bau"}).json()
    team = ina.post(
        f"{BASE}/teams", json={"group_oid": "10000000-0000-4000-8000-000000000001"}
    ).json()
    ticket = new_ticket(
        ina,
        areas["it"],
        subject="Zugriff auf Ordner für neue Kollegin",
        body="Sie braucht das Team Projekt Neubau und den Ordner nas-a\\Planung\\Pläne. "
        "Die Ablage-Struktur kennt sie schon. Bau läuft.",
    )
    number = ticket["number"]
    data = ina.get(f"{BASE}/tickets/{number}").json()
    assert data["can_edit"] is True
    titles = [s["title"] for s in data["suggestions"]]
    # Pfad zuerst; „Ablage“ als ganzes Wort, „Bau“ zu kurz
    assert titles[0] == "Planung Neubau"
    assert set(titles) == {"Planung Neubau", "Team Projekt Neubau", "Ablage"}
    assert {r["kind"] for r in data["suggestions"][0]["reasons"]} == {"pfad"}
    assert kurz["id"] not in {s["subject_id"] for s in data["suggestions"]}

    linked = ina.post(
        f"{BASE}/tickets/{number}/links", json={"subject_id": team["id"]}, headers=HEADERS
    ).json()
    assert [entry["title"] for entry in linked["linked"]] == ["Team Projekt Neubau"]
    assert {o["name"] for o in linked["linked"][0]["owners"]} == {"Max Kurz", "Ina Beispiel"}
    assert team["id"] not in {s["subject_id"] for s in linked["suggestions"]}
    again = ina.post(
        f"{BASE}/tickets/{number}/links", json={"subject_id": team["id"]}, headers=HEADERS
    )
    assert again.status_code == 409
    dismissed = ina.post(f"{BASE}/tickets/{number}/dismiss/{ablage['id']}", headers=HEADERS).json()
    assert ablage["id"] not in {s["subject_id"] for s in dismissed["suggestions"]}

    # Beim Gegenstand: Tickets aus den eigenen Bereichen
    tickets = ina.get(f"{BASE}/subjects/{team['id']}/tickets").json()
    assert [t["number"] for t in tickets["items"]] == [number]

    unlinked = ina.delete(f"{BASE}/tickets/{number}/links/{team['id']}", headers=HEADERS)
    assert unlinked.status_code == 200 and unlinked.json()["linked"] == []
    assert (
        ina.delete(f"{BASE}/tickets/{number}/links/{team['id']}", headers=HEADERS).status_code
        == 404
    )
    # Ohne IT-Rechte: 403, auch wenn das Ticket sichtbar ist (gleiche Person, Rollen ohne IT;
    # setzt die Rollen von Ina zurück, deshalb am Ende)
    plain = client_for("Ina Beispiel", ["Tickets.Nutzer"])
    assert plain.get(f"{BASE}/tickets/{number}").status_code == 403
    # Lesen ohne Ticket-Recht im Bereich: 404
    other = client_for("Otto Anders", ["Tickets.Nutzer", "Bestand.Reader"])
    assert other.get(f"{BASE}/tickets/{number}").status_code == 404
    assert other.get(f"{BASE}/subjects/{team['id']}/tickets").json()["items"] == []
    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.module == "zustaendigkeiten")))
    assert {"zustaendigkeiten.ticket_verknuepft", "zustaendigkeiten.ticket_geloest"} <= actions
    assert planung["id"]


def test_software_is_linked_elsewhere(db: Session, areas: dict[str, int]) -> None:
    ina = client_for("Ina Beispiel", [*IT_EDITOR, "Software.Reader", "Software.Manager"])
    created = ina.post("/api/software", json={"name": "Zeiterfassung Plus", "kind": "cloud"})
    software_id = created.json()["id"]
    subject = next(
        item["id"]
        for item in ina.get(BASE).json()["items"]
        if item["link"] == f"/bestand/software/{software_id}"
    )
    ticket = new_ticket(ina, areas["it"])
    response = ina.post(
        f"{BASE}/tickets/{ticket['number']}/links", json={"subject_id": subject}, headers=HEADERS
    )
    assert response.status_code == 422
    from werkbank.modules.software.models import Software

    db.execute(delete(Software))
    db.commit()


def test_anonymize_clears_who_linked(db: Session, areas: dict[str, int]) -> None:
    from tests.test_tickets import FILES_DIR
    from werkbank.core.sessions import now_utc
    from werkbank.modules.responsibilities.models import TicketLink
    from werkbank.modules.tickets.models import Ticket
    from werkbank.modules.tickets.retention import anonymize

    ina = client_for("Ina Beispiel", IT_EDITOR)
    drive = ina.post(f"{BASE}/drives", json={"name": "Ablage"}).json()
    number = new_ticket(ina, areas["it"])["number"]
    ina.post(f"{BASE}/tickets/{number}/links", json={"subject_id": drive["id"]}, headers=HEADERS)
    ticket = db.scalars(select(Ticket).where(Ticket.number == number)).one()
    assert db.scalar(select(TicketLink.created_by_name)) == "Ina Beispiel"
    anonymize(db, FILES_DIR, ticket, now_utc())
    db.commit()
    assert db.scalars(select(TicketLink.created_by_name)).all() == [""]
    # Anonymisierte Tickets lassen sich nicht mehr verknüpfen
    assert ina.get(f"{BASE}/tickets/{number}").json()["can_edit"] is False
    again = ina.post(f"{BASE}/tickets/{number}/dismiss/{drive['id']}", headers=HEADERS)
    assert again.status_code == 409


def test_suggestion_edges_and_limits(db: Session, areas: dict[str, int]) -> None:
    """Pfad nur als echter Pfad und nicht mitten im Wort; ausgeblendete Teams; strenge IDs."""
    from werkbank.modules.responsibilities import api as zk_api
    from werkbank.modules.responsibilities.models import Subject, Team

    ina = client_for("Ina Beispiel", IT_EDITOR)
    kurz = ina.post(f"{BASE}/drives", json={"name": "Pfadtest", "path": "tung"}).json()
    mitte = ina.post(f"{BASE}/drives", json={"name": "Mitte", "path": r"\\nas-a\lan"}).json()
    echt = ina.post(f"{BASE}/drives", json={"name": "Echt", "path": "//nas-a/Planung"}).json()
    team = ina.post(
        f"{BASE}/teams", json={"group_oid": "10000000-0000-4000-8000-000000000002"}
    ).json()
    number = new_ticket(
        ina,
        areas["it"],
        subject="Buchhaltung",
        body=r"Ordner \\nas-a\planung fehlt, nicht nas-a\lang.",
    )["number"]
    data = ina.get(f"{BASE}/tickets/{number}").json()
    ids = {s["subject_id"] for s in data["suggestions"]}
    assert echt["id"] in ids
    assert kurz["id"] not in ids and mitte["id"] not in ids
    assert (
        ina.post(
            f"{BASE}/tickets/{number}/links", json={"subject_id": True}, headers=HEADERS
        ).status_code
        == 422
    )
    assert (
        ina.post(
            f"{BASE}/tickets/{number}/links", json={"subject_id": str(echt["id"])}, headers=HEADERS
        ).status_code
        == 422
    )
    # Ausgeblendetes Team: nicht verknüpfbar
    team_id = db.scalar(select(Subject.team_id).where(Subject.id == team["id"]))
    db.get(Team, team_id).gone = True  # type: ignore[union-attr]
    db.commit()
    gone = ina.post(
        f"{BASE}/tickets/{number}/links", json={"subject_id": team["id"]}, headers=HEADERS
    )
    assert gone.status_code == 422
    # „Passt nicht“ im Audit-Log
    ina.post(f"{BASE}/tickets/{number}/dismiss/{echt['id']}", headers=HEADERS)
    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.module == "zustaendigkeiten")))
    assert "zustaendigkeiten.ticket_vorschlag_abgelehnt" in actions
    # Höchstzahl Laufwerke
    original = zk_api.ENTRIES_MAX
    zk_api.ENTRIES_MAX = 3
    try:
        full = ina.post(f"{BASE}/drives", json={"name": "Zu viel"})
        assert full.status_code == 422
    finally:
        zk_api.ENTRIES_MAX = original
