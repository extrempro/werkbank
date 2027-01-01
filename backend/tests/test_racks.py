"""Racks & Kabel: Racks, Geräte, Anschlüsse, Modelle, Bereiche und Rechte."""

import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, login_as, make_app
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog, User
from werkbank.core.permissions import levels_from_roles, roles_from_levels
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.db import get_sessionmaker
from werkbank.modules.inventory.models import (
    InventoryCity,
    InventoryDepartment,
    InventoryEvent,
    InventoryFloor,
    InventoryFloorPlan,
    InventoryHardware,
    InventoryKind,
    InventoryNumberRange,
    InventoryPosition,
    InventoryRoom,
    InventorySection,
    InventorySite,
    InventoryWorkplace,
    InventoryWorkplacePosition,
)
from werkbank.modules.inventory.personnel_list import usage
from werkbank.modules.network.models import NetArea, NetHost, NetParent, NetSubnet, NetVlan
from werkbank.modules.racks.bulk_api import move_position
from werkbank.modules.racks.common import he_text, lock_racks
from werkbank.modules.racks.devices import ROOM_DIFFERS
from werkbank.modules.racks.models import (
    Rack,
    RackCable,
    RackCassette,
    RackDevice,
    RackField,
    RackHistory,
    RackModel,
    RackPort,
    RackRun,
    RackStack,
)
from werkbank.modules.racks.places import in_the_way, top_units, used_units
from werkbank.modules.racks.plan_models import PlanDevice, PlanPlace, PlanPlaceHistory
from werkbank.modules.racks.room_names import NO_NUMBER, open_name

READER = ["Racks.Reader"]
EDITOR = ["Racks.Reader", "Racks.Editor"]
ADMIN = ["Racks.Reader", "Racks.Editor", "Racks.Admin"]
PLACES = ["Standorte.Reader", "Standorte.Admin"]
STOCK = ["Bestand.Reader", "Bestand.Editor"]
PREFIX = "RACKTEST"
RACK_KEYS = ("rack_server", "rack_verteiler", "access_point")


# --- ohne Datenbank -------------------------------------------------------------------------


def test_levels() -> None:
    assert levels_from_roles(EDITOR) == {"racks": 2}
    assert roles_from_levels({"racks": 3}) == sorted(ADMIN)


def test_places() -> None:
    def device(unit: float, units: float, side: str, half: bool) -> RackDevice:
        return RackDevice(name=f"{unit}", unit=unit, units=units, side=side, half_depth=half)

    full = device(10, 2, "vorn", False)
    front = device(5, 1, "vorn", True)
    rows = [full, front]
    assert used_units(rows) == 3 and top_units(rows) == 11 and top_units([]) == 0
    # Ganze Tiefe belegt beide Seiten, auch angeschnitten
    assert in_the_way(rows, 11, 1, "hinten", True) is full
    assert in_the_way(rows, 9, 2, "hinten", False) is full
    assert in_the_way(rows, 12, 1, "vorn", False) is None
    # Halbe Tiefe: die andere Seite bleibt frei, aber nur für ein Gerät halber Tiefe
    assert in_the_way(rows, 5, 1, "hinten", True) is None
    assert in_the_way(rows, 5, 1, "vorn", True) is front
    assert in_the_way(rows, 5, 1, "hinten", False) is front


def test_half_units() -> None:
    def device(unit: float, units: float) -> RackDevice:
        return RackDevice(name=f"{unit}", unit=unit, units=units, side="vorn", half_depth=False)

    low, high = device(4, 1.5), device(5.5, 0.5)
    rows = [low, high]
    # Beide teilen sich HE 5: unten der Rest des einen, oben das andere
    assert used_units(rows) == 2 and top_units(rows) == 5
    assert in_the_way([low], 5.5, 0.5, "vorn", False) is None
    assert in_the_way(rows, 5, 1, "vorn", False) is low
    assert in_the_way(rows, 5.5, 1, "vorn", False) is high
    assert in_the_way(rows, 6, 1, "vorn", False) is None
    assert top_units([device(5, 1.5)]) == 5.5
    assert [he_text(value) for value in (12, 12.0, 12.5)] == ["12", "12", "12,5"]


# --- mit Datenbank --------------------------------------------------------------------------


def _clean(db: Session) -> None:
    db.rollback()
    for table in (
        PlanPlaceHistory,
        PlanPlace,
        PlanDevice,
        RackHistory,
        RackPort,
        RackRun,
        RackCassette,
        RackCable,
        RackDevice,
        RackStack,
        Rack,
        RackField,
        NetHost,
        NetSubnet,
        NetParent,
        NetVlan,
        NetArea,
    ):
        db.execute(delete(table))
    db.execute(delete(RackModel).where(RackModel.name.like(f"{PREFIX}%")))
    db.execute(delete(InventoryHardware).where(InventoryHardware.name.like(f"{PREFIX}%")))
    db.execute(delete(InventoryHardware).where(InventoryHardware.hostname.like(f"{PREFIX}%")))
    db.execute(delete(InventoryPosition).where(InventoryPosition.number.like(f"{PREFIX}%")))
    for city in db.scalars(select(InventoryCity).where(InventoryCity.name == PREFIX)).all():
        sites = select(InventorySite.id).where(InventorySite.city_id == city.id)
        sections = select(InventorySection.id).where(InventorySection.site_id.in_(sites))
        floors = select(InventoryFloor.id).where(InventoryFloor.section_id.in_(sections))
        db.execute(delete(InventoryRoom).where(InventoryRoom.floor_id.in_(floors)))
        db.execute(delete(InventoryFloor).where(InventoryFloor.section_id.in_(sections)))
        db.execute(delete(InventorySection).where(InventorySection.site_id.in_(sites)))
        db.execute(delete(InventorySite).where(InventorySite.city_id == city.id))
        db.delete(city)
    db.execute(delete(InventoryKind).where(InventoryKind.name == PREFIX))
    db.execute(delete(InventoryDepartment).where(InventoryDepartment.name.like(f"{PREFIX}%")))
    db.execute(delete(InventoryNumberRange).where(InventoryNumberRange.key.in_(RACK_KEYS)))
    db.commit()


class World:
    """Etage mit Serverraum, Verteiler und Büro, dazu ein Client mit Kurzformen."""

    def __init__(self, db: Session, client: TestClient) -> None:
        self.db, self.client = db, client
        city = InventoryCity(name=PREFIX)
        db.add(city)
        db.flush()
        site = InventorySite(city_id=city.id, name="Standort A")
        db.add(site)
        db.flush()
        section = InventorySection(site_id=site.id, name="Gebäude A")
        db.add(section)
        db.flush()
        floor = InventoryFloor(section_id=section.id, name="UG")
        db.add(floor)
        db.flush()
        self.floor = floor.id
        self.rooms = {}
        for name, kind in (("Server", "serverraum"), ("Verteiler", "verteiler"), ("Büro", "")):
            room = InventoryRoom(floor_id=floor.id, name=name, kind=kind, x=1, y=1, w=9, h=9)
            db.add(room)
            db.flush()
            self.rooms[name] = room.id
        db.commit()

    def send(self, method: str, path: str, body: Any = None, code: int = 200) -> Any:
        url = path if path.startswith("/api") else f"/api/racks{path}"
        response = self.client.request(method, url, json=body, headers=HEADERS)
        assert response.status_code == code, (method, path, response.status_code, response.text)
        if response.headers["content-type"].startswith("application/json"):
            return response.json()
        return response.content

    def login(self, roles: list[str], oid: str = "rack-pflege") -> None:
        login_as(self.client, roles, oid=oid)

    def model(self, kind: str) -> int:
        """Eins der mitgelieferten Modelle dieser Art."""
        query = select(RackModel.id).where(RackModel.kind == kind).order_by(RackModel.id)
        return int(self.db.scalars(query).all()[0])

    def rack(self, name: str = "A1", room: str = "Server", **more: Any) -> int:
        body = {"room_id": self.rooms[room], "name": name, "units": 42, **more}
        return int(self.send("post", "/rack", body)["id"])

    def device(self, name: str, kind: str = "server", code: int = 200, **more: Any) -> Any:
        body = {"name": name, "model_id": self.model(kind), **more}
        return self.send("post", "/geraete", body, code).get("id")

    def hardware(self, name: str, **more: Any) -> InventoryHardware:
        kind = self.db.scalars(select(InventoryKind).where(InventoryKind.name == PREFIX)).first()
        if kind is None:
            kind = InventoryKind(name=PREFIX)
            self.db.add(kind)
            self.db.flush()
        row = InventoryHardware(kind_id=kind.id, name=f"{PREFIX} {name}", hostname=name, **more)
        self.db.add(row)
        self.db.commit()
        return row

    def position(self, number: str) -> int:
        row = InventoryPosition(number=f"{PREFIX}-{number}", name="Netzwerk", person_text="Ina B.")
        self.db.add(row)
        self.db.commit()
        return row.id

    def user(self, oid: str) -> str:
        found = self.db.scalars(select(User.id).where(User.entra_oid == f"test:{oid}")).one()
        return str(found)

    def areas(self) -> tuple[int, int]:
        """Bereiche A (für „rack-a“, nur Leser) und B (für niemanden); danach ist A dran."""
        self.login(READER, "rack-a")
        self.login(["Netz.Reader", "Netz.Editor", "Netz.Admin"], "rack-netz")
        grants = [{"user_id": self.user("rack-a")}]
        body: dict[str, Any] = {"name": "A", "grants": grants}
        self.send("post", "/api/netz/bereiche", body, 201)
        areas = self.send("post", "/api/netz/bereiche", {"name": "B"}, 201)["areas"]
        ids = {area["name"]: area["id"] for area in areas}
        return ids["A"], ids["B"]


@pytest.fixture
def world(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[World]:
    _clean(db_session)
    yield World(db_session, client_for(make_app(settings_with_key(tmp_path))))
    _clean(db_session)


@pytest.mark.db
def test_device_names_its_site(world: World) -> None:
    """Für die Marke am Gerät; ohne Platz im Rack gibt es keinen Standort"""
    world.login(ADMIN)
    mounted = world.device("SRV-1", place={"rack_id": world.rack(), "unit": 1})
    loose = world.device("SRV-2")
    site = world.send("get", f"/geraete/{mounted}")["site_ref"]
    assert site["name"] == f"Standort A, {PREFIX}" and site["color"]
    assert site in world.send("get", "/geraete")["sites"]
    assert world.send("get", f"/geraete/{loose}")["site_ref"] is None


@pytest.mark.db
def test_who_may_what(world: World) -> None:
    world.login(ADMIN)
    rack = world.rack()
    device = world.device("SRV-1", place={"rack_id": rack, "unit": 1})
    group = world.send("get", f"/geraete/{device}")["ports"][0]
    port, model = group["ports"][0]["id"], world.model("server")
    rack_body = {"room_id": world.rooms["Server"], "name": "X", "units": 10}
    model_body = {"name": f"{PREFIX} Neu", "kind": "server"}
    device_body = {"name": "SRV-1", "kind": "server", "units": 1}
    field = world.send("post", "/felder", {"name": "Support-Nummer", "kinds": ["server"]})["id"]
    writes: list[tuple[str, str, Any]] = [
        ("post", "/rack", rack_body),
        ("put", f"/rack/{rack}", rack_body),
        ("delete", f"/rack/{rack}", None),
        ("post", "/geraete", {"name": "SRV-2", "model_id": model}),
        ("put", f"/geraete/{device}", device_body),
        ("put", f"/geraete/{device}/platz", {"place": None}),
        ("put", f"/geraete/{device}/infos", {"note": "x"}),
        ("put", f"/geraete/{device}/anschluesse", {"groups": []}),
        ("put", f"/anschluesse/{port}", {"label": "x"}),
        ("put", f"/geraete/{device}/adressen/intern/1", {}),
        ("delete", f"/geraete/{device}/adressen/intern/1", None),
        ("delete", f"/geraete/{device}", None),
        ("post", "/modelle", model_body),
        ("get", "/raum/1/rackname", None),
        ("get", "/auswahl/hardware?q=ab", None),
        ("get", "/auswahl/adressen?q=ab", None),
        ("post", "/bulk/preview", {"ids": [rack], "action": "loeschen"}),
        ("post", "/bulk/apply", {"ids": [rack], "action": "loeschen"}),
        ("post", "/geraete/bulk/preview", {"ids": [device], "action": "loeschen"}),
        ("post", "/geraete/bulk/apply", {"ids": [device], "action": "loeschen"}),
    ]
    manage: list[tuple[str, str, Any]] = [
        ("put", f"/modelle/{model}", model_body),
        ("delete", f"/modelle/{model}", None),
        ("post", "/felder", {"name": "Neu", "kinds": ["server"]}),
        ("put", f"/felder/{field}", {"name": "Neu", "kinds": ["server"]}),
        ("delete", f"/felder/{field}", None),
    ]
    reads: list[tuple[str, str, Any]] = [
        ("get", "", None),
        ("get", f"/raum/{world.rooms['Server']}", None),
        ("get", f"/rack/{rack}/verlauf", None),
        ("get", "/geraete", None),
        ("get", f"/geraete/{device}", None),
        ("get", f"/geraete/{device}/verlauf", None),
        ("get", "/hardware/1", None),
        ("get", "/modelle", None),
        ("post", "/export", {"ids": None}),
        ("post", "/geraete/export", {"ids": None}),
    ]
    # „Pflegen“ ändert weder Modelle noch eigene Felder
    world.login(EDITOR, "rack-editor")
    for method, path, body in manage:
        world.send(method, path, body, 403)
    world.login(READER, "rack-leser")
    for method, path, body in writes + manage:
        world.send(method, path, body, 403)
    for method, path, body in reads:
        world.send(method, path, body)
    data = world.send("get", "")
    assert not data["can_create"] and not data["can_manage"] and not data["racks"][0]["can_edit"]
    # Andere Rechte helfen nicht, auch nicht „Netz“ mit Verwalten
    world.login([*STOCK, "Netz.Reader", "Netz.Editor", "Netz.Admin"], "rack-fremd")
    floor = f"/etage/{world.floor}"
    plans: list[tuple[str, str, Any]] = [("get", floor, None), ("get", f"{floor}/plan", None)]
    plans.append(("get", "/standorte", None))
    for method, path, body in writes + manage + reads + plans:
        world.send(method, path, body, 403)
    world.db.expire_all()
    assert world.db.scalars(select(Rack.name)).all() == ["A1"]
    assert world.db.scalars(select(RackDevice.name)).all() == ["SRV-1"]


@pytest.mark.db
def test_racks_only_in_technical_rooms(world: World) -> None:
    world.login([*EDITOR, *PLACES])
    body = {"room_id": world.rooms["Büro"], "name": "A1", "units": 42}
    world.send("post", "/rack", body, 422)
    rack = world.rack()
    # Gleicher Name: im selben Raum nicht, in einem anderen schon
    world.send("post", "/rack", {**body, "room_id": world.rooms["Server"], "name": "a1"}, 409)
    world.rack("A1", "Verteiler")
    server = f"/api/inventory/rooms/{world.rooms['Server']}"
    room = {"name": "Server", "x": 1, "y": 1, "w": 9, "h": 9}
    world.send("put", server, {**room, "kind": ""}, 409)
    world.send("put", server, {**room, "kind": "lager"}, 422)
    # Ohne Angabe bleibt die Art, etwa beim Verschieben im Grundriss
    floor = world.send("put", server, room)
    assert {r["name"]: r["kind"] for r in floor["rooms"]}["Server"] == "serverraum"
    world.send("delete", server, None, 409)
    # Das Büro taucht für Racks nicht auf
    names = [room["name"] for room in world.send("get", "")["rooms"]]
    assert names == ["Server", "Verteiler"]
    world.send("get", f"/raum/{world.rooms['Büro']}", None, 404)
    world.send("delete", f"/rack/{rack}")
    world.send("put", server, {**room, "kind": ""})
    world.send("delete", server)


@pytest.mark.db
def test_half_heights(world: World) -> None:
    world.login(ADMIN)
    rack = world.rack(units=10)
    body = {"name": f"{PREFIX} Leiste", "kind": "leiste", "units": 1.5}
    model = world.send("post", "/modelle", body)["id"]
    for wrong in (0, 0.25, 1.3, 60.5, "1,5"):
        world.send("post", "/modelle", {**body, "name": f"{PREFIX} X", "units": wrong}, 422)
    place = {"rack_id": rack, "unit": 2.5}
    device = world.device("PDU-1", model_id=model, place=place)
    # HE 2 ist unten halb frei, HE 4 beginnt frei
    half = world.device("BL-1", kind="leiste", place={"rack_id": rack, "unit": 4})
    text = world.send("post", "/geraete", {"name": "X", "model_id": model, "place": place}, 409)
    assert "HE 2,5" in text["detail"]
    for unit in (0.5, 2.3, None):
        world.send("put", f"/geraete/{half}/platz", {"place": {**place, "unit": unit}}, 422)
    size = {"name": "BL-1", "kind": "leiste", "units": 0.5}
    world.send("put", f"/geraete/{half}", size)
    world.send("put", f"/geraete/{half}/platz", {"place": {**place, "unit": 2}})
    world.send("put", f"/geraete/{half}/platz", {"place": {**place, "unit": 10.5}})
    # „Rückgängig“ überschreibt nicht, was inzwischen jemand anderes geändert hat
    stale = {"place": {**place, "unit": 8}, "before": {**place, "unit": 2}}
    world.send("put", f"/geraete/{half}/platz", stale, 409)
    again = {"place": {**place, "unit": 10.5}, "before": {**place, "unit": 10.5}}
    world.send("put", f"/geraete/{half}/platz", again)
    # „Einbauen“ aus der Rackansicht (vorher ohne Rack) versetzt nichts, was schon sitzt
    path = f"/geraete/{half}/platz"
    world.send("put", path, {"place": {**place, "unit": 8}, "before": None}, 409)
    world.send("put", path, {"place": None})
    world.send("put", path, {**again, "before": None})
    room = world.send("get", f"/raum/{world.rooms['Server']}")
    [view] = room["racks"]
    assert view["rack"]["used"] == 2
    assert [(d["name"], d["unit"], d["units"]) for d in view["devices"]] == [
        ("BL-1", 10.5, 0.5),
        ("PDU-1", 2.5, 1.5),
    ]
    assert all(d["can_edit"] for d in view["devices"])
    # Ein halb belegtes HE 10 zählt beim Verkleinern
    shorter = {"room_id": world.rooms["Server"], "name": "A1", "units": 9}
    assert "Höheneinheit 10 " in world.send("put", f"/rack/{rack}", shorter, 409)["detail"]
    history = str(world.send("get", f"/geraete/{device}/verlauf"))
    assert "HE 2,5" in history and "1,5 HE" in history
    world.login(READER, "rack-leser")
    [view] = world.send("get", f"/raum/{world.rooms['Server']}")["racks"]
    assert not any(d["can_edit"] for d in view["devices"])


@pytest.mark.db
def test_mounting(world: World) -> None:
    world.login(EDITOR)
    rack = world.rack(units=10)
    first = world.device("SRV-1", place={"rack_id": rack, "unit": 3})
    for unit, code in ((3, 409), (11, 409), (0, 422), (4, 200)):
        world.device(f"SRV-X{unit}", place={"rack_id": rack, "unit": unit}, code=code)
    # Fehlgeschlagenes hinterlässt nichts
    assert world.db.scalar(select(func.count()).select_from(RackDevice)) == 2
    # Zwei Patchfelder teilen sich eine Höheneinheit, vorn und hinten
    front = {"rack_id": rack, "unit": 9, "side": "vorn"}
    panel = world.device("PF-1", "patchfeld", place=front)
    world.device("PF-2", "patchfeld", code=409, place=front)
    world.device("PF-2", "patchfeld", place={**front, "side": "hinten"})
    # Name ist im ganzen Bestand der Racks eindeutig, ohne Groß- und Kleinschreibung
    world.device("srv-1", code=409)
    # Größer geht nur, wenn der Platz reicht (HE 4 ist belegt)
    base = {"name": "SRV-1", "kind": "server"}
    world.send("put", f"/geraete/{first}", {**base, "units": 2}, 409)
    world.send("put", f"/geraete/{first}/platz", {"place": {"rack_id": rack, "unit": 1}})
    world.send("put", f"/geraete/{first}", {**base, "units": 3})
    # Tiefer geht nicht, solange auf der anderen Seite etwas sitzt
    full = {"name": "PF-1", "kind": "patchfeld", "units": 1, "half_depth": False}
    world.send("put", f"/geraete/{panel}", full, 409)
    view = world.send("get", f"/raum/{world.rooms['Server']}")["racks"][0]
    assert view["rack"]["used"] == 5 and view["rack"]["devices"] == 4
    assert [d["unit"] for d in view["devices"]] == [9, 9, 4, 1]
    # Kleiner als der oberste Einbau wird das Rack nicht, und löschen geht nur leer
    body = {"room_id": world.rooms["Server"], "name": "A1", "units": 8}
    world.send("put", f"/rack/{rack}", body, 409)
    world.send("put", f"/rack/{rack}", {**body, "units": 9})
    world.send("delete", f"/rack/{rack}", None, 409)
    world.send("put", f"/geraete/{first}/platz", {"place": None})
    assert world.send("get", f"/geraete/{first}")["device"]["place"] is None
    actions = [item["action"] for item in world.send("get", f"/geraete/{first}/verlauf")]
    assert actions == ["geaendert", "geaendert", "geaendert", "angelegt"]


@pytest.mark.db
def test_list_shows_the_space(world: World) -> None:
    """Belegte Plätze und der größte freie Platz am Stück, für Zeichnung und „Platz für“"""
    world.login(EDITOR)
    rack = world.rack(units=10)
    world.rack("A2", units=4)
    server = world.device("SRV-1", place={"rack_id": rack, "unit": 3})
    # Nur hinten belegt: Ein Gerät ganzer Tiefe passt dort nicht
    place = {"rack_id": rack, "unit": 8, "side": "hinten"}
    panel = world.device("PF-1", "patchfeld", place=place)
    world.device("SRV-2")
    world.login(READER, "rack-leser")
    data = world.send("get", "/api/racks")
    full, empty = sorted(data["racks"], key=lambda row: str(row["name"]))
    # Farbe und Kurzname stehen einmal je Standort, die Räume verweisen darauf
    [site] = data["sites"]
    assert site["short"] == "Standort A" and site["color"]
    assert {room["site_id"] for room in data["rooms"]} == {site["id"]}
    assert (full["gap"], full["used"]) == (4, 2)
    assert sorted(full["slots"], key=lambda slot: str(slot["name"])) == [
        {"id": panel, "name": "PF-1", "unit": 8, "units": 1, "active": False},
        {"id": server, "name": "SRV-1", "unit": 3, "units": 1, "active": True},
    ]
    assert (empty["gap"], empty["slots"]) == (4, [])
    head, *rows = sheet_rows(world.send("post", "/export", {"ids": None}))
    assert {row[0]: row[head.index("Platz am Stück")] for row in rows} == {"A1": "4", "A2": "4"}


@pytest.mark.db
def test_panel_media(world: World) -> None:
    """Nur Patchfelder sagen, ob sie Kupfer, LWL oder beides führen, auch hinten"""
    world.login(EDITOR)
    rack = world.rack(units=10)

    def ports(*kinds: str) -> list[dict[str, Any]]:
        return [
            {"kind": kind, "prefix": f"P{at}", "count": 2, "side": side, "rows": 1}
            for at, (kind, side) in enumerate(zip(kinds, ("vorn", "hinten", "vorn"), strict=False))
        ]

    cases = [
        ("PF-CU", "patchfeld", ports("kupfer"), ["kupfer"]),
        ("PF-LWL", "patchfeld", ports("lwl", "lwl"), ["lwl"]),
        ("PF-MIX", "patchfeld", ports("lwl", "kupfer", "E2000"), ["kupfer", "lwl"]),
        ("PF-LEER", "patchfeld", [], []),
        ("SW-1", "switch", ports("kupfer", "lwl"), []),
    ]
    for unit, (name, kind, groups, _) in enumerate(cases, start=1):
        model = {"name": f"{PREFIX} {name}", "kind": kind, "units": 1, "ports": groups}
        place = {"rack_id": rack, "unit": unit}
        world.send("post", "/geraete", {"name": name, "new_model": model, "place": place})
    [view] = world.send("get", f"/raum/{world.rooms['Server']}")["racks"]
    found = {device["name"]: device["media"] for device in view["devices"]}
    assert found == {name: media for name, _, _, media in cases}


@pytest.mark.db
def test_area_is_required(world: World) -> None:
    """Auch „Verwalten“ legt nichts ohne Bereich ab, sobald es einen gibt; Älteres bleibt stehen."""
    world.login(ADMIN, "rack-admin")
    assert world.send("get", "")["without_area"] is True
    rack = world.rack()
    device = world.device("ALT", place={"rack_id": rack, "unit": 1})
    a, _ = world.areas()
    world.login(ADMIN, "rack-admin")
    for path in ("", "/geraete"):
        assert world.send("get", path)["without_area"] is False
    world.device("NEU", code=422)
    room = world.send("get", "")["racks"][0]["room"]["id"]
    changed = {"room_id": room, "name": "Neu", "units": 42}
    world.send("post", "/rack", changed, 422)
    world.send("put", f"/rack/{rack}", changed, 422)
    world.send("put", f"/rack/{rack}", {**changed, "area_id": a})
    body = {"name": "ALT", "kind": "server", "units": 1}
    world.send("put", f"/geraete/{device}", body, 422)
    # Umsetzen und Geräteinfos brauchen keinen Bereich
    world.send("put", f"/geraete/{device}/platz", {"place": {"rack_id": rack, "unit": 5}})
    move = {"ids": [device], "action": "bereich", "value": None}
    world.send("post", "/geraete/bulk/preview", move, 422)
    world.send("post", "/geraete/bulk/apply", {**move, "value": a})
    world.send("put", f"/geraete/{device}", {**body, "area_id": a})


@pytest.mark.db
def test_areas(world: World) -> None:
    world.login(EDITOR)
    # Älteres ohne Bereich: angelegt, bevor es Bereiche gab
    loose = world.device("OHNE")
    world.device("OHNE-2")
    world.rack("A2")
    a, b = world.areas()
    # „Pflegen“ allein reicht mit Bereichen nicht mehr
    world.login(EDITOR)
    world.device("SRV-0", code=403)
    world.send("delete", f"/geraete/{loose}", None, 403)
    world.login(ADMIN, "rack-admin")
    rack = world.rack(area_id=b)
    foreign = world.device("FREMD", area_id=b, place={"rack_id": rack, "unit": 1})
    # A ist nur Leser, pflegt aber ihren Bereich
    world.login(READER, "rack-a")
    data = world.send("get", "")
    assert data["can_create"] and not data["without_area"]
    assert [area["name"] for area in data["own_areas"]] == ["A"]
    world.device("SRV-1", code=422)  # ohne Bereich
    world.device("SRV-1", code=403, area_id=b)
    # Eigenes Gerät darf in ein fremdes Rack
    own = world.device("SRV-1", area_id=a, place={"rack_id": rack, "unit": 5})
    body = {"name": "SRV-1", "kind": "server", "units": 1}
    world.send("put", f"/geraete/{own}", {**body, "area_id": b}, 403)
    world.send("put", f"/geraete/{own}", {**body, "area_id": None}, 422)
    port = world.send("get", f"/geraete/{foreign}")["ports"][0]["ports"][0]["id"]
    for method, path, payload in (
        ("put", f"/geraete/{foreign}/platz", {"place": None}),
        ("put", f"/geraete/{foreign}/infos", {}),
        ("put", f"/geraete/{foreign}/anschluesse", {"groups": []}),
        ("put", f"/anschluesse/{port}", {"label": "x"}),
        ("delete", f"/geraete/{foreign}", None),
        ("delete", f"/rack/{rack}", None),
    ):
        world.send(method, path, payload, 403)
    change = {"ids": [own, foreign, 999_999], "action": "ausbauen"}
    preview = world.send("post", "/geraete/bulk/preview", change)
    assert preview["affected"] == 1 and len(preview["groups"]) == 3
    result = world.send("post", "/geraete/bulk/apply", change)
    assert result["affected"] == 1 and result["skipped"] == 2
    # Der Bereich lässt sich erst löschen, wenn nichts mehr dazugehört
    world.login(["Netz.Admin"], "rack-netz")
    world.send("delete", f"/api/netz/bereiche/{b}", None, 409)
    # Racks und Geräte zählen getrennt, auch ohne Bereich
    data = world.send("get", "/api/netz/bereiche")
    counts = {x["name"]: (x["racks"], x["devices"]) for x in data["areas"]}
    assert counts == {"A": (0, 1), "B": (1, 1)}
    assert (data["unassigned_racks"], data["unassigned_devices"]) == (1, 2)


@pytest.mark.db
def test_linked_hardware(world: World) -> None:
    stock = world.hardware("srv-01", serial="SN-1", inventory_no=f"{PREFIX}-1", note="geheim")
    taken = world.hardware("nb-01", serial="SN-2", position_id=world.position("1"))
    # Der Raum im Bestand ändert sich nur, wenn die Person dort bearbeiten darf
    both = [*EDITOR, *STOCK]
    world.login(EDITOR)
    rack = world.rack()
    # Zur Wahl steht nur, was niemandem gehört
    assert [x["label"] for x in world.send("get", "/auswahl/hardware?q=-01")] == ["srv-01"]
    world.device("NB", code=409, hardware_id=taken.id)
    world.device("NB", code=409, hardware_id=2_000_000_000)
    place = {"rack_id": rack, "unit": 1}
    device = world.device("SRV-1", hardware_id=stock.id, serial="falsch", place=place)
    world.db.expire_all()
    assert stock.room_id is None
    assert world.send("get", "/geraete")["devices"][0]["hints"] == [ROOM_DIFFERS]
    assert world.send("get", f"/hardware/{stock.id}")["hints"] == [ROOM_DIFFERS]
    world.send("put", f"/geraete/{device}/platz", {"place": None})
    world.login([*EDITOR, "Bestand.Reader"], "rack-liest")
    world.send("put", f"/geraete/{device}/platz", {"place": place})
    world.db.expire_all()
    assert stock.room_id is None
    world.login(both, "rack-beides")
    world.send("put", f"/geraete/{device}/platz", {"place": place})
    assert world.send("get", "/geraete")["devices"][0]["hints"] == []
    world.login(EDITOR)
    world.device("SRV-2", code=409, hardware_id=stock.id)
    assert world.send("get", "/auswahl/hardware?q=srv-01") == []
    # Der Raum gilt auch im Bestand, mit Eintrag im Verlauf
    world.db.expire_all()
    assert stock.room_id == world.rooms["Server"]
    texts = world.db.scalars(
        select(InventoryEvent.text).where(InventoryEvent.hardware_id == stock.id)
    ).all()
    assert len(texts) == 1 and "Rack A1" in texts[0]
    seen = world.send("get", f"/geraete/{device}")
    assert seen["hardware"]["serial"] == "SN-1" and seen["serial"] == ""
    assert seen["hardware"]["link"] is None and seen["hardware"]["note"] == ""
    assert seen["hardware"]["inventory_no"] == "" and seen["device"]["hints"] == []
    world.login([*EDITOR, "Bestand.Reader"], "rack-bestand")
    more = world.send("get", f"/geraete/{device}")["hardware"]
    assert more["note"] == "geheim" and more["link"] == f"/bestand/hardware/{stock.id}"
    assert world.send("get", f"/hardware/{stock.id}")["device_id"] == device
    # Rack zieht um: der Raum im Bestand zieht mit
    world.login(both, "rack-beides")
    body = {"room_id": world.rooms["Verteiler"], "name": "A1", "units": 42}
    world.send("put", f"/rack/{rack}", body)
    world.db.expire_all()
    assert stock.room_id == world.rooms["Verteiler"]
    # … mit Eintrag im Audit-Log des Bestands und im Verlauf des Geräts
    rows = world.db.scalars(
        select(AuditLog).where(
            AuditLog.action == "bestand.geraet_geaendert", AuditLog.object_id == str(stock.id)
        )
    ).all()
    assert len(rows) == 2 and "A1" in str(rows[-1].details)
    moved = world.send("get", f"/geraete/{device}/verlauf")[0]["changes"]
    assert [change["feld"] for change in moved] == ["Platz"]
    assert moved[0]["nachher"].startswith("Verteiler")
    # Inzwischen vergeben: Hinweis ohne Namen, und der Bestand bleibt unberührt
    stock.position_id = world.position("2")
    world.db.commit()
    body = {**body, "room_id": world.rooms["Server"]}
    world.send("put", f"/rack/{rack}", body)
    world.db.expire_all()
    assert stock.room_id == world.rooms["Verteiler"]
    hints = world.send("get", "/geraete")["devices"][0]["hints"]
    assert hints == ["Im IT-Bestand inzwischen vergeben."]
    # Ab jetzt könnte der Name dort sagen, wer es hat: ohne Bestand-Recht nur noch die Nummer
    stock.hostname = "nb-beispiel"
    world.db.commit()
    world.login(EDITOR)
    seen = world.send("get", f"/geraete/{device}")["hardware"]
    assert (seen["label"], seen["serial"]) == (f"Gerät Nr. {stock.id}", "")
    assert world.send("get", "/geraete")["devices"][0]["serial"] == ""
    assert "SN-1" not in str(sheet_rows(world.send("post", "/geraete/export", {})))
    world.login([*EDITOR, "Bestand.Reader"], "rack-bestand")
    assert world.send("get", f"/geraete/{device}")["hardware"]["serial"] == "SN-1"
    assert world.send("get", "/geraete")["devices"][0]["serial"] == "SN-1"
    assert "SN-1" in str(sheet_rows(world.send("post", "/geraete/export", {})))


@pytest.mark.db
def test_new_in_inventory_too(world: World) -> None:
    world.hardware("alt", serial="SN-9")
    kind = world.db.scalars(select(InventoryKind.id).where(InventoryKind.name == PREFIX)).one()
    more: dict[str, Any] = {"inventory": {"kind_id": kind}, "serial": "SN-10"}
    world.login(EDITOR)
    world.device(f"{PREFIX}-S1", code=403, **more)
    assert world.send("get", "/auswahl/bestand-arten") == []
    world.login([*EDITOR, *STOCK], "rack-bestand")
    rack = world.rack()
    # Doppelte Seriennummer: nichts entsteht
    world.device(f"{PREFIX}-S1", code=409, inventory={"kind_id": kind}, serial="SN-9")
    place = {"rack_id": rack, "unit": 1}
    device = world.device(f"{PREFIX}-S1", place=place, **more)
    # Kein Platz: auch im Bestand bleibt nichts zurück
    world.device(f"{PREFIX}-S2", code=409, place=place, inventory={"kind_id": kind})
    rows = world.db.scalars(
        select(InventoryHardware).where(InventoryHardware.hostname.like(f"{PREFIX}%"))
    ).all()
    assert [(row.hostname, row.serial, row.room_id) for row in rows] == [
        (f"{PREFIX}-S1", "SN-10", world.rooms["Server"])
    ]
    assert world.send("get", f"/geraete/{device}")["hardware"]["id"] == rows[0].id


@pytest.mark.db
def test_ports(world: World) -> None:
    world.login(EDITOR)
    device = world.device("SW-1", "switch")
    path = f"/geraete/{device}/anschluesse"
    groups = world.send("get", f"/geraete/{device}")["ports"]
    assert [(g["kind"], g["prefix"], g["side"], len(g["ports"])) for g in groups] == [
        ("kupfer", "", "vorn", 48),
        ("lwl", "SFP", "vorn", 4),
        ("strom", "Netzteil", "hinten", 2),
    ]
    sfp = groups[1]
    assert sfp["ports"][0]["name"] == "SFP 1"
    port = sfp["ports"][0]["id"]
    world.send("put", f"/anschluesse/{port}", {"label": " Uplink\n"})
    # Umbenennen, vergrößern, eigene Art; Kennung und Beschriftung bleiben
    wanted = [
        {"id": sfp["id"], "kind": "LWL", "prefix": "Port", "count": 6, "side": "hinten"},
        {"kind": "Konsole", "prefix": "Konsole", "count": 1},
        {"kind": "Stacking", "prefix": "Stack", "count": 2},
    ]
    world.send("put", path, {"groups": wanted})
    after = world.send("get", f"/geraete/{device}")["ports"]
    assert [g["kind"] for g in after] == ["lwl", "Konsole", "stacking"]
    first = after[0]["ports"][0]
    assert (first["id"], first["name"], first["label"]) == (port, "Port 1", "Uplink")
    assert len(after[0]["ports"]) == 6
    for bad, code in (
        ([{"kind": "lwl", "count": 1}, {"kind": "strom", "count": 1}], 422),
        ([{"kind": "lwl", "count": 97}], 422),
        ([{"kind": "Stacking", "count": 2, "poe": {"role": "liefert"}}], 422),
        ([{"kind": "\n", "count": 1}], 422),
        ([{"id": 999_999, "kind": "lwl", "count": 1}], 422),
        ([wanted[0], {**wanted[0], "prefix": "B"}], 422),
    ):
        world.send("put", path, {"groups": bad}, code)
    # Anschlüsse eines anderen Geräts lassen sich nicht herüberholen
    other = world.device("SW-2", "switch")
    world.send("put", f"/geraete/{other}/anschluesse", {"groups": [wanted[0]]}, 422)
    changes = world.send("get", f"/geraete/{device}/verlauf")[1]["changes"]
    assert changes == [{"feld": "Anschluss SFP 1", "vorher": "", "nachher": "Uplink"}]
    # Fallen beschriftete Anschlüsse weg, steht das im Verlauf
    world.send("put", path, {"groups": [{"kind": "lwl", "prefix": "Port", "count": 6}]})
    changes = world.send("get", f"/geraete/{device}/verlauf")[0]["changes"]
    assert {"feld": "Anschluss Port 1", "vorher": "Uplink", "nachher": ""} in changes
    world.send("put", f"/anschluesse/{port}", {"label": "x"}, 404)


@pytest.mark.db
def test_infos_and_fields(world: World) -> None:
    subnet = NetSubnet(cidr="10.0.0.0/24", version=4, name="Verwaltung")
    world.db.add(subnet)
    world.db.flush()
    host = NetHost(subnet_id=subnet.id, address="10.0.0.5", name="srv-1")
    world.db.add(host)
    world.db.commit()
    world.login(ADMIN)
    text = world.send("post", "/felder", {"name": "Support-Nummer", "kinds": ["server"]})["id"]
    day = {"name": "Batterietausch", "type": "datum", "kinds": ["server", "usv"]}
    dated = world.send("post", "/felder", day)["id"]
    for name in ("Admin-Passwort", "PIN", "SNMP Community", "API-Key"):
        world.send("post", "/felder", {"name": name, "kinds": ["server"]}, 422)
    world.send("post", "/felder", {**day, "name": "BATTERIETAUSCH"}, 409)
    device = world.device("SRV-1")
    path = f"/geraete/{device}/infos"
    info = {
        "firmware": "1.2",
        "maintenance_until": "2027-02-15",
        "note": "vertraulich",
        "fields": {str(text): "S-1", str(dated): "2026-01-31"},
    }
    # Adressen sieht und setzt nur, wer „Netz“ lesen darf
    link = f"/geraete/{device}/adressen/intern/{host.id}"
    world.send("get", "/auswahl/adressen?q=10.0", None, 403)
    world.send("put", link, {"management": True}, 403)
    world.login([*ADMIN, "Netz.Reader"], "rack-netzleser")
    assert world.send("get", "/auswahl/adressen?q=10.0")[0]["id"] == host.id
    world.send("put", path, info)
    world.send("put", link, {"management": True})
    shown = world.send("get", f"/geraete/{device}")["addresses"]
    assert [(entry["address"], entry["management"]) for entry in shown] == [("10.0.0.5", True)]
    assert "10.0.0.5" in str(world.send("get", f"/geraete/{device}/verlauf"))
    world.login(ADMIN)
    seen = world.send("get", f"/geraete/{device}")
    assert seen["addresses"] == [] and not seen["can_see_addresses"]
    assert "10.0.0.5" not in str(world.send("get", f"/geraete/{device}/verlauf"))
    assert seen["firmware_on"] == now_utc().date().isoformat()
    assert {f["name"]: f["value"] for f in seen["fields"]} == {
        "Support-Nummer": "S-1",
        "Batterietausch": "2026-01-31",
    }
    # Speichern ohne „Netz“ lässt die Adresse stehen
    world.send("put", path, {**info, "firmware": ""})
    world.db.expire_all()
    row = world.db.get_one(RackDevice, device)
    assert row.host_id == host.id and row.firmware_on is None
    world.send("put", path, {"fields": {str(dated): "gestern"}}, 422)
    world.send("put", path, {"fields": {"999999": "x"}}, 409)
    # Typ bleibt, solange Werte da sind; mit dem Feld gehen seine Werte
    world.send("put", f"/felder/{dated}", {**day, "type": "text"}, 409)
    world.send("delete", f"/felder/{dated}")
    world.db.expire_all()
    assert row.fields == {str(text): "S-1"}
    panel = world.device("PF-1", "patchfeld")
    world.send("put", f"/geraete/{panel}/infos", {"firmware": "1"}, 422)
    world.send("put", f"/geraete/{panel}/infos", {"note": "ok"})
    # Notizen stehen im Audit-Log nur mit ihrer Länge
    query = select(AuditLog).where(AuditLog.object_id == str(device), AuditLog.module == "racks")
    assert "vertraulich" not in str([entry.details for entry in world.db.scalars(query)])


@pytest.mark.db
def test_models(world: World) -> None:
    world.login(EDITOR)
    ports = [{"kind": "kupfer", "count": 8}, {"kind": "strom", "prefix": "N", "count": 1}]
    body: dict[str, Any] = {"name": f"{PREFIX} Klein", "kind": "switch", "ports": ports}
    world.send("post", "/modelle", {**body, "ports": [ports[0], ports[0]]}, 422)
    world.send("post", "/modelle", body)
    world.send("post", "/modelle", {**body, "name": body["name"].lower()}, 409)
    # Neues Modell gleich beim Gerät
    new = {**body, "name": f"{PREFIX} Neu", "units": 2, "half_depth": True}
    device = world.send("post", "/geraete", {"name": "SW-1", "new_model": new})["id"]
    seen = world.send("get", f"/geraete/{device}")
    assert seen["device"]["units"] == 2 and seen["device"]["model"] == f"{PREFIX} Neu"
    assert [len(group["ports"]) for group in seen["ports"]] == [8, 1]
    world.send("post", "/geraete", {"name": "SW-2"}, 422)
    # Modell ändern oder löschen ändert vorhandene Geräte nicht
    world.login(ADMIN, "rack-admin")
    models = {m["name"]: m["id"] for m in world.send("get", "/modelle")["models"]}
    path = f"/modelle/{models[f'{PREFIX} Neu']}"
    world.send("put", path, {**new, "units": 4, "ports": []})
    world.send("delete", path)
    assert world.send("get", f"/geraete/{device}")["device"]["units"] == 2


@pytest.mark.parametrize(
    ("name", "shown"),
    [
        ("2.14", "2.14"),
        ("2.14 - Geheim", "2.14"),
        ("2.21 -Geheim", "2.21"),
        ("2.16 Geheim", "2.16"),
        ("2.17 (Geheim)", "2.17"),
        ("2.18 / Geheim", "2.18"),
        ("A2.19 - Geheim", "A2.19"),
        ("U.02", "U.02"),
        ("16a", "16a"),
        ("2.20 - 1. Geheim", "2.20"),
        ("2.23, Geheim", "2.23"),
        ("2.24 \u2013 „Geheim“", "2.24"),
        ("R. 205 - Geheim", "205"),
        ("Geheim 2.22 \u2013 Geheim", "2.22"),
        ("Geheim", NO_NUMBER),
        ("2Geheim", NO_NUMBER),
        ("Geheim-Xy-907", "907"),
        ("Geheim-9.06", "9.06"),
        ("9.09_Geheim", "9.09"),
        ("Tel 0123-456789", NO_NUMBER),
        ("Geheim 24.12.1980", NO_NUMBER),
        ("1.2.14", "1.2.14"),
    ],
)
def test_open_name_shows_only_the_number(name: str, shown: str) -> None:
    assert open_name(name) == shown


@pytest.mark.db
@pytest.mark.parametrize("roles", [READER, ["Standorte.Reader"]])
def test_locations_without_stock(world: World, roles: list[str]) -> None:
    db = world.db
    section = db.get_one(InventoryFloor, world.floor).section_id
    upper = InventoryFloor(section_id=section, name="1. OG")
    db.add(upper)
    db.flush()
    place = {"x": 1, "y": 1, "w": 9, "h": 9}
    # Nutzung in der Beschreibung oder noch im Namen
    mixed = InventoryRoom(floor_id=upper.id, name="1.02 - Geheimlager", **place)
    db.add(mixed)
    # Die Reihenfolge folgt dem gezeigten Namen, nicht dem ganzen
    db.add(InventoryRoom(floor_id=upper.id, name="AA Geheim 1.09", **place))
    office = db.get_one(InventoryRoom, world.rooms["Büro"])
    office.description = "Geheimbüro"
    db.get_one(InventoryRoom, world.rooms["Server"]).description = "Haupttechnik"
    db.flush()
    workplace = InventoryWorkplace(number=f"{PREFIX}AP", room_id=office.id, spot_x=50, spot_y=50)
    db.add(workplace)
    db.commit()
    workplace_id = workplace.id
    try:
        world.login(roles)
        tree = world.send("get", "/standorte")
        [city] = [entry for entry in tree["cities"] if entry["name"] == PREFIX]
        floors = {f["id"]: f for f in city["sites"][0]["sections"][0]["floors"]}
        rooms = {r["name"]: r for r in floors[world.floor]["rooms"]}
        assert rooms["Raum ohne Nummer"] == {
            "id": office.id,
            "name": "Raum ohne Nummer",
            "description": "",
            "kind": "",
        }
        assert rooms["Server"]["description"] == "Haupttechnik"
        assert rooms["Server"]["kind"] == "serverraum"
        assert [room["name"] for room in floors[upper.id]["rooms"]] == ["1.02", "1.09"]

        # Ohne Grundriss bleibt die Etage als Liste
        seen = world.send("get", f"/etage/{world.floor}")
        assert seen["plan"] is None and seen["city"] == PREFIX
        names = [room["name"] for room in seen["rooms"]]
        assert names == ["Raum ohne Nummer", "Server", "Verteiler"]
        world.send("get", f"/etage/{world.floor}/plan", None, 404)
        world.send("get", "/etage/2147483647", None, 404)

        # Auch Etagen ohne Technikraum, samt Bild
        plan = InventoryFloorPlan(floor_id=upper.id, content_type="image/png", data=b"bild")
        plan.etag, plan.width, plan.height = "e", 10, 10
        db.add(plan)
        db.commit()
        above = world.send("get", f"/etage/{upper.id}")
        assert [room["name"] for room in above["rooms"]] == ["1.02", "1.09"]
        assert above["plan"]["url"] == f"/api/racks/etage/{upper.id}/plan?v=e"
        assert world.send("get", f"/etage/{upper.id}/plan") == b"bild"

        # Nichts aus dem Bestand, in keiner der Antworten
        text = f"{tree}{seen}{above}"
        for word in ("Geheim", "people", "workplaces", "hardware", f"{PREFIX}AP"):
            assert word not in text
        # Der Bestand selbst bleibt zu
        for path in ("locations", f"floors/{upper.id}", f"floors/{upper.id}/plan"):
            world.send("get", f"/api/inventory/{path}", None, 403)
        world.send("post", f"/api/inventory/floors/{upper.id}/rooms", {"name": "X", **place}, 403)
        # Standorte allein öffnet keine Racks und Access Points
        if roles != READER:
            for path in ("", "/access-points", "/geraete", f"/raum/{world.rooms['Server']}"):
                world.send("get", path, None, 403)
    finally:
        db.rollback()
        db.execute(delete(InventoryWorkplace).where(InventoryWorkplace.id == workplace_id))
        db.commit()


@pytest.mark.db
def test_places_admin_without_stock(world: World) -> None:
    """„Standorte: Verwalten“ ändert Räume, sieht aber nichts aus dem Bestand, auch nicht danach."""
    db, office = world.db, world.rooms["Büro"]
    position = InventoryPosition(
        number=f"{PREFIX}ST", name="Geheimstelle", person_oid="oid-ina", person_name="Ina Beispiel"
    )
    workplace = InventoryWorkplace(number=f"{PREFIX}AP", room_id=office, spot_x=50, spot_y=50)
    world.hardware("Geheimgerät", room_id=office)
    db.add_all([position, workplace])
    db.flush()
    db.add(InventoryWorkplacePosition(workplace_id=workplace.id, position_id=position.id))
    db.commit()
    workplace_id = workplace.id
    floor, room = f"/api/inventory/floors/{world.floor}", f"/api/inventory/rooms/{office}"
    place = {"x": 1, "y": 1, "w": 9, "h": 9}
    try:
        world.login([*PLACES, "Bestand.Reader"], "beides")
        full = world.send("get", floor)
        assert full["workplaces"] and "Ina Beispiel" in str(full)

        world.login(PLACES, "orte")
        answers = [
            world.send("get", "/api/inventory/locations"),
            world.send("get", floor),
            world.send("put", room, {"name": "1.01", "description": "Einkauf", **place}),
            world.send("post", f"{floor}/rooms", {"name": "1.02", **place}, 201),
            world.send("put", floor, {"name": "UG", "position": 0}),
            world.send("delete", f"{floor}/plan"),
        ]
        # Name und Nutzung ja, damit man sie pflegen kann
        seen = {entry["name"]: entry for entry in answers[-1]["rooms"]}
        assert seen["1.01"]["description"] == "Einkauf"
        assert (seen["1.01"]["hardware"], seen["1.01"]["workplaces"]) == (0, 0)
        for word in ("Geheim", "Ina Beispiel", "oid-ina", f"{PREFIX}AP", f"{PREFIX}ST"):
            assert word not in str(answers)
        assert all(answer["workplaces"] == [] for answer in answers[1:])
        # Belegtes bleibt, und die Plätze rücken beim Ändern der Größe mit
        world.send("delete", room, None, 409)
        world.send("put", room, {"name": "1.01", **place, "w": 18})
        db.expire_all()
        assert db.get_one(InventoryWorkplace, workplace_id).spot_x == 25
        # Der übrige Bestand bleibt zu
        for path in ("hardware", "workplaces", "positions", "statistics"):
            world.send("get", f"/api/inventory/{path}", None, 403)
        world.send("put", f"/api/inventory/workplaces/{workplace_id}/spot", {"x": 1, "y": 1}, 403)
    finally:
        db.rollback()
        db.execute(delete(InventoryWorkplace).where(InventoryWorkplace.id == workplace_id))
        db.commit()


@pytest.mark.db
@pytest.mark.parametrize("roles", [STOCK, ADMIN, ["Standorte.Reader"], ["Werkbank.Admin"]])
def test_only_places_admin_changes_places(world: World, roles: list[str]) -> None:
    """Jede schreibende Route; „IT-Bestand: Bearbeiten“ allein genügt nicht mehr."""
    world.login(roles, "ohne-verwalten")
    base, floor, room = "/api/inventory", world.floor, world.rooms["Büro"]
    place = {"name": "X", "x": 1, "y": 1, "w": 9, "h": 9}
    for method, path, body in (
        ("post", "cities", {"name": "X"}),
        ("put", "cities/1", {"name": "X"}),
        ("delete", "cities/1", None),
        ("post", "sites", {"name": "X", "city_id": 1}),
        ("put", "sites/1", {"name": "X"}),
        ("delete", "sites/1", None),
        ("post", "sections", {"name": "X", "site_id": 1}),
        ("put", "sections/1", {"name": "X"}),
        ("delete", "sections/1", None),
        ("post", "floors", {"name": "X", "section_id": 1}),
        ("put", f"floors/{floor}", {"name": "X"}),
        ("delete", f"floors/{floor}", None),
        ("put", f"floors/{floor}/plan", None),
        ("put", f"floors/{floor}/plan/rotation", {"rotation": 90}),
        ("delete", f"floors/{floor}/plan", None),
        ("post", f"floors/{floor}/rooms", place),
        ("get", f"floors/{floor}/rooms/split", None),
        ("post", f"floors/{floor}/rooms/split", None),
        ("put", f"rooms/{room}", place),
        ("delete", f"rooms/{room}", None),
    ):
        world.send(method, f"{base}/{path}", body, 403)


@pytest.mark.db
def test_bulk_export_and_positions(world: World) -> None:
    old, new = world.position("ALT"), world.position("NEU")
    world.login(ADMIN)
    empty = world.rack("LEER")
    full = world.rack("VOLL")
    device = world.device("SRV-1", place={"rack_id": full, "unit": 1})
    # Ältere Einträge: Vor 0.337 war eine Stelle zuständig
    world.db.get_one(Rack, empty).position_id = old
    world.db.get_one(RackDevice, device).position_id = old
    world.db.commit()
    panel = world.device("PF-1", "patchfeld")
    # Namen ohne Konto sieht nur, wer im Bestand liest
    assert "Ina B." not in str(world.send("get", "/geraete"))
    until = {"ids": [device, panel], "action": "wartung", "until": "2027-01-01"}
    preview = world.send("post", "/geraete/bulk/preview", until)
    assert preview["affected"] == 1 and preview["samples"][0]["after"] == "01.01.2027"
    assert world.send("post", "/geraete/bulk/apply", until)["skipped"] == 1
    rows = sheet_rows(world.send("post", "/geraete/export", {"ids": None}))
    assert rows[0][0] == "Gerät" and {row[0] for row in rows[1:]} == {"SRV-1", "PF-1"}
    assert len(sheet_rows(world.send("post", "/export", {"ids": [full]}))) == 2
    used = usage(world.db, {old})[old]
    assert used.racks == 2 and "Racks" in used.blocker
    world.db.rollback()
    person = world.db.scalars(select(User).where(User.entra_oid == "test:rack-pflege")).one()
    actor = CurrentUser(
        user_id=person.id,
        display_name="Ina Beispiel",
        email="ina@example.com",
        roles=tuple(ADMIN),
        session_id=uuid.uuid4(),
        expires_at=now_utc(),
        authenticated_at=now_utc(),
    )
    move_position(world.db, actor, old, new)
    world.db.commit()
    assert usage(world.db, {old})[old].blocker == ""
    assert usage(world.db, {new})[new].racks == 2
    world.db.rollback()
    gone = {"ids": [empty, full], "action": "loeschen"}
    assert world.send("post", "/bulk/preview", gone)["affected"] == 1
    assert world.send("post", "/bulk/apply", gone)["skipped"] == 1
    assert world.db.scalars(select(Rack.name)).all() == ["VOLL"]
    world.send("post", "/geraete/bulk/apply", {"ids": [device, panel], "action": "loeschen"})
    assert world.db.scalar(select(func.count()).select_from(RackPort)) == 0


@pytest.mark.db
def test_rights_come_before_the_lock(world: World, monkeypatch: pytest.MonkeyPatch) -> None:
    """Wer nichts darf, wartet nicht; wer darf, wartet nur begrenzt."""
    world.login(EDITOR)
    rack = world.rack()
    device = world.device("SRV-1")
    monkeypatch.setattr(lock_racks, "__defaults__", (1,))
    body = {"room_id": world.rooms["Server"], "name": "A2", "units": 42}
    with get_sessionmaker()() as other:
        lock_racks(other)
        world.login(READER, "rack-liest")
        world.send("post", "/rack", body, 403)
        world.send("put", f"/rack/{rack}", body, 403)
        world.send("put", f"/geraete/{device}/platz", {"place": None}, 403)
        world.send("post", "/modelle", {"name": "X", "kind": "usv"}, 403)
        bulk = {"ids": [device], "action": "loeschen"}
        world.send("post", "/geraete/bulk/apply", bulk, 403)
        world.login(EDITOR)
        world.send("post", "/rack", body, 503)
        other.rollback()
    world.send("post", "/rack", body)


@pytest.mark.db
def test_long_note_and_odd_letters(world: World) -> None:
    world.login(ADMIN)
    device = world.device("SRV-1")
    for end in ("alt", "neu"):
        world.send("put", f"/geraete/{device}/infos", {"note": "x" * 1200 + end})
    entries = world.send("get", f"/geraete/{device}/verlauf")
    assert len(entries) == 3 and "1203 Zeichen" in entries[0]["changes"][0]["nachher"]
    # Diese Buchstaben schreibt die Datenbank anders klein als Python
    for name in ("\u0130", "\u039f\u0394\u039f\u03a3"):
        world.send("post", "/felder", {"name": name, "kinds": ["usv"]})
        world.send("post", "/felder", {"name": name, "kinds": ["usv"]}, 409)
    # Breite Buchstaben und unsichtbare Zeichen ändern nichts am Sinn
    for name in ("\uff30asswort", "Kennwo\u00adrt", "PSK", "PW1", "WLAN-Key", "Login"):
        world.send("post", "/felder", {"name": name, "kinds": ["usv"]}, 422)


@pytest.mark.db
def test_address_number_is_not_guessable(world: World) -> None:
    subnet = NetSubnet(cidr="10.0.0.0/24", version=4, name="Verwaltung")
    world.db.add(subnet)
    world.db.flush()
    host = NetHost(subnet_id=subnet.id, address="10.0.0.5", name="verwaltung")
    world.db.add(host)
    world.db.commit()
    world.login([*EDITOR, "Netz.Reader"])
    device = world.device("SRV-1")
    path = f"/geraete/{device}/adressen/intern"
    world.send("put", f"{path}/{host.id}", {"management": True})
    world.login(EDITOR)
    for guess in (host.id, host.id + 1):
        for kind in ("intern", "oeffentlich"):
            world.send("put", f"/geraete/{device}/adressen/{kind}/{guess}", {}, 403)
        world.send("delete", f"{path}/{guess}", None, 403)
    world.send("put", f"/geraete/{device}/infos", {"firmware": "1"})
    world.db.expire_all()
    assert world.db.get_one(RackDevice, device).host_id == host.id


@pytest.mark.db
def test_department_is_responsible(world: World) -> None:
    one, two = (InventoryDepartment(name=f"{PREFIX} {name}") for name in ("A", "B"))
    world.db.add_all([one, two])
    world.db.commit()
    ids = (one.id, two.id)
    world.login(EDITOR)
    rack = world.rack(department_id=ids[0])
    device = world.device("SRV-1", department_id=ids[0], place={"rack_id": rack, "unit": 1})
    listed = world.send("get", "")
    assert listed["racks"][0]["responsible"]["department"]["name"] == f"{PREFIX} A"
    assert {"id": ids[1], "name": f"{PREFIX} B", "color": "blau", "short": "RB"} in listed[
        "departments"
    ]
    assert f"{PREFIX} A" in sheet_rows(world.send("post", "/export", {"ids": None}))[1]
    bulk = {"ids": [device], "action": "abteilung", "value": ids[1]}
    preview = world.send("post", "/geraete/bulk/preview", bulk)["samples"][0]
    assert (preview["before"], preview["after"]) == (f"{PREFIX} A", f"{PREFIX} B")
    assert world.send("post", "/geraete/bulk/apply", bulk)["affected"] == 1
    # Auch am Rack ist sie Pflicht
    off = {"ids": [rack], "action": "abteilung", "value": None}
    for step in ("preview", "apply"):
        world.send("post", f"/bulk/{step}", off, 422)
    body = {"room_id": world.rooms["Server"], "name": "X", "units": 1}
    world.send("post", "/rack", body, 422)
    world.send("put", f"/rack/{rack}", body, 422)
    world.send("post", "/rack", {**body, "department_id": 2_000_000_000}, 422)
    # Eine vor dem Update geöffnete Seite nimmt die Abteilung nicht unbemerkt heraus
    old = world.send("put", f"/rack/{rack}", {**body, "position_id": None}, 422)
    assert "neu" in str(old)
    world.send("post", "/geraete/bulk/preview", {**bulk, "action": "zustaendig"}, 422)
    # Gleicher Name in anderer Schreibweise: Hinweis statt Fehler
    world.login(STOCK, oid="rack-bestand")
    name = {"name": f"{PREFIX} Straße"}
    world.send("post", "/api/inventory/departments", name, 201)
    world.send("post", "/api/inventory/departments", name, 409)


@pytest.mark.db
def test_devices_need_a_department(world: World) -> None:
    world.login(EDITOR)
    # Ohne Abteilungen in den Stammdaten gibt es nichts zu wählen
    old = world.device("ALT-1")
    department = InventoryDepartment(name=f"{PREFIX} A")
    world.db.add(department)
    world.db.commit()
    row = world.db.get_one(RackDevice, old)
    assert row.department_id is None
    model = world.db.scalars(select(RackModel.id).where(RackModel.name == row.model)).one()
    new = {"name": "NEU-1", "model_id": model}
    problem = world.send("post", "/geraete", new, 422)
    assert "zuständige Abteilung" in problem["detail"]
    world.send("post", "/geraete", {**new, "department_id": department.id})
    # Ältere ohne Abteilung bleiben, bis jemand ihre Angaben bearbeitet
    world.send("put", f"/geraete/{old}/infos", {"firmware": "1"})
    body = {"name": "ALT-2", "kind": row.kind, "model": row.model, "units": row.units}
    world.send("put", f"/geraete/{old}", body, 422)
    world.send("put", f"/geraete/{old}", {**body, "department_id": department.id})
    bulk = {"ids": [old], "action": "abteilung", "value": None}
    for step in ("preview", "apply"):
        world.send("post", f"/geraete/bulk/{step}", bulk, 422)
    world.db.expire_all()
    assert world.db.get_one(RackDevice, old).department_id == department.id
    # Wer das Gerät nicht pflegt, erfährt nur das
    world.login(READER, oid="rack-leser")
    world.send("put", f"/geraete/{old}", body, 403)


@pytest.mark.db
def test_suggested_rack_names(world: World) -> None:
    def names() -> list[str]:
        return [
            world.send("get", f"/raum/{world.rooms[room]}/rackname")["name"]
            for room in ("Server", "Verteiler")
        ]

    world.login([*EDITOR, *STOCK])
    assert names() == ["rack-001", "rack-001"]
    for key, prefix in zip(RACK_KEYS[:2], ("s_", "v%"), strict=True):
        ranges = f"/api/inventory/number-ranges/{key}"
        if prefix == "v%":
            world.send("put", ranges, {"prefix": prefix}, 422)
            prefix = "v-"
        world.send("put", ranges, {"prefix": prefix})
    world.send("put", "/api/inventory/number-ranges/rack_server", {"prefix": "r1"}, 422)
    assert names() == ["s_001", "v-001"]
    # Die Nummer zählt über alle Räume und folgt auf die höchste; „_“ ist kein Platzhalter
    for name, room in (("S_004", "Server"), ("s_7", "Verteiler"), ("sx099", "Server")):
        world.rack(name, room)
    for name in ("s_20261226", "s_12b", "A1"):
        world.rack(name)
    assert names() == ["s_008", "v-001"]
    world.rack(names()[0])
    assert names()[0] == "s_009"
    shown = {row["key"]: row for row in world.send("get", "/api/inventory/number-ranges")}
    assert shown["rack_server"]["next_number"] == "s_009"
    # Nur ein Vorschlag für Technikräume und für die, die Racks anlegen dürfen
    world.send("get", f"/raum/{world.rooms['Büro']}/rackname", None, 404)
    world.login(READER, oid="rack-leser")
    world.send("get", f"/raum/{world.rooms['Server']}/rackname", None, 403)
