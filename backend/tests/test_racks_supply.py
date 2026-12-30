"""Racks & Kabel: Stromweg vom Gerät über Steckdosenleisten bis zur USV."""

import json
from time import perf_counter
from typing import Any, get_args

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from tests.test_exchange import ALL, Exchange, ex  # noqa: F401
from tests.test_racks import PREFIX, READER
from tests.test_racks_cables import Net as World
from tests.test_racks_cables import net  # noqa: F401
from werkbank.modules.exchange.netbox import Source, _flows, _plug, _plugs, _ports
from werkbank.modules.exchange.racks import groups_text, parse_groups
from werkbank.modules.exchange.tables import RowError
from werkbank.modules.exchange.templates import template_texts
from werkbank.modules.racks.models import RackPortGroup
from werkbank.modules.racks.ports import plug_text
from werkbank.modules.racks.supply import (
    MAX_ROUTES,
    PLUG_KINDS,
    Net,
    Plug,
    Port,
    safety,
    worst,
)

# --- Rechnen ohne Datenbank -------------------------------------------------------------------

KINDS = {"U": "usv", "L": "leiste", "S": "server"}


def wired(*cables: str, free: str = "") -> Net:
    """„S1<L1:e“: Kabel zwischen S1 und L1; der Zusatz (e, a) sagt, was der Anschluss davor ist"""
    ports: list[Port] = []

    def add(end: str, cable: int | None) -> None:
        name, _, flow = end.partition(":")
        full = {"": "", "e": "eingang", "a": "ausgang"}[flow]
        ports.append(Port(len(ports) + 1, number(name), KINDS[name[0]], full, cable))

    for no, cable in enumerate(cables, start=1):
        for end in cable.split("-"):
            add(end, no)
    for end in free.split():
        add(end, None)
    return Net(ports)


def number(name: str) -> int:
    return "ULS".index(name[0]) * 100 + int(name[1:])


def ends(found: Net, cable: int = 1) -> list[tuple[int, str]]:
    return [(len(route.ports), route.end) for route in found.routes(cable)]


def test_way_over_strips() -> None:
    found = wired("S1-L1", "L1:e-L2", "U1-L2:e")
    [route] = found.routes(1)
    assert (route.ports, route.end) == ([1, 2, 3, 4, 6, 5], "usv")
    # Vom Kabel zwischen USV und Leiste aus beginnt der Weg an der Leiste
    assert ends(found, 3) == [(2, "usv")]
    assert found.below(number("U1"))[0] == {number("S1"): {number("L1")}}


def test_nothing_guessed() -> None:
    # Weder Leiste noch USV sagen, was der Eingang ist
    found = wired("S1-L1", "U1-L1")
    assert ends(found) == [(2, "unklar")]
    assert found.routes(2) == [] and found.unclear == {number("U1"), number("L1")}
    # Eine der beiden Angaben genügt
    assert ends(wired("S1-L1", "U1:a-L1")) == [(4, "usv")]
    assert ends(wired("S1-L1", "U1-L1:e")) == [(4, "usv")]
    # Zweimal Ausgang oder zweimal Eingang passt nicht zusammen
    for cable in ("U1:a-L1:a", "U1:e-L1:e", "S1-S2", "S1-L1:e"):
        assert wired(cable).routes(1) == []


def test_where_it_ends() -> None:
    assert ends(wired("S1-L1", free="L1:e")) == [(2, "offen")]
    assert ends(wired("S1-L1")) == [(2, "unklar")]
    # Zwei Leisten, die sich gegenseitig versorgen
    assert ends(wired("S1-L1", "L1:e-L2:a", "L2:e-L1:a")) == [(6, "kreis")]
    # Eine Leiste an sich selbst
    assert ends(wired("S1-L1", "L1:e-L1:a")) == [(4, "kreis")]
    long = [f"L{no}:e-L{no + 1}:a" for no in range(1, 20)]
    assert ends(wired("S1-L1", *long))[0][1] == "mehr"


def state(found: Net, device: str, ups: str) -> str:
    return safety(found.inputs(number(device), found.reach()), number(ups))


def below(found: Net, device: str) -> dict[int, set[int]]:
    return found.below(number(device))[0]


def test_many_ways_stay_small() -> None:
    """Jede Leiste hängt zweimal an der nächsten: 2 hoch 8 Wege, gezeigt wird ein Teil"""
    cables = [f"L{no}:e-L{no + 1}:a" for no in range(1, 9) for _ in range(2)]
    found = wired("S1-L1", *cables, "L9:e-U1:a")
    assert len(found.routes(1)) == MAX_ROUTES
    assert found.reach()[number("L1")].ups == {number("U1")}


def test_a_full_room_is_fast() -> None:
    chain = [f"L{no}:e-L{no + 1}:a" for no in range(1, 90) for _ in range(20)]
    servers = [f"S{no % 99}-L{no % 90 + 1}:a" for no in range(5000)]
    found = wired(*chain, *servers, "L90:e-U1:a")
    start = perf_counter()
    reach = found.reach()
    loads, _ = found.below(number("U1"))
    assert all(found.inputs(one, reach) for one in loads) and len(loads) == 99
    assert perf_counter() - start < 2


def test_loads() -> None:
    cables = ["U1:a-L1:e", "L1-S1", "U2:a-S1", "L1-S2", "U1:a-S3", "L2-S3", "U1:a-U2:e", "U2-S4"]
    found = wired(*cables, free="S2")
    strip = number("L1")
    # Eine USV an der USV: Was dort hängt, gehört zu ihr
    assert below(found, "U1") == {
        number("S1"): {strip},
        number("S2"): {strip},
        number("S3"): set(),
        number("U2"): set(),
    }
    assert set(below(found, "L1")) == {number("S1"), number("S2")}
    assert state(found, "S1", "U1") == state(found, "S1", "U2") == "sicher"
    assert state(found, "S2", "U1") == "nur" and found.free_inputs(number("S2")) == 1
    # S3 hängt außerdem an einer Leiste, von der niemand weiß, woher sie Strom hat
    assert state(found, "S3", "U1") == "offen"


def test_no_false_safety() -> None:
    """Ein Gerät gilt nur als doppelt versorgt, wenn ein eigener Anschluss an der anderen hängt"""
    # Ein Netzteil an einer Leiste mit zwei Eingängen
    split = wired("U1:a-L1:e", "U2:a-L1:e", "S1-L1")
    assert state(split, "S1", "U1") == state(split, "S1", "U2") == "geteilt"
    assert worst(split.inputs(number("S1"), split.reach())) == "geteilt"
    # Dazu eins direkt an der dritten: Fällt eine von ihnen aus, trägt der andere Anschluss
    more = wired("U1:a-L1:e", "U2:a-L1:e", "S1-L1", "S1-U3")
    assert state(more, "S1", "U1") == "sicher"
    assert state(more, "S1", "U3") == "sicher"
    # Das zweite Netzteil an einer Leiste ohne Kabel am Eingang oder ohne Angabe
    for second in ("S1-L2", "L2-S1"):
        assert state(wired("S1-U1", second, free="L2:e"), "S1", "U1") == "offen"
    assert state(wired("S1-U1", "S1-L1", "L1-U1"), "S1", "U1") == "offen"
    # Zwei Netzteile an zwei Leisten derselben USV
    twice = wired("S1-L1", "S1-L2", "L1:e-U1:a", "L2:e-U1:a")
    assert state(twice, "S1", "U1") == "nur"
    # Im Kreis ohne USV
    ring = wired("L1:e-L2:a", "L2:e-L1:a", "S1-L1")
    assert worst(ring.inputs(number("S1"), ring.reach())) == ""
    assert ring.inputs(number("S1"), ring.reach())[0].open


def test_missing_direction_further_down() -> None:
    found = wired("U1:a-L1:e", "L1-L2", "S1-L2")
    _, passed = found.below(number("U1"))
    assert below(found, "U1") == {} and found.missing(passed) == {number("L1")}
    assert found.missing(found.above(number("S1"))) == {number("L2")}
    # Alles an der Leiste ist als Eingang eingetragen
    wrong = wired("U1:a-L1:e", "L1:e-S1")
    assert wrong.missing(wrong.below(number("U1"))[1]) == {number("L1")}


# --- Über die Schnittstelle -------------------------------------------------------------------


def power(world: World, device: int, *groups: tuple[str, int, str | None]) -> None:
    body = [
        {"kind": "strom", "prefix": prefix, "count": count, "flow": flow}
        for prefix, count, flow in groups
    ]
    world.send("put", f"/geraete/{device}/anschluesse", {"groups": body})


def ups_of(world: World, name: str, unit: int) -> int:
    models = world.send("get", "/modelle")["models"]
    known = next((row["id"] for row in models if row["name"] == f"{PREFIX} USV"), None)
    model = {"name": f"{PREFIX} USV", "kind": "usv", "units": 2, "ports": []}
    body: dict[str, Any] = {"model_id": known} if known else {"new_model": model}
    place = {"rack_id": world.racks[0], "unit": unit}
    device = int(world.send("post", "/geraete", {"name": name, **body, "place": place})["id"])
    power(world, device, ("Ausgang", 8, "ausgang"))
    return device


@pytest.mark.db
def test_from_server_to_ups(net: World) -> None:  # noqa: F811
    rack = net.racks[0]
    one, two = ups_of(net, "USV-1", 3), ups_of(net, "USV-2", 6)
    pdu = net.device("PDU-1", "leiste", place={"rack_id": rack, "side": "hinten", "edge": "links"})
    power(net, pdu, ("Eingang", 1, None), ("Dose", 24, None))
    power(net, net.srv, ("Netzteil", 2, None))
    net.plug(net.pid(pdu, "Dose 5"), net.pid(net.srv, "Netzteil 1"), "K-7")
    psu = net.pid(net.srv, "Netzteil 1")

    # Ohne Angabe: nicht geraten, sondern gesagt
    way = net.way(psu)["supply"]
    assert [route["end"] for route in way["routes"]] == ["unklar"]
    assert net.send("get", f"/geraete/{pdu}/strom")["unclear"][0]["name"] == "PDU-1"
    groups = net.send("get", f"/geraete/{pdu}")["ports"]
    body = [
        {**{key: group[key] for key in ("id", "kind", "prefix")}, "count": len(group["ports"])}
        for group in groups
    ]
    path = f"/geraete/{pdu}/anschluesse"
    net.send("put", path, {"groups": [{**body[0], "flow": "eingang"}, body[1]]})
    assert [route["end"] for route in net.way(psu)["supply"]["routes"]] == ["offen"]
    # Ohne `flow` (vor dem Update geöffnete Seite) bleibt die Angabe
    net.send("put", path, {"groups": body})
    assert net.send("get", f"/geraete/{pdu}")["ports"][0]["flow"] == "eingang"
    changes = net.send("get", f"/geraete/{pdu}/verlauf")[0]["changes"]
    assert any("Strom (Eingang) [Eingang]" in change["nachher"] for change in changes)

    net.plug(net.pid(one, "Ausgang 1"), net.pid(pdu, "Eingang 1"), "K-1")
    [route] = net.way(psu)["supply"]["routes"]
    assert route["end"] == "usv"
    assert [f"{stop['device']}, {stop['port']}" for stop in route["stops"]] == [
        "SRV-1, Netzteil 1",
        "PDU-1, Dose 5",
        "PDU-1, Eingang 1",
        "USV-1, Ausgang 1",
    ]
    vias = [stop["via"] and stop["via"]["name"] for stop in route["stops"]]
    assert vias == [None, "K-7", None, "K-1"]

    # Nur eine USV, ein Netzteil frei; dann auch an der zweiten
    [load] = net.send("get", f"/geraete/{one}/strom")["loads"]
    assert (load["name"], load["via"], load["ups"]) == ("SRV-1", ["PDU-1"], ["USV-1"])
    assert (load["free_inputs"], load["safety"]) == (1, "nur")
    net.plug(net.pid(two, "Ausgang 1"), net.pid(net.srv, "Netzteil 2"))
    [load] = net.send("get", f"/geraete/{one}/strom")["loads"]
    assert load["ups"] == ["USV-1", "USV-2"] and load["free_inputs"] == 0
    assert load["safety"] == "sicher"
    own = net.send("get", f"/geraete/{net.srv}/strom")
    assert own["ups"] == ["USV-1", "USV-2"] and own["loads"] == [] and own["fed"]

    # Lesen genügt, ohne Recht geht nichts; Unbekanntes gibt es nicht
    net.login(READER)
    assert net.send("get", f"/geraete/{one}/strom")["loads"]
    net.send("get", "/geraete/999999/strom", code=404)
    net.login(["Tickets.Nutzer"])
    net.send("get", f"/geraete/{one}/strom", code=403)


@pytest.mark.db
def test_flow_only_for_power(net: World) -> None:  # noqa: F811
    path = f"/geraete/{net.srv}/anschluesse"
    wrong = {"kind": "kupfer", "count": 2, "flow": "eingang"}
    net.send("put", path, {"groups": [wrong]}, 422)
    net.send("put", path, {"groups": [{**wrong, "kind": "strom", "flow": "beides"}]}, 422)
    net.send("put", path, {"groups": [{**wrong, "kind": "strom"}]})
    [group] = net.send("get", f"/geraete/{net.srv}")["ports"]
    # Wird es ein anderer Anschluss, fällt die Angabe weg
    net.send("put", path, {"groups": [{"id": group["id"], "kind": "kupfer", "count": 2}]})
    assert net.send("get", f"/geraete/{net.srv}")["ports"][0]["flow"] == ""
    with pytest.raises(IntegrityError):
        net.db.execute(text("UPDATE rack_port_groups SET flow = 'eingang'"))
    net.db.rollback()
    # Ohne Strom und ohne Platz bleibt es leer
    empty = net.send("get", f"/geraete/{net.srv}/strom")
    assert not empty["fed"] and not empty["unclear"] and empty["loads"] == []


@pytest.mark.db
def test_plug_sets_the_direction(net: World) -> None:  # noqa: F811
    path = f"/geraete/{net.srv}/anschluesse"

    def put(code: int = 200, **more: Any) -> dict[str, Any]:
        net.send("put", path, {"groups": [{"kind": "strom", "count": 2, **more}]}, code)
        return dict(net.send("get", f"/geraete/{net.srv}")["ports"][0])

    group = put(plug="C14", prefix="Netzteil")
    assert (group["plug"], group["flow"]) == ("C14", "eingang")
    changes = net.send("get", f"/geraete/{net.srv}/verlauf")[0]["changes"]
    assert any("Strom (Netzteil) [C14]" in change["nachher"] for change in changes)
    assert {"feld": "Steckerform an Netzteil", "vorher": "", "nachher": "C14"} in changes
    put(422, plug="C13", flow="eingang")
    put(422, plug="C13", kind="kupfer")
    put(422, plug="C15")
    # Ohne `plug` (vor dem Update geöffnete Seite) bleibt sie, solange die Richtung passt
    same = {"id": group["id"], "prefix": "Netzteil"}
    assert put(**same)["plug"] == put(**same, flow="eingang")["plug"] == "C14"
    turned = put(**same, flow="ausgang")
    assert (turned["plug"], turned["flow"]) == ("", "ausgang")
    assert put(**same, plug="C20")["flow"] == "eingang"
    assert put(**same, kind="kupfer")["plug"] == ""
    with pytest.raises(IntegrityError):
        net.db.execute(text("UPDATE rack_port_groups SET kind='strom', plug='C13', flow='eingang'"))
    net.db.rollback()


def test_model_keeps_the_plug_for_older_pages(net: World) -> None:  # noqa: F811
    net.login(["Racks.Admin", "Racks.Reader"])
    body = {"name": f"{PREFIX} PDU", "kind": "leiste", "units": 1}
    group = {"kind": "strom", "prefix": "Dose", "count": 2}
    model = net.send("post", "/modelle", {**body, "ports": [{**group, "plug": "C13"}]})["id"]

    def put(**more: Any) -> Any:
        net.send("put", f"/modelle/{model}", {**body, "ports": [{**group, **more}]})
        models = net.send("get", "/modelle")["models"]
        return next(entry for entry in models if entry["id"] == model)["ports"][0]["plug"]

    # Ohne `plug` bleibt sie, solange die Richtung gleich ist; leer nimmt sie weg
    assert put(flow="ausgang") == "C13"
    assert not put(flow="ausgang", plug="")
    assert put(plug="C13") == "C13"
    assert not put(flow="eingang")


# --- Import -----------------------------------------------------------------------------------


def test_model_text() -> None:
    line = "1 Strom (Eingang) [hinten / Eingang]; 24 Strom (Dose) [hinten / Ausgang]"
    groups = parse_groups(line)
    assert [group.flow for group in groups] == ["eingang", "ausgang"]
    assert groups_text([group.model_dump() for group in groups]) == line
    with pytest.raises(RowError, match="zugleich"):
        parse_groups("1 Strom [Eingang / Ausgang]")
    plugs = "8 Strom (Dose) [hinten / 2 Reihen / C13]; 1 Strom [C20]"
    groups = parse_groups(plugs.replace("C13", "c13 / Ausgang"))
    assert [(group.plug, group.flow) for group in groups] == [
        ("C13", "ausgang"),
        ("C20", "eingang"),
    ]
    assert groups_text([group.model_dump() for group in groups]) == plugs
    with pytest.raises(RowError, match="nur eine Steckerform"):
        parse_groups("1 Strom [C13 / C19]")


@pytest.mark.db
def test_csv(ex: Exchange) -> None:  # noqa: F811
    ex.login(ALL)
    ex.apply(
        "Modell;Art;Höhe (HE);Anschlüsse\nRACKTEST PDU;Steckdosenleiste;1;1 Strom (Ein)\n",
        "Rack;Raum;Höhe (HE)\nA1;Server;42\n",
        "Gerät;Modell;Rack;Unterste HE;Seite\nPDU-1;RACKTEST PDU;A1;3;vorn\n",
    )
    head = "Gerät;Anschluss;Art;Stromrichtung\n"
    ex.apply(f"{head}PDU-1;Ein 1;Strom;Eingang\nPDU-1;Dose 1;Strom;Ausgang\nPDU-1;Dose 2;Strom;\n")
    device = next(d for d in ex.send("get", "/geraete")["devices"] if d["name"] == "PDU-1")
    ports = ex.send("get", f"/geraete/{device['id']}")["ports"]
    assert [(g["prefix"], g["flow"], len(g["ports"])) for g in ports] == [
        ("Ein", "eingang", 1),
        ("Dose", "ausgang", 2),
    ]
    # Leer lässt die Angabe stehen, und der Export passt unverändert
    assert ex.preview(f"{head}PDU-1;Ein 1;Strom;\n")["rows"] == []
    assert ex.preview(ex.export("anschluesse"))["rows"] == []
    for wrong, reason in (
        ("PDU-1;Neu 1;Kupfer;Eingang\n", "nur an Stromanschlüssen"),
        ("PDU-1;Ein 1;Strom;beides\n", "Möglich: Eingang, Ausgang"),
    ):
        row = ex.preview(head + wrong)["rows"][0]
        assert row["status"] == "fehler" and reason in row["reason"]
    # In einer Gruppe geht nur eins von beiden
    mixed = ex.preview(f"{head}PDU-1;Neu 1;Strom;Eingang\nPDU-1;Neu 2;Strom;Ausgang\n")
    assert "Eingang und Ausgang zugleich" in json.dumps(mixed, ensure_ascii=False)
    # Eine vorhandene Angabe dreht sich nur, wenn die Datei es für alle sagt
    one = ex.preview(f"{head}PDU-1;Dose 1;;Eingang\nPDU-1;Dose 2;;Ausgang\n")["rows"][0]
    assert one["status"] == "fehler" and "auch bei Dose 2" in one["reason"]
    both = f"{head}PDU-1;Dose 1;;Eingang\nPDU-1;Dose 2;;Eingang\n"
    assert [row["status"] for row in ex.apply(both)["rows"]] == ["geaendert"] * 2


def test_every_plug_has_a_kind_and_a_place_in_the_database() -> None:
    assert set(get_args(Plug)) == {"", *PLUG_KINDS}
    rules = [str(getattr(rule, "sqltext", "")) for rule in RackPortGroup.__table__.constraints]  # type: ignore[attr-defined]
    assert any(all(f"'{plug}'" in rule for plug in PLUG_KINDS) for rule in rules)


def test_plug_in_the_name_is_not_repeated() -> None:
    assert plug_text("SFP+", "", "SFP") == plug_text("Dose C13", "ausgang", "C13") == ""
    # „SFP“ steckt zwar in „QSFP“, heißt aber etwas anderes
    assert plug_text("QSFP", "", "SFP") == "SFP"
    assert plug_text("Uplink", "", "LC") == "LC"
    assert plug_text("Dose", "ausgang", "") == "Ausgang"


@pytest.mark.db
def test_fiber_forms(net: World) -> None:  # noqa: F811
    path = f"/geraete/{net.srv}/anschluesse"

    def put(code: int = 200, **more: Any) -> dict[str, Any]:
        net.send("put", path, {"groups": [{"kind": "lwl", "count": 2, **more}]}, code)
        return dict(net.send("get", f"/geraete/{net.srv}")["ports"][0])

    group = put(plug="SFP", prefix="Uplink")
    assert (group["plug"], group["flow"]) == ("SFP", "")
    changes = net.send("get", f"/geraete/{net.srv}/verlauf")[0]["changes"]
    assert any("LWL (Uplink) [SFP]" in change["nachher"] for change in changes)
    for plug in ("QSFP", "LC", "SC", "ST", "E2000", "MPO"):
        assert put(id=group["id"], prefix="Uplink", plug=plug)["plug"] == plug
    put(422, plug="C13")
    put(422, plug="LC", kind="kupfer")
    put(422, plug="LC", kind="strom")
    put(422, plug="LC", flow="ausgang")
    # Ohne `plug` bleibt die Form, mit einer anderen Art passt sie nicht mehr
    same = {"id": group["id"], "prefix": "Uplink"}
    assert put(**same)["plug"] == "MPO"
    assert put(**same, plug="")["plug"] == ""
    assert put(**same, plug="LC")["plug"] == "LC"
    power = put(**same, kind="strom")
    assert (power["plug"], power["flow"]) == ("", "")
    for kind, plug in (("lwl", "C13"), ("kupfer", "LC")):
        with pytest.raises(IntegrityError):
            net.db.execute(
                text("UPDATE rack_port_groups SET kind = :kind, plug = :plug"),
                {"kind": kind, "plug": plug},
            )
        net.db.rollback()


@pytest.mark.db
def test_model_keeps_the_fiber_form_for_older_pages(net: World) -> None:  # noqa: F811
    net.login(["Racks.Admin", "Racks.Reader"])
    body = {"name": f"{PREFIX} SW", "kind": "switch", "units": 1}
    group = {"kind": "lwl", "prefix": "Uplink", "count": 4}
    model = net.send("post", "/modelle", {**body, "ports": [{**group, "plug": "SFP"}]})["id"]

    def put(**more: Any) -> Any:
        net.send("put", f"/modelle/{model}", {**body, "ports": [{**group, **more}]})
        models = net.send("get", "/modelle")["models"]
        return next(entry for entry in models if entry["id"] == model)["ports"][0]["plug"]

    assert put() == put(flow="") == "SFP"
    assert not put(kind="kupfer")


@pytest.mark.db
def test_csv_with_fiber_forms(ex: Exchange) -> None:  # noqa: F811
    ex.login(ALL)
    ex.apply(
        "Modell;Art;Höhe (HE);Anschlüsse\nRACKTEST SW;Switch;1;4 LWL (Uplink) [sfp]\n",
        "Rack;Raum;Höhe (HE)\nA1;Server;42\n",
        "Gerät;Modell;Rack;Unterste HE;Seite\nSW-1;RACKTEST SW;A1;3;vorn\n",
    )
    head = "Gerät;Anschluss;Art;Stromrichtung;Steckerform\n"
    ex.apply(f"{head}SW-1;Feld 1;LWL;;lc\nSW-1;Feld 2;LWL;;\n")
    device = next(d for d in ex.send("get", "/geraete")["devices"] if d["name"] == "SW-1")
    ports = ex.send("get", f"/geraete/{device['id']}")["ports"]
    assert [(g["prefix"], g["flow"], g["plug"]) for g in ports] == [
        ("Uplink", "", "SFP"),
        ("Feld", "", "LC"),
    ]
    assert ex.preview(ex.export("anschluesse"))["rows"] == []
    assert ex.preview(ex.export("modelle"))["rows"] == []
    for wrong, reason in (
        ("SW-1;Neu 1;Kupfer;;LC\n", "nur an LWL-Anschlüssen"),
        ("SW-1;Neu 1;LWL;;C13\n", "nur an Stromanschlüssen"),
        ("SW-1;Neu 1;LWL;Eingang;\n", "nur an Stromanschlüssen"),
        ("SW-1;Neu 1;LWL;Eingang;LC\n", "nur an Stromanschlüssen"),
        ("SW-1;Neu 1;;Eingang;LC\n", "nur an Stromanschlüssen"),
        ("SW-1;Feld 1;;;SC\n", "auch bei Feld 2"),
    ):
        answer = ex.preview(head + wrong)
        assert reason in json.dumps(answer, ensure_ascii=False), wrong


def test_netbox_fiber_forms() -> None:
    for kind, name, plug in (
        ("interfaces", "10gbase-x-sfpp", "SFP"),
        ("interfaces", "SFP28 (25GE)", "SFP"),
        ("interfaces", "100gbase-x-qsfp28", "QSFP"),
        ("interfaces", "QSFP-DD (400GE)", "QSFP"),
        ("interfaces", "800gbase-x-osfp", ""),
        ("interfaces", "1000base-t", ""),
        ("front", "lc-upc", "LC"),
        ("front", "LC/APC", "LC"),
        ("front", "SC", "SC"),
        ("front", "ST", "ST"),
        ("front", "MPO", "MPO"),
        ("front", "lsh-apc", "E2000"),
        ("front", "8p8c", ""),
        ("front", "splice", ""),
        ("console", "sfp", ""),
    ):
        assert _plug(kind, name) == plug, name
    rows = [
        {"device": "SW", "name": "Te1", "type": "10gbase-x-sfpp"},
        {"device": "SW", "name": "Te2", "type": "SFP+ (10GE)"},
        {"device": "SW", "name": "Mix1", "type": "10gbase-x-sfpp"},
        {"device": "SW", "name": "Mix2", "type": "40gbase-x-qsfpp"},
        {"device": "SW", "name": "Vlan1", "type": "virtual"},
    ]
    source = Source(name="i", kind="interfaces", columns=set(), rows=list(enumerate(rows)))
    found = _plugs([source], _ports([source]))
    assert found["sw", "Te"] == "SFP"
    assert ("sw", "Mix") not in found
    texts, _ = template_texts({"interfaces": rows})
    assert texts["SW"] == "2 LWL (Te) [SFP]; 2 LWL (Mix)"


@pytest.mark.db
def test_csv_with_plugs(ex: Exchange) -> None:  # noqa: F811
    ex.login(ALL)
    ex.apply(
        "Modell;Art;Höhe (HE);Anschlüsse\nRACKTEST PDU;Steckdosenleiste;1;1 Strom (Ein) [C20]\n",
        "Rack;Raum;Höhe (HE)\nA1;Server;42\n",
        "Gerät;Modell;Rack;Unterste HE;Seite\nPDU-1;RACKTEST PDU;A1;3;vorn\n",
    )
    head = "Gerät;Anschluss;Art;Stromrichtung;Steckerform\n"
    ex.apply(f"{head}PDU-1;Dose 1;Strom;;C13\nPDU-1;Dose 2;Strom;Ausgang;\n")
    device = next(d for d in ex.send("get", "/geraete")["devices"] if d["name"] == "PDU-1")
    ports = ex.send("get", f"/geraete/{device['id']}")["ports"]
    assert [(g["prefix"], g["flow"], g["plug"]) for g in ports] == [
        ("Ein", "eingang", "C20"),
        ("Dose", "ausgang", "C13"),
    ]
    assert ex.preview(ex.export("anschluesse"))["rows"] == []
    assert ex.preview(ex.export("modelle"))["rows"] == []
    for wrong, reason in (
        ("PDU-1;Neu 1;Kupfer;;C13\n", "nur an Stromanschlüssen"),
        ("PDU-1;Neu 1;Strom;;C15\n", "Möglich: C13"),
        ("PDU-1;Neu 1;Strom;Eingang;C13\n", "immer ein Ausgang"),
        ("PDU-1;Dose 1;;;C19\n", "auch bei Dose 2"),
        ("PDU-1;Dose 1;;Eingang;C13\nPDU-1;Dose 2;;Eingang;C13\n", "immer ein Ausgang"),
        ("PDU-1;Neu 1;Strom;;C19\nPDU-1;Neu 2;Strom;;C13\n", "zugleich"),
    ):
        answer = ex.preview(head + wrong)
        assert reason in json.dumps(answer, ensure_ascii=False), wrong
    both = f"{head}PDU-1;Dose 1;;;C19\nPDU-1;Dose 2;;;C19\n"
    assert [row["status"] for row in ex.apply(both)["rows"]] == ["geaendert"] * 2


def test_netbox_plugs() -> None:
    assert _plug("outlets", "iec-60320-c13") == _plug("outlets", "C13") == "C13"
    assert _plug("power", "iec-60320-c20") == "C20"
    assert _plug("outlets", "ita-f") == "Schuko"
    # Der Stecker am Kabel ist keine Dose, und C15 kennt die Werkbank nicht
    assert _plug("power", "ita-f") == _plug("power", "iec-60320-c13") == ""
    assert _plug("outlets", "iec-60320-c15") == _plug("outlets", "") == ""
    kinds = [("Ein 1", "c20"), ("Dose 1", "c13"), ("Dose 2", "c13"), ("Mix 1", "c13")]
    rows = [{"device": "PDU", "name": name, "type": f"iec-60320-{kind}"} for name, kind in kinds]
    rows.append({"device": "PDU", "name": "Mix 2", "type": "iec-60320-c19"})
    sources = [
        Source(name="power", kind="power", columns=set(), rows=[(0, rows[0])]),
        Source(name="outlets", kind="outlets", columns=set(), rows=list(enumerate(rows[1:]))),
    ]
    found = _plugs(sources, _ports(sources))
    assert found["pdu", "Ein"] == "C20" and found["pdu", "Dose"] == "C13"
    # Gemischt bleibt offen, statt für alle dasselbe zu behaupten
    assert ("pdu", "Mix") not in found
    texts, _ = template_texts({one.kind: [row for _, row in one.rows] for one in sources})
    assert texts["PDU"] == (
        "1 Strom (Ein) [hinten / C20]; 2 Strom (Dose) [hinten / C13]; "
        "2 Strom (Mix) [hinten / Ausgang]"
    )


def test_netbox_tells_inlets_from_outlets() -> None:
    def source(kind: str, *names: tuple[str, str]) -> Source:
        rows = [{"device": device, "name": name, "type": "iec"} for device, name in names]
        return Source(name=kind, kind=kind, columns=set(), rows=list(enumerate(rows)))

    sources = [
        source("power", ("PDU", "Input 1"), ("SRV", "PSU 1"), ("ODD", "Strom 1")),
        source("outlets", ("PDU", "Outlet 1"), ("PDU", "Outlet 2"), ("ODD", "Strom 2")),
    ]
    # Der Server bekommt keine Angabe, das gleich benannte Gerät auch nicht
    assert _flows(sources, _ports(sources)) == {
        ("pdu", "Input"): "Eingang",
        ("pdu", "Outlet"): "Ausgang",
    }
    texts, _ = template_texts({one.kind: [row for _, row in one.rows] for one in sources})
    assert texts["PDU"] == (
        "1 Strom (Input) [hinten / Eingang]; 2 Strom (Outlet) [hinten / Ausgang]"
    )
    assert "gang" not in texts["SRV"] + texts["ODD"]
