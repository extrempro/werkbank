"""Gefundene Switches und Firewalls: was fehlt, Modell je Typ, gesammelt anlegen, Rechte."""

from collections.abc import Iterator
from typing import Any

import pytest
from sqlalchemy import delete, select, update

from tests.test_racks import ADMIN, EDITOR, PREFIX, READER, STOCK, World
from tests.test_racks import world as world
from tests.test_vlan_check import ALL, _wipe
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.fortigate import sample
from werkbank.modules.monitoring.fortigate.client import DeviceConfig, FortiGateClient
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgSnapshot
from werkbank.modules.monitoring.fortigate.normalize import fetch
from werkbank.modules.racks.found_devices import (
    Socket,
    _Own,
    firewall_sockets,
    fits_model,
    groups_from,
    light_from,
    port_labels,
    switch_sockets,
)
from werkbank.modules.racks.models import RackDevice, RackModel, RackPort, RackPortGroup
from werkbank.modules.racks.neighbor_models import RackNeighborReading
from werkbank.modules.racks.neighbor_readings import store_switch_neighbors
from werkbank.modules.racks.vlan_links import short_name
from werkbank.modules.racks.vlan_models import RackVlanReading, RackVlanSource
from werkbank.modules.racks.vlan_readings import store_switches

FOUND = "/gefunden"
S11, S12, S07 = "S148FP0000000011", "S148FP0000000012", "S124FP0000000007"
FW = "FGT70GTK00000005"
NEW = {"name": f"{PREFIX} 48", "units": 1, "light": 4}


# --- ohne Datenbank -------------------------------------------------------------------------


def _ports(count: int, light: int = 0) -> list[Socket]:
    return [Socket(f"port{n}", "", n, n > count - light, n <= 2) for n in range(1, count + 1)]


def test_sockets_of_a_switch() -> None:
    names = ["port10", "port2", "internal", "lag1", "port1/1"]
    rows = switch_sockets({"ports": [{"port": name, "fiber": name == "port10"} for name in names]})
    assert [(row.name, row.number, row.light) for row in rows] == [
        ("port2", 2, False),
        ("port10", 10, True),
    ]
    assert switch_sockets({}) == []


def test_sockets_of_a_firewall() -> None:
    kinds = {"port2": "physical", "port1": "physical", "x1": "physical", "mgmt": "physical"}
    kinds |= {"vlan20": "vlan", "tunnel1": "tunnel", "ssl.root": "tunnel", "modem": "physical"}
    rows = firewall_sockets([{"name": name, "type": kind} for name, kind in kinds.items()])
    assert [row.name for row in rows] == ["mgmt", "port1", "port2", "x1"]
    found = [(group.kind, group.prefix, group.count) for group in groups_from(rows)]
    assert found == [("kupfer", "mgmt", 1), ("kupfer", "port", 2), ("lwl", "x", 1)]


def test_model_from_sockets() -> None:
    copper, light = groups_from(_ports(52, 4))
    assert (copper.kind, copper.count, copper.rows) == ("kupfer", 48, 2)
    assert copper.poe is not None and (copper.poe.role, copper.poe.ports) == ("liefert", "1-2")
    assert (light.kind, light.prefix, light.count) == ("lwl", "SFP", 4)
    # Andere Zahl als gemeldet: Dann sind es die letzten
    assert [row.number for row in light_from(_ports(6), 2) if row.light] == [5, 6]
    assert not any(row.light for row in light_from(_ports(6, 2), 0))
    assert groups_from([]) == [] and fits_model([]) and not fits_model(_ports(97))


def test_labels_only_where_the_number_differs() -> None:
    own = [(n, "kupfer", "", n) for n in range(1, 5)]
    own += [(11, "lwl", "SFP", 1), (12, "lwl", "SFP", 2), (99, "strom", "Netzteil", 1)]
    # Stacking-Anschlüsse meldet die FortiGate nicht
    own += [(98, "stacking", "Stack", 1)]
    assert port_labels(_ports(6, 2), own) == {11: "port5", 12: "port6"}
    # Auch wenn die FortiGate nicht sagt, welche für LWL sind
    assert port_labels(_ports(6), own) == {11: "port5", 12: "port6"}
    # Andere Zahl: nichts raten
    assert port_labels(_ports(8, 2), own) == {} and port_labels([], []) == {}


# --- mit Datenbank --------------------------------------------------------------------------


def _clean(world: World) -> None:
    _wipe(world)
    for table in (RackNeighborReading, FgSnapshot, FgDevice):
        world.db.execute(delete(table))
    world.db.commit()


@pytest.fixture
def found(world: World) -> Iterator[World]:
    """Die erfundenen FortiGates „fw-core“ (Cluster, verwaltet die Switches) und „fw-standort-b“"""
    _clean(world)
    now = now_utc()
    for name in ("fw-core", "fw-standort-b"):
        config = DeviceConfig(name, "https://fw.example.com", "x")
        got = fetch(FortiGateClient(config, sample.sample_transport))
        gate = FgDevice(name=name, url=config.url, token_encrypted=config.token)
        gate.runtime = got.runtime
        gate.runtime_at = now
        world.db.add(gate)
        world.db.flush()
        world.db.add(
            FgSnapshot(device_id=gate.id, taken_at=now, seen_at=now, digest=name, data=got.config)
        )
        world.db.commit()
        store_switches(world.db, gate.id, got.runtime["switches"], now)
        store_switch_neighbors(world.db, gate.id, got.runtime["switches"], now)
    world.login(ALL)
    yield world
    _clean(world)


def names(world: World) -> dict[str, Any]:
    return {row["name"]: row for row in world.send("get", FOUND)["devices"]}


def body(*serials: str, **more: Any) -> dict[str, Any]:
    """Switches vom Typ S148FP mit einem neuen Modell"""
    return {
        "types": [{"kind": "switch", "key": "S148FP", "new_model": NEW}],
        "devices": [{"serial": serial, "name": f"sw-{serial[-2:]}"} for serial in serials],
        **more,
    }


def device(world: World, name: str) -> RackDevice:
    world.db.expire_all()
    return world.db.scalars(select(RackDevice).where(RackDevice.name == name)).one()


@pytest.mark.db
def test_what_is_missing(found: World) -> None:
    rows = names(found)
    # Bei HA fehlen zwei Geräte, nicht eins
    assert list(rows) == [
        "fw-core-a",
        "fw-core-b",
        "fw-standort-b",
        "switch-07",
        "switch-11",
        "switch-12",
    ]
    assert rows["fw-core-b"]["gate"] == "fw-core" and rows["fw-standort-b"]["gate"] == ""
    assert (rows["switch-11"]["type"], rows["switch-11"]["gate"]) == ("S148FP", "fw-core")
    assert not any(row["old"] or row["known"] for row in rows.values())
    types = {row["key"]: row for row in found.send("get", FOUND)["types"]}
    assert set(types) == {"FortiGate 120G", "FortiGate 70G", "S124FP", "S148FP"}
    switch = types["S148FP"]
    assert (switch["ports"], switch["light"], switch["model_id"]) == (52, 4, None)
    assert switch["name"] == "FortiSwitch S148FP" and types["FortiGate 70G"]["name"] == (
        "FortiGate 70G"
    )
    assert found.send("get", "/geraete")["found_devices"] == 6
    assert found.send("get", "/topologie")["missing"] == 6


@pytest.mark.db
def test_who_may(found: World) -> None:
    calls = [("get", FOUND, None), ("post", FOUND, body(S11)), ("post", f"{FOUND}/export", {})]
    fortigate = ["FortiGate.Reader"]
    # Nur lesen, ohne FortiGate oder ohne Racks: nichts davon, auch keine Zahl
    for roles in ([*READER, *fortigate], ADMIN, fortigate):
        found.login(roles, "rack-fremd")
        for method, path, data in calls:
            found.send(method, path, data, 403)
        if "Racks.Reader" in roles:
            assert found.send("get", "/geraete")["found_devices"] == 0
            assert found.send("get", "/topologie")["missing"] == 0
    found.login([*EDITOR, *fortigate], "rack-editor")
    assert len(found.send("get", FOUND)["devices"]) == 6


@pytest.mark.db
def test_only_in_own_areas(found: World) -> None:
    own, other = found.areas()
    found.login([*READER, "FortiGate.Reader"], "rack-a")
    found.send("post", FOUND, body(S11, area_id=other), 403)
    found.send("post", FOUND, body(S11), 422)
    found.send("post", FOUND, body(S11, area_id=own))
    assert device(found, "sw-11").area_id == own


@pytest.mark.db
def test_create_with_new_model(found: World) -> None:
    rack = found.rack()
    data = body(S11, S12, rack_id=rack)
    for place, item in enumerate(data["devices"], start=10):
        item["unit"] = place
    ids = found.send("post", FOUND, data)["ids"]
    assert len(ids) == 2
    row = device(found, "sw-12")
    assert (row.kind, row.model, row.serial) == ("switch", NEW["name"], S12)
    assert (row.rack_id, row.unit) == (rack, 11)
    # Gleich verknüpft, und jeder gelesene Anschluss hat seinen in der Werkbank
    source = found.db.scalars(select(RackVlanSource).where(RackVlanSource.device_id == row.id))
    assert source.one().auto
    detail = found.send("get", f"/vlan-abgleich/geraete/{row.id}")
    assert [port["name"] for port in detail["loose"]] == ["internal"]
    labels = found.db.scalars(
        select(RackPort.label)
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .where(RackPortGroup.device_id == row.id, RackPort.label != "")
        .order_by(RackPort.number)
    ).all()
    assert labels == ["port49", "port50", "port51", "port52"]
    assert set(names(found)) == {"fw-core-a", "fw-core-b", "fw-standort-b", "switch-07"}
    history = found.send("get", f"/geraete/{row.id}/verlauf")
    assert history[-1]["action"] == "angelegt"
    actions = select(AuditLog.action).order_by(AuditLog.id.desc()).limit(4)
    assert {"rack_geraet.angelegt", "rack_modell.angelegt"} <= set(found.db.scalars(actions))


@pytest.mark.db
def test_known_type_gets_its_model(found: World) -> None:
    found.send("post", FOUND, body(S11))
    types = {row["key"]: row["model_id"] for row in found.send("get", FOUND)["types"]}
    model = found.db.scalars(select(RackModel).where(RackModel.name == NEW["name"])).one()
    assert types["S148FP"] == model.id and types["S124FP"] is None
    data = body(S12)
    data["types"] = [{"kind": "switch", "key": "S148FP", "model_id": model.id}]
    found.send("post", FOUND, data)
    assert device(found, "sw-12").model == NEW["name"]


@pytest.mark.db
def test_firewalls(found: World) -> None:
    """Ohne Rack: So kommen auch Geräte an Standorten ohne Technikraum in den Netzplan"""
    model = {"name": f"{PREFIX} FW", "units": 1, "light": 0}
    data = {
        "types": [{"kind": "firewall", "key": "FortiGate 70G", "new_model": model}],
        "devices": [{"serial": FW, "name": "fw-standort-b"}],
    }
    found.send("post", FOUND, data)
    row = device(found, "fw-standort-b")
    assert (row.kind, row.serial, row.rack_id) == ("firewall", FW, None)
    assert "fw-standort-b" not in names(found)
    plan = found.send("get", "/topologie")
    assert [(unit["name"], unit["room"]) for unit in plan["units"]] == [("fw-standort-b", None)]


@pytest.mark.db
def test_probably_there_already(found: World) -> None:
    found.device("switch-11.example.com", "switch")
    model = RackModel(name=f"{PREFIX} FW", kind="firewall", units=1)
    found.db.add(model)
    found.db.commit()
    found.device("fw-standort-b", model_id=model.id)
    rows = names(found)
    assert rows["switch-11"]["known"]["name"] == "switch-11.example.com"
    assert rows["fw-standort-b"]["known"]["name"] == "fw-standort-b"
    assert found.send("get", "/geraete")["found_devices"] == 4
    assert "wahrscheinlich schon" in str(_refused(found, body(S11), 409))
    # Mit der Seriennummer sind sie erledigt
    device(found, "fw-standort-b").serial = FW.lower()
    found.db.commit()
    device(found, "switch-11.example.com").serial = S11
    found.db.commit()
    assert not {"fw-standort-b", "switch-11"} & set(names(found))
    # Mit einer anderen ist es ein anderes Gerät, das nur gleich heißt
    device(found, "switch-11.example.com").serial = "ANDERS-1"
    found.db.commit()
    assert names(found)["switch-11"]["known"] is None
    found.send("post", FOUND, body(S11))


def test_same_name_with_and_without_domain() -> None:
    own = _Own()
    for place, name in enumerate(("fw.standort-a", "1. OG", "sw-1"), start=1):
        row = RackDevice(id=place, name=name)
        own.names["firewall", name.casefold()] = row
        if "." in name:
            own.shorts["firewall", short_name(name)] = row
    hits = {
        name: match.id if (match := own.match("firewall", [name])) else None
        for name in ("fw", "FW.standort-a", "fw.standort-b", "1. UG", "sw-1.example.com", "")
    }
    assert list(hits.values()) == [1, 1, None, None, 3, None]


@pytest.mark.db
def test_model_as_shown(found: World) -> None:
    """Meldet ein Gerät weniger Anschlüsse als ein anderes desselben Typs, gilt das vollständige"""
    reading = found.db.scalars(select(RackVlanReading).where(RackVlanReading.serial == S11)).one()
    reading.data = {**reading.data, "ports": reading.data["ports"][:20]}
    found.db.commit()
    found.send("post", FOUND, body(S11))
    model = found.db.scalars(select(RackModel).where(RackModel.name == NEW["name"])).one()
    assert sum(group["count"] for group in model.ports) == 52


@pytest.mark.db
def test_strange_answers_of_a_firewall(found: World) -> None:
    gate = found.db.scalars(select(FgDevice).where(FgDevice.name == "fw-standort-b")).one()
    for runtime in (
        {"ha_peers": "abc", "serial": "x" * 200},
        {"ha_peers": [1, {"serial": "=1+1"}], "serial": " "},
        {"serial": {"a": 1}},
    ):
        gate.runtime = runtime
        found.db.commit()
        assert "FortiGate 70G" not in {row["type"] for row in names(found).values()}
        assert found.send("get", "/geraete")["found_devices"] == 5


@pytest.mark.db
def test_ports_of_a_firewall(found: World) -> None:
    gate = found.db.scalars(select(FgDevice).where(FgDevice.name == "fw-standort-b")).one()
    snapshot = found.db.scalars(select(FgSnapshot).where(FgSnapshot.device_id == gate.id)).one()
    kinds = [{"name": name, "type": "physical"} for name in ("port1", "port3", "x1", "x2")]
    snapshot.data = {**snapshot.data, "interfaces": kinds}
    found.db.commit()
    model = {"name": f"{PREFIX} FW", "units": 1, "light": 1}
    found.send(
        "post",
        FOUND,
        {
            "types": [{"kind": "firewall", "key": "FortiGate 70G", "new_model": model}],
            "devices": [{"serial": FW, "name": "fw-b"}],
        },
    )
    detail = found.send("get", f"/geraete/{device(found, 'fw-b').id}")
    groups = [(row["kind"], [port["label"] for port in row["ports"]]) for row in detail["ports"]]
    assert groups == [("kupfer", ["", "port3"]), ("lwl", ["", ""])]


def _refused(world: World, data: dict[str, Any], code: int) -> Any:
    before = world.db.scalars(select(RackDevice.id)).all()
    models = world.db.scalars(select(RackModel.id)).all()
    world.db.rollback()
    answer = world.send("post", FOUND, data, code)["detail"]
    # Alles oder nichts
    assert world.db.scalars(select(RackDevice.id)).all() == before
    assert world.db.scalars(select(RackModel.id)).all() == models
    return answer


@pytest.mark.db
def test_all_or_nothing(found: World) -> None:
    rack = found.rack()
    found.device("besetzt", place={"rack_id": rack, "unit": 5})
    data = body(S11, S12, rack_id=rack)
    data["devices"][0]["unit"], data["devices"][1]["unit"] = 1, 5
    assert _refused(found, data, 409).startswith("sw-12: Kein Platz")
    data["devices"][1]["unit"] = 1
    assert "Dort sitzt sw-11" in _refused(found, data, 409)
    data["devices"][1]["unit"] = 2
    data["devices"][1]["name"] = "Besetzt"
    assert "besetzt" in _refused(found, data, 409)

    twice = body(S11, S12)
    twice["devices"][1]["name"] = "SW-11"
    _refused(found, twice, 422)
    _refused(found, body(S11, S11), 422)
    _refused(found, body(S11, rack_id=rack), 422)
    _refused(found, body("S148FP0000000099"), 409)
    # Rack und Raum zugleich, Raum gibt es nicht
    both = body(S11, rack_id=rack, room_id=found.rooms["Server"])
    both["devices"][0]["unit"] = 1
    _refused(found, both, 422)
    _refused(found, body(S11, room_id=2_000_000_000), 409)
    # Modell fehlt, ist zu viel oder passt nicht
    _refused(found, {**body(S11, S07)}, 422)
    choice = {"kind": "switch", "key": "S148FP"}
    for wrong, code in (
        ({**choice}, 422),
        ({**choice, "model_id": found.model("server")}, 422),
        ({**choice, "model_id": 2_000_000_000}, 409),
        ({**choice, "new_model": {**NEW, "light": 53}}, 422),
        ({**choice, "new_model": NEW, "model_id": found.model("switch")}, 422),
    ):
        _refused(found, {**body(S11), "types": [wrong]}, code)
    # Schon angelegt: Eine alte Seite legt ihn nicht noch einmal an
    found.send("post", FOUND, body(S11))
    again = body(S11)
    again["devices"][0]["name"] = "anders"
    _refused(found, again, 409)


@pytest.mark.db
def test_links_the_inventory(found: World) -> None:
    hardware = found.hardware("lager-11", serial=f" {S11.lower()} ")
    found.login([*ALL, *STOCK])
    found.send("post", FOUND, body(S11, S12))
    assert device(found, "sw-11").hardware_id == hardware.id
    assert device(found, "sw-12").hardware_id is None
    assert "switch-11" not in names(found)


@pytest.mark.db
def test_old_and_gone(found: World) -> None:
    gate = found.db.scalars(select(FgDevice).where(FgDevice.name == "fw-core")).one()
    store_switches(found.db, gate.id, [], now_utc())
    assert not [name for name in names(found) if name.startswith("switch")]
    assert found.db.scalars(select(RackVlanReading.id)).all() == []
    found.db.execute(update(FgDevice).values(runtime_at=None))
    found.db.commit()
    assert all(row["old"] for row in names(found).values())
    # Ohne Abruf ist nichts bekannt
    found.db.execute(update(FgDevice).values(runtime={}))
    found.db.commit()
    assert names(found) == {}


@pytest.mark.db
def test_export(found: World) -> None:
    content = found.send("post", f"{FOUND}/export", {"serials": [S11]})
    rows = sheet_rows(content)
    assert rows[1][:5] == ["switch-11", "Switch", S11, "S148FP", "fw-core"] and len(rows) == 2
    assert len(sheet_rows(found.send("post", f"{FOUND}/export", {}))) == 7


@pytest.mark.db
def test_into_a_room_without_rack(found: World) -> None:
    room = found.rooms["Server"]
    found.send("post", FOUND, body(S11, S12, room_id=room))
    created = device(found, "sw-11")
    assert (created.rack_id, created.unit, created.room_id) == (None, None, room)
    shown = found.send("get", f"/geraete/{created.id}")["device"]
    assert shown["place"] is None and shown["standing"]["room"]["id"] == room
    assert S12 not in {row["serial"] for row in found.send("get", FOUND)["devices"]}
