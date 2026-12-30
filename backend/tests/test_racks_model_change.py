"""Modell eines vorhandenen Geräts wechseln: Zuordnung der Anschlüsse, Vorschau und Speichern."""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy.orm import Session

from tests.test_admin_settings import settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_racks import ADMIN, EDITOR, PREFIX, READER, World, _clean
from werkbank.modules.racks.model_change import ports_like_model
from werkbank.modules.racks.models import FRAME, RackDevice, RackModelName
from werkbank.modules.racks.ports import PortGroupOut, PortOut


def _group(number: int, prefix: str, count: int, kind: str = "kupfer", flow: str = "") -> Any:
    ports = [PortOut(id=number * 100 + n, number=n, name="", label="") for n in range(1, count + 1)]
    return PortGroupOut(
        id=number,
        kind=kind,
        kind_text="",
        prefix=prefix,
        side="vorn",
        rows=1,
        flow=flow,
        ports=ports,
    )


def _item(prefix: str, count: int, kind: str = "kupfer", **more: Any) -> dict[str, Any]:
    return {"kind": kind, "prefix": prefix, "count": count, **more}


def _match(groups: list[Any], *items: dict[str, Any]) -> list[tuple[int | None, str]]:
    return [(item.id, item.prefix) for item in ports_like_model(groups, list(items))]


def test_which_ports_stay() -> None:
    # Gleiche Bezeichnung, auch mit anderer Anzahl
    assert _match([_group(1, "Port", 24)], _item("port", 48)) == [(1, "port")]
    # Andere Bezeichnung: nur bei gleicher Art und Anzahl, und nur eindeutig
    assert _match([_group(1, "", 48)], _item("Gi", 48), _item("SFP", 4, "lwl")) == [
        (1, "Gi"),
        (None, "SFP"),
    ]
    assert _match([_group(1, "A", 24)], _item("B", 48)) == [(None, "B")]
    assert _match([_group(1, "A", 24), _group(2, "B", 24)], _item("C", 24)) == [(None, "C")]
    # Gleicher Name, andere Art: nicht dasselbe
    assert _match([_group(1, "X", 4)], _item("X", 4, "lwl")) == [(None, "X")]
    # Eine Steckdose wird kein Eingang
    out = _group(1, "Strom", 1, "strom", "ausgang")
    assert _match([out], _item("Strom", 1, "strom", flow="eingang")) == [(None, "Strom")]


def test_second_switch_of_a_stack_keeps_its_number() -> None:
    groups = [_group(1, "Gi2/0/", 48), _group(2, "Te2/1/", 4, "lwl")]
    model = [_item("Gi1/0/", 48), _item("Te1/1/", 4, "lwl")]
    assert _match(groups, *model) == [(1, "Gi2/0/"), (2, "Te2/1/")]
    # Was dazukommt, zählt mit derselben Nummer
    assert _match(groups[:1], *model) == [(1, "Gi2/0/"), (None, "Te2/1/")]
    # Hieße danach etwas doppelt, gilt die Bezeichnung des Modells
    clash = [_item("Gi1/0/", 48), _item("Gi2/0/", 4, "lwl")]
    assert _match([_group(1, "Gi2/0/", 48)], *clash) == [(1, "Gi1/0/"), (None, "Gi2/0/")]


@pytest.fixture
def world(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[World]:
    _clean(db_session)
    yield World(db_session, client_for(make_app(settings_with_key(tmp_path))))
    _clean(db_session)


def _model(world: World, name: str, *ports: dict[str, Any], **more: Any) -> int:
    body = {"name": f"{PREFIX} {name}", "kind": "switch", "units": 1, "ports": list(ports), **more}
    return int(world.send("post", "/modelle", body)["id"])


def _body(world: World, device: int, **more: Any) -> dict[str, Any]:
    row = world.send("get", f"/geraete/{device}")["device"]
    keys = ("name", "kind", "model", "units", "half_depth")
    area = row["area"]["id"] if row["area"] else None
    return {**{key: row[key] for key in keys}, "area_id": area, **more}


@pytest.mark.db
def test_change_with_preview(world: World) -> None:
    world.login(ADMIN)
    old = _model(world, "Alt", _item("A", 4), _item("SFP", 2, "lwl"))
    new = _model(world, "Neu", _item("Port", 4), _item("SFP", 1, "lwl"), units=2)
    device, other = world.device("SW-1", model_id=old), world.device("SW-2", model_id=old)
    room = {"rack_id": world.rack(), "side": "vorn"}
    for number, unit in ((device, 1), (other, 10)):
        world.send("put", f"/geraete/{number}/platz", {"place": {**room, "unit": unit}})
    path = f"/geraete/{device}"
    mine, theirs = (world.send("get", f"/geraete/{key}")["ports"] for key in (device, other))
    ends = [[group["ports"][-1]["id"] for group in side] for side in (mine, theirs)]
    for pair in zip(*ends, strict=True):
        world.send("post", "/kabel", {"port_id": pair[0], "other_id": pair[1]})
    copper = ends[0][0]
    world.send("put", f"/anschluesse/{copper}", {"label": "Uplink"})

    preview = world.send("get", f"{path}/modell/{new}")
    assert preview["same"] is False
    assert preview["renamed"] == [{"before": "A", "after": "Port"}]
    assert preview["cuts"] == ["SFP 2 zu SW-2, SFP 2"]
    assert preview["gone"] == [ends[0][1]]
    assert world.send("get", f"{path}/modell/{old}")["same"] is True

    # Nur der Name: Anschlüsse bleiben
    world.send("put", path, _body(world, device, model="egal", model_id=new))
    after = world.send("get", path)
    assert after["device"]["model"] == f"{PREFIX} Neu"
    assert after["ports"][0]["prefix"] == "A"

    # Ohne passende Vorschau, auch bei gleich vielen Kabeln: Nichts ändert sich
    take = {"model_id": new, "model_ports": True, "units": 2}
    world.send("put", path, _body(world, device, **take), 409)
    world.send("put", f"/anschluesse/{ends[0][1]}", {"label": "Neu"})
    world.send("put", path, _body(world, device, **take, preview=preview["token"]), 409)
    assert world.send("get", path)["device"]["units"] == 1

    token = world.send("get", f"{path}/modell/{new}")["token"]
    world.send("put", path, _body(world, device, **take, preview=token))
    after = world.send("get", path)
    assert after["device"]["units"] == 2
    assert [(g["prefix"], len(g["ports"])) for g in after["ports"]] == [("Port", 4), ("SFP", 1)]
    port = after["ports"][0]["ports"][-1]
    assert (port["id"], port["label"], port["connected"]) == (copper, "Uplink", "SW-2, A 4")
    assert world.send("get", f"/geraete/{other}")["ports"][1]["ports"][1]["connected"] == ""
    assert world.send("get", f"{path}/modell/{new}")["same"] is True
    fields = {item["feld"] for item in world.send("get", f"{path}/verlauf")[0]["changes"]}
    assert {"Größe", "Anschlüsse"} <= fields


@pytest.mark.db
def test_who_and_what_is_refused(world: World) -> None:
    world.login(ADMIN)
    model = _model(world, "Neu", _item("Port", 4))
    device = world.device("SW-1", "switch")
    path = f"/geraete/{device}"
    world.send("put", path, _body(world, device, model_ports=True), 422)
    world.send("put", path, _body(world, device, model_id=999_999), 409)
    world.send("get", f"{path}/modell/999999", code=404)
    world.send("get", f"/geraete/999999/modell/{model}", code=404)
    token = world.send("get", f"{path}/modell/{model}")["token"]
    body = _body(world, device, model_id=model, model_ports=True, preview=token)
    world.login(READER)
    world.send("get", f"{path}/modell/{model}")
    world.send("put", path, body, 403)
    world.login(EDITOR)
    world.send("put", path, body)
    world.login(["Bestand.Reader"], "ohne-racks")
    world.send("get", f"{path}/modell/{model}", code=403)


@pytest.mark.db
def test_model_without_ports_takes_none_away(world: World) -> None:
    world.login(ADMIN)
    device, model = world.device("SW-1", "switch"), _model(world, "Leer")
    path = f"/geraete/{device}"
    before = world.send("get", path)["ports"]
    assert before
    assert world.send("get", f"{path}/modell/{model}")["same"] is True
    world.send("put", path, _body(world, device, model_id=model, model_ports=True))
    assert world.send("get", path)["ports"] == before


@pytest.mark.db
def test_kept_poe_is_in_the_preview(world: World) -> None:
    world.login(ADMIN)
    gives = {"role": "liefert", "standard": "at"}
    old, new = _model(world, "PoE", _item("", 4, poe=gives)), _model(world, "Ohne", _item("", 8))
    path = f"/geraete/{world.device('SW-1', model_id=old)}"
    preview = world.send("get", f"{path}/modell/{new}")
    assert "liefert PoE+ (at) an 1-4" in preview["ports_after"]


@pytest.mark.db
def test_kind_of_the_model_does_not_fit(world: World) -> None:
    world.login([*ADMIN, "Netz.Reader", "Netz.Editor", "Netz.Admin"])
    device = world.device("SW-1", "switch")
    path = f"/geraete/{device}"
    frame = world.model(FRAME)
    assert "keine Anschlüsse" in world.send("get", f"{path}/modell/{frame}")["kind_problem"]
    strip = _model(world, "Leiste", _item("LAN", 1), kind="leiste")
    preview = world.send("get", f"{path}/modell/{strip}")
    assert preview["kind_problem"] == ""
    take = {"kind": "leiste", "model_id": strip, "model_ports": True, "preview": preview["token"]}
    world.send("put", path, _body(world, device, **take))
    after = world.send("get", path)
    assert after["active"] is True
    assert [group["prefix"] for group in after["ports"]] == ["LAN"]


@pytest.mark.db
def test_former_name_belongs_to_the_model(world: World) -> None:
    world.login(ADMIN)
    model = _model(world, "Neu", _item("", 4))
    device = world.device("SW-1", model_id=model)
    old = f"{PREFIX} Früher"
    world.db.add(RackModelName(model_id=model, name=old, merged_as=f"{PREFIX} Neu"))
    row = world.db.get_one(RackDevice, device)
    row.model = old
    world.db.commit()
    models = world.send("get", "/modelle")["models"]
    names = {entry["id"]: entry["old_names"] for entry in models}
    assert names.pop(model) == [old.lower()]
    assert not any(names.values())
    world.send("put", f"/geraete/{device}", _body(world, device, model_id=model))
    assert world.send("get", f"/geraete/{device}")["device"]["model"] == f"{PREFIX} Neu"
