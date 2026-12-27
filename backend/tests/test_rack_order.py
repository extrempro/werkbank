"""Reihenfolge der Racks im Raum: ordnen, Rechte, gleichzeitige Änderungen, neue und verschobene."""

from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import select

from tests.test_admin_settings import HEADERS
from tests.test_racks import ADMIN, EDITOR, READER, World, world  # noqa: F401
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.db import get_sessionmaker
from werkbank.modules.racks.common import lock_racks
from werkbank.modules.racks.models import Rack

pytestmark = pytest.mark.db


def names(world: World, room: str = "Server") -> list[str]:  # noqa: F811
    view = world.send("get", f"/raum/{world.rooms[room]}")
    return [entry["rack"]["name"] for entry in view["racks"]]


def order(
    world: World,  # noqa: F811
    ids: list[int],
    before: list[int],
    code: int = 200,
    room: str = "Server",
) -> object:
    body = {"rack_ids": ids, "before": before}
    return world.send("put", f"/raum/{world.rooms[room]}/reihenfolge", body, code)


def test_order_is_the_same_everywhere(world: World) -> None:  # noqa: F811
    world.login(EDITOR)
    a, b, c = (world.rack(name) for name in ("A", "B", "C"))
    other = world.rack("Z", "Verteiler")
    assert names(world) == ["A", "B", "C"]
    before = {row.id: row.updated_at for row in world.db.scalars(select(Rack))}
    world.db.rollback()

    order(world, [c, b, a], [a, b, c])
    assert names(world) == ["C", "B", "A"]
    listed = [r for r in world.send("get", "")["racks"] if r["id"] != other]
    assert [(r["name"], r["position"]) for r in listed] == [("C", 1), ("B", 2), ("A", 3)]
    rows = sheet_rows(world.send("post", "/export", {"ids": [a, b, c]}))
    assert [row[0] for row in rows[1:]] == ["C", "B", "A"]

    # Verlauf nur an Racks, die jetzt woanders stehen; am mittleren hat sich nichts geändert
    moved = world.send("get", f"/rack/{a}/verlauf")[0]["changes"]
    assert moved == [{"feld": "Platz im Raum", "vorher": "1", "nachher": "3"}]
    assert len(world.send("get", f"/rack/{b}/verlauf")) == 1
    after = {row.id: row.updated_at for row in world.db.scalars(select(Rack))}
    assert after[b] == before[b] and after[a] > before[a]
    entry = world.db.scalars(select(AuditLog).where(AuditLog.action == "racks.geordnet")).all()[-1]
    assert entry.details is not None and entry.details["nachher"] == [
        f"{c}: C",
        f"{b}: B",
        f"{a}: A",
    ]
    assert entry.details["vorher"] == [f"{a}: A", f"{b}: B", f"{c}: C"]
    # Dieselbe Reihenfolge noch einmal: nichts geändert, nichts im Protokoll
    order(world, [c, b, a], [c, b, a])
    later = select(AuditLog.id).where(AuditLog.id > entry.id, AuditLog.action == "racks.geordnet")
    assert world.db.scalars(later).all() == []


def test_new_and_moved_racks_go_to_the_end(world: World) -> None:  # noqa: F811
    world.login(EDITOR)
    a, b = world.rack("M"), world.rack("N")
    far = world.rack("B", "Verteiler")
    order(world, [b, a], [a, b])
    world.rack("A")
    assert names(world) == ["N", "M", "A"]
    # Umzug: hinten im neuen Raum; bearbeiten ohne Umzug behält den Platz
    move = {"room_id": world.rooms["Verteiler"], "name": "N", "units": 42}
    world.send("put", f"/rack/{b}", move)
    assert names(world) == ["M", "A"] and names(world, "Verteiler") == ["B", "N"]
    order(world, [b, far], [far, b], room="Verteiler")
    world.send("put", f"/rack/{b}", {**move, "units": 40, "name": "X"})
    assert names(world, "Verteiler") == ["X", "B"]
    # Zurück: der alte Platz zählt nicht mehr
    world.send("put", f"/rack/{b}", {**move, "room_id": world.rooms["Server"]})
    assert names(world) == ["M", "A", "N"]


def test_names_count_until_someone_orders(world: World) -> None:  # noqa: F811
    world.login(EDITOR)
    ids = {name: world.rack(name) for name in ("R-10", "z", "R-2", "Ä", "b", "7")}
    sorted_names = ["7", "Ä", "b", "R-2", "R-10", "z"]
    assert names(world) == sorted_names
    # Auch unverändert gespeichert steht die Reihenfolge fest: Neue kommen ans Ende
    same = [ids[name] for name in sorted_names]
    order(world, same, same)
    world.rack("a")
    assert names(world) == [*sorted_names, "a"]


def test_only_who_maintains_every_rack(world: World) -> None:  # noqa: F811
    area_a, area_b = world.areas()
    world.login(ADMIN)
    own, second = world.rack("A", area_id=area_a), world.rack("B", area_id=area_a)
    path = f"/raum/{world.rooms['Server']}"
    world.login(READER, "rack-a")
    assert world.send("get", path)["can_order"] is True
    order(world, [second, own], [own, second])
    world.login(ADMIN)
    foreign = world.rack("C", area_id=area_b)
    everyone = [second, own, foreign]
    world.login(READER, "rack-a")
    assert world.send("get", path)["can_order"] is False
    # Auch ohne das fremde Rack zu nennen
    order(world, [own, second], [second, own], 403)
    order(world, [own, second, foreign], everyone, 403)
    world.login(READER, "rack-liest")
    assert world.send("get", path)["can_order"] is False
    order(world, [own, second, foreign], everyone, 403)
    world.login(["Bestand.Reader", "Bestand.Editor"], "rack-bestand")
    order(world, [own, second, foreign], everyone, 403)
    world.login(ADMIN)
    assert names(world) == ["B", "A", "C"]
    order(world, [own, second, foreign], everyone)


def test_stale_or_wrong_lists(world: World) -> None:  # noqa: F811
    world.login(EDITOR)
    a, b, c = (world.rack(name) for name in ("A", "B", "C"))
    far = world.rack("Z", "Verteiler")
    order(world, [b, a, c], [a, b, c])
    # Inzwischen hat jemand anderes geordnet
    order(world, [c, a, b], [a, b, c], 409)
    for wrong in ([a, b], [a, b, b], [a, b, c, far], [a, b, c, c], [a, b, 2_000_000_000]):
        order(world, wrong, [b, a, c], 422)
    for broken in ([], [*range(1, 202)], [0, 1], ["x"], None):
        order(world, broken, [b, a, c], 422)  # type: ignore[arg-type]
    body = {"rack_ids": [a], "before": [a]}
    world.send("put", f"/raum/{world.rooms['Büro']}/reihenfolge", body, 404)
    world.send("put", "/raum/2000000000/reihenfolge", body, 404)
    assert names(world) == ["B", "A", "C"]
    # Ein Rack kam dazu oder fiel weg
    world.send("delete", f"/rack/{c}")
    order(world, [a, b, c], [b, a, c], 409)


def test_two_at_once(world: World, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    world.login(EDITOR)
    a, b, c = (world.rack(name) for name in ("A", "B", "C"))
    path = f"/api/racks/raum/{world.rooms['Server']}/reihenfolge"

    def send(ids: list[int]) -> int:
        body = {"rack_ids": ids, "before": [a, b, c]}
        return int(world.client.put(path, json=body, headers=HEADERS).status_code)

    with ThreadPoolExecutor(4) as pool:
        codes = list(pool.map(send, [[c, b, a], [b, a, c], [c, a, b], [b, c, a]]))
    assert sorted(codes) == [200, 409, 409, 409]

    # Ohne Recht wartet niemand auf die Sperre
    monkeypatch.setattr(lock_racks, "__defaults__", (1,))
    with get_sessionmaker()() as other:
        lock_racks(other)
        world.login(READER, "rack-liest")
        order(world, [a, b, c], [a, b, c], 403)
        other.rollback()
