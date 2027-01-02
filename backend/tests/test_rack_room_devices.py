"""Racks & Kabel: Geräte, die ohne Rack in einem Raum stehen, und ihre Leitung zum Patchfeld."""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_admin_settings import settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_exchange import Exchange
from tests.test_racks import ADMIN, EDITOR, PLACES, PREFIX, READER, STOCK, _clean
from tests.test_racks_cables import Net
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import (
    InventoryCity,
    InventoryFloor,
    InventoryHardware,
    InventoryRoom,
    InventorySection,
    InventorySite,
)
from werkbank.modules.racks.models import (
    KINDS,
    RACK_ONLY,
    Rack,
    RackCable,
    RackDevice,
    RackModel,
    RackPort,
)
from werkbank.modules.racks.room_lines import LINES

pytestmark = pytest.mark.db

# Steht im Namen des Büros und darf nirgends in „Racks & Kabel“ auftauchen
INTERN = "Lager Muster"
COPPER = {"groups": [{"kind": "kupfer", "count": 24}]}


class Office(Net, Exchange):
    """Dazu zwei Büros und ein Raum an einem zweiten Standort; `cu` ist ein Kupfer-Patchfeld im
    Verteiler."""

    def __init__(self, db: Session, client: TestClient) -> None:
        super().__init__(db, client)
        city = db.scalars(select(InventoryCity.id).where(InventoryCity.name == PREFIX)).one()
        site = InventorySite(city_id=city, name="Standort B")
        db.add(site)
        db.flush()
        section = InventorySection(site_id=site.id, name="Gebäude B")
        db.add(section)
        db.flush()
        floor = InventoryFloor(section_id=section.id, name="EG")
        db.add(floor)
        db.flush()
        self.sites = {"B": site.id, "A": self._site_of(self.floor)}
        for name, kind, where in (
            (f"2.14 {INTERN}", "", self.floor),
            ("2.17", "", self.floor),
            ("0.03", "", floor.id),
            ("0.04", "verteiler", floor.id),
        ):
            room = InventoryRoom(floor_id=where, name=name, kind=kind, x=1, y=1, w=9, h=9)
            db.add(room)
            db.flush()
            self.rooms[name[:4]] = room.id
        db.commit()
        self.cu = self.panel("PF-CU", 1)
        self.send("put", f"/geraete/{self.cu}/anschluesse", COPPER)

    def model(self, kind: str) -> int:
        """Nicht für jede Art ist ein Modell dabei"""
        query = select(RackModel.id).where(RackModel.kind == kind).order_by(RackModel.id)
        if (found := self.db.scalars(query).first()) is not None:
            return found
        body = {"name": f"{PREFIX} {kind}", "kind": kind, "units": 1}
        return int(self.send("post", "/modelle", body)["id"])

    def _site_of(self, floor: int) -> int:
        query = (
            select(InventorySection.site_id)
            .join(InventoryFloor, InventoryFloor.section_id == InventorySection.id)
            .where(InventoryFloor.id == floor)
        )
        return self.db.scalars(query).one()

    def at(self, room: str, spot: str = "") -> dict[str, Any]:
        return {"room_id": self.rooms[room], "spot": spot}

    def desk(
        self, name: str = "BS-1", room: str = "2.14", kind: str = "switch", **more: Any
    ) -> int:
        return int(self.device(name, kind, place=self.at(room), **more))

    def get(self, device: int) -> dict[str, Any]:
        return dict(self.send("get", f"/geraete/{device}")["device"])

    def line(self, port: int, panel_port: int, code: int = 200) -> Any:
        body = {"port_id": port, "panel_port_id": panel_port}
        return self.send("post", "/leitung", body, code)

    def move(self, device: int, place: dict[str, Any] | None, code: int = 200, **more: Any) -> Any:
        return self.send("put", f"/geraete/{device}/platz", {"place": place, **more}, code)

    def targets(self, room: str, **query: Any) -> dict[str, Any]:
        text = "&".join(f"{key}={value}" for key, value in {"kind": "kupfer", **query}.items())
        return dict(self.send("get", f"/raum/{self.rooms[room]}/ziele?{text}"))


@pytest.fixture
def office(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Office]:
    _clean(db_session)
    yield Office(db_session, client_for(make_app(settings_with_key(tmp_path))))
    _clean(db_session)


def test_stands_in_a_room(office: Office) -> None:
    device = office.device("BS-1", "switch", place=office.at("2.14", " Regal  links "))
    seen = office.get(device)
    assert seen["place"] is None and seen["standing"]["spot"] == "Regal links"
    assert seen["standing"]["room"]["name"] == "2.14" and seen["standing"]["room"]["kind"] == ""
    whole = office.send("get", f"/geraete/{device}")
    assert whole["site_ref"]["name"] == f"Standort A, {PREFIX}" and seen["uplink"] == "fehlt"
    history = office.send("get", f"/geraete/{device}/verlauf")
    assert {"feld": "Platz", "vorher": "", "nachher": "Raum 2.14, ohne Rack (Regal links)"} in [
        change for entry in history for change in entry["changes"]
    ]
    # In ein Rack und zurück: Es gilt immer nur eins von beiden
    office.move(device, {"rack_id": office.racks[0], "unit": 3})
    seen = office.get(device)
    assert seen["standing"] is None and seen["place"]["unit"] == 3 and seen["uplink"] == ""
    office.move(device, office.at("2.17"))
    assert office.get(device)["place"] is None
    office.move(device, None)
    seen = office.get(device)
    assert seen["place"] is None and seen["standing"] is None and seen["uplink"] == ""


def test_only_sensible_places(office: Office) -> None:
    for kind in KINDS:
        code = 409 if kind in RACK_ONLY else 200
        office.device(f"X-{kind}", kind, code, place=office.at("2.14"))
    mixed = {**office.at("2.14"), "rack_id": office.racks[0]}
    office.device("Z-1", place=mixed, code=422)
    office.device("Z-2", place={"room_id": 999_999}, code=409)
    office.device("Z-3", place=office.at("2.14", "x" * 81), code=422)
    # Racks selbst gibt es weiter nur in Technikräumen
    body = {"room_id": office.rooms["2.14"], "name": "Z", "units": 42}
    office.send("post", "/rack", body, 422)


def test_name_of_an_office_stays_inside(office: Office) -> None:
    """Der Name eines Büros kann eine Person nennen: Zu sehen ist nur seine Nummer"""
    device = office.desk()
    port = office.pid(device, "1")
    office.line(port, office.pid(office.cu, "5"))
    office.plug(office.pid(office.cu, "5"), office.pid(office.sw[1], "1"))
    office.login(READER, "rack-leser")
    room, rack_room = office.rooms["2.14"], office.rooms["Verteiler"]
    for path in (
        "/geraete",
        f"/geraete/{device}",
        f"/geraete/{device}/verlauf",
        f"/anschluesse/{port}",
        "/kabel",
        f"/raum/{rack_room}/kabel",
        "/topologie",
        "/api/search?q=BS-1",
        "/api/search?q=Muster",
    ):
        answer = json.dumps(office.send("get", path), ensure_ascii=False)
        assert INTERN not in answer, path
    rows = sheet_rows(office.send("post", "/geraete/export", {}))
    assert INTERN not in json.dumps(rows, ensure_ascii=False)
    assert INTERN.encode() not in office.export("geraete")
    office.login(EDITOR)
    assert INTERN not in json.dumps(office.targets("2.14"), ensure_ascii=False)
    office.move(device, office.at("2.17"))
    office.db.rollback()
    for entry in office.db.scalars(select(AuditLog).where(AuditLog.action.like("rack_%"))):
        assert INTERN not in json.dumps(entry.details, ensure_ascii=False)
    # Die Raumansicht mit Racks bleibt bei Technikräumen
    office.send("get", f"/raum/{room}", None, 404)
    office.send("get", f"/raum/{room}/kabel", None, 404)


def test_line_behind_a_panel(office: Office) -> None:
    device = office.desk()
    port, behind = office.pid(device, "8"), office.pid(office.cu, "17")
    office.line(port, behind)
    assert office.get(device)["uplink"] == "patchfeld"
    way = office.way(port)
    assert [stop["device"] for stop in way["stops"]] == ["BS-1", "PF-CU"]
    assert way["stops"][1]["via"]["type"] == "leitung" and way["open_ends"] == [behind]
    # Vorn geht es mit einem gewöhnlichen Kabel weiter
    up = office.pid(office.sw[1], "1")
    office.plug(behind, up)
    assert office.get(device)["uplink"] == ""
    assert [stop["device"] for stop in office.way(up)["stops"]][-1] == "BS-1"
    plan = office.send("get", "/topologie")
    units = {unit["name"]: unit["id"] for unit in plan["units"]}
    assert {units["BS-1"], units["SW-2"]} in [{link["a"], link["b"]} for link in plan["links"]]
    assert office.history(office.cu)[:1] and office.count(RackCable) == 1
    # In der Liste der Verbindungen genauso, vom Switch im Rack aus
    (row,) = office.send("get", "/kabel")["connections"]
    assert [stop["device"] for stop in row["stops"]] == ["BS-1", "PF-CU", "SW-2"]
    assert [stop["via"] and stop["via"]["type"] for stop in row["stops"]] == [
        None,
        "leitung",
        "kabel",
    ]
    # Belegt ist belegt, an beiden Enden
    other = office.desk("BS-2", "2.17")
    office.line(office.pid(other, "1"), behind, 409)
    office.line(port, office.pid(office.cu, "18"), 409)
    office.plug(port, office.pid(other, "1"), code=409)
    # Lösen
    office.send("delete", f"/leitung/{port}")
    office.send("delete", f"/leitung/{port}", None, 404)
    assert office.get(device)["uplink"] == "fehlt" and office.count(RackCable) == 1


def test_line_only_where_it_makes_sense(office: Office) -> None:
    device, far = office.desk(), office.desk("BS-3", "0.03")
    port, behind = office.pid(device, "1"), office.pid(office.cu, "1")
    # Anderer Standort, aus dem Rack, an einen Switch, an LWL, Patchfeld zu Patchfeld
    office.line(office.pid(far, "1"), behind, 409)
    office.line(office.pid(office.sw[1], "1"), behind, 409)
    office.line(port, office.pid(office.sw[1], "1"), 409)
    office.line(port, office.pid(office.pf[1], "1"), 409)
    loose = office.desk("PF-9", "2.14", "patchfeld")
    office.send("put", f"/geraete/{loose}/anschluesse", COPPER)
    office.line(office.pid(loose, "1"), behind, 409)
    office.line(port, 999_999, 404)
    # Hinter einem Anschluss liegt nur eins: feste Leitung oder Leitung aus dem Raum
    office.run()
    sfp = office.pid(device, "SFP 1")
    office.line(sfp, office.pid(office.pf[1], "1"), 409)
    office.line(sfp, office.pid(office.pf[1], "20"))
    late = {
        "a_port_id": office.pid(office.pf[0], "20"),
        "b_port_id": office.pid(office.pf[1], "20"),
    }
    office.run("S2", 1, 409, **late)


def test_cables_reach_other_rooms(office: Office) -> None:
    """Ein Netzwerkkabel vom Gerät ohne Rack darf in andere Räume am selben Standort"""
    device, far = office.desk(), office.desk("BS-3", "0.03")
    cable = office.plug(office.pid(device, "1"), office.pid(office.sw[0], "1"))
    assert office.get(device)["uplink"] == ""
    rows = {row["id"]: row for row in office.send("get", "/kabel")["cables"]}
    assert cable in rows
    office.plug(office.pid(device, "2"), office.pid(far, "2"), code=409)
    # Von Rack zu Rack bleibt es bei einem Raum
    office.plug(office.pid(office.sw[0], "2"), office.pid(office.sw[1], "2"), code=409)
    # Strom reicht nicht über den Raum hinaus
    ups = office.desk("USV-1", "2.17", "usv")
    names = [
        g["ports"][0]["id"]
        for g in office.send("get", f"/geraete/{ups}")["ports"]
        if g["kind"] == "strom"
    ]
    own = [
        g["ports"][0]["id"]
        for g in office.send("get", f"/geraete/{device}")["ports"]
        if g["kind"] == "strom"
    ]
    if names and own:
        office.plug(names[-1], own[0], code=409)
    offered = office.send("get", f"/anschluesse/{office.pid(device, '3')}/freie")["devices"]
    assert {"SW-1", "SW-2", "SRV-1"} <= {entry["name"] for entry in offered}
    assert "BS-3" not in {entry["name"] for entry in offered}


def test_connected_right_away(office: Office) -> None:
    behind, up = office.pid(office.cu, "5"), office.pid(office.sw[1], "3")
    office.plug(behind, up)
    found = office.targets("2.14")
    panel = next(entry for entry in found["panels"] if entry["name"] == "PF-CU")
    assert next(p for p in panel["ports"] if p["id"] == behind)["onward"].startswith("SW-2")
    link = {"way": "patchfeld", "number": 8, "target_id": behind}
    first = office.desk(link=link)
    assert office.get(first)["uplink"] == ""
    # Der Anschluss ist danach weg, und ein zweites Gerät entsteht dort gar nicht erst
    assert behind not in {p["id"] for e in office.targets("2.14")["panels"] for p in e["ports"]}
    office.device("BS-2", "switch", 409, place=office.at("2.17"), link=link)
    assert office.db.scalars(select(RackDevice).where(RackDevice.name == "BS-2")).first() is None
    direct = {"way": "direkt", "number": 1, "target_id": office.pid(office.sw[0], "7")}
    second = office.desk("BS-2", "2.17", link=direct)
    assert office.port(second, "1")["connected"] == "SW-1, Anschluss 7"
    office.device("BS-4", "switch", 422, place={"rack_id": office.racks[0], "unit": 9}, link=direct)
    office.device("BS-4", "switch", 409, place=office.at("0.03"), link={**direct, "number": 2})


def test_fiber_of_a_direct_cable(office: Office) -> None:
    """Direktes LWL-Kabel gleich mit Fasertyp; an Kupfer und an einer Leitung gibt es keinen"""
    sfp = office.pid(office.sw[0], "SFP 1")
    link = {"way": "direkt", "prefix": "SFP", "number": 1, "target_id": sfp, "fiber": "os2"}
    device = office.desk(link=link)
    assert office.db.scalars(select(RackCable.fiber)).all() == ["os2"]
    logged = select(AuditLog.details).where(AuditLog.action == "rack_kabel.verbunden")
    newest = office.db.scalars(logged.order_by(AuditLog.occurred_at.desc())).first()
    assert newest is not None and newest["fasertyp"] == "Singlemode OS2"
    # Dasselbe Kabel noch einmal: geändert wird der Typ nur am Kabel
    same = {"way": "direkt", "port_id": office.pid(device, "SFP 1"), "target_id": sfp}
    office.move(device, office.at("2.14"), link=same)
    office.move(device, office.at("2.14"), 409, link={**same, "fiber": "om4"})
    assert office.port(device, "SFP 1")["connected"] == "SW-1, SFP 1"
    copper = {"way": "direkt", "number": 1, "target_id": office.pid(office.sw[0], "7")}
    place = office.at("2.17")
    office.device("BS-2", "switch", 409, place=place, link={**copper, "fiber": "os2"})
    office.device("BS-2", "switch", 422, place=place, link={**copper, "fiber": "om9"})
    office.device(
        "BS-2", "switch", 422, place=place, link={**copper, "way": "patchfeld", "fiber": "os2"}
    )
    assert office.count(RackCable) == 1


def test_moving_out_of_a_rack(office: Office) -> None:
    """Aus dem Behelfs-Rack ins Büro: Das Kabel zum Switch steckt danach vorn am Patchfeld"""
    device = office.switch("BS-1", 1)
    port, up = office.pid(device, "8"), office.pid(office.sw[1], "21")
    cable = office.plug(port, up, "L-7")
    behind = office.pid(office.cu, "17")
    panels = {p["name"]: p for p in office.targets("2.14", port_id=port)["panels"]}
    assert panels["PF-CU"]["takes_cable"]
    link = {"way": "patchfeld", "port_id": port, "target_id": behind}
    office.move(device, office.at("2.14"), link=link)
    assert office.get(device)["uplink"] == ""
    assert office.way(behind)["cable"]["id"] == cable
    assert [stop["device"] for stop in office.way(port)["stops"]] == ["BS-1", "PF-CU", "SW-2"]
    # Innerhalb des Standorts bleibt die Leitung, an einem anderen nicht
    office.move(device, office.at("2.17"))
    assert office.port(device, "8")["connected"] == "PF-CU, Anschluss 17"
    assert office.port(office.cu, "17")["line"] == "BS-1, Anschluss 8"
    office.move(device, office.at("0.03"))
    assert office.port(device, "8")["connected"] == "" and office.get(device)["uplink"] == "fehlt"
    # Zurück ins Rack: Dort gibt es keine Leitung aus dem Raum
    office.move(device, office.at("2.14"), link=link)
    office.move(device, {"rack_id": office.racks[1], "unit": 3})
    assert office.port(device, "8")["connected"] == ""


def test_what_ends_a_line(office: Office) -> None:
    device = office.desk()
    port, behind = office.pid(device, "1"), office.pid(office.cu, "1")
    office.line(port, behind)
    # Das Rack mit dem Patchfeld zieht nicht an einen anderen Standort
    away = {"room_id": office.rooms["0.04"], "name": "B1", "units": 42}
    office.send("put", f"/rack/{office.racks[1]}", away, 409)
    office.move(office.cu, None)
    assert office.port(device, "1")["connected"] == ""
    office.move(office.cu, {"rack_id": office.racks[1], "unit": 5})
    office.line(port, behind)
    office.send("delete", f"/geraete/{office.cu}")
    office.db.rollback()
    assert office.db.get_one(RackPort, port).panel_port_id is None
    actions = office.db.scalars(select(AuditLog.action).where(AuditLog.object_type == LINES)).all()
    assert {f"{LINES}.verbunden", f"{LINES}.mitgetrennt"} <= set(actions)
    office.send("delete", f"/geraete/{device}")


def test_rights(office: Office) -> None:
    """Fremde Geräte und Leitungen; die Bereiche gelten wie bei Kabeln"""
    a, b = office.areas()
    office.login(ADMIN, "rack-chef")
    mine, other = office.desk(area_id=a), office.desk("BS-2", "2.17", area_id=b)
    third = office.desk("BS-5", "2.17", area_id=b)
    body = {"name": "PF-CU", "kind": "patchfeld", "units": 1, "half_depth": True, "area_id": b}
    office.send("put", f"/geraete/{office.cu}", body)
    own, foreign = office.pid(mine, "1"), office.pid(other, "1")
    free, used = office.pid(office.cu, "2"), office.pid(office.cu, "1")
    office.line(foreign, used)
    office.login(READER, "rack-a")
    office.line(office.pid(third, "1"), free, 403)
    office.send("delete", f"/leitung/{foreign}", None, 403)
    office.move(other, office.at("2.14"), 403)
    office.move(other, None, 403)
    office.line(own, free)
    # Über den Umzug des eigenen Geräts kommt niemand an fremde Kabel
    steal = {"way": "direkt", "port_id": foreign, "target_id": free}
    office.move(mine, office.at("2.17"), 409, link=steal)
    office.move(
        mine, office.at("2.17"), 409, link={"way": "patchfeld", "port_id": own, "target_id": used}
    )
    office.send("delete", f"/leitung/{own}")
    # Wer nur liest, sieht nicht einmal die Ziele
    office.login(READER, "rack-leser")
    office.send("get", f"/raum/{office.rooms['2.14']}/ziele?kind=kupfer", None, 403)
    office.line(own, free, 403)
    office.send("delete", f"/leitung/{foreign}", None, 403)
    office.login(["Netz.Reader"], "ohne-racks")
    office.send("get", f"/raum/{office.rooms['2.14']}/ziele?kind=kupfer", None, 403)
    office.line(own, free, 403)


def test_room_with_a_device_stays(office: Office) -> None:
    device = office.desk("BS-1", "2.17")
    office.login([*EDITOR, *PLACES])
    url = f"/api/inventory/rooms/{office.rooms['2.17']}"
    # Die Meldung nennt weder Namen noch Zahl der Geräte
    refused = office.send("delete", url, None, 409)
    assert refused["detail"] == "In diesem Raum stehen noch Geräte ohne Rack."
    office.move(device, None)
    office.send("delete", url)


def test_technical_room_lists_them(office: Office) -> None:
    device = office.device("BS-1", "switch", place=office.at("Verteiler", "Wand"))
    office.plug(office.pid(device, "1"), office.pid(office.sw[1], "1"), "K-1")
    office.line(office.pid(device, "2"), office.pid(office.cu, "2"))
    room = office.send("get", f"/raum/{office.rooms['Verteiler']}")
    assert [(entry["name"], entry["spot"]) for entry in room["loose"]] == [("BS-1", "Wand")]
    outside = office.send("get", f"/raum/{office.rooms['Verteiler']}/kabel")["outside"]
    assert [(entry["label"], entry["port"], entry["room"]) for entry in outside] == [
        ("K-1", "1", "Verteiler"),
        ("", "2", "Verteiler"),
    ]


def test_inventory_follows(office: Office) -> None:
    item = office.hardware("BS-1", room_id=office.rooms["Server"])
    hardware = item.id
    office.login([*ADMIN, *STOCK])
    device = office.desk(hardware_id=hardware)
    office.db.expire_all()
    assert office.db.get_one(InventoryHardware, hardware).room_id == office.rooms["2.14"]
    assert office.get(device)["hints"] == []


def test_list_and_files(office: Office) -> None:
    """Rundlauf als CSV: Raum, Stelle im Raum und Leitung"""
    office.login(["Racks.Reader", "Racks.Editor", "Racks.Admin"])
    device = office.device("BS-1", "switch", place=office.at("2.14", "Regal"))
    office.line(office.pid(device, "1"), office.pid(office.cu, "1"))
    whole = office.export("geraete", "raumleitungen", "kabel")
    assert office.preview(whole)["rows"] == []
    path = f"Standort A, {PREFIX} > Gebäude A > UG > 2.14"
    assert any(f";{path};" in row and row.endswith(";Regal") for row in office.lines("geraete"))
    # Der Standort als Auswahl nimmt sie mit
    assert len(office.lines("geraete", site_id=office.sites["B"])) == 1
    assert len(office.lines("raumleitungen", site_id=office.sites["A"])) == 2
    head = "Gerät;Modell;Rack;Raum;Wo im Raum\n"
    model = office.get(device)["model"]
    result = office.apply(f"{head}BS-2;{model};;Raum 2.17;Tisch\nBS-1;;;2.17;\n")
    assert {row["status"] for row in result["rows"]} == {"neu", "geaendert"}, result["rows"]
    names = {row["name"]: row for row in office.send("get", "/geraete")["devices"]}
    assert names["BS-2"]["standing"]["spot"] == "Tisch"
    assert names["BS-1"]["standing"]["room"]["name"] == "2.17"
    # Ohne Angabe bleibt der Raum; mit Rack gilt das Rack
    assert office.preview("Gerät;Rack;Raum\nBS-1;;\n")["rows"] == []
    office.apply("Gerät;Rack;Unterste HE\nBS-1;A1;9\n")
    assert office.get(device)["place"]["unit"] == 9 and office.port(device, "1")["connected"] == ""
    lines = "Gerät ohne Rack;Anschluss;Patchfeld;Anschluss am Patchfeld\n"
    result = office.preview(f"{lines}BS-2;3;PF-CU;4\nBS-1;3;PF-CU;5\nBS-2;x;PF-CU;6\n")
    assert [row["status"] for row in result["rows"]] == ["neu", "fehler", "fehler"]
    office.apply(f"{lines}BS-2;3;PF-CU;4\n")
    result = office.preview(f"{lines}BS-2;3;PF-CU;7\n")
    assert result["rows"][0]["status"] == "fehler"
    result = office.preview(f"{head}BS-9;{model};;9.99;\nBS-8;{model};;;Tisch\n")
    assert [row["status"] for row in result["rows"]] == ["fehler", "fehler"]


def test_rooms_with_the_same_number(office: Office) -> None:
    """Auf einer Etage können zwei Büros hier gleich heißen; geraten wird dann nicht"""
    office.db.add(
        InventoryRoom(floor_id=office.floor, name="2.14 Lager", kind="", x=1, y=1, w=9, h=9)
    )
    office.db.commit()
    device = office.desk()
    assert office.preview(office.export("geraete"))["rows"] == []
    office.apply("Gerät;Rack;Raum;Wo im Raum\nBS-1;;2.14;Regal\n")
    assert office.get(device)["standing"]["spot"] == "Regal"
    assert office.get(device)["standing"]["room"]["id"] == office.rooms["2.14"]
    model = office.get(device)["model"]
    row = office.preview(f"Gerät;Modell;Raum\nBS-2;{model};2.14\n")["rows"][0]
    assert row["status"] == "fehler" and "mehrmals" in row["reason"]


def test_chosen_way_counts(office: Office) -> None:
    """Dasselbe Ziel auf dem anderen Weg ist eine andere Verbindung"""
    device = office.switch("BS-1", 1)
    port, front = office.pid(device, "7"), office.pid(office.cu, "7")
    # Beide im selben Raum: erst vorn am Patchfeld gesteckt, dann aus dem Büro von hinten
    office.plug(port, front)
    link = {"way": "patchfeld", "port_id": port, "target_id": front}
    office.move(device, office.at("2.14"), link=link)
    assert office.count(RackCable) == 0
    assert office.port(office.cu, "7")["line"] == "BS-1, Anschluss 7"
    # Noch einmal dasselbe ändert nichts, „direkt“ löst die Leitung
    office.move(device, office.at("2.14"), link=link)
    assert office.port(office.cu, "7")["line"] == "BS-1, Anschluss 7"
    up = office.pid(office.sw[1], "9")
    office.move(device, office.at("2.14"), link={**link, "way": "direkt", "target_id": up})
    assert office.port(office.cu, "7")["line"] == ""
    assert office.port(device, "7")["connected"] == "SW-2, Anschluss 9"


def test_moving_keeps_to_own_areas(office: Office) -> None:
    """Umstecken folgt beim Umzug denselben Bereichen wie das Stecken"""
    a, b = office.areas()
    office.login(ADMIN, "rack-chef")
    device = office.switch("BS-1", 1, area_id=a)
    for row, kind in ((office.sw[1], "switch"), (office.cu, "patchfeld")):
        name = office.get(row)["name"]
        body = {"name": name, "kind": kind, "units": 1, "half_depth": True, "area_id": b}
        office.send("put", f"/geraete/{row}", body)
    port, up = office.pid(device, "8"), office.pid(office.sw[1], "21")
    behind = office.pid(office.cu, "17")
    office.plug(port, up)
    office.login(READER, "rack-a")
    panels = {p["name"]: p for p in office.targets("2.14", port_id=port)["panels"]}
    assert not panels["PF-CU"]["takes_cable"]
    link = {"way": "patchfeld", "port_id": port, "target_id": behind}
    office.move(device, office.at("2.14"), link=link)
    assert office.port(office.cu, "17")["line"] == "BS-1, Anschluss 8"
    assert office.way(behind)["cable"] is None and office.count(RackCable) == 0


def test_hint_only_without_a_cable(office: Office) -> None:
    """„Endet am Patchfeld“ heißt: Vorn steckt wirklich nichts"""
    device = office.desk()
    server = office.device("SRV-9", "server", place={"rack_id": office.racks[1], "unit": 20})
    behind = office.pid(office.cu, "3")
    office.line(office.pid(device, "1"), behind)
    assert office.get(device)["uplink"] == "patchfeld"
    network = next(
        g["ports"][0]["id"]
        for g in office.send("get", f"/geraete/{server}")["ports"]
        if g["kind"] == "kupfer"
    )
    office.plug(behind, network)
    assert office.get(device)["uplink"] == "fehlt"


def test_bulk_names_lines(office: Office) -> None:
    device = office.desk()
    office.line(office.pid(device, "1"), office.pid(office.cu, "1"))
    body = {"ids": [device, office.cu], "action": "loeschen"}
    found = office.send("post", "/geraete/bulk/preview", body)
    assert str(found).count("1 Leitung in Räume") == 2


def test_rack_or_room(office: Office) -> None:
    device = office.desk()
    office.move(device, {"rack_id": office.racks[0], "unit": 9, **office.at("2.17")}, 422)
    assert office.get(device)["standing"]["room"]["id"] == office.rooms["2.14"]


def test_short_room_name_beside_a_rack(office: Office) -> None:
    """Heißt ein Büro auf einer anderen Etage wie der Technikraum, gilt beim Rack der Technikraum"""
    office.login(["Racks.Reader", "Racks.Editor", "Racks.Admin"])
    section = office.db.get_one(InventoryFloor, office.floor).section_id
    floor = InventoryFloor(section_id=section, name="OG 9")
    office.db.add(floor)
    office.db.flush()
    rack = office.db.get_one(Rack, office.racks[0])
    name = office.db.get_one(InventoryRoom, rack.room_id).name = "U.01"
    office.db.add(InventoryRoom(floor_id=floor.id, name=name, kind="", x=1, y=1, w=9, h=9))
    office.db.commit()
    model = office.get(office.sw[0])["model"]
    head = "Gerät;Modell;Rack;Raum;Unterste HE\n"
    rows = office.preview(f"{head}N-1;{model};{rack.name};{name};30\nN-2;{model};;{name};\n")[
        "rows"
    ]
    assert [row["status"] for row in rows] == ["neu", "fehler"], rows
    assert "mehrmals" in rows[1]["reason"]
