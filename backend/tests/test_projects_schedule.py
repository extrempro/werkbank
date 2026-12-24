"""IT-Projekte: Zeitplan mit Phasen, Vorgängen, Meilensteinen, Plan und Exporten."""

from collections.abc import Iterator
from typing import Any

import pytest
from sqlalchemy import delete
from sqlalchemy.orm import Session

from tests.test_budget import HEADERS
from tests.test_m365_api import client_for
from tests.test_projects import project_body
from tests.test_projects_team import ALL_MODULES, LEAD, VIEWER, WORKER, member, team
from werkbank.modules.projects.models import Project
from werkbank.modules.projects.schedule_api import _fold, _ics_text

BASE = "/api/projects"


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        db_session.execute(delete(Project))
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


def item(kind: str, title: str, starts: str, ends: str, **extra: Any) -> dict[str, Any]:
    return {"kind": kind, "title": title, "starts_on": starts, "ends_on": ends, **extra}


def find(schedule: dict[str, Any], title: str) -> dict[str, Any]:
    items: list[dict[str, Any]] = schedule["items"]
    return next(i for i in items if i["title"] == title)


# --- ohne Datenbank -------------------------------------------------------------------


def test_ics_text_is_escaped_and_folded() -> None:
    assert _ics_text("A; B, C\\ D\nE") == "A\\; B\\, C\\\\ D E"
    long = "SUMMARY:" + "ä" * 60
    parts = _fold(long)
    assert all(len(p.encode()) <= 75 for p in parts)
    assert parts[1].startswith(" ")
    assert "".join(p.removeprefix(" ") for p in parts) == long


# --- mit Datenbank --------------------------------------------------------------------


@pytest.mark.db
def test_schedule_items_dependencies_and_rights(db: Session) -> None:
    lead = client_for(["Projekte.Editor"], LEAD)
    worker = client_for(["Projekte.Reader"], WORKER)
    viewer = client_for(["Projekte.Reader"], VIEWER)
    project = lead.post(BASE, json=project_body(), headers=HEADERS).json()
    url = f"{BASE}/{project['id']}"
    lead.put(
        f"{url}/team",
        json=team([member(LEAD, "leitung"), member(WORKER, "mitarbeit"), member(VIEWER, "lesen")]),
        headers=HEADERS,
    )
    sched = f"{url}/schedule"

    empty = lead.get(sched).json()
    assert empty["items"] == [] and empty["summary"]["progress"] is None
    assert empty["can_edit"] is True
    assert {m["oid"] for m in empty["members"]} == {
        f"test:{LEAD}",
        f"test:{WORKER}",
        f"test:{VIEWER}",
    }

    phase = lead.post(
        sched, json=item("phase", "Planung", "2026-03-01", "2026-03-31"), headers=HEADERS
    )
    assert phase.status_code == 201, phase.text
    phase_id = find(phase.json(), "Planung")["id"]
    first = worker.post(
        sched,
        json=item(
            "task",
            "Ausschreibung",
            "2026-03-02",
            "2026-03-11",
            phase_id=phase_id,
            progress=50,
            owner_oid=f"test:{WORKER}",
        ),
        headers=HEADERS,
    ).json()
    a = find(first, "Ausschreibung")
    assert a["owner_name"] == f"Person {WORKER[:4]}"
    assert a["phase_id"] == phase_id

    # Abhängigkeit: beginnt vor dem Ende des Vorgängers → Warnung mit Vorschlag, gleiche Dauer
    second = lead.post(
        sched,
        json=item("task", "Vergabe", "2026-03-10", "2026-03-14", depends_on_id=a["id"]),
        headers=HEADERS,
    ).json()
    b = find(second, "Vergabe")
    assert b["conflict"] is True
    assert b["suggest_starts_on"] == "2026-03-12" and b["suggest_ends_on"] == "2026-03-16"
    # Nichts verschiebt sich von selbst
    assert b["starts_on"] == "2026-03-10"

    # Kreis und fremde Phase werden abgelehnt
    cycle = lead.put(
        f"{sched}/{a['id']}",
        json=item("task", "Ausschreibung", "2026-03-02", "2026-03-11", depends_on_id=b["id"]),
        headers=HEADERS,
    )
    assert cycle.status_code == 422
    selfdep = lead.put(
        f"{sched}/{a['id']}",
        json=item("task", "Ausschreibung", "2026-03-02", "2026-03-11", depends_on_id=a["id"]),
        headers=HEADERS,
    )
    assert selfdep.status_code == 422
    bad_owner = lead.post(
        sched,
        json=item("task", "X", "2026-03-02", "2026-03-03", owner_oid="test:fremd"),
        headers=HEADERS,
    )
    assert bad_owner.status_code == 422
    backwards = lead.post(
        sched, json=item("task", "X", "2026-03-05", "2026-03-01"), headers=HEADERS
    )
    assert backwards.status_code == 422
    kind_change = lead.put(
        f"{sched}/{a['id']}",
        json=item("milestone", "Ausschreibung", "2026-03-02", "2026-03-02"),
        headers=HEADERS,
    )
    assert kind_change.status_code == 422

    # Meilenstein: Ende = Beginn, Fortschritt 0 oder 100
    ms = lead.post(
        sched,
        json=item("milestone", "Zuschlag", "2026-03-20", "2026-04-30", progress=40),
        headers=HEADERS,
    ).json()
    z = find(ms, "Zuschlag")
    assert z["ends_on"] == "2026-03-20" and z["progress"] == 0
    assert ms["summary"]["next_milestone"]["title"] == "Zuschlag"
    # Fortschritt nach Dauer gewichtet: 10 Tage à 50 %, 5 Tage à 0 % → 33 %
    assert ms["summary"]["progress"] == 33
    # Vorgänge und Meilensteine liegen in der Vergangenheit und sind offen (Phasen zählen nicht)
    assert ms["summary"]["overdue"] == 3

    # Lesen: sehen ja, ändern nein
    assert viewer.get(sched).json()["can_edit"] is False
    assert (
        viewer.post(
            sched, json=item("task", "X", "2026-03-02", "2026-03-03"), headers=HEADERS
        ).status_code
        == 403
    )
    assert viewer.post(f"{sched}/baseline", headers=HEADERS).status_code == 403

    # Phase löschen: Einträge bleiben, nur ohne Phase
    after = lead.delete(f"{sched}/{phase_id}", headers=HEADERS).json()
    assert find(after, "Ausschreibung")["phase_id"] is None

    # Modul aus: auch für die Leitung gesperrt
    lead.put(
        f"{url}/team",
        json=team([member(LEAD, "leitung")], modules=[m for m in ALL_MODULES if m != "zeitplan"]),
        headers=HEADERS,
    )
    assert lead.get(sched).status_code == 403


@pytest.mark.db
def test_schedule_task_sync_baseline_and_exports(db: Session) -> None:
    lead = client_for(["Projekte.Editor"], LEAD)
    project = lead.post(BASE, json=project_body(), headers=HEADERS).json()
    url = f"{BASE}/{project['id']}"
    sched = f"{url}/schedule"

    created = lead.post(
        sched,
        json=item("task", "Access Points montieren", "2026-05-04", "2026-05-15", with_task=True),
        headers=HEADERS,
    ).json()
    row = find(created, "Access Points montieren")
    assert row["task_id"] is not None
    tasks = lead.get(f"{url}/tasks").json()
    assert [t["text"] for t in tasks] == ["Access Points montieren"]
    assert tasks[0]["due_on"] == "2026-05-15" and tasks[0]["done"] is False

    # Aufgabe erledigt → Vorgang 100 %
    lead.put(
        f"{url}/tasks/{row['task_id']}",
        json={"text": "Access Points montieren", "owner": "", "due_on": "2026-05-15", "done": True},
        headers=HEADERS,
    )
    assert find(lead.get(sched).json(), "Access Points montieren")["progress"] == 100

    # Vorgang verschoben → Fälligkeit der Aufgabe folgt
    moved = lead.put(
        f"{sched}/{row['id']}",
        json=item(
            "task",
            "Access Points montieren",
            "2026-05-04",
            "2026-05-22",
            progress=100,
            with_task=True,
        ),
        headers=HEADERS,
    )
    assert moved.status_code == 200, moved.text
    assert lead.get(f"{url}/tasks").json()[0]["due_on"] == "2026-05-22"

    # Plan festhalten, danach verschieben → Abweichung
    based = lead.post(f"{sched}/baseline", headers=HEADERS).json()
    assert based["baseline_at"] is not None
    assert find(based, "Access Points montieren")["base_ends_on"] == "2026-05-22"
    later = lead.put(
        f"{sched}/{row['id']}",
        json=item(
            "task",
            "Access Points montieren",
            "2026-05-04",
            "2026-05-29",
            progress=100,
            with_task=True,
        ),
        headers=HEADERS,
    ).json()
    assert find(later, "Access Points montieren")["delay_days"] == 7
    assert later["summary"]["worst"]["delay_days"] == 7
    assert later["summary"]["base_end"] == "2026-05-22" and later["summary"]["end"] == "2026-05-29"

    # Nicht mehr unter Aufgaben führen: Verknüpfung weg, Aufgabe bleibt
    loose = lead.put(
        f"{sched}/{row['id']}",
        json=item("task", "Access Points montieren", "2026-05-04", "2026-05-29", progress=100),
        headers=HEADERS,
    ).json()
    assert find(loose, "Access Points montieren")["task_id"] is None
    assert len(lead.get(f"{url}/tasks").json()) == 1

    lead.post(
        sched,
        json=item("milestone", "Abnahme; Teil 1", "2026-06-01", "2026-06-01"),
        headers=HEADERS,
    )

    xlsx = lead.get(f"{sched}/export.xlsx")
    assert xlsx.status_code == 200
    assert xlsx.content[:2] == b"PK"
    assert "attachment" in xlsx.headers["content-disposition"]

    ics = lead.get(f"{sched}/export.ics")
    assert ics.status_code == 200
    assert ics.headers["content-type"].startswith("text/calendar")
    text = ics.text
    assert text.startswith("BEGIN:VCALENDAR\r\n") and text.endswith("END:VCALENDAR\r\n")
    assert text.count("BEGIN:VEVENT") == 1
    assert "SUMMARY:◆ Abnahme\\; Teil 1" in text
    assert "DTSTART;VALUE=DATE:20260601" in text and "DTEND;VALUE=DATE:20260602" in text
    every = lead.get(f"{sched}/export.ics?umfang=alle").text
    assert every.count("BEGIN:VEVENT") == 2
    assert lead.get(f"{sched}/export.ics?umfang=x").status_code == 422
