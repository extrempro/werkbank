"""Befehle zum Umstellen am Switch: wann es sie gibt, und für wen (vlan_commands_api.py)."""

from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import update

from tests.test_rack_port_vlans import _switch, _vlan
from tests.test_racks import PREFIX, READER, World
from tests.test_racks import world as world
from tests.test_vlan_auto import detail
from tests.test_vlan_auto import net as net
from tests.test_vlan_check import CHECK, SOURCES, host, linked, port, read, sync
from tests.test_vlan_uplink import above, cable
from werkbank.modules.inventory.models import InventoryMaker, InventoryModel
from werkbank.modules.monitoring.zabbix.models import ZbxHost
from werkbank.modules.racks.models import RackDevice

pytestmark = pytest.mark.db
UNCLEAR = "Es steht nicht fest, in welches VLAN der Uplink führt."


def model(world: World, device: int, name: str) -> None:
    world.db.execute(update(RackDevice).where(RackDevice.id == device).values(model=name))
    world.db.commit()


def commands(world: World, device: int, code: int = 200) -> Any:
    return world.send("get", f"{CHECK}/geraete/{device}/befehle", code=code)


def problem(world: World, device: int) -> str:
    found = commands(world, device)
    assert found["commands"] is None
    return str(found["problem"])


def floor(
    world: World, rows: list[Any], up: str, name: str = "Aruba 2930F", **more: Any
) -> tuple[int, list[int]]:
    """Etagen-Switch in VLAN 1; `up` heißt an ihm SFP 1 und steckt oben in VLAN 20"""
    device, ports = linked(world)
    model(world, device, name)
    for number, label in ((20, "Büro\nreload; 1"), (30, "Telefone")):
        _vlan(world, number, label, **more)
    read(world, "9901", rows)
    sync(world)
    link = {"read_port": up, "port_id": ports[4]}
    world.send("put", f"{CHECK}/geraete/{device}/zuordnung", link)
    return device, ports


def test_commands_follow_the_uplink(net: World) -> None:
    rows = [port("1", 1), port("2", 1), port("4", 40), port("49", 1, "30,99")]
    device, ports = floor(net, rows, "49")
    assert problem(net, device) == UNCLEAR
    key = cable(net, ports[4], above(net)[4])
    assert detail(net, device)["uplink"]["state"] == "vlan1"
    found = commands(net, device)
    assert found["problem"] == ""
    seen = found["commands"]
    assert (seen["family"], seen["model"], seen["stack"]) == ("aos-s", "Aruba 2930F", False)
    assert seen["change"] == [
        "configure terminal",
        "vlan 20",
        '   name "Buero-reload-1"',
        "   untagged 1-2",
        "   untagged 49",
        "   end",
    ]
    assert seen["tagged"] == ["30 Telefone", "99"] and seen["others"] == ["4 (VLAN 40)"]
    assert seen["count"] == 3 and seen["timer"] == "reload after" and seen["bundle"] == ""

    # Kennt der Switch das VLAN schon, behält es dort seinen Namen
    read(net, "9901", rows, vlans=[{"id": 1, "name": "V1"}, {"id": 20, "name": "alt"}])
    assert "name" not in " ".join(commands(net, device)["commands"]["change"])
    # Alter Stand oder kein Kabel mehr: lieber keine Befehle als falsche
    read(net, "9901", rows, timedelta(days=2))
    assert problem(net, device)
    read(net, "9901", rows)
    net.send("delete", f"/kabel/{key}")
    assert problem(net, device) == UNCLEAR


def test_the_model_decides_the_language(net: World) -> None:
    rows = [port("1/1/1", 1), port("1/1/2", 1, "30"), port("1/1/49", 1, "30,99", "lag1")]
    device, ports = floor(net, rows, "1/1/49", "Etagen-Switch")
    cable(net, ports[4], above(net)[4])
    assert "genaue Modell" in problem(net, device)
    # Das Modell aus Zabbix entscheidet mit, gezeigt wird es nicht
    net.db.execute(update(ZbxHost).where(ZbxHost.hostid == "9901").values(model="Aruba CX 6200F"))
    net.db.commit()
    seen = commands(net, device)["commands"]
    assert seen["family"] == "aos-cx" and seen["model"] == "Etagen-Switch"
    assert seen["bundle"] == "lag 1" and seen["bundle_ports"] == ["1/1/49"]
    assert "interface lag 1" in seen["change"] and "    vlan trunk native 20" in seen["change"]
    # Widersprechen sich die Angaben, wird nicht geraten
    model(net, device, "Aruba 2930F")
    assert "genaue Modell" in problem(net, device)


def test_the_switch_above_comes_first(net: World) -> None:
    device, ports = floor(net, [port("1", 1), port("49", 1, "30")], "49")
    _, between = _switch(net, "SW-3", 7, serial="SN-3")
    host(net, "9903", "sw-3.example.com", "sn-3")
    read(net, "9903", [port("1", 1), port("SFP 1", 1)])
    read(net, "9901", [port("1", 1), port("49", 1, "30")])
    sync(net)
    cable(net, ports[4], between[4])
    cable(net, between[0], above(net)[0])
    assert detail(net, device)["uplink"]["state"] == "vlan1"
    assert "über SW-3" in problem(net, device)


def test_a_stack_is_one_switch(net: World) -> None:
    rows = [port("1/1", 1), port("1/49", 1, "30"), port("2/1", 1)]
    device, ports = floor(net, rows, "1/49")
    mate, _ = _switch(net, "SW-3", 7, serial="SN-3")
    members = [
        {"device_id": key, "number": number, "master": number == 1}
        for number, key in enumerate((device, mate), 1)
    ]
    net.send("post", "/stack", {"name": "Stapel", "members": members})
    sync(net)
    link = {"read_port": "1/49", "port_id": ports[4]}
    net.send("put", f"{CHECK}/geraete/{device}/zuordnung", link)
    cable(net, ports[4], above(net)[4])
    # Auch vom anderen Mitglied aus gilt es für den ganzen Stack
    for key in (device, mate):
        seen = commands(net, key)["commands"]
        assert seen["stack"] and seen["timer"] == "" and seen["count"] == 3
        assert seen["change"][-3:] == ["   untagged 1/1,2/1", "   untagged 1/49", "   end"]
    # Ein Mitglied gehört jemand anderem
    mine, other = net.areas()
    for key, area in ((device, mine), (mate, other)):
        net.db.execute(update(RackDevice).where(RackDevice.id == key).values(area_id=area))
    net.db.commit()
    net.login([*READER, "Netz.Reader", *SOURCES], "rack-a")
    assert "nicht pflegst" in problem(net, device)


def test_no_restart_as_a_way_back_in_a_stack(net: World) -> None:
    """Auch wenn der Switch nur Nummern ohne Mitglied davor meldet"""
    device, ports = floor(net, [port("1", 1), port("49", 1, "30")], "49")
    cable(net, ports[4], above(net)[4])
    assert commands(net, device)["commands"]["timer"] == "reload after"
    mate, _ = _switch(net, "SW-3", 7, serial="SN-3")
    members = [
        {"device_id": key, "number": number, "master": number == 1}
        for number, key in enumerate((device, mate), 1)
    ]
    net.send("post", "/stack", {"name": "Stapel", "members": members})
    seen = commands(net, device)["commands"]
    assert seen["stack"] and seen["timer"] == "" and seen["keep"] == ["write memory"]
    # Der Stack ist vollständig, die Quelle gilt aber nur für einen
    net.send("put", f"{CHECK}/geraete/{mate}/quelle", {"choice": "keine"})
    read(net, "9901", [port("1/1", 1), port("1/49", 1, "30"), port("2/1", 1)])
    link = {"read_port": "1/49", "port_id": ports[4]}
    net.send("put", f"{CHECK}/geraete/{device}/zuordnung", link)
    assert "nicht für alle Mitglieder" in problem(net, device)


def test_a_missing_member_and_a_second_way_up(net: World) -> None:
    rows = [port("1", 1), port("49", 1, "30")]
    device, ports = floor(net, rows, "49")
    cable(net, ports[4], above(net)[4])
    seen = commands(net, device)["commands"]
    assert (seen["uplink"], seen["uplink_to"], seen["switches"]) == ("49", "SW-2, SFP 1", [])
    # Ein weiterer Switch in VLAN 1 wird genannt, ein Weg zur Firewall beendet es
    below, others = _switch(net, "SW-3", 7)
    cable(net, ports[0], others[0])
    assert commands(net, device)["commands"]["switches"] == ["1 zu SW-3, Anschluss 1"]
    net.db.execute(update(RackDevice).where(RackDevice.id == below).values(kind="firewall"))
    net.db.commit()
    assert "Firewall" in problem(net, device)
    read(net, "9901", [port("1/1", 1), port("1/49", 1, "30"), port("2/1", 1)])
    assert problem(net, device)


def test_both_cables_of_the_bundle_belong_to_the_uplink(net: World) -> None:
    rows = [port("1", 1), port("2", 1, "30", "Trk1"), port("49", 1, "30", "Trk1")]
    device, ports = floor(net, rows, "49")
    up = above(net)
    cable(net, ports[4], up[4])
    cable(net, ports[1], up[1])
    seen = commands(net, device)["commands"]
    assert seen["uplink"] == "Trk1" and seen["bundle_ports"] == ["2", "49"]
    assert seen["switches"] == []


def test_the_model_from_the_inventory_stays_hidden(net: World) -> None:
    device, ports = floor(net, [port("1", 1), port("49", 1, "30")], "49", "")
    maker = InventoryMaker(name=f"{PREFIX} Aruba")
    net.db.add(maker)
    net.db.flush()
    stocked = InventoryModel(maker_id=maker.id, name="2930F")
    net.db.add(stocked)
    net.db.flush()
    row = net.hardware("SW", model_id=stocked.id)
    net.db.execute(update(RackDevice).where(RackDevice.id == device).values(hardware_id=row.id))
    net.db.commit()
    cable(net, ports[4], above(net)[4])
    seen = commands(net, device)["commands"]
    assert seen["family"] == "aos-s" and seen["model"] == ""
    net.db.execute(update(RackDevice).where(RackDevice.id == device).values(hardware_id=None))
    net.db.delete(row)
    net.db.flush()
    net.db.delete(maker)
    net.db.commit()


def test_only_for_those_who_maintain_the_switch(net: World) -> None:
    device, ports = floor(net, [port("1", 1), port("49", 1, "30")], "49")
    cable(net, ports[4], above(net)[4])
    assert commands(net, device)["commands"]
    mine, other = net.areas()
    for roles, oid in (
        ([*READER, "Netz.Reader"], "rack-lesen"),
        (READER, "rack-lesen"),
        (["Netz.Reader"], "rack-lesen"),
        # Pflegt nur einen anderen Bereich
        ([*READER, "Netz.Reader", *SOURCES], "rack-a"),
    ):
        net.db.execute(update(RackDevice).where(RackDevice.id == device).values(area_id=other))
        net.db.commit()
        net.login(roles, oid)
        commands(net, device, 403)
    # Eingetragenes am Switch darüber zählt nur im selben Bereich
    net.db.execute(update(RackDevice).values(area_id=mine))
    net.db.commit()
    assert commands(net, device)["commands"]
    commands(net, 999_999, 404)
