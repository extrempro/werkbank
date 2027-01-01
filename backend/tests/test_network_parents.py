"""IT-Bestand, Netz: übergeordnete Netze, was darin liegt und ihre Rechte."""

import ipaddress
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, login_as, make_app
from tests.test_network_subnets import ADMIN, EDITOR, READER, _clean, net, send, two_areas
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import InventoryCity, InventoryDepartment, InventorySite
from werkbank.modules.network.models import NetHost, NetParent, NetSubnet
from werkbank.modules.network.parents import Tree, fitting, sizes
from werkbank.modules.network.subnets import NetIndex

BASE = "/uebergeordnet"
NAME = "Parent-Test"


def _away(db: Session) -> None:
    db.rollback()
    for table in (InventorySite, InventoryCity, InventoryDepartment):
        db.execute(delete(table).where(table.name == NAME))
    db.commit()


@pytest.fixture
def db(migrated_db: None, db_session: Session) -> Iterator[Session]:
    _clean(db_session)
    _away(db_session)
    yield db_session
    _clean(db_session)
    _away(db_session)


@pytest.fixture
def client(db: Session, tmp_path: Path) -> TestClient:
    return client_for(make_app(settings_with_key(tmp_path)))


def parent(client: TestClient, cidr: str, name: str = "Haus", **more: Any) -> int:
    return int(send(client, "post", BASE, {"cidr": cidr, "name": name, **more})["id"])


# --- ohne Datenbank -------------------------------------------------------------------------


def test_tree_sorts_nets_and_counts() -> None:
    def rows(kind: Any, *cidrs: str) -> list[Any]:
        return [
            kind(id=number, cidr=cidr, version=6 if ":" in cidr else 4, name=cidr)
            for number, cidr in enumerate(cidrs, 1)
        ]

    tree = Tree(
        rows(NetParent, "10.0.0.0/20", "10.0.0.0/16", "fd00::/48"),
        rows(NetSubnet, "10.0.1.0/24", "10.0.64.0/24", "10.9.0.0/24", "fd00::/64"),
    )
    small, big, six = (tree.parents[number] for number in (1, 2, 3))
    assert [node.row.cidr for node in tree.subnets[1].path()] == ["10.0.0.0/16", "10.0.0.0/20"]
    assert [node.row.cidr for node in tree.subnets[2].path()] == ["10.0.0.0/16"]
    assert tree.subnets[3].path() == [] and tree.subnets[4].above is six
    assert (big.nets, big.planned, small.nets, small.share) == (2, 512, 1, 6.25)
    assert small.gaps() == [
        (int(ipaddress.ip_address(first)), int(ipaddress.ip_address(last)))
        for first, last in (("10.0.0.0", "10.0.0.255"), ("10.0.2.0", "10.0.15.255"))
    ]


def test_sizes_that_fit() -> None:
    first, last = (int(ipaddress.ip_address(text)) for text in ("10.0.2.0", "10.0.15.255"))
    assert sizes(4, first, last)[:4] == ["10.0.8.0/21", "10.0.4.0/22", "10.0.2.0/23", "10.0.2.0/24"]
    assert fitting(4, first, last, 20) is None
    # Bis zum Ende des Adressraums
    top = int(ipaddress.ip_address("255.255.255.255"))
    assert fitting(4, top - 255, top, 24) == "255.255.255.0/24"
    six = int(ipaddress.ip_address("fd00:0:0:1::"))
    assert sizes(6, six, six + (1 << 64) - 1) == ["fd00:0:0:1::/64"]


def test_index_keeps_parents_apart() -> None:
    index = NetIndex()
    index.add(ipaddress.ip_network("10.0.1.0/24"), "10.0.1.0/24 (A)", 1)
    index.add(ipaddress.ip_network("192.0.2.0/24"), "192.0.2.0/24 (öffentlicher Block)")
    index.add_parent(ipaddress.ip_network("10.0.0.0/16"), "10.0.0.0/16 (Haus)")
    index.add_parent(ipaddress.ip_network("10.0.16.0/20"), "10.0.16.0/20 (Etage)")
    index.add_parent(ipaddress.ip_network("10.1.0.0/20"), "10.1.0.0/20 (Leer)")

    def problem(cidr: str) -> str:
        return index.problem(ipaddress.ip_network(cidr)) or ""

    # Eine Adresse gehört nie zum übergeordneten Netz
    assert index.of(ipaddress.ip_address("10.0.2.1")) is None
    assert problem("10.0.2.0/24") == "" and problem("10.0.16.0/24") == ""
    assert "Leg 10.0.0.0/22 als übergeordnetes Netz an" in problem("10.0.0.0/22")
    assert "überschneidet sich" in problem("10.0.1.0/25") and "überschneidet" in problem(
        "10.0.1.0/24"
    )
    assert "schon als übergeordnetes Netz: 10.0.16.0/20 (Etage)" in problem("10.0.16.0/20")
    assert "Darin liegt schon das übergeordnete Netz 10.1.0.0/20" in problem("10.1.0.0/19")
    assert "überschneidet sich" in problem("192.0.2.0/23")

    def above(cidr: str) -> str:
        return index.parent_problem(ipaddress.ip_network(cidr)) or ""

    assert above("10.0.0.0/20") == "" and above("10.0.0.0/8") == "" and above("fd00::/48") == ""
    assert "gibt es schon: 10.0.0.0/16 (Haus)" in above("10.0.0.0/16")
    assert "schon als Netz" in above("10.0.1.0/24")
    assert "nimmt selbst Adressen auf" in above("10.0.1.128/25")
    assert "öffentlicher Block" in above("192.0.0.0/16")


# --- mit Datenbank --------------------------------------------------------------------------


@pytest.mark.db
def test_reader_changes_nothing(db: Session, client: TestClient) -> None:
    login_as(client, EDITOR, oid="ipam-pflege")
    entry = parent(client, "10.0.0.0/16")
    body = {"cidr": "10.1.0.0/16", "name": "x"}
    calls: list[tuple[str, str, Any]] = [
        ("post", BASE, body),
        ("put", f"{BASE}/{entry}", body),
        ("delete", f"{BASE}/{entry}", None),
    ]
    login_as(client, READER, oid="ipam-leser")
    for method, path, payload in calls:
        send(client, method, path, payload, 403)
    assert send(client, "get", f"{BASE}/{entry}")["parent"]["can_edit"] is False
    login_as(client, ["Bestand.Reader", "Bestand.Editor", "Racks.Admin"], oid="ipam-fremd")
    for method, path, payload in [*calls, ("get", f"{BASE}/{entry}", None)]:
        send(client, method, path, payload, 403)
    db.expire_all()
    assert db.scalars(select(NetParent.cidr)).all() == ["10.0.0.0/16"]


@pytest.mark.db
def test_structure_and_free_space(db: Session, client: TestClient) -> None:
    login_as(client, EDITOR, oid="ipam-pflege")
    # Erst die Netze, dann die Gliederung darüber
    subnet = net(client, "10.0.1.0/24", "Server")
    net(client, "10.9.0.0/24", "Allein")
    big = parent(client, "10.0.0.0/16", "Haus")
    small = parent(client, "10.0.0.0/20", "Etage", note="Erdgeschoss")
    send(client, "post", f"/netze/{subnet}/adressen", {"address": "10.0.1.5", "name": "srv"})

    data = send(client, "get", "/netze")
    assert [(row["cidr"], row["nets"]) for row in data["parents"]] == [
        ("10.0.0.0/16", 1),
        ("10.0.0.0/20", 1),
    ]
    within = {row["cidr"]: [up["id"] for up in row["within"]] for row in data["subnets"]}
    assert within == {"10.0.1.0/24": [big, small], "10.9.0.0/24": []}
    assert [up["name"] for up in send(client, "get", f"/netze/{subnet}")["subnet"]["within"]] == [
        "Haus",
        "Etage",
    ]

    detail = send(client, "get", f"{BASE}/{small}")
    assert detail["parent"]["share"] == 6.25 and detail["free"] == 4096 - 256
    assert [(part["kind"], part["first"], part["last"]) for part in detail["parts"]] == [
        ("frei", "10.0.0.0", "10.0.0.255"),
        ("netz", "10.0.1.0", "10.0.1.255"),
        ("frei", "10.0.2.0", "10.0.15.255"),
    ]
    assert detail["parts"][1]["subnet"]["used"] == 1
    assert detail["parts"][0]["sizes"][0] == "10.0.0.0/24"
    top = send(client, "get", f"{BASE}/{big}")
    assert [part["kind"] for part in top["parts"]] == ["uebergeordnet", "frei"]
    assert top["parts"][0]["parent"]["note"] == "Erdgeschoss"

    # Eine Adresse ohne eigenes Netz findet auch jetzt keins
    assert send(client, "get", "/netze/suche?q=10.0.2.1") == []

    # Löschen nimmt nur die Gliederung weg
    assert send(client, "delete", f"{BASE}/{small}") == {"netze": 1}
    assert send(client, "get", f"/netze/{subnet}")["subnet"]["within"][0]["id"] == big
    assert db.scalars(select(NetHost.address)).all() == ["10.0.1.5"]
    send(client, "get", f"{BASE}/{small}", None, 404)
    log = db.scalars(select(AuditLog).where(AuditLog.action == "netz_uebergeordnet.geloescht"))
    details = log.all()[-1].details or {}
    assert details["Netz"] == "10.0.0.0/20" and details["netze_darin"] == 1
    assert "Erdgeschoss" not in str(details)


@pytest.mark.db
def test_rules_hold_everywhere(db: Session, client: TestClient) -> None:
    login_as(client, EDITOR, oid="ipam-pflege")
    net(client, "10.0.1.0/24", "Server")
    up = parent(client, "10.0.0.0/20", "Etage")
    send(client, "post", "/ip-blocks", {"cidr": "203.0.113.8/29"})
    for cidr, code, text in (
        ("10.0.0.0/20", 409, "gibt es schon"),
        ("10.0.1.0/24", 409, "schon als Netz"),
        ("10.0.1.0/26", 409, "nimmt selbst Adressen auf"),
        ("203.0.112.0/20", 409, "öffentlicher Block"),
        ("10.0.0.1/20", 422, "kein gültiges Netz"),
        ("10.0.5.4/31", 422, "kein Netz Platz"),
        ("0.0.0.0/0", 422, "nicht erlaubt"),
        ("11.0.0.0/7", 422, ""),
    ):
        assert text in send(client, "post", BASE, {"cidr": cidr, "name": "x"}, code)["detail"], cidr
    send(client, "post", BASE, {"cidr": "10.5.0.0/16", "name": " "}, 422)

    # Ein Netz enthält nie andere, über keinen Weg
    wide = {"cidr": "10.0.0.0/19", "name": "x"}
    assert "als übergeordnetes Netz an" in send(client, "post", "/netze", wide, 409)["detail"]
    empty = parent(client, "10.7.0.0/20", "Leer")
    wide["cidr"] = "10.7.0.0/19"
    assert "Darin liegt schon" in send(client, "post", "/netze", wide, 409)["detail"]
    rows = send(client, "post", "/netze/liste/preview", {"text": "10.7.0.0/20;x\n10.7.1.0/24;y"})
    assert "schon als übergeordnetes Netz" in rows["rows"][0]["problem"]
    assert rows["rows"][1]["problem"] is None
    other = net(client, "10.8.0.0/24", "Z")
    send(client, "put", f"/netze/{other}", wide, 409)
    block = {"cidr": "10.7.0.0/24"}
    assert "übergeordneten Netz" in send(client, "post", "/ip-blocks", block, 409)["detail"]

    # Ändern: dieselben Regeln, sich selbst steht es nicht im Weg
    send(client, "put", f"{BASE}/{empty}", {"cidr": "10.0.0.0/20", "name": "x"}, 409)
    send(client, "put", f"{BASE}/{empty}", {"cidr": "10.8.0.0/24", "name": "x"}, 409)
    send(client, "put", f"{BASE}/{up}", {"cidr": "10.0.0.0/19", "name": "Etagen"})
    send(client, "put", f"{BASE}/{up}", {"cidr": "10.0.0.0/19", "name": "Etagen 1"})
    assert send(client, "get", f"{BASE}/{up}")["parent"]["name"] == "Etagen 1"


@pytest.mark.db
def test_areas_decide(db: Session, client: TestClient) -> None:
    login_as(client, ADMIN, oid="ipam-admin")
    a, b = two_areas(client, db)
    foreign = parent(client, "10.0.0.0/16", "Fremd", area_id=b)
    login_as(client, READER, oid="ipam-a")
    body = {"cidr": "10.0.0.0/16", "name": "x", "area_id": a}
    # Fremde bleiben zu, auch über den Umweg eines neuen Bereichs
    assert (
        "nicht zu deinen Bereichen" in send(client, "put", f"{BASE}/{foreign}", body, 403)["detail"]
    )
    send(client, "delete", f"{BASE}/{foreign}", None, 403)
    send(client, "post", BASE, {**body, "cidr": "10.1.0.0/16", "area_id": b}, 403)
    send(client, "post", BASE, {"cidr": "10.1.0.0/16", "name": "x"}, 422)
    # Wer nur einen Bereich pflegt, sperrt anderen keine großen oder öffentlichen Bereiche
    for cidr in ("10.0.0.0/8", "198.51.100.0/24", "11.0.0.0/16"):
        send(client, "post", BASE, {**body, "cidr": cidr}, 422)
    own = parent(client, "10.0.0.0/20", "Meins", area_id=a)
    send(client, "put", f"{BASE}/{own}", {**body, "cidr": "10.0.0.0/20", "area_id": b}, 403)
    send(client, "put", f"{BASE}/{own}", {**body, "cidr": "10.0.0.0/12"}, 422)
    # Im fremden übergeordneten Netz darf das eigene Netz trotzdem liegen
    net(client, "10.0.200.0/24", area_id=a)
    login_as(client, ADMIN, oid="ipam-admin")
    text = send(client, "delete", f"/bereiche/{b}", None, 409)["detail"]
    assert "Übergeordnete Netze (1)" in text
    areas = {row["name"]: row["parents"] for row in send(client, "get", "/bereiche")["areas"]}
    assert areas == {"Abteilung A": 1, "Abteilung B": 1}


@pytest.mark.db
def test_site_department_and_excel(db: Session, client: TestClient) -> None:
    city = InventoryCity(name=NAME)
    department = InventoryDepartment(name=NAME)
    db.add_all([city, department])
    db.flush()
    site = InventorySite(name=NAME, city_id=city.id)
    db.add(site)
    db.commit()
    login_as(client, EDITOR, oid="ipam-pflege")
    above = parent(client, "10.0.0.0/16", "=1+1", site_id=site.id, department_id=department.id)
    empty = parent(client, "10.1.0.0/16", "Leer", department_id=department.id)
    mark = send(client, "get", f"/uebergeordnet/{above}")["site_ref"]
    assert mark["short"] == NAME and mark["color"]
    assert send(client, "get", f"/uebergeordnet/{empty}")["site_ref"] is None
    inside = net(client, "10.0.0.0/24", department_id=department.id)
    alone = net(client, "10.2.0.0/24", department_id=department.id)
    everything = send(client, "post", "/netze/export", {"ids": None})
    rows = sheet_rows(everything, 3)
    assert len(rows) == 3 and "=1+1" in rows[1] and NAME in rows[1]
    assert "10.0.0.0/16" in sheet_rows(everything, 1)[1]
    # Bei einer Auswahl nur, was darum herum liegt
    assert len(sheet_rows(send(client, "post", "/netze/export", {"ids": [inside]}), 3)) == 2
    assert len(sheet_rows(send(client, "post", "/netze/export", {"ids": [alone]}), 3)) == 1
    login_as(client, ["Standorte.Reader", "Standorte.Admin", "Bestand.Editor"], oid="ipam-bestand")
    for path, text in (
        (f"sites/{site.id}", "übergeordnete Netze"),
        (f"departments/{department.id}", "zuständig"),
    ):
        gone = client.delete(f"/api/inventory/{path}", headers=HEADERS)
        assert gone.status_code == 409 and text in gone.text, gone.text


def test_export_includes_empty_hits(client: TestClient) -> None:
    login_as(client, ADMIN)
    empty = parent(client, "10.9.0.0/16", "Leer")
    parent(client, "10.8.0.0/16", "Anderes")
    answer = client.post(
        "/api/netz/netze/export", json={"ids": [], "parent_ids": [empty]}, headers=HEADERS
    )
    assert answer.status_code == 200
    assert [row[1] for row in sheet_rows(answer.content, 3)[1:]] == ["Leer"]


def test_deleted_while_reading_is_not_found(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    login_as(client, ADMIN)
    above = parent(client, "10.0.0.0/16")
    inside = net(client, "10.0.1.0/24")
    # Zwischen dem Lesen der Zeile und dem Einsortieren gelöscht
    for module in ("subnets", "parent_api"):
        monkeypatch.setattr(f"werkbank.modules.network.{module}.net_tree", lambda _db: Tree([], []))
    assert client.get(f"/api/netz/uebergeordnet/{above}").status_code == 404
    assert client.get(f"/api/netz/netze/{inside}").status_code == 404
    assert client.post("/api/netz/netze/export", json={}, headers=HEADERS).status_code == 200


def test_private_ipv6_may_be_large(client: TestClient) -> None:
    login_as(client, ADMIN)
    above = parent(client, "fd00::/8", "Privat")
    net(client, "fd00:1::/64")
    detail = send(client, "get", f"{BASE}/{above}")
    assert detail["parent"]["nets"] == 1
    refused = client.post(
        "/api/netz/uebergeordnet", json={"cidr": "2000::/3", "name": "Alles"}, headers=HEADERS
    )
    assert refused.status_code == 422
