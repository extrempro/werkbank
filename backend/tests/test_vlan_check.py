"""VLANs der Switches einlesen: Quellen, Zuordnung, Vergleich, Entscheidungen, Rechte."""

import json
from collections.abc import Iterator
from datetime import datetime, timedelta
from typing import Any

import pytest
from sqlalchemy import delete, select, update

from tests.test_rack_port_vlans import _marks, _own_site, _site, _switch, _vlan
from tests.test_racks import ADMIN, READER, World
from tests.test_racks import world as world
from tests.xlsx_util import sheet_rows
from werkbank.config import get_settings
from werkbank.core.models import AuditLog, User
from werkbank.core.sessions import now_utc
from werkbank.db import get_sessionmaker
from werkbank.modules.inventory.models import InventorySection
from werkbank.modules.monitoring.fortigate import sample
from werkbank.modules.monitoring.fortigate.client import (
    DeviceConfig,
    FortiGateClient,
    FortiGateError,
    NotAvailableError,
)
from werkbank.modules.monitoring.fortigate.normalize import fetch, switch_ports
from werkbank.modules.monitoring.zabbix.client import (
    RoleCheck,
    TextItem,
    ZabbixClient,
    ZabbixConfig,
    role_findings,
)
from werkbank.modules.monitoring.zabbix.collector import run_vlans
from werkbank.modules.monitoring.zabbix.models import ZbxArea, ZbxAreaGrant, ZbxHost, ZbxStatus
from werkbank.modules.racks import vlan_check_api, vlan_sync
from werkbank.modules.racks.models import RackDevice, RackPort, RackPortGroup
from werkbank.modules.racks.vlan_match import OwnPort, ReadPort, match_ports
from werkbank.modules.racks.vlan_models import (
    RackVlanDecision,
    RackVlanFinding,
    RackVlanReading,
    RackVlanSource,
)
from werkbank.modules.racks.vlan_readings import (
    hold_reading,
    parse_value,
    spans,
    store_items,
    store_switches,
)
from werkbank.modules.racks.vlan_sync import (
    refresh_findings,
    vlan_notifications,
    vlan_sync_job,
)

NETZ = ["Netz.Reader", "Netz.Editor", "Netz.Admin"]
SOURCES = ["Monitoring.Reader", "FortiGate.Reader"]
ALL = [*ADMIN, *NETZ, *SOURCES]
CHECK = "/vlan-abgleich"


# --- ohne Datenbank -------------------------------------------------------------------------


def value(ports: list[dict[str, Any]], complete: bool = True, **more: Any) -> str:
    numbers = sorted({port["untagged"] for port in ports if port.get("untagged")} | {30})
    body = {"v": 1, "complete": complete, "vlans": [{"id": n, "name": f"V{n}"} for n in numbers]}
    return json.dumps({**body, "ports": ports, "warnings": [], **more})


def port(name: str, untagged: int | None = None, tagged: str = "", lag: Any = None) -> Any:
    return {"port": name, "untagged": untagged, "tagged": tagged, "lag": lag}


def test_values() -> None:
    assert spans("100-102, 30,20,101-105") == "20,30,100-105" and spans("") == ""
    data, complete = parse_value(value([port("1/1/5", 20, "30, 40-41", "lag1")]))
    assert complete and data["vlans"] == [[20, "V20"], [30, "V30"]]
    assert data["ports"][0] == {
        "port": "1/1/5",
        "untagged": 20,
        "tagged": "30,40-41",
        "all": False,
        "lag": "lag1",
        "skip": "",
    }
    assert parse_value(value([], complete=False))[1] is False
    for bad in (
        "",
        "[]",
        "{}",
        '{"v": 2}',
        "[" * 100_000,
        value([port("1", 4095)]),
        value([port("1", True)]),
        value([port("1", 20, "9-5")]),
        value([port("1", 20, "alle")]),
        json.dumps({**json.loads(value([])), "ports": "x"}),
        json.dumps({**json.loads(value([])), "ports": [1]}),
        value([], vlans=[{"id": "20"}]),
        # Wenige Zeichen, aber Hunderttausende Nummern
        value([port(str(n), 20, f"{n}-4094") for n in range(1, 101)]),
    ):
        with pytest.raises(ValueError):
            parse_value(bad)


def own(device: int = 1, start: int = 0) -> list[OwnPort]:
    copper = [OwnPort(start + n, device, "", n) for n in range(1, 5)]
    return [*copper, OwnPort(start + 11, device, "SFP", 1), OwnPort(start + 12, device, "SFP", 5)]


def pairs(names: list[str], ports: list[OwnPort], members: Any = None, hand: Any = None) -> Any:
    found = match_ports([ReadPort(name) for name in names], ports, members or {}, hand or {})
    return {key: read.name for key, read in found.pairs.items()}, [r.name for r in found.loose]


def test_ports_are_matched_by_name_and_number() -> None:
    # Die Nummer allein gehört zum Kupferanschluss „1“, nicht zu „SFP 1“
    assert pairs(["1/1/1", "2", "port3"], own()) == ({1: "1/1/1", 2: "2", 3: "port3"}, [])
    # Nur einmal vergebene Nummer, auch wenn die Bezeichnung davor steht
    assert pairs(["1/1/5"], own()) == ({12: "1/1/5"}, [])
    labelled = [*own(), OwnPort(20, 1, "Mgmt", 9, "1/1/49")]
    assert pairs(["1/1/49"], labelled) == ({20: "1/1/49"}, [])
    # Kommt eine Nummer zweimal vor, wird nicht geraten; ebenso bei zwei gelesenen für einen
    twice = [OwnPort(1, 1, "SFP", 1), OwnPort(2, 1, "QSFP", 1)]
    assert pairs(["1/1/1"], twice) == ({}, ["1/1/1"])
    assert pairs(["1/1/1", "port1", "2"], own()) == ({2: "2"}, ["1/1/1", "port1"])
    assert pairs(["1/1/77"], own()) == ({}, ["1/1/77"])
    # Namen, deren letzte Zahl keinen Anschluss vorn meint
    for name in ("lag/2", "mgmt/0/2", "1/2/2", "lag2", "vlan2"):
        assert pairs([name], own()) == ({}, [name])
    assert pairs(["Gi1/0/2", "Gi0/3"], own()) == ({2: "Gi1/0/2", 3: "Gi0/3"}, [])
    # Zweimal derselbe Name: Welcher Stand gilt, ist offen, auch bei einer Zuordnung von Hand
    assert pairs(["1", "1"], own()) == ({}, ["1", "1"])
    assert pairs(["x", "x"], own(), hand={"x": 1}) == ({}, ["x", "x"])


def test_by_hand_goes_first() -> None:
    assert pairs(["1/1/1", "1/1/49"], own(), hand={"1/1/49": 1}) == ({1: "1/1/49"}, ["1/1/1"])
    # Zuordnung zu einem Anschluss, den es nicht mehr gibt
    assert pairs(["1/1/1"], own(), hand={"1/1/1": 99}) == ({1: "1/1/1"}, [])


def test_members_of_a_stack() -> None:
    both = [*own(1), *own(2, 100)]
    members = {1: 1, 2: 2}
    found = pairs(["1/1/1", "2/1/1", "3/1/1", "4"], both, members)
    assert found == ({1: "1/1/1", 101: "2/1/1"}, ["3/1/1", "4"])
    # Meldet eine Quelle zwei Mitglieder, ist das Gerät aber keins, bleibt alles offen
    assert pairs(["1/1/1", "2/1/1"], own()) == ({}, ["1/1/1", "2/1/1"])
    assert pairs(["Gi1/0/1", "Gi2/0/2"], own()) == ({}, ["Gi1/0/1", "Gi2/0/2"])
    assert pairs(["Gi1/0/1", "Gi2/0/2"], both, members) == ({1: "Gi1/0/1", 102: "Gi2/0/2"}, [])


def test_a_switch_with_slots() -> None:
    slots = [OwnPort(slot * 100 + n, 1, f"{slot}/", n) for slot in (1, 2, 3) for n in range(1, 5)]
    found = pairs(["1/1", "2/1", "3/4", "4/1", "Trk1"], slots)
    assert found == ({101: "1/1", 201: "2/1", 304: "3/4"}, ["4/1", "Trk1"])
    # Auch wenn die Namen nur in der Beschriftung stehen
    labelled = [OwnPort(n, 1, "", n, name) for n, name in enumerate(("1/1", "2/1"), start=1)]
    assert pairs(["1/1", "2/1"], labelled) == ({1: "1/1", 2: "2/1"}, [])
    # Ein Stack, den niemand angelegt hat: Das Gerät kennt nur eine Nummer davor, es bleibt offen
    alone = [OwnPort(n, 1, "1/", n) for n in range(1, 5)]
    assert pairs(["1/1", "2/1"], alone) == ({}, ["1/1", "2/1"])
    # Von Hand Zugeordnetes geht vor, doppelte Bezeichnungen werden nicht geraten
    assert pairs(["1/1", "2/1", "3/1"], slots, hand={"1/1": 201}) == (
        {201: "1/1", 301: "3/1"},
        ["2/1"],
    )
    twice = [*slots, OwnPort(999, 1, "", 99, "1/1")]
    assert pairs(["1/1", "2/1", "3/1"], twice) == ({201: "2/1", 301: "3/1"}, ["1/1"])


def test_modules_in_a_stack() -> None:
    """„3/A1“: Anschluss 1 im Modul A des dritten Mitglieds"""
    ports = [
        *(OwnPort(device * 100 + n, device, "", n) for device in (1, 3) for n in range(1, 5)),
        *(OwnPort(device * 100 + 10, device, "A", 1) for device in (1, 3)),
        *(OwnPort(device * 100 + 20, device, "B", 1) for device in (1, 3)),
    ]
    names = ["1/1", "1/A1", "1/B1", "3/1", "3/A1", "3/B1"]
    found = pairs(names, ports, {1: 1, 3: 3})
    assert found == (dict(zip((101, 110, 120, 301, 310, 320), names, strict=True)), [])
    # Heißt der Anschluss hier anders, wird nicht geraten: „A1“ ist nicht Anschluss 1
    plain = [OwnPort(300 + n, 3, "", n) for n in range(1, 5)]
    assert pairs(["3/1", "3/A1"], plain, {3: 3}) == ({301: "3/1"}, ["3/A1"])


def test_switch_ports_of_a_fortigate() -> None:
    numbers = {"clients": 20, "telefone": 30}
    names = [{"vlan-name": "telefone"}]
    rows = [
        {"port-name": "port1", "vlan": "clients", "allowed-vlans": names},
        {"port-name": "port2", "vlan": "clients", "allowed-vlans-all": "enable"},
        {"port-name": "port3", "vlan": "clients", "access-mode": "nac"},
        {"port-name": "port4", "vlan": "unbekannt"},
        {"port-name": "port5", "vlan": "clients", "isl-local-trunk-name": "x"},
        {"port-name": "port6", "vlan": "", "type": "physical"},
        {
            "port-name": "buendel",
            "type": "trunk",
            "vlan": "telefone",
            "members": [{"member-name": "port6"}],
        },
        {"port-name": "port7", "vlan": "clients", "untagged-vlans": names},
        "Unsinn",
    ]
    out = {row["port"]: row for row in switch_ports({"ports": rows}, numbers)}
    assert (out["port1"]["untagged"], out["port1"]["tagged"]) == (20, [30])
    assert out["port2"]["all"] and not out["port2"]["skip"]
    assert all(out[f"port{number}"]["skip"] for number in (3, 4, 5, 7))
    assert (out["port6"]["untagged"], out["port6"]["lag"]) == (30, "buendel")
    assert "buendel" not in out
    assert switch_ports({"ports": "Unsinn"}, numbers) == []


def _switch_answers(answer: Any) -> Any:
    def transport(config: DeviceConfig, path: str, params: Any) -> Any:
        if path != "cmdb/switch-controller/managed-switch":
            return sample.sample_transport(config, path, params)
        if isinstance(answer, Exception):
            raise answer
        return {"status": "success", "results": answer}

    return transport


def test_fetch_reads_switches() -> None:
    def run(transport: Any) -> Any:
        config = DeviceConfig("fw-core", "https://fw.example.com", "x")
        return fetch(FortiGateClient(config, transport))

    found = run(sample.sample_transport).runtime["switches"]
    assert [(row["serial"], row["name"]) for row in found] == [
        ("S124FP0000000007", "switch-07"),
        ("S148FP0000000011", "switch-11"),
        ("S148FP0000000012", "switch-12"),
    ]
    assert found[0]["vlans"] == [[20, "clients"], [30, "telefone"]]
    # Ohne Switch-Controller fehlt nichts, ohne Leserecht steht es als Hinweis am Abruf
    none = run(_switch_answers(NotAvailableError("404")))
    assert none.runtime["switches"] is None and not any("Switches" in n for n in none.notes)
    denied = run(_switch_answers(FortiGateError("Kein Leserecht.")))
    assert denied.runtime["switches"] is None
    assert "Verwaltete Switches: Kein Leserecht." in denied.notes
    assert run(_switch_answers([{"sn": "x y"}, {}])).runtime["switches"] == []


def zabbix(answers: dict[str, Any], calls: list[str] | None = None) -> ZabbixClient:
    def transport(config: ZabbixConfig, body: dict[str, Any], with_token: bool) -> Any:
        if calls is not None:
            calls.append(body["method"])
        key = "werte" if "itemids" in body["params"] else "items"
        return {"result": answers[key]}

    return ZabbixClient(ZabbixConfig("https://zabbix.example.com", "t"), transport)


def test_items_of_zabbix() -> None:
    client = zabbix(
        {
            "items": [
                {"itemid": "1", "hostid": "10", "state": "0"},
                {"itemid": "2", "hostid": "11", "state": "1"},
            ],
            "werte": [{"itemid": "1", "lastvalue": "{}", "lastclock": "1790000000"}],
        }
    )
    assert client.vlan_items() == [
        TextItem("10", "{}", 1790000000, broken=False),
        TextItem("11", "", 0, broken=True),
    ]


def test_the_role_may_read_items() -> None:
    needed = ["problem.get", "trigger.get", "host.get", "hostgroup.get", "maintenance.get"]
    methods = [*needed, "event.get", "role.get", "token.get"]
    # Freiwillig: weder zu viel noch zu wenig
    for more in ([], ["item.get"]):
        assert role_findings(RoleCheck("r", True, "allow", [*methods, *more])) == []


# --- mit Datenbank --------------------------------------------------------------------------


def _wipe(world: World) -> None:
    world.db.rollback()
    for table in (RackVlanFinding, RackVlanDecision, RackVlanSource, RackVlanReading):
        world.db.execute(delete(table))
    world.db.execute(delete(ZbxHost).where(ZbxHost.hostid.like("99%")))
    world.db.execute(delete(ZbxStatus))
    world.db.commit()


@pytest.fixture
def net(world: World) -> Iterator[World]:
    world.login(ALL)
    world.rooms["Rack"] = world.rack()
    _wipe(world)
    yield world
    _wipe(world)


def host(world: World, hostid: str, name: str, serial: str = "", address: str = "") -> None:
    world.db.add(
        ZbxHost(
            hostid=hostid,
            host=name,
            name=name,
            serial=serial,
            interfaces=[{"address": address}] if address else [],
            updated_at=now_utc(),
        )
    )
    world.db.commit()


def read(
    world: World, hostid: str, ports: list[Any], ago: timedelta = timedelta(0), **more: Any
) -> datetime:
    now = now_utc()
    clock = int((now - ago).timestamp())
    others = [
        TextItem(row.key, "", 0, False)
        for row in world.db.scalars(select(RackVlanReading).where(RackVlanReading.key != hostid))
    ]
    store_items(world.db, [TextItem(hostid, value(ports, **more), clock, False), *others], now)
    world.db.commit()
    return now


def sync(world: World) -> None:
    vlan_sync_job(world.db, get_settings(), {})


def linked(world: World, name: str = "SW-1", serial: str = "SN-1") -> tuple[int, list[int]]:
    """Switch, der über die Seriennummer mit einem Host verknüpft ist"""
    device, ports = _switch(world, name, serial=serial)
    host(world, "9901", "sw-1.example.com", serial.lower())
    return device, ports


def check(world: World) -> Any:
    return world.send("get", CHECK)


def take_all(world: World, device: int, **more: Any) -> dict[str, Any]:
    """Alles, was das Fenster „Gelesene VLANs übernehmen“ anbietet"""
    query = f"?reading_id={more['reading_id']}" if "reading_id" in more else ""
    seen = world.send("get", f"{CHECK}/geraete/{device}/angebot{query}")
    devices = [{"id": row["id"], "value": row["value"]} for row in seen["devices"] if row["ports"]]
    return {"reading_id": seen["reading_id"], "devices": devices, **more}


def _set(world: World, device: int, ports: list[int], **more: Any) -> None:
    world.send("put", f"/geraete/{device}/vlans", {"port_ids": ports, **more})


@pytest.mark.db
def test_take_over_and_leave(net: World) -> None:
    device, ports = linked(net)
    work, phones = _vlan(net, 20, "Arbeitsplätze"), _vlan(net, 30, "Telefone")
    _set(net, device, ports[:3], untagged=work)
    read(
        net,
        "9901",
        [port("1/1/1", 20), port("1/1/2", 30, "20"), port("1/1/3", 1), port("1/1/4", 1)],
    )
    sync(net)
    found = check(net)
    switch = next(row for row in found["switches"] if row["id"] == device)
    assert switch["source"]["auto"] and switch["source"]["name"] == "sw-1.example.com"
    assert switch["open"] == 2 and switch["source"]["state"] == "aktuell"
    # Anschluss 4 steht nur im VLAN ab Werk: dafür muss niemand etwas eintragen
    assert [row["port"] for row in found["deviations"]] == ["2", "3"]
    first = found["deviations"][0]
    assert first["entered"]["untagged"] == "20 Arbeitsplätze"
    assert first["found"] == {
        "untagged": "30 Telefone",
        "via": "",
        "tagged": ["20 Arbeitsplätze"],
        "more": 0,
        "everything": False,
    }
    assert first["since"] and first["kept"] is None and first["can_edit"]
    # Um diese VLANs geht es: beide stehen anders als eingetragen; VLAN 1 zählt nicht mit
    assert first["changed"] == sorted([work, phones])
    assert found["deviations"][1]["changed"] == [work]
    # Auf der Seite des Switches stehen dieselben, an einem anderen keine
    alone = net.send("get", f"{CHECK}/geraete/{device}")
    assert alone["deviations"] == found["deviations"] and alone["can_create"]
    # Anschluss 1 passt; an den übrigen gelesenen steht nur das VLAN ab Werk
    assert alone["matching"][0] == ports[0] and not set(ports[1:3]) & set(alone["matching"])
    assert {key: alone[key] for key in switch} == switch
    other_device, _ = _switch(net, "SW-2", 2)
    assert net.send("get", f"{CHECK}/geraete/{other_device}")["deviations"] == []

    path = f"{CHECK}/anschluesse/{first['id']}"
    net.send("post", path, {"action": "uebernehmen", "value": "alt"}, 409)
    net.send("post", path, {"action": "lassen", "value": first["value"], "reason": " "}, 422)
    net.send("post", path, {"action": "oeffnen", "value": first["value"]}, 409)
    net.send("post", path, {"action": "uebernehmen", "value": first["value"]})
    assert _marks(net, device)[1] == (30, [20], False)
    net.send("post", path, {"action": "uebernehmen", "value": first["value"]}, 409)
    history = net.send("get", f"/geraete/{device}/verlauf")
    assert history[0]["changes"][0]["feld"] == "VLANs an Kupfer (RJ45)"

    other = check(net)["deviations"][0]
    path = f"{CHECK}/anschluesse/{other['id']}"
    body = {"action": "lassen", "value": other["value"], "reason": "Umbau läuft"}
    net.send("post", path, body)
    kept = check(net)["deviations"][0]["kept"]
    assert kept["reason"] == "Umbau läuft" and kept["by"]
    net.send("post", path, body, 409)
    net.send("post", path, {"action": "oeffnen", "value": other["value"]})
    assert check(net)["deviations"][0]["kept"] is None
    said = net.send("get", f"{path}/verlauf")
    assert [row["action"] for row in said] == ["geoeffnet", "gelassen"]
    assert said[1]["entered"] == "untagged 20" and said[1]["found"] == "untagged 1"
    # Meldet der Switch etwas anderes, ist es eine neue Abweichung
    net.send("post", path, body)
    read(net, "9901", [port("1/1/3", 30)])
    assert check(net)["deviations"][0]["kept"] is None
    actions = set(net.db.scalars(select(AuditLog.action)))
    assert {"rack_vlans.uebernommen", "rack_vlans.gelassen", "rack_vlans.geoeffnet"} <= actions
    assert phones


@pytest.mark.db
def test_only_a_fresh_and_complete_state_counts(net: World) -> None:
    device, ports = linked(net)
    _set(net, device, ports[:1], untagged=_vlan(net, 20))
    _vlan(net, 30)
    rows = [port("1/1/1", 30)]

    def state() -> tuple[str, int]:
        found = check(net)
        switch = next(row for row in found["switches"] if row["id"] == device)
        return switch["source"]["state"], len(found["deviations"])

    read(net, "9901", rows)
    sync(net)
    assert state() == ("aktuell", 1)
    read(net, "9901", rows, complete=False)
    assert state() == ("unvollstaendig", 0)
    read(net, "9901", rows, ago=timedelta(hours=25))
    assert state() == ("veraltet", 0)
    # Kein Wert oder ein unlesbarer lässt den alten Stand stehen
    read(net, "9901", rows)
    for item in (
        TextItem("9901", "", 0, False),
        TextItem("9901", "x", 1, False),
        TextItem("9901", "", 0, True),
    ):
        store_items(net.db, [item], now_utc())
        net.db.commit()
        source = check(net)["switches"][0]["source"]
        assert source["state"] == "aktuell" and source["note"]
    # Host weg: Die Verknüpfung übersteht das
    store_items(net.db, [], now_utc())
    net.db.commit()
    assert "nicht mehr" in check(net)["switches"][0]["source"]["note"]


@pytest.mark.db
def test_after_a_move_the_entered_vlan_counts(net: World) -> None:
    device, ports = linked(net)
    site_a, site_b = _own_site(net), _site(net)
    old, gone = _vlan(net, 20, site_id=site_a), _vlan(net, 50, site_id=site_a)
    same_number, found = _vlan(net, 20, site_id=site_b), _vlan(net, 30, site_id=site_b)
    _set(net, device, ports[:1], untagged=old, tagged=[gone])
    read(net, "9901", [port("1/1/1", 30)])
    sync(net)
    section = net.db.scalars(
        select(InventorySection).where(InventorySection.site_id == site_a)
    ).one()
    section.site_id = site_b
    net.db.commit()
    changed = check(net)["deviations"][0]["changed"]
    assert changed == sorted([old, gone, found]) and same_number not in changed


@pytest.mark.db
def test_only_vlans_of_the_switch_are_unknown(net: World) -> None:
    device, ports = linked(net)
    _set(net, device, ports[:2], untagged=_vlan(net, 20))
    # Die VLAN-Liste des Switches: 20, 30 und 60
    read(net, "9901", [port("1/1/1", 20, "1-4094"), port("1/1/2", 60)])
    sync(net)
    found = check(net)
    assert found["switches"][0]["unknown"] == [30, 60]
    # Bewusst so gelassen: kein offener Punkt mehr
    for row in found["deviations"]:
        body = {"action": "lassen", "value": row["value"], "reason": "Umbau"}
        net.send("post", f"{CHECK}/anschluesse/{row['id']}", body)
    assert check(net)["switches"][0]["unknown"] == []


@pytest.mark.db
def test_a_switch_without_vlans_is_only_an_offer(net: World) -> None:
    device, _ = linked(net)
    site = _own_site(net)
    _vlan(net, 20, site_id=site)
    read(net, "9901", [port("1/1/1", 20), port("1/1/2", 60, "20"), port("1/1/4", 1)])
    sync(net)
    found = check(net)
    switch = found["switches"][0]
    assert found["deviations"] == [] and net.db.scalars(select(RackVlanFinding)).first() is None
    assert (switch["offer"], switch["offer_blocked"], switch["missing"]) == (2, 1, [60])
    # Was noch nicht angelegt ist, steht mit seinem gelesenen Namen zur Wahl
    seen = net.send("get", "/api/netz/vlans/switches")
    assert [(row["number"], row["name"], row["sites"]) for row in seen] == [
        (20, "V20", [site]),
        (30, "V30", []),
        (60, "V60", []),
    ]
    path = f"{CHECK}/geraete/{device}/angebot"
    body = take_all(net, device)
    assert net.send("post", path, body) == {"count": 1, "vlans": 0, "left": 1}
    assert _marks(net, device)[0] == (20, [], False)
    # Was die Person sah, gilt nicht mehr
    net.send("post", path, body, 409)
    net.send("post", path, take_all(net, device), 409)
    # Anschluss 2 bleibt ein Angebot, obwohl am Switch jetzt etwas eingetragen ist
    assert check(net)["deviations"] == []
    left = net.send("get", f"{CHECK}/geraete/{device}")["offers"]
    assert [(row["port"], row["missing"]) for row in left] == [("2", [60])]
    take = {"action": "uebernehmen", "value": left[0]["value"]}
    net.send("post", f"{CHECK}/anschluesse/{left[0]['id']}", take, 409)
    picks = {"items": [{"number": 60, "name": "Drucker"}], "site_id": site}
    assert net.send("post", "/api/netz/vlans/switches/apply", picks) == {"count": 1}
    net.send("post", f"{CHECK}/anschluesse/{left[0]['id']}", take)
    assert check(net)["deviations"] == []


@pytest.mark.db
def test_all_vlans(net: World) -> None:
    device, ports = linked(net)
    _vlan(net, 20)
    _vlan(net, 30)
    _set(net, device, ports[:2], everything=True)
    # Zabbix nennt „alle“ nur als Liste: Vollständig heißt, jedes VLAN des Switches ist dabei
    read(net, "9901", [port("1/1/1", 1, "20,30"), port("1/1/2", 1, "20"), port("1/1/3", 20)])
    sync(net)
    # Anschluss 3 ist leer: nur ein Angebot
    assert [row["port"] for row in check(net)["deviations"]] == ["2"]


@pytest.mark.db
def test_many_at_once(net: World, monkeypatch: pytest.MonkeyPatch) -> None:
    device, ports = linked(net)
    _set(net, device, ports[:3], untagged=_vlan(net, 20))
    _vlan(net, 30)
    read(net, "9901", [port("1", 30), port("2", 30), port("3", 70)])
    sync(net)
    rows = check(net)["deviations"]
    body = {
        "ids": [*(row["id"] for row in rows), 999_999],
        "values": [*(row["value"] for row in rows), "x"],
        "action": "uebernehmen",
    }
    preview = net.send("post", f"{CHECK}/bulk/preview", body)
    assert preview["affected"] == 2
    reasons = {group["reason"] for group in preview["groups"]}
    assert "VLAN 70 ist noch nicht angelegt" in reasons
    assert preview["samples"][0]["title"] == "SW-1, Anschluss 1"
    old = {**body, "values": ["x"] * 4}
    assert net.send("post", f"{CHECK}/bulk/preview", old)["affected"] == 0
    net.send("post", f"{CHECK}/bulk/preview", {**body, "values": ["x"]}, 422)
    net.send("post", f"{CHECK}/bulk/preview", {**body, "action": "lassen"}, 422)
    monkeypatch.setattr(vlan_check_api, "LINES_MAX", 1)
    done = net.send("post", f"{CHECK}/bulk/apply", body)
    # Im Audit-Log steht jeder Anschluss, auf mehrere Einträge verteilt
    entries = [row.details or {} for row in _log(net, "rack_vlans.uebernommen")[-2:]]
    assert [row["teil"] for row in entries] == ["1 von 2", "2 von 2"]
    assert all(row["anzahl"] == 2 and len(row["anschluesse"]) == 1 for row in entries)
    assert (done["affected"], done["skipped"]) == (2, 2)
    assert [row["port"] for row in check(net)["deviations"]] == ["3"]
    lines = sheet_rows(net.send("post", f"{CHECK}/export", {"ids": None}))
    assert lines[1][:4] == ["SW-1", "3", "untagged 20", "untagged 70"]


@pytest.mark.db
def test_who_may_do_what(net: World) -> None:
    device, ports = linked(net)
    _set(net, device, ports[:1], untagged=_vlan(net, 20))
    _vlan(net, 30)
    read(net, "9901", [port("1", 30)])
    sync(net)
    row = check(net)["deviations"][0]
    reading = net.db.scalars(select(RackVlanReading.id)).one()
    take = {"action": "uebernehmen", "value": row["value"]}
    bulk = {"ids": [row["id"]], "values": [row["value"]], "action": "uebernehmen"}
    offer = {"reading_id": reading, "devices": [{"id": device, "value": "x"}]}
    writes = [
        ("post", f"{CHECK}/anschluesse/{row['id']}", take),
        ("post", f"{CHECK}/bulk/preview", bulk),
        ("post", f"{CHECK}/bulk/apply", bulk),
        ("get", f"{CHECK}/geraete/{device}/angebot", None),
        ("post", f"{CHECK}/geraete/{device}/angebot", offer),
        ("get", f"{CHECK}/geraete/{device}/quellen", None),
        ("put", f"{CHECK}/geraete/{device}/quelle", {"choice": "keine"}),
        ("put", f"{CHECK}/geraete/{device}/zuordnung", {"read_port": "1"}),
    ]
    # Lesen beider Bereiche reicht zum Ansehen, nicht zum Ändern
    net.login([*READER, "Netz.Reader"])
    found = check(net)
    assert not found["can_edit"] and not found["deviations"][0]["can_edit"]
    assert found["switches"][0]["source"]["name"] == ""
    for method, path, body in writes:
        net.send(method, path, body, 403)
    # Ohne „Netz“ oder ohne „Racks & Kabel“ gibt es gar nichts zu sehen
    for roles in (ADMIN, NETZ):
        net.login(roles)
        for method, path, body in [
            ("get", CHECK, None),
            ("get", f"{CHECK}/geraete/{device}", None),
            ("get", f"{CHECK}/anschluesse/{row['id']}/verlauf", None),
            ("post", f"{CHECK}/export", {"ids": None}),
            *writes,
        ]:
            net.send(method, path, body, 403)
    # Pflegen, aber die Quelle nicht sehen dürfen: entscheiden ja, verknüpfen nein
    net.login([*ADMIN, *NETZ])
    assert net.send("get", f"{CHECK}/geraete/{device}/quellen") == []
    net.send("put", f"{CHECK}/geraete/{device}/quelle", {"choice": "keine"}, 403)
    net.login([*ADMIN, *NETZ, "FortiGate.Reader"])
    net.send("put", f"{CHECK}/geraete/{device}/quelle", {"choice": "keine"}, 403)
    choice = {"choice": "quelle", "reading_id": reading}
    other, _ = _switch(net, "SW-2", 2)
    net.send("put", f"{CHECK}/geraete/{other}/quelle", choice, 404)
    net.send("post", *writes[0][1:])


@pytest.mark.db
def test_area_grant_needs_the_role(net: World) -> None:
    """Die Freigabe für einen Monitoring-Bereich zählt nur mit dem Recht „IT-Monitoring“"""
    device, _ = linked(net)
    other, _ = _switch(net, "SW-2", 2)
    host(net, "9902", "sw-2.example.com")
    read(net, "9901", [port("1", 30)])
    read(net, "9902", [port("1", 30)])
    sync(net)
    reading = net.db.scalars(select(RackVlanReading.id).where(RackVlanReading.key == "9902")).one()
    net.login(ALL, "monitoring-weg")
    area = ZbxArea(name="Alle Hosts", all_groups=True)
    net.db.add(area)
    net.db.flush()
    user = net.db.scalars(select(User.id).where(User.entra_oid == "test:monitoring-weg")).one()
    net.db.add(ZbxAreaGrant(area_id=area.id, user_id=user, role="lesen"))
    net.db.commit()
    try:
        assert "example.com" in str(check(net))
        assert net.send("get", f"{CHECK}/geraete/{other}/quellen")
        # Recht entzogen, die Freigabe steht noch
        net.login([*ADMIN, *NETZ], "monitoring-weg")
        assert "example.com" not in str(check(net))
        assert net.send("get", f"{CHECK}/geraete/{other}/quellen") == []
        choice = {"choice": "quelle", "reading_id": reading}
        net.send("put", f"{CHECK}/geraete/{other}/quelle", choice, 403)
        net.send("get", f"{CHECK}/geraete/{other}/angebot?reading_id={reading}", code=404)
        # „FortiGate lesen“ allein hilft bei Zabbix nicht
        net.login([*ADMIN, *NETZ, "FortiGate.Reader"], "monitoring-weg")
        net.send("put", f"{CHECK}/geraete/{other}/quelle", choice, 404)
        assert device
    finally:
        net.db.rollback()
        net.db.delete(net.db.get_one(ZbxArea, area.id))
        net.db.commit()


@pytest.mark.db
def test_link_by_hand(net: World) -> None:
    """Ohne passende Seriennummer gibt es einen Vorschlag, verknüpft wird erst auf Wunsch"""
    first, ports = _switch(net, "SW-1", 1)
    second, _ = _switch(net, "SW-2", 2)
    host(net, "9901", "SW-1.example.com")
    host(net, "9902", "andere")
    now = now_utc()
    items = [
        TextItem(key, value([port("1/1/49", 20)]), int(now.timestamp()), False)
        for key in ("9901", "9902")
    ]
    store_items(net.db, items, now)
    net.db.commit()
    sync(net)
    switches = {row["id"]: row for row in check(net)["switches"]}
    assert switches[first]["source"] is None and switches[second]["suggestion"] is None
    hint = switches[first]["suggestion"]
    assert hint["reason"] == "gleicher Name" and hint["name"] == "SW-1.example.com"
    rows = net.send("get", f"{CHECK}/geraete/{first}/quellen")
    assert [row["reason"] for row in rows] == ["gleicher Name", ""]
    choice = {"choice": "quelle", "reading_id": hint["reading_id"]}
    net.send("put", f"{CHECK}/geraete/{second}/quelle", {"choice": "quelle"}, 422)
    net.send("put", f"{CHECK}/geraete/{first}/quelle", choice)
    net.send("put", f"{CHECK}/geraete/{second}/quelle", choice, 409)
    # Was nicht eindeutig passt, ordnet man einmal zu
    one = net.send("get", f"{CHECK}/geraete/{first}")
    assert [row["name"] for row in one["loose"]] == ["1/1/49"] and one["offer"] == 0
    path = f"{CHECK}/geraete/{first}/zuordnung"
    net.send("put", path, {"read_port": "1/1/48", "port_id": ports[4]}, 409)
    net.send("put", path, {"read_port": "1/1/49", "port_id": ports[5]}, 409)
    net.send("put", path, {"read_port": "1/1/49", "port_id": ports[4]})
    one = net.send("get", f"{CHECK}/geraete/{first}")
    assert one["loose"] == [] and one["offer"] == 1 and one["by_hand"] == {"1/1/49": ports[4]}
    net.send("put", path, {"read_port": "1/1/49"})
    assert len(net.send("get", f"{CHECK}/geraete/{first}")["loose"]) == 1
    # Ein „keine“ bleibt, auch wenn später die Seriennummer passt
    net.send("put", f"{CHECK}/geraete/{first}/quelle", {"choice": "keine"})
    net.db.execute(update(RackDevice).where(RackDevice.id == first).values(serial="SN-9"))
    net.db.execute(update(ZbxHost).where(ZbxHost.hostid == "9901").values(serial="SN-9"))
    net.db.commit()
    store_items(net.db, items, now)
    sync(net)
    assert net.send("get", f"{CHECK}/geraete/{first}")["declined"]
    net.send("put", f"{CHECK}/geraete/{first}/quelle", {"choice": "automatisch"})
    assert net.send("get", f"{CHECK}/geraete/{first}")["source"]["auto"]
    # Passt die Seriennummer nicht mehr, löst sich die Verknüpfung wieder
    net.db.execute(update(RackVlanReading).values(serial="SN-ANDERS"))
    net.db.commit()
    sync(net)
    assert net.send("get", f"{CHECK}/geraete/{first}")["source"] is None


@pytest.mark.db
def test_a_stack_has_one_source(net: World) -> None:
    first, ports = _switch(net, "SW-1", 1, serial="SN-1")
    second, others = _switch(net, "SW-2", 2, serial="SN-2")
    body = {
        "name": "Stack A",
        "members": [
            {"device_id": first, "number": 1, "master": True},
            {"device_id": second, "number": 2, "master": False},
        ],
    }
    net.send("post", "/stack", body)
    vlan = _vlan(net, 20)
    _vlan(net, 30)
    _set(net, first, ports[:1], untagged=vlan)
    _set(net, second, others[:1], untagged=vlan)
    host(net, "9901", "stack-a", "SN-2")
    read(net, "9901", [port("1/1/1", 20), port("2/1/1", 30), port("3/1/1", 30)])
    sync(net)
    found = check(net)
    assert [(row["device_id"], row["read_port"]) for row in found["deviations"]] == [
        (second, "2/1/1")
    ]
    assert all(row["source"]["stack"] for row in found["switches"])
    assert [port["name"] for port in found["switches"][0]["loose"]] == ["3/1/1"]
    net.send("put", f"{CHECK}/geraete/{first}/quelle", {"choice": "keine"})
    assert all(row["declined"] for row in check(net)["switches"])


@pytest.mark.db
def test_switches_of_a_fortigate(net: World) -> None:
    from werkbank.modules.monitoring.fortigate.models import FgDevice

    gates = []
    for name in ("fw-vlan-a", "fw-vlan-b"):
        gate = FgDevice(name=name, url="https://fw.example.com", token_encrypted="x")  # noqa: S106
        net.db.add(gate)
        net.db.flush()
        gates.append(gate.id)
    net.db.commit()
    device, _ = _switch(net, serial="S124FP0000000007")
    config = DeviceConfig("fw-core", "https://fw.example.com", "x")
    found = fetch(FortiGateClient(config, sample.sample_transport)).runtime["switches"]
    now = now_utc()
    store_switches(net.db, gates[0], found, now)
    # Eine zweite FortiGate mit einem alten Eintrag ändert nichts
    store_switches(net.db, gates[1], [{**found[0], "ports": []}], now)
    sync(net)
    row = net.send("get", f"{CHECK}/geraete/{device}")
    assert row["source"]["kind"] == "fortigate" and row["offer"] == 4 and row["missing"] == [20, 30]
    # Die Verbindungen nach oben lassen sich nicht vergleichen und nicht zuordnen
    assert [item["name"] for item in row["loose"]] == ["port23", "port24"]
    assert "Verbindung" in row["loose"][0]["text"]
    store_switches(net.db, gates[0], None, now)
    store_switches(net.db, gates[0], [], now)
    assert "nicht mehr" in net.send("get", f"{CHECK}/geraete/{device}")["source"]["note"]
    net.db.execute(delete(FgDevice).where(FgDevice.id.in_(gates)))
    net.db.commit()


@pytest.mark.db
def test_the_bell_rings_once(net: World) -> None:
    device, ports = linked(net)
    work, phones = _vlan(net, 20), _vlan(net, 30)
    _set(net, device, ports[:1], untagged=work)
    _set(net, device, ports[1:3], untagged=phones)
    settings = get_settings()

    def events() -> list[Any]:
        return list(vlan_notifications(net.db, settings, now_utc()))

    now = read(net, "9901", [port("1", 30), port("2", 20), port("3", 30)])
    sync(net)
    first = events()
    assert len(first) == 1 and "2 neue Abweichungen" in first[0].title
    assert first[0].link.endswith("?suche=SW-1")
    # Dieselben noch einmal, unvollständig und zu alt gelesen: kein neues Ereignis
    for more in ({}, {"complete": False}, {"ago": timedelta(hours=30)}):
        read(net, "9901", [port("1", 30), port("2", 20), port("3", 30)], **more)
        refresh_findings(net.db, now + timedelta(hours=1))
        net.db.commit()
        assert [event.key for event in events()] == [first[0].key]
    # Eine kommt dazu, eine ist weg: nur die neue meldet sich
    read(net, "9901", [port("1", 20), port("2", 20), port("3", 40)])
    refresh_findings(net.db, now + timedelta(hours=2))
    net.db.commit()
    later = events()
    assert {event.key for event in later} > {first[0].key} and len(later) == 2
    # Wieder geöffnet: steht in den Aufgaben, klingelt aber nicht
    row = check(net)["deviations"][0]
    path = f"{CHECK}/anschluesse/{row['id']}"
    net.send("post", path, {"action": "lassen", "value": row["value"], "reason": "x"})
    net.send("post", path, {"action": "oeffnen", "value": row["value"]})
    refresh_findings(net.db, now + timedelta(hours=3))
    net.db.commit()
    net.db.expire_all()
    assert len(events()) == 1


@pytest.mark.db
def test_the_bell_and_the_tasks_only_for_maintainers(net: World) -> None:
    device, ports = linked(net)
    _set(net, device, ports[:1], untagged=_vlan(net, 20))
    read(net, "9901", [port("1", 30)])
    sync(net)
    people = next(iter(vlan_notifications(net.db, get_settings(), now_utc()))).user_ids
    user = net.db.scalars(select(User).where(User.id.in_(people or []))).all()
    for person in user:
        roles = set(person.last_roles)
        assert roles & set(ADMIN) and roles & set(NETZ)

    def tasks() -> Any:
        items = net.client.get("/api/tasks").json()["tasks"]
        return [item for item in items if item["title"].startswith("VLAN-Abw")]

    assert tasks()[0]["title"] == "VLAN-Abweichung klären"
    net.login([*READER, "Netz.Reader"])
    assert tasks() == []


@pytest.mark.db
def test_only_in_own_areas(net: World) -> None:
    mine, other = net.areas()
    net.login(ALL)
    device, ports = _switch(net, serial="SN-1", area_id=other)
    own_device, own_ports = _switch(net, "SW-2", 2, serial="SN-2", area_id=mine)
    host(net, "9901", "a", "SN-1")
    host(net, "9902", "b", "SN-2")
    vlan = _vlan(net, 20, area_id=mine)
    _vlan(net, 30, area_id=mine)
    _set(net, device, ports[:1], untagged=vlan)
    _set(net, own_device, own_ports[:1], untagged=vlan)
    now = now_utc()
    text = value([port("1", 30)])
    items = [TextItem(key, text, int(now.timestamp()), False) for key in ("9901", "9902")]
    store_items(net.db, items, now)
    net.db.commit()
    sync(net)
    net.login([*READER, "Netz.Reader", *SOURCES], "rack-a")
    found = check(net)
    assert found["can_edit"]
    rows = {row["device_id"]: row for row in found["deviations"]}
    assert rows[own_device]["can_edit"] and not rows[device]["can_edit"]
    foreign = rows[device]
    path = f"{CHECK}/anschluesse/{foreign['id']}"
    net.send("post", path, {"action": "uebernehmen", "value": foreign["value"]}, 403)
    net.send("put", f"{CHECK}/geraete/{device}/quelle", {"choice": "keine"}, 403)
    net.send("put", f"{CHECK}/geraete/{device}/zuordnung", {"read_port": "1"}, 403)
    offer = {"reading_id": 1, "devices": [{"id": device, "value": "x"}]}
    net.send("post", f"{CHECK}/geraete/{device}/angebot", offer, 403)
    body = {
        "ids": [row["id"] for row in rows.values()],
        "values": [row["value"] for row in rows.values()],
        "action": "lassen",
        "reason": "x",
    }
    done = net.send("post", f"{CHECK}/bulk/apply", body)
    assert (done["affected"], done["skipped"]) == (1, 1)
    # Die Glocke läutet nur bei denen, die den Switch pflegen
    who = net.user("rack-a")
    events = {
        event.key.split("-")[0]: {str(key) for key in event.user_ids or ()}
        for event in vlan_notifications(net.db, get_settings(), now_utc())
    }
    assert set(events) == {str(device)} and who not in events[str(device)]


@pytest.mark.db
def test_without_the_method_nothing_breaks(net: World) -> None:
    """Fehlt `item.get` in der Rolle, fragt die Werkbank nicht danach"""
    calls: list[str] = []
    client = zabbix({"items": [], "werte": []}, calls)
    account = {"modus": "allow", "methoden": ["host.get"]}
    net.db.add(ZbxStatus(id=1, version="8.0", checked_at=now_utc(), account=account))
    net.db.flush()
    assert run_vlans(net.db, client, now_utc()) == {} and calls == []
    net.db.get_one(ZbxStatus, 1).account = {**account, "methoden": ["host.get", "item.get"]}
    net.db.flush()
    assert run_vlans(net.db, client, now_utc()) == {"switches": 0} and calls == ["item.get"]
    net.db.rollback()


def _log(world: World, action: str) -> list[AuditLog]:
    world.db.expire_all()
    query = select(AuditLog).where(AuditLog.action == action).order_by(AuditLog.id)
    return list(world.db.scalars(query))


@pytest.mark.db
def test_a_second_equal_serial_does_not_unlink(net: World) -> None:
    device, ports = linked(net)
    before = len(_log(net, "rack_vlans.quelle_automatisch"))
    read(net, "9901", [port("1/1/49", 20)])
    sync(net)
    path = f"{CHECK}/geraete/{device}"
    net.send("put", f"{path}/zuordnung", {"read_port": "1/1/49", "port_id": ports[4]})

    def stays() -> None:
        sync(net)
        one = net.send("get", path)
        assert one["source"]["auto"] and one["by_hand"] == {"1/1/49": ports[4]}

    # Ein zweiter Switch und ein zweiter Host mit derselben Nummer; dann meldet der Host keine
    _switch(net, "SW-2", 2, serial="sn-1")
    stays()
    host(net, "9902", "zweiter", "SN-1")
    store_items(
        net.db,
        [
            TextItem(key, value([port("1/1/49", 20)]), int(now_utc().timestamp()), False)
            for key in ("9901", "9902")
        ],
        now_utc(),
    )
    net.db.commit()
    stays()
    net.db.execute(update(RackVlanReading).values(serial=""))
    net.db.commit()
    stays()
    entries = _log(net, "rack_vlans.quelle_automatisch")[before:]
    assert [row.details["liste"] for row in entries if row.details] == [
        [f"verknüpft: geraet {device}, zabbix"]
    ]
    # Gehört die Nummer eindeutig zu einem anderen Switch, zieht die Quelle um
    net.db.execute(update(RackDevice).where(RackDevice.id == device).values(serial="SN-7"))
    net.db.execute(
        update(RackVlanReading).where(RackVlanReading.key == "9901").values(serial="SN-1")
    )
    net.db.commit()
    sync(net)
    assert net.send("get", path)["source"] is None
    last = _log(net, "rack_vlans.quelle_automatisch")[-1].details or {}
    assert last["anzahl"] == 2 and last["liste"][0] == f"gelöst: geraet {device}, zabbix"


@pytest.mark.db
def test_nothing_differs_after_taking_over(net: World) -> None:
    device, ports = linked(net)
    work = _vlan(net, 20)
    _vlan(net, 30)
    _set(net, device, ports[2:3], untagged=work)
    # Dasselbe VLAN zweimal genannt, und das VLAN ab Werk, das hier niemand angelegt hat
    read(net, "9901", [port("1", 20, "20,30"), port("2", 20, "1,30"), port("3", 20, "1")])
    sync(net)
    rows = net.send("get", f"{CHECK}/geraete/{device}")["offers"]
    assert [row["port"] for row in rows] == ["1", "2"]
    for row in rows:
        body = {"action": "uebernehmen", "value": row["value"]}
        net.send("post", f"{CHECK}/anschluesse/{row['id']}", body)
    assert check(net)["deviations"] == []
    assert net.send("get", f"{CHECK}/geraete/{device}")["offers"] == []


@pytest.mark.db
def test_a_member_does_not_take_ports_of_another(net: World) -> None:
    mine, other = net.areas()
    net.login(ALL)
    (first, second), ports = _stack(net, area_id=mine)
    for device, area in ((first, mine), (second, other)):
        net.db.execute(update(RackDevice).where(RackDevice.id == device).values(area_id=area))
    net.db.commit()
    net.login([*READER, "Netz.Reader", *SOURCES], "rack-a")
    path = f"{CHECK}/geraete/{first}/zuordnung"
    net.send("put", path, {"read_port": "2/1/1", "port_id": ports[0][3]}, 403)
    net.send("put", path, {"read_port": "1/1/49", "port_id": ports[0][3]})
    net.send("put", path, {"read_port": "1/1/49"})


def _stack(world: World, **more: Any) -> tuple[list[int], list[list[int]]]:
    first, ports = _switch(world, "SW-1", 1, serial="SN-1", **more)
    second, others = _switch(world, "SW-2", 2, serial="SN-2", **more)
    body = {
        "name": "Stack A",
        "members": [
            {"device_id": first, "number": 1, "master": True},
            {"device_id": second, "number": 2, "master": False},
        ],
    }
    world.send("post", "/stack", body)
    host(world, "9901", "stack-a", "SN-2")
    read(world, "9901", [port("1/1/49", 20), port("2/1/1", 30)])
    sync(world)
    return [first, second], [ports, others]


@pytest.mark.db
def test_a_member_may_have_its_own_source(net: World) -> None:
    (first, second), ports = _stack(net)
    link = {"read_port": "1/1/49", "port_id": ports[0][4]}
    net.send("put", f"{CHECK}/geraete/{first}/zuordnung", link)
    gate = RackVlanReading(kind="fortigate", key="S-7", name="switch-07", serial="S-7")
    net.db.add(gate)
    net.db.commit()
    gate_id = gate.id
    host(net, "9902", "stack-b")
    store_items(
        net.db,
        [
            TextItem(key, value([port("1/1/49", 20)]), int(now_utc().timestamp()), False)
            for key in ("9901", "9902")
        ],
        now_utc(),
    )
    net.db.commit()
    # Die eigene Quelle des einen lässt dem anderen die des Stacks samt der Zuordnung
    path = f"{CHECK}/geraete/{second}/quelle"
    net.send("put", path, {"choice": "quelle", "reading_id": gate_id})
    one = net.send("get", f"{CHECK}/geraete/{first}")
    assert one["source"]["stack"] and one["by_hand"] == {"1/1/49": ports[0][4]}
    assert net.send("get", f"{CHECK}/geraete/{second}")["source"]["kind"] == "fortigate"
    sync(net)
    assert net.send("get", f"{CHECK}/geraete/{first}")["by_hand"]
    # Eine neue für den ganzen Stack löst auch die des Mitglieds ab: nur, wer beide sehen darf
    other = net.db.scalar(select(RackVlanReading.id).where(RackVlanReading.key == "9902"))
    whole = {"choice": "quelle", "reading_id": other}
    net.login([*ADMIN, *NETZ, "Monitoring.Reader"])
    net.send("put", f"{CHECK}/geraete/{first}/quelle", whole, 403)
    net.login(ALL)
    net.send("put", path, whole)
    assert [row["source"]["id"] for row in check(net)["switches"]] == [other, other]


@pytest.mark.db
def test_another_kind_of_device_frees_the_source(net: World) -> None:
    device, _ = _switch(net, "SW-1", 1)
    host(net, "9901", "eins")
    read(net, "9901", [port("1", 20)])
    reading = net.db.scalar(select(RackVlanReading.id))
    path = f"{CHECK}/geraete/{device}/quelle"
    net.send("put", path, {"choice": "quelle", "reading_id": reading})
    net.db.expire_all()
    row = net.db.get_one(RackDevice, device)
    body = {"name": "SW-1", "kind": "server", "units": 1, "area_id": row.area_id}
    net.send("put", f"/geraete/{device}", body)
    net.db.expire_all()
    assert net.db.scalar(select(RackVlanSource.id)) is None


@pytest.mark.db
def test_one_broken_time_does_not_stop_the_others(net: World) -> None:
    now = now_utc()
    for hostid, clock in (("9901", 10**18), ("9902", -(10**15)), ("9903", int(now.timestamp()))):
        host(net, hostid, hostid)
        items = [TextItem(hostid, value([port("1", 20)]), clock, False)]
        others = [
            TextItem(row.key, "", 0, False) for row in net.db.scalars(select(RackVlanReading))
        ]
        store_items(net.db, [*items, *others], now)
        net.db.commit()
    rows = {row.key: row for row in net.db.scalars(select(RackVlanReading))}
    assert rows["9903"].read_at is not None and rows["9901"].read_at is None


@pytest.mark.db
def test_a_decision_during_the_job_counts(net: World, monkeypatch: pytest.MonkeyPatch) -> None:
    device, ports = linked(net)
    _set(net, device, ports[:1], untagged=_vlan(net, 20))
    read(net, "9901", [port("1", 30)])
    sync(net)
    net.db.execute(delete(RackVlanFinding))
    net.db.commit()
    row = check(net)["deviations"][0]
    real = vlan_sync._changes
    calls: list[int] = []

    def between(*args: Any) -> Any:
        out = real(*args)
        if not calls:
            calls.append(1)
            net.db.rollback()
            body = {"action": "lassen", "value": row["value"], "reason": "x"}
            net.send("post", f"{CHECK}/anschluesse/{row['id']}", body)
        return out

    monkeypatch.setattr(vlan_sync, "_changes", between)
    refresh_findings(net.db, now_utc())
    assert calls and net.db.scalar(select(RackVlanFinding.port_id)) is None
    monkeypatch.setattr(vlan_sync, "_changes", real)
    # Ändert sich das Gelesene und kommt dann wieder, gilt „bewusst so lassen“ nicht mehr
    assert check(net)["deviations"][0]["kept"]
    for vlan in (40, 30):
        read(net, "9901", [port("1", vlan)])
        refresh_findings(net.db, now_utc())
    assert check(net)["deviations"][0]["kept"] is None


@pytest.mark.db
def test_a_source_in_use_is_not_cleaned_up(net: World) -> None:
    host(net, "9901", "eins")
    read(net, "9901", [port("1", 20)])
    reading = net.db.scalar(select(RackVlanReading.id)) or 0
    net.db.commit()
    with get_sessionmaker()() as other:
        assert hold_reading(other, reading)
        # Zabbix meldet den Host gerade nicht mehr
        store_items(net.db, [], now_utc())
        net.db.commit()
        other.commit()
    assert net.db.scalar(select(RackVlanReading.id)) == reading
    store_items(net.db, [], now_utc())
    net.db.commit()
    assert not hold_reading(net.db, reading)


@pytest.mark.db
def test_only_filled_ports_differ(net: World) -> None:
    device, ports = linked(net)
    work = _vlan(net, 20)
    _vlan(net, 30)
    _set(net, device, ports[:1], untagged=work)
    read(net, "9901", [port("1", 30), port("2", 20), port("3", 20, "30"), port("4", 1)])
    sync(net)
    found = net.send("get", f"{CHECK}/geraete/{device}")
    assert [row["port"] for row in found["deviations"]] == ["1"]
    assert [row["port"] for row in found["offers"]] == ["2", "3"]
    assert found["hint"] == {"ports": 2, "devices": 1} and found["open"] == 1
    assert len(list(net.db.scalars(select(RackVlanFinding)))) == 1
    # Einen einzeln übernehmen, einen bewusst leer lassen
    second, third = found["offers"]
    take = {"action": "uebernehmen", "value": second["value"]}
    net.send("post", f"{CHECK}/anschluesse/{second['id']}", take)
    leave = {"action": "lassen", "value": third["value"], "reason": "Umbau"}
    net.send("post", f"{CHECK}/anschluesse/{third['id']}", leave)
    after = net.send("get", f"{CHECK}/geraete/{device}")
    assert after["offers"] == [] and after["hint"] is None
    assert [row["port"] for row in after["deviations"] if row["kept"]] == ["3"]
    net.send(
        "post",
        f"{CHECK}/anschluesse/{third['id']}",
        {"action": "oeffnen", "value": third["value"]},
    )
    assert net.send("get", f"{CHECK}/geraete/{device}")["hint"] == {"ports": 1, "devices": 1}


def _free_stack(world: World, *areas: int) -> tuple[list[int], list[list[int]], int]:
    """Zwei Switches als Stack und dazu eine freie Quelle mit demselben Namen"""
    own, other = ({"area_id": area} for area in areas) if areas else ({}, {})
    first, ports = _switch(world, "SW-1", 1, **own)
    second, others = _switch(world, "SW-2", 2, **other)
    members = [
        {"device_id": first, "number": 1, "master": True},
        {"device_id": second, "number": 2, "master": False},
    ]
    world.send("post", "/stack", {"name": "Stack-A", "members": members})
    host(world, "9901", "stack-a")
    read(world, "9901", [port("1/1/1", 20), port("1/1/2", 60, "20"), port("2/1/1", 60, "20")])
    sync(world)
    reading = world.db.scalars(select(RackVlanReading.id)).one()
    return [first, second], [ports, others], reading


@pytest.mark.db
def test_take_a_whole_stack_at_once(net: World) -> None:
    (first, second), _, reading = _free_stack(net)
    site = _own_site(net)
    _vlan(net, 20, site_id=site)
    seen = net.send("get", f"{CHECK}/geraete/{second}")
    assert seen["source"] is None and seen["suggestion"]["reading_id"] == reading
    assert seen["hint"] == {"ports": 3, "devices": 2}
    path = f"{CHECK}/geraete/{second}/angebot"
    net.send("get", path, code=409)
    offer = net.send("get", f"{path}?reading_id={reading}")
    assert not offer["linked"] and offer["stack"] == "Stack-A" and offer["site"]["id"] == site
    assert offer["missing"] == [{"number": 60, "name": "V60"}]
    big = offer["groups"][0]
    assert big["found"]["untagged"] == "60" and big["missing"] == [60] and not big["problem"]
    assert [(row["device_id"], row["names"]) for row in big["ports"]] == [
        (first, ["2"]),
        (second, ["1"]),
    ]
    # Ansehen verknüpft noch nichts
    assert net.db.scalars(select(RackVlanSource)).first() is None

    picks = {"items": [{"number": 60, "name": "Drucker"}], "site_id": site}
    body = take_all(net, second, reading_id=reading)
    stale = {**body, "devices": [{**body["devices"][0], "value": "alt"}], "vlans": picks}
    net.send("post", path, stale, 409)
    # Alles oder nichts: weder verknüpft noch angelegt
    net.db.expire_all()
    assert net.db.scalars(select(RackVlanSource)).first() is None
    assert [row["number"] for row in net.send("get", "/api/netz/vlans")["vlans"]] == [20]

    assert net.send("post", path, {**body, "vlans": picks}) == {"count": 3, "vlans": 1, "left": 0}
    assert _marks(net, first)[:2] == [(20, [], False), (60, [20], False)]
    assert _marks(net, second)[0] == (60, [20], False)
    after = net.send("get", f"{CHECK}/geraete/{first}")
    assert after["source"]["stack"] and after["hint"] is None and after["deviations"] == []


@pytest.mark.db
def test_take_only_with_rights(net: World) -> None:
    mine, other = net.areas()
    net.login(ALL)
    (first, second), _, reading = _free_stack(net, mine, other)
    _vlan(net, 20, area_id=mine)
    body = take_all(net, first, reading_id=reading)
    path = f"{CHECK}/geraete/{first}/angebot"
    picks = {"items": [{"number": 60, "name": "Drucker"}], "area_id": other}

    net.login([*READER, "Netz.Reader", *SOURCES], "rack-a")
    # Die Quelle gilt für den ganzen Stack, der andere Switch gehört jemand anderem
    net.send("post", path, body, 403)
    assert net.send("get", f"{CHECK}/geraete/{first}")["hint"] is None
    net.send("get", f"{CHECK}/geraete/{second}/angebot?reading_id={reading}", code=403)
    # Ohne Zugriff auf die Quelle gibt es sie nicht
    net.login([*READER, "Netz.Reader"], "rack-a")
    net.send("get", f"{path}?reading_id={reading}", code=404)
    net.send("post", path, body, 404)
    assert net.send("get", f"{CHECK}/geraete/{first}")["hint"] is None

    net.login(ALL)
    source = {"choice": "quelle", "reading_id": reading}
    net.send("put", f"{CHECK}/geraete/{first}/quelle", source)
    net.login([*READER, "Netz.Reader"], "rack-a")
    # Verknüpft: der eigene Switch geht, der fremde nicht, und VLANs anlegen darf nicht jeder
    net.send("post", path, body, 403)
    own = {**body, "devices": [row for row in body["devices"] if row["id"] == first]}
    net.send("post", path, {**own, "vlans": picks}, 403)
    seen = net.send("get", path)
    assert seen["name"] == "" and seen["can_create"]
    assert [row["can_edit"] for row in seen["devices"]] == [True, False]
    own["vlans"] = {**picks, "area_id": mine}
    assert net.send("get", f"{CHECK}/geraete/{first}")["hint"] == {"ports": 2, "devices": 1}
    assert net.send("post", path, own) == {"count": 2, "vlans": 1, "left": 0}
    # Offen ist nur noch der fremde Switch: kein Hinweis, der zu nichts führt
    assert net.send("get", f"{CHECK}/geraete/{first}")["hint"] is None
    net.login([*READER, "Netz.Reader"], "niemand")
    net.send("get", path, code=403)


def _pair(
    world: World, names: tuple[str, ...], *areas: int
) -> tuple[list[int], list[list[int]], int]:
    """Zwei einzelne Switches; am ersten hängt von Hand eine Quelle mit diesen Anschlüssen"""
    more = [{"area_id": area} for area in areas] or [{}, {}]
    first, ports = _switch(world, "SW-1", 1, **more[0])
    second, others = _switch(world, "SW-2", 2, **more[-1])
    host(world, "9901", "stack-a")
    read(world, "9901", [port(name, 20) for name in names])
    reading = world.db.scalars(select(RackVlanReading.id)).one()
    choice = {"choice": "quelle", "reading_id": reading}
    world.send("put", f"{CHECK}/geraete/{first}/quelle", choice)
    return [first, second], [ports, others], reading


def _join(world: World, devices: list[int]) -> int:
    members = [
        {"device_id": key, "number": number, "master": number == 1}
        for number, key in enumerate(devices, 1)
    ]
    return int(world.send("post", "/stack", {"name": "Stapel", "members": members})["id"])


@pytest.mark.db
def test_a_new_stack_takes_over_the_source(net: World) -> None:
    (first, second), ports, reading = _pair(net, ("1/1", "1/49", "2/1"))
    path = f"{CHECK}/geraete/{first}"
    link = {"read_port": "1/49", "port_id": ports[0][4]}
    net.send("put", f"{path}/zuordnung", link)
    seen = net.send("get", path)
    assert seen["stack_members"] == [1, 2] and not seen["source"]["stack"]
    assert net.send("get", f"{CHECK}/geraete/{second}")["stack_members"] == []
    _join(net, [first, second])
    for key in (first, second):
        seen = net.send("get", f"{CHECK}/geraete/{key}")
        assert seen["source"]["id"] == reading and seen["source"]["stack"]
        assert seen["by_hand"] == {"1/49": ports[0][4]}
        assert seen["loose"] == [] and seen["stack_members"] == []
    assert [row.object_type for row in _log(net, "rack_vlans.quelle")].count("rack_stack") == 1
    sync(net)
    assert net.send("get", f"{CHECK}/geraete/{second}")["source"]["stack"]


@pytest.mark.db
def test_the_source_survives_the_end_of_the_stack(net: World) -> None:
    (first, second), ports, reading = _pair(net, ("1/1", "1/49", "2/1", "2/49"))
    for number in (1, 2, 3):
        stack = _join(net, [first, second])
        if number == 1:
            for key, name, own in ((first, "1/49", ports[0]), (second, "2/49", ports[1])):
                link = {"read_port": name, "port_id": own[4]}
                net.send("put", f"{CHECK}/geraete/{key}/zuordnung", link)
        net.send("delete", f"/stack/{stack}")
        sync(net)
        seen = net.send("get", f"{CHECK}/geraete/{first}")
        assert seen["source"]["id"] == reading and not seen["source"]["stack"]
        assert seen["by_hand"] == {"1/49": ports[0][4]}
        assert net.send("get", f"{CHECK}/geraete/{second}")["source"] is None


@pytest.mark.db
def test_the_source_goes_back_to_where_it_was_used(net: World) -> None:
    """Auch wenn ein anderer der Master ist"""
    (first, second), ports, reading = _pair(net, ("1/1", "2/1", "2/49"))
    link = {"read_port": "2/49", "port_id": ports[0][4]}
    net.send("put", f"{CHECK}/geraete/{first}/zuordnung", link)
    stack = _join(net, [second, first])
    assert net.send("get", f"{CHECK}/geraete/{second}")["source"]["stack"]
    net.send("delete", f"/stack/{stack}")
    seen = net.send("get", f"{CHECK}/geraete/{first}")
    assert seen["source"]["id"] == reading and seen["by_hand"] == {"2/49": ports[0][4]}


@pytest.mark.db
def test_slots_in_the_labels_are_no_members(net: World) -> None:
    (first, _), ports, _ = _pair(net, ("1/1", "2/1", "Trk1"))
    for key, label in zip(ports[0], ("1/1", "2/1"), strict=False):
        net.db.execute(update(RackPort).where(RackPort.id == key).values(label=label))
    net.db.commit()
    seen = net.send("get", f"{CHECK}/geraete/{first}")
    assert [row["name"] for row in seen["loose"]] == ["Trk1"] and seen["stack_members"] == []


@pytest.mark.db
def test_slots_are_no_members(net: World) -> None:
    (first, second), _, _ = _pair(net, ("1/1", "2/1", "3/1"))
    group = net.db.scalars(select(RackPortGroup).where(RackPortGroup.device_id == first)).first()
    assert group is not None
    group.prefix = "1/"
    more = RackPortGroup(device_id=first, kind="kupfer", prefix="2/", side="vorn", rows=1)
    net.db.add(more)
    net.db.flush()
    net.db.add(RackPort(group_id=more.id, number=1))
    net.db.commit()
    seen = net.send("get", f"{CHECK}/geraete/{first}")
    assert seen["loose"] and seen["stack_members"] == []
    _join(net, [first, second])
    assert not net.send("get", f"{CHECK}/geraete/{first}")["source"]["stack"]


@pytest.mark.db
def test_without_seeing_the_source_nobody_shares_it(net: World) -> None:
    mine, _ = net.areas()
    net.login(ALL)
    (first, second), _, reading = _pair(net, ("1/1", "2/1"), mine)
    members = [
        {"device_id": key, "number": number, "master": number == 1}
        for number, key in enumerate((first, second), 1)
    ]
    # Ohne Netz und ohne Monitoring: Der Stack entsteht, die Quelle bleibt, auch beim Auflösen
    net.login(READER, "rack-a")
    stack = net.send("post", "/stack", {"name": "Stapel", "members": members})["id"]
    net.login(ALL)
    assert not net.send("get", f"{CHECK}/geraete/{first}")["source"]["stack"]
    # Einmal speichern holt es nach
    body = {"name": "Stapel", "members": members}
    net.send("put", f"/stack/{stack}", {**body, "known": body})
    assert net.send("get", f"{CHECK}/geraete/{second}")["source"]["stack"]
    net.login(READER, "rack-a")
    net.send("delete", f"/stack/{stack}")
    net.login(ALL)
    assert net.send("get", f"{CHECK}/geraete/{first}")["source"]["id"] == reading


@pytest.mark.db
def test_a_source_of_one_member_stays_there(net: World) -> None:
    """Zabbix überwacht die Mitglieder einzeln, oder am anderen soll nichts gelesen werden"""
    (first, second), _, _ = _pair(net, ("1/1", "1/2"))
    stack = _join(net, [first, second])
    assert not net.send("get", f"{CHECK}/geraete/{first}")["source"]["stack"]
    assert net.send("get", f"{CHECK}/geraete/{second}")["source"] is None
    net.send("delete", f"/stack/{stack}")
    read(net, "9901", [port("1/1", 20), port("2/1", 20)])
    net.send("put", f"{CHECK}/geraete/{second}/quelle", {"choice": "keine"})
    _join(net, [first, second])
    assert not net.send("get", f"{CHECK}/geraete/{first}")["source"]["stack"]
    assert net.send("get", f"{CHECK}/geraete/{second}")["declined"]


@pytest.mark.db
def test_only_who_maintains_all_members_shares_the_source(net: World) -> None:
    mine, other = net.areas()
    net.login(ALL)
    (first, second), _, _ = _pair(net, ("1/1", "2/1", "3/1"), mine, other)
    third, _ = _switch(net, "SW-3", 3, area_id=other)
    net.send("put", f"{CHECK}/geraete/{first}/quelle", {"choice": "keine"})
    stack = _join(net, [second, third])
    reading = net.db.scalars(select(RackVlanReading.id)).one()
    choice = {"choice": "quelle", "reading_id": reading}
    net.send("put", f"{CHECK}/geraete/{first}/quelle", choice)
    old = [
        {"device_id": second, "number": 1, "master": True},
        {"device_id": third, "number": 2, "master": False},
    ]
    body = {
        "name": "Stapel",
        "members": [*old, {"device_id": first, "number": 3, "master": False}],
        "known": {"name": "Stapel", "members": old},
    }
    net.login([*READER, "Netz.Reader", *SOURCES], "rack-a")
    net.send("put", f"/stack/{stack}", body)
    net.login(ALL)
    assert not net.send("get", f"{CHECK}/geraete/{first}")["source"]["stack"]
    assert net.send("get", f"{CHECK}/geraete/{second}")["source"] is None
