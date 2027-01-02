"""Räume mit Ecken im Grundriss (IT-Bestand, Standorte)."""

from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.inventory_rooms import room_for_tests
from tests.test_admin_settings import HEADERS
from tests.test_m365_api import client_for
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import InventoryFloor, InventoryRoom, InventoryWorkplace
from werkbank.modules.inventory.room_shape import bounds, check_corners, fit, keep_spot

BASE = "/api/inventory"
EDITOR = ["Bestand.Editor", "Standorte.Admin"]
SLANTED = [(20.0, 10.0), (40.0, 14.0), (36.0, 34.0), (16.0, 30.0)]


def test_simple_outline_is_accepted() -> None:
    check_corners(SLANTED)
    check_corners([(0, 0), (10, 0), (10, 10), (5, 5), (0, 10)])
    assert bounds(SLANTED) == (16, 10, 24, 24)


@pytest.mark.parametrize(
    ("corners", "message"),
    [
        ([(0, 0), (10, 0)], "3 bis 60"),
        ([(0, 0), (10, 0), (10, 0), (0, 10)], "aufeinander"),
        ([(0, 0), (10, 10), (10, 0), (0, 10)], "kreuzen"),
        ([(0, 0), (10, 0), (20, 0)], "zu klein"),
        # Seite läuft auf einer anderen zurück
        ([(0, 0), (20, 0), (10, 0), (10, 10), (0, 10)], "kreuzen"),
        # Ecke genau auf einer anderen Seite, trotz Kommazahlen
        (
            [(26.37, 16.47), (40.37, 23.57), (40.37, 99.99), (27.77, 17.18), (26.37, 99.99)],
            "kreuzen",
        ),
        # Ecke berührt eine andere Seite
        ([(0, 0), (10, 0), (10, 10), (5, 0), (0, 10)], "kreuzen"),
    ],
)
def test_broken_outline(corners: list[tuple[float, float]], message: str) -> None:
    with pytest.raises(ValueError, match=message):
        check_corners(corners)


def test_small_rooms_have_a_lower_limit() -> None:
    """Technikräume sind auf großen Grundrissen klein, eine Linie bleibt trotzdem verboten."""
    check_corners([(10, 10), (10.3, 10), (10.3, 10.3), (10, 10.3)])
    with pytest.raises(ValueError, match="zu klein"):
        check_corners([(10, 10), (10.1, 10), (10.1, 10.1), (10, 10.1)])


def test_winding_hallway_keeps_all_corners() -> None:
    """Ein Flur mit vielen Nischen hat mehr Ecken als ein Büro."""
    top = [(x, 10 + 2 * (index // 2 % 2)) for index, x in enumerate(range(0, 58))]
    comb = [*top, (57, 20), (0, 20)]
    assert len(comb) == 60
    check_corners(comb)
    with pytest.raises(ValueError, match="3 bis 60"):
        check_corners([*comb, (0, 15)])


def test_fit_and_keep_spot() -> None:
    moved = fit(SLANTED, (16, 10, 24, 24), (26, 10, 48, 24))
    assert moved == [(34, 10), (74, 14), (66, 34), (26, 30)]
    # 50 % von 20 bis 40 ist 30; im breiteren Raum 20 bis 60 sind das 25 %
    assert keep_spot((50, 50), (20, 0, 20, 10), (20, 0, 40, 10)) == (25, 50)
    # Kleinerer Raum: Der Platz liegt außerhalb und stimmt nach dem Zurücksetzen wieder
    outside = keep_spot((80, 50), (20, 0, 20, 10), (20, 0, 10, 10))
    assert outside == (160, 50)
    assert keep_spot(outside, (20, 0, 10, 10), (20, 0, 20, 10)) == (80, 50)


@pytest.mark.db
def test_room_with_corners(db_session: Session) -> None:
    db = db_session
    anchor = db.get(InventoryRoom, room_for_tests(db))
    assert anchor is not None
    section = db.scalar(
        select(InventoryFloor.section_id).where(InventoryFloor.id == anchor.floor_id)
    )
    floor = InventoryFloor(section_id=section, name="Ecken", position=9)
    db.add(floor)
    db.commit()
    url = f"{BASE}/floors/{floor.id}/rooms"
    editor = client_for(EDITOR, "ecken-bearbeiter")
    reader = client_for(["Bestand.Reader"], "ecken-leser")
    # x bis h schickt die Oberfläche mit; maßgeblich sind die Ecken
    body = {"name": "5.01", "x": 0, "y": 0, "w": 5, "h": 5, "corners": SLANTED}
    try:
        assert reader.post(url, json=body, headers=HEADERS).status_code == 403
        created = editor.post(url, json=body, headers=HEADERS)
        assert created.status_code == 201
        room = created.json()["rooms"][0]
        assert (room["x"], room["y"], room["w"], room["h"]) == (16, 10, 24, 24)
        assert room["corners"] == [list(corner) for corner in SLANTED]
        room_url = f"{BASE}/rooms/{room['id']}"
        place = InventoryWorkplace(
            number="AP-ECKEN", name="", room_id=room["id"], spot_x=50, spot_y=50
        )
        db.add(place)
        db.commit()

        for broken in (
            [[0, 0], [10, 10], [10, 0], [0, 10]],
            [[0, 0], [101, 0], [50, 50]],
            [[0, 0], [10, 0]],
            [[0, 0, 0], [10, 0, 0], [10, 10, 0]],
            [["a", 0], [10, 0], [10, 10]],
            [[index, index % 2 * 50] for index in range(61)],
        ):
            answer = editor.put(room_url, json={**body, "corners": broken}, headers=HEADERS)
            assert answer.status_code == 422

        # Ohne Ecken (Lage mit Zahlen): Die Form wandert mit, der Platz auch
        shifted = {"name": "5.01", "x": 26, "y": 10, "w": 24, "h": 24}
        floor_now = editor.put(room_url, json=shifted, headers=HEADERS).json()
        assert floor_now["rooms"][0]["corners"][0] == [30, 10]
        assert (floor_now["workplaces"][0]["x"], floor_now["workplaces"][0]["y"]) == (38, 22)

        # Eine Ecke weiter außen: Der Platz bleibt im Grundriss, wo er ist
        corners = [[30, 10], [70, 14], [46, 34], [26, 30]]
        floor_now = editor.put(room_url, json={**shifted, "corners": corners}, headers=HEADERS)
        spot = floor_now.json()["workplaces"][0]
        assert (round(spot["x"], 1), round(spot["y"], 1)) == (38, 22)

        # So klein, dass Ecken aufeinanderfallen: abgelehnt statt gespeichert
        notch = [[0, 0], [40, 0], [40, 40], [20.1, 40], [20, 1], [19.9, 40], [0, 40]]
        assert editor.put(room_url, json={**shifted, "corners": notch}, headers=HEADERS).is_success
        tiny = {"name": "5.01", "x": 0, "y": 0, "w": 1, "h": 1}
        assert editor.put(room_url, json=tiny, headers=HEADERS).status_code == 422
        # Gleichzeitig geändert: Form, Rechteck und Platz passen danach zusammen
        editors = [client_for(EDITOR, f"ecken-gleich-{index}") for index in range(2)]
        wide = {**shifted, "x": 10, "y": 10, "w": 60, "h": 40, "corners": []}
        slanted = {**shifted, "corners": [[20, 20], [80, 20], [80, 40], [20, 44]]}
        for _ in range(8):
            with ThreadPoolExecutor(2) as pool:
                answers = list(
                    pool.map(
                        lambda pair: pair[0].put(room_url, json=pair[1], headers=HEADERS),
                        zip(editors, (wide, slanted), strict=True),
                    )
                )
            assert all(answer.is_success for answer in answers)
            state = reader.get(f"{BASE}/floors/{floor.id}").json()
            found = state["rooms"][0]
            box = (found["x"], found["y"], found["w"], found["h"])
            assert box == ((20, 20, 60, 24) if found["corners"] else (10, 10, 60, 40))
            spot = state["workplaces"][0]
            assert (round(spot["x"], 1), round(spot["y"], 1)) == (38, 22)
        assert editor.put(
            room_url, json={**shifted, "corners": corners}, headers=HEADERS
        ).is_success

        # Leere Liste: wieder ein Rechteck
        floor_now = editor.put(room_url, json={**shifted, "corners": []}, headers=HEADERS)
        assert floor_now.json()["rooms"][0]["corners"] is None
        entry = db.scalars(
            select(AuditLog)
            .where(AuditLog.action == "bestand.raum_geaendert")
            .order_by(AuditLog.id.desc())
        ).first()
        assert entry is not None and entry.object_id == str(room["id"])
        assert entry.details is not None
        assert entry.details["vorher"]["ecken"] == corners
        assert entry.details["nachher"]["ecken"] is None
    finally:
        db.expire_all()
        rooms = db.scalars(select(InventoryRoom).where(InventoryRoom.floor_id == floor.id)).all()
        for row in rooms:
            for seat in db.scalars(
                select(InventoryWorkplace).where(InventoryWorkplace.room_id == row.id)
            ):
                db.delete(seat)
            db.flush()
            db.delete(row)
        db.flush()
        db.delete(floor)
        db.commit()
