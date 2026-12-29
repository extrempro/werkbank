"""SSIDs der Access Points, VLANs an ihrem Switch-Anschluss, RADIUS und Betrieb."""

from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import Engine, event, select

from tests.test_access_points import AP, gate, listing, panel, place
from tests.test_rack_port_vlans import _switch, _vlan
from tests.test_racks import ADMIN, EDITOR, READER, STOCK, World
from tests.test_racks import world as world
from tests.test_vlan_check import ALL, NETZ, _stack, linked, port, read
from tests.test_vlan_check import net as net
from tests.test_vlan_check import sync as sync_vlans
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.fortigate import sample
from werkbank.modules.monitoring.fortigate.client import (
    DeviceConfig,
    FortiGateClient,
    FortiGateError,
    NotAvailableError,
)
from werkbank.modules.monitoring.fortigate.models import FgDevice
from werkbank.modules.monitoring.fortigate.normalize import fetch
from werkbank.modules.monitoring.fortigate.wlan import (
    Setup,
    band,
    number,
    operation,
    ssid,
    vlans,
)
from werkbank.modules.racks.access_point_sync import apply
from werkbank.modules.racks.plan_models import PlanDevice, PlanSsid

GATE = "FortiGate.Reader"
ONE = "FP231F0000000012"


# --- ohne Datenbank -------------------------------------------------------------------------


def core(transport: Any = sample.sample_transport) -> Any:
    config = DeviceConfig("fw-core", "https://fw.example.com", "x")
    return fetch(FortiGateClient(config, transport))


def test_fetch_reads_ssids_without_secrets() -> None:
    asked: dict[str, dict[str, str]] = {}

    def transport(config: DeviceConfig, path: str, params: Any) -> Any:
        asked[path] = dict(params)
        return sample.sample_transport(config, path, params)

    found = core(transport)
    wlan = found.runtime["wlan"]
    assert {item["name"]: (item["bridge"], item["vlan"]) for item in wlan["ssids"]} == {
        "intern": (True, 20),
        "geraete": (True, 30),
        "projekt": (True, 40),
        "gaeste": (False, 0),
    }
    # Das Beispielgerät schickt den Schlüssel trotz der Auswahl; übernommen wird er nie
    assert "geheim" not in str(found) and "passphrase" not in str(found)
    for path, params in asked.items():
        if "wireless-controller" in path:
            assert params["format"] and "pass" not in params["format"]
            assert "key" not in params["format"]
    point = wlan["points"][ONE.lower()]
    # Weder Clients noch Adressen
    assert "00:00:5e" not in str(wlan) and "10.0.90" not in str(wlan)
    assert "client" not in str(wlan)
    assert {item["name"]: item["bands"] for item in point["ssids"]} == {
        "gaeste": ["5 GHz"],
        "geraete": ["2,4 GHz", "5 GHz"],
        "intern": ["2,4 GHz", "5 GHz"],
        "projekt": ["2,4 GHz"],
    }
    # Abweichung am Gerät geht dem Profil vor, je Funkmodul
    own = {item["name"]: item["bands"] for item in wlan["points"]["fp431g0000000021"]["ssids"]}
    assert own == {
        "gaeste": ["5 GHz"],
        "geraete": ["5 GHz"],
        "intern": ["2,4 GHz", "5 GHz"],
    }


def test_unreadable_ssids_do_not_stop_the_rest() -> None:
    def broken(error: Exception) -> Any:
        def transport(config: DeviceConfig, path: str, params: Any) -> Any:
            if "wireless-controller" in path:
                raise error
            return sample.sample_transport(config, path, params)

        return transport

    found = core(broken(FortiGateError("Kein Leserecht.")))
    assert len(found.runtime["access_points"]) == 3 and "SSIDs: Kein Leserecht." in found.notes
    assert found.runtime["wlan"]["ssids"] is None
    assert found.runtime["wlan"]["points"][ONE.lower()]["ssids"] is None
    # Fehlen die Tabellen, ist offen, was ein Access Point ausstrahlt
    found = core(broken(NotAvailableError("weg")))
    assert found.runtime["wlan"]["points"][ONE.lower()]["ssids"] is None


def test_values() -> None:
    assert vlans("41 42") == vlans([{"id": 42}, {"id": 41}, {"id": 0}]) == [41, 42]
    assert vlans([{"name": "a", "vlan-id": "43 44"}]) == [43, 44]
    assert vlans(9999) == vlans(True) == vlans(None) == []
    assert number(0) is None and number(-1) is None and number(True) is None
    assert band("802.11ax-6G", 37) == "6 GHz" and band("802.11ac") == "5 GHz"
    assert band("802.11n,g-only") == "2,4 GHz" and band("", 11) == "2,4 GHz" and band("") == ""
    row = {
        "name": "a",
        "ssid": "A\u202e",
        "vlan-pooling": "hash",
        "vlan-pool": [{"id": 5}, {"id": 6}],
        "vlan-name": [{"name": "team", "vlan-id": 41}],
        "schedule": "always",
        "sae-password": "geheim",
    }
    shaped = ssid(row)
    assert shaped is not None and shaped["ssid"] == "A" and shaped["schedule"] == ""
    assert shaped["pool"] == [5, 6] and shaped["named"] == [41] and "geheim" not in str(shaped)
    assert ssid({**row, "mesh-backhaul": "enable"}) is None and ssid({"ssid": "x"}) is None
    # Nur ganze Zahlen, nur eine Ebene, Steuerzeichen auch in Texten nicht
    assert vlans("12345") == vlans([[5]]) == []
    odd = ssid({"name": "a", "schedule": "x\x00 \u202eabc"})
    assert odd is not None and odd["schedule"] == "x abc"
    # Verwaiste Namen: lieber „nicht gelesen“ als zu wenig
    profile = [{"name": "p", "radio-1": {"mode": "ap", "vap-all": "manual", "vaps": ["weg"]}}]
    assert Setup([], [], profile, []).ssids_of({"ap_profile": "p"}) is None
    run = operation({"lldp": [{"system_name": "a"}, {"system_name": "b"}], "wan_status": "x"})
    assert run["lldp"] is None and run["speed"] is None and run["radios"] == []
    # Adressen bleiben draußen, auch in Freitexten
    lldp = {"system_name": "sw-1", "port_id": "mac 00:00:5e:00:53:01", "port_description": "1:0:4"}
    run = operation({"lldp": [lldp], "last_failure": "10.0.90.12 verloren, 2001:db8::1"})
    assert run["lldp"] == {"switch": "sw-1", "port": "", "text": "1:0:4"}
    assert run["failure"] == "… verloren, …"


def test_odd_answers() -> None:
    """Kaputtes in den Tabellen der SSIDs hält den übrigen Abruf nicht auf."""

    def answer(path: str, rows: Any) -> Any:
        def transport(config: DeviceConfig, asked: str, params: Any) -> Any:
            found = sample.sample_transport(config, asked, params)
            return {**found, "results": rows} if asked.endswith(path) else found

        return core(transport)

    deep: Any = []
    for _ in range(3000):
        deep = [deep]
    row = {"name": "a", "vlan-pooling": "hash", "vlan-pool": deep, "vlan-name": deep}
    found = answer("wireless-controller/vap", [row, {"name": "a\u200b", "ssid": "zwei"}])
    # Nach dem Bereinigen gleich: Es gilt die erste
    assert [(item["name"], item["ssid"]) for item in found.runtime["wlan"]["ssids"]] == [("a", "a")]
    assert len(found.runtime["access_points"]) == 3
    # Mehr, als ein Funkmodul ausstrahlen kann: nicht gelesen
    many = [{"name": f"s{n}"} for n in range(200)]
    radio = {"mode": "ap", "vap-all": "manual", "vaps": many}
    setup = Setup(
        [{**item, "bridge": True} for item in many], [], [{"name": "p", "radio-1": radio}], []
    )
    assert setup.ssids_of({"ap_profile": "p"}) is None


def test_an_unexpected_error_is_noted(monkeypatch: pytest.MonkeyPatch) -> None:
    def fail(*_: Any) -> Any:
        raise RecursionError("geheim")

    monkeypatch.setattr("werkbank.modules.monitoring.fortigate.wlan.read_setup", fail)
    found = core()
    assert len(found.runtime["access_points"]) == 3 and "geheim" not in str(found.notes)
    assert "SSIDs: Die Antwort hat ein unerwartetes Format." in found.notes


# --- mit Datenbank --------------------------------------------------------------------------


def shape(*names: str, **more: Any) -> dict[str, Any]:
    """Ein Access Point mit diesen SSIDs"""
    return {**operation({}), "ssids": [{"name": n, "bands": ["5 GHz"]} for n in names], **more}


def vap(name: str, vlan: int = 0, **more: Any) -> dict[str, Any]:
    shaped = ssid({"name": name, "local-bridging": "enable", "vlanid": vlan})
    assert shaped is not None
    return {**shaped, **more}


def sync(world: World, gate_id: int, point: dict[str, Any], *ssids: dict[str, Any]) -> None:
    item = {"serial": "FP1", "name": "ap-1", "model": "M", "firmware": "7", "online": True}
    wlan = {"ssids": list(ssids), "points": {"fp1": point}}
    apply(world.db, gate_id, [item], now_utc(), wlan)
    world.db.commit()


class Setting:
    """Ein Access Point, angeschlossen an SW-1, Anschluss 1"""

    def __init__(self, world: World) -> None:
        self.world, self.gate = world, gate(world)
        world.login([*ALL, *STOCK], "admin")
        self.switch, self.ports = linked(world)
        self.sockets = panel(world, rack=world.rooms["Rack"], unit=20)[1:]
        self.cable = self.connect(self.ports[0])
        self.air(shape("intern"), vap("intern", 20))
        self.device = listing(world)[1]["FP1"]["id"]
        self.place = place(
            world,
            "AP-1",
            device={"source": "fortigate", "device_id": self.device},
            port_id=self.sockets[0],
        )

    def connect(self, port_id: int) -> int:
        body = {"port_id": self.sockets[0], "other_id": port_id}
        return int(self.world.send("post", "/kabel", body)["id"])

    def air(self, point: dict[str, Any], *ssids: dict[str, Any]) -> None:
        sync(self.world, self.gate, point, *ssids)

    def reads(self, *ports: dict[str, Any], **more: Any) -> None:
        read(self.world, "9901", list(ports), **more)
        sync_vlans(self.world)

    def wlan(self, code: int = 200) -> Any:
        return self.world.send("get", f"{AP}/wlan/{self.place}", None, code)

    def check(self) -> Any:
        found = self.wlan()["check"]
        # Liste und Einzelheiten sagen dasselbe
        row = next(row for row in self.world.send("get", f"{AP}/liste") if row["id"] == self.place)
        assert row["vlans"]["state"] == found["state"]
        assert row["vlans"]["reason"] == found["reason"]
        return found

    def ssid_id(self, name: str) -> int:
        self.world.db.expire_all()
        query = select(PlanSsid.id).where(PlanSsid.name == name)
        return self.world.db.scalars(query).one()


@pytest.fixture
def ap(net: World) -> Iterator[Setting]:
    yield Setting(net)
    net.db.rollback()
    for row in net.db.scalars(select(FgDevice)).all():
        net.db.delete(row)
    net.db.commit()


def needs(check: Any) -> dict[int, str | None]:
    return {need["vlan"]: need["present"] for need in check["needs"]}


@pytest.mark.db
def test_vlans_at_the_port(ap: Setting) -> None:
    _vlan(ap.world, 20, "Arbeitsplätze")
    _vlan(ap.world, 10, "Verwaltung")
    ap.air(
        shape("intern", "geraete", "gaeste"),
        vap("intern", 20),
        vap("geraete", 30, schedule="Betriebszeit"),
        vap("gaeste", bridge=False),
    )
    ap.reads(port("1/1/1", 10, "20,50"), port("1/1/2", 10, "20,30"))
    found = ap.check()
    assert found["state"] == "fehlt" and found["port"] == "SW-1, Anschluss 1"
    # Der Tunnel braucht hier kein VLAN, der Zeitplan ändert nichts am Bedarf
    assert needs(found) == {0: "liegt_an", 20: "liegt_an", 30: "fehlt"}
    assert [need["text"] for need in found["needs"]] == ["10 Verwaltung", "20 Arbeitsplätze", "30"]
    assert found["needs"][2]["why"] == ["SSID geraete"]
    assert found["more"] == ["50"] and found["read_at"]
    rows = ap.world.send("get", f"{AP}/liste")
    assert next(row for row in rows if row["id"] == ap.place)["vlans"]["missing"] == ["30"]
    sheet = sheet_rows(ap.world.send("post", f"{AP}/export", {}))
    assert sheet[0][-1] == "Nötige VLANs" and sheet[1][-1] == "fehlt: 30"
    data = {row["ssid"]: row for row in ap.wlan()["ssids"]}
    assert data["gaeste"]["vlans"] == [] and not data["gaeste"]["bridge"]
    assert data["geraete"]["schedule"] == "Betriebszeit"

    # Liegt nur untagged an: Der Access Point schickt es mit Kennzeichnung
    ap.reads(port("1/1/1", 20, "30"))
    assert needs(ap.check()) == {0: "liegt_an", 20: "nur_untagged", 30: "liegt_an"}
    ap.reads(port("1/1/1", 10, "20,30"))
    assert ap.check()["state"] == "liegt_an"
    # Nichts untagged: Die Verwaltung kommt nicht an
    ap.reads(port("1/1/1", None, "20,30"))
    found = ap.check()
    assert needs(found)[0] == "fehlt" and found["needs"][0]["text"] == ""
    # Verwaltung mit eigener Nummer, und VLAN-Pools zählen ganz
    ap.air(shape("intern", mgmt_vlan=99), vap("intern", 20, pool=[21, 22]))
    ap.reads(port("1/1/1", None, "21,99"))
    assert needs(ap.check()) == {21: "liegt_an", 22: "fehlt", 99: "liegt_an"}


@pytest.mark.db
def test_reasons_when_it_cannot_be_checked(ap: Setting) -> None:
    def reason() -> str:
        found = ap.check()
        assert found["state"] == "nicht_pruefbar"
        # Was nötig wäre, steht trotzdem da, aber ohne Ergebnis
        assert all(need["present"] is None for need in found["needs"])
        return str(found["reason"])

    assert "keine VLANs gelesen" in reason()
    good = port("1/1/1", 10, "20")
    ap.reads(good, ago=timedelta(hours=30))
    assert "vor mehr als einem Tag" in reason()
    ap.reads(good, complete=False)
    assert "nicht vollständig" in reason()
    ap.reads(port("1/1/2", 10))
    assert "keinen gelesenen Anschluss" in reason()
    ap.reads(good)
    assert ap.check()["state"] == "liegt_an"
    ap.air(shape("intern", mesh=True), vap("intern", 20))
    assert "Mesh" in reason()
    # Nur die SSIDs ließen sich nicht lesen: Die bisherigen gelten weiter
    ap.air({**shape(), "ssids": None})
    assert ap.check()["state"] == "liegt_an"
    ap.air(shape("neu"), vap("intern", 20))
    assert "SSIDs" in reason() and ap.wlan()["ssids"] is None
    ap.air(shape("intern"), vap("intern", 20))
    apply(ap.world.db, ap.gate, None, now_utc())
    ap.world.db.commit()
    assert "ließ sich zuletzt nicht lesen" in reason()
    ap.air(shape("intern"), vap("intern", 20))
    ap.world.send("delete", f"/kabel/{ap.cable}")
    assert "kein Kabel zum Switch" in reason()
    server = ap.world.device(
        "SRV-1", "server", place={"rack_id": ap.world.rooms["Rack"], "unit": 30}
    )
    groups = {"groups": [{"kind": "kupfer", "count": 1}]}
    ap.world.send("put", f"/geraete/{server}/anschluesse", groups)
    detail = ap.world.send("get", f"/geraete/{server}")
    ap.connect(detail["ports"][0]["ports"][0]["id"])
    assert "das ist kein Switch" in reason()
    ap.world.send("put", f"{AP}/{ap.place}", {"name": "AP-1", "port_id": None})
    assert "kein Anschluss am Patchfeld" in reason()
    # Ohne Platz steht das Gerät mit Minus in der Liste
    ap.world.send("delete", f"{AP}/{ap.place}")
    ap.place = -ap.device
    assert "noch keinen Platz" in reason()


@pytest.mark.db
def test_reported_neighbour(ap: Setting) -> None:
    ap.reads(port("1/1/1", 10, "20"), port("1/1/2", 10, "20"))
    other, _ = _switch(ap.world, "SW-9", 5)

    def said(switch: str, name: str, text: str = "") -> tuple[str, str]:
        lldp = {"switch": switch, "port": name, "text": text}
        ap.air(shape("intern", lldp=lldp), vap("intern", 20))
        run = ap.wlan()["run"]
        return run["neighbour_state"], ap.check()["state"]

    assert said("SW-1", "1/1/1") == ("passt", "liegt_an")
    assert said("sw-1.example.com", "Port", "Port 1") == ("passt", "liegt_an")
    assert said("SW-1", "port2") == ("weicht_ab", "nicht_pruefbar")
    assert "anderen Anschluss" in ap.check()["reason"]
    assert said("SW-9", "1") == ("weicht_ab", "nicht_pruefbar")
    # Unbekannt oder nicht eindeutig: kein Urteil, der eingetragene Weg gilt
    for switch, name, text in (
        ("fremd", "1", ""),
        ("SW-1", "mac 00:00:5e:00:53:01", ""),
        ("SW-1", "1", "Port 2"),
        ("", "1", ""),
    ):
        assert said(switch, name, text) == ("", "liegt_an")
    assert other


@pytest.mark.db
def test_a_member_of_a_stack(net: World) -> None:
    (_, second), (_, others) = _stack(net)
    assert second
    gate_id = gate(net)
    net.login([*ALL, *STOCK], "admin")
    try:
        sockets = panel(net, rack=net.rooms["Rack"], unit=20)[1:]
        net.send("post", "/kabel", {"port_id": sockets[0], "other_id": others[0]})
        for name, state in (("2/1/1", "passt"), ("1/1/1", "weicht_ab")):
            lldp = {"switch": "stack-a", "port": name, "text": ""}
            sync(net, gate_id, shape("intern", lldp=lldp), vap("intern", 30))
            if name == "2/1/1":
                device = {"source": "fortigate", "device_id": listing(net)[1]["FP1"]["id"]}
                ap_id = place(net, "AP-1", device=device, port_id=sockets[0])
            found = net.send("get", f"{AP}/wlan/{ap_id}")
            assert found["run"]["neighbour_state"] == state
    finally:
        net.db.rollback()
        net.db.delete(net.db.get_one(FgDevice, gate_id))
        net.db.commit()


@pytest.mark.db
def test_radius(ap: Setting) -> None:
    project = vap("projekt", 40, radius=True, named=[41])
    ap.air(shape("projekt"), project)
    ap.reads(port("1/1/1", 10, "40,41,42"))
    _vlan(ap.world, 42, "Projekt B")
    found = ap.check()
    # Noch nicht hinterlegt: Was in der FortiGate steht, zählt schon, der Rest ist offen
    assert found["state"] == "teilweise" and found["unclear"] == ["projekt"]
    assert needs(found) == {0: "liegt_an", 40: "liegt_an", 41: "liegt_an"}
    assert found["more"] == ["42 Projekt B"]
    row = ap.ssid_id("projekt")
    url = f"{AP}/ssids/{row}/radius"
    offer = ap.world.send("get", url)
    assert offer["firewall"] == "fw-core" and offer["picked"] == [41]
    assert {one["number"]: one["text"] for one in offer["choices"]} == {
        41: "41",
        42: "42 Projekt B",
    }
    ap.world.send("put", url, {"vlans": [43, 42, 42]})
    found = ap.check()
    assert found["state"] == "fehlt"
    assert needs(found) == {0: "liegt_an", 40: "liegt_an", 42: "liegt_an", 43: "fehlt"}
    assert found["needs"][3]["why"] == ["SSID projekt, über RADIUS"]
    radius = ap.wlan()["ssids"][0]["radius"]
    assert [one["number"] for one in radius["vlans"]] == [42, 43] and radius["by"]
    # Bleibt beim nächsten Abruf, auch wenn sich die SSID ändert
    ap.air(shape("projekt"), {**project, "vlan": 44})
    assert 43 in needs(ap.check()) and 44 in needs(ap.check())
    ap.world.send("put", url, {"vlans": []})
    assert ap.check()["unclear"] == []
    ap.world.send("put", url, {"vlans": None})
    assert ap.check()["unclear"] == ["projekt"]
    log = ap.world.db.scalars(select(AuditLog).where(AuditLog.action == "ssid.radius_vlans")).all()
    assert len(log) >= 3
    assert log[-1].object_type == "ssid" and "fw-core" in str(log[-1].details)
    for wrong in ({}, {"vlans": [0]}, {"vlans": [4095]}, {"vlans": ["x"]}, {"vlans": [1] * 201}):
        ap.world.send("put", url, wrong, 422)
    # An einer SSID ohne RADIUS gibt es nichts zu hinterlegen
    ap.air(shape("projekt"), {**project, "radius": False})
    ap.world.send("put", url, {"vlans": [42]}, 404)
    ap.world.send("get", f"{AP}/ssids/999999/radius", None, 404)


@pytest.mark.db
def test_who_sees_what(ap: Setting) -> None:
    ap.air(shape("projekt"), vap("projekt", 40, radius=True))
    ap.reads(port("1/1/1", 10))
    url = f"{AP}/ssids/{ap.ssid_id('projekt')}/radius"
    body = {"vlans": [42]}

    def listed() -> Any:
        rows = ap.world.send("get", f"{AP}/liste")
        return next(row for row in rows if row["id"] == ap.place)["vlans"]

    _vlan(ap.world, 40, "Projekte")
    assert ap.wlan()["ssids"][0]["vlans"][0]["text"] == "40 Projekte"
    # Ohne „FortiGate“ keine SSIDs, auch nicht mit Verwaltung der Racks und „Netz“
    ap.world.login([*ADMIN, *NETZ], "ohne-gate")
    ap.wlan(403)
    ap.world.send("get", url, None, 403)
    ap.world.send("put", url, body, 403)
    assert listed() is None
    sheet = sheet_rows(ap.world.send("post", f"{AP}/export", {}))
    assert "Nötige VLANs" not in sheet[0]
    # Ohne „Netz“ die SSIDs, aber keinen Abgleich
    ap.world.login([*ADMIN, GATE], "ohne-netz")
    found = ap.wlan()
    assert found["check"] is None and not found["can_edit"]
    # Den Namen des VLANs gibt es nur mit „Netz“, die Nummer kommt aus der FortiGate
    assert found["ssids"][0]["vlans"] == [{"number": 40, "text": "40"}]
    assert found["run"]["neighbour_state"] == "" and listed() is None
    ap.world.send("get", url, None, 403)
    ap.world.send("put", url, body, 403)
    # Nur lesen, auch mit Pflegerecht, sobald es Bereiche gibt und keiner der eigene ist
    ap.world.areas()
    for roles in (READER, EDITOR):
        ap.world.login([*roles, "Netz.Reader", GATE], "nur-lesen")
        found = ap.wlan()
        assert found["check"]["state"] == "fehlt" and not found["can_edit"]
        ap.world.send("put", url, body, 403)
    # Der Bestand allein und die FortiGate allein reichen nicht
    for roles in (STOCK, [GATE], ["Netz.Admin", GATE], [*STOCK, *NETZ, GATE]):
        ap.world.login(roles, "anders")
        ap.wlan(403)
        ap.world.send("put", url, body, 403)
    # Geräte ohne Platz sieht nur die IT, auch nicht über die Nummer
    ap.world.login([*ADMIN, *NETZ, GATE], "admin")
    ap.world.send("delete", f"{AP}/{ap.place}")
    ap.place = -ap.device
    ap.wlan()
    ap.world.login([*READER, "Netz.Reader", GATE], "nur-lesen")
    ap.wlan(404)


@pytest.mark.db
def test_nothing_reported(ap: Setting) -> None:
    empty = place(ap.world, "AP-2")
    assert ap.world.send("get", f"{AP}/wlan/{empty}") is None
    by_hand = place(ap.world, "AP-3", device={"source": "hand", "serial": "FP9"})
    assert ap.world.send("get", f"{AP}/wlan/{by_hand}") is None
    rows = {row["id"]: row for row in ap.world.send("get", f"{AP}/liste")}
    assert rows[empty]["vlans"] is None and rows[by_hand]["vlans"] is None
    ap.world.send("get", f"{AP}/wlan/999999", None, 404)
    # SSIDs, die es nicht mehr gibt, verschwinden; eine leere Liste nimmt nichts weg
    ap.air(shape("a"), vap("a"), vap("b"))
    ap.air(shape("a"), vap("a"))
    ap.air(shape("a"))
    assert ap.world.db.scalars(select(PlanSsid.name)).all() == ["a"]
    ap.world.db.delete(ap.world.db.get_one(FgDevice, ap.gate))
    ap.world.db.commit()
    assert ap.world.db.scalars(select(PlanSsid)).all() == []
    ap.world.db.expire_all()
    assert ap.world.db.get_one(PlanDevice, ap.device).wlan is not None
    assert ap.wlan() is None
    ap.world.db.add(FgDevice(id=ap.gate, name="fw-core", url="https://x", token_encrypted="x"))  # noqa: S106
    ap.world.db.commit()


@pytest.mark.db
def test_ssids_that_cannot_be_stored(ap: Setting) -> None:
    """Die Access Points selbst gelten trotzdem, die bisherigen SSIDs bleiben."""
    ap.air(shape("intern", failure="neu"), {**vap("intern", 30), "ssid": "x" * 5000})
    row = ap.world.db.scalars(select(PlanSsid)).one()
    assert (row.ssid, row.vlan) == ("intern", 20)
    device = ap.world.db.get_one(PlanDevice, ap.device)
    assert device.state == "online" and device.wlan is not None
    assert device.wlan["failure"] == "neu"


@pytest.mark.db
def test_reported_data_is_loaded_at_once(ap: Setting) -> None:
    """Nicht je Gerät eine eigene Abfrage, und nur dort, wo es gebraucht wird."""
    asked: list[str] = []

    def note(_c: Any, _cur: Any, statement: str, *_: Any) -> None:
        if "plan_devices.wlan" in statement:
            asked.append(statement)

    event.listen(Engine, "before_cursor_execute", note)
    try:
        ap.world.send("get", f"{AP}/liste")
        assert len(asked) == 1
        ap.world.send("get", AP)
        assert len(asked) == 1
    finally:
        event.remove(Engine, "before_cursor_execute", note)
