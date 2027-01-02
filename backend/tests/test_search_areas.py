# ruff: noqa: F811  (Fixtures aus test_doku, test_racks und test_doku_live_racks)
"""Globale Suche: Dokumentation, Racks und Netze, Wörter einzeln, Grenze je Art und Rechte."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, text
from sqlalchemy.orm import Session

from tests.test_doku import BASE, client_for, db, member, new_page, oid_of, save, space  # noqa: F401
from tests.test_doku_live_racks import HIDDEN, setup  # noqa: F401
from tests.test_racks import PREFIX, World, world  # noqa: F401
from werkbank.core.search import MAX_PER_KIND, SearchContext, search_context
from werkbank.modules.doku.content import REF_KINDS
from werkbank.modules.inventory.models import InventoryPosition, InventoryRoom
from werkbank.modules.network.models import (
    NetIpAddress,
    NetIpBlock,
    NetRecord,
    NetZone,
)
from werkbank.modules.racks.models import (
    Rack,
    RackCable,
    RackDevice,
    RackField,
    RackPort,
    RackPortGroup,
    RackRun,
)

ALL = ["Doku.Nutzer", "Racks.Reader", "Netz.Reader", "Bestand.Reader"]


def ask(client: TestClient, query: str) -> dict[str, Any]:
    response = client.get("/api/search", params={"q": query})
    assert response.status_code == 200, response.text
    data: dict[str, Any] = response.json()
    return data


def titles(client: TestClient, query: str, kind: str) -> list[str]:
    return [hit["title"] for hit in ask(client, query)["hits"] if hit["kind"] == kind]


def doku_titles(client: TestClient, query: str) -> list[str]:
    response = client.get(f"{BASE}/search", params={"q": query})
    assert response.status_code == 200, response.text
    return [hit["title"] for hit in response.json()]


def embed(client: TestClient, space_id: int, title: str, *nodes: dict[str, Any]) -> str:
    """Seite, die nur Bausteine enthält, keinen Text."""
    page = new_page(client, space_id, title)
    content = {"type": "doc", "content": list(nodes)}
    response = client.put(
        f"{BASE}/pages/{page['id']}",
        json={"title": title, "content": content, "revision": page["revision"]},
    )
    assert response.status_code == 200, response.text
    return str(page["id"])


def live(kind: str, **attrs: Any) -> dict[str, Any]:
    return {"type": "liveBlock", "attrs": {"kind": kind, **attrs}}


def ref(kind: str, ref_id: int) -> dict[str, Any]:
    node = {"type": "werkbankRef", "attrs": {"kind": kind, "id": str(ref_id)}}
    return {"type": "paragraph", "content": [node]}


def context(query: str) -> SearchContext:
    unused: Any = None
    return search_context(unused, unused, unused, query)


def test_words_in_any_order_and_field() -> None:
    ctx = context("  X1   thinkpad ")
    assert ctx.text == "X1 thinkpad"
    assert ctx.found(["ThinkPad", "Modell X1"])
    assert not ctx.found(["ThinkPad"])
    # Lange Eingaben: Der Rest bleibt zusammen, statt still wegzufallen
    many = context(" ".join(str(n) for n in range(30)))
    assert len(many.words) == 8
    assert many.words[-1].endswith("28 29")


def test_rank_prefers_the_title() -> None:
    ctx = context("switch 9")
    names = ["Rack mit Switch 9", "Drucker", "Switch 90", "Switch 9"]
    assert sorted(names, key=ctx.rank) == ["Switch 9", "Switch 90", "Rack mit Switch 9", "Drucker"]


@pytest.mark.db
def test_racks_devices_and_runs(world: World, setup: dict[str, int]) -> None:
    client = client_for("Ina Beispiel", ["Racks.Reader"])
    found = [hit for hit in ask(client, "switch 9")["hits"] if hit["kind"] == "Infrastruktur-Gerät"]
    assert found[0]["title"] == "Switch 9"
    assert found[0]["link"] == f"/bestand/racks/geraete/{setup['switch']}"
    assert "Rack Rack 1" in found[0]["subtitle"]
    rack = next(hit for hit in ask(client, "rack 1")["hits"] if hit["kind"] == "Rack")
    assert rack["link"] == f"/bestand/racks/raum/{setup['room']}?rack={setup['rack']}"
    # Art, Modell, Seriennummer, Stack und Rack zählen mit, auch zusammen
    for query in ("beispielmodell", "SN-1", "9 stack", "firewall"):
        expected = [] if query == "firewall" else ["Switch 9"]
        assert titles(client, query, "Infrastruktur-Gerät") == expected, query
    # Verknüpfte Hardware gehört dem IT-Bestand: ohne dessen Recht nichts davon
    assert ask(client, "SN-77")["hits"] == []


@pytest.mark.db
def test_rooms_without_inventory_rights(world: World) -> None:
    """Räume wie unter „Standorte“: Von Büros nur die Nummer, auch nicht über einen Treffer."""
    office, server = (world.db.get(InventoryRoom, world.rooms[name]) for name in ("Büro", "Server"))
    assert office is not None and server is not None
    office.name, office.description = "7.31 Betriebsrat", "Beratung"
    server.name, server.description = "7.30 Server", "Kühlung"
    world.db.commit()
    client = client_for("Ina Beispiel", ["Racks.Reader"])
    assert titles(client, "7.3", "Raum") == ["Raum 7.30 Server", "Raum 7.31"]
    assert titles(client, "kühlung", "Raum") == ["Raum 7.30 Server"]
    for query in ("betriebsrat", "beratung", "7.31 betriebsrat", "7.31 beratung"):
        assert ask(client, query)["hits"] == [], query
    hit = next(hit for hit in ask(client, "7.31")["hits"] if hit["kind"] == "Raum")
    assert hit["module"] == "IT-Bestand"
    assert hit["subtitle"] == "Standort A · UG"
    assert hit["link"] == f"/bestand/standorte/etage/{world.floor}/raum/{office.id}"
    # Ohne erkennbare Nummer kein Hinweis auf den Namen
    office.name = "Betriebsrat"
    world.db.commit()
    assert "Raum ohne Nummer" in titles(client, "ohne nummer", "Raum")
    assert ask(client, "betriebsrat")["hits"] == []
    # Mit dem IT-Bestand kommt jeder Raum einmal und ganz, ohne beide Rechte gar nicht
    both = client_for("Ina Beispiel", ["Racks.Reader", "Bestand.Reader"])
    assert titles(both, "betriebsrat", "Raum") == ["Raum Betriebsrat"]
    assert titles(client_for("Ina Beispiel", ["Netz.Reader"]), "7.30", "Raum") == []


@pytest.mark.db
def test_rooms_with_places_rights(world: World) -> None:
    """„Standorte“ findet nur Räume; Name und Nutzung eines Büros erst mit „Verwalten“."""
    office = world.db.get_one(InventoryRoom, world.rooms["Büro"])
    office.name, office.description = "7.31 Betriebsrat", "Beratung"
    world.db.add(Rack(room_id=world.rooms["Server"], name="7.31 Rack", units=42))
    world.db.commit()
    reader = client_for("Ina Beispiel", ["Standorte.Reader"])
    assert {hit["title"] for hit in ask(reader, "7.31")["hits"]} == {"Raum 7.31"}
    assert ask(reader, "beratung")["hits"] == []
    admin = client_for("Ina Beispiel", ["Standorte.Reader", "Standorte.Admin"])
    assert titles(admin, "beratung", "Raum") == ["Raum 7.31 Betriebsrat"]
    assert titles(admin, "7.31", "Rack") == []


@pytest.mark.db
def test_own_fields_only_where_the_device_shows_them(world: World, setup: dict[str, int]) -> None:
    field = RackField(name=f"{PREFIX} Hinweis", kinds=["server"])
    world.db.add(field)
    world.db.flush()
    device = world.db.get(RackDevice, setup["server"])
    assert device is not None
    device.fields = {str(field.id): "Zeppelinhalle"}
    world.db.commit()
    client = client_for("Ina Beispiel", ["Racks.Reader"])
    try:
        assert titles(client, "zeppelin", "Infrastruktur-Gerät") == ["Server 1"]
        # Das Feld gilt nicht mehr für diese Art: Die Geräteseite zeigt den Wert nicht mehr
        field.kinds = ["switch"]
        world.db.commit()
        assert titles(client, "zeppelin", "Infrastruktur-Gerät") == []
    finally:
        world.db.delete(field)
        world.db.commit()


@pytest.mark.db
def test_run_is_found(world: World, setup: dict[str, int]) -> None:
    run = RackRun(
        name="Trasse 7",
        kind="lwl",
        count=2,
        a_device_id=setup["switch"],
        b_device_id=setup["server"],
    )
    world.db.add(run)
    world.db.commit()
    client = client_for("Ina Beispiel", ["Racks.Reader"])
    for query in ("trasse 7", "switch server"):
        hits = [hit for hit in ask(client, query)["hits"] if hit["kind"] == "Feste Leitung"]
        assert [hit["link"] for hit in hits] == [f"/bestand/racks/kabel/fest/{run.id}"], query
        assert hits[0]["subtitle"] == "von Switch 9 nach Server 1"
    world.db.delete(run)
    world.db.commit()


@pytest.mark.db
def test_cable_is_found_by_its_label(world: World, setup: dict[str, int]) -> None:
    cable = RackCable(label="KX-0815")
    world.db.add(cable)
    world.db.flush()
    for device in ("switch", "server"):
        group = RackPortGroup(device_id=setup[device], kind="kupfer", prefix="KX")
        world.db.add(group)
        world.db.flush()
        world.db.add(RackPort(group_id=group.id, number=1, cable_id=cable.id))
    world.db.commit()
    client = client_for("Ina Beispiel", ["Racks.Reader"])
    hits = [hit for hit in ask(client, "kx-08")["hits"] if hit["kind"] == "Patchkabel"]
    assert [hit["title"] for hit in hits] == ["KX-0815"]
    assert hits[0]["link"] == f"/bestand/racks/kabel?reiter=liste&auswahl={cable.id}"
    assert hits[0]["subtitle"] == "Server 1, KX 1 nach Switch 9, KX 1"
    # Nach dem Gerät gesucht kommt das Gerät, nicht jedes Kabel daran
    assert titles(client, "switch 9", "Patchkabel") == []
    assert titles(client_for("Ina Beispiel", ["Netz.Reader"]), "kx-08", "Patchkabel") == []
    for group in world.db.scalars(select(RackPortGroup).where(RackPortGroup.prefix == "KX")):
        world.db.delete(group)
    world.db.delete(cable)
    world.db.commit()


@pytest.fixture
def net(db: Session, setup: dict[str, int]) -> Any:
    zone = NetZone(name="suche.example.com", kind="intern", check="keine")
    block = NetIpBlock(cidr="203.0.113.0/29", version=4, label="Leitung A")
    db.add_all([zone, block])
    db.flush()
    item = NetIpAddress(block_id=block.id, address="203.0.113.2", purpose="vpn", service="Einwahl")
    records = [
        NetRecord(zone_id=zone.id, name="www", type="A", value="10.77.0.9"),
        NetRecord(zone_id=zone.id, name="@", type="TXT", value="v=probe"),
    ]
    db.add_all([item, *records])
    db.commit()
    yield {**setup, "zone": zone.id, "ip": item.id, "www": records[0].id}
    db.rollback()
    db.execute(delete(NetZone).where(NetZone.id == zone.id))
    db.execute(delete(NetIpBlock).where(NetIpBlock.id == block.id))
    db.commit()


@pytest.mark.db
def test_network(net: dict[str, int]) -> None:
    client = client_for("Ina Beispiel", ["Netz.Reader"])

    def links(query: str) -> dict[str, list[str]]:
        result: dict[str, list[str]] = {}
        for hit in ask(client, query)["hits"]:
            if hit["module"] == "Netz":
                result.setdefault(hit["kind"], []).append(hit["link"])
        return result

    subnet = f"/bestand/netz/netze/{net['subnet']}"
    assert links("vlan 20")["Netz"] == [subnet]
    assert links("gateway")["IP-Adresse"] == [f"{subnet}?auswahl=10.77.0.1"]
    # Eine ganze Adresse findet auch ihr Netz und den DNS-Eintrag, der auf sie zeigt
    found = links("10.77.0.9")
    assert found["Netz"] == [subnet]
    assert found["IP-Adresse"] == [f"{subnet}?auswahl=10.77.0.9"]
    assert found["DNS-Eintrag"] == [f"/bestand/netz/dns/{net['zone']}?auswahl={net['www']}"]
    # Nicht eingetragen: wenigstens das Netz, in dem sie liegt
    assert links("10.77.0.5") == {"Netz": [subnet]}
    assert links("einwahl")["Öffentliche IP"] == [f"/bestand/netz/ips?auswahl=ip-{net['ip']}"]
    assert links("suche.example.com")["DNS-Zone"] == [f"/bestand/netz/dns/{net['zone']}"]
    assert len(links("www.suche.example.com")["DNS-Eintrag"]) == 1


@pytest.mark.db
def test_rights_per_area(net: dict[str, int], space: int) -> None:
    """Jeder Bereich nur mit seiner Rolle; wer nur Pflegebereiche verwaltet, sieht kein DNS."""
    queries = ("switch 9", "rack 1", "vlan 20", "10.77.0.9", "einwahl", "suche.example.com")

    def modules(*roles: str) -> set[str]:
        client = client_for("Ina Beispiel", list(roles))
        return {hit["module"] for query in queries for hit in ask(client, query)["hits"]}

    assert modules("Doku.Nutzer") == set()
    assert modules("Racks.Reader") == {"Racks & Kabel"}
    assert modules("Netz.Reader") == {"Netz"}
    admin = client_for("Ina Beispiel", ["Netz.Admin"])
    kinds = {hit["kind"] for query in queries for hit in ask(admin, query)["hits"]}
    assert kinds == {"Netz", "VLAN", "IP-Adresse"}


@pytest.mark.db
def test_doku_pages(db: Session, space: int) -> None:
    ina = client_for("Ina Beispiel", ["Doku.Nutzer"])
    page = new_page(ina, space, "Notfallplan")
    save(ina, page, "Zuerst die Firewall Quarz prüfen")
    title = new_page(ina, space, "Quarz")["title"]
    hits = ask(ina, "quarz")["hits"]
    # Treffer im Titel zuerst
    assert [hit["title"] for hit in hits] == [title, "Notfallplan"]
    assert hits[1]["link"] == f"/doku/seite/{page['id']}"
    assert "Firewall Quarz" in hits[1]["subtitle"]
    assert titles(ina, "quarz notfallplan", "Seite") == ["Notfallplan"]
    # Gesperrte Seite, fremde Person, fehlende Rolle und Papierkorb
    locked = ina.put(
        f"{BASE}/pages/{page['id']}/rights",
        json={"own_rights": True, "entries": [member("Lea Leser", "none")]},
    )
    assert locked.status_code == 200, locked.text
    lea = client_for("Lea Leser", ["Doku.Nutzer"])
    assert titles(lea, "quarz", "Seite") == [title]
    assert doku_titles(lea, "quarz") == [title]
    assert titles(client_for("Udo Fremd", ["Doku.Nutzer"]), "quarz", "Seite") == []
    assert ina.delete(f"{BASE}/pages/{page['id']}").status_code in (200, 204)
    assert titles(ina, "quarz", "Seite") == [title]
    # Ohne Rolle für die Doku nichts, auch nicht als Mitglied
    assert titles(client_for("Ina Beispiel", ["Bestand.Reader"]), "quarz", "Seite") == []


@pytest.mark.db
def test_embedded_objects_follow_the_readers_rights(
    db: Session, net: dict[str, int], space: int
) -> None:
    ina = client_for("Ina Beispiel", ALL)
    embed(ina, space, "Gerät", live("geraet", device=net["switch"]))
    embed(ina, space, "Schrank", live("rack", rack=net["rack"]))
    embed(ina, space, "Segment", live("netz", subnet=net["subnet"]))
    embed(ina, space, "Namen", ref("zone", net["zone"]), live("dns", zone=net["zone"]))
    # Listen ohne festes Objekt stören nicht
    embed(ina, space, "Liste", live("geraete"))

    # Im Segment heißt eine Adresse „switch-9“
    assert set(titles(ina, "switch 9", "Seite")) == {"Gerät", "Schrank", "Segment"}
    assert titles(ina, "server 1", "Seite") == ["Schrank"]
    assert titles(ina, "vlan 20", "Seite") == ["Segment"]
    assert titles(ina, "10.77.0.2 backup", "Seite") == ["Segment"]
    assert titles(ina, "suche.example.com", "Seite") == ["Namen"]
    # Wörter dürfen sich auf Titel und Baustein verteilen
    assert titles(ina, "schrank switch 10", "Seite") == ["Schrank"]
    page = next(hit for hit in ask(ina, "backup")["hits"] if hit["kind"] == "Seite")
    assert "Eingebunden: 10.77.0.2 · backup" in page["subtitle"]
    assert set(doku_titles(ina, "switch 9")) == {"Gerät", "Schrank", "Segment"}
    # Was der Baustein nicht zeigt, verrät auch die Suche nicht
    assert titles(ina, HIDDEN, "Seite") == []

    # Max sieht dieselben Seiten, aber weder Racks noch Netze: kein Treffer über ihren Namen
    maxi = client_for("Max Muster", ["Doku.Nutzer"])
    for query in ("switch 9", "server 1", "vlan 20", "backup", "suche.example.com"):
        assert titles(maxi, query, "Seite") == [], query
        assert doku_titles(maxi, query) == [], query
    assert titles(maxi, "schrank", "Seite") == ["Schrank"]
    assert "Eingebunden" not in str(ask(maxi, "schrank"))


@pytest.mark.db
def test_software_card_needs_software_right(db: Session, space: int) -> None:
    """Der Verweis nennt den Namen jeder Person, die Softwarekarte nur mit „Software lesen“."""
    from werkbank.modules.software.models import Software

    row = Software(name="Zeppelin Planer")
    db.add(row)
    db.commit()
    try:
        ina = client_for("Ina Beispiel", ["Doku.Nutzer", "Software.Reader"])
        embed(ina, space, "Karte", live("softwarekarte", software=row.id))
        embed(ina, space, "Verweis", ref("software", row.id))
        assert set(titles(ina, "zeppelin", "Seite")) == {"Karte", "Verweis"}
        maxi = client_for("Max Muster", ["Doku.Nutzer"])
        assert titles(maxi, "zeppelin", "Seite") == ["Verweis"]
    finally:
        db.delete(row)
        db.commit()


@pytest.mark.db
def test_kinds_do_not_crowd_each_other_out(world: World) -> None:
    db = world.db
    for number in range(MAX_PER_KIND + 1):
        world.hardware(f"Lagergerät {number:02}")
    exact = world.hardware("zz", note="Leihgabe")
    exact.name = "Lager"
    position = InventoryPosition(
        number=f"{PREFIX}-1", name="Lagerleitung", person_text="Kai Muster"
    )
    db.add(position)
    db.commit()
    try:
        client = client_for("Ina Beispiel", ["Bestand.Reader"])
        data = ask(client, "lager")
        kinds = [hit["kind"] for hit in data["hits"]]
        assert kinds.count("Hardware") == MAX_PER_KIND
        assert kinds.count("Stelle") == 1
        assert data["more"] == [{"module": "IT-Bestand", "kind": "Hardware"}]
        # Der genaue Titel fällt der Grenze nicht zum Opfer
        assert data["hits"][0]["title"] == "Lager"
        assert titles(client, "leihgabe", "Hardware") == ["Lager"]
        person = next(hit for hit in ask(client, "muster kai")["hits"] if hit["kind"] == "Stelle")
        assert person["subtitle"] == "Kai Muster"
        # Ist ein Konto eingetragen, zeigt die Seite den Text nicht mehr; dann zählt er auch nicht
        position.person_oid, position.person_name = "test:kim", "Kim Konto"
        db.commit()
        assert titles(client, "muster kai", "Stelle") == []
        assert titles(client, "konto kim", "Stelle") == [f"{PREFIX}-1 Lagerleitung"]
    finally:
        db.delete(exact)
        db.delete(position)
        db.commit()


@pytest.mark.db
def test_odd_input(migrated_db: None) -> None:
    client = client_for("Ina Beispiel", ALL)
    for query in ("a\x00b", "\x00\x00\x00", "%_ \\", "' OR 1=1 --", "$.** ?", "ß" * 100, "a " * 50):
        assert client.get("/api/search", params={"q": query}).status_code in (200, 422), query
        assert client.get(f"{BASE}/search", params={"q": query}).status_code in (200, 422), query


@pytest.mark.db
def test_huge_references_do_not_break_the_search(db: Session, space: int) -> None:
    ina = client_for("Ina Beispiel", ALL)
    kinds = [kind for kind in REF_KINDS if kind != "ticket"]
    embed(ina, space, "Zu groß", *(ref(kind, 2**31) for kind in kinds), ref("ticket", 10**12 - 1))
    data = ask(ina, "groß")
    assert [hit["title"] for hit in data["hits"]] == ["Zu groß"]
    assert data["incomplete"] is False
    assert doku_titles(ina, "groß") == ["Zu groß"]
    asked = [{"kind": kind, "id": str(2**31)} for kind in kinds]
    assert ina.post(f"{BASE}/refs/resolve", json={"refs": asked}).status_code == 200


@pytest.mark.db
def test_many_references_are_capped(
    db: Session, space: int, setup: dict[str, int], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("werkbank.modules.doku.search.EMBEDDED_PER_PAGE", 20)
    monkeypatch.setattr("werkbank.modules.doku.search.EMBEDDED_TOTAL", 25)
    seen: list[int] = []

    def count(rights: Any, refs: list[tuple[str, str]]) -> list[Any]:
        seen.append(len(refs))
        return []

    monkeypatch.setattr("werkbank.modules.doku.search.resolve", count)
    ina = client_for("Ina Beispiel", ALL)
    embed(ina, space, "Viele 1", *(ref("hardware", n) for n in range(1, 60)))
    embed(ina, space, "Viele 2", *(ref("hardware", n) for n in range(100, 160)))
    assert len(titles(ina, "viele", "Seite")) == 2
    assert seen == [25]


@pytest.mark.db
def test_one_failing_area_does_not_take_the_others_down(
    setup: dict[str, int], monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(ctx: SearchContext) -> list[Any]:
        ctx.db.execute(text("select 1/0"))
        return []

    def odd_data(ctx: SearchContext) -> list[Any]:
        raise KeyError("id")

    client = client_for("Ina Beispiel", ALL)
    app: Any = client.app
    monkeypatch.setattr(
        app.state, "search_providers", [broken, odd_data, *app.state.search_providers]
    )
    data = ask(client, "switch 9")
    assert data["incomplete"] is True
    assert "Switch 9" in [hit["title"] for hit in data["hits"]]
