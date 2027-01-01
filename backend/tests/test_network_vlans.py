"""IT-Bestand, Netz: VLANs, ihre Nummern je Standort und ihre Rechte."""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, login_as, make_app
from tests.test_network_subnets import (
    ADMIN,
    EDITOR,
    READER,
    _clean,
    net,
    send,
    two_areas,
    vlan,
)
from tests.xlsx_util import sheet_rows
from werkbank.core.app_settings import encrypt_secret
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.models import InventoryCity, InventoryDepartment, InventorySite
from werkbank.modules.monitoring.fortigate.diff import diff_configs
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgSnapshot
from werkbank.modules.monitoring.fortigate.normalize import interface
from werkbank.modules.network.models import NetSubnet, NetVlan
from werkbank.modules.network.vlans import interface_vlan

SITES = ("VLAN-Haus A", "VLAN-Haus B")


def _sites_away(db: Session) -> None:
    db.rollback()
    db.execute(delete(InventorySite).where(InventorySite.name.in_(SITES)))
    db.execute(delete(InventoryCity).where(InventoryCity.name == "VLAN-Stadt"))
    db.execute(delete(InventoryDepartment).where(InventoryDepartment.name == "VLAN-Abteilung"))
    db.commit()


@pytest.fixture
def db(migrated_db: None, db_session: Session) -> Iterator[Session]:
    _clean(db_session)
    _sites_away(db_session)
    yield db_session
    _clean(db_session)
    _sites_away(db_session)


@pytest.fixture
def client(db: Session, tmp_path: Path) -> TestClient:
    return client_for(make_app(settings_with_key(tmp_path)))


@pytest.fixture
def sites(db: Session) -> tuple[int, int]:
    city = InventoryCity(name="VLAN-Stadt")
    db.add(city)
    db.flush()
    rows = [InventorySite(name=name, city_id=city.id) for name in SITES]
    db.add_all(rows)
    db.commit()
    return rows[0].id, rows[1].id


def listed(client: TestClient) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = send(client, "get", "/vlans")["vlans"]
    return rows


# --- ohne Datenbank -------------------------------------------------------------------------


def test_number_from_the_firewall() -> None:
    """Die Nummer steht am Interface; ein Name wie „vlan20“ zählt nur bei alten Ständen."""
    new = interface({"name": "vlan20", "type": "vlan", "vlanid": 21})
    assert new["vlan"] == 21 and interface_vlan(new) == 21
    port = interface({"name": "vlan20", "vlanid": 0})
    assert port["vlan"] == 0 and interface_vlan(port) is None
    for value in (None, "x", "4095", 99999, "²"):
        assert interface({"name": "lan", "vlanid": value})["vlan"] == 0
    assert interface_vlan({"name": "VLAN-30"}) == 30
    assert interface_vlan({"name": "vlan4095"}) is None and interface_vlan({"name": "lan"}) is None


def test_new_field_is_no_change_at_the_firewall() -> None:
    old = {"name": "vlan20", "ip": "10.0.0.1/24"}
    assert diff_configs({"interfaces": [old]}, {"interfaces": [{**old, "vlan": 20}]}) == []
    changed = diff_configs(
        {"interfaces": [{**old, "vlan": 20}]}, {"interfaces": [{**old, "vlan": 30}]}
    )
    assert changed[0].fields == [{"field": "VLAN", "before": "20", "after": "30"}]


# --- mit Datenbank --------------------------------------------------------------------------


@pytest.mark.db
def test_reader_changes_nothing(db: Session, client: TestClient) -> None:
    login_as(client, EDITOR, oid="vlan-pflege")
    entry = vlan(client, 20)
    body = {"number": 30, "name": "x"}
    calls: list[tuple[str, str, Any]] = [
        ("post", "/vlans", body),
        ("put", f"/vlans/{entry}", body),
        ("delete", f"/vlans/{entry}", None),
        ("get", "/vlans/firewall", None),
        ("post", "/vlans/firewall/apply", {"items": [body]}),
        ("post", "/vlans/bulk/preview", {"ids": [entry], "action": "loeschen"}),
        ("post", "/vlans/bulk/apply", {"ids": [entry], "action": "loeschen"}),
    ]
    reads: list[tuple[str, str, Any]] = [
        ("get", "/vlans", None),
        ("get", f"/vlans/{entry}", None),
        ("post", "/vlans/export", {"ids": None}),
    ]
    login_as(client, READER, oid="vlan-leser")
    for method, path, payload in calls:
        send(client, method, path, payload, 403)
    for method, path, payload in reads:
        send(client, method, path, payload)
    out = send(client, "get", "/vlans")
    assert out["can_create"] is False and out["vlans"][0]["can_edit"] is False
    login_as(client, ["Bestand.Reader", "Bestand.Editor", "Racks.Admin"], oid="vlan-fremd")
    for method, path, payload in calls + reads:
        send(client, method, path, payload, 403)
    db.expire_all()
    assert db.scalars(select(NetVlan.number)).all() == [20]


@pytest.mark.db
def test_one_number_per_site(db: Session, client: TestClient, sites: tuple[int, int]) -> None:
    login_as(client, EDITOR, oid="vlan-pflege")
    a, b = sites
    at_a = vlan(client, 20, "Arbeitsplätze", site_id=a)
    vlan(client, 20, "Arbeitsplätze", site_id=b)
    mark = send(client, "get", f"/vlans/{at_a}")["site_ref"]
    assert mark["id"] == a and mark["short"] and mark["color"]
    taken = send(client, "post", "/vlans", {"number": 20, "name": "x", "site_id": a}, 409)["detail"]
    assert taken == "Die Nummer 20 gibt es schon: Arbeitsplätze, VLAN-Haus A."
    # „Überall“ schließt jeden Standort aus, in beide Richtungen
    send(client, "post", "/vlans", {"number": 20, "name": "x"}, 409)
    everywhere = vlan(client, 10, "Verwaltung")
    refused = send(client, "post", "/vlans", {"number": 10, "name": "x", "site_id": a}, 409)
    assert "Verwaltung, überall" in refused["detail"]
    send(client, "put", f"/vlans/{at_a}", {"number": 10, "name": "x", "site_id": a}, 409)
    send(client, "put", f"/vlans/{at_a}", {"number": 20, "name": "x"}, 409)
    for more in (
        {"number": 0},
        {"number": 4095},
        {"name": " \u0000 "},
        {"site_id": 2_000_000_000},
        {"department_id": 2_000_000_000},
        {"area_id": 2_000_000_000},
    ):
        send(client, "post", "/vlans", {"number": 50, "name": "x", **more}, 422)
    # Nach Nummer, dann Standort
    assert [(row["number"], row["site"] and row["site"]["id"]) for row in listed(client)] == [
        (10, None),
        (20, a),
        (20, b),
    ]
    body = {"number": 11, "name": "Neu", "note": "Hinweis"}
    send(client, "put", f"/vlans/{everywhere}", body)
    out = send(client, "get", f"/vlans/{everywhere}")
    assert out is not None
    assert (out["number"], out["name"], out["note"]) == (11, "Neu", "Hinweis")
    assert out["updated_by"] and out["updated_by_oid"]
    db.expire_all()
    log = db.scalars(
        select(AuditLog).where(AuditLog.action == "netz_vlan.geaendert").order_by(AuditLog.id)
    ).all()[-1]
    # Notizen sind Freitext und stehen im Audit-Log nur mit ihrer Länge
    assert log.details is not None and "Hinweis" not in str(log.details)
    assert log.details["nachher"]["Nummer"] == "11"


@pytest.mark.db
def test_nets_and_their_vlan(db: Session, client: TestClient, sites: tuple[int, int]) -> None:
    login_as(client, EDITOR, oid="vlan-pflege")
    a, b = sites
    at_a, everywhere = vlan(client, 20, "Clients", site_id=a), vlan(client, 10, "Verwaltung")
    wrong = {"cidr": "10.0.0.0/24", "name": "x", "vlan_id": at_a, "site_id": b}
    detail = send(client, "post", "/netze", wrong, 422)["detail"]
    assert detail == "Das VLAN 20 Clients gehört zum Standort VLAN-Haus A, das Netz nicht."
    subnet = net(client, "10.0.0.0/24", vlan_id=at_a, site_id=a)
    net(client, "10.0.1.0/24", vlan_id=everywhere, site_id=b)
    net(client, "10.0.2.0/24", vlan_id=at_a)
    shown = {row["cidr"]: row["vlan_ref"] for row in send(client, "get", "/netze")["subnets"]}
    assert shown["10.0.0.0/24"] == {"id": at_a, "number": 20, "name": "Clients", "color": "blau"}
    # Eine vor dem Update geöffnete Seite liest weiter die Nummer
    assert {row["vlan"] for row in send(client, "get", "/netze")["subnets"]} == {10, 20}
    assert [entry["cidr"] for entry in send(client, "get", f"/vlans/{at_a}")["nets"]] == [
        "10.0.0.0/24",
        "10.0.2.0/24",
    ]
    # Das VLAN zieht nicht unter seinem Netz weg, das Netz nicht unter seinem VLAN
    move = {"number": 20, "name": "Clients", "site_id": b}
    detail = send(client, "put", f"/vlans/{at_a}", move, 409)["detail"]
    assert "10.0.0.0/24" in detail and "erst auf „überall“" in detail
    bulk = {"ids": [subnet], "action": "standort", "value": b}
    preview = send(client, "post", "/netze/bulk/preview", bulk)
    assert preview["groups"][1]["reason"] == "hat ein VLAN eines anderen Standorts"
    # Mehrere Netze auf einmal einem VLAN zuordnen
    ids = [row["id"] for row in send(client, "get", "/netze")["subnets"]]
    choose = {"ids": ids, "action": "vlan", "value": at_a}
    preview = send(client, "post", "/netze/bulk/preview", choose)
    reasons = {group["kind"]: (group["count"], group["reason"]) for group in preview["groups"]}
    assert reasons["gleich"][0] == 2
    assert reasons["nicht_moeglich"] == (1, "liegt an einem anderen Standort als das VLAN")
    send(client, "post", "/netze/bulk/preview", {**choose, "value": 2_000_000_000}, 422)
    done = send(client, "post", "/netze/bulk/apply", {**choose, "value": everywhere})
    assert done["affected"] == 2
    # Löschen: Das Netz bleibt, sein Verlauf nennt das VLAN
    assert send(client, "delete", f"/vlans/{everywhere}") == {"netze": 3, "anschluesse": 0}
    history = send(client, "get", f"/netze/{subnet}/verlauf")
    assert history[0]["changes"] == [{"feld": "VLAN", "vorher": "10 Verwaltung", "nachher": ""}]
    db.expire_all()
    assert set(db.scalars(select(NetSubnet.vlan_id))) == {None}


@pytest.mark.db
def test_areas_decide(db: Session, client: TestClient) -> None:
    a, b = two_areas(client, db)
    foreign = vlan(client, 30, "Fremd", area_id=b)
    login_as(client, READER, oid="ipam-a")
    mine = vlan(client, 20, "Eigen", area_id=a)
    body = {"number": 21, "name": "x"}
    send(client, "post", "/vlans", {**body, "area_id": b}, 403)
    send(client, "post", "/vlans", body, 422)
    send(client, "put", f"/vlans/{foreign}", {**body, "area_id": a}, 403)
    send(client, "put", f"/vlans/{mine}", {**body, "area_id": b}, 403)
    send(client, "delete", f"/vlans/{foreign}", None, 403)
    # Ein fremdes VLAN wählen darf man, ändern nicht
    net(client, "10.0.0.0/24", area_id=a, vlan_id=foreign)
    edit = {row["number"]: row["can_edit"] for row in listed(client)}
    assert edit == {20: True, 30: False}
    preview = send(
        client, "post", "/vlans/bulk/preview", {"ids": [mine, foreign], "action": "loeschen"}
    )
    assert preview["affected"] == 1 and preview["warning"]
    # Steht das eigene VLAN an einem fremden Netz, bleibt es
    login_as(client, ADMIN, oid="ipam-admin")
    net(client, "10.0.1.0/24", area_id=b, vlan_id=mine)
    login_as(client, READER, oid="ipam-a")
    assert (
        "nicht zu deinen Bereichen" in send(client, "delete", f"/vlans/{mine}", None, 409)["detail"]
    )
    assert send(client, "get", f"/vlans/{mine}")["foreign_nets"] is True
    done = send(client, "post", "/vlans/bulk/apply", {"ids": [mine], "action": "loeschen"})
    assert (done["affected"], done["skipped"]) == (0, 1)
    # Ein Bereich mit VLANs lässt sich nicht löschen
    login_as(client, ADMIN, oid="ipam-admin")
    assert "VLANs (1)" in send(client, "delete", f"/bereiche/{b}", None, 409)["detail"]
    areas = {row["name"]: row["vlans"] for row in send(client, "get", "/bereiche")["areas"]}
    assert areas == {"Abteilung A": 1, "Abteilung B": 1}


@pytest.mark.db
def test_many_at_once(db: Session, client: TestClient, sites: tuple[int, int]) -> None:
    login_as(client, EDITOR, oid="vlan-pflege")
    a, b = sites
    ids = [
        vlan(client, 20, "A", site_id=a),
        vlan(client, 20, "B", site_id=b),
        vlan(client, 30, "=1+1"),
        vlan(client, 40, "Mit Netz", site_id=a),
    ]
    net(client, "10.0.0.0/24", vlan_id=ids[3], site_id=a)
    department = InventoryDepartment(name="VLAN-Abteilung")
    db.add(department)
    db.commit()
    # Von zwei gleichen Nummern passt nur eine an den neuen Standort
    move = {"ids": ids, "action": "standort", "value": b}
    preview = send(client, "post", "/vlans/bulk/preview", move)
    reasons = {group["reason"]: group["count"] for group in preview["groups"] if group["reason"]}
    assert reasons == {
        "die Nummer gibt es dort schon": 1,
        "hat ein Netz an einem anderen Standort": 1,
    }
    done = send(client, "post", "/vlans/bulk/apply", move)
    assert (done["affected"], done["unchanged"], done["skipped"]) == (1, 1, 2)
    everywhere = {"ids": ids[:2], "action": "standort", "value": None}
    assert send(client, "post", "/vlans/bulk/apply", everywhere)["affected"] == 0
    set_department = {"ids": ids, "action": "abteilung", "value": department.id}
    assert send(client, "post", "/vlans/bulk/apply", set_department)["affected"] == 4
    assert {row["department"]["name"] for row in listed(client)} == {"VLAN-Abteilung"}
    rows = sheet_rows(send(client, "post", "/vlans/export", {"ids": None}), 1)
    assert len(rows) == 5 and "=1+1" in rows[3] and "10.0.0.0/24" in rows[4]
    assert len(sheet_rows(send(client, "post", "/vlans/export", {"ids": ids[:1]}), 1)) == 2
    # Nichts lässt sich darunter weg löschen
    login_as(
        client,
        ["Standorte.Reader", "Standorte.Admin", "Bestand.Reader", "Bestand.Editor"],
        oid="vlan-bestand",
    )
    send_site = client.delete(f"/api/inventory/sites/{b}", headers=HEADERS)
    assert send_site.status_code == 409 and "VLANs" in send_site.text


@pytest.mark.db
def test_list_makes_missing_vlans(db: Session, client: TestClient, sites: tuple[int, int]) -> None:
    login_as(client, EDITOR, oid="vlan-pflege")
    a, b = sites
    vlan(client, 20, "Clients", site_id=a)
    vlan(client, 20, "Clients", site_id=b)
    text = {"text": "10.0.0.0/24;A;20\n10.0.1.0/24;B;30\n10.0.2.0/24;C;30"}
    preview = send(client, "post", "/netze/liste/preview", {**text, "site_id": a})
    assert preview["problems"] == 0 and preview["new_vlans"] == [30]
    # Ohne Standort bleibt offen, welches VLAN 20 gemeint ist
    unclear = send(client, "post", "/netze/liste/preview", text)
    assert "mehreren Standorten" in unclear["rows"][0]["problem"]
    send(client, "post", "/netze/liste/apply", text, 409)
    send(client, "post", "/netze/liste/apply", {**text, "site_id": a})
    made = {(row["number"], row["site"]["id"]): len(row["nets"]) for row in listed(client)}
    assert made == {(20, a): 1, (20, b): 0, (30, a): 2}


@pytest.mark.db
def test_from_the_firewall(
    db: Session, client: TestClient, tmp_path: Path, sites: tuple[int, int]
) -> None:
    now = now_utc()
    for at, interfaces in enumerate(
        (
            [
                {"name": "clients", "alias": "Clients", "ip": "", "vlan": 20},
                {"name": "gast", "alias": "", "ip": "10.0.50.1/24", "vlan": 50},
                {"name": "lan", "ip": "10.0.0.1/24", "vlan": 0},
                "kaputt",
            ],
            [{"name": "vlan20", "ip": "10.0.20.1/24"}],
        )
    ):
        device = FgDevice(
            name=f"fw-{at}",
            url="https://fw.example.com",
            token_encrypted=encrypt_secret(settings_with_key(tmp_path), "geheim"),
            position=at,
            runtime={},
        )
        db.add(device)
        db.flush()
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
    a, b = sites
    login_as(client, EDITOR, oid="vlan-pflege")
    send(client, "get", "/vlans/firewall", None, 403)
    send(client, "post", "/vlans/firewall/apply", {"items": [{"number": 20, "name": "x"}]}, 403)
    login_as(client, [*EDITOR, "FortiGate.Reader"], oid="vlan-fw")
    vlan(client, 50, "Gäste", site_id=a)
    found = send(client, "get", "/vlans/firewall")
    # Auch ohne Adresse, und aus mehreren Firewalls nur einmal
    assert [(row["number"], row["name"], row["sources"]) for row in found] == [
        (20, "Clients", ["fw-0: Clients", "fw-1: vlan20"]),
        (50, "gast", ["fw-0: gast"]),
    ]
    assert found[1]["sites"] == [a] and not found[1]["everywhere"]
    items = [{"number": 20, "name": "Büro"}, {"number": 50, "name": "gast"}]
    apply = "/vlans/firewall/apply"
    send(client, "post", apply, {"items": [{"number": 60, "name": "x"}]}, 409)
    assert "Gäste" in send(client, "post", apply, {"items": items, "site_id": a}, 409)["detail"]
    assert send(client, "post", apply, {"items": items, "site_id": b}) == {"count": 2}
    assert {(row["number"], row["name"]) for row in listed(client)} == {
        (20, "Büro"),
        (50, "gast"),
        (50, "Gäste"),
    }


@pytest.mark.db
def test_color_per_vlan(db: Session, client: TestClient) -> None:
    """Neue VLANs bekommen die seltenste Farbe; ändern geht nur auf eine aus der Auswahl."""

    def colors() -> dict[int, str]:
        return {row["number"]: row["color"] for row in listed(client)}

    login_as(client, EDITOR, oid="ipam-pflege")
    first = vlan(client, 10)
    vlan(client, 20)
    vlan(client, 30, color="petrol")
    assert colors() == {10: "blau", 20: "petrol", 30: "petrol"}
    # Aus einer Liste angelegt: auch dort der Reihe nach
    text = {"text": "10.0.1.0/24;A;40\n10.0.2.0/24;B;50"}
    send(client, "post", "/netze/liste/apply", text)
    assert (colors()[40], colors()[50]) == ("violett", "orange")

    body: dict[str, Any] = {"number": 10, "name": "VLAN 10"}
    send(client, "put", f"/vlans/{first}", {**body, "color": "rot"})
    assert colors()[10] == "rot"
    log = db.scalars(
        select(AuditLog).where(AuditLog.action == "netz_vlan.geaendert").order_by(AuditLog.id)
    ).all()[-1]
    details = log.details or {}
    assert details["vorher"]["Farbe"] == "blau" and details["nachher"]["Farbe"] == "rot"
    # Ohne Angabe (etwa beim Import) bleibt sie
    send(client, "put", f"/vlans/{first}", {**body, "note": "neu"})
    assert colors()[10] == "rot"
    for wrong in ("Rot", "red; background: url(x)", "", 3):
        send(client, "put", f"/vlans/{first}", {**body, "color": wrong}, 422)
        send(client, "post", "/vlans", {"number": 60, "name": "x", "color": wrong}, 422)
    # Lesen reicht nicht
    login_as(client, READER, oid="ipam-leser")
    send(client, "put", f"/vlans/{first}", {**body, "color": "blau"}, 403)
    assert colors()[10] == "rot"
