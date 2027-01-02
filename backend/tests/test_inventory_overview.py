"""IT-Bestand, Statistik: Überblick und Planung, ihre Rechte und ihre Links."""

from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import delete, select

from tests.test_racks import ADMIN, PREFIX, READER
from tests.test_racks_cables import Net
from tests.test_racks_cables import net as net
from tests.test_racks_supply import power, ups_of
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.models import (
    InventoryCity,
    InventoryRoom,
    InventorySite,
    InventoryWorkplace,
)
from werkbank.modules.inventory.overview_parts import Column, Scope, site_table
from werkbank.modules.network.models import NetHost, NetIpHistory, NetSubnet, NetVlan
from werkbank.modules.racks.models import RackDevice
from werkbank.modules.racks.places import largest_gap

URL = "/api/inventory"
ALL = ["Bestand.Reader", "Software.Reader", "Netz.Reader", "Racks.Reader"]


# --- ohne Datenbank -------------------------------------------------------------------------


def test_links_keep_the_choice() -> None:
    assert Scope().link("/x") == "/x"
    chosen = Scope(site=3, areas=frozenset({7}), area_key="7")
    assert chosen.link("/x", art="switch") == "/x?standort=3&bereich=7&art=switch"
    assert chosen.site_link("/x") == "/x?standort=3"
    assert chosen.fits(3, 7) and not chosen.fits(3, None) and not chosen.fits(None, 7)
    # Leere Auswahl („Meine Bereiche“ ohne eigenen) zeigt nichts, nicht alles
    assert not Scope(areas=frozenset()).cares(None)


def test_table_per_site() -> None:
    columns = [
        Column.of("Netze", "/netze", [1, 1, None], ansicht="intern"),
        Column("Access Points", "/ap", [frozenset({1, 2}), frozenset()], {}),
    ]
    names = {1: "A", 2: "B", 3: "Leer"}
    table = site_table(columns, names, Scope())
    assert [(row.name, [cell.count for cell in row.cells]) for row in table.rows] == [
        ("A", [2, 1]),
        ("B", [0, 1]),
        ("Ohne Standort", [1, 1]),
    ]
    assert table.rows[0].cells[0].link == "/netze?standort=1&ansicht=intern"
    assert table.rows[2].cells[1].link == "/ap?standort=ohne"
    only = site_table(columns, names, Scope(site=2))
    assert [row.name for row in only.rows] == ["B"]


def test_largest_gap() -> None:
    def device(unit: float, units: float) -> RackDevice:
        return RackDevice(name="x", unit=unit, units=units, side="hinten", half_depth=True)

    assert largest_gap(42, []) == 42
    assert largest_gap(10, [device(1, 1), device(5, 1.5)]) == 4.5
    assert largest_gap(2, [device(1, 2)]) == 0


# --- mit Datenbank --------------------------------------------------------------------------


def load(net: Net, path: str = "overview", **params: Any) -> dict[str, Any]:
    response = net.client.get(f"{URL}/{path}", params=params)
    assert response.status_code == 200, response.text
    data: dict[str, Any] = response.json()
    if path == "overview":
        data["cards"] = {card["key"]: card for card in data["cards"]}
    return data


def numbers(card: dict[str, Any]) -> dict[str, float]:
    return {item["label"]: item["count"] for item in (*card["parts"], *card["facts"])}


def subnet(net: Net, cidr: str, **more: Any) -> NetSubnet:
    row = NetSubnet(cidr=cidr, version=4, name=f"Netz {cidr}", **more)
    net.db.add(row)
    net.db.flush()
    return row


def site_id(net: Net) -> int:
    query = select(InventorySite.id).join(InventoryCity).where(InventoryCity.name == PREFIX)
    return net.db.scalars(query).one()


@pytest.mark.db
@pytest.mark.parametrize(
    ("role", "cards", "parts"),
    [
        ("Bestand.Reader", {"geraete", "stellen", "vorgaenge"}, set()),
        ("Software.Reader", {"software"}, set()),
        ("Netz.Reader", {"netz"}, {"nets"}),
        ("Racks.Reader", {"racks", "kabel", "access-points"}, {"rooms", "outages"}),
    ],
)
def test_cards_need_their_right(net: Net, role: str, cards: set[str], parts: set[str]) -> None:
    net.login([role], f"ueberblick-{role}")
    data = load(net)
    assert set(data["cards"]) == cards
    assert data["areas"] == []
    planning = load(net, "planning")
    assert {key for key, value in planning.items() if value is not None} == parts
    # Ein Pflegebereich blendet nur aus, was keinen hat; ohne das Recht dazu ändert er nichts
    narrowed = set(load(net, bereich="1")["cards"])
    assert narrowed == (cards - {"geraete", "stellen", "vorgaenge"} if parts else cards)


@pytest.mark.db
def test_nobody_without_a_right(net: Net) -> None:
    for role in ("Tenant.Reader", "Standorte.Reader"):
        net.login([role], "ueberblick-fremd")
        for path in ("overview", "planning"):
            assert net.client.get(f"{URL}/{path}").status_code == 403


@pytest.mark.db
def test_bad_choices(net: Net) -> None:
    net.login(ALL, "ueberblick-alles")
    for params in ({"bereich": "alle"}, {"bereich": "0"}, {"site": 0}, {"site": "x"}):
        for path in ("overview", "planning"):
            assert net.client.get(f"{URL}/{path}", params=params).status_code == 422


@pytest.mark.db
def test_racks_and_cables(net: Net) -> None:
    net.plug(net.pid(net.sw[0], "SFP 1"), net.pid(net.pf[0], "1"))
    net.run(count=12)
    device = net.db.get(RackDevice, net.srv)
    assert device is not None
    device.maintenance_until = now_utc().date() - timedelta(days=3)
    net.db.commit()
    net.login(ALL, "ueberblick-alles")
    cards = load(net)["cards"]
    racks = numbers(cards["racks"])
    assert cards["racks"]["total"] == 2 and cards["racks"]["unit"] == "Racks in 2 Räumen"
    assert racks["Höheneinheiten belegt"] + racks["Höheneinheiten frei"] == 84
    assert racks["Infrastruktur"] == 5 and racks["Switches"] == 2 and racks["Server"] == 1
    assert racks["Wartung abgelaufen"] == 1
    cables = numbers(cards["kabel"])
    # SW-2 hat kein einziges Kabel: nicht gepflegt, also nicht „frei“
    assert cables["Mit Kabel"] == 1 and cables["Patchkabel"] == 1
    assert cables["Frei"] + 1 == cables["An Switches ohne eingetragene Kabel"]
    assert cables["Feste Leitungen"] == 1 and cables["Darin belegt"] == 1
    # Die Zahlen passen zu den Teilen
    assert cards["kabel"]["total"] == sum(part["count"] for part in cards["kabel"]["parts"])
    # Die Listen hinter den Zahlen zählen dasselbe
    listed = {row["name"]: row for row in net.send("get", "/geraete")["devices"]}
    assert (listed["SW-1"]["free_ports"], listed["SW-1"]["uncabled"]) == (cables["Frei"], False)
    assert (listed["SW-2"]["free_ports"], listed["SW-2"]["uncabled"]) == (None, True)
    assert (listed["PF-1"]["free_ports"], listed["PF-1"]["uncabled"]) == (None, False)
    rooms = {row["name"]: row for row in load(net, "planning")["rooms"]}
    assert rooms["Server"]["rack"] == "A1" and rooms["Server"]["free"] == cables["Frei"]
    assert rooms["Verteiler"]["free"] == 0 and rooms["Verteiler"]["gap"] > 0


@pytest.mark.db
def test_site_and_area(net: Net) -> None:
    a, b = net.areas()
    site = site_id(net)
    now = now_utc()
    here = subnet(net, "10.0.0.0/24", area_id=a, site_id=site)
    subnet(net, "10.0.1.0/24", area_id=b, created_at=now)
    net.db.add_all(
        [
            NetVlan(number=10, name="Überall", area_id=a),
            NetVlan(number=20, name="Hier", area_id=b, site_id=site),
            NetHost(subnet_id=here.id, address="10.0.0.5", name="a"),
        ]
    )
    room = net.db.get(InventoryRoom, net.rooms["Büro"])
    assert room is not None
    net.db.add(InventoryWorkplace(number="UEB-1", room_id=room.id))
    net.db.commit()
    try:
        net.login(ALL, "ueberblick-alles")
        data = load(net)
        assert not data["own_areas"]
        assert {"A", "B"} <= {area["name"] for area in data["areas"]}
        assert numbers(data["cards"]["netz"]) | {
            "IPv4 fest vergeben": 1,
            "IPv4 frei": 507,
            "VLANs": 2,
            "Fast voll": 0,
        } == numbers(data["cards"]["netz"])
        places = {row["name"]: row["cells"] for row in data["by_site"]["rows"]}
        assert data["by_site"]["columns"] == [
            "Geräte", "Arbeitsplätze", "Netze", "Racks", "Infrastruktur", "Access Points",
        ]  # fmt: skip
        assert [cell["count"] for cell in places[f"Standort A, {PREFIX}"]] == [0, 1, 1, 2, 5, 0]
        assert places["Ohne Standort"][2]["count"] == 1

        at_site = load(net, site=site)
        assert at_site["cards"]["netz"]["total"] == 1
        assert at_site["cards"]["stellen"]["facts"][0]["count"] == 1
        assert f"standort={site}" in at_site["cards"]["netz"]["parts"][0]["link"]
        assert load(net, site=site + 9999)["cards"]["racks"]["total"] == 0

        in_b = load(net, bereich=str(b))
        assert in_b["cards"]["netz"]["total"] == 1 and "stellen" not in in_b["cards"]
        # Racks und Geräte dieser Welt haben keinen Bereich
        assert in_b["cards"]["racks"]["total"] == 0
        assert "DNS-Zonen" not in numbers(in_b["cards"]["netz"])
        # Wer keinen Bereich hat, sieht unter „Meine“ nichts statt alles
        assert load(net, bereich="meine")["cards"]["netz"]["total"] == 0

        net.login([*READER, "Netz.Reader"], "rack-a")
        mine = load(net, bereich="meine")
        assert mine["own_areas"] and mine["cards"]["netz"]["total"] == 1
        assert numbers(mine["cards"]["netz"])["VLANs"] == 1
    finally:
        net.db.rollback()
        net.db.execute(delete(InventoryWorkplace).where(InventoryWorkplace.number == "UEB-1"))
        net.db.commit()


@pytest.mark.db
def test_cables_count_at_both_ends(net: Net) -> None:
    a, b = net.areas()
    for name, area in (("PF-1", a), ("PF-2", b), ("SW-1", a)):
        device = net.db.scalars(select(RackDevice).where(RackDevice.name == name)).one()
        device.area_id = area
    net.db.commit()
    net.login(ADMIN)
    net.plug(net.pid(net.sw[0], "SFP 1"), net.pid(net.pf[0], "1"))
    net.run(count=12)
    net.login([*READER, "Bestand.Reader"], "rack-a")
    found = net.send("get", "/kabel")
    assert found["cables"][0]["areas"] == [a]
    assert [(row["id"], row["member"]) for row in found["own_areas"]] == [(a, True)]
    assert net.send("get", "/strecken")["runs"][0]["areas"] == sorted((a, b))
    for bereich, patch, runs in (("", 1, 1), (str(a), 1, 1), (str(b), 0, 1), ("meine", 1, 1)):
        cables = numbers(load(net, bereich=bereich)["cards"]["kabel"])
        assert (cables["Patchkabel"], cables["Feste Leitungen"]) == (patch, runs), bereich


@pytest.mark.db
def test_nets_that_fill_up(net: Net) -> None:
    now = now_utc()
    old = now - timedelta(days=400)
    # Der Verlauf hängt an keinem Netz: Andere Tests lassen hier welchen liegen
    leftover = delete(NetIpHistory).where(NetIpHistory.address.like("10.0.%"))
    net.db.execute(leftover)
    # /28: 14 Adressen, davon 8 vergeben
    growing = subnet(net, "10.0.0.0/28", created_at=old)
    subnet(net, "10.0.1.0/28", created_at=old)
    young = subnet(net, "10.0.2.0/28", created_at=now - timedelta(days=20))
    imported = subnet(net, "10.0.3.0/26", created_at=old)
    subnet(net, "10.0.4.0/28", created_at=now - timedelta(days=100))
    for no in range(1, 9):
        net.db.add(NetHost(subnet_id=growing.id, address=f"10.0.0.{no}", name=f"h{no}"))

    def log(address: str, days: int, action: str = "eingetragen") -> None:
        at = now - timedelta(days=days)
        net.db.add(NetIpHistory(address=address, action=action, at=at, by="Test"))

    try:
        for no in range(1, 8):
            log(f"10.0.0.{no}", 20 * no)
        log("10.0.0.9", 30, "freigegeben")
        # Zu lange her
        log("10.0.0.8", 300)
        log("10.0.2.1", 5)
        # Verlauf eines früheren Netzes an derselben Stelle
        for no in range(1, 9):
            log(f"10.0.4.{no}", 110 + no)
        # 25 an einem Tag: übernommen, nicht gewachsen
        for no in range(1, 26):
            log(f"10.0.3.{no}", 40)
        net.db.commit()
        net.login(["Netz.Reader"], "ueberblick-netz")
        nets = load(net, "planning")["nets"]
    finally:
        net.db.rollback()
        net.db.execute(leftover)
        net.db.commit()
    [row] = nets["rows"]
    # 6 frei, 6 dazu in einem halben Jahr: reicht noch etwa so lange
    assert (row["id"], row["free"], row["plus"], row["months"]) == (growing.id, 6, 6, 5)
    assert nets["early"] == 1 and nets["later"] == 3
    assert young.id != imported.id


@pytest.mark.db
def test_full_net_is_full_now(net: Net) -> None:
    full = subnet(net, "10.0.0.0/29")
    for no in range(1, 7):
        net.db.add(NetHost(subnet_id=full.id, address=f"10.0.0.{no}", name=f"h{no}"))
    net.db.commit()
    net.login(["Netz.Reader"], "ueberblick-netz")
    assert [row["months"] for row in load(net, "planning")["nets"]["rows"]] == [0]
    assert numbers(load(net)["cards"]["netz"])["Fast voll"] == 1


@pytest.mark.db
def test_what_fails_with_a_ups(net: Net) -> None:
    ups = ups_of(net, "USV-1", 10)
    power(net, ups, ("Aus", 2, "ausgang"))
    power(net, net.srv, ("Netzteil", 1, None))
    net.login(ALL, "ueberblick-alles")
    assert load(net, "planning")["outages"] == {"has_ups": True, "ups": [], "switches": []}
    net.login(ADMIN)
    net.plug(net.pid(net.srv, "Netzteil 1"), net.pid(ups, "Aus 1"))
    net.login(ALL, "ueberblick-alles")
    [row] = load(net, "planning")["outages"]["ups"]
    assert (row["name"], row["names"], row["count"]) == ("USV-1", ["SRV-1"], 1)
    assert row["place"] == f"Server, Standort A, {PREFIX}"


@pytest.mark.db
def test_lists_filter_by_site(net: Net) -> None:
    site = site_id(net)
    net.hardware("hier", room_id=net.rooms["Büro"])
    net.hardware("nirgends")
    net.login(["Bestand.Reader"], "ueberblick-bestand")

    def names(**params: Any) -> list[str]:
        body = net.client.get(f"{URL}/hardware", params=params).json()
        return [row["hostname"] for row in body["items"]]

    assert names(site=site) == ["hier"] and names(site=0) == ["nirgends"]
    assert names(state="frei", site=site) == ["hier"]
    data = load(net)
    parts = data["cards"]["geraete"]["parts"]
    assert sum(part["count"] for part in parts) == data["cards"]["geraete"]["total"] == 2
    assert load(net, site=site)["cards"]["geraete"]["total"] == 1
