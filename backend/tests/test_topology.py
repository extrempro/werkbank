"""Netzplan: Rechnen, Verbindungen aus Kabeln und gemeldeten Nachbarn, Rechte, Export."""

import json
from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import delete, select, update

from tests.test_rack_port_vlans import _switch, _vlan
from tests.test_racks import PREFIX, READER, World
from tests.test_racks import world as world
from tests.test_vlan_check import ALL, NETZ, _stack, _wipe, host, port, read, sync
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.models import InventoryFloor
from werkbank.modules.monitoring.zabbix.client import TextItem
from werkbank.modules.racks.models import RackDevice
from werkbank.modules.racks.neighbor_models import RackNeighborReading
from werkbank.modules.racks.neighbor_readings import store_neighbor_items
from werkbank.modules.racks.topology import _host
from werkbank.modules.racks.topology_graph import FIREWALL, build

PLAN = "/topologie"
SWITCH = "switch"


# --- ohne Datenbank -------------------------------------------------------------------------


def _two_cores() -> tuple[dict[int, str], set[tuple[int, int]]]:
    """Firewall 1, Verteiler 2 und 3, Switches 10 bis 15 an beiden, 20 und 21 in Reihe hinter 10"""
    kinds = {1: FIREWALL, **dict.fromkeys((2, 3, *range(10, 16), 20, 21), SWITCH)}
    pairs = {(1, 2), (2, 3), (10, 20), (20, 21)}
    pairs |= {(core, unit) for core in (2, 3) for unit in range(10, 16)}
    return kinds, pairs


def test_levels_and_ways_up() -> None:
    graph = build(*_two_cores())
    assert graph.roots == {1} and graph.cores == {2, 3}
    # Der zweite Verteiler steht neben dem ersten, obwohl nur der erste an der Firewall hängt
    assert [graph.depth[unit] for unit in (1, 2, 3, 10, 20, 21)] == [0, 1, 1, 2, 3, 4]
    assert graph.above(10) == [2, 3] and graph.above(21) == [20]
    assert graph.above(2) == [1] and graph.above(3) == [2] and graph.above(1) == []


def test_who_loses_the_net() -> None:
    kinds, pairs = _two_cores()
    graph = build(kinds, pairs)
    assert graph.lost(10) == {20, 21} and graph.lost(20) == {21}
    assert graph.lost(21) == set() and graph.lost(3) == set()
    # Nur der erste Verteiler führt zur Firewall
    assert graph.lost(2) == set(kinds) - {1, 2}
    assert graph.lost(1) == set(kinds) - {1}
    assert build(kinds, pairs | {(1, 3)}).lost(2) == set()


def test_without_a_firewall() -> None:
    graph = build(dict.fromkeys(range(1, 6), SWITCH), {(1, 2), (2, 3), (4, 4)})
    # Das Gerät mit den meisten Leitungen steht oben; ohne Verbindung hat keins einen Platz
    assert graph.roots == {2} and set(graph.depth) == {1, 2, 3}
    assert graph.lost(2) == {1, 3} and graph.lost(5) == set() and graph.above(5) == []


def test_a_ring_has_no_single_way() -> None:
    kinds = {1: FIREWALL, **dict.fromkeys((2, 3, 4), SWITCH)}
    graph = build(kinds, {(1, 2), (2, 3), (3, 4), (4, 1)})
    assert graph.above(3) == [2, 4]
    assert all(graph.lost(unit) == set() for unit in (2, 3, 4))


def test_only_a_domain_may_be_missing() -> None:
    assert _host("SW-1.example.com") == "sw-1"
    # Kein Rechnername mit Domain: Kürzen würfe Verschiedenes zusammen
    assert [_host(name) for name in ("Switch 1.OG", "192.0.2.10", "1.OG", "sw-1")] == [""] * 4


# --- mit Datenbank --------------------------------------------------------------------------


@pytest.fixture
def net(world: World) -> Iterator[World]:
    world.login(ALL)
    world.rooms["Rack"] = world.rack()
    _wipe(world)
    world.db.execute(delete(RackNeighborReading))
    world.db.commit()
    yield world
    _wipe(world)
    world.db.execute(delete(RackNeighborReading))
    world.db.commit()


def mac(number: int) -> str:
    return f"02:00:00:00:00:{number:02x}"


def seen(at: str, name: str = "", chassis: str = "", far: str = "", **more: Any) -> dict[str, Any]:
    base = {"port": at, "name": name, "chassis": chassis, "port_id": far, "port_desc": None}
    return {**base, "caps": ["bridge"], **more}


def tells(world: World, *hosts: tuple[str, str, list[dict[str, Any]]], **more: Any) -> None:
    """Was die Hosts melden: (Host, eigene Kennung, Nachbarn)"""
    ago = more.pop("ago", timedelta(0))
    now = now_utc()
    items = []
    for hostid, chassis, neighbors in hosts:
        ports = [{"port": name, "id": name} for name in ("1/1/1", "1/1/2", "1/1/3", "1/1/4")]
        body = {"v": 1, "complete": True, "omitted": 7, "warnings": [], "ports": ports}
        body |= {"self": {"chassis": chassis, "name": ""}, "neighbors": neighbors, **more}
        clock = int((now - ago).timestamp())
        items.append(TextItem(hostid, json.dumps(body), clock, False))
    store_neighbor_items(world.db, items, now)
    world.db.commit()


def plan(world: World) -> dict[str, Any]:
    return dict(world.send("get", PLAN))


def unit(data: dict[str, Any], name: str) -> dict[str, Any]:
    return next(dict(row) for row in data["units"] if row["name"] == name)


def lines(data: dict[str, Any]) -> list[tuple[str, str, str, list[tuple[str, str]]]]:
    names = {row["id"]: row["name"] for row in data["units"]}
    return [
        (
            names[link["a"]],
            names[link["b"]],
            link["status"],
            [(plug["a"], plug["b"]) for plug in link["plugs"]],
        )
        for link in data["links"]
    ]


def firewall(world: World) -> list[int]:
    ports = [{"kind": "kupfer", "count": 4}]
    model = {"name": f"{PREFIX}FW", "kind": "firewall", "units": 1, "ports": ports}
    place = {"rack_id": world.rooms["Rack"], "unit": 10}
    body = {"name": "FW-1", "new_model": model, "place": place}
    gate = world.send("post", "/geraete", body)["id"]
    groups = world.send("get", f"/geraete/{gate}")["ports"]
    return [row["id"] for group in groups for row in group["ports"]]


def three(world: World) -> dict[str, list[int]]:
    """Firewall und zwei Switches, beide Switches mit ihrem Host verknüpft"""
    out = {}
    for place, (name, hostid) in enumerate((("SW-1", "9901"), ("SW-2", "9902")), start=1):
        out[name] = _switch(world, name, place, serial=f"SN-{place}")[1]
        host(world, hostid, f"host-{place}", f"SN-{place}")
        read(world, hostid, [port("1/1/1", 1)])
    # Der zweite Stand verdrängt den ersten nicht: beide Hosts melden
    sync(world)
    out["FW-1"] = firewall(world)
    return out


def plug(world: World, a: int, b: int) -> None:
    world.send("post", "/kabel", {"port_id": a, "other_id": b, "label": ""})


@pytest.mark.db
def test_only_cables(net: World) -> None:
    ports = three(net)
    plug(net, ports["FW-1"][0], ports["SW-1"][0])
    plug(net, ports["SW-2"][0], ports["SW-1"][1])
    plug(net, ports["SW-2"][1], ports["SW-1"][2])
    server = net.device("SRV-1", place={"rack_id": net.rooms["Rack"], "unit": 20})
    groups = net.send("get", f"/geraete/{server}")["ports"]
    copper = next(group for group in groups if group["kind"] == "kupfer")
    plug(net, copper["ports"][0]["id"], ports["SW-2"][2])
    data = plan(net)
    assert not data["has_readings"] and data["issues"] == []
    # Zwei Kabel zwischen denselben Geräten sind eine Verbindung; oben steht die Firewall
    first, second = lines(data)
    assert {first[:3], second[:3]} == {
        ("FW-1", "SW-1", "eingetragen"),
        ("SW-1", "SW-2", "eingetragen"),
    }
    both = next(line for line in (first, second) if line[1] == "SW-2")
    assert sorted(both[3]) == [("2", "1"), ("3", "2")]
    last = unit(data, "SW-2")
    assert last["depth"] == 2 and last["devices"] == 1 and last["end_devices"] is None
    assert unit(data, "SW-1")["lost"] == [last["id"]]
    assert last["room"]["name"] == "Server"


@pytest.mark.db
def test_floors_stand_above_each_other(net: World) -> None:
    _switch(net)
    floor = net.db.get_one(InventoryFloor, net.floor)
    before = floor.position
    floor.position = -1
    net.db.commit()
    try:
        [unit] = net.send("get", "/topologie")["units"]
        assert (unit["level"], unit["room"]["floor"]) == (-1, "UG")
    finally:
        floor.position = before
        net.db.commit()


@pytest.mark.db
def test_neighbors_alone_draw_the_plan(net: World) -> None:
    three(net)
    tells(
        net,
        ("9901", mac(1), [seen("1/1/1", "fw-1.example.com"), seen("1/1/2", "x", mac(2), "1/1/1")]),
        ("9902", mac(2), [seen("1/1/1", "", mac(1), "1/1/2"), seen("1/1/4", "ap", caps=["wlan"])]),
    )
    data = plan(net)
    assert data["has_readings"] and data["issues"] == [] and data["unplaced"] == 0
    # Beide Enden melden dieselbe Verbindung, sie steht einmal da
    assert sorted(lines(data)) == [
        ("FW-1", "SW-1", "gelesen", [("", "1/1/1")]),
        ("SW-1", "SW-2", "gelesen", [("1/1/2", "1/1/1")]),
    ]
    assert unit(data, "SW-2")["access_points"] == 1 and unit(data, "SW-2")["end_devices"] == 7
    # Zu alt: gilt nicht mehr
    tells(net, ("9901", mac(1), [seen("1/1/1", "fw-1")]), ago=timedelta(hours=25))
    assert plan(net)["links"] == [] and not plan(net)["has_readings"]


@pytest.mark.db
def test_both_ends_with_different_names_count_once(net: World) -> None:
    three(net)
    tells(
        net,
        ("9901", mac(1), [seen("1/1/2", "", mac(2), "Uplink A")]),
        ("9902", mac(2), [seen("1/1/1", "", mac(1), "Uplink B")]),
    )
    (line,) = lines(plan(net))
    assert line[2] == "gelesen" and len(line[3]) == 1


@pytest.mark.db
def test_numbers_as_port_ids(net: World) -> None:
    """Ältere Switches nennen als Kennung nur eine laufende Nummer"""
    three(net)
    ports = [{"port": "1/1/1", "id": "2"}, {"port": "1/1/2", "id": "55"}]
    near = seen("1/1/1", "", mac(2), "55", port_desc="Uplink")
    tells(net, ("9901", mac(1), [near]), ("9902", mac(2), []), ports=ports)
    assert lines(plan(net))[0][3] == [("1/1/1", "1/1/2")]
    # Kennt das Gegenüber die Nummer nicht, steht die Beschreibung da
    tells(net, ("9901", mac(1), [{**near, "port_id": "77"}]), ("9902", mac(2), []), ports=ports)
    assert lines(plan(net))[0][3] == [("1/1/1", "Uplink")]


@pytest.mark.db
def test_cables_and_neighbors_compared(net: World) -> None:
    ports = three(net)
    plug(net, ports["SW-1"][1], ports["SW-2"][0])
    plug(net, ports["SW-1"][2], ports["FW-1"][0])
    report = [seen("1/1/2", "", mac(2), "1/1/1")]
    tells(net, ("9901", mac(1), report), ("9902", mac(2), []))
    found = {line[:2]: line[2] for line in lines(plan(net))}
    # Die Firewall bestätigt der Switch nicht, er meldet dort aber auch niemand anderen
    assert found == {("SW-1", "SW-2"): "beide", ("FW-1", "SW-1"): "unbestaetigt"}
    # Am Anschluss der Firewall meldet sich jetzt SW-2
    more = [*report, seen("1/1/3", "", mac(2), "1/1/2")]
    tells(net, ("9901", mac(1), more), ("9902", mac(2), []))
    data = plan(net)
    assert [line[:3] for line in lines(data)] == [("SW-1", "SW-2", "anders")]
    (issue,) = data["issues"]
    assert issue["kind"] == "anders" and issue["port"] == "1/1/3"
    assert issue["entered"].startswith("FW-1") and issue["found"].startswith("SW-2, 1/1/2")
    # Es meldet sich jemand, der sich nicht zuordnen lässt: Das spricht nicht gegen das Kabel
    tells(net, ("9901", mac(1), [seen("1/1/2", "", mac(2)), seen("1/1/3")]))
    data = plan(net)
    assert {line[2] for line in lines(data)} == {"eingetragen"} and data["issues"] == []


@pytest.mark.db
def test_only_one_end_knows_the_link(net: World) -> None:
    three(net)
    claim = ("9901", mac(1), [seen("1/1/2", "sw-2", "", "1/1/1")])
    tells(net, claim, ("9902", mac(2), []))
    data = plan(net)
    assert [line[:3] for line in lines(data)] == [("SW-1", "SW-2", "gelesen")]
    (issue,) = data["issues"]
    assert (issue["kind"], issue["port"], issue["found"]) == ("einseitig", "1/1/2", "SW-2")
    # Nur wer alles gemeldet hat, spricht dagegen
    tells(net, claim, ("9902", mac(2), []), complete=False)
    assert plan(net)["issues"] == []
    tells(net, claim)
    assert plan(net)["issues"] == []


@pytest.mark.db
def test_free_text_of_a_port_needs_the_right(net: World) -> None:
    three(net)
    tells(net, ("9901", mac(1), [seen("1/1/1", "fw-1", far="Kabel zu Ina Beispiel")]))
    assert lines(plan(net))[0][3] == [("Kabel zu Ina Beispiel", "1/1/1")]
    net.login(READER, "rack-lesend")
    assert lines(plan(net))[0][3] == [("", "1/1/1")]
    net.login(ALL)
    tells(net, ("9901", mac(1), [seen("1/1/1", "fw-1", far="port24")]))
    net.login(READER, "rack-lesend")
    assert lines(plan(net))[0][3] == [("port24", "1/1/1")]


@pytest.mark.db
def test_unknown_devices(net: World) -> None:
    three(net)
    unknown = [
        seen("1/1/1", "fremd-1", mac(99)),
        # Wer nicht sagt, was er ist, zählt nicht
        seen("1/1/2", "irgendwas", caps=[]),
    ]
    tells(net, ("9901", mac(1), unknown), ("99777", mac(5), []))
    (issue,) = plan(net)["issues"]
    assert issue["kind"] == "unbekannt" and issue["found"] == "fremd-1"
    # Ohne Recht im IT-Monitoring steht nur da, dass etwas steckt
    net.login(READER, "rack-lesend")
    (issue,) = plan(net)["issues"]
    assert issue["found"] == "" and issue["port"] == "1/1/1"


@pytest.mark.db
def test_same_name_but_another_kind(net: World) -> None:
    three(net)
    server = net.device("Buero-1", "server")
    told = ("BUERO-1.example.com", "buero-1")
    for name in told:
        tells(net, ("9901", mac(1), [seen("1/1/1", name, mac(99))]))
        (issue,) = plan(net)["issues"]
        assert issue["kind"] == "unbekannt" and issue["found"] == name
        same = {"device_id": server, "name": "Buero-1", "kind_text": "Server", "can_edit": True}
        assert issue["namesake"] == same
    # Wer den gemeldeten Namen nicht sieht, erfährt ihn auch nicht über das Gerät
    net.login(READER, "rack-lesend")
    (issue,) = plan(net)["issues"]
    assert issue["found"] == "" and issue["namesake"] is None
    net.login(ALL)
    tells(net, ("9901", mac(1), [seen("1/1/1", "buero-2", mac(99)), seen("1/1/2", "", mac(98))]))
    assert [issue["namesake"] for issue in plan(net)["issues"]] == [None, None]
    # Die Kennung ist kein Name, auch wenn sie mangels Namen angezeigt wird; ein Patchfeld meldet
    # sich nie
    net.device(mac(97), "server")
    net.device("Buero-4", "patchfeld")
    tells(net, ("9901", mac(1), [seen("1/1/1", "", mac(97)), seen("1/1/2", "buero-4", mac(96))]))
    issues = plan(net)["issues"]
    assert {issue["found"] for issue in issues} == {mac(97), "buero-4"}
    assert [issue["namesake"] for issue in issues] == [None, None]
    # Passt der Name zu zweien, ist offen, welches gemeint ist
    net.device("Buero-3.example.com", "server")
    net.device("Buero-3.example.org", "server")
    tells(net, ("9901", mac(1), [seen("1/1/1", "buero-3", mac(99))]))
    (issue,) = plan(net)["issues"]
    assert issue["namesake"] is None
    # Steht der Name im Plan schon für mehrere, hülfe eine andere Art nicht
    for domain in ("com", "org"):
        net.device(f"Buero-5.example.{domain}", "switch")
    net.device("Buero-5.example.net", "server")
    tells(net, ("9901", mac(1), [seen("1/1/1", "buero-5", mac(99))]))
    (issue,) = plan(net)["issues"]
    assert issue["namesake"] is None
    # Mit der richtigen Art ist es ohne neue Meldung im Plan
    tells(net, ("9901", mac(1), [seen("1/1/1", "buero-1", mac(99))]))
    net.db.get_one(RackDevice, server).kind = "switch"
    net.db.commit()
    data = plan(net)
    assert data["issues"] == [] and unit(data, "Buero-1")["depth"] is not None


@pytest.mark.db
def test_same_name_in_a_foreign_area(net: World) -> None:
    three(net)
    own, foreign = net.areas()
    net.login(ALL)
    server = net.device("Buero-1", "server", area_id=own)
    net.db.execute(update(RackDevice).values(area_id=own))
    net.db.commit()
    tells(net, ("9901", mac(1), [seen("1/1/1", "buero-1", mac(99))]))
    for area, editable in ((own, True), (foreign, False)):
        net.login(ALL)
        net.db.execute(update(RackDevice).where(RackDevice.id == server).values(area_id=area))
        net.db.commit()
        net.login([*READER, "Monitoring.Reader"], "rack-a")
        (issue,) = plan(net)["issues"]
        assert issue["can_edit"] and issue["namesake"]["can_edit"] is editable


@pytest.mark.db
def test_readings_without_a_device(net: World) -> None:
    three(net)
    host(net, "9903", "ohne-geraet")
    tells(net, ("9903", mac(3), []))
    data = plan(net)
    assert data["unplaced"] == 1 and not data["has_readings"]


@pytest.mark.db
def test_a_stack_is_one_unit(net: World) -> None:
    (first, second), _ = _stack(net)
    tells(net, ("9901", mac(1), [seen("2/1/1", "FW-1", far="x1")]))
    firewall(net)
    data = plan(net)
    stack = unit(data, "Stack A")
    assert stack["id"] < 0 and stack["members"] == 2 and stack["device_id"] == first
    assert lines(data) == [("FW-1", "Stack A", "gelesen", [("x1", "2/1/1")])]
    # Ein unbekanntes Gerät steht beim Mitglied, an dem es steckt
    tells(net, ("9901", mac(1), [seen("2/1/1", "fremd")]))
    (issue,) = plan(net)["issues"]
    assert issue["unit_id"] == stack["id"] and issue["device_id"] == second


@pytest.mark.db
def test_vlans_need_the_right(net: World) -> None:
    ports = three(net)
    plug(net, ports["SW-1"][0], ports["SW-2"][0])
    vlan = _vlan(net, 20, "Arbeitsplätze")
    device = unit(plan(net), "SW-1")["id"]
    body = {"port_ids": [ports["SW-1"][0]], "untagged": None, "tagged": [vlan]}
    net.send("put", f"/geraete/{device}/vlans", {**body, "everything": False})
    data = plan(net)
    assert data["links"][0]["vlans"] == [20]
    assert data["vlans"] == [{"number": 20, "name": "Arbeitsplätze"}]
    net.login(READER, "rack-lesend")
    data = plan(net)
    assert data["links"][0]["vlans"] == [] and data["vlans"] == []


@pytest.mark.db
def test_who_may_read_and_export(net: World) -> None:
    ports = three(net)
    plug(net, ports["SW-1"][0], ports["SW-2"][0])
    ids = {row["name"]: row["id"] for row in plan(net)["units"]}
    net.login(READER, "rack-lesend")
    rows = sheet_rows(net.send("post", f"{PLAN}/export", {"ids": [ids["SW-2"]]}))
    assert len(rows) == 2 and rows[1][0] == "SW-2"
    assert len(sheet_rows(net.send("post", f"{PLAN}/export", {}))) == 4
    net.send("post", f"{PLAN}/export", {"ids": [2**40]}, 422)
    query = select(AuditLog).where(AuditLog.action == "netzplan.exportiert")
    log = net.db.scalars(query.order_by(AuditLog.id.desc())).first()
    assert log is not None and log.details == {"anzahl": 3}
    net.login(NETZ, "nur-netz")
    net.send("get", PLAN, code=403)
    net.send("post", f"{PLAN}/export", {}, 403)
