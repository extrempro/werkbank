"""Genutzte Adressen übernehmen: Gerät finden, was sicher ist, Rechte, alles oder nichts."""

import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from tests.test_admin_settings import settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_rack_addresses import NETZ, ZONE, Nets, _wipe
from tests.test_racks import ADMIN
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgSnapshot
from werkbank.modules.monitoring.zabbix.models import ZbxArea, ZbxAreaGrant, ZbxHost, ZbxHostLink
from werkbank.modules.network.models import NetHost, NetRecord, NetZone
from werkbank.modules.network.used_hosts import Catalog, gate_addresses, host_addresses
from werkbank.modules.racks.models import RackDevice, RackStack

USED = "/api/netz/genutzt"
ALL = [*ADMIN, *NETZ, "Bestand.Reader", "Monitoring.Reader", "FortiGate.Reader"]


def test_names_with_and_without_domain() -> None:
    known = Catalog()
    known.add(("rack", 1), "sw-01", "")
    known.add(("rack", 2), "SRV-02.a.example", "SN2")
    assert known.named(["SW-01.a.example."]) == {("rack", 1)}
    assert known.named(["srv-02"]) == known.named(["srv-02.a.example"]) == {("rack", 2)}
    # Andere Domain, leerer Name, nur ein Teil des Namens: nicht dasselbe Gerät
    assert known.named(["srv-02.b.example", "", "sw-0"]) == set()
    assert known.with_serial == {("rack", 2)}


def test_strange_interfaces() -> None:
    rows = [
        {"address": " 2001:DB8::1 "},
        {"address": "name.example"},
        {},
        "x",
        {"address": None},
        {"address": "fe80::1%eth0"},
    ]
    assert host_addresses(rows) == {"2001:db8::1"}
    assert host_addresses(None) == set()


class Used(Nets):
    def zabbix(self, hostid: str, name: str, *lasts: int, **more: Any) -> None:
        interfaces = [{"address": f"10.0.0.{last}"} for last in lasts]
        row = ZbxHost(
            hostid=hostid, host=name, name=name, interfaces=interfaces, groups=[], templates=[]
        )
        for key, value in more.items():
            setattr(row, key, value)
        self.db.add(row)
        self.db.commit()

    def gate(self, name: str, serial: str, address: str, *peers: str) -> int:
        row = FgDevice(name=name, url="https://fw.example.com", token_encrypted="x")  # noqa: S106
        row.runtime = {
            "serial": serial,
            "ha_peers": [{"serial": peer, "hostname": peer} for peer in peers],
        }
        row.runtime_at = now_utc()
        self.db.add(row)
        self.db.flush()
        data = {"interfaces": [{"name": "port1", "ip": address}, {"ip": "0.0.0"}, "x"]}
        now = now_utc()
        self.db.add(FgSnapshot(device_id=row.id, taken_at=now, seen_at=now, digest="a", data=data))
        self.db.commit()
        return row.id

    def dns(self, name: str, last: int) -> None:
        zone = self.db.scalars(select(NetZone.id).where(NetZone.name == ZONE)).one()
        self.db.add(NetRecord(zone_id=zone, name=name, type="A", value=f"10.0.0.{last}"))
        self.db.commit()

    def rows(self) -> dict[str, Any]:
        """Je letzter Stelle; am Netz und über allen Netzen dasselbe"""
        listed = self.send("get", USED)
        detail = self.send("get", f"/api/netz/netze/{self.subnet}")
        assert listed["rows"] == detail["used"] and listed["total"] == detail["used_total"] == len(
            listed["rows"]
        )
        return {row["address"].rsplit(".", 1)[1]: row for row in detail["used"]}

    def take(self, *rows: dict[str, Any], code: int = 200) -> Any:
        body = [
            {"subnet_id": self.subnet, **row, "address": f"10.0.0.{row['address']}"} for row in rows
        ]
        return self.send("post", USED, {"rows": body}, code)


@pytest.fixture
def used(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Used]:
    def clean() -> None:
        db_session.rollback()
        for table in (ZbxAreaGrant, ZbxArea, ZbxHostLink, ZbxHost, FgSnapshot, FgDevice):
            db_session.execute(delete(table))
        db_session.commit()
        _wipe(db_session)

    clean()
    world = Used(db_session, client_for(make_app(settings_with_key(tmp_path))))
    world.login(ALL)
    yield world
    clean()


def rack(device: int) -> dict[str, Any]:
    return {"source": "rack", "id": device}


@pytest.mark.db
def test_what_is_certain(used: Used) -> None:
    serial = used.device("sw-01", "switch", serial="SN-1")
    stock = used.hardware("lager-01", serial="SN-2")
    manual = used.hardware("lager-02")
    used.zabbix("1", "ganz-anders", 20, serial="sn-1")
    used.zabbix("2", "x", 21, serial="SN-2")
    used.zabbix("3", "y", 22)
    used.db.add(ZbxHostLink(hostid="3", hardware_id=manual.id))
    used.db.commit()
    rows = used.rows()
    assert {key: row["level"] for key, row in rows.items()} == dict.fromkeys(
        ("20", "21", "22"), "sicher"
    )
    assert (rows["20"]["name"], rows["20"]["device"]["id"]) == ("sw-01", serial)
    assert rows["20"]["reason"] == "Gleiche Seriennummer in Zabbix und Werkbank"
    assert (rows["21"]["device"]["source"], rows["21"]["device"]["id"]) == ("bestand", stock.id)
    assert rows["22"]["reason"] == "Im IT-Monitoring von Hand diesem Gerät zugeordnet"


@pytest.mark.db
def test_inventory_and_rack_count_once(used: Used) -> None:
    """Dasselbe Gerät im Rack und im IT-Bestand: das Rack-Gerät, mit der Nummer aus dem Bestand"""
    stock = used.hardware("sw-02", serial="SN-5")
    device = used.device("sw-02", "switch")
    used.db.get_one(RackDevice, device).hardware_id = stock.id
    used.db.commit()
    used.zabbix("1", "sw-02", 20, serial="SN-5")
    row = used.rows()["20"]
    assert (row["level"], row["device"]["source"], row["device"]["id"]) == (
        "sicher",
        "rack",
        device,
    )


@pytest.mark.db
def test_what_is_only_a_guess(used: Used) -> None:
    used.device("sw-01", "switch")
    used.device("sw-02", "switch", serial="SN-2")
    used.device("srv-03", serial="SN-3")
    for name in ("doppelt.a.example", "doppelt.b.example"):
        used.device(name)
    # Gleicher Name, auch mit Domain
    used.zabbix("1", "sw-01.example.com", 20)
    # Gleicher Name, aber beide mit verschiedener Seriennummer
    used.zabbix("2", "sw-02", 21, serial="SN-99")
    # In Zabbix abgeschaltet
    used.zabbix("3", "srv-03", 22, serial="SN-3", monitored=False)
    used.zabbix("4", "doppelt", 23)
    used.zabbix("5", "vm-01", 24)
    used.dns("sw-01", 25)
    used.dns("unbekannt", 26)
    rows = used.rows()
    assert {key: row["level"] for key, row in rows.items()} == {
        "20": "vermutet",
        "21": "ohne",
        "22": "vermutet",
        "23": "mehrere",
        "24": "ohne",
        "25": "vermutet",
        "26": "ohne",
    }
    assert rows["22"]["reason"] == "Der Host ist in Zabbix abgeschaltet"
    assert len(rows["23"]["choices"]) == 2 and rows["23"]["device"] is None
    assert (rows["24"]["name"], rows["24"]["reason"]) == ("vm-01", "Name aus Zabbix")
    assert rows["25"]["reason"] == "Gleicher Name im DNS"
    assert (rows["26"]["name"], rows["26"]["reason"]) == ("unbekannt", "Name aus dem DNS")


@pytest.mark.db
def test_never_certain_when_sources_disagree(used: Used) -> None:
    used.device("sw-01", "switch", serial="SN-1")
    used.device("sw-02", "switch", serial="SN-2")
    used.device("sw-03", "switch", serial="SN-3")
    used.zabbix("1", "a", 20, 21, 22, serial="SN-1")
    used.zabbix("2", "b", 20, serial="SN-2")
    used.zabbix("3", "c", 21)
    # Eine Seriennummer an zwei Hosts
    used.zabbix("4", "d", 23, serial="SN-3")
    used.zabbix("5", "e", 24, serial="SN-3")
    rows = used.rows()
    assert [rows[key]["level"] for key in ("20", "21", "22", "23", "24")] == [
        "mehrere",
        "vermutet",
        "sicher",
        "vermutet",
        "vermutet",
    ]


@pytest.mark.db
def test_gateways(used: Used) -> None:
    device = used.device("fw-01", "switch", serial="FGT000000001")
    used.db.get_one(RackDevice, device).kind = "firewall"
    used.db.commit()
    used.gate("fw-01", "FGT000000001", "10.0.0.1/24")
    used.gate("fw-02", "FGT000000002", "10.0.0.2/24")
    used.gate("fw-ha", "FGT000000003", "10.0.0.3/24", "FGT000000003", "FGT000000004")
    member = used.device("fw-ha-a", "switch", serial="FGT000000003")
    used.db.get_one(RackDevice, member).kind = "firewall"
    used.db.commit()
    rows = used.rows()
    row = rows["1"]
    assert (row["level"], row["gateway"], row["device"]["id"]) == ("sicher", True, device)
    assert row["reason"] == "Interface port1 dieser FortiGate"
    # Ohne Rack-Gerät bleibt der Name der FortiGate
    assert (rows["2"]["level"], rows["2"]["name"]) == ("ohne", "fw-02")
    # HA: nie sicher, auch wenn nur eins der beiden Geräte eingetragen ist
    assert (rows["3"]["level"], rows["3"]["device"]["id"]) == ("vermutet", member)
    # Auch ohne Eintrag gilt die Adresse als belegt
    assert used.send("get", f"/api/netz/netze/{used.subnet}")["next_free"] != "10.0.0.1"
    # Ohne „FortiGate lesen“ nur, dass etwas die Adresse hat
    used.login([*ADMIN, *NETZ], "ohne-fg")
    row = used.rows()["1"]
    assert (row["level"], row["gateway"], row["name"], row["device"]) == ("ohne", False, "", None)
    assert "port1" not in str(row) and "ortiGate" not in str(row)
    # Abgeschaltet abgerufen: zählt nicht mehr
    for gate in used.db.scalars(select(FgDevice)):
        gate.enabled = False
    used.db.commit()
    assert gate_addresses(used.db) == {}


@pytest.mark.db
def test_rights_hide_names_and_devices(used: Used) -> None:
    device = used.device("geheim-sw", "switch", serial="SN-1")
    used.device("offen-sw", "switch")
    used.zabbix("1", "geheim-host", 20, 21, serial="SN-1")
    used.dns("offen-sw", 21)
    # Ohne IT-Monitoring: kein Name, kein Gerät, auch wenn die Person das Gerät sonst sieht
    used.login([*ADMIN, *NETZ], "ohne-monitoring")
    rows = used.rows()
    assert rows["20"]["level"] == "ohne" and "nicht sichtbar" in rows["20"]["reason"]
    assert "geheim" not in str(rows)
    # Ein eigener Hinweis aus dem DNS bleibt ein Vorschlag
    assert (rows["21"]["level"], rows["21"]["name"]) == ("vermutet", "offen-sw")
    # Mit IT-Monitoring, aber ohne „Racks & Kabel“ und IT-Bestand: der Name des Hosts
    used.login([*NETZ, "Monitoring.Reader"], "ohne-racks")
    rows = used.rows()
    assert (rows["20"]["level"], rows["20"]["name"]) == ("ohne", "geheim-host")
    assert "geheim-sw" not in str(rows)
    used.take({"address": 20, "name": "x", "device": rack(device)}, code=403)
    # Nur lesen: nichts zu übernehmen
    used.login(["Netz.Reader"], "nur-lesen")
    assert used.send("get", USED) == {"rows": [], "total": 0}
    used.take({"address": 20, "name": "x"}, code=403)


@pytest.mark.db
def test_take(used: Used) -> None:
    device = used.device("sw-01", "switch", serial="SN-1")
    other = used.device("srv-5", serial="SN-5")
    used.gate("fw", "FGT000000001", "10.0.0.1/24")
    used.zabbix("1", "sw-01", 20, serial="SN-1")
    used.zabbix("2", "srv", 5, serial="SN-5")
    used.zabbix("3", "vm", 6)
    rows = used.rows()
    # Eingetragen und ohne Gerät: nur mit sicherem Gerät dabei, der Name bleibt
    assert (rows["5"]["host_id"], rows["5"]["name"]) == (used.hosts[5], "srv-5")
    assert "6" not in rows
    before = used.db.scalar(select(func.count(AuditLog.id)))
    out = used.take(
        {"address": 20, "name": "sw-01", "device": rack(device)},
        {"address": 1, "name": "fw", "kind": "gateway"},
        {"address": 5, "host_id": used.hosts[5], "device": rack(other)},
    )
    assert out == {"count": 3, "devices": 2}
    used.db.expire_all()
    hosts = {row.address: row for row in used.db.scalars(select(NetHost))}
    assert hosts["10.0.0.20"].rack_device_id == device
    assert (hosts["10.0.0.1"].kind, hosts["10.0.0.1"].rack_device_id) == ("gateway", None)
    assert (hosts["10.0.0.5"].name, hosts["10.0.0.5"].rack_device_id) == ("srv-5", other)
    # Ein Eintrag im Audit-Log, Verlauf an der Adresse und am Gerät
    assert used.db.scalar(select(func.count(AuditLog.id))) == (before or 0) + 1
    last = used.db.scalars(select(AuditLog).order_by(AuditLog.id.desc())).first()
    assert last is not None and last.action == "netz_adresse.genutzte_uebernommen"
    assert f"(neu, Rack-Gerät Nr. {device})" in str(last.details)
    assert f"(nur das Gerät, Rack-Gerät Nr. {other})" in str(last.details)
    assert "eingetragen" in used.history("10.0.0.20")
    assert "sw-01" in str(used.shown(device)) or "10.0.0.20" in used.shown(device)
    assert used.rows() == {}


@pytest.mark.db
def test_all_or_nothing(used: Used) -> None:
    device = used.device("sw-01", "switch")
    good = {"address": 20, "name": "neu", "device": rack(device)}
    count = used.db.scalar(select(func.count(NetHost.id)))
    for bad, code in (
        ({"address": 5, "name": "schon da"}, 409),
        ({"address": 21, "name": " "}, 422),
        ({"address": 21, "name": "x", "device": rack(2_000_000_000)}, 422),
        ({"address": 21, "name": "x", "device": {"source": "bestand", "id": 2_000_000_000}}, 422),
        ({"address": 21, "name": "x", "subnet_id": 2_000_000_000}, 404),
        ({"address": 5, "host_id": used.hosts[5]}, 422),
        ({"address": 6, "host_id": used.hosts[5], "device": rack(device)}, 409),
        ({"address": 5, "host_id": 2_000_000_000, "device": rack(device)}, 409),
        ({"address": 20, "name": "doppelt"}, 422),
        ({"address": 999, "name": "x"}, 422),
    ):
        used.take(good, bad, code=code)
        assert used.db.scalar(select(func.count(NetHost.id))) == count, bad
    # Inzwischen hat jemand ein Gerät verknüpft
    used.link(device, 5)
    text = used.take({"address": 5, "host_id": used.hosts[5], "device": rack(device)}, code=409)
    assert "inzwischen ein Gerät verknüpft" in text["detail"]
    used.send("post", USED, {"rows": []}, 422)


@pytest.mark.db
def test_only_own_areas(used: Used) -> None:
    """Gezeigt und übernommen wird nur in Netzen, die die Person pflegt"""
    used.zabbix("1", "vm", 20)
    used.areas()
    used.login([*NETZ[:2], "Monitoring.Reader"], "rack-a")
    assert used.send("get", USED)["rows"] == []
    used.take({"address": 20, "name": "x"}, code=403)


@pytest.mark.db
def test_dhcp_and_network_address_stay_out(used: Used) -> None:
    from werkbank.modules.network.models import NetSubnet

    used.device("srv-7", serial="SN-7")
    net = used.db.get_one(NetSubnet, used.subnet)
    net.dhcp_from, net.dhcp_to = "10.0.0.7", "10.0.0.30"
    used.db.commit()
    used.zabbix("1", "pc", 0, 7, 20, 255, serial="SN-7")
    assert used.rows() == {}


@pytest.mark.db
def test_placeholder_serials_and_dns(used: Used) -> None:
    """„N/A“ ist keine Seriennummer, und ein DNS-Name kann der Seriennummer widersprechen"""
    used.device("srv-a", serial="N/A")
    used.device("srv-b", serial="SN-2")
    used.device("srv-c")
    used.zabbix("1", "drucker", 20, serial="n/a")
    used.zabbix("2", "srv-b", 21, 22, serial="SN-2")
    used.dns("srv-c", 21)
    used.dns("irgendwas", 22)
    rows = used.rows()
    assert (rows["20"]["level"], rows["20"]["name"]) == ("ohne", "drucker")
    assert (rows["21"]["level"], rows["21"]["reason"]) == (
        "vermutet",
        "Das DNS nennt ein anderes Gerät",
    )
    assert rows["22"]["level"] == "sicher"


@pytest.mark.db
def test_too_many_choices(used: Used) -> None:
    for number in range(11):
        used.device(f"srv.{number}.example")
    used.zabbix("1", "srv", 20)
    row = used.rows()["20"]
    assert (row["level"], row["choices"], row["reason"]) == ("ohne", [], "Name aus Zabbix")


@pytest.mark.db
def test_reason_tells_nothing_about_hidden_devices(used: Used) -> None:
    used.device("srv-a")
    used.zabbix("1", "srv-a", 20)
    used.zabbix("2", "srv-b", 21)
    used.login([*NETZ, "Monitoring.Reader"], "ohne-racks")
    rows = used.rows()
    assert rows["20"]["reason"] == rows["21"]["reason"] == "Name aus Zabbix"


@pytest.mark.db
def test_area_grant_needs_the_role(used: Used) -> None:
    """Die Freigabe für einen Monitoring-Bereich zählt nur mit dem Recht „IT-Monitoring“"""
    used.zabbix("1", "geheim-host", 20)
    used.login([*NETZ, "Monitoring.Reader"], "monitoring-weg")
    area = ZbxArea(name="Alle", all_groups=True)
    used.db.add(area)
    used.db.flush()
    user = uuid.UUID(used.user("monitoring-weg"))
    used.db.add(ZbxAreaGrant(area_id=area.id, user_id=user, role="lesen"))
    used.db.commit()
    assert used.rows()["20"]["name"] == "geheim-host"
    used.login(NETZ, "monitoring-weg")
    assert "geheim" not in str(used.rows())


@pytest.mark.db
def test_retired_and_reserved(used: Used) -> None:
    stock = used.hardware("alt", serial="SN-1", status="ausgemustert")
    device = used.device("sw-alt", "switch")
    used.db.get_one(RackDevice, device).hardware_id = stock.id
    used.db.get_one(NetHost, used.hosts[5]).kind = "reserviert"
    used.db.commit()
    used.zabbix("1", "x", 20, serial="SN-1")
    assert used.rows()["20"]["level"] == "ohne"
    used.take({"address": 5, "host_id": used.hosts[5], "device": rack(device)}, code=409)


def _cluster(used: Used, address: str = "10.0.0.1/24", *, both: bool = True) -> list[int]:
    nodes = []
    for name, serial in [("fw-a", "FGT0000000001"), ("fw-b", "FGT0000000002")][: 1 + both]:
        nodes.append(used.device(name, "switch", serial=serial))
        used.db.get_one(RackDevice, nodes[-1]).kind = "firewall"
    used.db.commit()
    used.gate("Zentrale", "FGT0000000002", address, "FGT0000000001", "FGT0000000002")
    return nodes


@pytest.mark.db
def test_addresses_of_a_cluster(used: Used) -> None:
    """Interfaces gehören dem Cluster, die eigene Adresse eines Knotens bleibt an ihm"""
    first, second = _cluster(used)
    used.zabbix("1", "fw-zentrale", 1, serial="FGT0000000002")
    used.zabbix("2", "fw-b", 27)
    used.dns("fw-a", 1)
    used.dns("fw-b", 1)
    rows = used.rows()
    shared, own = rows["1"], rows["27"]
    assert (shared["level"], shared["name"], shared["gateway"]) == ("sicher", "Zentrale", True)
    assert shared["reason"] == "Interface port1 dieses Clusters" and shared["choices"] == []
    assert shared["device"]["id"] == first
    assert shared["device"]["group"] == {"kind": "cluster", "name": "fw-a / fw-b", "shared": True}
    assert (own["level"], own["name"], own["device"]["id"]) == ("vermutet", "fw-b", second)
    assert own["device"]["group"]["shared"] is False
    used.take(
        {"address": 1, "name": "fw", "kind": "gateway", "device": rack(first)},
        {"address": 27, "name": "fw-b", "device": rack(second)},
    )
    # Danach steht es an der Adresse genauso
    hosts = used.send("get", f"/api/netz/netze/{used.subnet}")["hosts"]
    devices: dict[str, Any] = {row["address"]: (row["behind"] or {}).get("device") for row in hosts}
    assert devices["10.0.0.1"]["group"]["shared"] is True
    assert devices["10.0.0.27"]["group"]["shared"] is False
    # Ohne „FortiGate lesen“ bleibt offen, ob die Adresse gemeinsam ist
    used.login([*ADMIN, *NETZ])
    hosts = used.send("get", f"/api/netz/netze/{used.subnet}")["hosts"]
    found = next(row for row in hosts if row["address"] == "10.0.0.1")
    assert found["behind"]["device"]["group"]["shared"] is None


@pytest.mark.db
def test_a_cluster_needs_all_rights(used: Used) -> None:
    _cluster(used)
    used.login([*ADMIN, *NETZ])
    assert "Cluster" not in str(used.rows())
    # Ohne „Racks & Kabel“ kein Wort über Geräte und Cluster
    used.login([*NETZ, "FortiGate.Reader"])
    row = used.rows()["1"]
    assert (row["level"], row["device"], row["choices"]) == ("ohne", None, [])
    assert "fw-a" not in str(row)


@pytest.mark.db
def test_half_a_cluster_is_no_cluster(used: Used) -> None:
    (only,) = _cluster(used, both=False)
    row = used.rows()["1"]
    assert (row["level"], row["device"]["id"], row["device"]["group"]) == ("vermutet", only, None)
    assert "nicht alle Knoten sind eingetragen" in row["reason"]


@pytest.mark.db
def test_two_nodes_report_the_same_address(used: Used) -> None:
    first, _ = _cluster(used)
    used.zabbix("1", "a", 9, serial="FGT0000000001")
    used.zabbix("2", "b", 9, serial="FGT0000000002")
    row = used.rows()["9"]
    assert (row["level"], row["device"]["id"], row["name"]) == ("sicher", first, "fw-a / fw-b")


def _stack(used: Used) -> dict[str, int]:
    ids = {name: used.device(name, "switch", serial=f"SN-{name}") for name in ("sw-1", "sw-2")}
    stack = RackStack(name="Etage 1")
    used.db.add(stack)
    used.db.flush()
    for number, (name, device) in enumerate(ids.items(), 1):
        row = used.db.get_one(RackDevice, device)
        row.stack_id, row.stack_no, row.stack_master = stack.id, number, name == "sw-2"
    used.db.commit()
    return ids


@pytest.mark.db
def test_addresses_of_a_stack(used: Used) -> None:
    """Ein Host für den ganzen Stack: Die Adresse gehört an den Master, auch wenn Zabbix die
    Seriennummer eines anderen Mitglieds nennt"""
    ids = _stack(used)
    used.zabbix("1", "x", 20, serial="SN-sw-1")
    row = used.rows()["20"]
    assert (row["level"], row["name"], row["device"]["id"]) == ("sicher", "Etage 1", ids["sw-2"])
    assert row["device"]["group"] == {"kind": "stack", "name": "Etage 1", "shared": True}
    # Überwacht Zabbix die Mitglieder einzeln, behält jedes seine Adresse
    used.zabbix("2", "y", 21, serial="SN-sw-2")
    rows = used.rows()
    assert {key: row["device"]["id"] for key, row in rows.items()} == {
        "20": ids["sw-1"],
        "21": ids["sw-2"],
    }
    assert not rows["20"]["device"]["group"]["shared"]


@pytest.mark.db
def test_a_stack_by_its_name(used: Used) -> None:
    ids = _stack(used)
    used.zabbix("1", "etage 1", 20)
    used.dns("sw-1", 21)
    rows = used.rows()
    assert (rows["20"]["level"], rows["20"]["device"]["id"]) == ("vermutet", ids["sw-2"])
    assert rows["21"]["device"]["id"] == ids["sw-1"]


@pytest.mark.db
def test_hidden_devices_are_only_something(used: Used) -> None:
    """Wer nur eins der beiden Rechte hat, erfährt nicht, dass es ein weiteres Gerät gibt"""
    used.device("srv-1")
    used.hardware("srv-1")
    used.device("sw-9", "switch", serial="SN-9")
    used.hardware("pc-9")
    used.zabbix("1", "srv-1", 20)
    used.zabbix("2", "x", 21, serial="SN-9")
    used.dns("pc-9", 21)
    rows = used.rows()
    assert rows["20"]["level"] == "mehrere"
    assert rows["21"]["reason"] == "Das DNS nennt ein anderes Gerät"
    used.login([role for role in ALL if role != "Bestand.Reader"])
    rows = used.rows()
    assert (rows["20"]["level"], rows["20"]["choices"]) == ("vermutet", [])
    assert rows["20"]["reason"] == rows["21"]["reason"] == "Noch etwas anderes meldet diese Adresse"


@pytest.mark.db
def test_a_member_by_its_own_name(used: Used) -> None:
    """Nennen Zabbix oder DNS genau einen Knoten, kann es seine eigene Adresse sein"""
    _, second = _cluster(used)
    ids = _stack(used)
    used.dns("fw-b", 1)
    # Auch mit Zusatz; die Domain zählt nicht
    used.zabbix("1", "sw-1-mgmt.intern.example", 20, serial="SN-sw-1")
    rows = used.rows()
    for last, device in (("1", second), ("20", ids["sw-1"])):
        assert (rows[last]["level"], rows[last]["device"]["id"]) == ("vermutet", device)
        assert "passt nur zu diesem Gerät" in rows[last]["reason"]
        assert rows[last]["name"] == rows[last]["device"]["name"]


@pytest.mark.db
def test_only_the_own_cluster_counts(used: Used) -> None:
    """Was eine andere, abgeschaltete FortiGate über dieselben Geräte sagt, zählt nicht"""
    _, second = _cluster(used, "10.0.1.1/24")
    used.db.execute(update(FgDevice).values(enabled=False))
    used.gate("Solo", "FGT0000000002", "10.0.0.2/24")
    row = used.rows()["2"]
    assert (row["level"], row["device"]["id"]) == ("sicher", second)
    used.take({"address": 2, "name": "solo", "device": rack(second)})
    hosts = used.send("get", f"/api/netz/netze/{used.subnet}")["hosts"]
    found = next(row for row in hosts if row["address"] == "10.0.0.2")
    assert found["behind"]["device"]["group"]["shared"] is False


@pytest.mark.db
def test_a_missing_third_node(used: Used) -> None:
    nodes = _cluster(used, "10.0.1.1/24")
    used.db.execute(delete(FgSnapshot))
    used.db.execute(delete(FgDevice))
    serials = [f"FGT000000000{number}" for number in (1, 2, 3)]
    used.gate("Zentrale", serials[0], "10.0.0.1/24", *serials)
    row = used.rows()["1"]
    assert (row["level"], row["device"]["id"]) == ("vermutet", nodes[0])
    assert "nicht alle Knoten sind eingetragen" in row["reason"]


@pytest.mark.db
def test_retired_devices_share_nothing(used: Used) -> None:
    ids = _stack(used)
    gone = used.hardware("alt", serial="SN-sw-2")
    gone.status = "ausgemustert"
    used.db.get_one(RackDevice, ids["sw-2"]).hardware_id = gone.id
    used.db.commit()
    used.zabbix("1", "x", 20, serial="SN-sw-1")
    used.zabbix("2", "Etage 1", 21)
    rows = used.rows()
    assert (rows["20"]["level"], rows["20"]["device"]["id"]) == ("sicher", ids["sw-1"])
    assert rows["21"]["device"] is None


@pytest.mark.db
def test_hidden_hosts_of_a_stack_change_nothing(used: Used) -> None:
    """Wer nur einen Teil der Hosts sieht, merkt nicht, ob es zum Stack noch einen gibt"""
    _stack(used)
    used.zabbix("1", "x", 20, serial="SN-sw-1", groups=[{"id": "7", "name": "Offen"}])
    area = ZbxArea(name="Offen", groups=[{"id": "7", "name": "Offen"}])
    used.db.add(area)
    used.db.flush()
    used.login([*ADMIN, *NETZ, "Monitoring.Reader"], "monitoring-teil")
    user = uuid.UUID(used.user("monitoring-teil"))
    used.db.add(ZbxAreaGrant(area_id=area.id, user_id=user, role="lesen"))
    used.db.commit()
    before = used.rows()["20"]
    assert before["level"] == "vermutet" and not before["device"]["group"]["shared"]
    used.zabbix("2", "y", 40, serial="SN-sw-2")
    assert used.rows()["20"] == before
