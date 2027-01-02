"""Geräte auf dem Grundriss: Punkt im Raum, Wechsel des Raums, Rechte je Quelle."""

import json
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_rack_room_devices import COPPER, INTERN, Office
from tests.test_racks import ADMIN, PLACES, PREFIX, READER, STOCK, _clean
from werkbank.modules.inventory.models import (
    InventoryEvent,
    InventoryHardware,
    InventoryLoan,
    InventoryLoanItem,
    InventoryRoom,
    InventoryWorkplace,
)
from werkbank.modules.racks.models import RackCable, RackDevice
from werkbank.modules.racks.plan_models import PlanDevice, PlanPlace

pytestmark = pytest.mark.db
BASE = "/grundriss"


class Plan(Office):
    """Die Räume liegen nebeneinander, damit eine Stelle eindeutig ist."""

    def __init__(self, db: Session, client: TestClient) -> None:
        super().__init__(db, client)
        for name, x in (("2.14", 10.0), ("2.17", 40.0)):
            room = db.get_one(InventoryRoom, self.rooms[name])
            room.x, room.y, room.w, room.h = x, 20.0, 20.0, 40.0
        db.commit()
        self.login([*ADMIN, *STOCK])

    def stock(self, name: str, room: str | None = "2.14", **more: Any) -> int:
        row = self.hardware(name, **more)
        row.room_id = self.rooms[room] if room else None
        self.db.commit()
        return row.id

    def list(self, floor: int | None = None) -> dict[str, dict[str, Any]]:
        found = self.send("get", f"{BASE}/etagen/{floor or self.floor}")
        for entry in found:
            entry["name"] = entry["name"].removeprefix(f"{PREFIX} ")
        assert len({entry["name"] for entry in found}) == len(found)
        return {entry["name"]: entry for entry in found}

    def put(
        self,
        source: str,
        device: int,
        at: tuple[float, float] | None,
        room: str = "2.14",
        before: str = "2.14",
        code: int = 200,
        **more: Any,
    ) -> Any:
        x, y = at or (None, None)
        body = {"room_id": self.rooms[room], "before_room_id": self.rooms[before], "x": x, "y": y}
        return self.send("put", f"{BASE}/{source}/{device}", {**body, **more}, code)

    def row(self, device: int) -> RackDevice:
        self.db.expire_all()
        return self.db.get_one(RackDevice, device)

    def ware(self, device: int) -> InventoryHardware:
        self.db.expire_all()
        return self.db.get_one(InventoryHardware, device)


@pytest.fixture
def plan(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Plan]:
    _clean(db_session)
    yield Plan(db_session, client_for(make_app(settings_with_key(tmp_path))))
    db_session.rollback()
    _clean(db_session)


def _spot(entry: dict[str, Any]) -> tuple[float | None, float | None]:
    return entry["x"], entry["y"]


def test_set_move_and_take_away(plan: Plan) -> None:
    ware, desk = plan.stock("Drucker"), plan.desk()
    seen = plan.list()
    assert {seen["Drucker"]["source"], seen["BS-1"]["source"]} == {"bestand", "infrastruktur"}
    assert _spot(seen["Drucker"]) == _spot(seen["BS-1"]) == (None, None)
    for source, device, name in (("bestand", ware, "Drucker"), ("infrastruktur", desk, "BS-1")):
        plan.put(source, device, (15, 30))
        assert _spot(plan.list()[name]) == (15, 30)
        row = plan.ware(device) if source == "bestand" else plan.row(device)
        assert (row.point_x, row.point_y) == (25, 25)
        plan.put(source, device, (16, 31))
        plan.put(source, device, None)
        assert _spot(plan.list()[name]) == (None, None)
        assert plan.list()[name]["room_id"] == plan.rooms["2.14"]
    query = select(InventoryEvent.text).where(InventoryEvent.hardware_id == ware)
    assert list(plan.db.scalars(query.order_by(InventoryEvent.id))) == [
        "Auf dem Grundriss eingezeichnet",
        "Auf dem Grundriss verschoben",
        "Vom Grundriss genommen",
    ]
    history = plan.send("get", f"/geraete/{desk}/verlauf")
    place = {"feld": "Grundriss", "vorher": "", "nachher": "25 % von links, 25 % von oben im Raum"}
    assert place in [change for entry in history for change in entry["changes"]]


def test_other_room(plan: Plan) -> None:
    """Der Raum am Gerät wechselt mit; „Rückgängig“ stellt beides wieder her"""
    ware, desk = (
        plan.stock("Drucker"),
        plan.device("BS-1", "switch", place=plan.at("2.14", "Regal")),
    )
    plan.put("bestand", ware, (15, 30))
    plan.put("infrastruktur", desk, (15, 30))
    for source, device, name in (("bestand", ware, "Drucker"), ("infrastruktur", desk, "BS-1")):
        plan.put(source, device, (50, 40), "2.17")
        seen = plan.list()[name]
        assert seen["room_id"] == plan.rooms["2.17"] and _spot(seen) == (50, 40)
        assert seen["spot"] == ""
        # Wer noch den alten Stand sieht, stellt nichts um
        plan.put(source, device, (15, 30), code=409)
        more: dict[str, Any] = {"spot": "Regal"} if source == "infrastruktur" else {}
        plan.put(source, device, (15, 30), "2.14", "2.17", **more)
        seen = plan.list()[name]
        assert seen["room_id"] == plan.rooms["2.14"] and _spot(seen) == (15, 30)
    assert plan.list()["BS-1"]["spot"] == "Regal"


def test_bad_places(plan: Plan) -> None:
    ware, desk = plan.stock("Drucker"), plan.desk()
    for source, device in (("bestand", ware), ("infrastruktur", desk)):
        # Außerhalb des genannten Raums, halbe Angabe, keine Zahl, fremde Nummer
        plan.put(source, device, (80, 80), code=409)
        ids = {"room_id": plan.rooms["2.14"], "before_room_id": plan.rooms["2.14"]}
        path = f"{BASE}/{source}/{device}"
        for wrong in ({"x": 15}, {"x": 15, "y": None}, {"x": 101, "y": 1}, {"x": "a", "y": 1}):
            plan.send("put", path, {**ids, **wrong}, 422)
        plan.send("put", path, {**ids, "room_id": 999_999, "x": 15, "y": 30}, 409)
        plan.put(source, 999_999, (15, 30), code=404)
    plan.send("get", f"{BASE}/etagen/999999", None, 404)
    assert plan.ware(ware).point_x is None and plan.row(desk).point_x is None


def test_point_goes_with_the_room(plan: Plan) -> None:
    """Anderer Raum, Rack oder Arbeitsplatz: Der Punkt gilt nicht mehr"""
    desk = plan.desk()
    plan.put("infrastruktur", desk, (15, 30))
    plan.move(desk, plan.at("2.14", "Fensterbank"))
    assert _spot(plan.list()["BS-1"]) == (15, 30)
    plan.move(desk, {"rack_id": plan.racks[0], "unit": 3})
    assert plan.row(desk).point_x is None and "BS-1" not in plan.list()
    plan.move(desk, plan.at("2.14"))
    assert _spot(plan.list()["BS-1"]) == (None, None)
    ware = plan.stock("Drucker")
    plan.put("bestand", ware, (15, 30))
    row = plan.ware(ware)
    row.room_id = plan.rooms["2.17"]
    plan.db.commit()
    assert plan.ware(ware).point_x is None
    plan.put("bestand", ware, (50, 30), "2.17", "2.17")
    plan.ware(ware).position_id = plan.position("RT-1")
    plan.db.commit()
    assert plan.ware(ware).point_x is None and "Drucker" not in plan.list()
    plan.put("bestand", ware, (50, 30), "2.17", "2.17", 409)
    plan.ware(ware).position_id = None
    plan.db.commit()


def test_point_stays_when_the_room_changes_shape(plan: Plan) -> None:
    ware, desk = plan.stock("Drucker"), plan.desk()
    plan.put("bestand", ware, (15, 30))
    plan.put("infrastruktur", desk, (20, 50))
    plan.login([*ADMIN, *STOCK, *PLACES])
    body = {"name": "2.14", "x": 10, "y": 20, "w": 28, "h": 60}
    path = f"/api/inventory/rooms/{plan.rooms['2.14']}"
    plan.send("put", path, body)
    seen = plan.list()
    assert _spot(seen["Drucker"]) == (15, 30) and _spot(seen["BS-1"]) == (20, 50)
    # Nur verschoben: Die Geräte wandern mit
    plan.send("put", path, {**body, "x": 11, "y": 25})
    assert _spot(plan.list()["Drucker"]) == (16, 35)


def test_each_device_once(plan: Plan) -> None:
    """Verknüpft, verliehen, im Rack oder als Access Point eingezeichnet"""
    linked = plan.stock("Server Büro")
    desk = plan.desk(hardware_id=linked)
    plan.put("infrastruktur", desk, (15, 30))
    assert set(plan.list()) == {"BS-1"}
    plan.put("bestand", linked, (15, 30), code=409)
    # Ohne Racks-Recht steht dasselbe Gerät unter seinem Namen im Bestand da, mit demselben Punkt
    plan.login(STOCK, "nur-bestand")
    seen = plan.list()
    assert set(seen) == {"Server Büro"} and _spot(seen["Server Büro"]) == (15, 30)
    assert seen["Server Büro"]["can_edit"] is False
    plan.login([*ADMIN, *STOCK])
    plan.move(desk, {"rack_id": plan.racks[0], "unit": 3})
    plan.ware(linked).room_id = plan.rooms["2.14"]
    plan.db.commit()
    assert plan.list() == {}
    plan.put("bestand", linked, (15, 30), code=409)
    hung = plan.stock("Access Point", serial="AP-SERIE-1")
    assert set(plan.list()) == {"Access Point"}
    device = PlanDevice(source="hand", serial="ap-serie-1")
    plan.db.add(device)
    plan.db.flush()
    place = PlanPlace(name="AP-FLOORTEST", floor_id=plan.floor, device_id=device.id)
    plan.db.add(place)
    plan.db.commit()
    assert plan.list() == {}
    plan.db.delete(place)
    plan.db.flush()
    plan.db.delete(device)
    loan = InventoryLoan(
        number="RT-VL-1",
        person_oid="p",
        person_name="Ina Beispiel",
        issued_on=date(2026, 1, 1),
        due_on=date(2099, 1, 1),
    )
    plan.db.add(loan)
    plan.db.flush()
    plan.db.add(InventoryLoanItem(loan_id=loan.id, hardware_id=hung))
    plan.db.commit()
    try:
        assert plan.list() == {}
        plan.put("bestand", hung, (15, 30), code=409)
    finally:
        plan.db.execute(delete(InventoryLoanItem).where(InventoryLoanItem.loan_id == loan.id))
        plan.db.execute(delete(InventoryLoan).where(InventoryLoan.id == loan.id))
        plan.db.commit()


def test_rights_per_source(plan: Plan) -> None:
    own, other = plan.areas()
    plan.login([*ADMIN, *STOCK])
    ware = plan.stock("Drucker")
    desk, foreign = plan.desk(area_id=own), plan.desk("BS-2", area_id=other)
    # „rack-a“ pflegt den Bereich A, „leser“ keinen
    for oid, roles, names, writes in (
        ("leser", READER, {"BS-1", "BS-2"}, set()),
        ("leser", ["Bestand.Reader"], {"Drucker"}, set()),
        ("leser", [*READER, "Bestand.Reader"], {"BS-1", "BS-2", "Drucker"}, set()),
        ("leser", STOCK, {"Drucker"}, {"Drucker"}),
        ("rack-a", READER, {"BS-1", "BS-2"}, {"BS-1"}),
        ("rack-a", [*READER, *STOCK], {"BS-1", "BS-2", "Drucker"}, {"BS-1", "Drucker"}),
    ):
        plan.login(roles, oid)
        seen = plan.list()
        assert set(seen) == names, roles
        assert {name for name, entry in seen.items() if entry["can_edit"]} == writes, roles
        assert INTERN not in json.dumps(seen, ensure_ascii=False)
        for name, source, device in (
            ("Drucker", "bestand", ware),
            ("BS-1", "infrastruktur", desk),
            ("BS-2", "infrastruktur", foreign),
        ):
            plan.put(source, device, (15, 30), code=200 if name in writes else 403)
    for roles in (PLACES, ["Standorte.Reader"]):
        plan.login(roles)
        plan.send("get", f"{BASE}/etagen/{plan.floor}", None, 403)
        plan.put("bestand", ware, (15, 30), code=403)
        plan.put("infrastruktur", desk, (15, 30), code=403)
        plan.send("get", f"{BASE}/infrastruktur/{desk}/umzug/{plan.rooms['2.17']}", None, 403)
    plan.client.cookies.clear()
    plan.send("get", f"{BASE}/etagen/{plan.floor}", None, 401)


def test_cables_only_after_asking(plan: Plan) -> None:
    """Kabel, die am neuen Ort nicht mehr stecken könnten, gehen nur mit Bestätigung"""
    device = plan.desk("PF-9", "2.14", "patchfeld")
    plan.send("put", f"/geraete/{device}/anschluesse", COPPER)
    near = plan.desk("PF-8", "2.14", "patchfeld")
    plan.send("put", f"/geraete/{near}/anschluesse", COPPER)
    plan.plug(plan.pid(device, "1"), plan.pid(near, "1"))
    room = plan.rooms["0.03"]
    count = plan.send("get", f"{BASE}/infrastruktur/{device}/umzug/{room}")["cables"]
    assert count == 1
    plan.put("infrastruktur", device, (5, 5), "0.03", code=409)
    assert plan.count(RackCable) == 1 and plan.row(device).room_id == plan.rooms["2.14"]
    # Im selben Raum bleibt alles stecken
    plan.put("infrastruktur", device, (15, 30))
    assert plan.count(RackCable) == 1
    plan.put("infrastruktur", device, (5, 5), "0.03", cables=1)
    assert plan.count(RackCable) == 0 and plan.row(device).room_id == room


def test_point_set_meanwhile(plan: Plan) -> None:
    """Wer den Raum ändert, ohne den neuen Punkt zu kennen, nimmt ihn trotzdem weg."""
    ware, device = plan.stock("Display"), plan.device("Switch", place=plan.at("2.14"))
    other = Session(plan.db.get_bind())
    with other:
        rows: list[InventoryHardware | RackDevice] = [
            other.get_one(InventoryHardware, ware),
            other.get_one(RackDevice, device),
        ]
        assert [row.point_x for row in rows] == [None, None]
        plan.put("bestand", ware, (12, 30))
        plan.put("infrastruktur", device, (14, 30))
        for row in rows:
            row.room_id = plan.rooms["2.17"]
        other.commit()
    for row in (plan.ware(ware), plan.row(device)):
        assert (row.room_id, row.point_x, row.point_y) == (plan.rooms["2.17"], None, None)


def test_reshape_while_others_work(plan: Plan) -> None:
    """Raum umformen, während jemand Geräte zuordnet, setzt oder gesammelt umstellt: nie 500."""
    plan.login([*ADMIN, *STOCK, "Standorte.Admin"])
    db, room = plan.db, plan.rooms["2.14"]
    wares = [plan.stock(f"Display {number}") for number in range(3)]
    desk = InventoryWorkplace(number=f"{PREFIX}-P1", room_id=room, spot_x=50, spot_y=50)
    db.add(desk)
    db.commit()
    desk_id = desk.id

    def code(method: str, path: str, body: dict[str, Any]) -> int:
        answer = plan.client.request(method, path, json=body, headers=HEADERS)
        return int(answer.status_code)

    def reshape(width: float) -> int:
        body = {"name": "2.14", "x": 10, "y": 20, "w": width, "h": 40}
        return code("PUT", f"/api/inventory/rooms/{room}", body)

    def hold(ware: int) -> int:
        body = {"workplace_id": desk_id, "room_id": room, "before_room_id": room}
        return code("PUT", f"/api/inventory/hardware/{ware}/holder", body)

    def spot(ware: int) -> int:
        body = {"room_id": room, "before_room_id": room, "x": 12, "y": 30}
        return code("PUT", f"/api/racks{BASE}/bestand/{ware}", body)

    def bulk(_: int) -> int:
        body = {"ids": wares, "action": "setzen", "field": "room_id", "value": ""}
        return code("POST", "/api/inventory/hardware/bulk/apply", body)

    try:
        with ThreadPoolExecutor(8) as pool:
            for number in range(8):
                db.execute(
                    update(InventoryHardware)
                    .where(InventoryHardware.id.in_(wares))
                    .values(workplace_id=None, room_id=room, point_x=50, point_y=50)
                )
                db.commit()
                jobs = [
                    pool.submit(reshape, 15 + number),
                    pool.submit(hold, wares[0]),
                    pool.submit(reshape, 16 + number),
                    pool.submit(spot, wares[1]),
                    pool.submit(bulk, 0),
                    pool.submit(hold, wares[2]),
                ]
                codes = {job.result() for job in jobs}
                assert codes <= {200, 409}, codes
    finally:
        db.execute(
            update(InventoryHardware)
            .where(InventoryHardware.id.in_(wares))
            .values(workplace_id=None)
        )
        db.execute(delete(InventoryWorkplace).where(InventoryWorkplace.id == desk_id))
        db.commit()
