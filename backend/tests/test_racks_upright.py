"""Racks & Kabel: senkrechte Steckdosenleisten seitlich im Rack, ohne Höheneinheit."""

import json
from typing import Any

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from tests.test_exchange import ALL, Exchange, ex  # noqa: F401
from tests.test_racks import EDITOR, PREFIX, READER, World, world  # noqa: F401
from tests.test_racks_cables import Net, net  # noqa: F401
from tests.xlsx_util import sheet_rows
from werkbank.modules.doku.export.live import _device, _rack
from werkbank.modules.doku.refs import LiveOut
from werkbank.modules.racks.models import RackDevice
from werkbank.modules.racks.places import (
    in_the_way,
    seat_text,
    sorted_upright,
    top_units,
    used_units,
)

LEFT = {"side": "hinten", "edge": "links"}


def strip(name: str, side: str = "hinten", edge: str = "links") -> RackDevice:
    return RackDevice(name=name, kind="leiste", units=1, side=side, edge=edge, half_depth=False)


def test_no_height_taken() -> None:
    server = RackDevice(name="S", unit=5, units=2, side="vorn", edge="", half_depth=False)
    rows = [strip("PDU-B"), server, strip("PDU-A"), strip("PDU-C", "vorn")]
    assert used_units(rows) == 2 and top_units(rows) == 6
    assert top_units([strip("PDU-A")]) == 0 and used_units([strip("PDU-A")]) == 0
    assert in_the_way(rows, 1, 1, "hinten", False) is None
    assert [row.name for row in sorted_upright(rows)] == ["PDU-A", "PDU-B", "PDU-C"]


def test_seat_text() -> None:
    assert seat_text("A1", 12.5, "vorn", "") == "Rack A1, HE 12,5 vorn"
    assert seat_text("A1", 12, "vorn", "", facing=False) == "Rack A1, HE 12"
    assert (
        seat_text("A1", None, "hinten", "links")
        == "Rack A1, seitlich hinten links (von hinten gesehen)"
    )
    assert seat_text("A1", None, "vorn", "rechts", facing=False).endswith("(von vorn gesehen)")


def room_view(world: World) -> dict[str, Any]:  # noqa: F811
    view = world.send("get", f"/raum/{world.rooms['Server']}")["racks"][0]
    return dict(view)


@pytest.mark.db
def test_mounting(world: World) -> None:  # noqa: F811
    world.login(EDITOR)
    rack = world.rack()
    seat = {"rack_id": rack, **LEFT}
    first = world.device("PDU-1", "leiste", place=seat)
    # Eine Leiste in Höheneinheiten geht wie bisher
    flat = world.device("PDU-9", "leiste", place={"rack_id": rack, "unit": 1})
    view = room_view(world)
    assert [(d["name"], d["unit"]) for d in view["devices"]] == [("PDU-9", 1)]
    assert [(d["name"], d["side"], d["edge"]) for d in view["upright"]] == [
        ("PDU-1", "hinten", "links")
    ]
    assert view["rack"]["used"] == 1 and view["rack"]["devices"] == 2
    place = world.send("get", f"/geraete/{first}")["device"]["place"]
    assert (place["unit"], place["side"], place["edge"]) == (None, "hinten", "links")

    # Entweder Höheneinheit oder seitlich, nie beides, keins oder Unbekanntes
    path = f"/geraete/{first}/platz"
    for wrong in (
        {"rack_id": rack},
        {**seat, "unit": 3},
        {**seat, "edge": "oben"},
        {**seat, "side": "links"},
        {"rack_id": rack, "unit": None, "edge": ""},
    ):
        world.send("put", path, {"place": wrong}, 422)

    # Nur Steckdosenleisten, auch nicht über eine andere Art danach
    server = world.device("SRV-1", place=seat, code=409)
    assert server is None
    body = {"name": "PDU-1", "kind": "server", "units": 1}
    world.send("put", f"/geraete/{first}", body, 409)
    world.send("put", f"/geraete/{first}", {**body, "kind": "leiste", "units": 42})
    world.send("put", f"/geraete/{first}", {**body, "kind": "leiste"})

    # Mehrere nebeneinander, aber nicht beliebig viele; die andere Seite zählt für sich
    for number in (2, 3, 4):
        world.device(f"PDU-{number}", "leiste", place=seat)
    world.device("PDU-5", "leiste", place=seat, code=409)
    world.device("PDU-5", "leiste", place={**seat, "edge": "rechts"})
    world.device("PDU-6", "leiste", place={**seat, "side": "vorn"})
    # Am eigenen Platz stört sie sich nicht selbst
    world.send("put", path, {"place": seat})

    # Umsetzen: erst seitlich, dann in Höheneinheiten, und zurück nur von dort aus
    unit = {"rack_id": rack, "unit": 10, "side": "vorn"}
    world.send("put", path, {"place": unit, "before": unit}, 409)
    world.send("put", path, {"place": unit, "before": seat})
    world.send("put", path, {"place": seat, "before": unit})
    changes = [c for e in world.send("get", f"/geraete/{first}/verlauf") for c in e["changes"]]
    assert (
        "Rack A1, seitlich hinten links (von hinten gesehen)"
        in next(c for c in changes if c["feld"] == "Platz")["nachher"]
    )

    # Das Rack lässt sich bis auf das höchste Gerät verkleinern, die Leisten zählen nicht
    shrink = {"room_id": world.rooms["Server"], "name": "A1", "units": 1}
    world.send("put", f"/rack/{rack}", shrink)
    world.send("delete", f"/rack/{rack}", None, 409)

    header, *rows = sheet_rows(world.send("post", "/geraete/export", {"ids": [first, flat]}))
    assert header.index("Seitlich") == header.index("Seite") + 1
    # Leere Zellen fehlen beim Einlesen
    assert [("hinten" in row, "links" in row) for row in rows] == [(True, True), (False, False)]

    hits = world.send("get", "/geraete")["devices"]
    assert next(d for d in hits if d["id"] == first)["place"]["edge"] == "links"
    # Ausbauen, einzeln und mehrere
    world.send("put", path, {"place": None})
    chosen = {"ids": [d["id"] for d in hits], "action": "ausbauen"}
    world.send("post", "/geraete/bulk/apply", chosen)
    world.db.expire_all()
    assert {(d.rack_id, d.unit, d.edge) for d in world.db.query(RackDevice)} == {(None, None, "")}
    world.send("delete", f"/rack/{rack}")


@pytest.mark.db
def test_only_own_devices(world: World) -> None:  # noqa: F811
    own, other = world.areas()
    world.login(["Racks.Reader", "Racks.Editor", "Racks.Admin"])
    rack = world.rack(area_id=own)
    foreign = world.device("PDU-B", "leiste", area_id=other)
    mine = world.device("PDU-A", "leiste", area_id=own)
    place = {"place": {"rack_id": rack, **LEFT}}
    world.login(READER, "rack-a")
    world.send("put", f"/geraete/{foreign}/platz", place, 403)
    world.send("put", f"/geraete/{mine}/platz", place)
    world.login(READER, "rack-leser")
    world.send("put", f"/geraete/{mine}/platz", {"place": None}, 403)
    assert not room_view(world)["upright"][0]["can_edit"]


@pytest.mark.db
@pytest.mark.parametrize("value", ["unit = NULL", "unit = 3, edge = 'links'", "edge = 'oben'"])
def test_database_refuses(world: World, value: str) -> None:  # noqa: F811
    world.login(EDITOR)
    world.device("SRV-1", place={"rack_id": world.rack(), "unit": 3})
    with pytest.raises(IntegrityError):
        world.db.execute(text(f"UPDATE rack_devices SET {value}"))  # noqa: S608
    world.db.rollback()


def power(net: Net, device: int, *groups: tuple[str, int]) -> None:  # noqa: F811
    body = [{"kind": "strom", "prefix": prefix, "count": count} for prefix, count in groups]
    net.send("put", f"/geraete/{device}/anschluesse", {"groups": body})


@pytest.mark.db
def test_power_from_ups_to_server(net: Net) -> None:  # noqa: F811
    """USV → senkrechte Leiste → Server: beide Kabel stecken und stehen in der Raumansicht"""
    rack = net.racks[0]
    model = {"name": f"{PREFIX} USV", "kind": "usv", "units": 2, "ports": []}
    seat = {"rack_id": rack, "unit": 3}
    ups = net.send("post", "/geraete", {"name": "USV-1", "new_model": model, "place": seat})["id"]
    pdu = net.device("PDU-1", "leiste", place={"rack_id": rack, **LEFT})
    power(net, ups, ("Ausgang", 8))
    power(net, pdu, ("Eingang", 1), ("Dose", 24))
    power(net, net.srv, ("Netzteil", 2))
    net.plug(net.pid(ups, "Ausgang 1"), net.pid(pdu, "Eingang 1"))
    net.plug(net.pid(pdu, "Dose 5"), net.pid(net.srv, "Netzteil 1"))
    way = net.way(net.pid(net.srv, "Netzteil 1"))
    assert [stop["device"] for stop in way["stops"]] == ["SRV-1", "PDU-1"]
    assert way["stops"][1]["place"] == "Rack A1, seitlich hinten links (von hinten gesehen)"
    wiring = net.send("get", f"/raum/{net.rooms['Server']}/kabel")
    assert len(wiring["cables"]) == 2
    # Beim Umsetzen im selben Raum bleiben die Kabel, beim Ausbauen nicht
    path = f"/geraete/{pdu}/platz"
    net.send("put", path, {"place": {"rack_id": rack, "side": "vorn", "edge": "rechts"}})
    assert net.port(pdu, "Dose 5")["connected"]
    net.send("put", path, {"place": None})
    assert not net.port(pdu, "Dose 5")["connected"]


@pytest.mark.db
def test_csv(ex: Exchange) -> None:  # noqa: F811
    ex.login(ALL)
    models = "Modell;Art;Höhe (HE);Anschlüsse\nRACKTEST Leiste;Steckdosenleiste;1;24 Strom\n"
    racks = "Rack;Raum;Höhe (HE)\nA1;Server;42\n"
    rows = (
        "Gerät;Modell;Rack;Unterste HE;Seite;Seitlich\n"
        "PDU-1;RACKTEST Leiste;A1;;hinten;links\n"
        "PDU-2;RACKTEST Leiste;A1;3;vorn;\n"
    )
    result = ex.apply(models, racks, rows)
    assert [row["status"] for row in result["rows"]] == ["neu"] * 4, result["rows"]
    # Der Export lässt sich unverändert wieder einlesen
    assert ex.preview(ex.export("geraete"))["rows"] == []
    assert any(";;hinten;links;" in line for line in ex.lines("geraete"))
    # Was neu dasteht, ersetzt das andere
    ex.apply("Gerät;Unterste HE;Seitlich\nPDU-1;7;\nPDU-2;;rechts\n")
    ex.db.expire_all()
    found = {d.name: (d.unit, d.side, d.edge) for d in ex.db.query(RackDevice)}
    assert found == {"PDU-1": (7, "hinten", ""), "PDU-2": (None, "vorn", "rechts")}
    both = ex.preview("Gerät;Unterste HE;Seitlich\nPDU-1;7;links\n")["rows"][0]
    assert both["status"] == "fehler" and "nicht zugleich" in both["reason"]
    none = ex.preview("Gerät;Modell;Rack\nPDU-3;RACKTEST Leiste;A1\n")["rows"][0]
    assert none["status"] == "fehler" and "Höheneinheit" in none["reason"]
    # Ausbauen über das leere Rack
    ex.apply("Gerät;Rack\nPDU-2;\n")
    ex.db.expire_all()
    assert ex.db.query(RackDevice).filter_by(name="PDU-2").one().edge == ""


@pytest.mark.db
def test_csv_changes_kind_and_place_in_one_row(ex: Exchange) -> None:  # noqa: F811
    ex.login(ALL)
    ex.apply(
        "Modell;Art;Höhe (HE);Anschlüsse\nRACKTEST Leiste;Steckdosenleiste;1;24 Strom\n"
        "RACKTEST Server;Server;3;2 Strom\n",
        "Rack;Raum;Höhe (HE)\nA1;Server;42\n",
        "Gerät;Modell;Rack;Unterste HE;Seite;Seitlich\n"
        "G-1;RACKTEST Leiste;A1;;hinten;links\nG-2;RACKTEST Server;A1;12;vorn;\n",
    )
    result = ex.apply(
        "Gerät;Art;Höhe (HE);Unterste HE;Seite;Seitlich\n"
        "G-1;Server;2;20;vorn;\nG-2;Steckdosenleiste;4;;vorn;links\n"
    )
    assert [row["status"] for row in result["rows"]] == ["geaendert"] * 2, result["rows"]
    ex.db.expire_all()
    found = {d.name: (d.kind, d.units, d.unit, d.edge) for d in ex.db.query(RackDevice)}
    assert found == {"G-1": ("server", 2, 20, ""), "G-2": ("leiste", 4, None, "links")}


def test_export_of_live_blocks() -> None:
    strips = [{"name": "PDU-1", "kind_text": "Steckdosenleiste", "side": "hinten", "edge": "links"}]
    data = LiveOut("rack", True, rack={"devices": [], "upright": strips})
    assert _rack(data)[1] == [
        ["seitlich", "PDU-1", "Steckdosenleiste", "hinten links (von hinten gesehen)"]
    ]
    place = {"path": "UG", "room": "Server", "rack": "A1", "unit": None, "units": 1, **LEFT}
    empty = {"address": "", "stack": None, "model": "", "firmware": "", "maintenance_until": None}
    card = LiveOut("geraet", True, device={"place": place, "responsible": "", **empty})
    assert "A1, seitlich hinten links (von hinten gesehen)" in json.dumps(
        _device(card), ensure_ascii=False
    )
