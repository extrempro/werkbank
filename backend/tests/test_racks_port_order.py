"""Reihenfolge der Anschlüsse: Beim Umstellen bleiben Kennung, Beschriftung und Kabel."""

from typing import Any

import pytest

from tests.test_racks import ADMIN, PREFIX, World
from tests.test_racks import world as world

COPPER = {"kind": "kupfer", "count": 2}
FIBER = {"kind": "lwl", "prefix": "SFP", "count": 1}


@pytest.mark.db
def test_order_of_ports(world: World) -> None:
    world.login(ADMIN)
    body = {"name": f"{PREFIX} Ordnen", "kind": "switch", "ports": [COPPER, FIBER]}
    model = world.send("post", "/modelle", body)["id"]
    rack = world.rack()
    at = [{"rack_id": rack, "unit": unit, "side": "vorn"} for unit in (1, 2)]
    device = world.device("SW-O", model_id=model, place=at[0])

    def ports() -> list[dict[str, Any]]:
        groups: list[dict[str, Any]] = world.send("get", f"/geraete/{device}")["ports"]
        return groups

    copper, fiber = ports()
    world.send("put", f"/anschluesse/{copper['ports'][1]['id']}", {"label": "Uplink"})
    other = world.device("SW-P", model_id=model, place=at[1])
    end = world.send("get", f"/geraete/{other}")["ports"][0]["ports"][0]["id"]
    cable = {"port_id": copper["ports"][0]["id"], "other_id": end, "label": ""}
    world.send("post", "/kabel", cable)
    copper = ports()[0]
    assert copper["ports"][0]["connected"]

    order = [{**FIBER, "id": fiber["id"]}, {**COPPER, "id": copper["id"]}]
    world.send("put", f"/geraete/{device}/anschluesse", {"groups": order})
    assert ports() == [fiber, copper]

    # Am Modell: gilt für neue Geräte, vorhandene bleiben
    world.send("put", f"/modelle/{model}", {**body, "ports": [FIBER, COPPER]})
    fresh = world.device("SW-N", model_id=model)
    kinds = [group["kind"] for group in world.send("get", f"/geraete/{fresh}")["ports"]]
    assert kinds == ["lwl", "kupfer"]
    kinds = [group["kind"] for group in world.send("get", f"/geraete/{other}")["ports"]]
    assert kinds == ["kupfer", "lwl"]
