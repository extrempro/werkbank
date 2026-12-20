"""Rückmeldungen: senden, eigene sehen, Admins lesen und antworten, Glocke, Aufräumen."""

import base64
import threading
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS
from tests.test_m365_api import client_for
from werkbank.config import Settings
from werkbank.core.models import AuditLog
from werkbank.modules.feedback.api import PER_HOUR, image_type, purge_feedback
from werkbank.modules.feedback.models import FeedbackEntry
from werkbank.modules.feedback.notifications import feedback_notifications

BASE = "/api/feedback"
PNG = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 40).decode()


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    db_session.execute(delete(FeedbackEntry))
    db_session.commit()
    yield db_session
    db_session.rollback()
    db_session.execute(delete(FeedbackEntry))
    db_session.commit()


def test_image_type_by_content() -> None:
    assert image_type(b"\x89PNG\r\n\x1a\nxx") == "image/png"
    assert image_type(b"\xff\xd8\xff\xe0xx") == "image/jpeg"
    assert image_type(b"RIFF\x00\x00\x00\x00WEBPVP8 ") == "image/webp"
    assert image_type(b"<svg xmlns=") is None


@pytest.mark.db
def test_send_and_read_own_feedback(db: Session) -> None:
    person = client_for(["Bestand.Reader"], "rm-person")
    other = client_for(["Bestand.Reader"], "rm-andere")
    body = {
        "kind": "fehler",
        "text": "Beim Abschließen kommt ein Fehler.\nZweite Zeile.",
        "page": "/bestand/ausgaben/3",
        "technical": {
            "version": "0.151.0",
            "window": "1280 \u00d7 800",
            "browser_errors": ["TypeError: x is undefined\nzweite"] * 8,
        },
        "screenshot": PNG,
    }
    created = person.post(BASE, json=body, headers={**HEADERS, "User-Agent": "Test\nBrowser"})
    assert created.status_code == 200, created.text
    entry = created.json()
    assert entry["number"].startswith("RM-") and entry["status"] == "neu"
    # Die Person sieht keine technischen Angaben und kein Bild
    assert entry["technical"] == {} and entry["has_screenshot"] is False
    stored = db.get(FeedbackEntry, entry["id"])
    assert stored is not None and stored.screenshot_type == "image/png"
    assert stored.technical["version"] == "0.151.0"
    assert stored.technical["window"] == "1280 \u00d7 800"
    assert stored.technical["browser"] == "Test Browser"
    assert len(stored.technical["browser_errors"]) == 5
    assert all("\n" not in line for line in stored.technical["browser_errors"])

    mine = person.get(f"{BASE}/mine").json()
    assert [row["id"] for row in mine] == [entry["id"]]
    assert other.get(f"{BASE}/mine").json() == []
    assert other.get(f"{BASE}/{entry['id']}").status_code == 404
    assert person.get(f"{BASE}/{entry['id']}/screenshot").status_code == 403
    assert person.get(BASE).status_code == 403


@pytest.mark.db
def test_validation_and_limits(db: Session) -> None:
    person = client_for(["Bestand.Reader"], "rm-pruefen")
    short = person.post(BASE, json={"kind": "idee", "text": "ok"}, headers=HEADERS)
    assert short.status_code == 422
    foreign = person.post(
        BASE, json={"kind": "idee", "text": "Eine Idee", "page": "//example.com"}, headers=HEADERS
    )
    assert foreign.status_code == 422
    svg = base64.b64encode(b"<svg onload=alert(1)>").decode()
    bad = person.post(
        BASE, json={"kind": "fehler", "text": "Fehler mit Bild", "screenshot": svg}, headers=HEADERS
    )
    assert bad.status_code == 422
    idea_image = person.post(
        BASE, json={"kind": "idee", "text": "Idee mit Bild", "screenshot": PNG}, headers=HEADERS
    )
    assert idea_image.status_code == 422
    for index in range(PER_HOUR):
        ok = person.post(BASE, json={"kind": "idee", "text": f"Idee {index}"}, headers=HEADERS)
        assert ok.status_code == 200
    again = person.post(BASE, json={"kind": "idee", "text": "Noch eine"}, headers=HEADERS)
    assert again.status_code == 429


@pytest.mark.db
def test_admin_reads_answers_and_closes(db: Session) -> None:
    person = client_for(["Bestand.Reader"], "rm-melder")
    admin = client_for(["Werkbank.Admin"], "rm-admin")
    entry = person.post(
        BASE,
        json={"kind": "fehler", "text": "Diagramm bleibt leer", "screenshot": PNG},
        headers=HEADERS,
    ).json()
    idea = person.post(BASE, json={"kind": "idee", "text": "Dunkles Logo"}, headers=HEADERS).json()

    listed = admin.get(BASE, params={"state": "fehler"}).json()
    assert [row["id"] for row in listed["entries"]] == [entry["id"]]
    assert listed["open"] == 2
    view = admin.get(f"{BASE}/{entry['id']}").json()
    assert view["has_screenshot"] is True and "browser" in view["technical"]
    shot = admin.get(f"{BASE}/{entry['id']}/screenshot")
    assert shot.headers["content-type"] == "image/png"
    assert shot.headers["x-content-type-options"] == "nosniff"
    assert shot.headers["cache-control"] == "no-store"

    replied = admin.post(
        f"{BASE}/{entry['id']}/replies", json={"text": "Danke, ist behoben."}, headers=HEADERS
    ).json()
    assert [r["text"] for r in replied["reply_list"]] == ["Danke, ist behoben."]
    done = admin.put(
        f"{BASE}/{entry['id']}/status", json={"status": "erledigt"}, headers=HEADERS
    ).json()
    assert done["status"] == "erledigt" and done["closed_at"] is not None
    assert (
        person.put(
            f"{BASE}/{idea['id']}/status", json={"status": "erledigt"}, headers=HEADERS
        ).status_code
        == 403
    )

    mine = {row["id"]: row for row in person.get(f"{BASE}/mine").json()}
    assert mine[entry["id"]]["reply_list"][0]["text"] == "Danke, ist behoben."
    assert mine[entry["id"]]["status"] == "erledigt"

    # Glocke: neue Rückmeldung an Admins, Antwort und Stand an die Person; ohne Inhalte
    owner = db.scalars(select(FeedbackEntry.user_id).where(FeedbackEntry.id == entry["id"])).one()
    events = list(feedback_notifications(db, Settings(environment="test"), datetime.now(UTC)))
    kinds = {(event.kind, event.user_ids) for event in events}
    assert ("rueckmeldung.antwort", frozenset({owner})) in kinds
    assert ("rueckmeldung.stand", frozenset({owner})) in kinds
    assert any(event.kind == "rueckmeldung.neu" for event in events)
    assert all("Diagramm" not in event.title for event in events)

    # 30 Tage nach Abschluss ist die Rückmeldung ganz weg, offene bleiben
    assert purge_feedback(db, datetime.now(UTC) + timedelta(days=29)) == 0
    assert purge_feedback(db, datetime.now(UTC) + timedelta(days=31)) == 1
    db.commit()
    db.expire_all()
    assert db.get(FeedbackEntry, entry["id"]) is None
    assert db.get(FeedbackEntry, idea["id"]) is not None
    assert [row["id"] for row in person.get(f"{BASE}/mine").json()] == [idea["id"]]


def _feedback_tasks(client: object) -> list[tuple[str, int, str]]:
    tasks = client.get("/api/tasks").json()["tasks"]  # type: ignore[attr-defined]
    return [(t["title"], t["count"], t["link"]) for t in tasks if t["area"] == "Rückmeldungen"]


def test_new_feedback_is_a_task_for_admins(db: Session) -> None:
    person = client_for(["Bestand.Reader"], "rm-melder")
    admin = client_for(["Werkbank.Admin"], "rm-admin")
    assert _feedback_tasks(admin) == []
    first = person.post(BASE, json={"kind": "fehler", "text": "Liste leer"}, headers=HEADERS).json()
    assert _feedback_tasks(admin) == [
        ("Neue Rückmeldung sichten", 1, "/verwaltung/rueckmeldungen?ansicht=neu")
    ]
    person.post(BASE, json={"kind": "idee", "text": "Dunkles Logo"}, headers=HEADERS)
    assert _feedback_tasks(admin) == [
        ("Neue Rückmeldungen sichten", 2, "/verwaltung/rueckmeldungen?ansicht=neu")
    ]
    # Andere Rollen sehen die Aufgabe nicht
    assert _feedback_tasks(person) == []
    # Mit geändertem Stand zählt sie nicht mehr
    admin.put(f"{BASE}/{first['id']}/status", json={"status": "in_arbeit"}, headers=HEADERS)
    assert _feedback_tasks(admin) == [
        ("Neue Rückmeldung sichten", 1, "/verwaltung/rueckmeldungen?ansicht=neu")
    ]


@pytest.mark.db
def test_person_answers_while_open(db: Session) -> None:
    """Die Person antwortet auf ihre offene Rückmeldung; die IT sieht es in Liste, Glocke und
    Aufgaben. Fremde und abgeschlossene Rückmeldungen gehen nicht."""
    person = client_for(["Bestand.Reader"], "rm-antwort")
    other = client_for(["Bestand.Reader"], "rm-fremd")
    admin = client_for(["Werkbank.Admin"], "rm-admin-antwort")
    entry = person.post(BASE, json={"kind": "fehler", "text": "Knopf fehlt"}, headers=HEADERS)
    entry_id = entry.json()["id"]
    url = f"{BASE}/{entry_id}/my-replies"
    admin.post(f"{BASE}/{entry_id}/replies", json={"text": "Auf welcher Seite?"}, headers=HEADERS)
    admin.put(f"{BASE}/{entry_id}/status", json={"status": "in_arbeit"}, headers=HEADERS)
    assert _feedback_tasks(admin) == []

    # Fremde Rückmeldung: 404 wie bei einer, die es nicht gibt; ohne Herkunft: 403
    assert other.post(url, json={"text": "Ich auch"}, headers=HEADERS).status_code == 404
    assert (
        person.post(f"{BASE}/999999/my-replies", json={"text": "x"}, headers=HEADERS).status_code
        == 404
    )
    assert person.post(url, json={"text": "Ohne Herkunft"}).status_code == 403
    assert person.post(url, json={"text": "   "}, headers=HEADERS).status_code == 422

    answered = person.post(url, json={"text": "Bei den Tickets"}, headers=HEADERS)
    assert answered.status_code == 200, answered.text
    body = answered.json()
    assert [(r["side"], r["text"]) for r in body["reply_list"]] == [
        ("it", "Auf welcher Seite?"),
        ("person", "Bei den Tickets"),
    ]
    assert body["status"] == "in_arbeit"  # der Stand bleibt
    assert body["technical"] == {}

    # Für die IT: Kennzeichen in der Liste, Aufgabe, Glocke nur mit Nummer
    listed = {row["id"]: row for row in admin.get(BASE).json()["entries"]}
    assert listed[entry_id]["new_answer"] is True
    # Filter für die Links aus den Aufgaben: „neue Antwort“ und „neu“
    answered_ids = [
        row["id"] for row in admin.get(BASE, params={"state": "antwort"}).json()["entries"]
    ]
    assert answered_ids == [entry_id]
    assert admin.get(BASE, params={"state": "neu"}).json()["entries"] == []
    assert _feedback_tasks(admin) == [
        ("Antwort auf Rückmeldung lesen", 1, "/verwaltung/rueckmeldungen?ansicht=antwort")
    ]
    events = list(feedback_notifications(db, Settings(environment="test"), datetime.now(UTC)))
    person_events = [event for event in events if event.kind == "rueckmeldung.antwort_person"]
    assert len(person_events) == 1
    assert "Tickets" not in person_events[0].title
    assert person_events[0].link == f"/verwaltung/rueckmeldungen/{entry_id}"
    # Die Person bekommt für ihre eigene Antwort keine „Antwort der IT“
    owner = db.scalars(select(FeedbackEntry.user_id).where(FeedbackEntry.id == entry_id)).one()
    assert person_events[0].exclude == frozenset({owner})
    it_answers = [event for event in events if event.kind == "rueckmeldung.antwort"]
    assert len(it_answers) == 1

    # Antwortet die IT, ist das Kennzeichen weg und die Aufgabe erledigt
    admin.post(f"{BASE}/{entry_id}/replies", json={"text": "Danke!"}, headers=HEADERS)
    assert admin.get(f"{BASE}/{entry_id}").json()["new_answer"] is False
    assert _feedback_tasks(admin) == []

    # Abgeschlossen: keine Antwort mehr, Hinweis auf eine neue Rückmeldung
    admin.put(f"{BASE}/{entry_id}/status", json={"status": "erledigt"}, headers=HEADERS)
    closed = person.post(url, json={"text": "Noch was"}, headers=HEADERS)
    assert closed.status_code == 409
    assert "neue Rückmeldung" in closed.json()["detail"]

    # Audit ohne Inhalt
    rows = db.scalars(
        select(AuditLog).where(
            AuditLog.action == "rueckmeldung.antwort_person", AuditLog.object_id == str(entry_id)
        )
    ).all()
    assert len(rows) == 1 and "Tickets" not in str(rows[0].details)


@pytest.mark.db
def test_person_answers_count_against_the_hourly_limit(db: Session) -> None:
    person = client_for(["Bestand.Reader"], "rm-viel")
    entry = person.post(BASE, json={"kind": "idee", "text": "Eine Idee"}, headers=HEADERS).json()
    url = f"{BASE}/{entry['id']}/my-replies"
    # Melden und Antworten zählen zusammen: eine Rückmeldung plus neun Antworten
    for index in range(PER_HOUR - 1):
        assert person.post(url, json={"text": f"Noch {index}"}, headers=HEADERS).status_code == 200
    assert person.post(url, json={"text": "Zu viel"}, headers=HEADERS).status_code == 429
    assert (
        person.post(BASE, json={"kind": "idee", "text": "Noch eine"}, headers=HEADERS).status_code
        == 429
    )


@pytest.mark.db
def test_parallel_answers_do_not_pass_the_hourly_limit(db: Session) -> None:
    """Gleichzeitige Antworten auf verschiedene eigene Rückmeldungen zählen trotzdem richtig."""
    person = client_for(["Bestand.Reader"], "rm-parallel")
    ids = [
        person.post(BASE, json={"kind": "idee", "text": f"Idee {n}"}, headers=HEADERS).json()["id"]
        for n in range(PER_HOUR - 1)
    ]
    results: list[int] = []

    def answer(entry_id: int) -> None:
        response = person.post(f"{BASE}/{entry_id}/my-replies", json={"text": "x"}, headers=HEADERS)
        results.append(response.status_code)

    threads = [threading.Thread(target=answer, args=(entry_id,)) for entry_id in ids]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    # Neun Rückmeldungen plus genau eine Antwort erreichen die Grenze von zehn
    assert sorted(results) == [200] + [429] * (PER_HOUR - 2)
