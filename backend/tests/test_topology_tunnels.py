"""VPN-Tunnel im Netzplan: Gegenseite aus der Konfiguration, von Hand, Rechte."""

import time
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import pytest
from sqlalchemy import delete, func, select, update

from tests.test_racks import PREFIX, READER, World
from tests.test_racks import world as world
from tests.test_topology import net as net
from tests.test_topology import plan, unit
from tests.test_vlan_check import ALL
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgSnapshot
from werkbank.modules.racks.models import RackDevice
from werkbank.modules.racks.neighbor_models import RackTunnelWay
from werkbank.modules.racks.tunnels import ANY, Gate, Tunnels, match, way_to

TUNNEL = "/topologie/tunnel"
HQ, SITE = "198.51.100.1", "198.51.100.2"


def tunnel(name: str, remote: str = "", interface: str = "wan1") -> dict[str, Any]:
    return {"name": name, "interface": interface, "remote_gw": remote}


def gate(number: int, address: str, *tunnels: dict[str, Any]) -> Gate:
    return Gate(number, f"fg-{number}", [number], [("wan1", address)], list(tunnels))


def found(*gates: Gate) -> list[tuple[str, int | None]]:
    return [(row.name, row.unit) for row in match(list(gates))]


def test_address_of_another_gate() -> None:
    one, two = gate(1, HQ, tunnel("aussen", SITE)), gate(2, SITE, tunnel("hq", HQ))
    assert found(one, two) == [("aussen", 2), ("hq", 1)]


def test_dial_in_only_when_it_is_clear() -> None:
    two = gate(2, SITE, tunnel("hq", HQ))
    assert found(gate(1, HQ, tunnel("einwahl")), two) == [("einwahl", 2), ("hq", 1)]
    # Zwei Einwahl-Tunnel oder zwei, die sich einwählen: offen
    assert found(gate(1, HQ, tunnel("a"), tunnel("b", ANY[1])), two)[:2] == [
        ("a", None),
        ("b", None),
    ]
    three = gate(3, "198.51.100.3", tunnel("hq", HQ))
    assert found(gate(1, HQ, tunnel("einwahl")), two, three)[0] == ("einwahl", None)
    # Ein anderes Interface gehört nicht dazu
    assert found(gate(1, HQ, tunnel("einwahl", interface="wan2")), two)[0] == ("einwahl", None)


def test_same_address_twice_or_own() -> None:
    twice = gate(3, SITE)
    assert found(gate(1, HQ, tunnel("x", SITE)), gate(2, SITE), twice) == [("x", None)]
    assert found(gate(1, HQ, tunnel("x", HQ))) == [("x", None)]


def test_many_dial_in_tunnels_stay_cheap() -> None:
    many = gate(1, HQ, *(tunnel(f"t{i}", interface=f"p{i}") for i in range(20_000)))
    # Rechenzeit dieses Threads statt Uhrzeit: Wartezeiten des Rechners zählen nicht mit
    started = time.thread_time()
    assert not any(unit for _, unit in found(many, gate(2, SITE)))
    assert time.thread_time() - started < 5


def test_address_tells_the_way() -> None:
    assert {way_to(ip) for ip in ("10.1.2.3", "172.31.0.1", "192.168.1.1", "100.64.0.1")} == {
        "eigen"
    }
    assert {way_to(ip) for ip in (HQ, "172.32.0.1", "100.128.0.1")} == {"internet"}
    assert {way_to(text) for text in (*ANY, "kaputt", "10.0.0.0/8")} == {""}


def two_ways(*tunnels: dict[str, Any]) -> Gate:
    """Außenstandort mit Internet an wan1 und eigener Leitung an wan2"""
    own = [("wan1", SITE), ("wan2", "10.0.0.2")]
    return Gate(2, "fg-2", [2], own, list(tunnels))


def test_two_ways_to_the_same_site() -> None:
    hq = Gate(
        1,
        "fg-1",
        [1],
        [("wan1", HQ), ("wan2", "10.0.0.1")],
        [tunnel("inet"), tunnel("metro", interface="wan2")],
        {"wan2": "Metro"},
    )
    site = two_ways(tunnel("hq-inet", HQ), tunnel("hq-metro", "10.0.0.1", "wan2"))
    rows = match([hq, site])
    # Auch die Einwahl über das zweite Interface findet ihre Gegenseite
    assert [(row.name, row.unit, row.way) for row in rows] == [
        ("inet", 2, "internet"),
        ("metro", 2, "eigen"),
        ("hq-inet", 1, "internet"),
        ("hq-metro", 1, "eigen"),
    ]
    assert [row.partner.name if row.partner else "" for row in rows] == [
        "hq-inet",
        "hq-metro",
        "inet",
        "metro",
    ]
    links = Tunnels(rows).links()
    assert [(link.way, link.way_name, link.names_a, link.names_b) for link in links] == [
        ("eigen", "Metro", ["metro"], ["hq-metro"]),
        ("internet", "", ["inet"], ["hq-inet"]),
    ]


def test_alias_never_contradicts_the_way() -> None:
    hq = Gate(1, "fg-1", [1], [("wan2", "10.0.0.1")], [], {"wan2": "Internet Backup"})
    hq.tunnels.append(tunnel("metro", "10.0.0.2", "wan2"))
    (row, _) = match([hq, two_ways(tunnel("hq", "10.0.0.1", "wan2"))])
    assert (row.way, row.way_name) == ("eigen", "")


def test_unknown_way_joins_the_only_known_one() -> None:
    # Hinter einer privaten Adresse kann auch ein Router ins Internet stehen
    hq = Gate(1, "fg-1", [1], [("wan1", "10.0.0.1")], [tunnel("dyn")])
    (dyn, _) = rows = match([hq, two_ways(tunnel("hq", HQ))])
    assert dyn.way == ""
    for row, unit_id in zip(rows, (2, 1), strict=True):
        row.unit = unit_id
    (link,) = Tunnels(rows).links()
    assert link.way == "internet" and link.names_a == ["dyn"]


# --- mit Datenbank --------------------------------------------------------------------------


def wall(world: World, name: str, place: int, serial: str) -> int:
    ports = [{"kind": "kupfer", "count": 2}]
    model = {"name": f"{PREFIX}{name}", "kind": "firewall", "units": 1, "ports": ports}
    body = {"name": name, "new_model": model, "serial": serial}
    body["place"] = {"rack_id": world.rooms["Rack"], "unit": place}
    return int(world.send("post", "/geraete", body)["id"])


def fortigate(world: World, name: str, runtime: dict[str, Any], address: str, *own: Any) -> int:
    url = f"https://{name}.example.com"
    now = now_utc()
    row = FgDevice(name=name, url=url, token_encrypted="", runtime=runtime, runtime_at=now)
    world.db.add(row)
    world.db.flush()
    data = {"interfaces": [{"name": "wan1", "ip": f"{address}/24"}], "vpn_tunnels": list(own)}
    # Es zählt der jüngste Stand
    for age, content in enumerate(({"interfaces": [], "vpn_tunnels": [tunnel("alt")]}, data)):
        world.db.add(
            FgSnapshot(
                device_id=row.id,
                taken_at=now.replace(year=2025 + age),
                seen_at=now,
                digest=str(age),
                data=content,
            )
        )
    world.db.commit()
    return row.id


@pytest.fixture
def sites(net: World) -> Iterator[dict[str, int]]:
    out = {"FW-1": wall(net, "FW-1", 10, "FG-1"), "FW-2": wall(net, "FW-2", 12, "FG-2B")}
    out["hq"] = fortigate(
        net,
        "fg-hq",
        {"serial": "FG-1"},
        HQ,
        tunnel("aussen", SITE),
        tunnel("dyn", "192.0.2.77"),
        tunnel("weg", "198.51.100.9"),
    )
    # Bei HA steht im Rack nur das andere Mitglied
    peers = [{"serial": "FG-2A"}, {"serial": "FG-2B"}]
    out["site"] = fortigate(
        net, "fg-site", {"serial": "FG-2A", "ha_peers": peers}, SITE, tunnel("hq", HQ)
    )
    out["fehlt"] = fortigate(net, "fg-ohne-rack", {"serial": "FG-9"}, "198.51.100.9")
    yield out
    net.db.rollback()
    net.db.execute(delete(FgDevice))
    net.db.commit()


@pytest.mark.db
def test_tunnels_between_sites(net: World, sites: dict[str, int]) -> None:
    data = plan(net)
    one, two = sorted((unit(data, "FW-1")["id"], unit(data, "FW-2")["id"]))
    (link,) = data["tunnels"]
    assert (link["a"], link["b"]) == (one, two)
    assert {*link["names_a"], *link["names_b"]} == {"aussen", "hq"}
    # Kein Kabel, kein Weg nach oben
    assert data["links"] == [] and data["tunnels_open"] == 1
    rows = {row["name"]: row for row in net.send("get", TUNNEL)}
    assert {name: row["state"] for name, row in rows.items()} == {
        "aussen": "erkannt",
        "dyn": "offen",
        "hq": "erkannt",
        "weg": "fehlt",
    }
    assert rows["weg"]["peer"] == "fg-ohne-rack" and rows["dyn"]["remote"] == "192.0.2.77"


@pytest.mark.db
def test_choose_the_other_side(net: World, sites: dict[str, int]) -> None:
    two = unit(plan(net), "FW-2")["id"]
    base = {"gate_id": sites["hq"], "tunnel": "dyn"}
    net.send("put", TUNNEL, {**base, "state": "zugeordnet"}, 422)
    net.send("put", TUNNEL, {**base, "state": "fremd", "peer_id": two}, 422)
    own = unit(plan(net), "FW-1")["id"]
    net.send("put", TUNNEL, {**base, "state": "zugeordnet", "peer_id": own}, 422)
    net.send("put", TUNNEL, {**base, "tunnel": "nie", "state": "fremd"}, 404)
    net.send("put", TUNNEL, {**base, "state": "zugeordnet", "peer_id": two})
    data = plan(net)
    names = [*data["tunnels"][0]["names_a"], *data["tunnels"][0]["names_b"]]
    assert "dyn" in names and data["tunnels_open"] == 0
    (row,) = [row for row in net.send("get", TUNNEL) if row["name"] == "dyn"]
    assert (row["state"], row["peer"]) == ("zugeordnet", "FW-2") and row["by"]
    net.send("put", TUNNEL, {**base, "state": "fremd"})
    data = plan(net)
    assert "dyn" not in str(data["tunnels"]) and data["tunnels_open"] == 0
    net.send("put", TUNNEL, {**base, "state": "offen"})
    assert plan(net)["tunnels_open"] == 1
    entry = net.db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "netzplan.tunnel_zugeordnet")
        .order_by(AuditLog.id.desc())
    ).first()
    # Namen der Tunnel gehören nicht ins Protokoll
    assert entry is not None and "dyn" not in str(entry.details)
    # Was vorher galt, steht dabei; Aufheben ohne Zuordnung ist keine Änderung
    assert entry.details is not None
    assert entry.details["fortigate"] == sites["hq"] and entry.details["vorher"]["zuordnung"]
    net.send("put", TUNNEL, {**base, "state": "offen"})
    assert net.db.scalar(select(func.max(AuditLog.id))) == entry.id


@pytest.mark.db
def test_who_sees_and_changes_tunnels(net: World, sites: dict[str, int]) -> None:
    body = {"gate_id": sites["hq"], "tunnel": "dyn", "state": "fremd"}
    net.login([role for role in ALL if not role.startswith("FortiGate")], "ohne-fortigate")
    data = plan(net)
    assert data["tunnels"] == [] and data["tunnels_open"] == 0
    net.send("get", TUNNEL, code=403)
    net.send("put", TUNNEL, body, 403)
    net.login([*READER, "FortiGate.Reader"], "liest-nur")
    assert not any(row["can_edit"] for row in net.send("get", TUNNEL))
    net.send("put", TUNNEL, body, 403)


@pytest.mark.db
def test_only_the_reader_role_opens_tunnels(net: World, sites: dict[str, int]) -> None:
    net.login([*READER, "FortiGate.Editor"], "nur-editor")
    assert plan(net)["tunnels"] == []
    net.send("get", TUNNEL, code=403)


@pytest.mark.db
def test_foreign_area_stays_closed(net: World, sites: dict[str, int]) -> None:
    """Auch mit derselben Seriennummer an einem eigenen Gerät"""
    a, b = net.areas()
    net.db.execute(update(RackDevice).values(area_id=b))
    net.db.commit()
    net.login([*READER, "FortiGate.Reader"], "rack-a")
    body = {"gate_id": sites["hq"], "tunnel": "dyn", "state": "fremd"}
    net.send("put", TUNNEL, body, 403)
    model = {"name": f"{PREFIX}FW-X", "kind": "firewall", "units": 1, "ports": []}
    twin = {"name": "FW-X", "new_model": model, "area_id": a}
    clone = net.send("post", "/geraete", {**twin, "serial": "FG-1"})["id"]
    net.send("put", TUNNEL, body, 404)
    assert unit(plan(net), "FW-X")["tunnels"] == 0
    net.send("delete", f"/geraete/{clone}")
    # Ein eigenes Gerät als zweites HA-Mitglied reicht auch nicht
    twin["new_model"] = {**model, "name": f"{PREFIX}FW-Y"}
    net.send("post", "/geraete", {**twin, "serial": "FG-2A"})
    net.send("put", TUNNEL, {**body, "gate_id": sites["site"], "tunnel": "hq"}, 403)
    assert not any(row["can_edit"] for row in net.send("get", TUNNEL))


@pytest.mark.db
@pytest.mark.parametrize("broken", [[None], ["x"], "abc", 5, {"a": 1}])
def test_broken_reading_does_not_break_the_page(
    net: World, sites: dict[str, int], broken: Any
) -> None:
    data = {"interfaces": broken, "vpn_tunnels": broken, "static_routes": broken}
    data |= {"zones": broken, "sdwan_zones": broken}
    where = FgSnapshot.device_id == sites["site"]
    net.db.execute(update(FgSnapshot).where(where).values(data=data))
    where = FgDevice.id == sites["site"]
    net.db.execute(
        update(FgDevice).where(where).values(runtime={"ha_peers": broken, "routes": broken})
    )
    where = FgDevice.id == sites["fehlt"]
    net.db.execute(update(FgDevice).where(where).values(runtime=broken))
    net.db.commit()
    assert plan(net)["units"]
    assert {row["name"] for row in net.send("get", TUNNEL)} == {"aussen", "dyn", "weg"}


@pytest.mark.db
def test_fortigate_deleted_while_saving(net: World, sites: dict[str, int]) -> None:
    net.db.execute(delete(FgDevice).where(FgDevice.id == sites["hq"]))
    body = {"gate_id": sites["hq"], "tunnel": "dyn", "state": "fremd"}
    with ThreadPoolExecutor(1) as pool:
        saving = pool.submit(net.send, "put", TUNNEL, body, 404)
        time.sleep(1)
        assert not saving.done()
        net.db.commit()
        saving.result(timeout=30)


@pytest.mark.db
def test_export_names_the_other_side(net: World, sites: dict[str, int]) -> None:
    rows = sheet_rows(net.send("post", "/topologie/export", {}))
    cells = {row[0]: row[-1] for row in rows}
    assert rows[0][-1] == "VPN zu" and cells["FW-1"] == "FW-2 (über Internet, Tunnel aussen)"


WAY = TUNNEL + "/weg"


@pytest.mark.db
def test_choose_the_way(net: World, sites: dict[str, int]) -> None:
    def ways() -> dict[str, tuple[str, str]]:
        return {row["name"]: (row["way"], row["seen_way"]) for row in net.send("get", TUNNEL)}

    assert [link["way"] for link in plan(net)["tunnels"]] == ["internet"]
    base = {"gate_id": sites["hq"], "tunnel": "aussen"}
    net.send("put", WAY, {**base, "way": "eigen"})
    # Es ist derselbe Tunnel: Das andere Ende zieht mit, im Plan bleibt es eine Linie
    assert ways()["aussen"] == ways()["hq"] == ("eigen", "internet")
    assert [link["way"] for link in plan(net)["tunnels"]] == ["eigen"]
    assert {row["name"] for row in net.send("get", TUNNEL) if row["way_by"]} == {"aussen", "hq"}
    # Vom anderen Ende aus geändert, ersetzt es das erste
    net.send("put", WAY, {"gate_id": sites["site"], "tunnel": "hq", "way": "internet"})
    assert ways()["aussen"] == ("internet", "internet")
    assert net.db.scalar(select(func.count()).select_from(RackTunnelWay)) == 1
    net.send("put", WAY, {**base, "way": ""})
    assert net.db.scalar(select(func.count()).select_from(RackTunnelWay)) == 0
    entries = net.db.scalars(
        select(AuditLog).where(AuditLog.action == "netzplan.tunnel_weg").order_by(AuditLog.id)
    ).all()[-3:]
    assert [entry.details and entry.details["weg"] for entry in entries] == [
        "eigen",
        "internet",
        "nach_adresse",
    ]
    assert "aussen" not in str([entry.details for entry in entries])
    # Ohne Änderung kein Eintrag
    net.send("put", WAY, {**base, "way": ""})
    assert net.db.scalar(select(func.max(AuditLog.id))) == entries[-1].id
    net.send("put", WAY, {**base, "way": "funk"}, 422)
    net.send("put", WAY, {**base, "tunnel": "nie", "way": "eigen"}, 404)


@pytest.mark.db
def test_way_of_assigned_tunnels_counts_for_both_ends(net: World, sites: dict[str, int]) -> None:
    wall(net, "FW-3", 14, "FG-3")
    # Hinter NAT: Die eingetragene Adresse hat keine Firewall
    third = fortigate(
        net, "fg-nat", {"serial": "FG-3"}, "10.9.9.9", tunnel("zurueck", "192.0.2.88")
    )
    units = {name: unit(plan(net), name)["id"] for name in ("FW-1", "FW-3")}
    dyn = {"gate_id": sites["hq"], "tunnel": "dyn"}
    back = {"gate_id": third, "tunnel": "zurueck"}
    net.send("put", TUNNEL, {**dyn, "state": "zugeordnet", "peer_id": units["FW-3"]})
    net.send("put", TUNNEL, {**back, "state": "zugeordnet", "peer_id": units["FW-1"]})
    net.send("put", WAY, {**dyn, "way": "eigen"})
    rows = {row["name"]: row["way"] for row in net.send("get", TUNNEL)}
    assert rows["dyn"] == rows["zurueck"] == "eigen"
    links = [link for link in plan(net)["tunnels"] if units["FW-3"] in (link["a"], link["b"])]
    assert [link["way"] for link in links] == ["eigen"]
    # Gehört ein Ende nicht mehr dazu, bleibt das andere für sich
    net.send("put", TUNNEL, {**dyn, "state": "fremd"})
    net.send("put", WAY, {**dyn, "way": "internet"})
    rows = {row["name"]: row["way_by"] for row in net.send("get", TUNNEL)}
    assert rows["dyn"] and not rows["zurueck"]


@pytest.mark.db
def test_who_chooses_the_way(net: World, sites: dict[str, int]) -> None:
    body = {"gate_id": sites["hq"], "tunnel": "aussen", "way": "eigen"}
    net.login([role for role in ALL if not role.startswith("FortiGate")], "weg-ohne-fortigate")
    net.send("put", WAY, body, 403)
    net.login([*READER, "FortiGate.Reader"], "weg-liest-nur")
    net.send("put", WAY, body, 403)
    _, b = net.areas()
    net.db.execute(update(RackDevice).values(area_id=b))
    net.db.commit()
    net.login([*READER, "FortiGate.Reader"], "rack-a")
    net.send("put", WAY, body, 403)
    assert net.db.scalar(select(func.count()).select_from(RackTunnelWay)) == 0
