"""Dokumentation: Übersicht „Für dich“, „Zuletzt geändert“ und Kennzahlen je Arbeitsbereich."""

from typing import Any

from sqlalchemy.orm import Session

from tests.test_doku import (
    BASE,
    client_for,
    db,  # noqa: F401 - Fixture
    new_page,
    oid_of,
    space,  # noqa: F401 - Fixture
)
from tests.test_doku_d3 import ANCHOR
from werkbank.modules.doku.overview_api import open_tasks


def tasks(*states: bool) -> dict[str, Any]:
    return {
        "type": "doc",
        "content": [
            {
                "type": "taskList",
                "content": [
                    {
                        "type": "taskItem",
                        "attrs": {"checked": state},
                        "content": [
                            {"type": "paragraph", "content": [{"type": "text", "text": "Punkt"}]}
                        ],
                    }
                    for state in states
                ],
            }
        ],
    }


def test_open_tasks_counts_unchecked_only() -> None:
    assert open_tasks(tasks(False, True, False)) == 2
    assert open_tasks({"type": "doc", "content": []}) == 0
    assert open_tasks("kein Inhalt") == 0


def test_overview_for_me_recent_and_rights(db: Session, space: int) -> None:  # noqa: F811
    ina = client_for("Ina Beispiel")
    max_ = client_for("Max Muster")
    lea = client_for("Lea Leser")
    otto = client_for("Otto Ohne")

    network = new_page(ina, space, "Netzwerk")
    child = new_page(ina, space, "Firewall-Regeln", parent=network["id"])
    saved = ina.put(
        f"{BASE}/pages/{child['id']}",
        json={"title": child["title"], "content": tasks(False, False, True), "revision": 1},
    )
    assert saved.status_code == 200, saved.text
    drucker = new_page(max_, space, "Drucker")

    thread = max_.post(
        f"{BASE}/pages/{child['id']}/threads",
        json={
            "anchor": ANCHOR,
            "quote": "Regel",
            "text": "Bitte prüfen @Ina Beispiel",
            "mentions": [oid_of("Ina Beispiel")],
        },
    )
    assert thread.status_code == 201, thread.text
    lea.post(
        f"{BASE}/pages/{drucker['id']}/threads",
        json={"anchor": ANCHOR, "quote": "Toner", "text": "Wer bestellt?", "mentions": []},
    )

    data = ina.get(f"{BASE}/overview").json()
    assert data["name"] == "Ina Beispiel"
    assert [m["page_title"] for m in data["mentions"]] == ["Firewall-Regeln"]
    assert data["mentions"][0]["by"] == "Max Muster"
    # Offene Kommentare nur mit Beteiligung: Max' Faden erwähnt Ina, sie hat aber nicht geschrieben
    assert data["open_threads"]["count"] == 0
    assert data["open_tasks"] == {"count": 2, "pages": ["Firewall-Regeln"]}
    assert data["recent"][0]["title"] in ("Drucker", "Firewall-Regeln")
    paths = {
        r["title"]: r["path"]
        for r in ina.get(f"{BASE}/overview", params={"limit": 10}).json()["recent"]
    }
    assert paths["Firewall-Regeln"] == "IT \u203a Netzwerk"
    mine = ina.get(f"{BASE}/overview", params={"changes": "ich", "limit": 10}).json()
    assert {r["by"] for r in mine["recent"]} == {"Ina Beispiel"}
    others = ina.get(f"{BASE}/overview", params={"changes": "andere", "limit": 10}).json()
    assert [r["title"] for r in others["recent"]] == ["Drucker"]
    assert data["spaces"][0]["id"] == space and data["spaces"][0]["pages"] == 3
    assert ina.get(f"{BASE}/overview", params={"changes": "unsinn"}).status_code == 422

    lea_data = lea.get(f"{BASE}/overview", params={"limit": 10}).json()
    assert lea_data["open_threads"] == {"count": 1, "pages": ["Drucker"]}
    assert lea_data["mentions"] == [] and lea_data["open_tasks"]["count"] == 0

    # Ohne Mitgliedschaft: nichts
    empty = otto.get(f"{BASE}/overview").json()
    assert empty["recent"] == [] and empty["spaces"] == []
    assert client_for("Nora Niemand", ["Werkbank.Admin"]).get(f"{BASE}/overview").status_code == 403


def test_doku_tasks_and_catchup_changes(db: Session, space: int) -> None:  # noqa: F811
    ina = client_for("Ina Beispiel")
    lea = client_for("Lea Leser")
    otto = client_for("Otto Ohne")
    drucker = new_page(ina, space, "Drucker")
    lea.post(
        f"{BASE}/pages/{drucker['id']}/threads",
        json={"anchor": ANCHOR, "quote": "Toner", "text": "Wer bestellt?", "mentions": []},
    )
    # Lea: offener Kommentar mit Beteiligung als Aufgabe auf der Startseite
    tasks_lea = [t for t in lea.get("/api/tasks").json()["tasks"] if t["module"] == "Dokumentation"]
    # Einzeln: die Seite und der Sprung zum Kommentar
    (entry,) = tasks_lea[0].pop("entries")
    assert entry["title"] == "Kommentar auf „Drucker“ beantworten"
    assert entry["link"].startswith(f"/doku/seite/{drucker['id']}?kommentar=")
    assert tasks_lea == [
        {
            "module": "Dokumentation",
            "area": None,
            "title": "Kommentar beantworten",
            "subtitle": "Offen, und du bist beteiligt: auf einer Seite",
            "link": "/doku#offene-kommentare",
            "count": 1,
            "group": "dich",
        }
    ]
    # Was ist passiert: Lea sieht Inas Seite, Ina ihre eigene Änderung nicht, Otto gar nichts
    changed = lea.get("/api/catchup", params={"period": "24h"}).json()
    info = next(level for level in changed["levels"] if level["level"] == "info")
    assert info["entries"][0]["kind"] == "doku.geaendert"
    assert info["entries"][0]["items"][0]["title"] == "Drucker"
    assert info["entries"][0]["items"][0]["link"] == f"/doku/seite/{drucker['id']}"
    assert ina.get("/api/catchup", params={"period": "24h"}).json()["total"] == 0
    assert otto.get("/api/catchup", params={"period": "24h"}).json()["total"] == 0
