"""Freiwillige Fotos je Modell: Rechte, Prüfung am Inhalt, Zuordnung zu Geräten und Verlauf."""

import asyncio
import os
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, delete, func, inspect, select
from sqlalchemy.orm import Session

from tests.conftest import BACKEND_DIR
from tests.test_admin_settings import settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_inventory import HEADERS, jpeg, png
from tests.test_racks import ADMIN, EDITOR, PREFIX, READER, World, _clean
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import InventoryMaker, InventoryModel
from werkbank.modules.racks import photos
from werkbank.modules.racks.common import lock_racks
from werkbank.modules.racks.models import RackDevice, RackModel, RackModelPhoto
from werkbank.modules.racks.photo_layout import at_device, fitting

pytestmark = pytest.mark.db
NONE = {"vorn": None, "hinten": None}


class Pictures(World):
    def new_model(self, name: str = f"{PREFIX} Switch", **more: Any) -> int:
        body = {"name": name, "kind": "switch", "units": 1, "half_depth": False, "ports": []}
        return int(self.send("post", "/modelle", {**body, **more})["id"])

    def upload(self, model: int, side: str, data: bytes, code: int = 200) -> None:
        response = self.client.put(
            f"/api/racks/modelle/{model}/foto/{side}", content=data, headers=HEADERS
        )
        assert response.status_code == code, response.text

    def of_model(self, model: int) -> Any:
        models = self.send("get", "/modelle")["models"]
        return next(entry["photos"] for entry in models if entry["id"] == model)

    def of_device(self, device: int) -> Any:
        return self.send("get", f"/geraete/{device}")["photos"]


@pytest.fixture
def world(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Pictures]:
    _clean(db_session)
    yield Pictures(db_session, client_for(make_app(settings_with_key(tmp_path))))
    _clean(db_session)
    makers = select(InventoryMaker.id).where(InventoryMaker.name.like(f"{PREFIX}%"))
    db_session.execute(delete(InventoryModel).where(InventoryModel.maker_id.in_(makers)))
    db_session.execute(delete(InventoryMaker).where(InventoryMaker.name.like(f"{PREFIX}%")))
    db_session.commit()


def test_upload_show_replace_and_remove(world: Pictures) -> None:
    world.login(ADMIN)
    # Migrationstests setzen die Nummern der Modelle zurück; ältere Einträge zählen hier nicht
    before = world.db.scalar(select(func.max(AuditLog.id))) or 0
    model = world.new_model()
    device = world.device("SW-1", model_id=model, place={"rack_id": world.rack(), "unit": 3})
    assert world.of_model(model) == world.of_device(device) == NONE

    world.upload(model, "vorn", png(800, 80))
    world.upload(model, "hinten", jpeg(640, 64))
    shown = world.of_model(model)
    assert (shown["vorn"]["width"], shown["hinten"]["height"]) == (800, 64)
    room = world.send("get", f"/raum/{world.rooms['Server']}")
    assert world.of_device(device) == shown == room["racks"][0]["devices"][0]["photos"]

    response = world.client.get(shown["vorn"]["url"])
    assert response.content == png(800, 80)
    assert response.headers["content-type"] == "image/png"
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-content-type-options"] == "nosniff"
    assert "sandbox" in response.headers["content-security-policy"]

    # Ein neues Foto bekommt eine neue Adresse
    world.upload(model, "vorn", png(900, 90))
    assert world.of_model(model)["vorn"]["url"] != shown["vorn"]["url"]
    world.send("delete", f"/modelle/{model}/foto/vorn")
    assert world.of_model(model)["vorn"] is None and world.of_model(model)["hinten"]
    world.send("delete", f"/modelle/{model}/foto/vorn", code=404)
    world.send("get", f"/modelle/{model}/foto/vorn", code=404)

    actions = world.db.scalars(
        select(AuditLog.action)
        .where(
            AuditLog.object_type == "rack_modell",
            AuditLog.object_id == str(model),
            AuditLog.id > before,
        )
        .order_by(AuditLog.id)
    ).all()
    assert [action.removeprefix("rack_modell.") for action in actions] == [
        "angelegt",
        "foto_gesetzt",
        "foto_gesetzt",
        "foto_gesetzt",
        "foto_entfernt",
    ]


def test_only_managers_change_photos(world: Pictures) -> None:
    world.login(ADMIN)
    model = world.new_model()
    world.upload(model, "vorn", png(800, 80))
    url = world.of_model(model)["vorn"]["url"]
    for roles in (EDITOR, READER):
        world.login(roles)
        world.upload(model, "vorn", png(900, 90), 403)
        world.send("delete", f"/modelle/{model}/foto/vorn", code=403)
        assert world.client.get(url).status_code == 200
    world.login(["Bestand.Reader", "Bestand.Editor", "Netz.Admin"])
    assert world.client.get(url).status_code == 403


def test_only_images_of_a_sane_size(world: Pictures) -> None:
    world.login(ADMIN)
    model = world.new_model()
    svg = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
    for data in (b"", svg, b"<html></html>", png(10, 800), png(5000, 100)):
        world.upload(model, "vorn", data, 422)
    world.upload(model, "vorn", png(800, 80) + b"x" * photos.MAX_BYTES, 413)
    world.upload(model, "oben", png(800, 80), 422)
    world.upload(987654, "vorn", png(800, 80), 404)
    assert world.of_model(model) == NONE


def test_which_device_shows_which_photo(world: Pictures) -> None:
    world.login([*ADMIN, "Bestand.Reader", "Bestand.Editor"])
    maker = InventoryMaker(name=f"{PREFIX} Hersteller")
    world.db.add(maker)
    world.db.flush()
    stock = InventoryModel(maker_id=maker.id, name="S 1")
    world.db.add(stock)
    world.db.flush()
    inventory_model = stock.id
    hardware = world.hardware("SRV-A", model_id=inventory_model).id
    model = world.new_model(inventory_model_id=inventory_model)
    world.upload(model, "vorn", png(800, 80))
    named = world.device("SW-1", model_id=model)
    # Eigene Bezeichnung: dann zählt das Modell der Hardware im IT-Bestand
    linked, other = world.device("SRV-1", hardware_id=hardware), world.device("SRV-2")
    row = world.db.get(RackDevice, linked)
    assert row is not None
    row.model = "eigene Bezeichnung"
    world.db.commit()
    assert world.of_device(named)["vorn"]
    assert world.of_device(linked) == world.of_device(named)
    assert world.of_device(other) == NONE

    # Mit dem Modell verschwinden seine Fotos
    world.send("delete", f"/modelle/{model}")
    assert world.of_device(named) == NONE
    assert world.db.scalar(select(func.count()).select_from(RackModelPhoto)) == 0


def test_waiting_for_the_lock_blocks_nobody(world: Pictures) -> None:
    """Der Server läuft in einer Schleife: Wer dort auf die Sperre wartet, hält alle auf."""
    world.login(ADMIN)
    model = world.new_model()
    app, base = world.client.app, str(world.client.base_url)
    headers = {**HEADERS, "Cookie": "; ".join(f"{k}={v}" for k, v in world.client.cookies.items())}
    path = f"/api/racks/modelle/{model}/foto/vorn"

    async def run() -> tuple[int, bool, int]:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url=base, headers=headers) as client:
            upload = asyncio.create_task(client.put(path, content=png(800, 80)))
            await asyncio.sleep(0.5)
            other = await client.get("/health")
            waiting = not upload.done()
            await asyncio.to_thread(world.db.rollback)
            return other.status_code, waiting, (await upload).status_code

    lock_racks(world.db)
    assert asyncio.run(run()) == (200, True, 200)


def test_migration_up_and_down(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        with Session(engine) as db:
            db.add(RackModel(name="T176", kind="switch", units=1, ports=[]))
            db.commit()
        command.downgrade(cfg, "0175")
        assert "rack_model_photos" not in inspect(engine).get_table_names()
        command.upgrade(cfg, "head")
        assert "rack_model_photos" in inspect(engine).get_table_names()
        with Session(engine) as db:
            assert db.scalar(select(RackModel.id).where(RackModel.name == "T176"))
    finally:
        command.upgrade(cfg, "head")
        with Session(engine) as db:
            db.execute(delete(RackModel).where(RackModel.name == "T176"))
            db.commit()
        engine.dispose()


def test_ports_on_the_photo(world: Pictures) -> None:
    world.login(ADMIN)
    ports = [
        {"kind": "kupfer", "count": 2, "rows": 2},
        {"kind": "lwl", "prefix": "SFP", "count": 1},
        {"kind": "strom", "prefix": "C14", "count": 1, "side": "hinten", "plug": "C14"},
    ]
    model = world.new_model(ports=ports)
    path = f"/modelle/{model}/foto/vorn/anschluesse"
    copper = {"prefix": "", "holes": [[0.1, 0.2, 0.05, 0.3], [0.1, 0.6, 0.05, 0.3]]}
    fibre = {"prefix": "sfp", "holes": [[0.8, 0.2, 0.05, 0.300049]]}

    def put(groups: Any, code: int = 200, photo: str = "") -> None:
        current = world.db.scalar(select(RackModelPhoto.etag).filter_by(model_id=model))
        world.db.rollback()
        world.send("put", path, {"photo": photo or current or "", "groups": groups}, code)

    put([copper], 404)
    world.upload(model, "vorn", png(800, 80))
    assert world.of_model(model)["vorn"]["layout"] == []
    put([copper, fibre])
    shown = world.of_model(model)["vorn"]["layout"]
    assert shown == [copper, {"prefix": "sfp", "holes": [[0.8, 0.2, 0.05, 0.3]]}]

    # Zu viele, doppelt, auf der anderen Seite, außerhalb, ohne Größe
    many = {"prefix": "", "holes": [copper["holes"][0]] * 3}
    for wrong in (
        [many],
        [copper, copper],
        [{"prefix": "C14", "holes": fibre["holes"]}],
        [{"prefix": "SFP", "holes": [[0.98, 0.2, 0.05, 0.3]]}],
        [{"prefix": "SFP", "holes": [[0.5, 0.2, 0, 0.3]]}],
        [{"prefix": "SFP", "holes": [[-0.1, 0.2, 0.1, 0.3]]}],
        [{"prefix": "SFP", "holes": []}],
    ):
        put(wrong, 422)
    assert world.of_model(model)["vorn"]["layout"] == shown

    # Ändern nur, wer verwaltet
    for roles in (EDITOR, READER):
        world.login(roles)
        put([], 403)
    world.login(ADMIN)

    # Passt die Anzahl nicht mehr, zählt die Gruppe nicht; wird sie zurückgestellt, wieder
    body = {"name": f"{PREFIX} Switch", "kind": "switch", "units": 1}
    fewer = [{**ports[0], "count": 1}, *ports[1:]]
    world.send("put", f"/modelle/{model}", {**body, "ports": fewer})
    assert [group["prefix"] for group in world.of_model(model)["vorn"]["layout"]] == ["sfp"]
    world.send("put", f"/modelle/{model}", {**body, "ports": ports})
    assert world.of_model(model)["vorn"]["layout"] == shown
    # Andere Art unter derselben Bezeichnung: nicht mehr dieselben Anschlüsse
    other = [{**ports[1], "prefix": "", "count": 2}, {**ports[0], "prefix": "SFP", "count": 1}]
    world.send("put", f"/modelle/{model}", {**body, "ports": [*other, ports[2]]})
    assert world.of_model(model)["vorn"]["layout"] == []
    world.send("put", f"/modelle/{model}", {**body, "ports": ports})

    # Ein neues Bild fängt leer an, und Angaben zum alten gelten nicht mehr
    old = world.db.scalar(select(RackModelPhoto.etag).filter_by(model_id=model))
    world.db.rollback()
    world.upload(model, "vorn", png(900, 90))
    assert world.of_model(model)["vorn"]["layout"] == []
    put([copper], 409, old or "")
    # Am Rand gerundet; danach lässt sich die Liste weiter lesen
    put([{"prefix": "SFP", "holes": [[0.44589157838274684, 0.1, 0.5551039267066051, 0.1]]}])
    assert world.of_model(model)["vorn"]["layout"][0]["holes"] == [[0.4459, 0.1, 0.5541, 0.1]]
    put([])
    assert world.of_model(model)["vorn"]["layout"] == []


def test_ports_on_the_photo_at_the_device(world: Pictures) -> None:
    world.login(ADMIN)
    ports = [
        {"kind": "kupfer", "count": 1},
        {"kind": "strom", "prefix": "Dose", "count": 1, "plug": "C13"},
    ]
    model = world.new_model(ports=ports)
    world.upload(model, "vorn", png(800, 80))
    etag = world.db.scalar(select(RackModelPhoto.etag).filter_by(model_id=model))
    world.db.rollback()
    layout = [
        {"prefix": prefix, "holes": [[x, 0.2, 0.05, 0.3]]}
        for prefix, x in (("", 0.1), ("Dose", 0.5))
    ]
    world.send("put", f"/modelle/{model}/foto/vorn/anschluesse", {"photo": etag, "groups": layout})
    device = world.device("SW-1", model_id=model)
    assert world.of_device(device)["vorn"]["layout"] == layout

    def put(**power: Any) -> list[str]:
        groups = [{"kind": "kupfer", "count": 1}, {"kind": "strom", "count": 1, **power}]
        world.send("put", f"/geraete/{device}/anschluesse", {"groups": groups})
        return [group["prefix"] for group in world.of_device(device)["vorn"]["layout"]]

    # Ohne Steckerform (ältere Geräte) passt es noch, mit einer anderen nicht
    assert put(prefix="Dose", plug="") == ["", "Dose"]
    assert put(prefix="Dose", plug="", flow="ausgang") == ["", "Dose"]
    assert put(prefix="Dose", plug="", flow="eingang") == [""]
    assert put(prefix="Dose", plug="C19") == [""]
    assert put(prefix="Dose", plug="C13", count=2) == [""]
    assert put(prefix="Anders", plug="C13") == [""]


def test_modules_drawn_as_one_block(world: Pictures) -> None:
    """Am Modell steht ein Block aus acht, das Gerät hat dafür zwei Steckmodule A und B."""
    world.login(ADMIN)
    model = world.new_model(ports=[{"kind": "lwl", "prefix": "A", "count": 8}])
    world.upload(model, "vorn", png(800, 80))
    etag = world.db.scalar(select(RackModelPhoto.etag).filter_by(model_id=model))
    world.db.rollback()
    device = world.device("SW-1", model_id=model)

    def draw(places: list[float]) -> list[list[float]]:
        holes = [[x, 0.2, 0.03, 0.3] for x in places]
        groups = [{"prefix": "A", "holes": holes}]
        body = {"photo": etag, "groups": groups}
        world.send("put", f"/modelle/{model}/foto/vorn/anschluesse", body)
        return holes

    def shown(*groups: tuple[str, str, int]) -> tuple[dict[str, Any], bool]:
        body = [{"kind": kind, "prefix": prefix, "count": count} for kind, prefix, count in groups]
        world.send("put", f"/geraete/{device}/anschluesse", {"groups": body})
        photo = world.of_device(device)["vorn"]
        return {group["prefix"]: group["holes"] for group in photo["layout"]}, photo["unused"]

    apart = draw([0.60, 0.64, 0.68, 0.72, 0.82, 0.86, 0.90, 0.94])
    modules = ("lwl", "A", 4), ("lwl", "B", 4)
    assert shown(*modules) == ({"A": apart[:4], "B": apart[4:]}, False)
    # Nur, wenn es keine andere Möglichkeit gibt
    assert shown(modules[1], modules[0]) == ({}, True)
    assert shown(modules[0]) == ({}, True)
    assert shown(("lwl", "A", 3), ("lwl", "B", 5)) == ({}, True)
    assert shown(*modules, ("lwl", "C", 1)) == ({}, True)
    assert shown(modules[0], ("kupfer", "B", 4)) == ({}, True)
    # „Modul 2“ kommt vor „Modul 10“
    assert shown(("lwl", "Modul 10", 4), ("lwl", "Modul 2", 4)) == ({}, True)
    split = {"Modul 2": apart[:4], "Modul 10": apart[4:]}
    assert shown(("lwl", "Modul 2", 4), ("lwl", "Modul 10", 4)) == (split, False)
    # Ohne Lücke zwischen den Modulen ist die Aufteilung geraten
    draw([0.60 + 0.04 * place for place in range(8)])
    assert shown(*modules) == ({}, True)


def test_missing_fiber_form_is_no_contradiction() -> None:
    def group(kind: str, plug: str) -> dict[str, Any]:
        return {"kind": kind, "prefix": "X", "count": 1, "side": "vorn", "plug": plug}

    def shown(kind: str, drawn: str, here: str) -> tuple[bool, bool]:
        layout = [{"prefix": "X", "kind": kind, "plug": drawn, "holes": [[0.1, 0.1, 0.1, 0.1]]}]
        ports = [group(kind, here)]
        return bool(fitting(layout, ports, "vorn")), bool(at_device(layout, ports, [], "vorn")[0])

    # Bei LWL ist die Form freiwillig: Wer sie später nachträgt, verliert den Block nicht
    assert shown("lwl", "", "SFP") == shown("lwl", "SFP", "") == (True, True)
    assert shown("lwl", "LC", "SFP") == (False, False)
    assert shown("strom", "", "C13") == (False, False)
    assert shown("strom", "C13", "") == (False, True)


def test_block_is_not_given_to_other_groups_of_the_model() -> None:
    holes = [[x, 0.2, 0.03, 0.3] for x in (0.1, 0.14, 0.18, 0.22, 0.32, 0.36, 0.40, 0.44)]

    def group(prefix: str, count: int) -> dict[str, Any]:
        return {"kind": "lwl", "prefix": prefix, "count": count, "side": "vorn", "plug": ""}

    device = [group("A", 4), group("B", 4)]

    def shown(block: str, *model: dict[str, Any]) -> list[str]:
        layout = [{"prefix": block, "kind": "lwl", "plug": "", "holes": holes}]
        out, unused = at_device(layout, device, list(model), "vorn")
        assert unused == (not out)
        return [entry.prefix for entry in out]

    # A und B stehen am Modell neben dem Block, sind dort also etwas anderes
    assert shown("X", group("X", 8), *device) == []
    assert shown("X", group("X", 8)) == ["A", "B"]
    # Wer die Anschlüsse am Gerät umstellt, versetzt sie nicht auf dem Foto
    device.reverse()
    assert shown("X", group("X", 8)) == ["A", "B"]
    device.reverse()
    # Beim Eintragen aus dem Foto wuchs „A“ früher auf acht, „B“ blieb übrig
    assert shown("A", group("A", 8), group("B", 4)) == ["A", "B"]
