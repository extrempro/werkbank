"""Racks & Kabel: Kabel, Strecken, der Weg eines Anschlusses und was beim Umbauen damit passiert."""

import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, login_as, make_app
from tests.test_racks import ADMIN, EDITOR, READER, World, _clean
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import InventoryRoom
from werkbank.modules.racks import cables, common
from werkbank.modules.racks.common import RoomRef
from werkbank.modules.racks.models import RackCable, RackDevice, RackPort, RackPortGroup, RackRun
from werkbank.modules.racks.plan_models import PlanPlace
from werkbank.modules.racks.racks import far_name

pytestmark = pytest.mark.db


class Net(World):
    """Zwei Räume mit je einem Rack, Switch und LWL-Patchfeld; dazu ein Server im ersten."""

    def __init__(self, db: Session, client: TestClient) -> None:
        super().__init__(db, client)
        self.login(ADMIN)
        self.racks = [self.rack("A1"), self.rack("B1", "Verteiler")]
        self.sw = [self.switch(f"SW-{n}", n - 1) for n in (1, 2)]
        self.pf = [self.panel(f"PF-{n}", n - 1) for n in (1, 2)]
        self.srv = self.device("SRV-1", place={"rack_id": self.racks[0], "unit": 1})

    def switch(self, name: str, rack: int, **more: Any) -> int:
        unit = 40 - 2 * self.count(RackDevice)
        place = {"rack_id": self.racks[rack], "unit": unit}
        return int(self.device(name, "switch", place=place, **more))

    def panel(self, name: str, rack: int, **more: Any) -> int:
        """Patchfeld mit 24 LWL-Anschlüssen"""
        unit = 40 - 2 * self.count(RackDevice)
        groups = {"groups": [{"kind": "lwl", "count": 24}]}
        place = {"rack_id": self.racks[rack], "unit": unit}
        device = int(self.device(name, "patchfeld", place=place, **more))
        self.send("put", f"/geraete/{device}/anschluesse", groups)
        return device

    def count(self, table: Any) -> int:
        self.db.rollback()
        return int(self.db.scalar(select(func.count()).select_from(table)) or 0)

    def port(self, device: int, name: str) -> dict[str, Any]:
        for group in self.send("get", f"/geraete/{device}")["ports"]:
            for port in group["ports"]:
                if port["name"] == name:
                    return dict(port)
        raise AssertionError(name)

    def pid(self, device: int, name: str) -> int:
        return int(self.port(device, name)["id"])

    def plug(self, a: int, b: int, label: str = "", code: int = 200) -> Any:
        body = {"port_id": a, "other_id": b, "label": label}
        return self.send("post", "/kabel", body, code).get("id")

    def run(self, name: str = "S1", count: int = 12, code: int = 200, **more: Any) -> Any:
        body = {
            "name": name,
            "a_port_id": self.pid(self.pf[0], "1"),
            "b_port_id": self.pid(self.pf[1], "1"),
            "count": count,
            **more,
        }
        return self.send("post", "/strecken", body, code).get("id")

    def way(self, port: int) -> dict[str, Any]:
        return dict(self.send("get", f"/anschluesse/{port}"))

    def history(self, device: int) -> list[str]:
        return [
            f"{c['feld']}: {c['vorher']} → {c['nachher']}"
            for item in self.send("get", f"/geraete/{device}/verlauf")
            for c in item["changes"]
            if c["feld"].startswith(("Kabel", "Feste Leitung"))
        ]


@pytest.fixture
def net(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Net]:
    _clean(db_session)
    yield Net(db_session, client_for(make_app(settings_with_key(tmp_path))))
    _clean(db_session)


def test_way_through_two_rooms(net: Net) -> None:
    run = net.run()
    sfp = [net.pid(net.sw[n], "SFP 1") for n in (0, 1)]
    front = [net.pid(net.pf[n], "3") for n in (0, 1)]
    # Nur das erste Kabel steckt: Der Weg endet offen am Patchfeld im anderen Raum
    first = net.plug(sfp[0], front[0], "L-001")
    way = net.way(sfp[0])
    assert [stop["device"] for stop in way["stops"]] == ["SW-1", "PF-1", "PF-2"]
    assert way["open_ends"] == [front[1]] and way["cable"]["other"] == "PF-1, Anschluss 3"
    net.plug(sfp[1], front[1], "L-002")
    for port in (*sfp, *front):
        way = net.way(port)
        names = [stop["device"] for stop in way["stops"]]
        assert sorted(names) == ["PF-1", "PF-2", "SW-1", "SW-2"]
        assert names in (names_of := ["SW-1", "PF-1", "PF-2", "SW-2"], names_of[::-1])
        assert way["open_ends"] == [] and not way["cut"]
        vias = [(s["via"]["type"], s["via"]["name"], s["via"]["no"]) for s in way["stops"][1:]]
        middle = ("strecke", "S1", 3)
        ends = [("kabel", "L-001", None), ("kabel", "L-002", None)]
        expected = [ends[0], middle, ends[1]]
        assert vias == (expected if names[0] == "SW-1" else expected[::-1])
        assert way["stops"][0]["via"] is None
        rooms = [stop["room"]["name"] for stop in way["stops"]]
        assert sorted(rooms) == ["Server", "Server", "Verteiler", "Verteiler"]
    # Am Gerät steht, was vorn steckt und hinten aufgelegt ist
    seen = net.port(net.pf[0], "3")
    assert seen["connected"] == "SW-1, SFP 1" and seen["run"] == {
        "id": run,
        "name": "S1",
        "no": 3,
        "fiber": "",
    }
    assert net.port(net.pf[0], "13")["run"] is None
    # Trennen und wieder frei
    net.send("delete", f"/kabel/{first}")
    net.send("delete", f"/kabel/{first}", None, 404)
    assert [stop["device"] for stop in net.way(sfp[0])["stops"]] == ["SW-1"]
    assert net.history(net.sw[0]) == [
        "Kabel an SFP 1: PF-1, Anschluss 3 (L-001) → ",
        "Kabel an SFP 1:  → PF-1, Anschluss 3 (L-001)",
    ]
    assert len(net.history(net.pf[0])) == 3


def test_what_can_be_connected(net: Net) -> None:
    sfp, copper = net.pid(net.sw[0], "SFP 1"), net.pid(net.sw[0], "1")
    nic = net.pid(net.srv, "NIC 1")
    free = net.send("get", f"/anschluesse/{copper}/freie")
    assert free["room"] == "Server" and free["kind_text"] == "Kupfer (RJ45)"
    # Nur gleiche Art, gleicher Raum, anderes Gerät
    assert [d["name"] for d in free["devices"]] == ["SRV-1"]
    assert [d["name"] for d in net.send("get", f"/anschluesse/{sfp}/freie")["devices"]] == ["PF-1"]
    for a, b, code in (
        (copper, copper, 422),
        (copper, sfp, 409),
        (copper, net.pid(net.sw[0], "2"), 409),
        (copper, net.pid(net.sw[1], "1"), 409),
        (sfp, net.pid(net.pf[1], "1"), 409),
        (copper, 2_000_000_000, 404),
        (0, copper, 422),
    ):
        net.plug(a, b, code=code)
    assert net.count(RackCable) == 0
    net.plug(copper, nic, "  K-001 \n")
    assert net.way(nic)["cable"]["label"] == "K-001"
    # Belegtes verschwindet aus der Auswahl und lässt sich nicht noch einmal verbinden
    net.plug(net.pid(net.sw[0], "2"), nic, code=409)
    names = [
        p["name"] for p in net.send("get", f"/anschluesse/{copper}/freie")["devices"][0]["ports"]
    ]
    assert names == ["NIC 2", "NIC 3", "NIC 4"]
    # Am Patchfeld verbindet ein Kabel auch zwei Anschlüsse desselben Geräts
    net.plug(net.pid(net.pf[0], "23"), net.pid(net.pf[0], "24"))
    # Ohne Rack kein Kabel
    spare = net.device("SW-R", "switch")
    net.plug(net.pid(spare, "1"), copper, code=409)
    net.send("get", f"/anschluesse/{net.pid(spare, '1')}/freie", None, 409)


def test_labels(net: Net) -> None:
    cable = net.plug(net.pid(net.sw[0], "1"), net.pid(net.srv, "NIC 1"), "alt")
    net.send("put", f"/kabel/{cable}", {"label": "neu"})
    net.send("put", f"/kabel/{cable}", {"label": "neu"})
    net.send("put", f"/kabel/{cable}", {"label": "x" * 41}, 422)
    assert (
        net.history(net.srv)[0]
        == "Kabel an NIC 1: SW-1, Anschluss 1 (alt) → SW-1, Anschluss 1 (neu)"
    )
    assert len(net.history(net.srv)) == 2


def test_runs(net: Net) -> None:
    panels = net.send("get", "/strecken/patchfelder")
    assert [(p["name"], p["room"], p["free"]) for p in panels] == [
        ("PF-1", "Server", 24),
        ("PF-2", "Verteiler", 24),
    ]
    run = net.run("Trasse 1", 12)
    net.run(
        "trasse 1", 1, 409, a_port_id=net.pid(net.pf[0], "20"), b_port_id=net.pid(net.pf[1], "20")
    )
    # Belegt, zu viele, falsche Art, gleiches Feld, kein Patchfeld
    net.run("S2", 1, 409)
    late = {"a_port_id": net.pid(net.pf[0], "20"), "b_port_id": net.pid(net.pf[1], "13")}
    net.run("S2", 6, 409, **late)
    net.run("S2", 97, 422, **late)
    net.run("S2", 1, 422, **{**late, "b_port_id": net.pid(net.pf[0], "21")})
    net.run("S2", 1, 409, **{**late, "b_port_id": net.pid(net.sw[1], "SFP 1")})
    net.run(" ", 1, 422, **late)
    copper = net.device("PF-K", "patchfeld", place={"rack_id": net.racks[1], "unit": 3})
    net.run("S2", 1, 409, **{**late, "b_port_id": net.pid(copper, "1")})
    net.run("S2", 5, **late)
    net.plug(net.pid(net.sw[0], "SFP 1"), net.pid(net.pf[0], "2"))
    data = net.send("get", "/strecken")
    assert [(r["name"], r["count"], r["used"]) for r in data["runs"]] == [
        ("S2", 5, 0),
        ("Trasse 1", 12, 1),
    ]
    assert {end["plug"] for r in data["runs"] for end in (r["a"], r["b"])} == {""}
    # Die Steckerform kommt vom Patchfeld, je Seite eine eigene
    net.db.rollback()
    net.db.execute(
        update(RackPortGroup).where(RackPortGroup.device_id == net.pf[0]).values(plug="LC")
    )
    net.db.commit()
    named = net.send("get", f"/strecken/{run}")["run"]
    assert (named["a"]["plug"], named["b"]["plug"]) == ("LC", "")
    lines = net.send("get", f"/strecken/{run}")["lines"]
    assert len(lines) == 12 and lines[1]["a"]["connected"] == "SW-1, SFP 1"
    assert lines[1]["b"]["connected"] == "" and lines[1]["b"]["name"] == "2"
    # Im Raum stehen die Strecken, die dort enden; an freien Anschlüssen steht das Ziel
    assert len(net.send("get", f"/raum/{net.rooms['Server']}")["runs"]) == 2
    free = net.send("get", f"/anschluesse/{net.pid(net.sw[0], 'SFP 2')}/freie")["devices"][0][
        "ports"
    ]
    assert free[0]["leads_to"] == "Verteiler (Trasse 1)"
    rows = sheet_rows(net.send("post", "/strecken/export", {"ids": [run]}))
    assert rows[1][:4] == ["Trasse 1", "LWL", "12", "1"] and "PF-1" in rows[1] and len(rows) == 2
    # Umbenennen und löschen; das Kabel vorn bleibt
    net.send("put", f"/strecken/{run}", {"name": "s2"}, 409)
    net.send("put", f"/strecken/{run}", {"name": "Trasse 2"})
    net.send("delete", f"/strecken/{run}")
    net.send("get", f"/strecken/{run}", None, 404)
    net.send("delete", f"/strecken/{run}", None, 404)
    assert net.count(RackCable) == 1
    way = net.way(net.pid(net.sw[0], "SFP 1"))
    assert [stop["device"] for stop in way["stops"]] == ["SW-1", "PF-1"]
    assert [text.split(":")[0] for text in net.history(net.pf[1])] == ["Feste Leitung"] * 4


def test_list_of_cables(net: Net) -> None:
    """Alle Patchkabel mit dem Gerät am anderen Ende der festen Leitung"""
    assert net.send("get", "/kabel") == {
        "cables": [],
        "connections": [],
        "sites": net.send("get", "/kabel")["sites"],
        "rooms": [],
        "areas": [],
        "own_areas": [],
    }
    net.run()
    ports = [net.pid(net.pf[n], "3") for n in (0, 1)]
    # Zuerst das Patchfeld genannt: In der Liste steht es trotzdem hinten
    first = net.plug(ports[0], net.pid(net.sw[0], "SFP 1"), "L-001")
    row = net.send("get", "/kabel")["cables"][0]
    assert (row["a"]["device"], row["a"]["port"]) == ("SW-1", "SFP 1")
    assert (row["b"]["device"], row["b"]["patch"]) == ("PF-1", True)
    # Drüben steckt noch nichts: Der Weg endet am Patchfeld
    assert (row["next"]["end"]["device"], row["next"]["end"]["port"]) == ("PF-2", "3")
    assert not row["next"]["plugged"] and row["back"] is None
    second = net.plug(net.pid(net.sw[1], "SFP 1"), ports[1])
    copper = net.plug(net.pid(net.sw[0], "1"), net.pid(net.srv, "NIC 1"), "K-001")
    dead_end = net.plug(net.pid(net.sw[0], "SFP 2"), net.pid(net.pf[0], "20"))
    data = net.send("get", "/kabel")
    rooms = {room["id"]: room["name"] for room in data["rooms"]}
    assert set(rooms.values()) == {"Server", "Verteiler"}
    rows = {row["id"]: row for row in data["cables"]}
    assert list(rows) == [first, second, copper, dead_end]
    far = rows[first]["next"]
    assert (far["end"]["device"], far["end"]["port"], far["runs"]) == ("SW-2", "SFP 1", ["S1"])
    assert rooms[rows[first]["room_id"]] == "Server" and rooms[far["room_id"]] == "Verteiler"
    assert rows[second]["next"]["end"]["device"] == "SW-1"
    assert rows[copper]["next"] is None and rows[dead_end]["next"] is None
    assert rows[copper]["kind"] == "kupfer" and rows[copper]["can_edit"]
    # Export: alles oder die Treffer, mit Eintrag im Audit-Log
    sheet = sheet_rows(net.send("post", "/kabel/export", {"ids": [first, 2_000_000_000]}))
    assert len(sheet) == 2 and sheet[1][:2] == ["L-001", "LWL"]
    assert {"SW-1", "PF-1", "SW-2", "S1", "Verteiler"} <= set(sheet[1])
    assert len(sheet_rows(net.send("post", "/kabel/export", {"ids": None}))) == 5
    net.send("post", "/kabel/export", {"ids": [0]}, 422)
    net.db.rollback()
    logged = net.db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "rack_kabel.exportiert")
        .order_by(AuditLog.occurred_at)
    )
    assert [entry.details for entry in logged][-2:] == [{"anzahl": 1}, {"anzahl": 4}]


def test_list_between_two_panels(net: Net) -> None:
    """Dosenfeld an Verteilerfeld: Beide Enden können weiterführen, auch zu einem Access Point."""
    net.run("S1", 2)
    sockets = net.panel("PF-D", 0)
    place = PlanPlace(
        floor_id=net.db.scalars(select(InventoryRoom.floor_id)).first(),
        name="AP-7",
        x=0.5,
        y=0.5,
        port_id=net.pid(sockets, "1"),
    )
    net.db.add(place)
    net.db.commit()
    joined = net.plug(net.pid(sockets, "1"), net.pid(net.pf[0], "1"))
    alone = net.plug(net.pid(sockets, "2"), net.pid(net.pf[0], "20"))
    far = net.plug(net.pid(net.sw[1], "SFP 1"), net.pid(net.pf[1], "1"))
    rows = {row["id"]: row for row in net.send("get", "/kabel")["cables"]}
    row = rows[joined]
    assert row["back"]["access_point"] == "AP-7" or row["next"]["access_point"] == "AP-7"
    ways = [row["next"], row["back"]]
    assert [way["end"]["device"] for way in ways if way["end"]] == ["SW-2"]
    assert rows[alone]["next"] is None and rows[alone]["back"] is None
    # Von drüben endet der Weg am Dosenfeld: Dort steckt etwas, und dahinter ist der Access Point
    end = rows[far]["next"]
    assert (end["end"]["device"], end["access_point"], end["plugged"]) == ("PF-D", "AP-7", True)
    sheet = sheet_rows(net.send("post", "/kabel/export", {"ids": [joined, far]}))
    assert all("AP-7" in line for line in sheet[1:])


def paths(net: Net) -> dict[str, dict[str, Any]]:
    """Verbindungen nach ihrem Weg, z. B. „SW-1 SFP 1 > PF-1 3“"""
    return {
        " > ".join(f"{stop['device']} {stop['port']}" for stop in row["stops"]): row
        for row in net.send("get", "/kabel")["connections"]
    }


def test_connections(net: Net) -> None:
    """Jede Verbindung einmal, von Ende zu Ende, mit demselben Weg wie am Anschluss"""
    run = net.run()
    assert paths(net) == {}  # An der festen Leitung steckt noch nichts
    left, right = (net.pid(panel, "3") for panel in net.pf)
    sfp = [net.pid(switch, "SFP 1") for switch in net.sw]
    net.db.execute(
        update(RackPortGroup).where(RackPortGroup.device_id == net.pf[0]).values(plug="LC")
    )
    net.db.commit()
    first = net.plug(right, sfp[1], "L-002")
    half = paths(net)["SW-2 SFP 1 > PF-2 3 > PF-1 3"]
    assert half["open_ends"] == [left]
    second = net.plug(left, sfp[0], "L-001")
    server = net.plug(net.pid(net.srv, "NIC 1"), net.pid(net.sw[0], "1"), "K-001")
    found = paths(net)
    whole = found["SW-1 SFP 1 > PF-1 3 > PF-2 3 > SW-2 SFP 1"]
    # Der Switch steht vorn, auch wenn der Server zuerst genannt war
    assert found.keys() == {
        "SW-1 SFP 1 > PF-1 3 > PF-2 3 > SW-2 SFP 1",
        "SW-1 1 > SRV-1 NIC 1",
    }
    assert whole["open_ends"] == [] and whole["id"] == min(left, right, *sfp)
    assert [stop["via"] for stop in whole["stops"]] == [
        None,
        {"type": "kabel", "id": second, "name": "L-001", "no": None, "fiber": ""},
        {"type": "strecke", "id": run, "name": "S1", "no": 3, "fiber": ""},
        {"type": "kabel", "id": first, "name": "L-002", "no": None, "fiber": ""},
    ]
    # Kupfer ist immer RJ45; bei LWL steht die Steckerform am Gerät, hier nur am ersten Patchfeld
    assert [stop["plug"] for stop in whole["stops"]] == ["", "LC", "", ""]
    assert {stop["plug"] for stop in found["SW-1 1 > SRV-1 NIC 1"]["stops"]} == {"RJ45"}
    way = net.way(sfp[0])
    assert [stop["port_id"] for stop in way["stops"]] == [s["port_id"] for s in whole["stops"]]
    # Export in der gewählten Reihenfolge, jede einmal, mit Eintrag im Audit-Log
    direct = found["SW-1 1 > SRV-1 NIC 1"]["id"]
    body = {"ids": [direct, whole["id"], direct, 2_000_000_000]}
    sheet = sheet_rows(net.send("post", "/kabel/verbindungen/export", body))
    assert [row[3] for row in sheet[:1]] == ["Von: Gerät"]
    assert [row[2] for row in sheet[1:]] == ["SW-1", "SW-1"]
    assert {"K-001", "RJ45"} <= set(sheet[1]) and server
    assert {"PF-1 3, PF-2 3", "L-001, L-002", "S1 Nr. 3", "SW-2"} <= set(sheet[2])
    assert len(sheet_rows(net.send("post", "/kabel/verbindungen/export", {"ids": None}))) == 3
    net.send("post", "/kabel/verbindungen/export", {"ids": [0]}, 422)
    net.db.rollback()
    logged = net.db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "rack_verbindungen.exportiert")
        .order_by(AuditLog.occurred_at)
    )
    assert [entry.details for entry in logged][-2:] == [{"anzahl": 2}, {"anzahl": 2}]


def test_connections_with_open_ends(net: Net) -> None:
    """Offen ist ein Ende nur am Patchfeld, ohne Beschriftung und ohne Access Point."""
    net.run("S1", 3)
    for index, number in enumerate(("1", "2", "3", "20"), 1):
        net.plug(net.pid(net.sw[0], f"SFP {index}"), net.pid(net.pf[0], number))
    net.send("put", f"/anschluesse/{net.pid(net.pf[1], '2')}", {"label": "1.05-2"})
    net.db.add(
        PlanPlace(
            floor_id=net.db.scalars(select(InventoryRoom.floor_id)).first(),
            name="AP-7",
            x=0.5,
            y=0.5,
            port_id=net.pid(net.pf[1], "3"),
        )
    )
    net.db.commit()
    found = paths(net)
    opened = {path for path, row in found.items() if row["open_ends"]}
    assert opened == {"SW-1 SFP 1 > PF-1 1 > PF-2 1", "SW-1 SFP 4 > PF-1 20"}
    last = found["SW-1 SFP 3 > PF-1 3 > PF-2 3"]["stops"][-1]
    assert last["access_point"] == "AP-7"


def test_connections_in_a_ring(net: Net) -> None:
    net.run("S1", 2)
    for panel in net.pf:
        net.plug(net.pid(panel, "1"), net.pid(panel, "2"))
    (ring,) = net.send("get", "/kabel")["connections"]
    assert len({stop["port_id"] for stop in ring["stops"]}) == len(ring["stops"]) == 4
    assert ring["open_ends"] == []


def test_list_ends_in_a_ring(net: Net) -> None:
    """Im Kreis gesteckt endet „Weiter nach“ trotzdem."""
    net.run("S1", 2)
    for panel in net.pf:
        net.plug(net.pid(panel, "1"), net.pid(panel, "2"))
    rows = net.send("get", "/kabel")["cables"]
    assert len(rows) == 2 and all(row["next"]["runs"] == ["S1"] for row in rows)


def test_ring_and_long_ways(net: Net, monkeypatch: pytest.MonkeyPatch) -> None:
    """Im Kreis gesteckt oder sehr lang: Der Weg endet trotzdem."""
    net.run()
    a, b = ([net.pid(panel, n) for n in ("1", "2")] for panel in net.pf)
    net.plug(a[0], a[1])
    way = net.way(a[0])
    assert len(way["stops"]) == 4 and sorted(way["open_ends"]) == sorted(b)
    net.plug(b[0], b[1])
    way = net.way(a[0])
    assert len(way["stops"]) == 4 and way["open_ends"] == [] and not way["cut"]
    monkeypatch.setattr(cables, "MAX_STOPS", 1)
    way = net.way(net.pid(net.pf[0], "1"))
    assert way["cut"] and len(way["stops"]) == 3
    # Der Ring schließt sich erst in der anderen Richtung: keine Station doppelt
    monkeypatch.setattr(cables, "MAX_STOPS", 2)
    way = net.way(net.pid(net.pf[0], "1"))
    assert len({stop["port_id"] for stop in way["stops"]}) == len(way["stops"]) == 4
    assert not way["cut"]


def test_cables_do_not_hide_history(net: Net, monkeypatch: pytest.MonkeyPatch) -> None:
    """Wer nur das andere Ende pflegt, verdrängt mit Kabeln nichts aus dem Verlauf."""
    monkeypatch.setattr(common, "HISTORY_ROWS", 3)
    cable = net.plug(net.pid(net.sw[0], "1"), net.pid(net.srv, "NIC 1"))
    for number in range(5):
        net.send("put", f"/kabel/{cable}", {"label": f"K-{number}"})
    items = net.send("get", f"/geraete/{net.srv}/verlauf")
    assert [item["action"] for item in items] == ["geaendert"] * 3 + ["angelegt"]
    # Mehrere Kabel auf einmal getrennt: ein Eintrag je Gerät
    net.plug(net.pid(net.sw[0], "2"), net.pid(net.srv, "NIC 2"))
    net.send("put", f"/geraete/{net.srv}/platz", {"place": None})
    assert len(net.send("get", f"/geraete/{net.sw[0]}/verlauf")[0]["changes"]) == 2


def test_only_panels_connect_to_themselves(net: Net) -> None:
    net.plug(net.pid(net.pf[0], "1"), net.pid(net.pf[0], "2"))
    changed = {"name": "PF-1", "kind": "switch", "units": 1, "half_depth": True}
    net.send("put", f"/geraete/{net.pf[0]}", changed, 409)


def test_own_kinds_with_rare_letters(net: Net) -> None:
    """Python und PostgreSQL wandeln „İ“ verschieden in Kleinbuchstaben um."""
    for device in (net.sw[0], net.srv):
        groups = {"groups": [{"kind": "\u0130SDN", "count": 1}]}
        net.send("put", f"/geraete/{device}/anschluesse", groups)
    net.plug(net.pid(net.sw[0], "1"), net.pid(net.srv, "1"))


def test_moving_devices(net: Net) -> None:
    net.run()
    nic, copper = net.pid(net.srv, "NIC 1"), net.pid(net.sw[0], "1")
    net.plug(copper, nic, "K-1")
    # Im selben Raum bleibt das Kabel, auch in einem anderen Rack
    second = net.rack("A2")
    net.send("put", f"/geraete/{net.srv}/platz", {"place": {"rack_id": second, "unit": 1}})
    assert net.count(RackCable) == 1
    # Das Rack zieht nicht um, solange Kabel daraus herausführen
    body = {"room_id": net.rooms["Verteiler"], "name": "A2", "units": 42}
    net.send("put", f"/rack/{second}", body, 409)
    # In einen anderen Raum: getrennt, mit Verlauf an beiden Geräten
    net.send("put", f"/geraete/{net.srv}/platz", {"place": {"rack_id": net.racks[1], "unit": 1}})
    assert net.count(RackCable) == 0
    assert net.history(net.sw[0])[0] == "Kabel an 1: SRV-1, NIC 1 (K-1) → "
    assert net.history(net.srv)[0] == "Kabel an NIC 1: SW-1, Anschluss 1 (K-1) → "
    net.send("put", f"/rack/{second}", body)
    # Ausbauen trennt; ein Patchfeld mit Strecke bleibt
    net.plug(net.pid(net.sw[1], "1"), nic)
    net.send("put", f"/geraete/{net.srv}/platz", {"place": None})
    assert net.count(RackCable) == 0
    panel = f"/geraete/{net.pf[0]}"
    net.send("put", f"{panel}/platz", {"place": None}, 409)
    net.send("delete", panel, None, 409)
    changed = {"name": "PF-1", "kind": "sonstiges", "units": 1, "half_depth": True}
    net.send("put", panel, changed, 409)
    net.send("put", panel, {**changed, "kind": "patchfeld"})
    # Umsetzen geht: Die Strecke führt dann eben woandershin
    net.send("put", f"{panel}/platz", {"place": {"rack_id": net.racks[1], "unit": 10}})
    assert net.send("get", "/strecken")["runs"][0]["a"]["room"]["name"] == "Verteiler"


def test_removing_ports(net: Net) -> None:
    run = net.run("S1", 2)
    net.plug(net.pid(net.sw[0], "48"), net.pid(net.srv, "NIC 1"))
    groups = net.send("get", f"/geraete/{net.sw[0]}")["ports"]

    def body(device_groups: list[dict[str, Any]], **first: Any) -> dict[str, Any]:
        out = [
            {
                **{k: g[k] for k in ("id", "kind", "prefix", "side", "rows")},
                "count": len(g["ports"]),
            }
            for g in device_groups
        ]
        out[0].update(first)
        return {"groups": out}

    path = f"/geraete/{net.sw[0]}/anschluesse"
    net.send("put", path, body(groups, kind="lwl"), 409)
    assert net.count(RackCable) == 1
    net.send("put", path, body(groups, count=47))
    assert net.count(RackCable) == 0
    assert net.port(net.srv, "NIC 1")["connected"] == ""
    # Hinter diesen Anschlüssen liegt eine Strecke
    panel = net.send("get", f"/geraete/{net.pf[0]}")["ports"]
    path = f"/geraete/{net.pf[0]}/anschluesse"
    changes: list[dict[str, Any]] = [
        {"groups": []},
        body(panel, count=1),
        body(panel, kind="kupfer"),
    ]
    for change in changes:
        net.send("put", path, change, 409)
    net.send("put", path, body(panel, count=2))
    net.send("delete", f"/strecken/{run}")
    net.send("put", path, {"groups": []})


def test_deleting_devices(net: Net) -> None:
    net.run()
    net.plug(net.pid(net.sw[0], "1"), net.pid(net.srv, "NIC 1"), "K-1")
    net.plug(net.pid(net.sw[0], "2"), net.pid(net.srv, "NIC 2"))
    net.plug(net.pid(net.sw[0], "SFP 1"), net.pid(net.pf[0], "1"))
    ids = [net.srv, net.pf[0]]
    preview = net.send("post", "/geraete/bulk/preview", {"ids": ids, "action": "ausbauen"})
    assert preview["affected"] == 1 and "2 Kabel" in preview["samples"][0]["before"]
    assert preview["groups"][1]["reason"] == "eine feste Leitung ist noch aufgelegt"
    net.send("delete", f"/geraete/{net.srv}")
    assert net.count(RackCable) == 1
    assert net.port(net.sw[0], "1")["connected"] == ""
    result = net.send(
        "post", "/geraete/bulk/apply", {"ids": [*net.sw, *net.pf], "action": "loeschen"}
    )
    assert result["affected"] == 2 and result["skipped"] == 2
    assert net.count(RackCable) == 0 and net.port(net.pf[0], "1")["connected"] == ""
    query = (
        select(AuditLog).where(AuditLog.action == "rack_kabel.mitgetrennt").order_by(AuditLog.id)
    )
    last = net.db.scalars(query).all()[-1]
    assert last.details is not None and last.details["anzahl"] == 1


def test_deleting_runs(net: Net) -> None:
    net.run("S1", 2)
    more = {"a_port_id": net.pid(net.pf[0], "5"), "b_port_id": net.pid(net.pf[1], "5")}
    net.run("S2", 2, **more)
    ids = [run["id"] for run in net.send("get", "/strecken")["runs"]]
    body = {"ids": [*ids, 2_000_000_000], "action": "loeschen"}
    assert net.send("post", "/strecken/bulk/preview", body)["affected"] == 2
    result = net.send("post", "/strecken/bulk/apply", body)
    assert result["affected"] == 2 and result["skipped"] == 1
    assert net.count(RackRun) == 0
    used = select(func.count()).where(RackPort.run_id.is_not(None))
    assert net.db.scalar(used) == 0


def test_who_may_what(net: Net) -> None:
    run = net.run()
    sfp, front = net.pid(net.sw[0], "SFP 1"), net.pid(net.pf[0], "1")
    cable = net.plug(sfp, front)
    copper, nic = net.pid(net.sw[0], "1"), net.pid(net.srv, "NIC 1")
    new_run = {
        "name": "S9",
        "a_port_id": net.pid(net.pf[0], "20"),
        "b_port_id": net.pid(net.pf[1], "20"),
        "count": 1,
    }
    bulk = {"ids": [run], "action": "loeschen"}
    writes: list[tuple[str, str, Any]] = [
        ("get", f"/anschluesse/{copper}/freie", None),
        ("post", "/kabel", {"port_id": copper, "other_id": nic}),
        ("put", f"/kabel/{cable}", {"label": "x"}),
        ("delete", f"/kabel/{cable}", None),
        ("get", "/strecken/patchfelder", None),
        ("post", "/strecken", new_run),
        ("put", f"/strecken/{run}", {"name": "x"}),
        ("delete", f"/strecken/{run}", None),
        ("post", "/strecken/bulk/preview", bulk),
        ("post", "/strecken/bulk/apply", bulk),
    ]
    reads: list[tuple[str, str, Any]] = [
        ("get", f"/anschluesse/{sfp}", None),
        ("get", "/strecken", None),
        ("get", f"/strecken/{run}", None),
        ("post", "/strecken/export", {"ids": None}),
        ("get", "/kabel", None),
        ("post", "/kabel/export", {"ids": None}),
    ]
    net.login(READER, "kabel-leser")
    for method, path, body in writes:
        net.send(method, path, body, 403)
    for method, path, body in reads:
        net.send(method, path, body)
    way = net.way(sfp)
    assert not way["can_connect"] and not way["can_label"] and not way["cable"]["can_edit"]
    net.login(["Netz.Reader", "Netz.Editor", "Netz.Admin", "Bestand.Editor"], "kabel-fremd")
    for method, path, body in writes + reads:
        net.send(method, path, body, 403)
    assert net.count(RackCable) == 1 and net.count(RackRun) == 1


def test_areas(net: Net) -> None:
    """Ein eigenes Ende reicht, zwei fremde nicht."""
    a, b = net.areas()
    net.login(ADMIN, "rack-chef")
    base = {"kind": "server", "units": 1}
    net.send("put", f"/geraete/{net.srv}", {**base, "name": "SRV-1", "area_id": a})
    for device, name, kind in (
        (net.sw[0], "SW-1", "switch"),
        (net.sw[1], "SW-2", "switch"),
        (net.pf[0], "PF-1", "patchfeld"),
        (net.pf[1], "PF-2", "patchfeld"),
    ):
        half = kind == "patchfeld"
        body = {"name": name, "kind": kind, "units": 1, "half_depth": half, "area_id": b}
        net.send("put", f"/geraete/{device}", body)
    sfp, front = net.pid(net.sw[0], "SFP 1"), net.pid(net.pf[0], "1")
    copper, nic = net.pid(net.sw[0], "1"), net.pid(net.srv, "NIC 1")
    foreign = net.plug(sfp, front)
    run = net.run()
    net.login(READER, "rack-a")
    assert [row["can_edit"] for row in net.send("get", "/kabel")["cables"]] == [False]
    # Fremd zu fremd: weder verbinden noch trennen, und nichts davon steht zur Wahl
    net.plug(net.pid(net.sw[0], "SFP 2"), net.pid(net.pf[0], "2"), code=403)
    net.send("delete", f"/kabel/{foreign}", None, 403)
    net.send("put", f"/kabel/{foreign}", {"label": "x"}, 403)
    assert net.send("get", f"/anschluesse/{net.pid(net.sw[0], 'SFP 2')}/freie")["devices"] == []
    net.send("delete", f"/strecken/{run}", None, 403)
    net.send("put", f"/strecken/{run}", {"name": "x"}, 403)
    apply = {"ids": [run], "action": "loeschen"}
    assert net.send("post", "/strecken/bulk/apply", apply)["skipped"] == 1
    late = {"a_port_id": net.pid(net.pf[0], "20"), "b_port_id": net.pid(net.pf[1], "20")}
    net.run("S2", 1, 403, **late)
    # Das eigene Gerät darf an den fremden Switch, von beiden Seiten aus
    devices = net.send("get", f"/anschluesse/{copper}/freie")["devices"]
    assert [d["name"] for d in devices] == ["SRV-1"]
    cable = net.plug(copper, nic)
    assert net.way(copper)["cable"]["can_edit"] and not net.way(copper)["can_label"]
    net.send("delete", f"/kabel/{cable}")


def test_two_at_once(net: Net) -> None:
    """Zwei stecken gleichzeitig in denselben Anschluss: Eins gewinnt, das andere hört warum."""
    target = net.pid(net.srv, "NIC 1")
    starts = [net.pid(net.sw[0], str(n)) for n in range(1, 7)]
    app = net.client.app
    clients = []
    for index in range(len(starts)):
        client = client_for(app)  # type: ignore[arg-type]
        login_as(client, ADMIN, oid=f"kabel-{index}")
        clients.append(client)
    codes: list[int] = []

    def plug(client: TestClient, port: int) -> None:
        body = {"port_id": port, "other_id": target}
        codes.append(client.post("/api/racks/kabel", json=body, headers=HEADERS).status_code)

    threads = [
        threading.Thread(target=plug, args=pair) for pair in zip(clients, starts, strict=True)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(codes) == [200, 409, 409, 409, 409, 409]
    assert net.count(RackCable) == 1


def test_editor_without_areas(net: Net) -> None:
    """Ohne Bereiche pflegt jede Person mit „Pflegen“ alles."""
    net.login(EDITOR, "kabel-pflege")
    net.plug(net.pid(net.sw[0], "1"), net.pid(net.srv, "NIC 1"))
    net.run()


def test_wiring_of_a_room(net: Net) -> None:
    room = net.send("get", f"/geraete/{net.sw[0]}")["device"]["place"]["room"]["id"]
    far = net.send("get", f"/geraete/{net.sw[1]}")["device"]["place"]["room"]["id"]
    run = net.run(count=2)
    sfp, front = net.pid(net.sw[0], "SFP 1"), net.pid(net.pf[0], "1")
    cable = net.plug(sfp, front, "L-001")
    # Lesen genügt
    net.login(READER)
    seen = net.send("get", f"/raum/{room}/kabel")
    assert {port["device_id"] for port in seen["ports"]} == {net.sw[0], net.pf[0], net.srv}
    port = next(port for port in seen["ports"] if port["id"] == sfp)
    assert port["name"] == "SFP 1" and port["kind"] == "lwl" and port["cable_id"] == cable
    assert [(c["id"], c["label"], {c["a"], c["b"]}) for c in seen["cables"]] == [
        (cable, "L-001", {sfp, front})
    ]
    other = net.pid(net.pf[1], "1")
    assert [(line["run"], line["no"], line["room"]) for line in seen["lines"]] == [
        ("S1", 1, "Verteiler, Gebäude A"),
        ("S1", 2, "Verteiler, Gebäude A"),
    ]
    first = seen["lines"][0]
    assert (first["run_id"], first["a"], first["b"], first["room_id"]) == (run, front, other, far)
    # Vom anderen Raum aus umgekehrt, ohne das Kabel hier
    back = net.send("get", f"/raum/{far}/kabel")
    assert back["cables"] == [] and (back["lines"][0]["a"], back["lines"][0]["b"]) == (other, front)
    net.send("get", "/raum/999999/kabel", None, 404)


def test_name_of_the_other_room() -> None:
    own = RoomRef(
        id=1,
        name="0.01",
        description="",
        kind="serverraum",
        floor_id=1,
        floor="EG",
        section="Haus A",
        site_id=1,
        site="Standort A, Beispielstadt",
    )
    near = own.model_copy(update={"id": 2, "name": "1.09", "section": "Haus B"})
    assert far_name(own, near) == "1.09, Haus B"
    # An einem anderen Standort steht auch dieser dabei, ohne die Stadt
    far = near.model_copy(update={"site_id": 2, "site": "Lager, Halle 2, Beispielstadt"})
    assert far_name(own, far) == "1.09, Lager, Halle 2, Haus B"


def test_wiring_with_a_run_inside_the_room(net: Net) -> None:
    second = net.panel("PF-3", 0)
    net.run(count=2, b_port_id=net.pid(second, "1"))
    room = net.send("get", f"/geraete/{second}")["device"]["place"]["room"]["id"]
    lines = net.send("get", f"/raum/{room}/kabel")["lines"]
    # Jede Nummer nur einmal, obwohl beide Enden hier liegen
    assert [(line["no"], line["room_id"]) for line in lines] == [(1, None), (2, None)]
