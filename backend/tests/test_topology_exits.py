"""Wo eine Firewall im Netzplan selbst ins Internet geht (racks/exits.py)"""

from typing import Any

import pytest
from sqlalchemy import update

from tests.test_racks import READER, World
from tests.test_racks import world as world
from tests.test_topology import net as net
from tests.test_topology import plan, unit
from tests.test_topology_tunnels import HQ, tunnel
from tests.test_topology_tunnels import sites as sites
from tests.test_vlan_check import ALL
from tests.xlsx_util import sheet_rows
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgSnapshot
from werkbank.modules.racks.exits import exits_of
from werkbank.modules.racks.tunnels import ANY, Gate, match

LINE = "10.0.0.2"


def port(name: str, role: str = "wan", **more: Any) -> dict[str, Any]:
    return {"name": name, "role": role, "alias": "", "type": "physical", "status": True, **more}


def route(device: str, gateway: str = "", **more: Any) -> dict[str, Any]:
    return {"dst": "0.0.0.0/0", "dstaddr": "", "device": device, "gateway": gateway, **more}


def gate(
    ports: list[dict[str, Any]],
    static: list[dict[str, Any]],
    *tunnels: dict[str, Any],
    table: list[dict[str, Any]] | None = None,
    own: dict[str, str] | None = None,
    **config: Any,
) -> Gate:
    return Gate(
        1,
        "fg-1",
        [1],
        list((own or {}).items()),
        list(tunnels),
        config={"interfaces": ports, "static_routes": static, **config},
        # Eine Zeile steht in jeder gelesenen Tabelle
        routes=[{"dst": "10.1.0.0/16", "interface": "lan"}] if table is None else table,
    )


def exits(one: Gate, *others: Gate) -> list[str] | None:
    gates = [one, *others]
    found = exits_of(one, gates, match(gates))
    return None if found is None else [entry.interface for entry in found]


def test_every_line_with_a_default_route_counts() -> None:
    ports = [port("wan1", alias="DSL"), port("wan2"), port("lan", "lan")]
    static = [route("wan1", "192.0.2.1"), route("wan2", "192.0.2.9", distance=20)]
    one = gate(ports, static)
    found = exits_of(one, [one], [])
    assert found and [(entry.interface, entry.alias) for entry in found] == [
        ("wan1", "DSL"),
        ("wan2", ""),
    ]
    # Eine vom Anbieter vergebene Route steht nur in der Routingtabelle
    assert exits(gate(ports, [], table=[{"dst": "0.0.0.0/0", "interface": "wan2"}])) == ["wan2"]


def test_what_is_not_a_line_to_the_internet() -> None:
    ports = [port("wan1"), port("wan2", status=False), port("lan", "lan")]
    assert exits(gate(ports, [])) == []
    assert exits(gate(ports, [route("wan2")])) == []
    assert exits(gate(ports, [route("wan1", status=False)])) == []
    assert exits(gate(ports, [route("", blackhole=True)])) == []
    assert exits(gate(ports, [route("wan1", dst="10.0.0.0/8")])) == []
    assert exits(gate(ports, [route("wan1", dstaddr="Netz-B")])) == []


def test_default_route_to_another_site() -> None:
    # Durch den Tunnel zur Zentrale
    ports = [port("wan1"), port("hq", "", type="tunnel")]
    assert exits(gate(ports, [route("hq")], tunnel("hq", HQ))) == []
    # Über die eigene Leitung, auch wenn sie die Rolle WAN hat
    ports = [port("wan2")]
    line = {"wan2": LINE}
    static = [route("wan2", "10.0.0.9")]
    assert exits(gate(ports, static, tunnel("hq", "10.0.0.1", "wan2"), own=line)) == []
    # Hinter einem Router des Anbieters ist die eigene Adresse auch privat
    assert exits(gate(ports, static, tunnel("hq", HQ, "wan2"), own=line)) == ["wan2"]
    # Das Gateway sieht aus wie eine andere eigene FortiGate, kann aber auch der Router des
    # Anbieters mit derselben privaten Adresse sein
    other = Gate(2, "fg-2", [2], [("lan", "10.0.0.9")], [])
    assert exits(gate(ports, static, own=line), other) is None
    # Auch, wenn es nur in der Routingtabelle steht
    table = [{"dst": "0.0.0.0/0", "interface": "wan2", "gateway": "10.0.0.9"}]
    dynamic = gate(ports, [route("wan2", ANY[1])], own=line, table=table)
    assert exits(dynamic, other) is None
    member = gate(ports, [route("")], own=line, table=table, sdwan_zones={"wan": ["wan2"]})
    assert exits(member, other) is None


def test_unclear_stays_unclear() -> None:
    # Weder Rolle noch Adresse sagen, wohin es geht
    ports = [port("port5", "undefined")]
    assert exits(gate(ports, [route("port5", "10.0.0.9")], own={"port5": LINE})) is None
    assert exits(gate(ports, [route("port5")], own={"port5": HQ})) == ["port5"]
    # Ohne Routingtabelle könnte eine Route fehlen
    assert exits(gate([port("wan1")], [], table=[])) is None
    assert exits(gate([port("wan1")], [route("wan1")], table=[])) == ["wan1"]


def test_sdwan_stands_for_its_members() -> None:
    ports = [port("wan1"), port("wan2"), port("wan3")]
    zones = {"virtual-wan-link": ["wan1", "wan2"], "leer": []}
    assert exits(gate(ports, [route("")], sdwan_zones=zones)) == ["wan1", "wan2"]
    assert exits(gate(ports, [route("virtual-wan-link")], sdwan_zones=zones)) == ["wan1", "wan2"]

    # Bei mehreren Zonen ist nicht zu erkennen, welche gemeint ist: Es zählt die Routingtabelle
    zones = {"virtual-wan-link": ["wan1"], "intern": ["wan2"]}
    assert exits(gate(ports, [route("")], sdwan_zones=zones)) is None
    table = [{"dst": "0.0.0.0/0", "interface": "wan1"}]
    assert exits(gate(ports, [route("")], sdwan_zones=zones, table=table)) == ["wan1"]
    # Eine Zone nur aus Tunneln ist keine zweite Leitung
    zones = {"virtual-wan-link": ["wan1"], "overlay": ["hq"]}
    ports = [port("wan1"), port("hq", "", type="tunnel")]
    assert exits(gate(ports, [route("")], sdwan_zones=zones)) == ["wan1"]
    # SD-WAN nicht gelesen
    assert exits(gate(ports, [route("")], sdwan_zones={})) is None


def test_broken_members_do_not_break_the_plan() -> None:
    values: list[list[Any]] = [[{}], [[]], [{"a": [1]}], [None], [5]]
    for broken in values:
        one = gate([port("wan1")], [route("")], sdwan_zones={"wan": broken})
        assert exits(one) is None


def test_more_ways_to_write_it() -> None:
    halves = [route("wan1", dst="0.0.0.0/1"), route("wan1", dst="128.0.0.0/1")]
    assert exits(gate([port("wan1")], halves)) == ["wan1"]
    # Ein VLAN auf einem abgeschalteten Anschluss
    ports = [port("wan1", status=False), port("wan1.7", type="vlan", parent="wan1")]
    assert exits(gate(ports, [route("wan1.7")])) == []


@pytest.mark.db
def test_plan_shows_exits_only_with_the_right(net: World, sites: dict[str, int]) -> None:
    # Ohne Angaben zu den Routen bleibt es unklar
    assert unit(plan(net), "FW-1")["exits"] is None
    data = {
        "interfaces": [port("wan1", ip=f"{HQ}/24", alias="DSL"), port("wan2")],
        "vpn_tunnels": [],
        "static_routes": [route("wan1"), route("wan2")],
    }
    net.db.execute(update(FgSnapshot).where(FgSnapshot.device_id == sites["hq"]).values(data=data))
    runtime = {
        "serial": "FG-2A",
        "ha_peers": [{"serial": "FG-2B"}],
        "routes": [{"dst": "10.0.0.0/8", "interface": "lan"}],
    }
    net.db.execute(update(FgDevice).where(FgDevice.id == sites["site"]).values(runtime=runtime))
    net.db.commit()
    found = plan(net)
    assert unit(found, "FW-1")["exits"] == [
        {"interface": "wan1", "alias": "DSL"},
        {"interface": "wan2", "alias": ""},
    ]
    assert unit(found, "FW-2")["exits"] == []
    rows = sheet_rows(net.send("post", "/topologie/export", {}))
    cells = {row[0]: row for row in rows}
    assert "Internet" in rows[0]
    assert "DSL (wan1), wan2" in cells["FW-1"] and "kein eigener Ausgang" in cells["FW-2"]

    net.login([role for role in ALL if not role.startswith("FortiGate")], "ausgang-ohne-recht")
    assert all(entry["exits"] is None for entry in plan(net)["units"])
    assert "DSL" not in str(sheet_rows(net.send("post", "/topologie/export", {})))
    net.login(READER, "ausgang-nur-lesen")
    assert all(entry["exits"] is None for entry in plan(net)["units"])
