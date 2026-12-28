"""Nummer und Nutzung der Räume trennen (IT-Bestand, Standorte)."""

from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.inventory_rooms import room_for_tests
from tests.test_admin_settings import HEADERS
from tests.test_m365_api import client_for
from werkbank.config import Settings
from werkbank.core.models import AuditLog
from werkbank.main import create_app
from werkbank.modules.inventory.models import InventoryCity, InventoryFloor, InventoryRoom
from werkbank.modules.inventory.rooms_split import split_name

BASE = "/api/inventory"
EDITOR = ["Bestand.Editor", "Standorte.Admin"]


@pytest.mark.parametrize(
    ("name", "expected"),
    [
        ("2.14 - Lager", ("2.14", "Lager")),
        ("R.205a \u2013 Kleine Werkstatt", ("R.205a", "Kleine Werkstatt")),
        ("Raum 12: Technik", ("Raum 12", "Technik")),
        ("0.12- Büro Nord-Ost", ("0.12", "Büro Nord-Ost")),
        ("Lager", None),
        ("2.14", None),
        ("2.14 Lager", None),
        ("Flur 2 - Nord", None),
        ("201 - 203", None),
        ("201-A", None),
        ("2.14 - ", None),
        ("\u0661 - Lager", None),
    ],
)
def test_split_name(name: str, expected: tuple[str, str] | None) -> None:
    assert split_name(name) == expected


def test_split_requires_login() -> None:
    anonymous = TestClient(
        create_app(Settings(public_url="https://testserver", environment="test"))
    )
    assert anonymous.get(f"{BASE}/floors/1/rooms/split").status_code == 401


@pytest.mark.db
def test_split_rooms_of_a_floor(db_session: Session) -> None:
    db = db_session
    anchor = db.get(InventoryRoom, room_for_tests(db))
    assert anchor is not None
    section = db.scalar(
        select(InventoryFloor.section_id).where(InventoryFloor.id == anchor.floor_id)
    )
    floor = InventoryFloor(section_id=section, name="Trennen", position=7)
    db.add(floor)
    db.flush()
    names = {
        "3.01 - Empfang": "",
        "3.02 - Archiv": "ARCHIV",
        "3.03 - Werkstatt": "Messlabor",
        "3.04": "",
        "3.04 - Lager": "",
        "3.05 - Ost": "",
        "3.05: West": "",
        "Teeküche": "",
    }
    for name, description in names.items():
        db.add(
            InventoryRoom(floor_id=floor.id, name=name, description=description, x=1, y=1, w=5, h=5)
        )
    db.commit()
    url = f"{BASE}/floors/{floor.id}/rooms/split"
    editor = client_for(EDITOR, "trennen-bearbeiter")
    reader = client_for(["Bestand.Reader"], "trennen-leser")
    try:
        assert reader.get(url).status_code == 403
        assert reader.post(url, headers=HEADERS).status_code == 403
        # Ohne passende Herkunft abgelehnt (CSRF)
        assert editor.post(url, headers={"Origin": "https://fremd.example.com"}).status_code == 403
        assert editor.get(f"{BASE}/floors/999999/rooms/split").status_code == 404
        assert editor.get(f"{BASE}/floors/2147483648/rooms/split").status_code == 422

        preview = editor.get(url).json()
        assert (preview["total"], preview["affected"]) == (8, 2)
        assert preview["samples"][0]["before"] == "3.01 - Empfang"
        assert preview["samples"][0]["after"] == "3.01 · Empfang"
        blocked = {
            group["reason"]: group["count"]
            for group in preview["groups"]
            if group["kind"] == "nicht_moeglich"
        }
        assert blocked == {
            "hat schon eine andere Beschreibung": 1,
            "die Nummer gibt es auf der Etage mehrfach": 3,
            "vorn steht keine Nummer mit Strich oder Doppelpunkt": 2,
        }

        done = editor.post(url, headers=HEADERS).json()
        assert (done["affected"], done["skipped"]) == (2, 6)
        rooms = reader.get(f"{BASE}/floors/{floor.id}").json()["rooms"]
        found = {room["name"]: room["description"] for room in rooms}
        assert found["3.01"] == "Empfang"
        assert found["3.02"] == "ARCHIV"
        assert found["3.03 - Werkstatt"] == "Messlabor"
        assert found["3.04 - Lager"] == ""
        assert len(found) == 8
        # Ein zweites Mal ändert nichts und schreibt nichts ins Audit-Log
        assert editor.post(url, headers=HEADERS).json()["affected"] == 0
        logged = db.scalars(select(AuditLog).where(AuditLog.action == "bestand.raeume_getrennt"))
        entries = [entry for entry in logged if entry.object_id == str(floor.id)]
        assert len(entries) == 1

        # Die Nutzung bleibt überall auffindbar
        hits = reader.get("/api/search", params={"q": "empfang"}).json()["hits"]
        assert any(hit["title"] == "Raum 3.01" and "Empfang" in hit["subtitle"] for hit in hits)
        both = reader.get("/api/search", params={"q": "3.01 empf"}).json()["hits"]
        assert any(hit["title"] == "Raum 3.01" for hit in both)
        lookup = reader.get(f"{BASE}/lookup", params={"kind": "room", "q": "3.01 empfang"}).json()
        assert lookup["items"][0]["detail"].startswith("Empfang · ")
    finally:
        db.expire_all()
        for room in db.scalars(select(InventoryRoom).where(InventoryRoom.floor_id == floor.id)):
            db.delete(room)
        db.flush()
        db.delete(floor)
        db.commit()


@pytest.mark.db
def test_same_room_name_at_the_same_time(db_session: Session) -> None:
    """Gleichzeitig derselbe Name: einmal angelegt, sonst 409, nie ein Serverfehler."""
    db = db_session
    anchor = db.get(InventoryRoom, room_for_tests(db))
    assert anchor is not None
    section = db.scalar(
        select(InventoryFloor.section_id).where(InventoryFloor.id == anchor.floor_id)
    )
    floor = InventoryFloor(section_id=section, name="Gleichzeitig", position=8)
    db.add(floor)
    db.commit()
    url = f"{BASE}/floors/{floor.id}/rooms"
    editors = [client_for(EDITOR, f"gleichzeitig-{index}") for index in range(4)]
    try:
        for attempt in range(5):
            body = {"name": f"4.0{attempt}", "x": 1, "y": 1, "w": 5, "h": 5}
            with ThreadPoolExecutor(len(editors)) as pool:
                codes = list(
                    pool.map(
                        lambda editor, body=body: (
                            editor.post(url, json=body, headers=HEADERS).status_code
                        ),
                        editors,
                    )
                )
            assert sorted(codes) == [201, 409, 409, 409]
    finally:
        db.expire_all()
        for room in db.scalars(select(InventoryRoom).where(InventoryRoom.floor_id == floor.id)):
            db.delete(room)
        db.flush()
        db.delete(floor)
        db.commit()


@pytest.mark.db
def test_same_name_at_the_same_time(migrated_db: None, db_session: Session) -> None:
    """Gleichzeitig dieselbe Stadt: eine entsteht, die übrigen bekommen 409 statt eines Fehlers."""
    editors = [client_for(EDITOR, f"gleicher-name-{index}") for index in range(4)]
    try:
        for attempt in range(5):
            body = {"name": f"Gleichort {attempt}"}
            with ThreadPoolExecutor(4) as pool:
                codes = pool.map(
                    lambda client, body=body: (
                        client.post(f"{BASE}/cities", json=body, headers=HEADERS).status_code
                    ),
                    editors,
                )
                assert sorted(codes) == [201, 409, 409, 409]
    finally:
        db_session.execute(delete(InventoryCity).where(InventoryCity.name.like("Gleichort %")))
        db_session.commit()
