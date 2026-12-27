"""IT-Monitoring, FortiGate: Abruf, Auswertung, Aufbewahrung, API und Verwaltung.

Alle Konfigurationen sind erfunden (werkbank/modules/monitoring/fortigate/sample.py).
"""

import copy
import ipaddress
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, admin, settings_with_key
from tests.test_auth import client_for, login_as, make_app
from tests.xlsx_util import sheet_rows
from werkbank.config import Settings
from werkbank.core.app_settings import FORTIGATE_KEY, encrypt_secret
from werkbank.core.models import AppSetting, AuditLog, Job, JobStatus
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.fortigate import analysis, collector, sample
from werkbank.modules.monitoring.fortigate import api as fortigate_api
from werkbank.modules.monitoring.fortigate.admin import get_fortigate_transport
from werkbank.modules.monitoring.fortigate.client import (
    DeviceConfig,
    FortiGateClient,
    FortiGateError,
    valid_url,
)
from werkbank.modules.monitoring.fortigate.config import months_ago
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgRun, FgSnapshot
from werkbank.modules.monitoring.fortigate.normalize import cidr, digest, fetch, interface_ip
from werkbank.modules.monitoring.fortigate.notifications import fortigate_notifications

BASE = "/api/monitoring/fortigate"
ADMIN = "/api/admin/settings/fortigate"


def fetched(name: str) -> Any:
    config = DeviceConfig(name=name, url=f"https://{name}.example.com", token="t")  # noqa: S106
    return fetch(FortiGateClient(config, sample.sample_transport))


# --- ohne Datenbank ------------------------------------------------------------------------


def test_url_and_shapes() -> None:
    assert valid_url("https://fw-edge.example.com")
    assert valid_url("https://fw-edge.example.com:8443/")
    assert not valid_url("http://fw-edge.example.com")
    assert not valid_url("https://fw-edge.example.com/api/v2")
    assert not valid_url("https://user:pw@fw-edge.example.com")
    assert cidr("10.0.0.0 255.255.255.0") == "10.0.0.0/24"
    assert cidr("kaputt") == "kaputt"
    assert interface_ip("10.20.0.1 255.255.0.0") == "10.20.0.1/16"
    assert interface_ip("0.0.0.0 0.0.0.0") == ""


def test_fetch_normalizes_and_keeps_order() -> None:
    edge = fetched("fw-edge")
    assert [p["id"] for p in edge.config["policies"]] == [15, 12, 7, 18]
    first = edge.config["policies"][0]
    assert first["srcaddr"] == ["Netz-Standort-B"] and first["nat"] is True
    assert edge.config["policies"][3]["profiles"] == {
        "web": "Standard",
        "ips": "Standard",
        "ssl": "certificate-inspection",
    }
    by_name = {a["name"]: a for a in edge.config["addresses"]}
    assert by_name["Netz-Buero"] == {
        "name": "Netz-Buero",
        "type": "ipmask",
        "fabric": True,
        "interface": "",
        "comment": "",
        "value": "10.20.30.0/24",
    }
    assert edge.config["fabric"]["unification"] == "default"
    assert edge.runtime["version"] == "v7.6.1"
    assert edge.runtime["hits"]["12"]["hits"] == 1284302
    assert len(edge.runtime["ha_peers"]) == 2
    # Fehlende freiwillige Endpunkte stehen als Hinweis da, der Abruf bleibt gültig
    branch = fetched("fw-standort-b")
    assert branch.runtime["ha_peers"] == []
    assert digest(edge.config) == digest(copy.deepcopy(edge.config))


def test_missing_required_list_fails() -> None:
    def broken(config: DeviceConfig, path: str, params: Any) -> Any:
        if path == "cmdb/firewall/policy":
            raise FortiGateError("Zugriff verweigert (HTTP 403).")
        return sample.sample_transport(config, path, params)

    config = DeviceConfig(name="fw-core", url="https://fw-core.example.com", token="t")  # noqa: S106
    with pytest.raises(FortiGateError):
        fetch(FortiGateClient(config, broken))


def test_policy_groups() -> None:
    from werkbank.modules.monitoring.fortigate.groups import policy_groups, policy_sections

    labels = [(1, ""), (2, "A"), (3, ""), (4, "B(4)"), (5, ""), (6, "A"), (7, "C(4)")]
    policies = [{"id": number, "label": label} for number, label in labels]
    # Vor dem ersten Label keine Gruppe; nur die eigene Policy-ID fällt weg; „A“ kommt zweimal vor
    assert policy_groups(policies) == ["", "A", "A", "B", "B", "A", "C(4)"]
    # Ältere Stände kennen das Feld noch nicht
    assert policy_groups([{"id": 1}]) == [""]
    # Abschnitte folgen der Reihenfolge; gleichnamige bleiben getrennt
    assert policy_sections(["", "A", "A", "B", "A"]) == [
        {"name": "", "first": 1, "last": 1},
        {"name": "A", "first": 2, "last": 3},
        {"name": "B", "first": 4, "last": 4},
        {"name": "A", "first": 5, "last": 5},
    ]
    edge = fetched("fw-edge")
    rows = list(analysis.policy_rows("fw-edge", edge.config, edge.runtime))
    assert [row["group"] for row in rows] == ["", "10_INTERNET", "10_INTERNET", "10_INTERNET"]
    assert edge.config["schedules"] == [
        {"name": "bis-Jahresende", "start": "00:00 2026/12/01", "end": "23:59 2026/12/31"}
    ]


def test_ip_and_port_matching() -> None:
    edge = analysis.Resolver(fetched("fw-edge").config)
    ip = ipaddress.IPv4Address("10.20.30.15")
    assert edge.contains_ip("Netz-Buero", ip)
    assert edge.contains_ip("Grp-Server", ip)
    assert not edge.contains_ip("all", ip)  # „all“ würde sonst überall passen
    assert not edge.contains_ip("Netz-Standort-B", ip)
    assert edge.contains_ip("VIP-Fernwartung", ipaddress.IPv4Address("192.0.2.10"))
    assert edge.contains_port("WEB-Dienste", 443, None)
    assert edge.contains_port("WEB-Dienste", 443, "tcp")
    assert not edge.contains_port("WEB-Dienste", 443, "udp")
    assert not edge.contains_port("ALL", 443, None)
    assert edge.is_open_service("ALL") and not edge.is_open_service("HTTPS")
    assert edge.is_open_address("all")
    # Ausnahmen in Gruppen
    config = {
        "addresses": [
            {"name": "netz", "type": "ipmask", "value": "10.0.0.0/24"},
            {"name": "host", "type": "ipmask", "value": "10.0.0.5/32"},
        ],
        "address_groups": [{"name": "g", "members": ["netz"], "exclude": ["host"]}],
    }
    resolver = analysis.Resolver(config)
    assert resolver.contains_ip("g", ipaddress.IPv4Address("10.0.0.6"))
    assert not resolver.contains_ip("g", ipaddress.IPv4Address("10.0.0.5"))
    # Stark verschachtelte Gruppen: jede Gruppe wird je Ebene nur einmal geprüft
    nested = {
        "addresses": [{"name": "host", "type": "ipmask", "value": "10.0.0.5/32"}],
        "address_groups": [
            {
                "name": f"{side}{level}",
                "members": [f"a{level + 1}", f"b{level + 1}"] if level < 14 else ["host"],
            }
            for level in range(15)
            for side in "ab"
        ],
    }
    resolver = analysis.Resolver(nested)
    assert not resolver.contains_ip("a0", ipaddress.IPv4Address("10.0.0.6"))
    assert len(resolver._in_ip) == 30  # 29 Gruppen und das Objekt
    # Bereich und Ziel:Quelle-Ports
    assert analysis.port_ranges({"tcp": "8000-8080 443:1024-65535"}) == [
        ("tcp", 8000, 8080),
        ("tcp", 443, 443),
    ]
    assert analysis.ip_networks({"type": "iprange", "value": "10.0.0.1-10.0.0.2"}) == [
        ipaddress.IPv4Network("10.0.0.1/32"),
        ipaddress.IPv4Network("10.0.0.2/32"),
    ]
    assert analysis.ip_networks({"type": "fqdn", "value": "example.com"}) is None


def test_parse_query() -> None:
    assert analysis.parse_query("10.20.30.15").ip == ipaddress.IPv4Address("10.20.30.15")
    port = analysis.parse_query("443")
    assert port.port == 443 and port.policy_id == 443 and port.proto is None
    tcp = analysis.parse_query("TCP/3389")
    assert tcp.port == 3389 and tcp.proto == "tcp" and tcp.policy_id is None
    assert analysis.parse_query("#12").policy_id == 12
    assert analysis.parse_query("Server").ip is None
    assert analysis.parse_query("   ").empty


def test_policy_rows_marks_open_fields() -> None:
    edge = fetched("fw-edge")
    rows = {r["id"]: r for r in analysis.policy_rows("fw-edge", edge.config, edge.runtime)}
    remote = rows[7]
    assert remote["open"] == {
        "srcintf": False,
        "dstintf": False,
        "srcaddr": True,
        "dstaddr": False,
        "service": True,
    }
    assert remote["nat"] == "VIP" and remote["position"] == 3
    assert rows[12]["nat"] == "SNAT" and rows[12]["open"]["dstaddr"] is True
    assert rows[12]["hits"] == 1284302
    resolver = analysis.Resolver(edge.config)
    assert analysis.policy_matches(rows[12], analysis.parse_query("10.20.30.15"), resolver) == (
        "10.20.30.15 in Quelle"
    )
    assert analysis.policy_matches(rows[7], analysis.parse_query("3389"), resolver) is None
    assert analysis.policy_matches(rows[12], analysis.parse_query("443"), resolver) == (
        "Port 443 im Dienst"
    )
    assert analysis.policy_matches(rows[7], analysis.parse_query("#7"), resolver) == "Policy-ID 7"
    assert analysis.policy_matches(rows[7], analysis.parse_query("altsystem"), resolver) == "Text"


def test_usages_follow_groups() -> None:
    edge = fetched("fw-edge").config
    uses = analysis.usages(edge)
    assert uses["srv-datei"].groups == ["Grp-Server", "Grp-Alt-Buero"]
    assert uses["srv-datei"].policies == []
    assert uses["HTTPS"].groups == ["WEB-Dienste"]
    via = analysis.policies_using("HTTPS", edge, uses)
    assert {(pid, via_group) for pid, _, _, via_group in via} == {(12, True), (18, True)}
    assert "Netz-Gast-alt" not in uses


def test_months_ago() -> None:
    assert months_ago(datetime(2026, 3, 31, tzinfo=UTC), 1) == datetime(2026, 2, 28, tzinfo=UTC)
    assert months_ago(datetime(2026, 1, 15, tzinfo=UTC), 3) == datetime(2025, 10, 15, tzinfo=UTC)
    assert months_ago(datetime(2026, 5, 10, tzinfo=UTC), 36) == datetime(2023, 5, 10, tzinfo=UTC)


# --- mit Datenbank -------------------------------------------------------------------------


@pytest.fixture
def db(migrated_db: None, db_session: Session) -> Session:
    from werkbank.modules.monitoring.fortigate.models import FgException, FgFinding

    for table in (FgException, FgFinding, FgRun, FgSnapshot, FgDevice, AppSetting):
        db_session.execute(delete(table))
    db_session.execute(delete(Job).where(Job.type == collector.FORTIGATE_JOB))
    db_session.commit()
    return db_session


def add_devices(
    db: Session, settings: Settings, names: tuple[str, ...] = tuple(sample.DEVICES)
) -> None:
    for position, name in enumerate(names):
        db.add(
            FgDevice(
                name=name,
                url=f"https://{name}.example.com",
                token_encrypted=encrypt_secret(settings, "geheimes-token"),
                position=position,
                runtime={},
            )
        )
    db.commit()


@pytest.mark.db
def test_collect_stores_only_changes(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    add_devices(db, settings)
    runs = collector.collect(db, settings, transport=sample.sample_transport)
    assert [run.ok for run in runs] == [True, True, True]
    assert all(run.changed for run in runs)
    assert db.scalar(select(func.count()).select_from(FgSnapshot)) == 3
    # Noch nicht fällig: kein neuer Abruf
    assert collector.collect(db, settings, transport=sample.sample_transport) == []
    # Erzwungen, ohne Änderung: kein neuer Stand, aber gesehen
    again = collector.collect(db, settings, force=True, transport=sample.sample_transport)
    assert [run.changed for run in again] == [False, False, False]
    assert db.scalar(select(func.count()).select_from(FgSnapshot)) == 3
    # Eine Änderung am Gerät ergibt einen neuen Stand
    original = sample.DEVICES["fw-core"]["firewall/policy"]
    sample.DEVICES["fw-core"]["firewall/policy"] = [*original, {"policyid": 60, "name": "Neu"}]
    try:
        changed = collector.collect(db, settings, force=True, transport=sample.sample_transport)
    finally:
        sample.DEVICES["fw-core"]["firewall/policy"] = original
    assert [run.changed for run in changed] == [False, True, False]
    assert db.scalar(select(func.count()).select_from(FgSnapshot)) == 4


@pytest.mark.db
def test_new_fields_after_update_are_no_change(db: Session, tmp_path: Path) -> None:
    """Nach einem Update liest die Werkbank neue Felder: neuer Stand, aber keine Änderung am
    Gerät, und Ausnahmen gelten weiter."""
    from werkbank.modules.monitoring.fortigate.models import FgException

    settings = settings_with_key(tmp_path)
    add_devices(db, settings, ("fw-edge",))
    collector.collect(db, settings, transport=sample.sample_transport)
    client = client_for(make_app(settings))
    login_as(client, ["FortiGate.Reader", "FortiGate.Editor"], oid="fg-update")
    rows = client.get(f"{BASE}/findings").json()["rows"]
    key = next(row["key"] for row in rows if row["code"] == "wan_any_internal")
    body = {"key": key, "reason": "bewusst offen", "months": 0}
    assert client.post(f"{BASE}/exceptions", json=body, headers=HEADERS).status_code == 201
    # Stand wie vor dem Update: ohne Label und Zeitpläne
    snapshot = db.scalars(select(FgSnapshot)).one()
    old = copy.deepcopy(snapshot.data)
    old.pop("schedules")
    for policy in old["policies"]:
        policy.pop("label")
    snapshot.data, snapshot.digest = old, digest(old)
    db.commit()
    (run,) = collector.collect(db, settings, force=True, transport=sample.sample_transport)
    assert run.ok and run.changed is False
    assert db.scalar(select(func.count()).select_from(FgSnapshot)) == 2
    assert db.scalar(select(func.count()).select_from(FgException)) == 1
    assert client.get(f"{BASE}/changes").json()["entries"] == []


@pytest.mark.db
def test_unreachable_device_does_not_stop_others(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    add_devices(db, settings, ("fw-edge", "fw-unbekannt"))
    runs = collector.collect(db, settings, transport=sample.sample_transport)
    assert [run.ok for run in runs] == [True, False]
    assert runs[1].error and "fw-unbekannt" in runs[1].error
    # Nach drei Fehlern in Folge meldet die Glocke den Admins
    for _ in range(2):
        collector.collect(db, settings, force=True, transport=sample.sample_transport)
    events = [
        e
        for e in fortigate_notifications(db, settings, now_utc())
        if e.kind == "monitoring.fortigate_fehler"
    ]
    assert [event.title for event in events] == [
        "FortiGate „fw-unbekannt“ lässt sich nicht abrufen"
    ]
    assert events[0].link == "/verwaltung/fortigate"


@pytest.mark.db
def test_token_that_cannot_be_decrypted(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    db.add(
        FgDevice(
            name="fw-edge",
            url="https://fw-edge.example.com",
            token_encrypted="kaputt",  # noqa: S106
            runtime={},
        )
    )
    db.commit()
    run = collector.collect(db, settings, transport=sample.sample_transport)[0]
    assert run.ok is False and "entschlüsseln" in (run.error or "")


@pytest.mark.db
def test_retention_keeps_latest_state(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    add_devices(db, settings, ("fw-edge",))
    collector.collect(db, settings, transport=sample.sample_transport)
    device = db.scalar(select(FgDevice))
    assert device is not None
    old = now_utc() - timedelta(days=200)
    db.add(FgSnapshot(device_id=device.id, taken_at=old, seen_at=old, digest="alt", data={}))
    db.add(FgRun(device_id=device.id, started_at=old, ok=True))
    db.commit()
    assert collector.retention_preview(db, 12) == {"runs": 0, "snapshots": 0}
    assert collector.retention_preview(db, 3) == {"runs": 1, "snapshots": 1}
    # Verkürzung: der nächste Lauf löscht
    from werkbank.core.app_settings import set_setting

    set_setting(db, FORTIGATE_KEY, {"retention_months": 3, "interval_minutes": 60}, None)
    db.commit()
    collector.collect(db, settings, transport=sample.sample_transport)
    assert db.scalar(select(func.count()).select_from(FgSnapshot)) == 1
    assert (
        db.scalar(
            select(func.count())
            .select_from(FgRun)
            .where(FgRun.started_at < old + timedelta(days=1))
        )
        == 0
    )
    # Ist der einzige Stand alt, bleibt er trotzdem (jüngster Stand je Gerät)
    db.execute(delete(FgSnapshot))
    db.add(FgSnapshot(device_id=device.id, taken_at=old, seen_at=old, digest="alt", data={}))
    db.commit()
    assert collector.purge(db, 1) == {"runs": 0, "snapshots": 0}


@pytest.mark.db
def test_api_rights_and_views(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    add_devices(db, settings)
    collector.collect(db, settings, transport=sample.sample_transport)
    client = client_for(make_app(settings))
    login_as(client, ["Monitoring.Reader"], oid="fg-monitoring")
    assert client.get(f"{BASE}/overview").status_code == 403
    login_as(client, ["Werkbank.Admin"], oid="fg-admin-ohne-recht")
    assert client.get(f"{BASE}/policies").status_code == 403
    login_as(client, ["FortiGate.Reader"], oid="fg-leser")
    overview = client.get(f"{BASE}/overview").json()
    assert overview["configured"] is True and overview["can_refresh"] is False
    assert overview["policies"] == 10 and overview["disabled"] == 1 and overview["reachable"] == 3
    assert overview["changes_24h"] == 0
    devices = {d["name"]: d for d in overview["devices"]}
    assert devices["fw-edge"]["fabric"] == "Root" and devices["fw-core"]["fabric"] == "Mitglied"
    assert devices["fw-edge"]["ha"] == "Aktiv-Passiv · 2 Mitglieder"
    assert devices["fw-standort-b"]["ha"] == "kein HA"
    assert "geheimes-token" not in json.dumps(overview)

    everything = client.get(f"{BASE}/policies").json()
    assert everything["total"] == 10 and len(everything["rows"]) == 10
    assert [r["id"] for r in everything["rows"][:4]] == [15, 12, 7, 18]
    assert everything["sections"]["fw-edge"] == [
        {"name": "", "first": 1, "last": 1},
        {"name": "10_INTERNET", "first": 2, "last": 4},
    ]
    contents = everything["contents"]["fw-edge"]
    assert contents["addresses"]["Netz-Buero"] == "10.20.30.0/24"
    assert contents["addresses"]["VIP-Fernwartung"].startswith("192.0.2.")
    assert contents["services"]["ALL"] == "alle Dienste"
    # Suche nach der Gruppe; die Abschnitte zählen weiter alle Policies
    by_group = client.get(f"{BASE}/policies", params={"q": "10_internet"}).json()
    assert [(r["device"], r["id"]) for r in by_group["rows"]] == [
        ("fw-edge", 12),
        ("fw-edge", 7),
        ("fw-edge", 18),
    ]
    assert by_group["sections"] == everything["sections"]
    # Nur Objekte der gelieferten Policies
    assert by_group["contents"]["fw-core"] == {"addresses": {}, "services": {}}
    found = client.get(f"{BASE}/policies", params={"q": "10.20.30.15"}).json()
    assert found["query"] == "ip"
    assert {(r["device"], r["id"]) for r in found["rows"]} == {
        ("fw-edge", 12),
        ("fw-core", 31),
        ("fw-core", 44),
        ("fw-core", 60),
    }
    edge = client.get(f"{BASE}/policies", params={"device": "fw-edge", "action": "accept"}).json()
    assert {r["id"] for r in edge["rows"]} == {15, 12, 7, 18}
    disabled = client.get(f"{BASE}/policies", params={"state": "deaktiviert"}).json()
    assert [r["id"] for r in disabled["rows"]] == [52]
    pair = client.get(f"{BASE}/policies", params={"pair": "lan → server"}).json()
    assert {r["id"] for r in pair["rows"]} == {31, 44, 52}
    assert "lan → server" in pair["pairs"]

    groups = client.get(f"{BASE}/objects", params={"kind": "address_groups"}).json()
    server = next(r for r in groups["rows"] if r["name"] == "Grp-Server")
    assert server["same_value"] is False
    assert {d["device"] for d in server["devices"]} == {"fw-edge", "fw-core", "fw-standort-b"}
    druck = next(m for m in server["member_table"] if m["member"] == "srv-druck")
    assert druck["devices"] == {"fw-edge": True, "fw-core": True, "fw-standort-b": False}
    assert {(u["device"], u["id"]) for u in server["used_in"]} == {("fw-core", 31), ("fw-core", 44)}
    addresses = client.get(f"{BASE}/objects", params={"q": "10.20.30.15"}).json()
    names = {r["name"]: r["match"] for r in addresses["rows"]}
    assert names["srv-datei"] == "ist 10.20.30.15"
    assert names["Netz-Buero"] == "enthält 10.20.30.15"
    assert "all" not in names
    assert addresses["counts"]["addresses"] > 0
    services = client.get(f"{BASE}/objects", params={"kind": "services", "q": "443"}).json()
    assert [r["name"] for r in services["rows"]] == ["HTTPS"]
    assert client.get(f"{BASE}/objects", params={"kind": "unbekannt"}).status_code == 422

    export = client.get(f"{BASE}/policies.xlsx", params={"device": "fw-core"})
    assert export.status_code == 200
    rows = sheet_rows(export.content)
    assert rows[0][:4] == ["Gerät", "Position", "ID", "Gruppe"] and rows[0][-1] == "Kommentar"
    assert any("10_SERVER" in row for row in rows)
    assert any("Buero zu Servern" in " ".join(row) for row in rows)
    assert db.scalar(
        select(func.count()).select_from(AuditLog).where(AuditLog.action == "fortigate.export")
    )
    assert client.post(f"{BASE}/refresh", headers=HEADERS).status_code == 403


@pytest.mark.db
def test_refresh_plans_forced_run(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    client = client_for(make_app(settings))
    login_as(client, ["FortiGate.Reader", "FortiGate.Editor"], oid="fg-bearbeiter")
    assert client.get(f"{BASE}/overview").json()["can_refresh"] is True
    assert client.post(f"{BASE}/refresh", headers=HEADERS).status_code == 200
    assert client.post(f"{BASE}/refresh", headers=HEADERS).status_code == 200
    jobs = db.scalars(
        select(Job).where(Job.type == collector.FORTIGATE_JOB, Job.status == JobStatus.PLANNED)
    ).all()
    assert len(jobs) == 1 and jobs[0].payload == {"force": True}


@pytest.mark.db
def test_admin_devices_settings_and_test(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    client = admin(settings)
    client.app.dependency_overrides[get_fortigate_transport] = lambda: sample.sample_transport  # type: ignore[attr-defined]
    data = client.get(ADMIN).json()
    assert data["interval_minutes"] == 60 and data["retention_months"] == 3
    assert data["analyzer_adom"] == "root" and data["devices"] == []

    body = {"name": "fw-edge", "url": "https://fw-edge.example.com", "token": "geheim-123"}
    assert (
        client.post(f"{ADMIN}/devices", json={**body, "token": ""}, headers=HEADERS).status_code
        == 422
    )
    assert (
        client.post(
            f"{ADMIN}/devices", json={**body, "url": "http://x.example.com"}, headers=HEADERS
        ).status_code
        == 422
    )
    assert (
        client.post(f"{ADMIN}/devices", json={**body, "name": "<b>"}, headers=HEADERS).status_code
        == 422
    )
    created = client.post(f"{ADMIN}/devices", json=body, headers=HEADERS)
    assert created.status_code == 201
    assert "geheim-123" not in created.text
    device = created.json()["devices"][0]
    assert device["token_set"] is True
    assert (
        client.post(
            f"{ADMIN}/devices", json={**body, "name": "FW-EDGE"}, headers=HEADERS
        ).status_code
        == 409
    )
    tested = client.post(f"{ADMIN}/devices/{device['id']}/test", headers=HEADERS)
    assert tested.status_code == 200
    assert tested.json() == {
        "hostname": "fw-edge",
        "model": "FortiGate 200G",
        "version": "v7.6.1",
        "policies": 4,
    }
    # Bearbeiten ohne Token lässt es, wie es ist
    renamed = client.put(
        f"{ADMIN}/devices/{device['id']}",
        json={"name": "fw-edge", "url": "https://fw-edge.example.com:8443", "enabled": False},
        headers=HEADERS,
    ).json()
    assert renamed["devices"][0]["enabled"] is False and renamed["devices"][0]["token_set"] is True

    base = {"interval_minutes": 30, "retention_months": 6}
    assert (
        client.put(ADMIN, json={**base, "interval_minutes": 7}, headers=HEADERS).status_code == 422
    )
    assert (
        client.put(ADMIN, json={**base, "retention_months": 37}, headers=HEADERS).status_code == 422
    )
    no_key = {**base, "analyzer_enabled": True, "analyzer_url": "https://faz.example.com"}
    assert client.put(ADMIN, json=no_key, headers=HEADERS).status_code == 422
    saved = client.put(
        ADMIN,
        json={**no_key, "analyzer_key": "faz-geheim", "analyzer_adom": "root"},
        headers=HEADERS,
    )
    assert saved.status_code == 200
    assert saved.json()["analyzer_key_set"] is True and saved.json()["retention_months"] == 6
    assert "faz-geheim" not in json.dumps(
        db.scalar(select(AppSetting.value).where(AppSetting.key == FORTIGATE_KEY))
    )
    assert (
        client.put(ADMIN, json={**base, "ca_pem": "kein zertifikat"}, headers=HEADERS).status_code
        == 422
    )
    audit = db.scalars(
        select(AuditLog).where(AuditLog.action == "einstellungen.fortigate_geaendert")
    ).all()
    details = audit[-1].details or {}
    assert details["aufbewahrung_monate"] == 6
    assert details["aufbewahrung_monate_vorher"] == 3
    preview = client.get(f"{ADMIN}/retention-preview", params={"months": 1}).json()
    assert preview == {"runs": 0, "snapshots": 0}
    assert client.get(f"{ADMIN}/retention-preview", params={"months": 0}).status_code == 422

    removed = client.delete(f"{ADMIN}/devices/{device['id']}", headers=HEADERS)
    assert removed.status_code == 200 and removed.json()["devices"] == []
    # Nur für Admins
    login_as(client, ["FortiGate.Reader", "FortiGate.Editor"], oid="fg-kein-admin")
    assert client.get(ADMIN).status_code == 403


@pytest.mark.db
def test_sample_endpoint_only_in_tests(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    client = admin(settings)
    assert client.post(f"{BASE}/test/sample", headers=HEADERS).status_code == 204
    assert db.scalar(select(func.count()).select_from(FgDevice)) == 3
    # Ohne Test-Anmeldung (Produktion) gibt es den Endpunkt nicht
    from fastapi import HTTPException

    from werkbank.modules.monitoring.fortigate.api import load_sample

    production = settings_with_key(tmp_path, enable_test_login=False)
    with pytest.raises(HTTPException) as error:
        load_sample(None, db, production)  # type: ignore[arg-type]
    assert error.value.status_code == 404


# --- Phase 2: Fabric-Sync und unbenutzte Objekte ------------------------------------------


def test_unused_respects_switches_and_references() -> None:
    from werkbank.modules.monitoring.fortigate.unused import references, unused

    core = fetched("fw-core").config
    names = {(item.kind, item.name): item.reason for item in unused(core)}
    # nur in der deaktivierten Policy #52
    assert names[("addresses", "test-host-1")].startswith("nur in deaktivierten Einträgen: #52")
    assert ("addresses", "Drucker-Netz") in names
    assert ("addresses", "srv-app") not in names  # über Grp-Server in genutzter Policy
    strict_off = {(i.kind, i.name) for i in unused(core, disabled_is_unused=False)}
    assert ("addresses", "test-host-1") not in strict_off

    edge = fetched("fw-edge").config
    refs = references(edge)
    sources = {ref.source for ref in refs.get("addr", "Netz-Standort-B")}
    assert {"Policy", "Statische Route", "VPN-Selektor"} <= sources
    assert {ref.source for ref in refs.get("addr", "srv-app")} == {"Gruppe", "SD-WAN-Regel"}
    edge_unused = {(i.kind, i.name): i.reason for i in unused(edge)}
    # Grp-Alt-Buero ist unbenutzt, also zählt test-host-1 darin nicht
    assert ("address_groups", "Grp-Alt-Buero") in edge_unused
    assert edge_unused[("addresses", "test-host-1")].startswith("nur in unbenutzten Gruppen")
    loose = {(i.kind, i.name) for i in unused(edge, unused_groups_count=False)}
    assert ("addresses", "test-host-1") not in loose
    # Lokal genutzte Adresse (Local-in) ist nicht unbenutzt
    assert ("addresses", "Netz-Buero") not in edge_unused


def test_fabric_states() -> None:
    from werkbank.modules.monitoring.fortigate.fabric import Entry, device_role, object_state

    edge, core, branch = (fetched(n).config for n in ("fw-edge", "fw-core", "fw-standort-b"))
    roles = {
        "fw-edge": device_role(edge),
        "fw-core": device_role(core),
        "fw-standort-b": device_role(branch),
    }
    assert roles == {"fw-edge": "Quelle", "fw-core": "Sync an", "fw-standort-b": "nur lokal"}
    same = [
        Entry("fw-edge", "10.0.0.0/24", True, True),
        Entry("fw-core", "10.0.0.0/24", True, False),
    ]
    assert object_state(same, roles).label == "synchronisiert (2/2 Geräte)"
    differs = [Entry("fw-edge", "a", True, True), Entry("fw-core", "b", True, True)]
    assert object_state(differs, roles).state == "abweichend"
    missing = [Entry("fw-edge", "a", True, True)]
    assert object_state(missing, roles).state == "abweichend"
    local = [Entry("fw-core", "a", False, True), Entry("fw-standort-b", "b", False, True)]
    state = object_state(local, roles)
    assert state.state == "lokal_mehrfach" and state.candidate is True
    assert object_state([Entry("fw-core", "a", False, False)], roles).state == "lokal"


@pytest.mark.db
def test_unused_since_is_tracked_and_cleared(db: Session, tmp_path: Path) -> None:
    from werkbank.modules.monitoring.fortigate.models import FgUnused

    settings = settings_with_key(tmp_path)
    add_devices(db, settings, ("fw-core",))
    collector.collect(db, settings, transport=sample.sample_transport)
    rows = {r.name: r for r in db.scalars(select(FgUnused))}
    assert {"test-host-1", "Drucker-Netz"} <= set(rows)
    first = rows["Drucker-Netz"].since
    # Weiterer Abruf: das Datum bleibt
    collector.collect(db, settings, force=True, transport=sample.sample_transport)
    assert db.scalar(select(FgUnused.since).where(FgUnused.name == "Drucker-Netz")) == first
    # Wird das Objekt genutzt, fällt es heraus
    original = sample.DEVICES["fw-core"]["firewall/policy"]
    sample.DEVICES["fw-core"]["firewall/policy"] = [
        *original,
        {
            "policyid": 70,
            "name": "Drucker",
            "srcaddr": [{"name": "Drucker-Netz"}],
            "action": "accept",
        },
    ]
    try:
        collector.collect(db, settings, force=True, transport=sample.sample_transport)
    finally:
        sample.DEVICES["fw-core"]["firewall/policy"] = original
    assert db.scalar(select(FgUnused).where(FgUnused.name == "Drucker-Netz")) is None
    # „unbenutzt seit“ fällt nicht unter die Aufbewahrung
    db.execute(
        FgUnused.__table__.update().values(since=now_utc() - timedelta(days=800))  # type: ignore[attr-defined]
    )
    db.commit()
    collector.purge(db, 1)
    db.commit()
    assert (db.scalar(select(func.count()).select_from(FgUnused)) or 0) > 0


@pytest.mark.db
def test_api_unused_and_sync(db: Session, tmp_path: Path) -> None:
    from werkbank.modules.monitoring.fortigate.models import FgUnused

    settings = settings_with_key(tmp_path)
    add_devices(db, settings)
    collector.collect(db, settings, transport=sample.sample_transport)
    client = client_for(make_app(settings))
    login_as(client, ["FortiGate.Reader"], oid="fg-aufraeumer")
    data = client.get(f"{BASE}/unused").json()
    keys = {(r["kind"], r["name"]): r for r in data["rows"]}
    gast = keys[("addresses", "Netz-Gast-alt")]
    assert gast["fabric"] is True and set(gast["devices"]) == {
        "fw-edge",
        "fw-core",
        "fw-standort-b",
    }
    assert ("addresses", "all") not in keys  # Standardobjekt
    assert ("services", "HTTP") not in keys or keys[("services", "HTTP")]
    with_defaults = client.get(f"{BASE}/unused", params={"defaults": "true"}).json()
    assert len(with_defaults["rows"]) >= len(data["rows"])
    # Fabric-Objekt, das auf einem Gerät genutzt wird, ist nicht unbenutzt
    assert ("addresses", "srv-druck") not in keys
    only_core = client.get(
        f"{BASE}/unused", params={"device": "fw-core", "kind": "addresses"}
    ).json()
    assert all("fw-core" in r["devices"] and r["kind"] == "addresses" for r in only_core["rows"])
    # Zeitraum: frisch beobachtet ist noch nicht 30 Tage unbenutzt
    assert client.get(f"{BASE}/unused", params={"days": 30}).json()["rows"] == []
    db.execute(
        FgUnused.__table__.update().values(since=now_utc() - timedelta(days=40))  # type: ignore[attr-defined]
    )
    db.commit()
    assert client.get(f"{BASE}/unused", params={"days": 30}).json()["rows"]
    assert client.get(f"{BASE}/unused", params={"days": 7}).status_code == 422

    listing = client.post(
        f"{BASE}/unused/cleanup.xlsx",
        json={"items": [{"kind": "addresses", "name": "Netz-Gast-alt"}]},
        headers=HEADERS,
    )
    assert listing.status_code == 200
    rows = sheet_rows(listing.content)
    assert len(rows) == 2 and "Netz-Gast-alt" in rows[1]
    assert sheet_rows(client.get(f"{BASE}/unused.xlsx").content)[0][:2] == ["Art", "Name"]

    objects = client.get(f"{BASE}/objects", params={"kind": "address_groups"}).json()
    server = next(r for r in objects["rows"] if r["name"] == "Grp-Server")
    assert server["sync"]["state"] == "abweichend"
    bar = {b["device"]: b for b in objects["sync_bar"]}
    assert bar["fw-edge"]["role"] == "Quelle" and bar["fw-standort-b"]["role"] == "nur lokal"
    assert objects["unused"] > 0
    local = client.get(
        f"{BASE}/objects", params={"kind": "addresses", "sync": "lokal_mehrfach"}
    ).json()
    assert {r["name"] for r in local["rows"]} == {"test-host-1", "Drucker-Netz"}
    overview = client.get(f"{BASE}/overview").json()
    assert len(overview["sync"]) == 3


# --- Befunde und Ausnahmen (Phase 3) -------------------------------------------------------


def _policy(pid: int, **values: Any) -> dict[str, Any]:
    base = {
        "id": pid,
        "name": f"p{pid}",
        "status": True,
        "srcintf": ["lan"],
        "dstintf": ["wan1"],
        "srcaddr": ["Netz-A"],
        "dstaddr": ["all"],
        "service": ["HTTPS"],
        "action": "accept",
        "schedule": "always",
        "log": "all",
        "profiles": {"web": "Standard"},
    }
    return {**base, **values}


def _config(*policies: dict[str, Any]) -> dict[str, Any]:
    return {
        "policies": list(policies),
        "addresses": [
            {"name": "all", "type": "ipmask", "value": "0.0.0.0/0"},
            {"name": "Netz-A", "type": "ipmask", "value": "10.0.0.0/24"},
            {"name": "host-a", "type": "ipmask", "value": "10.0.0.5/32"},
            {"name": "srv", "type": "ipmask", "value": "10.1.0.10/32"},
            {"name": "web.example.com", "type": "fqdn", "value": "web.example.com"},
        ],
        "address_groups": [],
        "services": [
            {"name": "ALL", "protocol": "IP", "protocol_number": 0},
            {"name": "HTTPS", "protocol": "TCP/UDP/SCTP", "tcp": "443"},
            {"name": "WEB", "protocol": "TCP/UDP/SCTP", "tcp": "80 443"},
            {"name": "PING", "protocol": "ICMP"},
        ],
        "service_groups": [],
        "interfaces": [
            {"name": "wan1", "role": "wan"},
            {"name": "wan2", "role": "wan"},
            {"name": "lan", "role": "lan"},
            {"name": "dmz", "role": "dmz"},
        ],
        "zones": [{"name": "z-dmz", "interfaces": ["dmz"]}],
        "sdwan_zones": {"virtual-wan-link": ["wan1", "wan2"]},
    }


def _codes(config: dict[str, Any], **kwargs: Any) -> dict[int, set[str]]:
    from werkbank.modules.monitoring.fortigate.findings import Options, policy_findings

    now = datetime(2026, 11, 1, tzinfo=UTC)
    options = kwargs.pop("options", Options())
    out: dict[int, set[str]] = {}
    for item in policy_findings(
        "fw", config, kwargs.pop("runtime", {}), options, now=now, **kwargs
    ):
        out.setdefault(item.policy_id or 0, set()).add(item.code)
    return out


def test_findings_rules() -> None:
    from werkbank.modules.monitoring.fortigate.findings import Options, wan_names

    config = _config(
        _policy(1, srcaddr=["all"], service=["ALL"], dstintf=["lan"], srcintf=["wan1"]),
        _policy(2, srcintf=["wan1"], dstintf=["lan"], srcaddr=["all"], dstaddr=["srv"]),
        _policy(3, srcintf=["virtual-wan-link"], dstintf=["z-dmz"], srcaddr=["all"]),
        _policy(4, service=["ALL"]),
        _policy(5, dstintf=["lan"], srcintf=["dmz"]),
        _policy(6, profiles={"ssl": "certificate-inspection"}),
        _policy(7, srcaddr=["all"], service=["ALL"], dstintf=["lan"], action="deny"),
        _policy(8, srcaddr=["all"], service=["ALL"], dstintf=["lan"], status=False),
        _policy(9, dstintf=["z-dmz"], srcintf=["lan"], log="disable", dstaddr=["srv"]),
    )
    assert wan_names(config) == {"wan1", "wan2", "virtual-wan-link"}
    found = _codes(config, observed_since=None)
    assert found[1] == {"any_any_all", "wan_any_internal"}
    assert found[2] == {"wan_any_internal", "shadowed"}  # von 1 verdeckt
    assert "wan_any_internal" in found[3] and "dst_any_internal" in found[3]
    assert found[4] == {"service_all"}  # Ziel „all“ nur ins Internet: kein Befund
    assert found[5] == {"dst_any_internal"}
    assert "internet_no_profiles" in found[6]  # von 4 zudem verdeckt
    assert 7 not in found and 8 not in found  # deny und deaktiviert zählen nicht
    assert 9 not in found  # ohne schützenswerte Zone
    sensitive = _codes(config, observed_since=None, options=Options(sensitive=frozenset({"z-dmz"})))
    assert "sensitive_nolog" in sensitive[9]
    # Über das Interface einer schützenswerten Zone
    by_member = _codes(
        _config(_policy(10, dstintf=["dmz"], log="disable", dstaddr=["srv"])),
        observed_since=None,
        options=Options(sensitive=frozenset({"z-dmz"})),
    )
    assert "sensitive_nolog" in by_member[10]
    # Abgeschaltete Regeln
    off = _codes(
        config,
        observed_since=None,
        options=Options(disabled=frozenset({"service_all", "wan_any_internal"})),
    )
    assert 4 not in off and off[2] == {"shadowed"}


def test_findings_shadowed() -> None:
    from werkbank.modules.monitoring.fortigate.findings import shadowed

    config = _config(
        _policy(1, service=["WEB"]),
        _policy(2, srcaddr=["host-a"], service=["HTTPS"]),  # in 1 enthalten
        _policy(3, srcaddr=["host-a"], service=["HTTPS"], srcintf=["dmz"]),  # anderes Interface
        _policy(4, srcaddr=["host-a"], service=["PING"]),  # ICMP: nur über den Namen
        _policy(5, dstaddr=["web.example.com"], service=["HTTPS"]),  # FQDN: nur über den Namen
        _policy(
            6, srcintf=["any"], srcaddr=["all"], dstaddr=["all"], service=["ALL"], status=False
        ),
        _policy(7, srcaddr=["host-a"], service=["HTTPS"], schedule="nachts", users=[]),
        _policy(8, srcaddr=["host-a"], service=["HTTPS"], users=["grp-beispiel-a"]),
    )
    hidden = shadowed(config)
    assert hidden[2]["id"] == 1
    assert 3 not in hidden and 4 not in hidden
    assert hidden[5]["id"] == 1  # Ziel „all“ deckt auch einen FQDN ab
    assert hidden[7]["id"] == 1  # „always“ deckt jeden Zeitplan ab
    assert 8 not in hidden  # mit Benutzern nicht vergleichbar
    assert 6 not in hidden  # deaktivierte Policies weder verdeckt noch verdeckend


def test_findings_no_hits() -> None:
    from werkbank.modules.monitoring.fortigate.findings import Options

    now = datetime(2026, 11, 1, tzinfo=UTC)
    old = int((now - timedelta(days=120)).timestamp())
    recent = int((now - timedelta(days=5)).timestamp())
    config = _config(_policy(1), _policy(2), _policy(3), _policy(4))
    runtime = {
        "hits": {
            "1": {"hits": 0, "last_used": None},
            "2": {"hits": 10, "last_used": old},
            "3": {"hits": 10, "last_used": recent},
        }
    }
    found = _codes(config, runtime=runtime, observed_since=now - timedelta(days=200))
    assert "no_hits" in found[1] and "no_hits" in found[2]
    assert "no_hits" not in found.get(3, set()) and "no_hits" not in found.get(4, set())
    # Zu kurz beobachtet: kein Hinweis
    young = _codes(config, runtime=runtime, observed_since=now - timedelta(days=10))
    assert all("no_hits" not in codes for codes in young.values())
    # Längerer Zeitraum
    long = _codes(
        config,
        runtime=runtime,
        observed_since=now - timedelta(days=400),
        options=Options(unused_days=180),
    )
    assert "no_hits" not in long.get(2, set()) and "no_hits" in long[1]


@pytest.mark.db
def test_findings_api_exceptions_and_bell(db: Session, tmp_path: Path) -> None:
    from werkbank.modules.monitoring.fortigate.models import FgException, FgFinding

    settings = settings_with_key(tmp_path)
    add_devices(db, settings)
    collector.collect(db, settings, transport=sample.sample_transport)
    assert (db.scalar(select(func.count()).select_from(FgFinding)) or 0) > 0

    client = client_for(make_app(settings))
    login_as(client, ["FortiGate.Reader"], oid="fg-befund-leser")
    data = client.get(f"{BASE}/findings").json()
    assert data["can_except"] is False
    codes = {(r["device"], r["code"], r["label"]) for r in data["rows"]}
    assert ("fw-edge", "wan_any_internal", "Policy 7 „Fernwartung Altsystem“") in codes
    assert ("fw-core", "shadowed", "Policy 44 „Buero zu Servern (alt)“") in codes
    assert data["counts"]["hoch"] >= 1 and data["rows"][0]["severity"] == "hoch"
    assert all(r["since"] for r in data["rows"])
    high = client.get(f"{BASE}/findings", params={"severity": "hoch"}).json()
    assert {r["severity"] for r in high["rows"]} == {"hoch"}
    assert client.get(f"{BASE}/findings", params={"code": "gibt_es_nicht"}).status_code == 422
    key = next(r["key"] for r in data["rows"] if r["code"] == "wan_any_internal")
    body = {"key": key, "reason": "Fernwartung bewusst offen", "months": 6}
    assert client.post(f"{BASE}/exceptions", json=body, headers=HEADERS).status_code == 403
    policies = client.get(f"{BASE}/policies", params={"q": "#7"}).json()["rows"]
    assert any(f["code"] == "wan_any_internal" for f in policies[0]["findings"])
    findings = sheet_rows(client.get(f"{BASE}/findings.xlsx").content)
    assert any("Fernwartung Altsystem" in " ".join(row) for row in findings)

    editor = client_for(make_app(settings))
    login_as(editor, ["FortiGate.Reader", "FortiGate.Editor"], oid="fg-befund-editor")
    assert (
        editor.post(
            f"{BASE}/exceptions", json={**body, "reason": "  "}, headers=HEADERS
        ).status_code
        == 422
    )
    assert (
        editor.post(f"{BASE}/exceptions", json={**body, "months": 3}, headers=HEADERS).status_code
        == 422
    )
    created = editor.post(f"{BASE}/exceptions", json=body, headers=HEADERS)
    assert created.status_code == 201 and created.json()["expires_at"]
    after = editor.get(f"{BASE}/findings").json()
    assert key not in {r["key"] for r in after["rows"]} and after["excepted"] == 1
    excepted = editor.get(f"{BASE}/findings", params={"excepted": "true"}).json()["rows"]
    assert excepted[0]["exception"]["reason"] == "Fernwartung bewusst offen"
    overview = editor.get(f"{BASE}/overview").json()
    assert overview["findings"]["excepted"] == 1

    # Ändert sich die Policy, fällt die Ausnahme beim nächsten Abruf weg (mit Audit)
    exception = db.scalars(select(FgException)).one()
    exception.digest = "0" * 64
    db.commit()
    collector.collect(db, settings, force=True, transport=sample.sample_transport)
    assert db.scalar(select(func.count()).select_from(FgException)) == 0
    assert db.scalars(
        select(AuditLog).where(AuditLog.action == "fortigate.ausnahme_entfernt")
    ).first()

    # Abgelaufene Frist
    created = editor.post(f"{BASE}/exceptions", json={**body, "months": 0}, headers=HEADERS)
    assert created.json()["expires_at"] is None
    exception = db.scalars(select(FgException)).one()
    exception.expires_at = now_utc() - timedelta(days=1)
    db.commit()
    assert editor.get(f"{BASE}/findings").json()["excepted"] == 0  # sofort nicht mehr wirksam
    collector.collect(db, settings, force=True, transport=sample.sample_transport)
    assert db.scalar(select(func.count()).select_from(FgException)) == 0

    # Aufheben
    exception_id = editor.post(f"{BASE}/exceptions", json=body, headers=HEADERS).json()["id"]
    assert editor.delete(f"{BASE}/exceptions/{exception_id}", headers=HEADERS).status_code == 200
    assert editor.delete(f"{BASE}/exceptions/{exception_id}", headers=HEADERS).status_code == 404
    assert (
        editor.post(
            f"{BASE}/exceptions",
            json={**body, "key": "fw-edge|shadowed|policy:999"},
            headers=HEADERS,
        ).status_code
        == 404
    )

    # Glocke: ein Ereignis je Gerät mit Befunden hoch/mittel
    events = list(fortigate_notifications(db, settings, now_utc()))
    kinds = {e.kind for e in events}
    assert "monitoring.fortigate_befund" in kinds
    links = {e.link for e in events if e.kind == "monitoring.fortigate_befund"}
    assert "/monitoring/fortigate/befunde?geraet=fw-edge" in links


@pytest.mark.db
def test_admin_rules(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    client = admin(settings)
    data = client.get(f"{ADMIN}/rules").json()
    assert data["unused_days"] == 90 and all(r["active"] for r in data["rules"])
    body = {"disabled": ["service_all"], "sensitive": ["z-dmz", "z-dmz"], "unused_days": 180}
    assert (
        client.put(f"{ADMIN}/rules", json={**body, "unused_days": 7}, headers=HEADERS).status_code
        == 422
    )
    assert (
        client.put(
            f"{ADMIN}/rules", json={**body, "disabled": ["gibt_es_nicht"]}, headers=HEADERS
        ).status_code
        == 422
    )
    assert (
        client.put(
            f"{ADMIN}/rules", json={**body, "sensitive": ["<b>"]}, headers=HEADERS
        ).status_code
        == 422
    )
    saved = client.put(f"{ADMIN}/rules", json=body, headers=HEADERS).json()
    assert saved["unused_days"] == 180 and saved["sensitive"] == ["z-dmz"]
    assert not next(r for r in saved["rules"] if r["code"] == "service_all")["active"]
    # Die allgemeinen Einstellungen lassen die Regeln stehen
    general = client.get(ADMIN).json()
    client.put(
        ADMIN,
        json={"interval_minutes": general["interval_minutes"], "retention_months": 3},
        headers=HEADERS,
    )
    rules = client.get(f"{ADMIN}/rules")
    assert rules.status_code == 200, rules.text
    assert rules.json()["unused_days"] == 180
    assert db.scalars(
        select(AuditLog).where(AuditLog.action == "einstellungen.fortigate_regeln_geaendert")
    ).first()


# --- Pfad-Analyse, Topologie, Änderungen (Phase 4) -----------------------------------------


def _devices() -> list[Any]:
    from werkbank.modules.monitoring.fortigate.path import Device

    out = []
    for name in sample.DEVICES:
        data = fetched(name)
        out.append(Device(name, data.config, data.runtime))
    return out


def test_path_through_tunnel_and_uplink() -> None:
    from werkbank.modules.monitoring.fortigate.path import Flow, trace

    ip = ipaddress.IPv4Address
    devices = _devices()
    result = trace(devices, Flow(ip("10.40.12.7"), ip("203.0.113.10"), "tcp", 443))
    assert result.allowed and [h.device for h in result.hops] == ["fw-standort-b", "fw-edge"]
    first, second = result.hops
    assert first.ingress == "lan" and first.egress == "ipsec-zentrale"
    assert "OSPF" in first.route and first.policy and first.policy["id"] == 3
    assert second.ingress == "ipsec-standort-b" and second.policy and second.policy["id"] == 18
    assert second.skipped == ["#15 davor passt nicht (Dienst nur DNS)"]
    assert second.snat.startswith("SNAT auf wan1") and "Internet über wan1" in second.outcome
    assert "Ausgang ins Internet: fw-edge wan1" in result.verdict

    office = trace(devices, Flow(ip("10.20.30.20"), ip("203.0.113.10"), "tcp", 443))
    assert [h.device for h in office.hops] == ["fw-core", "fw-edge"]
    assert office.hops[1].ingress == "lan" and office.hops[1].policy["id"] == 12  # type: ignore[index]
    # Dienst passt nicht: implizites Deny auf fw-core
    ssh = trace(devices, Flow(ip("10.20.30.20"), ip("203.0.113.10"), "tcp", 22))
    assert not ssh.allowed and "keine passende Policy" in ssh.verdict
    # Explizites Deny auf fw-standort-b
    denied = trace(devices, Flow(ip("10.40.12.7"), ip("10.40.5.9"), "udp", 161))
    assert denied.hops[0].outcome.startswith("Zugestellt") or not denied.allowed
    # VIP mit Ziel-NAT, Startgerät gewählt
    vip = trace(devices, Flow(ip("198.18.0.5"), ip("192.0.2.10"), "tcp", 3389), start="fw-edge")
    assert vip.allowed and vip.hops[0].ingress == "wan1"
    assert "10.20.30.50" in vip.hops[0].dnat and vip.hops[0].policy["id"] == 7  # type: ignore[index]
    # Quelle ohne Gerät: Startgerät nötig
    assert trace(devices, Flow(ip("198.18.0.5"), ip("10.20.30.5"), "tcp", 443)).error
    assert trace(devices, Flow(ip("10.20.30.20"), ip("10.20.31.10"), "icmp", None)).verdict


def test_path_explains_why_not() -> None:
    from werkbank.modules.monitoring.fortigate.path import Flow, trace

    ip = ipaddress.IPv4Address
    devices = _devices()
    # Ohne passende Policy: alle Kandidaten mit Gründen, auch falsche Interfaces
    ssh = trace(devices, Flow(ip("10.20.30.20"), ip("203.0.113.10"), "tcp", 22))
    hop = ssh.hops[0]
    assert hop.candidates and all(row["reasons"] for row in hop.candidates)
    counts = [len(row["reasons"]) for row in hop.candidates]
    assert counts == sorted(counts)
    texts = [reason for row in hop.candidates for reason in row["reasons"]]
    assert any(text.startswith("Dienst") and "TCP/22" in text for text in texts)
    assert hop.ingress_why and "verbundenen Netz" in hop.ingress_why
    assert hop.egress_why.startswith("Route ")
    # Erwartete Policy: passt sie, steht sie davor oder woran hängt es?
    ok = trace(devices, Flow(ip("10.40.12.7"), ip("203.0.113.10"), "tcp", 443), expect=18)
    second = ok.hops[1]
    assert second.expected is not None
    assert second.expected["id"] == 18 and second.expected["matches"] is True
    assert second.expected["reasons"] == []
    assert ok.hops[0].expected is None  # gibt es auf dem ersten Gerät nicht
    blocked = trace(devices, Flow(ip("10.40.12.7"), ip("203.0.113.10"), "tcp", 443), expect=15)
    assert blocked.hops[1].expected and blocked.hops[1].expected["reasons"]
    assert any("Dienst" in reason for reason in blocked.hops[1].expected["reasons"])
    assert "kommt von fw-standort-b" in blocked.hops[1].ingress_why
    # Ausgang von Hand: die Policy wird für dieses Interface gesucht
    manual = trace(
        devices, Flow(ip("10.20.30.20"), ip("203.0.113.10"), "tcp", 443), egress="nicht-da"
    )
    assert (
        manual.hops[0].egress == "nicht-da"
        and manual.hops[0].egress_why == "Ausgang von Hand gesetzt"
    )
    assert not manual.allowed and manual.hops[0].candidates
    assert any("Ausgang nicht-da" in r for r in manual.hops[0].candidates[0]["reasons"])


def test_internet_exits_and_topology() -> None:
    from werkbank.modules.monitoring.fortigate.path import internet_exits, topology

    devices = _devices()
    exits = {(r["device"], r["interface"]): r for r in internet_exits(devices)}
    assert exits[("fw-standort-b", "lan")]["allowed"] is True
    assert exits[("fw-standort-b", "lan")]["exit"] == "fw-edge wan1"
    assert exits[("fw-core", "lan")]["policies"] == ["fw-core #60", "fw-edge #12"]
    assert exits[("fw-core", "server")]["allowed"] is False
    assert ("fw-edge", "wan1") not in exits  # WAN selbst ist kein internes Netz
    topo = topology(devices)
    kinds = {(link["a"], link["b"], link["kind"]) for link in topo["links"]}
    assert ("fw-edge", "fw-standort-b", "IPsec") in kinds
    assert ("fw-core", "fw-edge", "Route") in kinds
    assert {n["name"]: n["internet"] for n in topo["nodes"]}["fw-core"] == []


def test_diff_configs() -> None:
    from werkbank.modules.monitoring.fortigate.diff import diff_configs, match_events

    old = fetched("fw-edge").config
    new = copy.deepcopy(old)
    new["policies"][0], new["policies"][1] = new["policies"][1], new["policies"][0]
    new["policies"][2]["service"] = ["HTTPS"]
    new["addresses"] = [a for a in new["addresses"] if a["name"] != "test-host-1"]
    new["addresses"].append({"name": "neu-host", "type": "ipmask", "value": "10.1.1.1/32"})
    new["ha"]["mode"] = "standalone"
    changes = {(c.section, c.kind, c.key): c for c in diff_configs(old, new)}
    moved = changes[("policies", "geändert", "15")]
    assert any(f["field"] == "Position" for f in moved.fields)
    service = changes[("policies", "geändert", "7")]
    assert {"field": "Dienst", "before": "ALL", "after": "HTTPS"} in service.fields
    assert ("addresses", "entfernt", "test-host-1") in changes
    assert ("addresses", "neu", "neu-host") in changes
    assert ("ha", "geändert", "ha") in changes
    # Neue Bereiche einer neueren Werkbank sind keine Änderung am Gerät
    legacy = {k: v for k, v in old.items() if k != "vpn_tunnels"}
    assert diff_configs(legacy, old) == []
    # Dasselbe gilt für neu gelesene Felder; eine geänderte Gruppe ist dagegen eine Änderung
    without = copy.deepcopy(old)
    for policy in without["policies"]:
        del policy["label"]
    assert diff_configs(without, old) == []
    regrouped = copy.deepcopy(old)
    regrouped["policies"][1]["label"] = "20_NEU"
    (change,) = diff_configs(old, regrouped)
    assert change.fields == [{"field": "Gruppe", "before": "10_INTERNET", "after": "20_NEU"}]
    events = [
        {"cfgpath": "firewall.policy", "cfgobj": "7", "user": "admin-a", "ui": "GUI"},
        {"cfgpath": "firewall.address", "cfgobj": "neu-host", "user": "admin-b", "ui": "CLI"},
    ]
    assert [e["user"] for e in match_events(service, events)] == ["admin-a"]


def _faz_transport(calls: list[dict[str, Any]]) -> Any:
    def send(config: Any, payload: dict[str, Any]) -> dict[str, Any]:
        calls.append(payload)
        url = payload["params"][0]["url"]
        if url == "/sys/status":
            return {"result": {"data": {"Version": "v7.6.4"}, "status": {"code": 0}}}
        if url.startswith("/dvmdb/"):
            return {"result": {"data": [{"name": "fw-edge"}, {"name": "fw-b"}]}}
        if payload["method"] == "add":
            return {"result": {"tid": 42}}
        return {
            "result": {
                "percentage": 100,
                "data": [
                    {
                        "itime": "2026-11-28 10:00:00",
                        "user": "admin-a",
                        "ui": "GUI(10.0.0.5)",
                        "action": "Edit",
                        "cfgpath": "firewall.policy",
                        "cfgobj": "7",
                        "cfgattr": "service[ALL->HTTPS]",
                    }
                ],
            }
        }

    return send


@pytest.mark.db
def test_changes_compare_analyzer_and_bell(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    add_devices(db, settings)
    db.add(
        AppSetting(
            key=FORTIGATE_KEY,
            value={
                "analyzer": {
                    "enabled": True,
                    "url": "https://faz.example.com",
                    "adom": "root",
                    "key_encrypted": encrypt_secret(settings, "faz-schluessel"),
                }
            },
        )
    )
    db.commit()
    calls: list[dict[str, Any]] = []
    collector.collect(
        db, settings, transport=sample.sample_transport, analyzer_transport=_faz_transport(calls)
    )
    assert calls == []  # erster Stand: niemand hat etwas geändert

    changed = copy.deepcopy(sample.DEVICES)
    changed["fw-edge"]["firewall/policy"][2]["service"] = [{"name": "HTTPS"}]

    def transport(config: Any, path: str, params: Any) -> Any:
        original = sample.DEVICES
        try:
            sample.DEVICES = changed
            return sample.sample_transport(config, path, params)
        finally:
            sample.DEVICES = original

    collector.collect(
        db, settings, force=True, transport=transport, analyzer_transport=_faz_transport(calls)
    )
    # Erst die Geräteliste (Suche über die Seriennummer), ohne Treffer bleibt der Hostname
    assert [c["method"] for c in calls] == ["get", "add", "get"]
    assert calls[0]["params"][0]["url"] == "/dvmdb/adom/root/device"
    assert calls[1]["params"][0]["device"] == [{"devname": "fw-edge"}]

    client = client_for(make_app(settings))
    login_as(client, ["FortiGate.Reader"], oid="fg-aenderungen")
    data = client.get(f"{BASE}/changes").json()
    entry = data["entries"][0]
    assert entry["device"] == "fw-edge" and entry["analyzer"] is True
    change = next(c for c in entry["changes"] if c["key"] == "7")
    assert change["kind"] == "geändert" and change["who"][0]["user"] == "admin-a"
    assert client.get(f"{BASE}/changes", params={"kind": "route"}).json()["entries"] == []
    assert client.get(f"{BASE}/changes", params={"kind": "unsinn"}).status_code == 422

    snaps = client.get(f"{BASE}/snapshots", params={"device": "fw-edge"}).json()["snapshots"]
    assert len(snaps) == 2
    compared = client.get(
        f"{BASE}/compare", params={"device": "fw-edge", "a": snaps[0]["id"], "b": snaps[1]["id"]}
    ).json()
    assert compared["from"]["id"] == snaps[1]["id"] and compared["changes"]
    core = client.get(f"{BASE}/snapshots", params={"device": "fw-core"}).json()["snapshots"]
    assert (
        client.get(
            f"{BASE}/compare", params={"device": "fw-edge", "a": snaps[0]["id"], "b": core[0]["id"]}
        ).status_code
        == 404
    )

    events = [
        e
        for e in fortigate_notifications(db, settings, now_utc())
        if e.kind == "monitoring.fortigate_aenderung"
    ]
    assert [e.title for e in events] == ["FortiGate „fw-edge“: Konfiguration geändert"]


@pytest.mark.db
def test_api_path_exits_and_lookup(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    add_devices(db, settings)
    collector.collect(db, settings, transport=sample.sample_transport)
    app = make_app(settings)
    app.dependency_overrides[get_fortigate_transport] = lambda: sample.sample_transport
    client = client_for(app)
    login_as(client, ["FortiGate.Reader"], oid="fg-pfad")
    params = {"src": "10.40.12.7", "dst": "203.0.113.10", "proto": "tcp", "port": 443}
    data = client.get(f"{BASE}/path", params={**params, "check": "true"}).json()
    assert data["allowed"] is True and len(data["hops"]) == 2
    assert data["hops"][0]["check"]["ok"] is True
    assert data["hops"][1]["check"]["text"] == "Policy-Lookup bestätigt #18"
    assert "Internet-Dienste" in data["limits"]

    # Gerät lehnt ab: fester Text ohne Inhalt aus der Ausnahme
    def refusing(config: Any, path: str, params: Any) -> Any:
        if path.endswith("policy-lookup"):
            raise FortiGateError("Das API-Token wird abgelehnt (HTTP 401).")
        return sample.sample_transport(config, path, params)

    app.dependency_overrides[get_fortigate_transport] = lambda: refusing
    failed = client.get(f"{BASE}/path", params={**params, "check": "true"}).json()
    assert failed["hops"][0]["check"] == {"ok": False, "text": fortigate_api.LOOKUP_FAILED}
    app.dependency_overrides[get_fortigate_transport] = lambda: sample.sample_transport
    assert client.get(f"{BASE}/path", params={**params, "port": ""}).status_code == 422
    assert client.get(f"{BASE}/path", params={**params, "src": "kein-ip"}).status_code == 422
    assert (
        client.get(f"{BASE}/path", params={**params, "src": "198.18.0.5"}).status_code == 422
    )  # Startgerät nötig
    vip = client.get(
        f"{BASE}/path",
        params={"src": "198.18.0.5", "dst": "192.0.2.10", "port": 3389, "device": "fw-edge"},
    ).json()
    assert vip["hops"][0]["findings"]  # Policy 7 hat Befunde
    exits = client.get(f"{BASE}/exits").json()
    assert exits["probe"] == "203.0.113.10" and exits["topology"]["links"]
    login_as(client, ["Monitoring.Reader"], oid="fg-ohne-recht")
    assert client.get(f"{BASE}/path", params=params).status_code == 403
    assert client.get(f"{BASE}/exits").status_code == 403


@pytest.mark.db
def test_admin_analyzer_test(db: Session, tmp_path: Path) -> None:
    from werkbank.modules.monitoring.fortigate.admin import get_analyzer_transport
    from werkbank.modules.monitoring.fortigate.faz import AnalyzerError

    settings = settings_with_key(tmp_path)
    client = admin(settings)
    calls: list[dict[str, Any]] = []
    client.app.dependency_overrides[get_analyzer_transport] = lambda: _faz_transport(calls)  # type: ignore[attr-defined]
    assert client.post(f"{ADMIN}/analyzer/test", headers=HEADERS).status_code == 409
    client.put(
        ADMIN,
        json={
            "interval_minutes": 60,
            "retention_months": 3,
            "analyzer_enabled": True,
            "analyzer_url": "https://faz.example.com",
            "analyzer_key": "faz-schluessel",
        },
        headers=HEADERS,
    )
    assert client.post(f"{ADMIN}/analyzer/test", headers=HEADERS).status_code == 409  # kein Gerät
    add_devices(db, settings, ("fw-edge",))
    result = client.post(f"{ADMIN}/analyzer/test", headers=HEADERS).json()
    assert result["ok"] and result["device"] == "fw-edge" and result["events"] == 1
    assert [(step["label"], step["ok"]) for step in result["steps"]] == [
        ("Anmelden und lesen", True),
        ("Geräte der ADOM", True),
        ("Log-Suche", True),
    ]
    assert "v7.6.4" in result["steps"][0]["text"]

    def failing(config: Any, payload: dict[str, Any]) -> dict[str, Any]:
        raise AnalyzerError("Der FortiAnalyzer ist nicht erreichbar.")

    client.app.dependency_overrides[get_analyzer_transport] = lambda: failing  # type: ignore[attr-defined]
    answer = client.post(f"{ADMIN}/analyzer/test", headers=HEADERS).json()
    assert not answer["ok"] and len(answer["steps"]) == 1
    assert "nicht erreichbar" in answer["steps"][0]["text"]

    # Lesen geht, Log-Suche verweigert: die Schritte zeigen es, mit Hinweis auf Read-Write
    def denied(config: Any, payload: dict[str, Any]) -> dict[str, Any]:
        if payload["method"] == "add":
            return {
                "jsonrpc": "2.0",
                "error": {
                    "code": -32603,
                    "message": "Internal error: Access denied. user=werkbank",
                },
            }
        answer: dict[str, Any] = _faz_transport([])(config, payload)
        return answer

    client.app.dependency_overrides[get_analyzer_transport] = lambda: denied  # type: ignore[attr-defined]
    answer = client.post(f"{ADMIN}/analyzer/test", headers=HEADERS).json()
    assert [step["ok"] for step in answer["steps"]] == [True, True, False]
    assert "Read-Write" in answer["steps"][2]["text"]


@pytest.mark.db
def test_analyzer_device_by_serial() -> None:
    from werkbank.modules.monitoring.fortigate.config import device_serials
    from werkbank.modules.monitoring.fortigate.faz import (
        AnalyzerConfig,
        AnalyzerError,
        match_serial,
        resolve_devname,
    )

    runtime = {
        "serial": "FGT-A",
        "ha_peers": [{"serial": "FGT-A"}, {"serial": "FGT-B"}, {"serial": ""}, "kaputt"],
    }
    assert device_serials(runtime) == {"FGT-A", "FGT-B"}
    assert device_serials({}) == frozenset()
    devices = [
        {"name": "anderes", "hostname": "", "sn": ""},
        {"name": "cluster", "hostname": "fw-a", "sn": "FGT-B"},
    ]
    # Bei HA passt auch die Seriennummer des Mitglieds, das gerade nicht primär ist
    assert match_serial(devices, frozenset({"FGT-A", "FGT-B"})) == "cluster"
    assert match_serial(devices, frozenset({"FGT-X"})) is None

    config = AnalyzerConfig(url="https://faz.example.com", adom="root", key="k")
    calls: list[dict[str, Any]] = []

    def send(config: Any, payload: dict[str, Any]) -> dict[str, Any]:
        calls.append(payload)
        return {"result": {"data": [{"name": "cluster", "sn": "FGT-B"}]}}

    assert resolve_devname(config, frozenset({"FGT-B"}), "fw-a", send) == "cluster"
    assert resolve_devname(config, frozenset({"FGT-X"}), "fw-a", send) == "fw-a"
    # Ohne Seriennummer (z. B. Zuordnung von Hand) keine Anfrage
    calls.clear()
    assert resolve_devname(config, frozenset(), "fw-a", send) == "fw-a"
    assert calls == []

    def denied(config: Any, payload: dict[str, Any]) -> dict[str, Any]:
        raise AnalyzerError("kein Recht")

    # Geräteliste nicht lesbar: weiter mit dem Hostnamen
    assert resolve_devname(config, frozenset({"FGT-B"}), "fw-a", denied) == "fw-a"

    # Die Prüfung sucht ebenfalls über die Seriennummer und nennt das
    from werkbank.modules.monitoring.fortigate.faz import diagnose

    plain = _faz_transport([])

    def listing(config: Any, payload: dict[str, Any]) -> dict[str, Any]:
        if payload["params"][0]["url"].startswith("/dvmdb/"):
            return {"result": {"data": [{"name": "cluster", "sn": "FGT-B"}]}}
        answer: dict[str, Any] = plain(config, payload)
        return answer

    now = datetime(2026, 12, 1, tzinfo=UTC)
    steps, events, name = diagnose(
        config, "fw-a", now, now, listing, lambda seconds: None, frozenset({"FGT-A", "FGT-B"})
    )
    assert name == "cluster" and events is not None
    assert steps[1].ok and "Über die Seriennummer gefunden: cluster" in steps[1].text


def test_analyzer_unknown_device_hint() -> None:
    from werkbank.modules.monitoring.fortigate.faz import (
        AnalyzerConfig,
        AnalyzerError,
        config_events,
    )

    config = AnalyzerConfig(url="https://faz.example.com", adom="root", key="k")

    def send(config: Any, payload: dict[str, Any]) -> dict[str, Any]:
        return {
            "error": {
                "code": -32002,
                "message": "Invalid params: None of the device(s) can be found under the adom "
                "[root].",
            }
        }

    now = datetime(2026, 12, 1, tzinfo=UTC)
    with pytest.raises(AnalyzerError) as caught:
        config_events(config, "fw-a", now, now, send)
    assert "-32002" in str(caught.value)
    assert "Geräte im FortiAnalyzer" in str(caught.value)


@pytest.mark.db
def test_changes_analyzer_finds_cluster_by_serial(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    add_devices(db, settings)
    db.add(
        AppSetting(
            key=FORTIGATE_KEY,
            value={
                "analyzer": {
                    "enabled": True,
                    "url": "https://faz.example.com",
                    "adom": "root",
                    "key_encrypted": encrypt_secret(settings, "faz-schluessel"),
                }
            },
        )
    )
    db.commit()
    calls: list[dict[str, Any]] = []
    plain = _faz_transport(calls)

    def send(config: Any, payload: dict[str, Any]) -> dict[str, Any]:
        if payload["params"][0]["url"].startswith("/dvmdb/"):
            calls.append(payload)
            # Der FortiAnalyzer kennt den Cluster unter eigenem Namen und der zweiten Seriennummer
            return {"result": {"data": [{"name": "cluster-edge", "sn": "FGT200GTK0000002"}]}}
        answer: dict[str, Any] = plain(config, payload)
        return answer

    collector.collect(db, settings, transport=sample.sample_transport, analyzer_transport=send)
    changed = copy.deepcopy(sample.DEVICES)
    changed["fw-edge"]["firewall/policy"][2]["service"] = [{"name": "HTTPS"}]

    def transport(config: Any, path: str, params: Any) -> Any:
        original = sample.DEVICES
        try:
            sample.DEVICES = changed
            return sample.sample_transport(config, path, params)
        finally:
            sample.DEVICES = original

    collector.collect(db, settings, force=True, transport=transport, analyzer_transport=send)
    search = next(call for call in calls if call["method"] == "add")
    assert search["params"][0]["device"] == [{"devname": "cluster-edge"}]


def test_admin_analyzer_device_mapping(db: Session, tmp_path: Path) -> None:
    from werkbank.modules.monitoring.fortigate.admin import get_analyzer_transport

    settings = settings_with_key(tmp_path)
    client = admin(settings)
    calls: list[dict[str, Any]] = []
    client.app.dependency_overrides[get_analyzer_transport] = lambda: _faz_transport(calls)  # type: ignore[attr-defined]
    # Ohne FortiAnalyzer gibt es keine Geräteliste
    assert client.get(f"{ADMIN}/analyzer/devices").status_code == 409
    client.put(
        ADMIN,
        json={
            "interval_minutes": 60,
            "retention_months": 3,
            "analyzer_enabled": True,
            "analyzer_url": "https://faz.example.com",
            "analyzer_key": "faz-schluessel",
        },
        headers=HEADERS,
    )
    add_devices(db, settings, ("fw-neu",))
    device_id = db.scalar(select(FgDevice.id).where(FgDevice.name == "fw-neu"))

    listing = client.get(f"{ADMIN}/analyzer/devices").json()
    assert [device["name"] for device in listing["devices"]] == ["fw-b", "fw-edge"]

    # Ohne Zuordnung sucht die Prüfung unter dem eigenen Namen und nennt die Geräte der ADOM
    answer = client.post(f"{ADMIN}/analyzer/test", headers=HEADERS).json()
    assert answer["device"] == "fw-neu"
    assert not answer["steps"][1]["ok"] and "(fw-b, fw-edge)" in answer["steps"][1]["text"]

    mapped = client.put(
        f"{ADMIN}/devices/{device_id}/analyzer", json={"name": "fw-edge"}, headers=HEADERS
    )
    assert mapped.status_code == 200
    assert {d["name"]: d["analyzer_name"] for d in mapped.json()["devices"]}["fw-neu"] == "fw-edge"
    answer = client.post(f"{ADMIN}/analyzer/test", headers=HEADERS).json()
    assert answer["ok"] and answer["device"] == "fw-edge"
    search = [call for call in calls if call["method"] == "add"][-1]
    assert search["params"][0]["device"] == [{"devname": "fw-edge"}]

    # Speichern der übrigen Einstellungen behält die Zuordnung
    client.put(
        ADMIN,
        json={
            "interval_minutes": 30,
            "retention_months": 3,
            "analyzer_enabled": True,
            "analyzer_url": "https://faz.example.com",
        },
        headers=HEADERS,
    )
    devices = client.get(ADMIN).json()["devices"]
    assert {d["name"]: d["analyzer_name"] for d in devices}["fw-neu"] == "fw-edge"

    # Aufheben, Steuerzeichen und unbekanntes Gerät
    cleared = client.put(
        f"{ADMIN}/devices/{device_id}/analyzer", json={"name": ""}, headers=HEADERS
    )
    assert {d["name"]: d["analyzer_name"] for d in cleared.json()["devices"]}["fw-neu"] is None
    bad = client.put(
        f"{ADMIN}/devices/{device_id}/analyzer", json={"name": "a\nb"}, headers=HEADERS
    )
    assert bad.status_code == 422
    assert (
        client.put(
            f"{ADMIN}/devices/999999/analyzer", json={"name": "x"}, headers=HEADERS
        ).status_code
        == 404
    )
    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.module == "verwaltung")))
    assert "einstellungen.fortigate_fortianalyzer_zugeordnet" in actions
