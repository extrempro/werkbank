# ruff: noqa: F811  (Fixtures aus test_doku und test_racks)
"""Live-Bausteine „Gerätekarte“, „Rackansicht“ und „Netz“: Inhalt und Rechte."""

import json
from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tests.test_doku import BASE, client_for, db, space  # noqa: F401
from tests.test_racks import PREFIX, World, world  # noqa: F401
from werkbank.modules.doku.content import ContentError, clean_content
from werkbank.modules.doku.refs import LIVE_ROWS, SEP
from werkbank.modules.inventory.models import InventoryDepartment, InventoryRoom
from werkbank.modules.network.models import NetHost, NetSubnet, NetVlan
from werkbank.modules.racks.models import Rack, RackDevice, RackStack

LIVE = f"{BASE}/live-bausteine/daten"
OPTIONS = f"{BASE}/live-bausteine/optionen"
HIDDEN = "nur für die Seite selbst"


def ask(client: TestClient, code: int = 200, **attrs: Any) -> dict[str, Any]:
    response = client.post(LIVE, json=attrs)
    assert response.status_code == code, response.text
    data: dict[str, Any] = response.json()
    return data


@pytest.fixture
def setup(world: World, db: Session) -> dict[str, int]:
    """Netz mit DHCP, Rack mit zwei Switches im Stack und einem Server mit Verknüpfung."""
    department = InventoryDepartment(name=f"{PREFIX} IT")
    vlan = NetVlan(number=20, name="Betrieb")
    db.add(vlan)
    db.flush()
    subnet = NetSubnet(
        cidr="10.77.0.0/28",
        version=4,
        name="Verwaltung",
        vlan_id=vlan.id,
        dhcp_from="10.77.0.10",
        dhcp_to="10.77.0.12",
        note=HIDDEN,
    )
    rack = Rack(room_id=world.rooms["Server"], name="Rack 1", units=24, note=HIDDEN)
    stack = RackStack(name="Stack 1")
    db.add_all([department, subnet, rack, stack])
    db.flush()
    hosts = [
        NetHost(subnet_id=subnet.id, address=f"10.77.0.{n}", name=name, kind=kind, purpose=purpose)
        for n, name, kind, purpose in (
            (9, "switch-9", "vergeben", "Verwaltung"),
            (1, "gateway", "gateway", ""),
            (2, "backup", "vergeben", "Backup"),
            # Fest vergeben, aber im DHCP-Bereich: zählt nicht doppelt
            (11, "drucker", "vergeben", ""),
        )
    ]
    db.add_all(hosts)
    hardware = world.hardware("wks-1", serial="SN-77", status="ausgemustert", note=HIDDEN)
    db.flush()
    place = {"rack_id": rack.id, "stack_id": stack.id}
    switch = RackDevice(
        name="Switch 9",
        kind="switch",
        model="Beispielmodell 48",
        unit=23,
        stack_no=1,
        stack_master=True,
        host_id=hosts[0].id,
        firmware="1.2.3",
        firmware_on=date(2026, 12, 2),
        maintenance_until=date(2028, 12, 31),
        department_id=department.id,
        note=HIDDEN,
        serial="SN-1",
        **place,
    )
    other = RackDevice(name="Switch 10", kind="switch", unit=22, stack_no=2, **place)
    server = RackDevice(
        name="Server 1",
        kind="server",
        units=2,
        unit=8,
        side="hinten",
        half_depth=True,
        rack_id=rack.id,
        hardware_id=hardware.id,
    )
    db.add_all([switch, other, server])
    db.commit()
    return {
        "subnet": subnet.id,
        "rack": rack.id,
        "switch": switch.id,
        "server": server.id,
        "room": world.rooms["Server"],
    }


@pytest.mark.db
def test_device_card(setup: dict[str, int], space: int) -> None:
    both = client_for("Ina Beispiel", ["Doku.Nutzer", "Racks.Reader", "Netz.Reader"])
    data = ask(both, kind="geraet", device=setup["switch"])
    assert data["title"] == "Switch 9 · Switch"
    assert data["href"] == f"/bestand/racks/geraete/{setup['switch']}"
    card = data["device"]
    assert card["place"]["rack"] == "Rack 1" and card["place"]["unit"] == 23
    assert card["place"]["room"] == "Server" and card["place"]["path"].endswith(f"Gebäude A{SEP}UG")
    assert card["address"] == "10.77.0.9"
    assert card["stack"] == {
        "name": "Stack 1",
        "number": 1,
        "master": True,
        "others": ["Switch 10"],
    }
    assert (card["model"], card["firmware"], card["firmware_on"], card["maintenance_until"]) == (
        "Beispielmodell 48",
        "1.2.3",
        "2026-12-02",
        "2028-12-31",
    )
    assert card["responsible"] == card["department"]["name"] == f"{PREFIX} IT"
    # Notiz und Seriennummer zeigt der Baustein nicht, also stehen sie auch nicht in der Antwort
    assert HIDDEN not in json.dumps(data, ensure_ascii=False) and "SN-1" not in json.dumps(data)

    assert card["standing"] is None

    # Ohne „Netz“ keine Adresse
    racks = client_for("Ina Beispiel", ["Doku.Nutzer", "Racks.Reader"])
    data = ask(racks, kind="geraet", device=setup["switch"])
    assert data["device"]["address"] == "" and "10.77" not in json.dumps(data)
    # Verknüpftes, vergebenes Gerät: ohne Recht im IT-Bestand nichts von dort
    text = json.dumps(ask(racks, kind="geraet", device=setup["server"]), ensure_ascii=False)
    assert "SN-77" not in text and "wks-1" not in text and HIDDEN not in text
    gone = ask(racks, kind="geraet", device=2_000_000_000)
    assert gone["device"] is None and gone["note"] == "Dieses Gerät gibt es nicht mehr."


@pytest.mark.db
def test_rack_view(setup: dict[str, int], space: int) -> None:
    racks = client_for("Ina Beispiel", ["Doku.Nutzer", "Racks.Reader"])
    data = ask(racks, kind="rack", rack=setup["rack"], side="hinten")
    rack = data["rack"]
    assert data["title"].startswith("Rack 1 · ") and data["title"].endswith(f"UG{SEP}Server")
    assert data["href"] == f"/bestand/racks/raum/{setup['room']}?rack={setup['rack']}"
    assert (rack["units"], rack["free"], data["total"]) == (24, 20, 3)
    assert [(d["name"], d["unit"], d["side"], d["stack"]) for d in rack["devices"]] == [
        ("Switch 9", 23, "vorn", "Stack 1 · 1"),
        ("Switch 10", 22, "vorn", "Stack 1 · 2"),
        ("Server 1", 8, "hinten", ""),
    ]
    assert HIDDEN not in json.dumps(data, ensure_ascii=False)
    assert ask(racks, kind="rack", rack=2_000_000_000)["note"] == "Dieses Rack gibt es nicht mehr."


@pytest.mark.db
def test_subnet(setup: dict[str, int], space: int, db: Session) -> None:
    netz = client_for("Ina Beispiel", ["Doku.Nutzer", "Netz.Reader"])
    data = ask(netz, kind="netz", subnet=setup["subnet"])
    assert data["title"] == "Verwaltung · VLAN 20"
    # 14 nutzbar, 3 im DHCP-Bereich, 3 feste außerhalb davon
    assert data["subnet"] == {
        "cidr": "10.77.0.0/28",
        "usable": 14,
        "used": 4,
        "free": 8,
        "dhcp": 3,
        "dhcp_from": "10.77.0.10",
        "dhcp_to": "10.77.0.12",
    }
    page = netz.get(f"/api/netz/netze/{setup['subnet']}").json()["subnet"]
    assert (page["usable"], page["used"], page["free"]) == (14, 4, 8)
    assert [(row["number"], row["status"]) for row in data["rows"]] == [
        ("10.77.0.1", "Gateway"),
        ("10.77.0.2", "Backup"),
        ("10.77.0.9", "Verwaltung"),
        ("10.77.0.11", ""),
    ]
    assert data["rows"][0]["href"].endswith("?auswahl=10.77.0.1")
    assert HIDDEN not in json.dumps(data, ensure_ascii=False)

    # Filter nach Zweck; die Zahlen des Netzes bleiben
    data = ask(netz, kind="netz", subnet=setup["subnet"], purpose="Backup")
    assert [row["title"] for row in data["rows"]] == ["backup"] and data["total"] == 1
    assert data["title"].endswith("Zweck „Backup“") and data["subnet"]["used"] == 4

    db.add_all(
        NetHost(subnet_id=setup["subnet"], address=f"10.77.0.{n}", name=f"h{n}")
        for n in (3, 4, 5, 6, 7, 8, 10, 12, 13, 14, 0, 15)
    )
    db.commit()
    data = ask(netz, kind="netz", subnet=setup["subnet"])
    assert len(data["rows"]) == LIVE_ROWS and data["total"] == 16 and data["subnet"]["free"] == 0


@pytest.mark.db
def test_rights(setup: dict[str, int], space: int) -> None:
    """Jeder Baustein nur mit dem Recht seines Bereichs; sonst keine Angaben, auch keine Zahl."""
    wanted = {
        "geraet": {"device": setup["switch"]},
        "rack": {"rack": setup["rack"]},
        "netz": {"subnet": setup["subnet"]},
    }
    cases = {
        "": set(),
        "Bestand.Reader": set(),
        "Racks.Reader": {"geraet", "rack"},
        "Netz.Reader": {"netz"},
    }
    for role, allowed in cases.items():
        client = client_for("Ina Beispiel", ["Doku.Nutzer", *([role] if role else [])])
        for kind, attrs in wanted.items():
            data = ask(client, kind=kind, **attrs)
            assert data["allowed"] is (kind in allowed), (role, kind)
            if kind not in allowed:
                assert data["total"] == 0 and not any(
                    data[key] for key in ("title", "rows", "device", "rack", "subnet", "href")
                )
        options = client.get(OPTIONS).json()
        assert bool(options["racks"]) is bool(options["devices"]) is ("rack" in allowed), role
        assert bool(options["subnets"]) is ("netz" in allowed), role
    netz = client_for("Ina Beispiel", ["Doku.Nutzer", "Netz.Reader"]).get(OPTIONS).json()
    mine = next(entry for entry in netz["subnets"] if entry["id"] == setup["subnet"])
    assert mine["name"] == "Verwaltung · 10.77.0.0/28"
    assert mine["purposes"] == ["Backup", "Verwaltung"]


@pytest.mark.db
def test_invalid_input(setup: dict[str, int], space: int) -> None:
    client = client_for("Ina Beispiel", ["Doku.Nutzer", "Racks.Reader", "Netz.Reader"])
    for attrs in (
        {"kind": "geraet", "device": True},
        {"kind": "geraet", "device": "1"},
        {"kind": "rack", "rack": 0},
        {"kind": "rack", "side": "oben"},
        {"kind": "netz", "subnet": 2**40},
        {"kind": "netz", "purpose": "x" * 61},
        {"kind": "geraete", "floor": 2**31},
        {"kind": "geraete", "room": 2**31},
        {"kind": "geraete", "hwkind": 2**31},
        {"kind": "tickets", "area": 2**31},
        {"kind": "projekt", "project": 2**31},
    ):
        ask(client, 422, **attrs)
    # Ohne Auswahl nur der Hinweis
    assert ask(client, kind="netz")["note"] == "Dieses Netz gibt es nicht mehr."


def test_content() -> None:
    def block(**attrs: Any) -> dict[str, Any]:
        return {"type": "doc", "content": [{"type": "liveBlock", "attrs": attrs}]}

    good = {"kind": "rack", "rack": 4, "side": "hinten"}
    cleaned, _ = clean_content(block(**good))
    assert cleaned["content"][0]["attrs"] == good
    for bad in ({"side": "oben"}, {"rack": "4"}, {"device": True}, {"purpose": "x" * 61}):
        with pytest.raises(ContentError):
            clean_content(block(kind="rack", **bad))


@pytest.mark.db
def test_device_without_rack(setup: dict[str, int], space: int, db: Session) -> None:
    """Im Büro steht nur die Nummer des Raums, nie seine Nutzung"""
    server = db.get_one(InventoryRoom, setup["room"])
    office = InventoryRoom(
        floor_id=server.floor_id, name=f"2.14 {HIDDEN}", kind="", x=1, y=1, w=9, h=9
    )
    db.add(office)
    db.flush()
    switch = db.get_one(RackDevice, setup["switch"])
    switch.rack_id, switch.unit = None, None
    switch.room_id, switch.spot = office.id, "Regal links"
    db.commit()
    reader = client_for("Ina Beispiel", ["Doku.Nutzer", "Racks.Reader"])
    data = ask(reader, kind="geraet", device=setup["switch"])
    standing = data["device"]["standing"]
    assert data["device"]["place"] is None
    assert (standing["room"], standing["spot"]) == ("Raum 2.14", "Regal links")
    assert HIDDEN not in json.dumps(data, ensure_ascii=False)
