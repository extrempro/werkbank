"""Standort in den Netz-Listen: Farbe, Kurzname und die Zuordnung öffentlicher Blöcke."""

import os
import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, login_as, make_app
from tests.test_network_subnets import EDITOR, READER, _clean, net, send, vlan
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.core.palette import PALETTE
from werkbank.modules.inventory.models import (
    InventoryCity,
    InventoryFloor,
    InventoryHardware,
    InventoryKind,
    InventoryRoom,
    InventorySection,
    InventorySite,
    InventoryWorkplace,
)
from werkbank.modules.network.models import NetIpBlock

pytestmark = pytest.mark.db

KEEPER = ["Standorte.Reader", "Standorte.Admin"]
CITIES = ("Marken-Stadt", "Marken-Dorf")
CIDR = "203.0.113.8/29"


def _away(db: Session) -> None:
    db.rollback()
    db.execute(delete(NetIpBlock))
    cities = select(InventoryCity.id).where(InventoryCity.name.in_(CITIES))
    db.execute(delete(InventorySite).where(InventorySite.city_id.in_(cities)))
    db.execute(delete(InventoryCity).where(InventoryCity.name.in_(CITIES)))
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


@pytest.fixture
def sites(db: Session) -> tuple[int, int, int]:
    """„Haus A“ und „Haus B“ in der einen Stadt, ein zweites „Haus B“ in der anderen"""
    first, second = (InventoryCity(name=name) for name in CITIES)
    db.add_all([first, second])
    db.flush()
    rows = [
        InventorySite(name="Haus A", city_id=first.id, color="petrol"),
        InventorySite(name="Haus B", city_id=first.id, color="orange"),
        InventorySite(name="Haus B", city_id=second.id, color="rot"),
    ]
    db.add_all(rows)
    db.commit()
    return rows[0].id, rows[1].id, rows[2].id


def block_of(client: TestClient) -> dict[str, Any]:
    found: dict[str, Any] = send(client, "get", "/ips")["blocks"][0]
    return found


def test_lists_name_site_and_color(client: TestClient, sites: tuple[int, int, int]) -> None:
    a, b, other = sites
    login_as(client, EDITOR, oid="marken-pflege")
    send(client, "post", "/ip-blocks", {"cidr": CIDR, "site_id": a})
    everywhere = vlan(client, 20)
    net(client, "10.0.0.0/24", vlan_id=everywhere, site_id=b)
    login_as(client, READER, oid="marken-leser")
    expected = {
        a: {"id": a, "name": "Haus A, Marken-Stadt", "short": "Haus A", "color": "petrol"},
        # Den Namen gibt es zweimal: Die Stadt bleibt stehen
        b: {
            "id": b,
            "name": "Haus B, Marken-Stadt",
            "short": "Haus B, Marken-Stadt",
            "color": "orange",
        },
        other: {
            "id": other,
            "name": "Haus B, Marken-Dorf",
            "short": "Haus B, Marken-Dorf",
            "color": "rot",
        },
    }
    for path in ("/netze", "/vlans", "/ips"):
        listed = {site["id"]: site for site in send(client, "get", path)["sites"]}
        assert {key: listed[key] for key in expected} == expected, path
    ref = {"id": a, "name": "Haus A, Marken-Stadt"}
    assert block_of(client)["site"] == ref
    assert send(client, "get", "/netze")["public"][0]["site"] == ref
    shown = send(client, "get", "/vlans")["vlans"][0]
    assert shown["site"] is None and shown["nets"][0]["site_id"] == b


def test_block_site_is_checked_and_kept(
    db: Session, client: TestClient, sites: tuple[int, int, int]
) -> None:
    a, b, _ = sites
    login_as(client, EDITOR, oid="marken-pflege")
    for bad in (2_000_000_000, 0, -1, "x", 2**40):
        send(client, "post", "/ip-blocks", {"cidr": CIDR, "site_id": bad}, 422)
    block = send(client, "post", "/ip-blocks", {"cidr": CIDR})["id"]
    assert block_of(client)["site"] is None
    path = f"/ip-blocks/{block}"
    send(client, "put", path, {"cidr": CIDR, "site_id": a})
    assert block_of(client)["site"]["id"] == a
    # Eine ältere, noch offene Seite kennt das Feld nicht: Der Standort bleibt
    send(client, "put", path, {"cidr": CIDR, "label": "Leitung"})
    assert block_of(client)["site"]["id"] == a and block_of(client)["label"] == "Leitung"
    send(client, "put", path, {"cidr": CIDR, "site_id": 2_000_000_000}, 422)
    assert block_of(client)["site"]["id"] == a
    # Lesen genügt nicht zum Zuordnen
    login_as(client, [*READER, *KEEPER], oid="marken-leser")
    send(client, "put", path, {"cidr": CIDR, "site_id": b}, 403)
    login_as(client, EDITOR, oid="marken-pflege")
    assert block_of(client)["site"]["id"] == a
    send(client, "put", path, {"cidr": CIDR, "site_id": None})
    assert block_of(client)["site"] is None
    logged = db.scalars(
        select(AuditLog).where(AuditLog.action == "ip_block.geaendert").order_by(AuditLog.id.desc())
    ).first()
    assert logged is not None and logged.details is not None
    assert logged.details["vorher"]["standort"] == a
    assert logged.details["nachher"]["standort"] is None


def test_export_and_search_by_site(client: TestClient, sites: tuple[int, int, int]) -> None:
    login_as(client, EDITOR, oid="marken-pflege")
    send(client, "post", "/ip-blocks", {"cidr": CIDR, "site_id": sites[0]})
    send(client, "post", "/ips", {"address": "203.0.113.10", "purpose": "nat"})
    export = client.post("/api/netz/ips/export", json={"ids": None}, headers=HEADERS)
    rows = sheet_rows(export.content)
    assert rows[1][rows[0].index("Standort")] == "Haus A, Marken-Stadt"
    hits = client.get("/api/search", params={"q": "Haus A"}).text
    assert "203.0.113.10" in hits
    login_as(client, ["Budget.Reader"], oid="marken-fremd")
    assert "203.0.113.10" not in client.get("/api/search", params={"q": "Haus A"}).text


def test_site_with_block_stays(
    db: Session, client: TestClient, sites: tuple[int, int, int]
) -> None:
    login_as(client, EDITOR, oid="marken-pflege")
    send(client, "post", "/ip-blocks", {"cidr": CIDR, "site_id": sites[0]})
    login_as(client, KEEPER, oid="marken-standorte")
    gone = client.delete(f"/api/inventory/sites/{sites[0]}", headers=HEADERS)
    assert gone.status_code == 409 and "öffentliche IP-Blöcke" in gone.json()["detail"]
    # Die Meldung verrät ohne Recht am Netz keine Adresse
    assert CIDR not in gone.text
    free = client.delete(f"/api/inventory/sites/{sites[1]}", headers=HEADERS)
    assert free.status_code == 200, free.text


def test_site_color(db: Session, client: TestClient, sites: tuple[int, int, int]) -> None:
    city = db.get_one(InventorySite, sites[0]).city_id
    path = f"/api/inventory/sites/{sites[0]}"
    for roles in (EDITOR, ["Bestand.Reader", "Bestand.Editor"], ["Standorte.Reader"]):
        login_as(client, roles, oid="marken-fremd")
        denied = client.put(path, json={"name": "Haus A", "color": "rot"}, headers=HEADERS)
        assert denied.status_code == 403, roles
    login_as(client, KEEPER, oid="marken-standorte")

    def colors(response: Any) -> dict[int, str]:
        assert response.status_code in (200, 201), response.text
        return {
            site["id"]: site["color"] for row in response.json()["cities"] for site in row["sites"]
        }

    for bad in ("schwarz", "#ff0000", "", "blau;x"):
        wrong = client.put(path, json={"name": "Haus A", "color": bad}, headers=HEADERS)
        assert wrong.status_code == 422, bad
    assert colors(client.put(path, json={"name": "Haus A"}, headers=HEADERS))[sites[0]] == "petrol"
    changed = client.put(path, json={"name": "Haus A", "color": "pink"}, headers=HEADERS)
    assert colors(changed)[sites[0]] == "pink"
    # Neu ohne Angabe: die am wenigsten genutzte Farbe
    used = list(colors(changed).values())
    new = client.post(
        "/api/inventory/sites", json={"name": "Haus C", "city_id": city}, headers=HEADERS
    )
    added = next(color for key, color in colors(new).items() if key not in colors(changed))
    assert added == min(PALETTE, key=lambda color: (used.count(color), PALETTE.index(color)))
    logged = db.scalars(
        select(AuditLog)
        .where(AuditLog.action.like("%standort_geaendert"))
        .order_by(AuditLog.id.desc())
    ).first()
    assert logged is not None and logged.details is not None
    assert logged.details["farbe_vorher"] == "petrol" and logged.details["farbe_nachher"] == "pink"


def test_change_while_deleted(client: TestClient, sites: tuple[int, int, int]) -> None:
    """Löscht jemand den Standort, während er geändert wird, gibt es 404 statt 500."""
    login_as(client, KEEPER, oid="marken-standorte")
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        with engine.connect() as other:
            other.execute(delete(InventorySite).where(InventorySite.id == sites[0]))
            timer = threading.Timer(1, other.commit)
            timer.start()
            reply = client.put(
                f"/api/inventory/sites/{sites[0]}",
                json={"name": "Haus Z", "color": "rot"},
                headers=HEADERS,
            )
            timer.join()
        assert reply.status_code == 404
    finally:
        engine.dispose()


def test_workplaces_group_same_named_sites_apart(
    db: Session, client: TestClient, sites: tuple[int, int, int]
) -> None:
    """Zwei Städte, je ein „Haus A“: getrennte Gruppen, jede mit ihrer Marke"""
    town = InventoryCity(name="Marken-Zweitstadt")
    db.add(town)
    db.flush()
    twin = InventorySite(city_id=town.id, name="Haus A")
    db.add(twin)
    db.flush()
    chain: list[Any] = []
    for number, site_id in (("MARKEN-1", sites[0]), ("MARKEN-2", twin.id)):
        section = InventorySection(site_id=site_id, name="Bauteil")
        db.add(section)
        db.flush()
        floor = InventoryFloor(section_id=section.id, name="EG")
        db.add(floor)
        db.flush()
        room = InventoryRoom(floor_id=floor.id, name="0.1", x=1, y=1, w=9, h=9)
        db.add(room)
        db.flush()
        place = InventoryWorkplace(number=number, room_id=room.id)
        db.add(place)
        db.flush()
        chain += [section, floor, room, place]
    db.commit()
    try:
        login_as(client, ["Bestand.Reader"], oid="marken-bestand")
        query = {"q": "MARKEN-", "group": "standort"}
        listed = client.get("/api/inventory/workplaces", params=query).json()
        assert {(group["key"], group["count"]) for group in listed["groups"]} == {
            (f"Haus A #{sites[0]}", 1),
            (f"Haus A #{twin.id}", 1),
        }
    finally:
        db.rollback()
        for row in [*reversed(chain), twin, town]:
            db.delete(row)
            db.flush()
        db.commit()


def test_stock_and_racks_name_the_site(
    db: Session, client: TestClient, sites: tuple[int, int, int]
) -> None:
    """Hardware, Arbeitsplätze und Rack-Geräte: Raum, Etage und Standort einzeln, mit Farbe"""
    a, b, _ = sites
    section = InventorySection(site_id=a, name="Bauteil")
    db.add(section)
    db.flush()
    floor = InventoryFloor(section_id=section.id, name="EG")
    kind = InventoryKind(name="Marken-Art")
    db.add_all([floor, kind])
    db.flush()
    room = InventoryRoom(floor_id=floor.id, name="0.1", description="Lager", x=1, y=1, w=9, h=9)
    db.add(room)
    db.flush()
    place = InventoryWorkplace(number="MARKEN-AP", room_id=room.id)
    db.add(place)
    db.flush()
    # Steht nur über den Arbeitsplatz in einem Raum
    device = InventoryHardware(kind_id=kind.id, name="Marken-Gerät", workplace_id=place.id)
    loose = InventoryHardware(kind_id=kind.id, name="Marken-Gerät ohne Raum")
    db.add_all([device, loose])
    db.commit()
    keys = ("room", "floor", "site_id")
    try:
        login_as(client, ["Bestand.Reader", "Racks.Reader"], oid="marken-bestand")
        mark = {"id": a, "name": "Haus A, Marken-Stadt", "short": "Haus A", "color": "petrol"}

        listed = client.get("/api/inventory/hardware", params={"q": "Marken-Gerät"}).json()
        rows = {row["id"]: tuple(row[key] for key in keys) for row in listed["items"]}
        assert rows == {device.id: ("0.1 Lager", "EG", a), loose.id: (None, None, None)}
        # Nur Standorte, an denen etwas steht
        assert mark in listed["sites"] and b not in {site["id"] for site in listed["sites"]}
        one = client.get(f"/api/inventory/hardware/{device.id}").json()
        assert tuple(one[key] for key in keys) == ("0.1 Lager", "EG", a)
        assert one["site_ref"] == mark
        assert client.get(f"/api/inventory/hardware/{loose.id}").json()["site_ref"] is None

        listed = client.get("/api/inventory/workplaces", params={"q": "MARKEN-AP"}).json()
        assert tuple(listed["items"][0][key] for key in keys) == ("0.1 Lager", "EG", a)
        assert mark in listed["sites"]
        assert client.get(f"/api/inventory/workplaces/{place.id}").json()["site_ref"] == mark

        assert mark in client.get("/api/racks/geraete").json()["sites"]
        tree = client.get("/api/racks/standorte").json()
        colors = {site["id"]: site["color"] for city in tree["cities"] for site in city["sites"]}
        assert colors[a] == "petrol" and colors[b] == "orange"
    finally:
        db.rollback()
        for model, row_id in (
            (InventoryHardware, device.id),
            (InventoryHardware, loose.id),
            (InventoryWorkplace, place.id),
            (InventoryRoom, room.id),
            (InventoryFloor, floor.id),
            (InventorySection, section.id),
            (InventoryKind, kind.id),
        ):
            db.execute(delete(model).where(model.id == row_id))
        db.commit()
