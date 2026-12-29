"""Nachbarn der Switches einlesen: Format, Zabbix, FortiGate."""

import json
from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import delete, select

from tests.test_racks import World
from tests.test_racks import world as world
from tests.test_vlan_check import host, zabbix
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.fortigate.models import FgDevice
from werkbank.modules.monitoring.fortigate.normalize import switch_neighbors
from werkbank.modules.monitoring.zabbix.client import NEIGHBOR_KEY, TextItem
from werkbank.modules.monitoring.zabbix.collector import run_neighbors
from werkbank.modules.monitoring.zabbix.models import ZbxHost, ZbxStatus
from werkbank.modules.racks.neighbor_models import RackNeighborReading
from werkbank.modules.racks.neighbor_readings import (
    NEIGHBORS_LIMIT,
    parse_neighbors,
    store_neighbor_items,
    store_switch_neighbors,
)


def neighbor(port: str = "1/1/49", caps: Any = ("bridge",), **more: Any) -> dict[str, Any]:
    base = {"port": port, "chassis": "02:00:00:00:00:0A", "port_id": "1/1/1", "port_desc": None}
    return {**base, "name": "sw-02", "caps": list(caps), **more}


def value(*neighbors: Any, **more: Any) -> str:
    own = {"chassis": "02-00-00-00-00-01", "name": "sw-01"}
    ports = [{"port": "1/1/49", "id": "49"}]
    body = {"v": 1, "complete": True, "self": own, "ports": ports, "neighbors": list(neighbors)}
    return json.dumps({**body, "omitted": 0, "warnings": [], **more})


def test_reads_the_format() -> None:
    data, complete = parse_neighbors(value(neighbor()))
    assert complete
    # MAC-Adressen immer gleich geschrieben, damit sich beide Enden finden
    assert data["self"] == {"chassis": "02:00:00:00:00:01", "name": "sw-01"}
    assert data["ports"] == [["1/1/49", "49"]]
    assert data["neighbors"] == [
        {
            "port": "1/1/49",
            "chassis": "02:00:00:00:00:0a",
            "port_id": "1/1/1",
            "port_desc": "",
            "name": "sw-02",
            "caps": ["bridge"],
        }
    ]
    assert parse_neighbors(value(complete="ja"))[1] is False


def test_end_devices_are_only_counted() -> None:
    """Auch wenn die Vorlage sie doch schickt: Ihre Namen kommen nicht in die Datenbank"""
    data, _ = parse_neighbors(
        value(
            neighbor(caps=["station"], name="pc-beispiel"),
            neighbor(caps=["bridge", "telephone"], name="telefon-beispiel"),
            neighbor(caps=["bridge", "station"], name="pc-mit-bruecke"),
            neighbor(caps=["bridge", "wlan", "router", "station"], name="notebook-beispiel"),
            neighbor(caps=["bridge", "router"], name="sw-03"),
            neighbor(caps=[], name="pc-ohne-angabe"),
            omitted=5,
        )
    )
    assert data["omitted"] == 10
    assert [row["name"] for row in data["neighbors"]] == ["sw-03"]


def test_names_only_of_devices_in_the_plan() -> None:
    data, _ = parse_neighbors(
        value(
            neighbor(caps=["bridge", "wlan"], name="ap-beispiel", chassis="02:00:00:00:00:09"),
            neighbor(caps=["other"], name="kasten-beispiel"),
        )
    )
    point, other = data["neighbors"]
    assert point["name"] == point["chassis"] == "" and point["port"] and point["caps"]
    assert other["name"] == other["port_desc"] == ""


def test_neighbors_without_port_are_left_out() -> None:
    # Ohne Kennung und Namen bleibt, dass sich an dem Anschluss jemand meldet
    nobody = neighbor(chassis=None, name=None)
    (kept,) = parse_neighbors(value(neighbor(port=""), nobody))[0]["neighbors"]
    assert kept["port"] == nobody["port"] and kept["chassis"] == kept["name"] == ""


@pytest.mark.parametrize(
    "text",
    [
        "kein JSON",
        "[]",
        "[" * 100_000,
        value(v=2),
        value(self=None),
        value(ports=None),
        value(neighbors="x"),
        value(neighbors=[1]),
        value(omitted=-1),
        value(omitted=True),
        value(neighbor(caps="bridge", name=1)),
        value(neighbor(name={"a": 1})),
        value(neighbor() | {"caps": None}),
        value(*[neighbor()] * (NEIGHBORS_LIMIT + 1)),
    ],
)
def test_refuses_anything_unexpected(text: str) -> None:
    with pytest.raises(ValueError):
        parse_neighbors(text)


def test_too_long_is_not_read() -> None:
    with pytest.raises(ValueError):
        parse_neighbors(value(neighbor()) + " " * 65_535)


def test_control_characters_and_long_names() -> None:
    row = parse_neighbors(value(neighbor(name="sw\x00\u202e" + "x" * 200)))[0]["neighbors"][0]
    assert len(row["name"]) == 80 and row["name"].isprintable()


def test_peers_of_the_switch_controller() -> None:
    ports = [
        {"port-name": "port1", "vlan": "clients"},
        {"port-name": "port23", "isl-peer-device-name": "sw-02", "isl-peer-port-name": "port24"},
        {"port-name": "port24", "fgt-peer-device-name": "fw-01", "fgt-peer-port-name": "x1"},
        {"port-name": "bund", "type": "trunk", "isl-peer-device-name": "sw-02"},
        "Unsinn",
    ]
    found = [
        (row["port"], row["name"], row["port_id"], row["caps"])
        for row in switch_neighbors({"ports": ports})
    ]
    assert found == [
        ("port23", "sw-02", "port24", ["bridge"]),
        ("port24", "fw-01", "x1", ["router"]),
    ]
    assert switch_neighbors({"ports": None}) == []


# --- mit Datenbank --------------------------------------------------------------------------


def _wipe(world: World) -> None:
    world.db.rollback()
    world.db.execute(delete(RackNeighborReading))
    world.db.execute(delete(ZbxHost).where(ZbxHost.hostid.like("99%")))
    world.db.execute(delete(ZbxStatus))
    world.db.commit()


@pytest.fixture
def net(world: World) -> Iterator[World]:
    _wipe(world)
    yield world
    _wipe(world)


def rows(world: World) -> dict[str, RackNeighborReading]:
    world.db.expire_all()
    return {row.key: row for row in world.db.scalars(select(RackNeighborReading))}


@pytest.mark.db
def test_store_from_zabbix(net: World) -> None:
    host(net, "9901", "sw-01")
    host(net, "9902", "sw-02")
    now = now_utc()
    clock = int(now.timestamp())
    good = TextItem("9901", value(neighbor()), clock, broken=False)
    items = [good, TextItem("9902", "", 0, broken=True), TextItem("9999", value(), clock, False)]
    assert store_neighbor_items(net.db, items, now) == 2
    found = rows(net)
    assert set(found) == {"9901", "9902"}
    assert found["9901"].complete and found["9901"].data["neighbors"][0]["name"] == "sw-02"
    assert found["9902"].read_at is None and found["9902"].note

    # Unlesbares ersetzt nichts, und eine vorgehende Uhr verlängert nichts
    broken = TextItem("9901", "{}", clock, broken=False)
    ahead = TextItem("9902", value(), clock + 90_000, broken=False)
    store_neighbor_items(net.db, [broken, ahead], now)
    found = rows(net)
    assert found["9901"].note and found["9901"].data["neighbors"]
    assert found["9902"].read_at == now and found["9902"].data["neighbors"] == []

    store_neighbor_items(net.db, [good], now)
    assert set(rows(net)) == {"9901"} and rows(net)["9901"].note == ""


@pytest.mark.db
def test_task_asks_for_its_own_item(net: World) -> None:
    calls: list[str] = []
    client = zabbix({"items": [], "werte": []}, calls)
    account = {"modus": "allow", "methoden": ["host.get"]}
    net.db.add(ZbxStatus(id=1, version="8.0", checked_at=now_utc(), account=account))
    net.db.flush()
    assert run_neighbors(net.db, client, now_utc()) == {} and calls == []
    net.db.get_one(ZbxStatus, 1).account = {**account, "methoden": ["item.get"]}
    net.db.flush()
    keys: list[Any] = []
    inner = client.call

    def spy(method: str, params: Any, **more: Any) -> Any:
        keys.append(params.get("filter"))
        return inner(method, params, **more)

    client.call = spy  # type: ignore[method-assign]
    assert run_neighbors(net.db, client, now_utc()) == {"switches": 0}
    assert keys == [{"key_": NEIGHBOR_KEY}]


@pytest.mark.db
def test_store_from_a_fortigate(net: World) -> None:
    gates = [
        FgDevice(name=name, url="https://fw.example.com", token_encrypted="x")  # noqa: S106
        for name in ("fw-nachbar-a", "fw-nachbar-b")
    ]
    net.db.add_all(gates)
    net.db.commit()
    first, second = (gate.id for gate in gates)
    peers = [{"port": "port24", "name": "fw-01", "port_id": "x1", "caps": ["router"]}]
    switch = {"serial": "S1", "name": "sw", "ports": [{"port": "port24"}], "neighbors": peers}
    now = now_utc()
    store_switch_neighbors(net.db, first, [switch], now)
    assert rows(net)["S1"].data["neighbors"] == peers

    # Nicht gelesen: bleibt. Eine andere FortiGate übernimmt erst, wenn der Stand alt ist
    store_switch_neighbors(net.db, first, None, now)
    store_switch_neighbors(net.db, second, [switch], now)
    assert rows(net)["S1"].fortigate_id == first
    store_switch_neighbors(net.db, second, [switch], now + timedelta(hours=25))
    assert rows(net)["S1"].fortigate_id == second

    store_switch_neighbors(net.db, first, [], now)
    assert "S1" in rows(net)
    store_switch_neighbors(net.db, second, [], now)
    assert rows(net) == {}
    net.db.execute(delete(FgDevice).where(FgDevice.id.in_([first, second])))
    net.db.commit()
