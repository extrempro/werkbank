"""Am Netzplan entscheiden: Punkte zu klären, Kabel aus dem Gelesenen, gemeinsame Anordnung."""

from typing import Any

import pytest
from sqlalchemy import select

from tests.test_racks import READER, World
from tests.test_racks import world as world
from tests.test_topology import lines, mac, plan, plug, seen, tells, three, unit
from tests.test_topology import net as net
from tests.test_vlan_check import ALL
from werkbank.core.models import AuditLog
from werkbank.modules.racks.models import RackCable

POINT = "/topologie/klaeren"
OFFERS = "/topologie/kabel"
PLACE = "/topologie/lage"


def issue(world: World) -> dict[str, Any]:
    (found,) = plan(world)["issues"]
    return dict(found)


def decide(world: World, key: str, action: str, code: int = 200, **more: Any) -> Any:
    """Wie die Oberfläche: mit dem, was gerade zu sehen ist"""
    shown = next((row for row in plan(world)["issues"] if row["key"] == key), None)
    if shown and action == "uebernehmen":
        more = {"cable": world.send("get", f"{POINT}/{key}")["cable"], **more}
    more = {"read_at": shown and shown["read_at"], **more}
    return world.send("post", f"{POINT}/{key}", {"action": action, **more}, code)


def moved(world: World) -> dict[str, list[int]]:
    """Laut Kabel steckt die Firewall an 1/1/3, gemeldet wird dort SW-2"""
    ports = three(world)
    plug(world, ports["SW-1"][2], ports["FW-1"][0])
    report = [seen("1/1/3", "", mac(2), "1/1/2")]
    tells(world, ("9901", mac(1), report), ("9902", mac(2), []))
    return ports


@pytest.mark.db
def test_take_what_the_switch_says(net: World) -> None:
    moved(net)
    found = issue(net)
    assert found["kind"] == "anders" and found["can_edit"] and found["kept"] is None
    detail = net.send("get", f"{POINT}/{found['key']}")
    assert detail["can_take"] and detail["removes"] == ["FW-1, Anschluss 1 und SW-1, Anschluss 3"]
    assert detail["cable"] == "SW-1, Anschluss 3 und SW-2, Anschluss 2"
    # Was getrennt wird, muss die Person gesehen haben
    decide(net, found["key"], "uebernehmen", 409)
    decide(net, found["key"], "uebernehmen", removes=detail["removes"])
    data = plan(net)
    assert data["issues"] == [] and [line[:3] for line in lines(data)] == [
        ("SW-1", "SW-2", "beide")
    ]
    history = net.send("get", f"/geraete/{unit(data, 'FW-1')['device_id']}/verlauf")
    assert history[0]["changes"][0]["nachher"] == ""
    decide(net, found["key"], "uebernehmen", 404, removes=detail["removes"])
    actions = set(net.db.scalars(select(AuditLog.action).where(AuditLog.module == "racks")))
    assert {"rack_kabel.uebernommen", "netzplan.uebernommen"} <= actions


@pytest.mark.db
def test_a_way_through_a_patch_panel_stays(net: World) -> None:
    ports = three(net)
    panel = net.device("PF-1", "patchfeld", place={"rack_id": net.rooms["Rack"], "unit": 30})
    groups = net.send("get", f"/geraete/{panel}")["ports"]
    front = next(group for group in groups if group["kind"] == "kupfer")["ports"]
    plug(net, ports["SW-1"][2], front[0]["id"])
    tells(net, ("9901", mac(1), [seen("1/1/3", "", mac(2), "1/1/2")]), ("9902", mac(2), []))
    # Der Weg endet am Patchfeld: Eingetragen ist damit nichts anderes, der Anschluss aber belegt
    cables = set(net.db.scalars(select(RackCable.id)))
    for offer in net.send("get", OFFERS):
        assert offer["state"] == "nicht" and "steckt schon" in offer["problem"]
    for found in plan(net)["issues"]:
        detail = net.send("get", f"{POINT}/{found['key']}")
        assert not detail["can_take"] and "Patchfeld" in detail["problem"]
        decide(net, found["key"], "uebernehmen", 409)
    net.db.expire_all()
    assert set(net.db.scalars(select(RackCable.id))) == cables


@pytest.mark.db
def test_leave_it_and_open_again(net: World) -> None:
    moved(net)
    key = issue(net)["key"]
    decide(net, key, "lassen", 422)
    decide(net, key, "oeffnen", 409)
    decide(net, key, "lassen", reason="Umbau läuft")
    found = issue(net)
    assert found["key"] == key and found["kept"]["reason"] == "Umbau läuft"
    decide(net, key, "lassen", 409, reason="noch mal")
    history = net.send("get", f"{POINT}/{key}")["history"]
    assert [(row["action"], row["reason"]) for row in history] == [("gelassen", "Umbau läuft")]
    decide(net, key, "oeffnen")
    assert issue(net)["kept"] is None
    decide(net, key, "lassen", reason="doch")
    # Meldet der Switch dort jemand anderen, ist es ein neuer Punkt
    tells(net, ("9901", mac(1), [seen("1/1/3", "fremd-1", mac(77))]), ("9902", mac(2), []))
    assert all(row["kept"] is None for row in plan(net)["issues"])


@pytest.mark.db
def test_unknown_devices_and_who_sees_them(net: World) -> None:
    three(net)
    same = [seen("1/1/1", "fremd-1", mac(98)), seen("1/1/1", "fremd-2", mac(99))]
    tells(net, ("9901", mac(1), same))
    first, second = plan(net)["issues"]
    detail = net.send("get", f"{POINT}/{first['key']}")
    assert not detail["can_take"] and detail["problem"] == "" and detail["ends"] == []
    decide(net, first["key"], "uebernehmen", 409)
    decide(net, first["key"], "lassen", reason="gehört dem Anbieter")
    # Ohne Recht im IT-Monitoring: beide da, einzeln, ohne Namen, auch im Verlauf
    net.login(READER, "rack-lesend")
    rows = plan(net)["issues"]
    assert len({row["key"] for row in rows}) == 2 and {row["found"] for row in rows} == {""}
    assert [row["kept"] is None for row in rows] == [False, True]
    history = net.send("get", f"{POINT}/{rows[0]['key']}")["history"]
    assert history[0]["found"] == "" and history[0]["reason"] == "gehört dem Anbieter"
    assert not rows[1]["can_edit"]
    decide(net, rows[1]["key"], "lassen", 403, reason="darf ich nicht")
    net.login(ALL)
    assert net.send("get", f"{POINT}/{second['key']}")["history"][0]["found"] == "fremd-1"


@pytest.mark.db
def test_one_sided_links_are_no_offer(net: World) -> None:
    three(net)
    tells(
        net,
        ("9901", mac(1), [seen("1/1/2", "sw-2", "", "1/1/1")]),
        ("9902", mac(2), []),
    )
    assert net.send("get", OFFERS) == []
    key = issue(net)["key"]
    decide(net, key, "uebernehmen")
    data = plan(net)
    assert data["issues"] == [] and lines(data)[0][2] == "beide"


@pytest.mark.db
def test_take_over_found_links(net: World) -> None:
    ports = three(net)
    report = [
        seen("1/1/1", "", mac(2), "1/1/1"),
        # Die Firewall meldet selbst nichts, ihren Anschluss nennt der Switch
        seen("1/1/2", "fw-1", far="port2"),
        seen("1/1/3", "fw-1"),
    ]
    tells(net, ("9901", mac(1), report), ("9902", mac(2), [seen("1/1/1", "", mac(1), "1/1/1")]))
    offers = {offer["state"]: offer for offer in net.send("get", OFFERS) if offer["state"] != "x"}
    assert set(offers) == {"geht", "nicht"} and "offen" in offers["nicht"]["problem"]
    good = [offer for offer in net.send("get", OFFERS) if offer["state"] == "geht"]
    pairs = [[offer["a_link"]["port_id"], offer["b_link"]["port_id"]] for offer in good]
    assert {frozenset(pair) for pair in pairs} == {
        frozenset({ports["SW-1"][0], ports["SW-2"][0]}),
        frozenset({ports["SW-1"][1], ports["FW-1"][1]}),
    }
    # Was kein Switch meldet, lässt sich hier nicht eintragen
    made_up = [ports["SW-1"][3], ports["SW-2"][3]]
    net.send("post", OFFERS, {"pairs": [made_up]}, 409)
    result = net.send("post", OFFERS, {"pairs": [*pairs, made_up]})
    assert result["affected"] == 2 and result["skipped"] == 1
    assert sorted(plug_["status"] for link in plan(net)["links"] for plug_ in link["plugs"]) == [
        "beide",
        "beide",
        "gelesen",
    ]
    net.send("post", OFFERS, {"pairs": pairs}, 409)


@pytest.mark.db
def test_no_cable_leaves_the_room(net: World) -> None:
    three(net)
    other = net.rack("B1", next(room for room in net.rooms if room not in ("Server", "Rack")))
    place = {"rack_id": other, "unit": 1, "side": "vorn"}
    device = unit(plan(net), "SW-2")["device_id"]
    net.send("put", f"/geraete/{device}/platz", {"place": place})
    tells(net, ("9901", mac(1), [seen("1/1/1", "sw-2", far="1/1/1")]))
    (offer,) = net.send("get", OFFERS)
    assert offer["state"] == "raum" and len(offer["rooms"]) == 2
    assert "Patchfelder" in offer["problem"]
    pair = [offer["a_link"]["port_id"], offer["b_link"]["port_id"]]
    net.send("post", OFFERS, {"pairs": [pair]}, 409)


@pytest.mark.db
def test_one_order_for_everyone(net: World) -> None:
    three(net)
    unit_id = unit(plan(net), "SW-1")["id"]
    assert (unit(plan(net), "SW-1")["x"], unit(plan(net), "SW-1")["can_move"]) == (0, True)
    net.send("put", PLACE, {"id": unit_id, "x": 60, "y": -30})
    net.send("put", PLACE, {"id": unit_id, "x": 66, "y": -36})
    net.send("put", PLACE, {"id": unit_id, "x": 20_001, "y": 0}, 422)
    net.send("put", PLACE, {"id": 2_000_000_000, "x": 1, "y": 0}, 404)
    net.login(READER, "rack-lesend")
    row = unit(plan(net), "SW-1")
    assert (row["x"], row["y"], row["can_move"]) == (66, -36, False)
    assert not plan(net)["can_edit"]
    net.send("put", PLACE, {"id": unit_id, "x": 0, "y": 0}, 403)
    net.send("post", f"{PLACE}/automatisch", {}, 403)
    net.send("get", OFFERS, code=403)
    net.login(ALL)
    assert net.send("post", f"{PLACE}/automatisch", {})["count"] == 1
    assert unit(plan(net), "SW-1")["x"] == 0


@pytest.mark.db
def test_only_what_was_shown_counts(net: World) -> None:
    three(net)
    silent: tuple[str, str, list[Any]] = ("9902", mac(2), [])
    tells(net, ("9901", mac(1), [seen("1/1/2", "sw-2", "", "1/1/1")]), silent)
    found = issue(net)
    shown = net.send("get", f"{POINT}/{found['key']}")["cable"]
    assert shown.endswith("SW-2, Anschluss 1")
    # Neue Meldung, derselbe Punkt, anderer Anschluss gegenüber
    tells(net, ("9901", mac(1), [seen("1/1/2", "sw-2", "", "1/1/4")]), silent)
    assert issue(net)["key"] == found["key"]
    decide(net, found["key"], "uebernehmen", 409, cable=shown)
    decide(net, found["key"], "uebernehmen")


@pytest.mark.db
def test_nameless_points_need_the_same_reading(net: World) -> None:
    three(net)
    tells(net, ("9901", mac(1), [seen("1/1/1", "fremd-1", mac(98))]))
    net.login([role for role in ALL if "Monitoring" not in role and "Zabbix" not in role], "r")
    found = issue(net)
    assert found["found"] == "" and found["can_edit"]
    old = "2026-01-01T00:00:00Z"
    decide(net, found["key"], "lassen", 409, reason="ohne Namen", read_at=old)
    decide(net, found["key"], "lassen", reason="ohne Namen")
