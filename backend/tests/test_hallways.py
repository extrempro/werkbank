"""Flur als Art eines Raums: kein Technikraum, andere Abteilungen sehen nur „Flur“ und Nummer."""

from typing import Any

import pytest

from tests.test_racks import ADMIN, EDITOR, READER, World, world  # noqa: F401
from werkbank.modules.inventory.models import InventoryRoom
from werkbank.modules.inventory.room_kinds import is_tech, room_label
from werkbank.modules.racks.room_names import room_title, shown_name

PLACES = ["Standorte.Admin"]
AREA = {"x": 1, "y": 1, "w": 9, "h": 9}


@pytest.mark.parametrize(
    ("name", "shown"),
    [
        ("Flur", "Flur"),
        ("Flur 2", "Flur 2"),
        ("Flur 2 - Geheim", "Flur 2"),
        ("Geheimgang", "Flur"),
        ("1.20 Geheim", "Flur 1.20"),
    ],
)
def test_others_see_only_hallway_and_number(name: str, shown: str) -> None:
    assert shown_name(name, "flur") == shown
    assert room_title(shown) == shown


def test_kinds_and_labels() -> None:
    assert [is_tech(kind) for kind in ("serverraum", "verteiler", "flur", "")] == [
        True,
        True,
        False,
        False,
    ]
    assert room_label("Flur 2") == "Flur 2"
    assert room_label("1.12") == "Raum 1.12"
    assert room_label("Flurschrank") == "Raum Flurschrank"


def _hallway(world: World, **more: Any) -> int:  # noqa: F811
    """Flur über die Schnittstelle, wie ihn „Räume bearbeiten“ anlegt"""
    world.login(PLACES, "flur-standorte")
    body = {**AREA, "name": "Flur 2 - Geheim", "description": "Geheimgang", "kind": "flur", **more}
    path = f"/api/inventory/floors/{world.floor}/rooms"
    floor = world.send("post", path, body, 201)
    return int(next(room["id"] for room in floor["rooms"] if room["name"] == body["name"]))


@pytest.mark.db
def test_no_racks_in_a_hallway(world: World) -> None:  # noqa: F811
    hallway = _hallway(world)
    world.rooms["Flur"] = hallway
    path = f"/api/inventory/floors/{world.floor}/rooms"
    world.send("post", path, {**AREA, "name": "X", "kind": "gang"}, 422)

    world.login(ADMIN, "rack-admin")
    body = {"room_id": hallway, "name": "A1", "units": 42}
    world.send("post", "/rack", body, 422)
    world.send("get", f"/raum/{hallway}/rackname", None, 404)
    world.send("get", f"/raum/{hallway}", None, 404)
    world.rack("A1", "Server")

    # Solange Racks darin stehen, bleibt der Serverraum ein Technikraum
    world.login(PLACES, "flur-standorte")
    server = f"/api/inventory/rooms/{world.rooms['Server']}"
    for kind in ("flur", ""):
        world.send("put", server, {**AREA, "name": "Server", "kind": kind}, 409)
    world.send("put", server, {**AREA, "name": "Server", "kind": "verteiler"})
    office = f"/api/inventory/rooms/{world.rooms['Büro']}"
    world.send("put", office, {**AREA, "name": "Büro", "kind": "flur"})
    world.db.expire_all()
    assert world.db.get_one(InventoryRoom, world.rooms["Büro"]).kind == "flur"


@pytest.mark.db
@pytest.mark.parametrize("roles", [READER, ["Standorte.Reader"]])
def test_other_departments(world: World, roles: list[str]) -> None:  # noqa: F811
    hallway = _hallway(world)
    world.login(EDITOR)
    device = world.device("SW-FLUR", "switch", place={"room_id": hallway, "spot": "Decke"})

    world.login(roles, "flur-leser")
    tree = world.send("get", "/standorte")
    floor = world.send("get", f"/etage/{world.floor}")
    [room] = [room for room in floor["rooms"] if room["id"] == hallway]
    assert (room["name"], room["description"], room["kind"]) == ("Flur 2", "", "flur")
    # Ein Treffer verriete die Nutzung
    for text in ("Geheimgang", "Geheim"):
        assert str(hallway) not in str(world.send("get", f"/api/search?q={text}"))
    seen = f"{tree}{floor}"
    if roles == READER:
        listed = world.send("get", "/geraete")
        detail = world.send("get", f"/geraete/{device}")
        overview = world.send("get", "")
        assert detail["device"]["standing"]["room"]["name"] == "Flur 2"
        assert hallway not in {entry["id"] for entry in overview["rooms"]}
        seen += f"{listed}{detail}{overview}"
    assert "Geheim" not in seen
