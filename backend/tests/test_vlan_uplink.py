"""VLAN 1 am Switch, das wirkliche VLAN kommt über den Uplink (vlan_uplink.py)."""

from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import delete, update

from tests.test_rack_port_vlans import VLANS, _marks, _switch, _vlan
from tests.test_racks import READER, World
from tests.test_racks import world as world
from tests.test_vlan_auto import PLAN, convert, detail, history, plan
from tests.test_vlan_auto import net as net
from tests.test_vlan_check import ALL, CHECK, _set, host, linked, port, read, sync
from werkbank.modules.network.models import NetArea
from werkbank.modules.racks.models import RackDevice
from werkbank.modules.racks.vlan_models import RackVlanFinding

pytestmark = pytest.mark.db
UPLINKS = f"{CHECK}/uplinks"
FLOOR = [port("1", 1), port("2", 1), port("3", 1), port("4", 40), port("SFP 1", 1, "30")]


def cable(world: World, left: int, right: int) -> int:
    return int(world.send("post", "/kabel", {"port_id": left, "other_id": right})["id"])


def above(world: World, name: str = "SW-2", unit: int = 5, number: int = 20) -> list[int]:
    """Switch darüber, von Hand gepflegt: 1 und SFP 1 sind untagged in diesem VLAN"""
    device, ports = _switch(world, name, unit)
    vlans = {row["number"]: row["id"] for row in world.send("get", VLANS)["vlans"]}
    _set(world, device, [ports[0], ports[4]], untagged=vlans[number])
    return ports


def floor(world: World) -> tuple[int, list[int], list[int]]:
    """Etagen-Switch in VLAN 1, von Hand ist 20 eingetragen; dazu der Switch darüber"""
    device, ports = linked(world)
    work, _, prints = (_vlan(world, number) for number in (20, 30, 40))
    _set(world, device, ports[:2], untagged=work)
    _set(world, device, [ports[3]], untagged=prints)
    read(world, "9901", FLOOR)
    sync(world)
    return device, ports, above(world)


def test_a_cable_tells_the_vlan_behind(net: World) -> None:
    device, ports, up = floor(net)
    # Ohne Kabel: Der größte Teil steht in VLAN 1, die Einträge bleiben, umstellen geht nicht
    seen = detail(net, device)
    assert seen["uplink"]["state"] == "unklar" and seen["uplink"]["ways"] == []
    assert seen["uplink"]["reason"] == "kabel"
    assert seen["deviations"] == [] and ports[0] not in seen["matching"]
    found = plan(net, device)
    assert not found["ready"] and found["unclear"] == 2 and found["different"] == []
    assert "Uplink" in convert(net, device, 409)["detail"]

    cable(net, ports[4], up[4])
    seen = detail(net, device)
    assert seen["uplink"] == {
        "state": "vlan1",
        "reason": "",
        "number": 20,
        "vlan": "20 V20",
        "ways": [{"port": "SFP 1", "to": "SW-2, SFP 1", "vlan": "20 V20"}],
        "ports": [ports[0], ports[1], ports[2], ports[4]],
    }
    assert seen["deviations"] == [] and ports[0] in seen["matching"]
    offers = {row["port"]: row["found"] for row in seen["offers"]}
    assert offers["3"]["untagged"] == "1" and offers["3"]["via"] == "20 V20"
    assert net.send("get", UPLINKS) == [{"device_id": device, "state": "vlan1", "ports": 4}]
    found = plan(net, device)
    assert found["ready"] and (found["same"], found["blank"], found["unclear"]) == (3, 2, 0)

    convert(net, device)
    assert _marks(net, device)[:5] == [
        (20, [], False),
        (20, [], False),
        (20, [], False),
        (40, [], False),
        (20, [30], False),
    ]
    # Beim VLAN zählen sie mit und sind gekennzeichnet
    work = next(row for row in net.send("get", VLANS)["vlans"] if row["number"] == 20)
    rows = {row["name"]: row for row in net.send("get", f"{VLANS}/{work['id']}")["devices"]}
    assert rows["SW-1"]["uplink"] == "1-3, SFP 1" and rows["SW-2"]["uplink"] == ""


def test_a_lost_cable_keeps_the_vlans(net: World) -> None:
    device, ports, up = floor(net)
    key = cable(net, ports[4], up[4])
    convert(net, device)
    before, entries = _marks(net, device), len(history(net, device))
    net.send("delete", f"/kabel/{key}")
    read(net, "9901", FLOOR)
    sync(net)
    assert _marks(net, device) == before
    assert detail(net, device)["uplink"]["state"] == "unklar"
    # Zwei Wege in verschiedene VLANs: Geraten wird nicht
    cable(net, ports[4], up[4])
    other = above(net, "SW-3", 7, 30)
    cable(net, ports[2], other[0])
    read(net, "9901", FLOOR)
    sync(net)
    seen = detail(net, device)["uplink"]
    assert seen["state"] == "unklar" and {row["vlan"] for row in seen["ways"]} == {
        "20 V20",
        "30 V30",
    }
    assert _marks(net, device) == before
    changes = [row["felder"] if "felder" in row else row["changes"] for row in history(net, device)]
    assert not any(
        change["feld"].startswith("VLANs") for row in changes[: -entries or None] for change in row
    )


def test_real_vlans_end_it(net: World) -> None:
    device, ports, up = floor(net)
    cable(net, ports[4], up[4])
    convert(net, device)
    rows = [port("1", 20), port("2", 20), port("3", 30), port("4", 40), port("SFP 1", 20, "30")]
    read(net, "9901", rows)
    sync(net)
    seen = detail(net, device)
    assert seen["uplink"] is None and net.send("get", UPLINKS) == []
    assert [row[0] for row in _marks(net, device)[:5]] == [20, 20, 30, 40, 20]


def test_the_way_leads_over_several_switches(net: World) -> None:
    device, ports, up = floor(net)
    # SW-3 steht dazwischen und meldet selbst VLAN 1
    middle, between = _switch(net, "SW-3", 7, serial="SN-3")
    host(net, "9903", "sw-3.example.com", "sn-3")
    read(net, "9903", [port("1", 1), port("SFP 1", 1)])
    read(net, "9901", FLOOR)
    sync(net)
    cable(net, ports[2], between[0])
    cable(net, between[4], up[4])
    seen = detail(net, device)["uplink"]
    assert seen["state"] == "vlan1" and seen["vlan"] == "20 V20"
    assert seen["ways"][0]["port"] == "SW-3, SFP 1"
    assert {row["device_id"] for row in net.send("get", UPLINKS)} == {device, middle}


def test_a_stack_belongs_together(net: World) -> None:
    device, ports, up = floor(net)
    mate, others = _switch(net, "SW-3", 7, serial="SN-3")
    host(net, "9903", "sw-3.example.com", "sn-3")
    read(net, "9903", [port("1", 1)])
    read(net, "9901", FLOOR)
    sync(net)
    cable(net, ports[4], up[4])
    assert detail(net, mate)["uplink"]["state"] == "unklar"
    members = [
        {"device_id": key, "number": number, "master": number == 1}
        for number, key in enumerate((device, mate), 1)
    ]
    net.send("post", "/stack", {"name": "Stapel", "members": members})
    assert detail(net, mate)["uplink"]["vlan"] == "20 V20" and others


def test_single_ports_in_vlan_1_count_as_read(net: World) -> None:
    """Ein Switch mit echten VLANs: Ein vergessener Anschluss in VLAN 1 ist eine Abweichung"""
    device, _, _ = floor(net)
    rows = [port("1", 1), port("2", 20), port("3", 30), port("4", 40), port("SFP 1", None, "20,30")]
    read(net, "9901", rows)
    sync(net)
    seen = detail(net, device)
    assert seen["uplink"] is None and [row["port"] for row in seen["deviations"]] == ["1"]
    assert plan(net, device)["ready"]


def test_a_firewall_takes_vlan_1_as_it_is(net: World) -> None:
    device, ports, _ = floor(net)
    gate, others = _switch(net, "FW-1", 9)
    net.db.execute(update(RackDevice).where(RackDevice.id == gate).values(kind="firewall"))
    net.db.commit()
    cable(net, ports[4], others[4])
    seen = detail(net, device)
    assert seen["uplink"] is None and [row["port"] for row in seen["deviations"]] == ["1", "2"]


def test_a_held_port_without_an_entry_stays_quiet(net: World) -> None:
    device, ports, up = floor(net)
    cable(net, ports[4], up[4])
    convert(net, device, held=[ports[4], ports[2]])
    assert _marks(net, device)[2] == (None, [], False)
    # Am Uplink fehlt der Eintrag für tagged 30, das bleibt eine Meldung wert
    assert [row["port"] for row in detail(net, device)["deviations"]] == ["SFP 1"]
    sync(net)
    assert net.db.query(RackVlanFinding).count() == 1


def third(world: World, rows: list[Any], ago: timedelta = timedelta(0)) -> tuple[int, list[int]]:
    """Noch ein gelesener Switch"""
    device, ports = _switch(world, "SW-3", 7, serial="SN-3")
    host(world, "9903", "sw-3.example.com", "sn-3")
    read(world, "9903", rows, ago)
    return device, ports


# Nur zwei von fünf Anschlüssen in VLAN 1
PART = [port("1", 1), port("2", 40), port("3", 40), port("4", 40), port("SFP 1", 1, "30")]


def test_what_came_over_the_uplink_stays_without_a_way(net: World) -> None:
    device, ports, up = floor(net)
    key = cable(net, ports[4], up[4])
    read(net, "9901", PART)
    sync(net)
    convert(net, device)
    before, entries = _marks(net, device), len(history(net, device))
    assert [row[0] for row in before[:5]] == [20, 40, 40, 40, 20]
    net.send("delete", f"/kabel/{key}")
    # Dass VLAN 1 auch zu einem Switch darunter geht, macht es nicht echt
    _, below = _switch(net, "SW-9", 12)
    rows = [*PART[:3], port("4", 40, "1-4094"), PART[4]]
    cable(net, ports[3], below[0])
    read(net, "9901", rows)
    sync(net)
    marks = _marks(net, device)
    assert [row[0] for row in marks[:5]] == [20, 40, 40, 40, 20] and marks[4] == before[4]
    assert detail(net, device)["uplink"]["state"] == "unklar"
    assert net.send("get", UPLINKS) == [{"device_id": device, "state": "unklar", "ports": 2}]
    # Stellt jemand am Switch wirklich etwas anderes ein, gilt das; danach zählt auch VLAN 1
    read(net, "9901", [port("1", 40), *rows[1:]])
    sync(net)
    assert _marks(net, device)[0][0] == 40
    read(net, "9901", rows)
    sync(net)
    assert _marks(net, device)[0][0] is None and _marks(net, device)[4][0] == 20
    assert len(history(net, device)) > entries


def test_a_silent_switch_above_changes_nothing(net: World) -> None:
    device, ports, _ = floor(net)
    _, core = third(net, [port("SFP 1", 20)])
    read(net, "9901", PART)
    sync(net)
    cable(net, ports[4], core[4])
    convert(net, device)
    before = _marks(net, device)
    read(net, "9903", [port("SFP 1", 20)], ago=timedelta(hours=30))
    read(net, "9901", PART)
    sync(net)
    assert _marks(net, device) == before and before[0][0] == 20
    assert detail(net, device)["uplink"]["reason"] == "stand"


def test_every_page_gives_the_same_answer(net: World) -> None:
    """Dazwischen steht ein Switch, der nicht gelesen wird und in dem VLAN 1 eingetragen ist"""
    device, ports, up = floor(net)
    other, others = third(net, [port("1", 1), port("SFP 1", 1)])
    read(net, "9901", PART)
    sync(net)
    middle, between = _switch(net, "SW-4", 9)
    _set(net, middle, between[:2], untagged=_vlan(net, 1))
    cable(net, ports[0], between[0])
    cable(net, others[0], between[1])
    cable(net, others[4], up[4])
    states = {row["device_id"]: row["state"] for row in net.send("get", UPLINKS)}
    assert states == {device: "vlan1", other: "vlan1"}
    assert detail(net, device)["uplink"]["number"] == 20
    convert(net, device)
    before = _marks(net, device)
    # Einen anderen Anschluss festzuhalten ändert an den übrigen nichts
    net.send(
        "put",
        f"{CHECK}/geraete/{device}/herkunft",
        {"port_ids": [ports[3]], "mode": "fest", "reason": ""},
    )
    sync(net)
    assert _marks(net, device) == before and before[0][0] == 20


def test_the_preview_names_an_entered_vlan_1(net: World) -> None:
    device, ports, up = floor(net)
    _set(net, device, [ports[2]], untagged=_vlan(net, 1))
    cable(net, ports[4], up[4])
    assert detail(net, device)["deviations"] == []
    found = plan(net, device)
    assert [row["name"] for row in found["different"]] == ["3"] and found["same"] == 3
    convert(net, device, held=[ports[2]])
    assert [row[0] for row in _marks(net, device)[:5]] == [20, 20, 1, 40, 20]


def test_entries_of_another_area_prove_nothing(net: World) -> None:
    """Auch nicht über einen gelesenen Switch dazwischen"""
    device, ports, up = floor(net)
    middle, between = third(net, [port("1", 1), port("SFP 1", 1)])
    read(net, "9901", FLOOR)
    sync(net)
    area = NetArea(name="Anderer Bereich")
    net.db.add(area)
    net.db.flush()
    others = RackDevice.name.in_(["SW-2", "SW-3"])
    net.db.execute(update(RackDevice).where(others).values(area_id=area.id))
    net.db.commit()
    cable(net, ports[2], between[0])
    cable(net, between[4], up[4])
    try:
        seen = detail(net, device)["uplink"]
        assert (seen["state"], seen["reason"], seen["ways"]) == ("unklar", "bereich", [])
        assert detail(net, middle)["uplink"]["state"] == "vlan1"
    finally:
        net.db.execute(update(RackDevice).values(area_id=None))
        net.db.execute(delete(NetArea))
        net.db.commit()
    assert detail(net, device)["uplink"]["state"] == "vlan1"


@pytest.mark.parametrize("auto", [True, False])
def test_a_switch_below_does_not_prove_the_old_vlan(net: World, auto: bool) -> None:
    device, ports, up = floor(net)
    key = cable(net, ports[4], up[4])
    rows = [port("1", 1), port("2", 1)]
    below, others = third(net, rows)
    read(net, "9901", FLOOR)
    sync(net)
    cable(net, ports[2], others[0])
    if auto:
        convert(net, below)
    else:
        work = next(row for row in net.send("get", VLANS)["vlans"] if row["number"] == 20)
        _set(net, below, others[:2], untagged=work["id"])
    assert _marks(net, below)[0][0] == 20
    read(net, "9903", rows, ago=timedelta(hours=30))
    net.send("delete", f"/kabel/{key}")
    assert detail(net, device)["uplink"]["state"] == "unklar"


def test_a_person_confirms_the_vlan(net: World) -> None:
    """Danach ist es eine Angabe wie jede andere und nicht mehr „unklar“"""
    device, ports, up = floor(net)
    key = cable(net, ports[4], up[4])
    read(net, "9901", PART)
    sync(net)
    convert(net, device)
    net.send("delete", f"/kabel/{key}")
    assert detail(net, device)["uplink"]["state"] == "unklar"
    body = {"port_ids": [ports[0], ports[4]], "mode": "fest", "reason": ""}
    net.send("put", f"{CHECK}/geraete/{device}/herkunft", body)
    vlans = {row["number"]: row["id"] for row in net.send("get", VLANS)["vlans"]}
    _set(net, device, [ports[0]], untagged=vlans[20])
    _set(net, device, [ports[4]], untagged=vlans[20], tagged=[vlans[30]])
    seen = detail(net, device)
    assert seen["uplink"] is None
    assert [row["port"] for row in seen["deviations"]] == ["1", "SFP 1"]


def test_a_number_gets_its_vlan_without_a_way(net: World) -> None:
    device, ports, up = floor(net)
    key = cable(net, ports[4], up[4])
    read(net, "9901", PART)
    sync(net)
    convert(net, device)
    net.send("delete", f"/kabel/{key}")
    work = next(row for row in net.send("get", VLANS)["vlans"] if row["number"] == 20)
    net.send("delete", f"{VLANS}/{work['id']}")
    assert _marks(net, device)[0][0] is None
    _vlan(net, 20)
    sync(net)
    assert _marks(net, device)[0][0] == 20 and _marks(net, device)[4] == (20, [30], False)


def test_the_vlan_behind_is_not_tagged_too(net: World) -> None:
    device, ports, up = floor(net)
    cable(net, ports[4], up[4])
    read(net, "9901", [*FLOOR[:4], port("SFP 1", 1, "20,30")])
    sync(net)
    vlans = {row["number"]: row["id"] for row in net.send("get", VLANS)["vlans"]}
    _set(net, device, [ports[4]], untagged=vlans[20], tagged=[vlans[30]])
    assert detail(net, device)["deviations"] == []


def test_who_sees_it(net: World) -> None:
    device, ports, up = floor(net)
    cable(net, ports[4], up[4])
    net.login(READER)
    net.send("get", UPLINKS, None, 403)
    net.login(ALL)
    assert net.db.get(RackDevice, device) is not None
    body: Any = {"switches": [{"id": device, "value": "alt"}]}
    net.send("post", PLAN, body, 409)
