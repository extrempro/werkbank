"""HA-Verbund im Netzplan: erkennen, ein oder zwei Räume, Failover, Ausfall."""

from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import delete, select, update

from tests.test_rack_port_vlans import _switch
from tests.test_racks import READER, World
from tests.test_racks import world as world
from tests.test_topology import net as net
from tests.test_topology import plan, plug, seen, tells, unit
from tests.test_topology_tunnels import HQ, SITE, TUNNEL, fortigate, tunnel, wall
from tests.test_vlan_check import ALL, host, port, read, sync
from tests.xlsx_util import sheet_rows
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.fortigate.models import FgDevice
from werkbank.modules.racks.clusters import MEMBERS_MAX, clusters_of, members_of
from werkbank.modules.racks.models import RackDevice, RackPort, RackStack
from werkbank.modules.racks.topology import UnitOut
from werkbank.modules.racks.topology_api import LOST_MAX, _lost
from werkbank.modules.racks.topology_graph import FIREWALL, build

SWITCH = "switch"


def runtime(active: str = "HA-1", name: str = "") -> dict[str, Any]:
    peers = [
        {"serial": serial, "hostname": f"fw-{serial[-1]}", "primary": serial == active}
        for serial in ("HA-1", "HA-2")
    ]
    return {"serial": active, "hostname": name or f"fw-{active[-1]}", "ha_peers": peers}


def failover(world: World, gate: int, active: str) -> None:
    where = FgDevice.id == gate
    world.db.execute(update(FgDevice).where(where).values(runtime=runtime(active)))
    world.db.commit()


# --- ohne Datenbank -------------------------------------------------------------------------


def test_several_devices_fail_at_once() -> None:
    """Zwei Firewalls an zwei Verteilern, 5 hängt nur an der zweiten"""
    kinds = {1: FIREWALL, 2: FIREWALL, 3: SWITCH, 4: SWITCH, 5: SWITCH}
    graph = build(kinds, {(1, 3), (2, 3), (3, 4), (2, 5)})
    assert graph.lost(1) == set() and graph.lost(2) == {5}
    assert graph.lost_with({1, 2}) == {3, 4, 5} and graph.lost_with({2, 3}) == {4, 5}


def test_members_come_from_the_serials() -> None:
    peers = [{"serial": "b", "hostname": "zwei", "primary": True}, {"serial": "A"}, None, {}]
    found = members_of(" a", "eins", peers)
    # Antwortet das wartende Mitglied selbst, zählt trotzdem, wer aktiv ist
    assert found.serials == ["A", "B"] and found.active == "B"
    assert found.hosts == {"A": "eins", "B": "zwei"}
    assert members_of("a", "", [{"serial": "b"}]).active == "A"
    assert members_of(None, None, "kaputt").serials == []
    many = members_of("a", "", [{"serial": f"S{i}"} for i in range(20_000)])
    assert len(many.serials) == MEMBERS_MAX + 1


def test_only_clear_clusters() -> None:
    serials = {"A": 7, "B": 3, "C": 5}
    two = members_of("a", "", [{"serial": "b"}])
    (row,) = clusters_of([two, two], serials, {7: 1, 3: 1, 5: 1}).rows
    assert (row.units, row.active, row.together, row.anchor) == ((3, 7), 7, True, 3)
    # Ein Gerät gehört nicht zu zwei Verbünden
    other = members_of("c", "", [{"serial": "b"}])
    assert len(clusters_of([two, other], serials, {}).rows) == 1
    # Ohne Raum weiß niemand, ob sie beieinander stehen
    assert not clusters_of([two], serials, {7: None, 3: None}).rows[0].together
    assert not clusters_of([two], serials, {7: 1, 3: 2}).rows[0].together
    assert clusters_of([members_of("a", "", [{"serial": "z"}])], serials, {}).rows == []


def test_long_lists_fit_into_a_cell() -> None:
    row = UnitOut.model_construct(ha=None, lost=list(range(LOST_MAX + 5)))
    text = _lost(row, dict.fromkeys(range(LOST_MAX + 5), "x" * 200)) or ""
    assert text.endswith(", + 5 weitere") and len(text) < 32_767


# --- mit Datenbank --------------------------------------------------------------------------


@pytest.fixture
def pair(net: World) -> Iterator[dict[str, Any]]:
    """Zwei Firewalls an SW-1, dahinter SW-2; SW-3 nur an der zweiten"""
    out: dict[str, Any] = {name: _switch(net, name, i)[1] for i, name in enumerate(SWITCHES, 1)}
    for place, name in ((10, "fw-1"), (12, "fw-2")):
        device = wall(net, name, place, f"HA-{name[-1]}")
        groups = net.send("get", f"/geraete/{device}")["ports"]
        out[name], out[f"{name}-id"] = [p["id"] for g in groups for p in g["ports"]], device
    plug(net, out["fw-1"][0], out["SW-1"][0])
    plug(net, out["fw-2"][0], out["SW-1"][1])
    plug(net, out["SW-1"][2], out["SW-2"][0])
    plug(net, out["fw-2"][1], out["SW-3"][0])
    out["gate"] = fortigate(net, "fw-1", runtime(), HQ, tunnel("aussen", SITE), tunnel("dyn"))
    yield out
    net.db.rollback()
    net.db.execute(delete(FgDevice))
    net.db.commit()


SWITCHES = ("SW-1", "SW-2", "SW-3")


def names(data: dict[str, Any], ids: list[int]) -> list[str]:
    known = {row["id"]: row["name"] for row in data["units"]}
    return sorted(known[key] for key in ids)


@pytest.mark.db
def test_one_room_is_one_device(net: World, pair: dict[str, Any]) -> None:
    data = plan(net)
    assert len(data["units"]) == 4
    both = unit(data, "fw-1 / fw-2")
    ha = both["ha"]
    assert both["id"] == ha["unit_id"] == pair["fw-1-id"] and both["depth"] == 0
    first, second = ha["members"]
    assert (first["name"], first["active"], first["lost"]) == ("fw-1", True, [])
    # Nur an einem Mitglied: Das ist die Schwachstelle
    assert (second["active"], names(data, second["lost"])) == (False, ["SW-3"])
    assert names(data, both["lost"]) == names(data, ha["lost"]) == list(SWITCHES)
    # Eine Verbindung, und es steht dabei, an welchem Mitglied sie steckt
    ends = {row["b"]: [p["a"] for p in row["plugs"]] for row in data["links"]}
    assert len(data["links"]) == 3
    one, two = ends[unit(data, "SW-1")["id"]]
    assert one.endswith(" (fw-1)") and two.endswith(" (fw-2)")
    # Der ganze Raum: Hier steht alles
    assert [row["lost"] for row in data["rooms"]] == [[]]


@pytest.mark.db
def test_a_failover_changes_nothing_but_the_mark(net: World, pair: dict[str, Any]) -> None:
    wall(net, "aussen", 14, "S-1")
    fortigate(net, "aussen", {"serial": "S-1"}, SITE, tunnel("hq", HQ))
    before = plan(net)
    assert len(before["tunnels"]) == 1
    assert unit(before, "fw-1 / fw-2")["tunnels"] == 2
    failover(net, pair["gate"], "HA-2")
    after = plan(net)
    marks = [row["active"] for row in unit(after, "fw-1 / fw-2")["ha"]["members"]]
    assert marks == [False, True]
    for row in unit(before, "fw-1 / fw-2"), unit(after, "fw-1 / fw-2"):
        for member in row["ha"]["members"]:
            member["active"] = False
    assert after == before


@pytest.mark.db
def test_two_rooms_stay_two_devices(net: World, pair: dict[str, Any]) -> None:
    far = net.rack("B1", "Verteiler")
    net.db.execute(
        update(RackDevice).where(RackDevice.id == pair["fw-2-id"]).values(rack_id=far, unit=1)
    )
    net.db.commit()
    data = plan(net)
    one, two = unit(data, "fw-1"), unit(data, "fw-2")
    assert one["ha"] == two["ha"] and one["ha"]["unit_id"] == one["id"]
    assert [row["unit_id"] for row in one["ha"]["members"]] == [one["id"], two["id"]]
    assert (one["lost"], names(data, two["lost"])) == ([], ["SW-3"])
    assert names(data, one["ha"]["lost"]) == list(SWITCHES)
    # Beide zählen dieselben Tunnel
    assert one["tunnels"] == two["tunnels"] == 2
    lost = {row["id"]: names(data, row["lost"]) for row in data["rooms"]}
    assert lost == {net.rooms["Server"]: [], net.rooms["Verteiler"]: ["SW-3"]}


@pytest.mark.db
def test_a_member_without_cables_is_said(net: World, pair: dict[str, Any]) -> None:
    for name in ("SW-1", "SW-3"):
        index = 1 if name == "SW-1" else 0
        cable = net.db.get_one(RackPort, pair[name][index]).cable_id
        net.send("delete", f"/kabel/{cable}")
    data = plan(net)
    ha = unit(data, "fw-1 / fw-2")["ha"]
    assert [row["linked"] for row in ha["members"]] == [True, False]
    assert names(data, ha["members"][0]["lost"]) == ["SW-1", "SW-2"]


@pytest.mark.db
def test_the_entry_may_be_named_like_a_member(net: World, pair: dict[str, Any]) -> None:
    """Der Eintrag im IT-Monitoring heißt „fw-1“: Nach einem Failover meint das weiter Mitglied 1"""
    host(net, "9901", "host-1", "SN-1")
    net.db.execute(update(RackDevice).where(RackDevice.name == "SW-3").values(serial="SN-1"))
    net.db.commit()
    read(net, "9901", [port("1/1/1", 1)])
    sync(net)
    tells(net, ("9901", "02:00:00:00:00:01", [seen("1/1/3", "fw-1", far="2", caps=["router"])]))
    for active in ("HA-1", "HA-2"):
        failover(net, pair["gate"], active)
        data = plan(net)
        assert not [row for row in data["issues"] if row["kind"] == "unbekannt"]
        assert unit(data, "fw-1 / fw-2")["ha"]["members"][1]["lost"] == []


@pytest.mark.db
def test_who_sees_and_assigns(net: World, pair: dict[str, Any]) -> None:
    other = wall(net, "aussen", 14, "S-1")
    fortigate(net, "aussen", {"serial": "S-1"}, SITE, tunnel("hq", "192.0.2.77"))
    row = next(r for r in net.send("get", TUNNEL) if r["name"] == "hq")
    body = {"gate_id": row["gate_id"], "tunnel": "hq", "state": "zugeordnet"}
    # Gewählt ist ein Mitglied, gemeint der Verbund
    net.send("put", TUNNEL, {**body, "peer_id": pair["fw-2-id"]})
    row = next(r for r in net.send("get", TUNNEL) if r["name"] == "hq")
    assert (row["peer_id"], row["peer"]) == (pair["fw-1-id"], "fw-1 / fw-2")
    assert all(pair["fw-2-id"] not in (link["a"], link["b"]) for link in plan(net)["tunnels"])
    # Das andere Mitglied ist keine Gegenseite
    own = {"gate_id": pair["gate"], "tunnel": "dyn", "state": "zugeordnet"}
    net.send("put", TUNNEL, {**own, "peer_id": pair["fw-2-id"]}, 422)
    net.send("put", TUNNEL, {**own, "peer_id": other})
    # Ohne Leserecht für die FortiGates: der Verbund ja, das aktive Mitglied nicht
    net.login([role for role in ALL if not role.startswith("FortiGate")], "ohne-fortigate")
    both = unit(plan(net), "fw-1 / fw-2")
    assert len(both["ha"]["members"]) == 2 and both["tunnels"] == 0
    assert not any(member["active"] for member in both["ha"]["members"])


@pytest.mark.db
def test_foreign_member_cannot_be_moved(net: World, pair: dict[str, Any]) -> None:
    a, b = net.areas()
    net.db.execute(update(RackDevice).values(area_id=b))
    net.db.execute(update(RackDevice).where(RackDevice.id == pair["fw-2-id"]).values(area_id=a))
    net.db.commit()
    net.login([*READER, "FortiGate.Reader"], "rack-a")
    # Verschiedene Bereiche bleiben zwei Geräte, auch im selben Raum
    data = plan(net)
    one, two = unit(data, "fw-1"), unit(data, "fw-2")
    assert one["ha"] == two["ha"] and one["ha"]["name"] == "fw-1 / fw-2"
    assert (one["can_move"], two["can_move"]) == (False, True)
    net.send("put", "/topologie/lage", {"id": one["id"], "x": 6, "y": 6}, 403)
    # Alle Mitglieder pflegen, sonst keine Zuordnung
    assert not any(row["can_edit"] for row in net.send("get", TUNNEL))


@pytest.mark.db
def test_same_serial_twice_is_no_cluster(net: World, pair: dict[str, Any]) -> None:
    wall(net, "fw-x", 14, "HA-2")
    data = plan(net)
    assert all(row["ha"] is None for row in data["units"])
    assert net.db.scalar(select(FgDevice.id)) == pair["gate"]


@pytest.mark.db
@pytest.mark.parametrize("apart", [False, True])
def test_second_entry_that_names_only_itself(net: World, pair: dict[str, Any], apart: bool) -> None:
    """Auch dessen Tunnel gehören dem Verbund, und zuordnen darf nur, wer beide pflegt"""
    if apart:
        far = net.rack("B1", "Verteiler")
        where = RackDevice.id == pair["fw-2-id"]
        net.db.execute(update(RackDevice).where(where).values(rack_id=far, unit=1))
        net.db.commit()
    other = wall(net, "aussen", 14, "S-1")
    fortigate(net, "aussen", {"serial": "S-1"}, SITE)
    alone = {"serial": "HA-2", "hostname": "fw-2", "ha_peers": []}
    fortigate(net, "fw-2", alone, "192.0.2.99", tunnel("zwei", SITE))
    data = plan(net)
    (link,) = data["tunnels"]
    assert {link["a"], link["b"]} == {pair["fw-1-id"], other}
    assert unit(data, "fw-1" if apart else "fw-1 / fw-2")["tunnels"] == 3
    assert sheet_rows(net.send("post", "/topologie/export", {}))
    a, b = net.areas()
    net.db.execute(update(RackDevice).values(area_id=b))
    net.db.execute(update(RackDevice).where(RackDevice.id == pair["fw-2-id"]).values(area_id=a))
    net.db.commit()
    net.login([*READER, "FortiGate.Reader"], "rack-a")
    assert not any(row["can_edit"] for row in net.send("get", TUNNEL))


@pytest.mark.db
def test_old_data_is_said(net: World, pair: dict[str, Any]) -> None:
    ha = unit(plan(net), "fw-1 / fw-2")["ha"]
    assert (ha["old"], ha["uneven"]) == (False, True)
    for change in ({"runtime_at": now_utc() - timedelta(days=2)}, {"enabled": False}):
        net.db.execute(update(FgDevice).values({"runtime_at": now_utc(), "enabled": True}))
        net.db.execute(update(FgDevice).values(change))
        net.db.commit()
        ha = unit(plan(net), "fw-1 / fw-2")["ha"]
        assert ha["old"] and not any(member["active"] for member in ha["members"])
        assert (ha["read_at"] is None) == ("enabled" in change)


@pytest.mark.db
def test_the_cable_between_members_leads_nowhere(net: World, pair: dict[str, Any]) -> None:
    """Steckt am zweiten nur das HA-Kabel, ist für ihn kein Weg bekannt"""
    for name, index in (("SW-1", 1), ("SW-3", 0)):
        net.send("delete", f"/kabel/{net.db.get_one(RackPort, pair[name][index]).cable_id}")
    plug(net, pair["fw-1"][1], pair["fw-2"][0])
    ha = unit(plan(net), "fw-1 / fw-2")["ha"]
    assert [row["linked"] for row in ha["members"]] == [True, False] and not ha["uneven"]


@pytest.mark.db
def test_a_stack_fails_with_each_of_its_rooms(net: World, pair: dict[str, Any]) -> None:
    """SW-1 steckt an den Firewalls und steht im anderen Raum, der Master ohne Kabel hier"""
    far = net.rack("B1", "Verteiler")
    _switch(net, "SW-M", 8)
    stack = RackStack(name="Stack")
    net.db.add(stack)
    net.db.flush()
    for name, values in (
        ("SW-M", {"stack_no": 1, "stack_master": True}),
        ("SW-1", {"stack_no": 2, "rack_id": far, "unit": 1}),
    ):
        where = RackDevice.name == name
        net.db.execute(update(RackDevice).where(where).values(stack_id=stack.id, **values))
    net.db.commit()
    data = plan(net)
    rooms = {row["id"]: row for row in data["rooms"]}
    there = rooms[net.rooms["Verteiler"]]
    assert names(data, there["lost"]) == ["SW-2"] and there["parts"] == [-stack.id]
    assert rooms[net.rooms["Server"]]["parts"] == [-stack.id]
    net.db.execute(update(RackDevice).values(stack_id=None, stack_no=None, stack_master=False))
    net.db.commit()


@pytest.mark.db
def test_export(net: World, pair: dict[str, Any]) -> None:
    rows = sheet_rows(net.send("post", "/topologie/export", {}))
    row = next(r for r in rows if r[0] == "fw-1 / fw-2")
    assert row[1] == "HA-Verbund, 2 Firewalls"
    assert "nur fw-2: SW-3; ganzer Verbund: SW-1, SW-2, SW-3" in row


@pytest.mark.db
def test_the_list_knows_the_cluster(net: World, pair: dict[str, Any]) -> None:
    """Liste, Seite des Geräts und Excel erkennen den Cluster wie der Netzplan"""
    ids = sorted((pair["fw-1-id"], pair["fw-2-id"]))
    rows = {row["id"]: row["cluster"] for row in net.send("get", "/geraete")["devices"]}
    name = "fw-1 / fw-2"
    assert [rows.pop(key) for key in ids] == [
        {"id": ids[0], "name": name, "number": number, "count": 2} for number in (1, 2)
    ]
    assert set(rows.values()) == {None}
    # Ein Failover ändert daran nichts
    failover(net, pair["gate"], "HA-2")
    found = net.send("get", f"/geraete/{ids[1]}")["cluster"]
    assert found["name"] == name and [node["device_id"] for node in found["nodes"]] == ids
    # Meldet die FortiGate keine Mitglieder mehr, sind es einzelne Geräte
    net.db.execute(delete(FgDevice))
    net.db.commit()
    assert net.send("get", f"/geraete/{ids[0]}")["cluster"] is None
