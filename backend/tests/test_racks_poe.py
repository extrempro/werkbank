"""PoE an Rack-Anschlüssen: Vorlage, Anschluss am Gerät, Hinweis am Weg."""

import pytest
from pydantic import ValidationError
from sqlalchemy.orm import Session

from tests.test_racks import ADMIN, PREFIX, READER, World
from tests.test_racks import world as world
from werkbank.modules.racks.poe import mismatch, parse_ports, ports_text, summary
from werkbank.modules.racks.ports import PortGroupIn


def test_port_numbers() -> None:
    assert parse_ports("", 3) == {1, 2, 3}
    assert parse_ports("1-3, 5,7 bis 8", 8) == {1, 2, 3, 5, 7, 8}
    assert ports_text([5, 1, 2, 3, 8, 7]) == "1-3, 5, 7-8"
    for wrong in ("0", "9", "3-1", "x", "1,,2", "1-", "1-2-3", "²", "\u0661"):
        with pytest.raises(ValueError, match="Nummern von 1 bis 8"):
            parse_ports(wrong, 8)
    ports = [(1, "liefert", "at"), (2, "liefert", "at"), (3, "braucht", ""), (4, "", "")]
    assert summary(ports) == "liefert PoE+ (at) an 1-2; braucht PoE an 3"
    assert summary(ports[:2]) == "liefert PoE+ (at)"


def test_template() -> None:
    def group(**poe: str) -> PortGroupIn:
        return PortGroupIn.model_validate({"kind": "kupfer", "count": 4, "poe": poe})

    assert group(role="liefert", ports="1-4").poe_at(4) == ("liefert", "")
    some = group(role="liefert", standard="bt", ports="1,2,4")
    assert some.poe is not None and some.poe.ports == "1-2, 4"
    assert [some.poe_at(number)[0] for number in (2, 3)] == ["liefert", ""]
    assert group(role="", standard="at", ports="1").poe_at(1) == ("", "")
    for wrong in (
        {"role": "x"},
        {"role": "liefert", "standard": "x"},
        {"role": "liefert", "ports": "5"},
    ):
        with pytest.raises(ValidationError):
            group(**wrong)
    for kind in ("lwl", "Strom"):
        with pytest.raises(ValidationError, match="Netzwerkanschlüssen"):
            PortGroupIn.model_validate({"kind": kind, "count": 1, "poe": {"role": "braucht"}})


def test_mismatch() -> None:
    def ends(needs: str, gives: tuple[str, str], unknown: bool = False) -> str:
        one = ("KAM-1, 1", "braucht", needs, False)
        two = ("SW-1, 5", *gives, unknown)
        assert mismatch(one, two) == mismatch(two, one)
        return mismatch(one, two)

    assert ends("at", ("liefert", "bt")) == ends("at", ("liefert", "at")) == ""
    # Ohne Angabe des Standards gibt es nichts zu vergleichen
    assert ends("at", ("liefert", "")) == ends("", ("liefert", "af")) == ""
    assert ends("at", ("liefert", "af")) == (
        "„KAM-1, 1“ braucht PoE+ (at), „SW-1, 5“ liefert nur PoE (af)."
    )
    assert "liefert aber keins" in ends("", ("", ""))
    both = ("A", "braucht", "", False), ("B", "braucht", "", False)
    assert mismatch(*both) == "„A“ braucht PoE, „B“ liefert aber keins."
    # Patchfeld ohne Angabe: Es ist noch offen, was dahinter kommt
    assert ends("", ("", ""), unknown=True) == ""


def _model(world: World, name: str, kind: str, *groups: dict[str, object], code: int = 200) -> int:
    body = {"name": f"{PREFIX} {name}", "kind": kind, "ports": groups}
    return int(world.send("post", "/modelle", body, code).get("id") or 0)


@pytest.mark.db
def test_devices_and_ports(world: World) -> None:
    world.login(ADMIN)
    gives = {"role": "liefert", "standard": "at", "ports": "1-2"}
    copper = {"kind": "kupfer", "count": 4, "poe": gives}
    switch = _model(world, "Switch", "switch", copper, {"kind": "lwl", "prefix": "SFP", "count": 1})
    _model(world, "Feld", "patchfeld", copper, code=422)
    models = {m["id"]: m for m in world.send("get", "/modelle")["models"]}
    assert models[switch]["ports_text"] == (
        "4-mal Kupfer (RJ45) [liefert PoE+ (at) an 1-2], 1-mal LWL (SFP)"
    )
    device = world.device("SW-1", model_id=switch)
    detail = world.send("get", f"/geraete/{device}")
    group, fiber = detail["ports"]
    ports = group["ports"]
    assert [(p["poe"], p["poe_standard"]) for p in ports] == [("liefert", "at")] * 2 + [
        ("", "")
    ] * 2
    assert (detail["device"]["poe_gives"], detail["device"]["poe_needs"]) == (2, 0)

    # Längste Liste: Jede gespeicherte Angabe lässt sich wieder lesen und unverändert speichern
    pairs = ",".join(f"{n}-{n + 1}" for n in range(1, 96, 3))
    big = {"kind": "kupfer", "count": 96, "poe": {"role": "liefert", "ports": pairs}}
    wide = world.device("SW-2", model_id=_model(world, "Switch 96", "switch", big))
    item = {**big, "poe": {"role": "braucht", "ports": pairs.replace(",", ", ")}}
    item["id"] = world.send("get", f"/geraete/{wide}")["ports"][0]["id"]
    world.send("put", f"/geraete/{wide}/anschluesse", {"groups": [item]})
    assert "PoE an Kupfer" in str(world.send("get", f"/geraete/{wide}/verlauf"))

    # Einzelner Anschluss: abweichend; ohne Angabe bleibt PoE stehen
    world.send("put", f"/anschluesse/{ports[2]['id']}", {"label": "", "poe": "braucht"})
    world.send("put", f"/anschluesse/{ports[0]['id']}", {"label": "Kamera"})
    world.send("put", f"/anschluesse/{fiber['ports'][0]['id']}", {"poe": "liefert"}, 422)
    group = world.send("get", f"/geraete/{device}")["ports"][0]
    assert [p["poe"] for p in group["ports"]] == ["liefert", "liefert", "braucht", ""]
    history = str(world.send("get", f"/geraete/{device}/verlauf"))
    assert "PoE an 3" in history and "braucht PoE" in history

    # Ganze Gruppe: ohne Angabe bleibt alles, neue Anschlüsse haben keins
    def save(poe: object, count: int = 5, kind: str = "kupfer", code: int = 200) -> list[str]:
        item = {"id": group["id"], "kind": kind, "count": count, "poe": poe}
        world.send("put", f"/geraete/{device}/anschluesse", {"groups": [item]}, code)
        [now] = world.send("get", f"/geraete/{device}")["ports"][:1]
        return [p["poe"] for p in now["ports"]]

    assert save(None) == ["liefert", "liefert", "braucht", "", ""]
    assert save({"role": "liefert"}) == ["liefert"] * 5
    assert save({"role": "liefert", "ports": "6"}, code=422) == ["liefert"] * 5
    # Aus dem Switch wird ein Patchfeld: Es liefert nichts mehr, „braucht“ darf bleiben
    world.send("put", f"/anschluesse/{ports[2]['id']}", {"poe": "braucht"})
    body = {"name": "SW-1", "kind": "patchfeld", "units": 1}
    world.send("put", f"/geraete/{device}", body)
    assert save(None) == ["", "", "braucht", "", ""]
    world.send("put", f"/anschluesse/{ports[0]['id']}", {"poe": "liefert"}, 422)
    assert save({"role": "liefert"}, code=422) == ["", "", "braucht", "", ""]
    # Andere Art ohne PoE: Die Angabe fällt weg
    assert save(None, kind="strom") == [""] * 5
    export = world.send("post", "/geraete/export", {"ids": None})
    assert export[:2] == b"PK"

    world.login(READER, "rack-leser")
    world.send("put", f"/anschluesse/{ports[0]['id']}", {"poe": ""}, 403)
    world.send("get", f"/anschluesse/{ports[0]['id']}/poe?other={ports[1]['id']}")


@pytest.mark.db
def test_hint_on_the_way(world: World, db_session: Session) -> None:
    world.login(ADMIN)
    one = {"kind": "kupfer", "count": 2}
    switch = _model(world, "Switch", "switch", {**one, "poe": {"role": "liefert", "ports": "1"}})
    panel = _model(world, "Feld", "patchfeld", one)
    camera = _model(world, "Kamera", "sonstiges", {**one, "poe": {"role": "braucht"}})
    rack, far = world.rack(units=10), world.rack("B1", "Verteiler", units=10)

    def device(name: str, model: int, rack_id: int, unit: int) -> list[int]:
        place = {"rack_id": rack_id, "unit": unit}
        found = world.device(name, model_id=model, place=place)
        return [p["id"] for p in world.send("get", f"/geraete/{found}")["ports"][0]["ports"]]

    sw = device("SW-1", switch, rack, 1)
    here, there = device("PF-1", panel, rack, 2), device("PF-2", panel, far, 2)
    cam = device("KAM-1", camera, rack, 3)

    def check(a: int, b: int) -> str:
        hint = world.send("get", f"/anschluesse/{a}/poe?other={b}")["hint"]
        assert (hint == "") == (world.send("get", f"/anschluesse/{b}/poe?other={a}")["hint"] == "")
        return str(hint)

    assert check(sw[0], cam[0]) == "" and "KAM-1" in check(sw[1], cam[0])
    # Verbinden geht trotzdem, der Hinweis steht dann am Weg
    world.send("post", "/kabel", {"port_id": sw[1], "other_id": cam[0]})
    way = world.send("get", f"/anschluesse/{cam[0]}")
    assert "liefert aber keins" in way["poe_hint"]
    assert {(s["device"], s["poe"]) for s in way["stops"]} == {("SW-1", ""), ("KAM-1", "braucht")}
    # Einzelner Anschluss ohne Kabel: kein Hinweis
    assert world.send("get", f"/anschluesse/{cam[1]}")["poe_hint"] == ""
    # Über eine Strecke: Am fernen Patchfeld hängt eine Kamera, die dort nur vermerkt ist
    run = {"name": "S1", "a_port_id": here[0], "b_port_id": there[0], "count": 1}
    world.send("post", "/strecken", run)
    assert check(sw[0], here[0]) == ""
    world.send("put", f"/anschluesse/{there[0]}", {"label": "Kamera Flur", "poe": "braucht"})
    assert check(sw[0], here[0]) == ""
    world.send("put", f"/anschluesse/{sw[0]}", {"poe": ""})
    assert "PF-2" in check(sw[0], here[0])
    # Steht der Bedarf am nahen Patchfeld oder steckt hinten ein Gerät ohne Angabe, zählt er auch
    for poe, wrong in ((("", ""), True), (("liefert", "af"), True), (("liefert", "bt"), False)):
        world.send("put", f"/anschluesse/{sw[0]}", {"poe": poe[0], "poe_standard": poe[1]})
        for near, end in (("braucht", ""), ("", "braucht")):
            world.send("put", f"/anschluesse/{here[0]}", {"poe": near, "poe_standard": "at"})
            world.send("put", f"/anschluesse/{there[0]}", {"poe": end, "poe_standard": "at"})
            assert bool(check(sw[0], here[0])) == wrong
    other = device("SW-9", switch, far, 1)
    world.send("post", "/kabel", {"port_id": other[1], "other_id": there[0]})
    world.send("put", f"/anschluesse/{sw[0]}", {"poe": "liefert", "poe_standard": "af"})
    assert "liefert nur PoE (af)" in check(sw[0], here[0])
    assert world.send("get", f"/anschluesse/{sw[0]}/poe?other={sw[0]}")["hint"] == ""
    [target] = [
        port
        for entry in world.send("get", f"/anschluesse/{here[1]}/freie")["devices"]
        for port in entry["ports"]
        if port["id"] == cam[1]
    ]
    assert target["poe"] == "braucht PoE"
