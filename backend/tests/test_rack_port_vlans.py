"""VLANs an den Anschlüssen von Switches: eintragen, lesen, Rechte und Folgen beim Löschen."""

from typing import Any

import pytest
from sqlalchemy import select

from tests.test_racks import ADMIN, EDITOR, PREFIX, READER, World
from tests.test_racks import world as world
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import InventoryCity, InventorySite
from werkbank.modules.racks.port_vlans import names_text

NETZ = ["Netz.Reader", "Netz.Editor", "Netz.Admin"]
BOTH = [*ADMIN, *NETZ]
VLANS = "/api/netz/vlans"


def _vlan(world: World, number: int, name: str = "", **more: Any) -> int:
    body = {"number": number, "name": name or f"V{number}", **more}
    return int(world.send("post", VLANS, body)["id"])


def _site(world: World, name: str = "Standort B") -> int:
    city = world.db.scalars(select(InventoryCity).where(InventoryCity.name == PREFIX)).one()
    row = InventorySite(city_id=city.id, name=name)
    world.db.add(row)
    world.db.commit()
    return row.id


def _own_site(world: World) -> int:
    query = select(InventorySite.id).where(InventorySite.name == "Standort A")
    return int(world.db.scalars(query).all()[-1])


def _switch(world: World, name: str = "SW-1", unit: int = 1, **more: Any) -> tuple[int, list[int]]:
    """Switch im Serverraum mit vier Kupferanschlüssen, SFP 1 und einem Stromanschluss"""
    device = world.device(
        name, "switch", place={"rack_id": world.rooms["Rack"], "unit": unit}, **more
    )
    groups = [
        {"kind": "kupfer", "count": 4},
        {"kind": "lwl", "prefix": "SFP", "count": 1},
        {"kind": "strom", "prefix": "Netzteil", "count": 1},
    ]
    world.send("put", f"/geraete/{device}/anschluesse", {"groups": groups})
    ports = world.send("get", f"/geraete/{device}")["ports"]
    return device, [port["id"] for group in ports for port in group["ports"]]


@pytest.fixture
def net(world: World) -> World:
    world.login(BOTH)
    world.rooms["Rack"] = world.rack()
    return world


def _marks(world: World, device: int) -> list[tuple[int | None, list[int], bool]]:
    detail = world.send("get", f"/geraete/{device}")
    numbers = {row["id"]: row["number"] for row in detail["vlans"]}
    return [
        (numbers.get(port["vlan"]), [numbers[key] for key in port["tagged"]], port["vlan_all"])
        for group in detail["ports"]
        for port in group["ports"]
    ]


def test_names() -> None:
    assert names_text(["1", "2", "3", "SFP 1", "SFP 2", "Mgmt 1"]) == "1-3, SFP 1-2, Mgmt 1"
    assert names_text([]) == ""


@pytest.mark.db
def test_several_ports_at_once(net: World) -> None:
    device, ports = _switch(net)
    work, phones, guests = _vlan(net, 20, "Arbeitsplätze"), _vlan(net, 30), _vlan(net, 40)
    path = f"/geraete/{device}/vlans"
    assert [row["number"] for row in net.send("get", path)] == [20, 30, 40]
    # Was untagged ankommt, steht nicht noch einmal bei tagged
    body = {"port_ids": ports[:3], "untagged": work, "tagged": [phones, work, guests, phones]}
    net.send("put", path, body)
    net.send("put", path, {"port_ids": [ports[4]], "untagged": phones, "everything": True})
    assert _marks(net, device) == [(20, [30, 40], False)] * 3 + [
        (None, [], False),
        (30, [], True),
        (None, [], False),
    ]
    detail = net.send("get", f"/geraete/{device}")
    assert detail["has_vlans"] and detail["vlans"][0]["name"] == "Arbeitsplätze"
    history = net.send("get", f"/geraete/{device}/verlauf")
    assert history[0]["changes"] == [
        {"feld": "VLANs an SFP", "vorher": "", "nachher": "untagged 30, alle VLANs an 1"}
    ]
    assert history[1]["changes"][0]["nachher"] == "untagged 20, tagged 30, 40 an 1-3"
    # Dasselbe noch einmal: kein neuer Eintrag
    net.send("put", path, body)
    assert len(net.send("get", f"/geraete/{device}/verlauf")) == len(history)
    net.db.rollback()
    log = net.db.scalars(
        select(AuditLog).where(AuditLog.action == "rack_geraet.vlans_geaendert")
    ).all()
    assert log[-1].object_id == str(device)
    # Leeren
    net.send("put", path, {"port_ids": ports[:5]})
    assert _marks(net, device) == [(None, [], False)] * 6


@pytest.mark.db
def test_what_does_not_fit(net: World) -> None:
    device, ports = _switch(net)
    path = f"/geraete/{device}/vlans"
    _, other_ports = _switch(net, "SW-2", 3)
    here, there = _vlan(net, 20, site_id=_own_site(net)), _vlan(net, 21, site_id=_site(net))
    assert [row["number"] for row in net.send("get", path)] == [20]
    refused = net.send("put", path, {"port_ids": ports[:1], "tagged": [there]}, 422)["detail"]
    assert "gehört zum Standort Standort B" in refused
    net.send("put", path, {"port_ids": ports[:1], "untagged": 999_999}, 409)
    net.send("put", path, {"port_ids": [ports[0], other_ports[0]], "untagged": here}, 409)
    net.send("put", path, {"port_ids": [ports[5]], "untagged": here}, 422)
    net.send("put", path, {"port_ids": [], "untagged": here}, 422)
    both = {"port_ids": ports[:1], "tagged": [here], "everything": True}
    net.send("put", path, both, 422)
    net.send("get", "/geraete/999999/vlans", code=404)
    assert _marks(net, device) == [(None, [], False)] * 6
    # Nur Switches
    server = net.device("SRV-1")
    port = net.send("get", f"/geraete/{server}")["ports"][0]["ports"][0]["id"]
    refused = net.send("put", f"/geraete/{server}/vlans", {"port_ids": [port]}, 422)["detail"]
    assert "nur bei Switches" in refused
    assert net.send("get", f"/geraete/{server}")["has_vlans"] is False


@pytest.mark.db
def test_rights(net: World) -> None:
    a, b = net.areas()
    net.login(BOTH)
    mine, ports = _switch(net, area_id=a)
    foreign, foreign_ports = _switch(net, "SW-2", 3, area_id=b)
    vlan = _vlan(net, 20, area_id=a)
    for device, port in ((mine, ports[0]), (foreign, foreign_ports[0])):
        net.send("put", f"/geraete/{device}/vlans", {"port_ids": [port], "untagged": vlan})
    body = {"port_ids": [ports[1]], "untagged": vlan}

    # Ohne „Netz“ keine VLANs, auch nicht im Verlauf; pflegen darf die Person das Gerät
    net.login(EDITOR, "rack-a")
    detail = net.send("get", f"/geraete/{mine}")
    assert detail["vlans"] == [] and detail["has_vlans"] is False
    assert {port["vlan"] for group in detail["ports"] for port in group["ports"]} == {None}
    assert "VLANs an" not in str(net.send("get", f"/geraete/{mine}/verlauf"))
    net.send("get", f"/geraete/{mine}/vlans", code=403)
    net.send("put", f"/geraete/{mine}/vlans", body, 403)
    # Nur lesen
    net.login([*READER, *NETZ], "rack-leser")
    assert net.send("get", f"/geraete/{mine}")["has_vlans"] is True
    net.send("put", f"/geraete/{mine}/vlans", body, 403)
    # Pflegen im eigenen Bereich, nicht im fremden
    net.login([*EDITOR, "Netz.Reader"], "rack-a")
    net.send("put", f"/geraete/{mine}/vlans", body)
    net.send(
        "put", f"/geraete/{foreign}/vlans", {"port_ids": foreign_ports[:1], "untagged": None}, 403
    )
    # Das VLAN gehört der Person, das Gerät mit seinen Anschlüssen aber nicht
    net.login([*EDITOR, "Netz.Reader", "Netz.Editor"], "rack-a")
    assert net.send("get", f"{VLANS}/{vlan}")["foreign_ports"] is True
    refused = net.send("delete", f"{VLANS}/{vlan}", code=409)["detail"]
    assert "die du nicht pflegst" in refused
    bulk = {"ids": [vlan], "action": "loeschen"}
    assert net.send("post", f"{VLANS}/bulk/preview", bulk)["affected"] == 0
    # Ohne „Racks & Kabel“: Zahl ja, Namen der Geräte nein
    net.login(NETZ, "rack-netz")
    out = net.send("get", f"{VLANS}/{vlan}")
    assert out["ports"] == 3 and out["can_see_ports"] is False and out["devices"] == []
    net.send("delete", f"{VLANS}/{vlan}", code=409)


@pytest.mark.db
def test_page_of_the_vlan_and_deleting(net: World) -> None:
    device, ports = _switch(net)
    trunk, trunk_ports = _switch(net, "SW-2", 3)
    first, second = _vlan(net, 20), _vlan(net, 30)
    path = f"/geraete/{device}/vlans"
    net.send("put", path, {"port_ids": ports[:3], "untagged": first, "tagged": [second]})
    net.send("put", path, {"port_ids": [ports[4]], "tagged": [first]})
    all_of_it = {"port_ids": [trunk_ports[4]], "everything": True}
    net.send("put", f"/geraete/{trunk}/vlans", all_of_it)
    out = net.send("get", f"{VLANS}/{first}")
    assert out["ports"] == 4 and out["switches"] == 1 and out["foreign_ports"] is False
    entry = {"id": device, "name": "SW-1", "untagged": "1-3", "tagged": "SFP 1", "uplink": ""}
    assert out["devices"] == [entry]
    entry = {"id": trunk, "name": "SW-2", "untagged": "", "tagged": "SFP 1", "uplink": ""}
    assert out["through"] == [entry]
    # An einem anderen Standort läuft es dort nicht durch
    far = _vlan(net, 50, site_id=_site(net))
    assert net.send("get", f"{VLANS}/{far}")["through"] == []

    bulk = {"ids": [first], "action": "loeschen"}
    preview = net.send("post", f"{VLANS}/bulk/preview", bulk)
    assert preview["samples"][0]["before"] == "0 Netze, 4 Anschlüsse"
    assert net.send("delete", f"{VLANS}/{first}") == {"netze": 0, "anschluesse": 4}
    assert _marks(net, device)[:5] == [(None, [30], False)] * 3 + [(None, [], False)] * 2
    changes = net.send("get", f"/geraete/{device}/verlauf")[0]["changes"]
    assert {change["feld"] for change in changes} == {"VLANs an Kupfer (RJ45)", "VLANs an SFP"}
    done = net.send("post", f"{VLANS}/bulk/apply", {"ids": [second], "action": "loeschen"})
    assert done["affected"] == 1
    assert _marks(net, device) == [(None, [], False)] * 6


@pytest.mark.db
def test_moving(net: World) -> None:
    """Weder das VLAN noch das Gerät verliert still seine Einträge"""
    device, ports = _switch(net)
    vlan, there = _vlan(net, 20), _site(net)
    net.send("put", f"/geraete/{device}/vlans", {"port_ids": ports[:1], "untagged": vlan})
    body = {"number": 20, "name": "V20", "site_id": there}
    assert "SW-1" in net.send("put", f"{VLANS}/{vlan}", body, 409)["detail"]
    bulk = {"ids": [vlan], "action": "standort", "value": there}
    assert net.send("post", f"{VLANS}/bulk/preview", bulk)["affected"] == 0
    # Ohne Rack passt jeder Standort; steht das Gerät dann woanders, sagt es die Seite
    net.send("put", f"/geraete/{device}/platz", {"place": None})
    net.send("put", f"{VLANS}/{vlan}", body)
    assert net.send("get", f"/geraete/{device}")["vlans"][0]["elsewhere"] is False
    place = {"rack_id": net.rooms["Rack"], "unit": 1}
    net.send("put", f"/geraete/{device}/platz", {"place": place})
    assert net.send("get", f"/geraete/{device}")["vlans"][0]["elsewhere"] is True
    assert _marks(net, device)[0] == (20, [], False)


@pytest.mark.db
def test_other_kind_or_fewer_ports(net: World) -> None:
    device, ports = _switch(net)
    vlan = _vlan(net, 20)
    path = f"/geraete/{device}/vlans"
    net.send("put", path, {"port_ids": ports[:5], "untagged": vlan, "tagged": []})
    groups = net.send("get", f"/geraete/{device}")["ports"]
    # Anschlüsse fallen weg, einer wird zum Stromanschluss
    keep = [
        {"id": groups[0]["id"], "kind": "kupfer", "count": 2},
        {"id": groups[1]["id"], "kind": "strom", "prefix": "SFP", "count": 1},
    ]
    net.send("put", f"/geraete/{device}/anschluesse", {"groups": keep})
    assert _marks(net, device) == [(20, [], False)] * 2 + [(None, [], False)]
    assert net.send("get", f"{VLANS}/{vlan}")["ports"] == 2
    # Kein Switch mehr
    net.send("put", f"/geraete/{device}", {"name": "SW-1", "kind": "server", "units": 1})
    assert net.send("get", f"{VLANS}/{vlan}")["ports"] == 0
    changes = net.send("get", f"/geraete/{device}/verlauf")[0]["changes"]
    assert {"feld": "VLANs an Kupfer (RJ45)", "vorher": "untagged 20 an 1-2", "nachher": ""} in (
        changes
    )


@pytest.mark.db
def test_same_number_at_the_new_site(net: World) -> None:
    """Gefunden vom unabhängigen Prüfer: Der Tausch ging still verloren"""
    here, there = _own_site(net), _site(net)
    device, ports = _switch(net)
    old, new = _vlan(net, 20, site_id=there), _vlan(net, 20, site_id=here)
    path = f"/geraete/{device}/vlans"
    place = {"rack_id": net.rooms["Rack"], "unit": 1}
    net.send("put", f"/geraete/{device}/platz", {"place": None})
    net.send("put", path, {"port_ids": ports[:1], "untagged": old})
    net.send("put", f"/geraete/{device}/platz", {"place": place})
    net.send("put", path, {"port_ids": ports[:1], "untagged": new})
    detail = net.send("get", f"/geraete/{device}")
    assert [row["id"] for row in detail["vlans"]] == [new]
    change = net.send("get", f"/geraete/{device}/verlauf")[0]["changes"][0]
    assert "Standort B" in change["vorher"] and "Standort A" in change["nachher"]
    # Noch einmal dasselbe ändert nichts
    entries = len(net.send("get", f"/geraete/{device}/verlauf"))
    net.send("put", path, {"port_ids": ports[:1], "untagged": new})
    assert len(net.send("get", f"/geraete/{device}/verlauf")) == entries


@pytest.mark.db
def test_label_like_another_kind(net: World) -> None:
    device, _ = _switch(net)
    groups = [{"kind": "lwl", "count": 1}, {"kind": "kupfer", "prefix": "LWL", "count": 1}]
    net.send("put", f"/geraete/{device}/anschluesse", {"groups": groups})
    detail = net.send("get", f"/geraete/{device}")
    ports = [port["id"] for group in detail["ports"] for port in group["ports"]]
    vlan = _vlan(net, 30)
    for port in ports:
        net.send("put", f"/geraete/{device}/vlans", {"port_ids": [port], "untagged": vlan})
    assert _marks(net, device) == [(30, [], False)] * 2


@pytest.mark.db
def test_vlan_stays_editable_after_a_move(net: World) -> None:
    there = _site(net)
    device, ports = _switch(net)
    vlan = _vlan(net, 20, site_id=there)
    net.send("put", f"/geraete/{device}/platz", {"place": None})
    net.send("put", f"/geraete/{device}/vlans", {"port_ids": ports[:1], "untagged": vlan})
    place = {"rack_id": net.rooms["Rack"], "unit": 1}
    net.send("put", f"/geraete/{device}/platz", {"place": place})
    body = {"number": 20, "name": "Neu", "site_id": there}
    net.send("put", f"{VLANS}/{vlan}", body)
    third = _site(net, "Standort C")
    # Ohne „Racks & Kabel“ steht der Name des Geräts nicht in der Meldung
    net.login(NETZ, oid="nur-netz")
    answer = net.send("put", f"{VLANS}/{vlan}", {**body, "site_id": third}, code=409)
    assert "eines Switches" in answer["detail"] and "SW-1" not in answer["detail"]


@pytest.mark.db
def test_too_many_at_once(net: World, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("werkbank.modules.racks.port_vlans_api.ROWS_MAX", 3)
    device, ports = _switch(net)
    vlans = [_vlan(net, 20), _vlan(net, 30)]
    path = f"/geraete/{device}/vlans"
    net.send("put", path, {"port_ids": ports[:2], "tagged": vlans}, code=422)
    net.send("put", path, {"port_ids": ports[:1], "tagged": vlans})
