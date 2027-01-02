"""IT-Bestand, Netz: interne Netze, Adressen, Bereiche und ihre Rechte."""

import ipaddress
import uuid
from collections.abc import Iterator
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, login_as, make_app
from tests.xlsx_util import sheet_rows
from werkbank.core.app_settings import encrypt_secret
from werkbank.core.bulk_jobs import bulk_job
from werkbank.core.models import (
    AuditLog,
    Notification,
    PermissionProfile,
    User,
    UserPermissionProfile,
    UserSession,
)
from werkbank.core.permissions import levels_from_roles, roles_from_levels
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.inventory.models import (
    InventoryCity,
    InventoryDepartment,
    InventoryHardware,
    InventoryKind,
    InventoryPosition,
    InventorySite,
)
from werkbank.modules.inventory.personnel_list import usage
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgRun, FgSnapshot
from werkbank.modules.monitoring.zabbix.models import ZbxHost
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.network.models import (
    NetArea,
    NetHost,
    NetIpAddress,
    NetIpBlock,
    NetIpHistory,
    NetParent,
    NetRecord,
    NetSubnet,
    NetSubnetHistory,
    NetVlan,
    NetZone,
)
from werkbank.modules.network.subnets import (
    Dhcp,
    NetIndex,
    host_rows,
    move_position,
    next_free,
    split_lines,
    subnet_rows,
)

API = "/api/netz"
READER = ["Netz.Reader"]
EDITOR = ["Netz.Reader", "Netz.Editor"]
ADMIN = ["Netz.Reader", "Netz.Editor", "Netz.Admin"]


# --- ohne Datenbank -------------------------------------------------------------------------


def test_levels() -> None:
    assert levels_from_roles(EDITOR) == {"netz": 2}
    assert levels_from_roles(["Netz.Admin"]) == {"netz": 3}
    assert roles_from_levels({"netz": 3}) == sorted(ADMIN)


def test_access_rules() -> None:
    legacy = NetAccess(admin=False, editor=True)
    assert legacy.may_edit(None) and legacy.any
    assert not NetAccess(admin=False, editor=False).any
    # Mit Bereichen zählt nur noch die Freigabe, auch für „Pflegen“
    some = NetAccess(admin=False, editor=True, areas={1: "A", 2: "B"}, own=frozenset({2}))
    assert some.any and some.may_edit(2)
    assert not some.may_edit(1) and not some.may_edit(None)
    assert some.choices() == {2: "B"}
    none = NetAccess(admin=False, editor=True, areas={1: "A"})
    assert not none.any
    admin = NetAccess(admin=True, editor=False, areas={1: "A"})
    assert admin.may_edit(1) and admin.may_edit(None)
    # Wählbar sind mit „Verwalten“ alle, Mitglied ist man nur in den freigegebenen
    both = NetAccess(
        admin=True, editor=False, areas={1: "A", 2: "B"}, own=frozenset({2}), departments={1: 7}
    )
    assert [(a.id, a.member, a.department_id) for a in both.own_areas()] == [
        (1, False, 7),
        (2, True, None),
    ]
    assert [a.id for a in both.own_areas({2: "B"})] == [2]


def test_index_finds_overlaps_and_addresses() -> None:
    index = NetIndex()
    for cidr in ("10.0.1.0/24", "10.0.0.0/24", "10.0.4.0/22", "2001:db8:1::/64"):
        index.add(ipaddress.ip_network(cidr), cidr, 1)

    def hit(cidr: str) -> str | None:
        span = index.hit(ipaddress.ip_network(cidr))
        return span.label if span else None

    assert hit("10.0.0.0/25") == "10.0.0.0/24"
    assert hit("10.0.0.0/8") is not None
    assert hit("10.0.5.0/24") == "10.0.4.0/22"
    assert hit("10.0.1.255/32") == "10.0.1.0/24"
    assert hit("10.0.2.0/24") is None and hit("9.0.0.0/8") is None
    assert hit("2001:db8::/32") == "2001:db8:1::/64"
    span = index.of(ipaddress.ip_address("10.0.7.255"))
    assert span is not None and span.label == "10.0.4.0/22"
    assert index.of(ipaddress.ip_address("10.0.8.0")) is None


def test_next_free_skips_dhcp_and_taken() -> None:
    def free(cidr: str, dhcp: tuple[str, str] | None, *taken: str) -> str | None:
        span = Dhcp(*(int(ipaddress.ip_address(a)) for a in dhcp)) if dhcp else Dhcp()
        return next_free(
            ipaddress.ip_network(cidr), span, {int(ipaddress.ip_address(a)) for a in taken}
        )

    assert free("10.0.0.0/29", None) == "10.0.0.1"
    assert free("10.0.0.0/29", ("10.0.0.2", "10.0.0.4"), "10.0.0.1") == "10.0.0.5"
    assert free("10.0.0.0/30", None, "10.0.0.1", "10.0.0.2") is None
    assert free("10.0.0.0/31", None) == "10.0.0.0"
    assert free("2001:db8::/64", None) == "2001:db8::1"


def test_list_parsing() -> None:
    index = NetIndex()
    index.add(ipaddress.ip_network("10.0.9.0/24"), "10.0.9.0/24 (Alt)", 1)
    rows = subnet_rows(
        index,
        "Netz\tName\tVLAN\n"
        "10.0.0.0/24\tClients\tVLAN 20\tEtage 1\n"
        "\n"
        "10.0.0.128/25\tDoppelt\t\n"
        "10.0.9.0/25\tAltbestand\t\n"
        "10.0.2.0/24\t\t\n"
        "10.0.3.0/24\tDrucker\t5000\n"
        "10.0.4.1/24\tSchief\t\n",
        NetAccess(admin=True, editor=True),
    )
    assert [row.line for row in rows] == [2, 4, 5, 6, 7, 8]
    good = rows[0]
    assert (good.value, good.name, good.vlan, good.note, good.problem) == (
        "10.0.0.0/24",
        "Clients",
        20,
        "Etage 1",
        None,
    )
    problems = [row.problem or "" for row in rows[1:]]
    assert "Zeile 2" in problems[0] and "Alt" in problems[1]
    assert "Name" in problems[2] and "VLAN" in problems[3] and "gültiges Netz" in problems[4]
    # Semikolon und Komma
    assert split_lines("10.0.0.0/24;A, B", set())[0][1] == ["10.0.0.0/24", "A, B"]
    assert split_lines("10.0.0.0/24,A", set())[0][1] == ["10.0.0.0/24", "A"]
    with pytest.raises(HTTPException):
        split_lines("\n \n", set())
    with pytest.raises(HTTPException):
        split_lines("10.0.0.0/24;A\n" * 1001, set())
    hosts = host_rows(
        ipaddress.ip_network("10.0.0.0/24"),
        {"10.0.0.5"},
        "IP;Name\n10.0.0.5;a\n10.0.0.6;b\n10.0.0.6;c\n10.0.0.0;d\n10.0.1.1;e\nx;f\n10.0.0.7;",
    )
    assert [row.problem is None for row in hosts] == [
        False,
        True,
        False,
        False,
        False,
        False,
        False,
    ]


# --- mit Datenbank --------------------------------------------------------------------------


def _clean(db: Session) -> None:
    db.rollback()
    for table in (
        NetSubnetHistory,
        NetIpHistory,
        NetHost,
        NetSubnet,
        NetParent,
        NetVlan,
        NetArea,
        NetIpAddress,
        NetIpBlock,
        NetRecord,
        NetZone,
        FgRun,
        FgSnapshot,
        FgDevice,
        ZbxHost,
        PermissionProfile,
    ):
        db.execute(delete(table))
    for row in db.scalars(select(InventoryHardware).where(InventoryHardware.name == "IPAM-Gerät")):
        db.delete(row)
    for position in db.scalars(
        select(InventoryPosition).where(InventoryPosition.number.like("IPAM-%"))
    ):
        db.delete(position)
    for site in db.scalars(select(InventorySite).where(InventorySite.name == "IPAM-Standort")):
        db.delete(site)
    db.flush()
    db.execute(delete(InventoryCity).where(InventoryCity.name == "IPAM-Stadt"))
    db.execute(delete(InventoryDepartment).where(InventoryDepartment.name.like("IPAM-%")))
    db.commit()


@pytest.fixture
def db(migrated_db: None, db_session: Session) -> Iterator[Session]:
    _clean(db_session)
    yield db_session
    _clean(db_session)


@pytest.fixture
def client(db: Session, tmp_path: Path) -> TestClient:
    return client_for(make_app(settings_with_key(tmp_path)))


def send(client: TestClient, method: str, path: str, body: Any = None, code: int = 200) -> Any:
    response = client.request(method, f"{API}{path}", json=body, headers=HEADERS)
    assert response.status_code == code, (method, path, response.status_code, response.text)
    return (
        response.json()
        if response.headers["content-type"].startswith("application/json")
        else response.content
    )


def net(client: TestClient, cidr: str, name: str = "Netz A", **more: Any) -> int:
    return int(send(client, "post", "/netze", {"cidr": cidr, "name": name, **more})["id"])


def vlan(client: TestClient, number: int, name: str = "", **more: Any) -> int:
    body = {"number": number, "name": name or f"VLAN {number}", **more}
    return int(send(client, "post", "/vlans", body)["id"])


def user_id(db: Session, oid: str) -> str:
    return str(db.scalars(select(User.id).where(User.entra_oid == f"test:{oid}")).one())


def two_areas(client: TestClient, db: Session) -> tuple[int, int]:
    """Bereiche A (für „ipam-a“, nur Leser) und B (für niemanden); danach ist A angemeldet."""
    login_as(client, READER, oid="ipam-a")
    login_as(client, ADMIN, oid="ipam-admin")
    a = {"name": "Abteilung A", "grants": [{"user_id": user_id(db, "ipam-a")}]}
    send(client, "post", "/bereiche", a, 201)
    areas = send(client, "post", "/bereiche", {"name": "Abteilung B"}, 201)["areas"]
    ids = {area["name"]: area["id"] for area in areas}
    return ids["Abteilung A"], ids["Abteilung B"]


@pytest.mark.db
def test_reader_changes_nothing(db: Session, client: TestClient) -> None:
    login_as(client, EDITOR, oid="ipam-pflege")
    subnet = net(client, "10.0.0.0/24")
    host = send(client, "post", f"/netze/{subnet}/adressen", {"address": "10.0.0.5", "name": "x"})
    text = {"text": "10.0.1.0/24;B"}
    body = {"cidr": "10.0.1.0/24", "name": "B"}
    address = {"address": "10.0.0.6", "name": "y"}
    calls: list[tuple[str, str, Any]] = [
        ("post", "/netze", body),
        ("put", f"/netze/{subnet}", {**body, "cidr": "10.0.0.0/24"}),
        ("delete", f"/netze/{subnet}", None),
        ("post", f"/netze/{subnet}/adressen", address),
        ("put", f"/netze/adressen/{host['id']}", address),
        ("delete", f"/netze/adressen/{host['id']}", None),
        ("post", "/netze/liste/preview", text),
        ("post", "/netze/liste/apply", text),
        ("post", f"/netze/{subnet}/adressen/liste/preview", {"text": "10.0.0.7;z"}),
        ("post", f"/netze/{subnet}/adressen/liste/apply", {"text": "10.0.0.7;z"}),
        ("get", "/netze/firewall", None),
        ("post", "/netze/firewall/apply", {"items": [body]}),
        ("get", "/netze/auswahl/hardware?q=ab", None),
        ("post", "/netze/bulk/preview", {"ids": [subnet], "action": "loeschen"}),
        ("post", "/netze/bulk/apply", {"ids": [subnet], "action": "loeschen"}),
        ("post", "/netze/adressen/bulk/preview", {"ids": [host["id"]], "action": "freigeben"}),
        ("post", "/netze/adressen/bulk/apply", {"ids": [host["id"]], "action": "freigeben"}),
    ]
    areas: list[tuple[str, str, Any]] = [
        ("get", "/bereiche", None),
        ("post", "/bereiche", {"name": "Neu"}),
        ("put", "/bereiche/1", {"name": "Neu"}),
        ("delete", "/bereiche/1", None),
    ]
    reads: list[tuple[str, str, Any]] = [
        ("get", "/netze", None),
        ("get", "/netze/suche?q=10.0", None),
        ("get", f"/netze/{subnet}", None),
        ("get", f"/netze/{subnet}/verlauf", None),
        ("post", "/netze/export", {"ids": None}),
    ]
    # „Pflegen“ verwaltet keine Bereiche
    for method, path, payload in areas:
        send(client, method, path, payload, 403)
    # Lesen: alles sehen, nichts ändern
    login_as(client, READER, oid="ipam-leser")
    for method, path, payload in calls + areas:
        send(client, method, path, payload, 403)
    for method, path, payload in reads:
        send(client, method, path, payload)
    data = send(client, "get", "/netze")
    assert data["can_create"] is False and data["can_manage"] is False
    assert data["subnets"][0]["can_edit"] is False
    # Ohne Recht „Netz“ gar nichts, auch nicht mit anderen Rechten
    login_as(client, ["Bestand.Reader", "Bestand.Editor", "FortiGate.Reader"], oid="ipam-fremd")
    for method, path, payload in calls + areas + reads:
        send(client, method, path, payload, 403)
    db.expire_all()
    assert db.scalars(select(NetSubnet.cidr)).all() == ["10.0.0.0/24"]
    assert db.scalars(select(NetHost.address)).all() == ["10.0.0.5"]


@pytest.mark.db
def test_subnet_rules(db: Session, client: TestClient) -> None:
    login_as(client, EDITOR, oid="ipam-pflege")
    twenty, thirty = vlan(client, 20), vlan(client, 30)
    subnet = net(
        client, "10.0.0.0/24", vlan_id=twenty, dhcp_from="10.0.0.100", dhcp_to="10.0.0.199"
    )
    send(client, "post", "/ip-blocks", {"cidr": "203.0.113.8/29"})
    for cidr, code in (
        ("10.0.0.0/24", 409),
        ("10.0.0.0/25", 409),
        ("10.0.0.0/16", 409),
        ("203.0.113.0/24", 409),  # öffentlicher Block
        ("10.0.1.1/24", 422),
        ("10.0.0.0/7", 422),
        ("127.0.0.0/8", 422),
        ("fe80::/64", 422),
        ("kein-netz", 422),
    ):
        send(client, "post", "/netze", {"cidr": cidr, "name": "x"}, code)
    # Umgekehrt: kein öffentlicher Block auf einem internen Netz
    send(client, "post", "/ip-blocks", {"cidr": "10.0.0.0/29"}, 409)
    base = {"cidr": "10.0.1.0/24", "name": "x"}
    for more in (
        {"name": "  \u0000 "},
        {"vlan_id": 0},
        {"vlan_id": 2_000_000_000},
        {"dhcp_from": "10.0.1.5"},
        {"dhcp_from": "10.0.1.9", "dhcp_to": "10.0.1.5"},
        {"dhcp_from": "10.0.1.0", "dhcp_to": "10.0.1.5"},
        {"dhcp_from": "10.0.2.1", "dhcp_to": "10.0.2.5"},
        {"dhcp_from": "2001:db8::1", "dhcp_to": "2001:db8::2"},
        {"site_id": 2_000_000_000},
        {"department_id": 2_000_000_000},
        {"area_id": 2_000_000_000},
        {"area_id": 99_999_999_999},
    ):
        send(client, "post", "/netze", {**base, **more}, 422)
    # Eine vor dem Update geöffnete Seite schickt noch die Nummer; den Grund zeigt sie an
    old = send(client, "post", "/netze", {**base, "vlan": 20}, 409)
    assert old["detail"] == "Die Werkbank wurde aktualisiert. Bitte lade die Seite neu."

    add = f"/netze/{subnet}/adressen"
    host = send(client, "post", add, {"address": "10.0.0.1", "name": "fw", "kind": "gateway"})["id"]
    send(client, "post", add, {"address": "10.0.0.150", "name": "fest im DHCP"})
    for address, code in (
        ("10.0.0.1", 409),
        ("10.0.0.0", 422),
        ("10.0.0.255", 422),
        ("10.0.1.1", 422),
        ("::ffff:10.0.0.7", 422),
        ("x", 422),
    ):
        send(client, "post", add, {"address": address, "name": "x"}, code)
    send(client, "post", add, {"address": "10.0.0.7", "name": "x", "kind": "quatsch"}, 422)

    out = send(client, "get", f"/netze/{subnet}")
    # 254 nutzbar, 100 DHCP, eine Adresse außerhalb des DHCP-Bereichs
    assert out["subnet"]["usable"] == 254 and out["subnet"]["used"] == 2
    assert out["subnet"]["free"] == 153 and out["next_free"] == "10.0.0.2"
    assert [item["in_dhcp"] for item in out["hosts"]] == [False, True]
    # Verkleinern: Adressen fielen heraus oder lägen auf dem Rand
    small = {"cidr": "10.0.0.0/25", "name": "x"}
    assert "10.0.0.150" in send(client, "put", f"/netze/{subnet}", small, 409)["detail"]
    # Adresse umziehen: Verlauf der alten endet, die neue beginnt
    move = {"address": "10.0.0.2", "name": "fw", "kind": "gateway"}
    send(client, "put", f"/netze/adressen/{host}", move)
    old = send(client, "get", "/ip-verlauf?adresse=10.0.0.1")
    assert [row["action"] for row in old] == ["freigegeben", "eingetragen"]
    send(client, "put", f"/netze/adressen/{host}", {**move, "address": "10.0.0.150"}, 409)
    # Verlauf des Netzes: nur echte Änderungen
    same = {
        "cidr": "10.0.0.0/24",
        "name": "Netz A",
        "vlan_id": twenty,
        "dhcp_from": "10.0.0.100",
        "dhcp_to": "10.0.0.199",
    }
    send(client, "put", f"/netze/{subnet}", same)
    send(client, "put", f"/netze/{subnet}", {**same, "vlan_id": thirty})
    history = send(client, "get", f"/netze/{subnet}/verlauf")
    assert [row["action"] for row in history] == ["geaendert", "angelegt"]
    assert history[0]["changes"] == [{"feld": "VLAN", "vorher": "VLAN 20", "nachher": "VLAN 30"}]
    # Löschen nimmt Adressen und ihren Verlauf mit, der öffentliche Block bleibt
    send(client, "post", "/ips", {"address": "203.0.113.10", "purpose": "nat"})
    assert send(client, "delete", f"/netze/{subnet}") == {"adressen": 2}
    send(client, "delete", f"/netze/{subnet}", None, 404)
    assert send(client, "get", "/ip-verlauf?adresse=10.0.0.1") == []
    assert len(send(client, "get", "/ip-verlauf?adresse=203.0.113.10")) == 1
    db.expire_all()
    assert db.scalars(select(NetHost.id)).all() == []


@pytest.mark.db
def test_areas_limit_who_maintains(db: Session, client: TestClient) -> None:
    """Angriffe auf fremde Bereiche: direkt, durch Verschieben, in Listen und Mehrfachaktionen."""
    login_as(client, ADMIN, oid="ipam-admin")
    loose = net(client, "10.3.0.0/24", "Ohne Bereich")
    a, b = two_areas(client, db)
    foreign = net(client, "10.2.0.0/24", "Fremd", area_id=b)
    other = send(
        client, "post", f"/netze/{foreign}/adressen", {"address": "10.2.0.5", "name": "f"}
    )["id"]

    login_as(client, READER, oid="ipam-a")
    data = send(client, "get", "/netze")
    assert data["can_create"] is True and data["without_area"] is False
    assert [area["id"] for area in data["own_areas"]] == [a]
    # Lesen darf sie alles
    assert {row["cidr"]: row["can_edit"] for row in data["subnets"]} == {
        "10.2.0.0/24": False,
        "10.3.0.0/24": False,
    }
    own = net(client, "10.1.0.0/24", "Eigen", area_id=a)
    mine = send(client, "post", f"/netze/{own}/adressen", {"address": "10.1.0.5", "name": "m"})
    new = {"cidr": "10.4.0.0/24", "name": "x"}
    send(client, "post", "/netze", {**new, "area_id": b}, 403)
    send(client, "post", "/netze", new, 422)  # ohne Bereich
    keep = {"cidr": "10.1.0.0/24", "name": "Eigen"}
    # Eigenes Netz nicht in einen fremden oder keinen Bereich schieben
    send(client, "put", f"/netze/{own}", {**keep, "area_id": b}, 403)
    send(client, "put", f"/netze/{own}", {**keep, "area_id": None}, 422)
    # Fremdes Netz nicht zu sich holen
    for target in (foreign, loose):
        take = {"cidr": "10.9.0.0/24", "name": "geholt", "area_id": a}
        send(client, "put", f"/netze/{target}", take, 403)
        send(client, "delete", f"/netze/{target}", None, 403)
        send(client, "post", f"/netze/{target}/adressen", {"address": "10.2.0.9", "name": "x"}, 403)
        rows = {"text": "10.2.0.9;x"}
        send(client, "post", f"/netze/{target}/adressen/liste/apply", rows, 403)
    send(client, "put", f"/netze/adressen/{other}", {"address": "10.2.0.6", "name": "x"}, 403)
    send(client, "delete", f"/netze/adressen/{other}", None, 403)
    for path in ("/netze/liste/preview", "/netze/liste/apply"):
        send(client, "post", path, {"text": "10.4.0.0/24;x", "area_id": b}, 403)
        send(client, "post", path, {"text": "10.4.0.0/24;x"}, 422)
    # Mehrfach: Fremdes wird übersprungen, ein fremder Bereich als Ziel abgelehnt
    ids = [own, foreign, loose, 2_000_000_000]
    preview = send(client, "post", "/netze/bulk/preview", {"ids": ids, "action": "loeschen"})
    assert preview["affected"] == 1 and preview["warning"]
    reasons = {group["reason"]: group["count"] for group in preview["groups"] if group["reason"]}
    assert reasons == {"gehört nicht zu deinen Bereichen": 2, "gibt es nicht mehr": 1}
    move = {"ids": [own], "action": "bereich", "value": b}
    send(client, "post", "/netze/bulk/apply", move, 403)
    send(client, "post", "/netze/bulk/apply", {**move, "value": None}, 422)
    grab = {"ids": [foreign], "action": "bereich", "value": a}
    assert send(client, "post", "/netze/bulk/apply", grab)["affected"] == 0
    release = {"ids": [mine["id"], other], "action": "freigeben"}
    result = send(client, "post", "/netze/adressen/bulk/apply", release)
    assert result["affected"] == 1 and result["skipped"] == 1
    # Freigabe im Bereich gibt kein Recht auf DNS und öffentliche IPs
    send(client, "post", "/ip-blocks", {"cidr": "203.0.113.8/29"}, 403)
    send(client, "post", "/zones", {"name": "x.example"}, 403)
    # „Pflegen“ ohne Freigabe ändert nichts mehr, sobald es Bereiche gibt
    login_as(client, EDITOR, oid="ipam-pflege")
    send(client, "delete", f"/netze/{loose}", None, 403)
    send(client, "post", "/netze", new, 403)
    assert send(client, "get", "/netze")["can_create"] is False
    db.expire_all()
    assert {row.cidr: row.area_id for row in db.scalars(select(NetSubnet))} == {
        "10.1.0.0/24": a,
        "10.2.0.0/24": b,
        "10.3.0.0/24": None,
    }
    assert db.scalars(select(NetHost.address)).all() == ["10.2.0.5"]


@pytest.mark.db
def test_area_is_required(db: Session, client: TestClient) -> None:
    """Auch „Verwalten“ legt nichts ohne Bereich ab, sobald es einen gibt; Älteres bleibt stehen."""
    login_as(client, ADMIN, oid="ipam-admin")
    assert send(client, "get", "/netze")["without_area"] is True
    old = net(client, "10.3.0.0/24", "Älter")
    same = {"cidr": "10.3.0.0/24", "name": "Umbenannt"}
    send(client, "put", f"/netze/{old}", same)
    a, _ = two_areas(client, db)
    assert send(client, "get", "/netze")["without_area"] is False
    new = {"cidr": "10.4.0.0/24", "name": "x"}
    assert "Bereich" in send(client, "post", "/netze", new, 422)["detail"]
    for path in ("/netze/liste/preview", "/netze/liste/apply"):
        send(client, "post", path, {"text": "10.4.0.0/24;x"}, 422)
    login_as(client, [*ADMIN, "FortiGate.Reader"], oid="ipam-admin")
    pick = {"items": [{"cidr": "10.4.0.0/24", "name": "x"}]}
    assert "Bereich" in send(client, "post", "/netze/firewall/apply", pick, 422)["detail"]
    # Beim nächsten Bearbeiten gehört das ältere Netz in einen Bereich; Adressen gehen weiter
    send(client, "put", f"/netze/{old}", same, 422)
    send(client, "post", f"/netze/{old}/adressen", {"address": "10.3.0.5", "name": "x"})
    move = {"ids": [old], "action": "bereich", "value": a}
    assert send(client, "post", "/netze/bulk/apply", move)["affected"] == 1
    send(client, "post", "/netze/bulk/preview", {**move, "value": None}, 422)
    send(client, "put", f"/netze/{old}", same, 422)
    send(client, "put", f"/netze/{old}", {**same, "area_id": a})


@pytest.mark.db
def test_area_administration(db: Session, client: TestClient) -> None:
    a, b = two_areas(client, db)
    # Doppelte Namen, unbekannte und doppelte Freigaben
    send(client, "post", "/bereiche", {"name": "abteilung a"}, 409)
    person = user_id(db, "ipam-a")
    profile = PermissionProfile(name="IPAM-Profil", levels={}, known_areas=[])
    db.add(profile)
    db.commit()
    wrong: list[list[dict[str, Any]]] = [
        [{}],
        [{"user_id": person, "profile_id": profile.id}],
        [{"user_id": person}, {"user_id": person}],
        [{"user_id": str(uuid.uuid4())}],
        [{"profile_id": 2_000_000_000}],
    ]
    for grants in wrong:
        send(client, "post", "/bereiche", {"name": "C", "grants": grants}, 422)
    # Freigabe über ein Profil wirkt sofort, Entziehen auch
    data = send(
        client,
        "put",
        f"/bereiche/{b}",
        {"name": "Abteilung B", "grants": [{"profile_id": profile.id}]},
    )
    area = next(item for item in data["areas"] if item["id"] == b)
    assert area["grants"][0]["name"] == "IPAM-Profil"
    login_as(client, READER, oid="ipam-b")
    assert send(client, "get", "/netze")["can_create"] is False
    membership = UserPermissionProfile(
        user_id=uuid.UUID(user_id(db, "ipam-b")), profile_id=profile.id
    )
    db.add(membership)
    db.commit()
    subnet = net(client, "10.5.0.0/24", area_id=b)
    db.delete(membership)
    db.commit()
    send(client, "delete", f"/netze/{subnet}", None, 403)
    # Eine Freigabe ohne Recht „Netz“ wirkt nicht und ist gekennzeichnet
    login_as(client, ["Tools.User"], oid="ipam-a")
    send(client, "get", "/netze", None, 403)
    login_as(client, ADMIN, oid="ipam-admin")
    first = next(i for i in send(client, "get", "/bereiche")["areas"] if i["id"] == a)
    assert first["grants"][0]["effective"] is False
    # Löschen nur ohne Netze
    assert "1" in send(client, "delete", f"/bereiche/{b}", None, 409)["detail"]
    send(client, "delete", f"/netze/{subnet}")
    assert [i["id"] for i in send(client, "delete", f"/bereiche/{b}")["areas"]] == [a]
    send(client, "delete", f"/bereiche/{b}", None, 404)
    actions = set(db.scalars(select(AuditLog.action)))
    assert {"netz_bereich.angelegt", "netz_bereich.geaendert", "netz_bereich.geloescht"} <= actions
    # Ändern verlangt eine frische Anmeldung, Ansehen nicht
    db.execute(update(UserSession).values(authenticated_at=now_utc() - timedelta(hours=2)))
    db.commit()
    send(client, "get", "/bereiche")
    for method, path in (("post", "/bereiche"), ("put", f"/bereiche/{a}")):
        assert send(client, method, path, {"name": "X"}, 403)
    send(client, "delete", f"/bereiche/{a}", None, 403)


@pytest.mark.db
def test_dns_and_monitoring(db: Session, client: TestClient) -> None:
    public = NetZone(name="example.com", kind="oeffentlich", check="keine")
    internal = NetZone(name="intern.example", kind="intern", check="keine")
    db.add_all([public, internal])
    db.flush()
    db.add_all(
        [
            NetRecord(zone_id=internal.id, name="alt", type="A", value="10.0.0.9"),
            NetRecord(zone_id=internal.id, name="pc", type="A", value="10.0.0.120"),
            ZbxHost(
                hostid="1",
                host="geheim-host",
                name="geheim-host",
                interfaces=[{"address": "10.0.0.8"}, {"address": "name.example"}, "x"],
                groups=[],
                templates=[],
            ),
        ]
    )
    db.commit()
    login_as(client, EDITOR, oid="ipam-pflege")
    subnet = net(client, "10.0.0.0/24", dhcp_from="10.0.0.100", dhcp_to="10.0.0.199")
    add = f"/netze/{subnet}/adressen"
    host = {"address": "10.0.0.10", "name": "drucker-01"}
    # Nur interne Zonen, gültiger Name; bei einem Fehler wird auch die Adresse nicht eingetragen
    for dns in (
        {"zone_id": public.id, "name": "drucker-01"},
        {"zone_id": 2_000_000_000, "name": "drucker-01"},
        {"zone_id": internal.id, "name": "kein name"},
    ):
        send(client, "post", add, {**host, "dns": dns}, 422)
    ok = {**host, "dns": {"zone_id": internal.id, "name": "drucker-01"}}
    host_id = send(client, "post", add, ok)["id"]
    send(client, "put", f"/netze/adressen/{host_id}", ok, 422)
    out = send(client, "get", f"/netze/{subnet}")
    assert out["hosts"][0]["dns"]["names"] == ["drucker-01.intern.example"]
    assert [zone["name"] for zone in out["dns_zones"]] == ["intern.example"]
    # Nicht eingetragen, aber genutzt; im DHCP-Bereich kein Hinweis, kein Name aus dem Monitoring
    assert [item["address"] for item in out["seen"]] == ["10.0.0.8", "10.0.0.9"]
    assert "geheim" not in str(out)
    assert "alt.intern.example" in out["seen"][1]["hints"][0]
    listed = send(client, "get", "/netze")
    assert listed["subnets"][0]["hints"] == 2
    # Wer das Netz pflegt, übernimmt sie gesammelt; sonst stehen sie als Punkte über der Liste
    assert listed["todo"] == [] and listed["todo_total"] == 0
    assert [row["address"] for row in send(client, "get", "/genutzt")["rows"]] == [
        "10.0.0.8",
        "10.0.0.9",
    ]
    login_as(client, READER, oid="ipam-leser")
    assert send(client, "get", "/genutzt") == {"rows": [], "total": 0}
    seen = send(client, "get", "/netze")
    assert [(item["address"], item["registered"]) for item in seen["todo"]] == [
        ("10.0.0.8", False),
        ("10.0.0.9", False),
    ]
    assert seen["todo_total"] == 2 and seen["todo"][0]["subnet_id"] == subnet
    assert "geheim" not in str(seen) + str(listed)
    login_as(client, EDITOR, oid="ipam-pflege")
    assert listed["subnets"][0]["next_free"] == out["next_free"] == "10.0.0.1"
    # Suche über Name, DNS-Name und Adresse, auch nicht eingetragen; Platzhalter sind Text
    found = send(client, "get", "/netze/suche?q=drucker")
    assert all(isinstance(hit["item_id"], int) for hit in found)
    assert [(hit["address"], hit["net_id"]) for hit in found] == [("10.0.0.10", subnet)]
    assert send(client, "get", "/netze/suche?q=10.0.0.77")[0]["text"] == "nicht eingetragen"
    assert [hit["address"] for hit in send(client, "get", "/netze/suche?q=alt.intern")] == [
        "10.0.0.9"
    ]
    assert send(client, "get", "/netze/suche?q=%25%25") == []
    # Bereich ohne DNS-Recht: Adresse ja, DNS-Eintrag nein
    a, _ = two_areas(client, db)
    login_as(client, ADMIN, oid="ipam-admin")
    move = {"ids": [subnet], "action": "bereich", "value": a}
    assert send(client, "post", "/netze/bulk/apply", move)["affected"] == 1
    login_as(client, READER, oid="ipam-a")
    assert send(client, "get", f"/netze/{subnet}")["dns_zones"] == []
    second = {"address": "10.0.0.11", "name": "b"}
    dns = {"zone_id": internal.id, "name": "b"}
    send(client, "post", add, {**second, "dns": dns}, 403)
    send(client, "post", add, second)
    db.expire_all()
    assert len(db.scalars(select(NetRecord.id)).all()) == 3


@pytest.mark.db
def test_department_of_an_area(db: Session, client: TestClient) -> None:
    a, b = two_areas(client, db)
    before = net(client, "10.6.0.0/24", area_id=a)
    one, two = InventoryDepartment(name="IPAM-A"), InventoryDepartment(name="IPAM-B")
    db.add_all([one, two])
    db.commit()
    ids = (one.id, two.id)
    grants = [{"user_id": user_id(db, "ipam-a")}]
    path, body = f"/bereiche/{a}", {"name": "Abteilung A", "grants": grants}

    def shown(data: dict[str, Any]) -> Any:
        return next(item for item in data["areas"] if item["id"] == a)["department"]

    data = send(client, "put", path, {**body, "department_id": ids[0]})
    assert shown(data) == {
        "id": ids[0],
        "name": "IPAM-A",
        "color": "blau",
        "short": "IA",
    }
    assert {
        "id": ids[1],
        "name": "IPAM-B",
        "color": "blau",
        "short": "IB",
    } in data["departments"]
    # Vorhandene Netze ändern sich nicht mit, und der Server ergänzt nichts von sich aus
    new = {"cidr": "10.6.1.0/24", "name": "Neu", "area_id": a}
    send(client, "post", "/netze", new, 422)
    fresh = send(client, "post", "/netze", {**new, "department_id": ids[1]})["id"]
    rows = {row["id"]: row for row in send(client, "get", "/netze")["subnets"]}
    assert rows[before]["responsible"] is None
    assert rows[fresh]["responsible"]["department"]["id"] == ids[1]
    # Eine vor dem Update geöffnete Seite nimmt sie nicht heraus, eine neue schon
    assert shown(send(client, "put", path, body)) == {
        "id": ids[0],
        "name": "IPAM-A",
        "color": "blau",
        "short": "IA",
    }
    assert shown(send(client, "put", path, {**body, "department_id": None})) is None
    send(client, "put", path, {**body, "department_id": 2_000_000_000}, 422)
    send(client, "put", path, {**body, "department_id": 0}, 422)
    send(client, "put", path, {**body, "department_id": ids[1]})
    send(client, "delete", f"/netze/{fresh}")
    # Mit „Verwalten“ sind alle wählbar, Mitglied ist man nur mit Freigabe
    for listing in ("/netze", "/vlans"):
        own = {row["id"]: row for row in send(client, "get", listing)["own_areas"]}
        assert own[a] == {
            "id": a,
            "name": "Abteilung A",
            "member": False,
            "department_id": ids[1],
        }
        assert set(own) == {a, b}
    login_as(client, READER, oid="ipam-a")
    own_areas = send(client, "get", "/netze")["own_areas"]
    assert [(row["id"], row["member"]) for row in own_areas] == [(a, True)]
    # Ändern darf es nur, wer Bereiche verwaltet
    send(client, "put", path, {**body, "department_id": ids[0]}, 403)
    # Solange sie hinterlegt ist, lässt sich die Abteilung nicht löschen
    login_as(client, ["Bestand.Reader", "Bestand.Editor"], oid="ipam-stamm")
    answer = client.delete(f"/api/inventory/departments/{ids[1]}", headers=HEADERS)
    assert answer.status_code == 409 and "Pflegebereich" in answer.json()["detail"]
    assert client.delete(f"/api/inventory/departments/{ids[0]}", headers=HEADERS).status_code == 200


@pytest.mark.db
def test_inventory_links(db: Session, client: TestClient) -> None:
    city = InventoryCity(name="IPAM-Stadt")
    db.add(city)
    db.flush()
    site = InventorySite(city_id=city.id, name="IPAM-Standort")
    first = InventoryDepartment(name="IPAM-Abteilung")
    kind = db.scalars(select(InventoryKind)).first() or InventoryKind(name="IPAM-Art")
    db.add_all([site, first, kind])
    db.flush()
    device = InventoryHardware(kind_id=kind.id, name="IPAM-Gerät", hostname="pc-geheim")
    db.add(device)
    db.commit()

    login_as(client, EDITOR, oid="ipam-pflege")
    subnet = net(client, "10.0.0.0/24", site_id=site.id, department_id=first.id)
    row = send(client, "get", "/netze")["subnets"][0]
    assert row["site"]["name"] == "IPAM-Standort, IPAM-Stadt"
    assert row["responsible"] == {
        "department": {
            "id": first.id,
            "name": "IPAM-Abteilung",
            "color": "blau",
            "short": "IA",
        },
        "position": "",
        "name": "",
        "oid": None,
        "link": None,
    }
    choices = send(client, "get", "/netze")["departments"]
    assert first.id in [entry["id"] for entry in choices]
    # Gerät: wählen und sehen nur mit Recht im IT-Bestand
    add = f"/netze/{subnet}/adressen"
    host = {"address": "10.0.0.10", "name": "pc", "hardware_id": device.id}
    send(client, "get", "/netze/auswahl/hardware?q=pc", None, 403)
    send(client, "post", add, host, 403)
    login_as(client, [*EDITOR, "Bestand.Reader"], oid="ipam-bestand")
    assert send(client, "get", "/netze/auswahl/hardware?q=pc-ge")[0]["id"] == device.id
    host_id = send(client, "post", add, host)["id"]
    shown = send(client, "get", f"/netze/{subnet}")["hosts"][0]
    assert shown["hardware"]["label"] == "pc-geheim"
    assert f"Gerät Nr. {device.id}" in str(send(client, "get", "/ip-verlauf?adresse=10.0.0.10"))
    login_as(client, EDITOR, oid="ipam-pflege")
    hidden = send(client, "get", f"/netze/{subnet}")
    assert hidden["hosts"][0]["hardware"] is None and hidden["hosts"][0]["hardware_hidden"] is True
    assert "pc-geheim" not in str(hidden)
    history = send(client, "get", "/ip-verlauf?adresse=10.0.0.10")
    assert "pc-geheim" not in str(history) and "Gerät Nr." not in str(history)
    # Dass ein Gerät dazukam, bleibt sichtbar
    linked = {"feld": "Gerät", "vorher": "", "nachher": "Gerät"}
    assert linked in [change for entry in history for change in entry["changes"]]
    # Ohne das Recht nimmt der Server kein Gerät an
    answers = [
        send(client, "put", f"/netze/adressen/{host_id}", {**host, "hardware_id": number}, 403)
        for number in (device.id, 999999)
    ]
    assert answers[0] == answers[1]
    # Ohne das Recht bleibt die Verknüpfung beim Ändern erhalten
    send(client, "put", f"/netze/adressen/{host_id}", {"address": "10.0.0.10", "name": "neu"})
    db.expire_all()
    assert db.scalars(select(NetHost.hardware_id)).one() == device.id

    # Der Standort lässt sich nicht unter dem Netz weg löschen
    db.rollback()
    login_as(client, ["Standorte.Reader", "Standorte.Admin"], oid="ipam-standortpflege")
    gone = client.delete(f"/api/inventory/sites/{site.id}", headers=HEADERS)
    assert gone.status_code == 409, gone.text


@pytest.mark.db
def test_lists_are_all_or_nothing(db: Session, client: TestClient) -> None:
    login_as(client, EDITOR, oid="ipam-pflege")
    bad = {"text": "10.0.0.0/24;A;20\n10.0.0.0/25;B"}
    preview = send(client, "post", "/netze/liste/preview", bad)
    assert preview["problems"] == 1 and preview["rows"][0]["vlan"] == 20
    assert preview["new_vlans"] == [20]
    assert "Zeile 2" in send(client, "post", "/netze/liste/apply", bad, 409)["detail"]
    db.expire_all()
    assert db.scalars(select(NetSubnet.id)).all() == []
    assert db.scalars(select(NetVlan.id)).all() == []
    good = {"text": "Netz;Name;VLAN;Notiz\n10.0.0.0/24;A;20;=1+1\n10.0.1.0/24;B"}
    assert send(client, "post", "/netze/liste/apply", good) == {"count": 2}
    ids = {row["cidr"]: row["id"] for row in send(client, "get", "/netze")["subnets"]}
    add = f"/netze/{ids['10.0.0.0/24']}/adressen/liste"
    wrong = {"text": "10.0.0.5;a\n10.0.1.5;b"}
    assert send(client, "post", f"{add}/preview", wrong)["problems"] == 1
    send(client, "post", f"{add}/apply", wrong, 409)
    right = {"text": "10.0.0.5\tpc\tEtage 1\n10.0.0.6\tdrucker"}
    assert send(client, "post", f"{add}/apply", right) == {"count": 2}
    assert len(send(client, "get", "/ip-verlauf?adresse=10.0.0.5")) == 1
    send(client, "post", "/netze/liste/preview", {"text": ""}, 422)
    # Excel: zwei Blätter, Text bleibt Text
    content = send(client, "post", "/netze/export", {"ids": None})
    nets = sheet_rows(content, 1)
    assert nets[1][0] == "10.0.0.0/24" and "=1+1" in nets[1]
    assert sheet_rows(content, 2)[1][0] == "10.0.0.5"
    one = send(client, "post", "/netze/export", {"ids": [ids["10.0.1.0/24"]]})
    assert len(sheet_rows(one, 1)) == 2


@pytest.mark.db
def test_firewall_takeover(db: Session, client: TestClient, tmp_path: Path) -> None:
    device = FgDevice(
        name="fw-a",
        url="https://fw-a.example.com",
        token_encrypted=encrypt_secret(settings_with_key(tmp_path), "geheim"),
        position=0,
        runtime={},
    )
    db.add(device)
    db.flush()
    now = now_utc()
    interfaces = [
        {"name": "vlan20", "alias": "Clients", "ip": "10.0.20.1/24"},
        {"name": "lan", "alias": "", "ip": "10.0.0.1/16"},
        {"name": "dmz", "alias": "", "ip": "10.9.0.1/24"},
        {"name": "wan1", "ip": "203.0.113.9/29"},
        {"name": "tunnel", "ip": "10.8.0.1/32"},
        {"name": "leer", "ip": ""},
        "kaputt",
    ]
    db.add(
        FgSnapshot(
            device_id=device.id,
            taken_at=now,
            seen_at=now,
            digest="a",
            data={"interfaces": interfaces},
        )
    )
    db.commit()
    login_as(client, EDITOR, oid="ipam-pflege")
    assert send(client, "get", "/netze")["can_firewall"] is False
    send(client, "get", "/netze/firewall", None, 403)
    pick = {"cidr": "10.0.20.0/24", "name": "Clients", "vlan": 20}
    send(client, "post", "/netze/firewall/apply", {"items": [pick]}, 403)
    login_as(client, [*EDITOR, "FortiGate.Reader"], oid="ipam-fw")
    net(client, "10.9.0.0/25", "DMZ alt")
    rows = {row["cidr"]: row for row in send(client, "get", "/netze/firewall")}
    assert set(rows) == {"10.0.20.0/24", "10.0.0.0/16", "10.9.0.0/24"}
    assert rows["10.0.20.0/24"]["vlan"] == 20 and rows["10.0.20.0/24"]["name"] == "Clients"
    assert "DMZ alt" in rows["10.9.0.0/24"]["problem"]
    # Nur, was wirklich in der Firewall steht; nichts, was sich überschneidet
    for items in (
        [{**pick, "cidr": "10.77.0.0/24"}],
        [{**pick, "cidr": "10.9.0.0/24"}],
        [pick, {**pick, "cidr": "10.0.0.0/16"}],
    ):
        send(client, "post", "/netze/firewall/apply", {"items": items}, 409)
    assert send(client, "post", "/netze/firewall/apply", {"items": [pick]}) == {"count": 1}
    db.expire_all()
    host = db.scalars(select(NetHost)).one()
    assert (host.address, host.kind) == ("10.0.20.1", "gateway")
    # Das VLAN dazu ist mit entstanden
    made = db.scalars(select(NetVlan)).one()
    assert (made.number, made.name) == (20, "Clients")
    assert db.scalars(select(NetSubnet.vlan_id).where(NetSubnet.version == 4)).all().count(made.id)
    again = {row["cidr"]: row for row in send(client, "get", "/netze/firewall")}
    assert again["10.0.20.0/24"]["problem"] == "Ist schon eingetragen."


@pytest.mark.db
def test_bulk(db: Session, client: TestClient, tmp_path: Path) -> None:
    login_as(client, EDITOR, oid="ipam-pflege")
    ids = [net(client, f"10.0.{n}.0/24", f"N{n}") for n in range(3)]
    hosts = [
        send(client, "post", f"/netze/{ids[0]}/adressen", {"address": f"10.0.0.{n}", "name": "h"})
        for n in (5, 6)
    ]
    host_ids = [host["id"] for host in hosts]
    body = {"ids": host_ids, "action": "art", "kind": "reserviert"}
    preview = send(client, "post", "/netze/adressen/bulk/preview", body)
    assert preview["samples"][0]["after"] == "reserviert"
    assert send(client, "post", "/netze/adressen/bulk/apply", body)["affected"] == 2
    assert send(client, "post", "/netze/adressen/bulk/apply", body)["unchanged"] == 2
    unknown = {"ids": ids, "action": "standort", "value": 2_000_000_000}
    send(client, "post", "/netze/bulk/preview", unknown, 422)
    # Im Hintergrund: Rechte werden erneut geprüft, auch die je Bereich
    login_as(client, ADMIN, oid="ipam-admin")
    send(client, "post", "/bereiche", {"name": "Neu"}, 201)
    login_as(client, EDITOR, oid="ipam-pflege")
    person = user_id(db, "ipam-pflege")
    db.execute(delete(Notification))
    db.commit()
    bulk_job(
        db,
        settings_with_key(tmp_path),
        {
            "runner": "netz.subnetz",
            "user_id": person,
            "body": {"ids": ids, "action": "loeschen"},
            "ip": None,
        },
    )
    db.expire_all()
    assert len(db.scalars(select(NetSubnet.id)).all()) == 3
    title = db.scalars(select(Notification.title)).one()
    assert "nicht ausgeführt" in title
    login_as(client, ADMIN, oid="ipam-admin")
    gone = send(client, "post", "/netze/bulk/apply", {"ids": ids, "action": "loeschen"})
    assert gone["affected"] == 3
    db.expire_all()
    assert db.scalars(select(NetIpHistory.id)).all() == []


@pytest.mark.db
def test_area_people_stay_in_private_ranges(db: Session, client: TestClient) -> None:
    """Ein freigegebener Bereich erlaubt keine Netze, die andere oder öffentliche Blöcke sperren."""
    a, _ = two_areas(client, db)
    login_as(client, READER, oid="ipam-a")
    wide = [
        "198.51.100.0/24",
        "8.8.8.0/24",
        "240.0.0.0/8",
        "10.0.0.0/8",
        "2001:db8::/32",
        "fd00::/16",
    ]
    for cidr in wide:
        body = {"cidr": cidr, "name": "x", "area_id": a}
        assert "Pflegen" in send(client, "post", "/netze", body, 422)["detail"]
    listed = {"text": "198.51.100.0/24;x", "area_id": a}
    assert send(client, "post", "/netze/liste/preview", listed)["problems"] == 1
    send(client, "post", "/netze/liste/apply", listed, 409)
    own = net(client, "10.1.0.0/16", area_id=a)
    net(client, "fd00:0:1::/48", area_id=a)
    send(client, "put", f"/netze/{own}", {"cidr": "8.0.0.0/8", "name": "x", "area_id": a}, 422)
    login_as(client, ADMIN, oid="ipam-admin")
    net(client, "198.51.100.0/24", area_id=a)


@pytest.mark.db
def test_history_of_others_survives(db: Session, client: TestClient) -> None:
    """Ein Netz löschen nimmt nur den Verlauf seit seiner Anlage mit."""
    login_as(client, ADMIN, oid="ipam-admin")
    block = send(client, "post", "/ip-blocks", {"cidr": "203.0.113.0/24"})["id"]
    body = {"address": "203.0.113.200", "purpose": "vpn", "block_id": block}
    address = send(client, "post", "/ips", body)["id"]
    send(client, "delete", f"/ips/{address}")
    send(client, "put", f"/ip-blocks/{block}", {"cidr": "203.0.113.0/25"})
    before = send(client, "get", "/ip-verlauf?adresse=203.0.113.200")
    assert len(before) == 2
    subnet = net(client, "203.0.113.128/25")
    for host in ("203.0.113.200", "203.0.113.201"):
        send(client, "post", f"/netze/{subnet}/adressen", {"address": host, "name": "x"})
    send(client, "delete", f"/netze/{subnet}")
    assert send(client, "get", "/ip-verlauf?adresse=203.0.113.200") == before
    assert send(client, "get", "/ip-verlauf?adresse=203.0.113.201") == []


@pytest.mark.db
def test_audit_names_what_is_gone(db: Session, client: TestClient) -> None:
    login_as(client, ADMIN, oid="ipam-admin")
    text = "\n".join(f"10.9.{number}.0/24;Netz {number}" for number in range(201))
    assert send(client, "post", "/netze/liste/apply", {"text": text})["count"] == 201
    ids = list(db.scalars(select(NetSubnet.id).order_by(NetSubnet.id)))
    host = {"address": "10.9.0.5", "name": "x", "note": "Freitext bleibt draußen"}
    send(client, "post", f"/netze/{ids[0]}/adressen", host)
    send(client, "post", "/netze/bulk/apply", {"ids": ids, "action": "loeschen"})
    db.expire_all()

    def entries(action: str) -> list[dict[str, Any]]:
        rows = db.scalars(select(AuditLog).where(AuditLog.action == action).order_by(AuditLog.id))
        return [row.details or {} for row in rows][-2:]

    for action in ("netz.liste_eingefuegt", "netz.mehrfach_loeschen"):
        first, second = entries(action)
        assert (len(first["liste"]), len(second["liste"])) == (200, 1)
        assert first["teil"] == "1 von 2" and first["anzahl"] == 201
        assert first["liste"][0].startswith(f"{ids[0]}: 10.9.0.0/24 Netz 0")
    assert entries("netz.mehrfach_loeschen")[0]["liste"][0].endswith("Adressen: 1")
    created = entries("netz_adresse.angelegt")[-1]
    assert created["notiz_zeichen"] == 23 and "Freitext" not in str(created)


@pytest.mark.db
def test_people_without_account_stay_private(db: Session, client: TestClient) -> None:
    """Ältere Einträge mit Stelle: Freitextnamen sieht nur, wer im IT-Bestand liest."""
    position = InventoryPosition(number="IPAM-9", name="Technik", person_text="Ole Extern")
    db.add(position)
    db.commit()
    login_as(client, EDITOR, oid="ipam-pflege")
    subnet = net(client, "10.0.0.0/24")
    set_position(db, subnet, position.id)
    shown = send(client, "get", f"/netze/{subnet}")["subnet"]["responsible"]
    assert shown["name"] == "Person ohne Konto"
    assert shown["position"] == "IPAM-9 Technik" and shown["department"] is None
    login_as(client, [*EDITOR, "Bestand.Reader"], oid="ipam-beides")
    shown = send(client, "get", f"/netze/{subnet}")["subnet"]["responsible"]
    assert shown["name"] == "Ole Extern" and shown["link"] == f"/bestand/stellen/{position.id}"


def set_position(db: Session, subnet_id: int, position_id: int) -> None:
    """Älterer Eintrag: Vor 0.337 war eine Stelle zuständig."""
    db.get_one(NetSubnet, subnet_id).position_id = position_id
    db.commit()


@pytest.mark.db
def test_department_replaces_older_position(db: Session, client: TestClient) -> None:
    position = InventoryPosition(number="IPAM-1", name="Alt")
    db.add(position)
    db.commit()
    login_as(client, EDITOR, oid="ipam-pflege")
    subnet, other = net(client, "10.0.0.0/24"), net(client, "10.0.1.0/24")
    for item in (subnet, other):
        set_position(db, item, position.id)
    assert usage(db, {position.id})[position.id].networks == 2
    # Speichern ohne Abteilung lässt die Stelle stehen
    body = {"cidr": "10.0.0.0/24", "name": "Neu"}
    send(client, "put", f"/netze/{subnet}", body)
    shown = send(client, "get", f"/netze/{subnet}")["subnet"]["responsible"]
    assert shown["position"] == "IPAM-1 Alt"
    # Austragen nimmt auch die ältere Stelle heraus, geht aber nur ohne Abteilungen
    empty = {"ids": [other], "action": "abteilung", "value": None}
    assert send(client, "post", "/netze/bulk/apply", empty)["affected"] == 1
    assert send(client, "get", f"/netze/{other}")["subnet"]["responsible"] is None
    assert send(client, "post", "/netze/bulk/apply", empty)["unchanged"] == 1
    db.rollback()
    set_position(db, other, position.id)
    one, two = InventoryDepartment(name="IPAM-A"), InventoryDepartment(name="IPAM-B")
    db.add_all([one, two])
    db.commit()
    for step in ("preview", "apply"):
        send(client, "post", f"/netze/bulk/{step}", empty, 422)
    # Gibt es Abteilungen, braucht jedes bearbeitete Netz eine
    send(client, "put", f"/netze/{subnet}", body, 422)
    # Eine Abteilung löst sie ab, mit Verlauf
    send(client, "put", f"/netze/{subnet}", {**body, "department_id": one.id})
    history = send(client, "get", f"/netze/{subnet}/verlauf")
    change = {"feld": "Zuständig", "vorher": "IPAM-1 Alt", "nachher": "IPAM-A"}
    assert history[0]["changes"] == [change]
    bulk = {"ids": [subnet, other], "action": "abteilung", "value": two.id}
    preview = send(client, "post", "/netze/bulk/preview", bulk)
    assert [row["before"] for row in preview["samples"]] == ["IPAM-A", "IPAM-1 Alt"]
    assert send(client, "post", "/netze/bulk/apply", bulk)["affected"] == 2
    db.rollback()
    assert usage(db, {position.id})[position.id].blocker == ""
    send(client, "post", "/netze/bulk/preview", {**bulk, "value": 2_000_000_000}, 422)
    # Eine zuständige Abteilung bleibt
    login_as(client, ["Bestand.Reader", "Bestand.Editor"], oid="ipam-bestand")
    url = f"/api/inventory/departments/{two.id}"
    refused = client.delete(url, headers=HEADERS)
    assert refused.status_code == 409 and "zuständig" in refused.json()["detail"]
    data = client.get("/api/inventory/master-data").json()
    assert next(row for row in data["departments"] if row["id"] == two.id)["used"] == 2


@pytest.mark.db
def test_every_way_needs_a_department(db: Session, client: TestClient) -> None:
    """Einzeln, als Liste und aus der Firewall, für Netze, VLANs und übergeordnete Netze"""
    login_as(client, [*EDITOR, "FortiGate.Reader"], oid="ipam-pflege")
    old = net(client, "10.0.0.0/24")
    department = InventoryDepartment(name="IPAM-A")
    db.add(department)
    db.commit()
    place = {"department_id": department.id}
    rows = {"text": "10.0.1.0/24;Labor;40"}
    parent_in = {"cidr": "10.0.0.0/16", "name": "Gebäude A"}
    vlan_in = {"number": 30, "name": "Telefone"}
    pick = {"items": [{"cidr": "10.0.9.0/24", "name": "Gäste", "vlan": 90}]}
    for path, body in (
        ("/netze/liste/preview", rows),
        ("/netze/liste/apply", rows),
        ("/netze/firewall/apply", pick),
        ("/vlans/firewall/apply", {"items": [{"number": 90, "name": "Gäste"}]}),
        ("/uebergeordnet", parent_in),
        ("/vlans", vlan_in),
    ):
        problem = send(client, "post", path, body, 422)
        assert "zuständige Abteilung" in problem["detail"], path
    assert send(client, "post", "/netze/liste/apply", {**rows, **place})["count"] == 1
    parent = send(client, "post", "/uebergeordnet", {**parent_in, **place})["id"]
    vlan = send(client, "post", "/vlans", {**vlan_in, **place})["id"]
    for path, body in (
        (f"/uebergeordnet/{parent}", parent_in),
        (f"/vlans/{vlan}", vlan_in),
        (f"/netze/{old}", {"cidr": "10.0.0.0/24", "name": "Neu"}),
    ):
        send(client, "put", path, body, 422)
        send(client, "put", path, {**body, **place})
    empty = {"ids": [vlan], "action": "abteilung", "value": None}
    send(client, "post", "/vlans/bulk/apply", empty, 422)
    # Auch das mit der Liste entstandene VLAN trägt sie
    db.rollback()
    assert set(db.scalars(select(NetVlan.department_id))) == {department.id}
    # Wer den Eintrag nicht pflegt, erfährt nur das
    login_as(client, READER, oid="ipam-leser")
    send(client, "put", f"/netze/{old}", {"cidr": "10.0.0.0/24", "name": "Neu"}, 403)


@pytest.mark.db
def test_merging_positions_moves_networks(db: Session, client: TestClient) -> None:
    old = InventoryPosition(number="IPAM-1", name="Alt")
    new = InventoryPosition(number="IPAM-2", name="Neu")
    db.add_all([old, new])
    db.commit()
    login_as(client, ADMIN, oid="ipam-admin")
    subnet = net(client, "10.0.0.0/24")
    set_position(db, subnet, old.id)
    row = db.scalars(select(User).where(User.entra_oid == "test:ipam-admin")).one()
    user = CurrentUser(
        user_id=row.id,
        session_id=uuid.uuid4(),
        display_name="Ina Beispiel",
        email=None,
        roles=(),
        authenticated_at=now_utc(),
        expires_at=now_utc(),
    )
    move_position(db, user, old.id, new.id)
    db.commit()
    history = send(client, "get", f"/netze/{subnet}/verlauf")
    change = {"feld": "Zuständig", "vorher": "IPAM-1 Alt", "nachher": "IPAM-2 Neu"}
    assert history[0]["changes"] == [change]
