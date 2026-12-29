"""Stellen: Arbeitsplatz, Geräte, offene Punkte und Filter der Liste."""

import io
import zipfile
from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import delete, event
from sqlalchemy.orm import Session

from tests.inventory_rooms import room_for_tests
from tests.test_inventory_staff import BASE, HEADERS, kind_id
from tests.test_inventory_staff import db as staff_db  # noqa: F401
from tests.test_inventory_workplace_usage import post, seat
from tests.test_m365_api import client_for
from werkbank.core.sessions import now_utc
from werkbank.db import get_engine
from werkbank.modules.inventory.models import (
    InventoryEntry,
    InventoryExit,
    InventoryExitPart,
    InventoryIssue,
    InventoryPosition,
)

LEFT = "00000000-0000-4000-8000-0000000000a1"


@pytest.fixture
def db(staff_db: Session) -> Iterator[Session]:  # noqa: F811
    yield staff_db
    staff_db.rollback()
    staff_db.execute(delete(InventoryEntry))
    staff_db.execute(delete(InventoryExit).where(InventoryExit.person_oid == LEFT))
    staff_db.commit()


def starts(db: Session, position_id: int, days: int, **more: Any) -> int:
    row = InventoryEntry(
        first_name="Pia",
        last_name="Beispiel",
        first_day=now_utc().date() + timedelta(days=days),
        position_id=position_id,
        **more,
    )
    db.add(row)
    db.commit()
    return row.id


def positions(client: Any, **params: Any) -> Any:
    answer = client.get(f"{BASE}/positions", params=params)
    assert answer.status_code == 200, answer.text
    return answer.json()


@pytest.mark.db
def test_seats_kinds_and_filters(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "stelle-nutzung")
    room = room_for_tests(db)
    notebook, monitor = kind_id(editor, "Notebook"), kind_id(editor, "Monitor")
    first, second = (post(editor, "positions", name=name)["id"] for name in ("Einkauf", "Lager"))
    seat(db, first, "Ina Beispiel")
    own = post(editor, "workplaces", room_id=room, position_ids=[first])["id"]
    shared = post(editor, "workplaces", room_id=room, shared=True, position_ids=[first, second])
    post(editor, "hardware", kind_id=notebook, name="Notebook", position_id=first)
    post(editor, "hardware", kind_id=monitor, name="Monitor", workplace_id=own)
    # Am geteilten Arbeitsplatz gehört das Gerät keiner Stelle allein
    post(editor, "hardware", kind_id=monitor, name="Geteilt", workplace_id=shared["id"])

    body = positions(editor)
    rows = {row["id"]: row for row in body["items"]}
    assert [(entry["id"], entry["shared"]) for entry in rows[first]["seats"]] == [
        (own, False),
        (shared["id"], True),
    ]
    assert rows[first]["seats"][0]["room"] and rows[first]["seats"][0]["place"]
    assert rows[first]["kinds"] == [
        {"kind": "Monitor", "count": 1},
        {"kind": "Notebook", "count": 1},
    ]
    assert rows[second]["kinds"] == []
    assert body["counts"] == {"alle": 2, "besetzt": 1, "unbesetzt": 1, "wechsel": 0}
    for name, expected in (("besetzt", [first]), ("unbesetzt", [second]), ("wechsel", [])):
        found = positions(editor, filter=name)
        assert [row["id"] for row in found["items"]] == expected
        assert found["counts"] == body["counts"]
    # Die Suche findet auch über die Nummer des Arbeitsplatzes
    assert positions(editor, q=rows[first]["seats"][0]["number"])["total"] == 1
    assert positions(editor, q=f"Raum {rows[first]['seats'][0]['room']}")["total"] == 2
    assert editor.get(f"{BASE}/positions", params={"reason": "quatsch"}).status_code == 422

    exported = editor.post(f"{BASE}/positions/export", json={"filter": "besetzt"}, headers=HEADERS)
    text = zipfile.ZipFile(io.BytesIO(exported.content)).read("xl/worksheets/sheet1.xml").decode()
    assert "Einkauf" in text and "Ina Beispiel" in text and "Monitor, Notebook" in text
    assert "Lager" not in text


@pytest.mark.db
def test_todo_reasons(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "stelle-klaeren")
    names = ("Gegangen", "Fehlt", "Beginnt", "Später", "Nachfolge", "Ausgestattet")
    gone, missing, soon, later, handover, ready = (
        post(editor, "positions", name=name)["id"] for name in names
    )
    listed = now_utc()
    # Schon vor dem letzten Abgleich angelegt
    for position_id in (gone, missing):
        db.get_one(InventoryPosition, position_id).created_at = listed - timedelta(days=1)
    db.get_one(InventoryPosition, missing).person_text = "Toni Test"
    row = db.get_one(InventoryPosition, gone)
    row.person_name, row.person_oid = "Kim Probe", LEFT
    db.get_one(InventoryPosition, ready).listed_at = listed
    leaving = InventoryExit(person_oid=LEFT, reason="deaktiviert", since=listed)
    db.add(leaving)
    db.commit()
    entry = starts(db, soon, 3)
    starts(db, later, 60)
    starts(db, handover, 3, succession=True)
    starts(db, ready, 3)
    post(editor, "workplaces", room_id=room_for_tests(db), position_ids=[ready])

    body = positions(editor)
    # Mit Austritt steht nicht noch einmal „fehlt in der Personalliste“ da
    assert body["todo"] == {
        "total": 3,
        "groups": [
            {"reason": "konto", "count": 1, "position_id": gone},
            {"reason": "personalliste", "count": 1, "position_id": missing},
            {"reason": "start", "count": 1, "position_id": soon},
        ],
    }
    # Der Grund zeigt auch Stellen, die sonst ausgeblendet sind
    assert missing not in {row["id"] for row in body["items"]}
    for group in body["todo"]["groups"]:
        found = positions(editor, reason=group["reason"])
        assert [row["id"] for row in found["items"]] == [group["position_id"]]
    detail = editor.get(f"{BASE}/positions/{gone}").json()["todo"]
    assert [(todo["reason"], todo["exit_id"]) for todo in detail] == [("konto", leaving.id)]
    (start,) = editor.get(f"{BASE}/positions/{soon}").json()["todo"]
    assert (start["reason"], start["entry_id"]) == ("start", entry)


@pytest.mark.db
def test_todo_leaves_out_what_is_decided_or_on_its_way(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "stelle-entschieden")
    names = ("Bleibt", "Neu", "Umbesetzt", "Eintritt", "Ausgabe", "Gelistet")
    stays, fresh, changed, entering, issued, listed = (
        post(editor, "positions", name=name)["id"] for name in names
    )
    last = now_utc() - timedelta(hours=1)
    for position_id in (stays, changed, entering, issued, listed):
        db.get_one(InventoryPosition, position_id).created_at = last - timedelta(days=1)
    for position_id in (fresh, entering):
        db.get_one(InventoryPosition, position_id).person_text = "Toni Test"
    db.get_one(InventoryPosition, listed).listed_at = last
    row = db.get_one(InventoryPosition, stays)
    row.person_name, row.person_oid = "Kim Probe", LEFT
    leaving = InventoryExit(person_oid=LEFT, reason="deaktiviert", since=last)
    leaving.parts = [InventoryExitPart(kind="stelle", kept=[stays], done_at=last)]
    db.add(leaving)
    db.add(
        InventoryIssue(
            number="A-T1",
            person_oid=LEFT,
            person_name="Pia Beispiel",
            position_id=issued,
            reason="neu",
            confirm_method="unterschrift",
        )
    )
    db.commit()
    try:
        starts(db, entering, 40)
        starts(db, issued, 3)
        # Nach dem Abgleich von Hand besetzt
        answer = editor.put(
            f"{BASE}/positions/{changed}",
            json={"name": "Umbesetzt", "person_text": "Uli Beispiel"},
            headers=HEADERS,
        )
        assert answer.status_code == 200, answer.text
        assert positions(editor)["todo"] == {"total": 0, "groups": []}
        # Auch nach dem Abschluss des Austritts bleibt die Entscheidung stehen
        leaving.state = "abgeschlossen"
        db.commit()
        assert positions(editor)["todo"]["total"] == 0
    finally:
        db.execute(delete(InventoryIssue).where(InventoryIssue.number == "A-T1"))
        db.commit()


@pytest.mark.db
def test_counts_follow_the_personnel_list_filter(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "stelle-zahlen")
    listed, first, second = (
        post(editor, "positions", name=name)["id"] for name in ("Eins", "Zwei", "Drei")
    )
    db.get_one(InventoryPosition, listed).listed_at = now_utc()
    db.commit()
    body = positions(editor, liste="fehlt", filter="unbesetzt")
    assert {row["id"] for row in body["items"]} == {first, second}
    assert body["counts"]["unbesetzt"] == 2
    # Ohne den Filter bleiben leere Stellen ausgeblendet, die Liste nennt ihre Zahl
    body = positions(editor, filter="unbesetzt")
    assert (body["counts"]["unbesetzt"], body["hidden"]) == (0, 3)


@pytest.mark.db
def test_detail_names_missing_parts_at_the_workplace(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "stelle-fehlt")
    kit = editor.post(
        f"{BASE}/kits",
        json={
            "name": "Eins",
            "rows": [{"label": "Monitor", "count": 2, "kind_ids": [kind_id(editor, "Monitor")]}],
        },
        headers=HEADERS,
    ).json()["kits"][0]["id"]
    position = post(editor, "positions", name="Einkauf")["id"]
    post(editor, "workplaces", room_id=room_for_tests(db), kit_id=kit, position_ids=[position])
    (place,) = editor.get(f"{BASE}/positions/{position}").json()["workplace_list"]
    assert place["lacking"] == [{"label": "Monitor", "count": 2}]


@pytest.mark.db
def test_list_reads_everything_in_few_queries(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "stelle-abfragen")
    room = room_for_tests(db)

    def queries() -> int:
        seen: list[str] = []

        def count(*args: Any) -> None:
            seen.append(args[2])

        event.listen(get_engine(), "before_cursor_execute", count)
        try:
            positions(editor)
        finally:
            event.remove(get_engine(), "before_cursor_execute", count)
        return len(seen)

    def add() -> None:
        position = post(editor, "positions", name="Einkauf")["id"]
        post(editor, "workplaces", room_id=room, position_ids=[position])

    add()
    queries()
    few = queries()
    for _ in range(5):
        add()
    assert queries() == few
