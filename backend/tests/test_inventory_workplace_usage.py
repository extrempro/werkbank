"""Arbeitsplätze: was dort steht, was laut Vorlage fehlt, Zahlen und Filter der Liste."""

import io
import zipfile
from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from tests.inventory_rooms import room_for_tests
from tests.test_inventory_staff import BASE, HEADERS, kind_id
from tests.test_inventory_staff import db as staff_db  # noqa: F401
from tests.test_m365_api import client_for
from werkbank.core.sessions import now_utc
from werkbank.db import get_engine
from werkbank.modules.inventory.models import InventoryPosition, InventoryWarranty


@pytest.fixture
def db(staff_db: Session) -> Iterator[Session]:  # noqa: F811
    yield staff_db


def post(client: Any, path: str, **body: Any) -> Any:
    answer = client.post(f"{BASE}/{path}", json=body, headers=HEADERS)
    assert answer.status_code == 201, answer.text
    return answer.json()


def seat(db: Session, position_id: int, name: str) -> None:
    row = db.scalar(select(InventoryPosition).where(InventoryPosition.id == position_id))
    assert row is not None
    row.person_text = name
    db.commit()


@pytest.mark.db
def test_missing_parts_counts_and_filter(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "platz-nutzung")
    room = room_for_tests(db)
    notebook, monitor = kind_id(editor, "Notebook"), kind_id(editor, "Monitor")
    kit = editor.post(
        f"{BASE}/kits",
        json={
            "name": "Büro",
            "rows": [
                {"label": "Rechner", "count": 1, "kind_ids": [notebook]},
                {"label": "Bildschirm", "count": 2, "kind_ids": [monitor]},
            ],
        },
        headers=HEADERS,
    ).json()["kits"][0]["id"]
    first, second = (post(editor, "positions", name=name)["id"] for name in ("Einkauf", "Lager"))
    seat(db, first, "Ina Beispiel")
    place = post(editor, "workplaces", room_id=room, kit_id=kit, position_ids=[first])["id"]
    # Unbesetzt und frei: Es fehlt zwar etwas, aber niemandem
    vacant = post(editor, "workplaces", room_id=room, kit_id=kit, position_ids=[second])["id"]
    empty = post(editor, "workplaces", room_id=room, kit_id=kit)["id"]
    own = post(editor, "hardware", kind_id=notebook, name="Notebook", position_id=first)["id"]
    screen = post(editor, "hardware", kind_id=monitor, name="Monitor", workplace_id=place)["id"]
    spare = post(editor, "hardware", kind_id=notebook, name="Zweitgerät", workplace_id=place)["id"]

    body = editor.get(f"{BASE}/workplaces").json()
    rows = {row["id"]: row for row in body["items"]}
    assert rows[place]["lacking"] == [{"label": "Bildschirm", "count": 1}]
    assert rows[place]["kinds"] == [
        {"kind": "Monitor", "count": 1},
        {"kind": "Notebook", "count": 2},
    ]
    assert rows[place]["positions"][0]["person_name"] == "Ina Beispiel"
    assert [rows[key]["todo"] for key in (place, vacant, empty)] == [True, False, False]
    assert body["counts"] == {
        "alle": 3, "einzeln": 3, "geteilt": 0, "pool": 0, "frei": 1, "unvollstaendig": 3,
        "vollstaendig": 0,
    }  # fmt: skip
    assert body["todo"] == {
        "total": 1,
        "groups": [{"reason": "Bildschirm", "count": 1, "several": 0, "workplace_id": place}],
    }
    # Der Grund zeigt nur besetzte Plätze; Zahlen und „Zu klären“ bleiben über den Bestand
    found = editor.get(f"{BASE}/workplaces", params={"reason": "Bildschirm"}).json()
    assert [row["id"] for row in found["items"]] == [place] and found["counts"]["alle"] == 3
    assert editor.get(f"{BASE}/workplaces", params={"reason": "Drucker"}).json()["items"] == []

    detail = editor.get(f"{BASE}/workplaces/{place}").json()["equipment"]
    # Das Notebook der Stelle erfüllt die Zeile, das zweite steht außerdem am Platz
    assert [device["id"] for device in detail["rows"][0]["devices"]] == [own]
    assert detail["rows"][0]["devices"][0]["holder"].endswith("Einkauf")
    assert [device["id"] for device in detail["rows"][1]["devices"]] == [screen]
    assert [device["id"] for device in detail["others"]] == [spare]

    grouped = editor.get(f"{BASE}/workplaces", params={"group": "raum"}).json()
    assert len(grouped["groups"]) == 1 and grouped["groups"][0]["count"] == 3


@pytest.mark.db
def test_list_reads_stock_in_few_queries(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "platz-abfragen")
    monitor = kind_id(editor, "Monitor")
    kit = editor.post(
        f"{BASE}/kits",
        json={"name": "Eins", "rows": [{"label": "M", "count": 1, "kind_ids": [monitor]}]},
        headers=HEADERS,
    ).json()["kits"][0]["id"]
    room = room_for_tests(db)

    def queries() -> int:
        seen: list[str] = []

        def count(*args: Any) -> None:
            seen.append(args[2])

        event.listen(get_engine(), "before_cursor_execute", count)
        try:
            assert editor.get(f"{BASE}/workplaces").status_code == 200
        finally:
            event.remove(get_engine(), "before_cursor_execute", count)
        return len(seen)

    post(editor, "workplaces", room_id=room, kit_id=kit)
    queries()
    few = queries()
    for _ in range(5):
        post(editor, "workplaces", room_id=room, kit_id=kit)
    assert queries() == few


@pytest.mark.db
def test_devices_fill_the_kit_where_they_help_most(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "platz-verteilung")
    notebook, monitor = kind_id(editor, "Notebook"), kind_id(editor, "Monitor")
    kit = editor.post(
        f"{BASE}/kits",
        json={
            "name": "Überlappend",
            "rows": [
                {"label": "Anzeige", "count": 1, "kind_ids": [notebook, monitor]},
                {"label": "Notebook", "count": 1, "kind_ids": [notebook]},
            ],
        },
        headers=HEADERS,
    ).json()["kits"][0]["id"]
    place = post(editor, "workplaces", room_id=room_for_tests(db), kit_id=kit)["id"]
    first = post(editor, "hardware", kind_id=notebook, name="Notebook", workplace_id=place)["id"]
    path = f"{BASE}/workplaces/{place}"
    # Nur ein Notebook: Eine der beiden Zeilen bleibt offen
    assert editor.get(path).json()["missing"] == 1
    second = post(editor, "hardware", kind_id=monitor, name="Monitor", workplace_id=place)["id"]
    body = editor.get(path).json()
    assert body["missing"] == 0 and body["equipment"]["others"] == []
    assert [[d["id"] for d in row["devices"]] for row in body["equipment"]["rows"]] == [
        [second],
        [first],
    ]


@pytest.mark.db
def test_device_details_and_choice_by_kind(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "platz-geraete")
    monitor, notebook = kind_id(editor, "Monitor"), kind_id(editor, "Notebook")
    position = post(editor, "positions", name="Einkauf")["id"]
    seat(db, position, "Ina Beispiel")
    place = post(editor, "workplaces", room_id=room_for_tests(db), position_ids=[position])["id"]
    screen = post(editor, "hardware", kind_id=monitor, name="Monitor A", workplace_id=place)["id"]
    ends = now_utc().date() + timedelta(days=10)
    db.add(InventoryWarranty(hardware_id=screen, status="ok", ends_on=ends, checked_at=now_utc()))
    db.commit()
    (device,) = editor.get(f"{BASE}/workplaces/{place}").json()["hardware_list"]
    # Wie in der Hardware-Liste
    assert device["use"] == "zugeordnet" and device["people"][0]["name"] == "Ina Beispiel"
    assert device["warranty_end"] == ends.isoformat()

    free = post(editor, "hardware", kind_id=monitor, name="Monitor B")["id"]
    post(editor, "hardware", kind_id=notebook, name="Notebook B")
    for art, expected in (("Monitor", [free]), ("Gibt es\x00nicht", [])):
        choice = editor.get(
            f"{BASE}/lookup", params={"kind": "hardware", "free": "true", "art": art}
        ).json()
        assert [entry["id"] for entry in choice["items"]] == expected

    exported = editor.post(f"{BASE}/workplaces/export", json={}, headers=HEADERS)
    text = zipfile.ZipFile(io.BytesIO(exported.content)).read("xl/worksheets/sheet1.xml").decode()
    assert "Hier sitzt" in text and "Ina Beispiel" in text and "Geräte" in text
