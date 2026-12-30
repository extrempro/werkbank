"""Gleiche Rack-Modelle zusammenlegen und wieder trennen: Geräte, Kabel, Fotos, Namen, Rechte."""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_inventory import png
from tests.test_racks import ADMIN, EDITOR, PREFIX, READER, _clean
from tests.test_racks_photos import Pictures
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import InventoryMaker, InventoryModel
from werkbank.modules.racks.model_names import build_key
from werkbank.modules.racks.models import (
    RackDevice,
    RackHistory,
    RackModel,
    RackModelName,
    RackModelNamePhoto,
)


def group(kind: str = "kupfer", count: int = 24, prefix: str = "", **more: Any) -> dict[str, Any]:
    return {"kind": kind, "count": count, "prefix": prefix, "side": "vorn", "rows": 1, **more}


def test_same_build() -> None:
    """Bezeichnung, Reihen und Aufteilung zählen nicht, Zahl, Art und Seite schon"""
    plain = build_key([group()])
    assert plain == build_key([group(prefix="P", rows=2)])
    assert plain == build_key([group(count=12, prefix="A"), group(count=12, prefix="B")])
    assert plain != build_key([group(count=25)])
    assert plain != build_key([group(side="hinten")])
    assert plain != build_key([group("lwl")])
    assert build_key([]) == ""


class Merging(Pictures):
    def panel(self, name: str, count: int = 24, **more: Any) -> int:
        body = {"kind": "patchfeld", "ports": [group(count=count)], "half_depth": True, **more}
        return self.new_model(f"{PREFIX} {name}", **body)

    def merge(self, keep: int, *ids: int, name: str, code: int = 200, **more: Any) -> Any:
        body = {"keep": keep, "ids": list(ids), "name": f"{PREFIX} {name}", **more}
        return self.send("post", "/modelle/zusammenlegen", body, code)

    def entry(self, name: str) -> Any:
        models = self.send("get", "/modelle")["models"]
        return next((row for row in models if row["name"] == f"{PREFIX} {name}"), None)

    def worn(self) -> dict[str, str]:
        self.db.expire_all()
        rows = self.db.execute(select(RackDevice.name, RackDevice.model)).all()
        return {name: model.removeprefix(f"{PREFIX} ") for name, model in rows}

    def split(self, model: str, former: str, code: int = 200) -> Any:
        entry = self.entry(model)
        old = next(row["id"] for row in entry["former"] if row["name"] == f"{PREFIX} {former}")
        return self.send("post", f"/modelle/{entry['id']}/trennen/{old}", {}, code)

    def rename(self, old: str, new: str) -> None:
        entry = self.entry(old)
        same = {key: entry[key] for key in ("kind", "units", "half_depth", "ports")}
        self.send("put", f"/modelle/{entry['id']}", {**same, "name": f"{PREFIX} {new}"})

    def wear(self, device: int, model: str) -> None:
        """Modell am Gerät ändern, wie es die Seite des Geräts tut"""
        now = self.send("get", f"/geraete/{device}")["device"]
        body = {key: now[key] for key in ("name", "kind", "units", "half_depth")}
        self.send("put", f"/geraete/{device}", {**body, "model": f"{PREFIX} {model}"})


@pytest.fixture
def world(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Merging]:
    _clean(db_session)
    world = Merging(db_session, client_for(make_app(settings_with_key(tmp_path))))
    world.login(ADMIN)
    yield world
    _clean(db_session)
    makers = select(InventoryMaker.id).where(InventoryMaker.name.like(f"{PREFIX}%"))
    db_session.execute(delete(InventoryModel).where(InventoryModel.maker_id.in_(makers)))
    db_session.execute(delete(InventoryMaker).where(InventoryMaker.name.like(f"{PREFIX}%")))
    db_session.commit()


@pytest.mark.db
def test_devices_keep_everything_but_the_name(world: Merging) -> None:
    a, b, c = world.panel("A"), world.panel("B"), world.panel("C", 25)
    rack = world.rack()
    one = world.device("PF-1", model_id=a, place={"rack_id": rack, "unit": 40})
    two = world.device("PF-2", model_id=b, place={"rack_id": rack, "unit": 39})
    odd = world.device("PF-3", model_id=c)
    ports = {
        key: [port["id"] for port in world.send("get", f"/geraete/{key}")["ports"][0]["ports"]]
        for key in (one, two)
    }
    world.send("post", "/kabel", {"port_id": ports[one][0], "other_id": ports[two][0]})
    before = {key: world.send("get", f"/geraete/{key}") for key in (one, two, odd)}

    preview = world.send("post", "/modelle/zusammenlegen/vorschau", {"ids": [a, b, c]})["devices"]
    assert [row["name"] for row in preview[str(b)]] == ["PF-2"]
    assert preview[str(b)][0]["cables"] == 1 and "Rack A1" in preview[str(b)][0]["place"]
    assert preview[str(a)][0]["build"] == world.entry("A")["build"]
    assert preview[str(c)][0]["build"] != world.entry("A")["build"]

    last = world.db.scalar(select(func.max(AuditLog.id))) or 0
    done = world.merge(a, b, c, name="Neutral")
    assert done == {"id": a, "devices": 3}
    assert world.worn() == {"PF-1": "Neutral", "PF-2": "Neutral", "PF-3": "Neutral"}
    for key, old in before.items():
        new = world.send("get", f"/geraete/{key}")
        assert new["ports"] == old["ports"]
        assert (new["device"]["place"], new["device"]["units"]) == (
            old["device"]["place"],
            old["device"]["units"],
        )
    entry = world.entry("Neutral")
    assert entry["devices"] == 3 and entry["ports"][0]["count"] == 24
    assert [row["name"] for row in entry["former"]] == [f"{PREFIX} B", f"{PREFIX} C"]
    assert world.entry("A") is world.entry("B") is world.entry("C") is None
    changes = world.db.scalars(
        select(RackHistory.changes).where(
            RackHistory.device_id == two, RackHistory.action == "geaendert"
        )
    ).all()
    assert {"feld": "Modell", "vorher": f"{PREFIX} B", "nachher": f"{PREFIX} Neutral"} in [
        change for entry in changes for change in entry
    ]
    logged = world.db.scalars(
        select(AuditLog).where(AuditLog.id > last, AuditLog.action == "rack_modell.zusammengelegt")
    ).one()
    assert logged.details
    assert logged.details["geraete"] == 3 and f"{c}: {PREFIX} C" in logged.details["aus"]


@pytest.mark.db
def test_split_brings_the_old_model_back(world: Merging) -> None:
    a, b = world.panel("A"), world.panel("B", half_depth=False)
    world.device("PF-1", model_id=a)
    world.device("PF-2", model_id=b)
    moved = world.device("PF-3", model_id=b)
    world.upload(b, "vorn", png(800, 80))
    world.merge(a, b, name="A", photos_from=b)
    assert world.entry("A")["photos"]["vorn"]["width"] == 800
    # Dieses Gerät hat inzwischen ein anderes Modell, ein neues kam dazu
    row = world.db.get_one(RackDevice, moved)
    row.model = "Etwas anderes"
    world.db.commit()
    world.device("PF-4", model_id=a)

    assert world.split("A", "B")["devices"] == 1
    assert world.worn() == {
        "PF-1": "A",
        "PF-2": "B",
        "PF-3": "Etwas anderes",
        "PF-4": "A",
    }
    back = world.entry("B")
    assert back["half_depth"] is False and back["photos"]["vorn"]["width"] == 800
    assert world.client.get(back["photos"]["vorn"]["url"]).content == png(800, 80)
    assert world.entry("A")["former"] == []
    assert world.db.scalar(select(func.count()).select_from(RackModelNamePhoto)) == 0


@pytest.mark.db
def test_split_over_two_steps(world: Merging) -> None:
    """Was ein Modell selbst schon aufgenommen hatte, geht beim Trennen wieder mit"""
    a, b, c = world.panel("A"), world.panel("B"), world.panel("C")
    for name, model in (("PF-A", a), ("PF-B", b), ("PF-C", c)):
        world.device(name, model_id=model)
    world.merge(b, c, name="BC")
    world.merge(a, b, name="ABC")
    names = [row["name"].removeprefix(f"{PREFIX} ") for row in world.entry("ABC")["former"]]
    assert names == ["BC", "C"]
    world.split("ABC", "BC")
    assert world.worn() == {"PF-A": "ABC", "PF-B": "BC", "PF-C": "BC"}
    world.split("BC", "C")
    assert world.worn() == {"PF-A": "ABC", "PF-B": "BC", "PF-C": "C"}
    # „B“ hieß das bleibende Modell vorher: Der Name gehört weiter zu „BC“
    owner = select(RackModel.name).join(RackModelName, RackModelName.model_id == RackModel.id)
    assert world.db.scalars(owner.where(RackModelName.name == f"{PREFIX} B")).all() == [
        f"{PREFIX} BC"
    ]


@pytest.mark.db
def test_name_of_a_merged_model(world: Merging) -> None:
    """Das bleibende Modell darf heißen wie eins, das darin aufgeht; trennen geht dann erst
    nach dem Umbenennen"""
    a, b = world.panel("A"), world.panel("B")
    world.device("PF-B", model_id=b)
    world.merge(a, b, name="B")
    assert world.entry("B")["id"] == a and world.worn() == {"PF-B": "B"}
    world.split("B", "B", 409)
    world.rename("B", "A")
    world.split("A", "B")
    assert world.entry("B")["devices"] == 1


@pytest.mark.db
def test_former_names_stay_taken(world: Merging) -> None:
    a, b, other = world.panel("A"), world.panel("B"), world.panel("Fremd")
    world.merge(a, b, name="A")
    body = {"name": f"{PREFIX} b", "kind": "patchfeld", "ports": []}
    assert "aufgegangen" in world.send("post", "/modelle", body, 409)["detail"]
    world.merge(a, other, name="Fremd")
    d, e = world.panel("D"), world.panel("E")
    for name in ("Fremd", "B", "A"):
        world.merge(d, e, name=name, code=409)
    # Mit dem Modell verschwinden auch seine früheren Namen
    world.send("delete", f"/modelle/{a}")
    assert world.db.scalar(select(func.count()).select_from(RackModelName)) == 0
    world.send("post", "/modelle", body)


@pytest.mark.db
def test_only_what_fits(world: Merging) -> None:
    a = world.panel("A")
    high, switch = world.panel("Hoch", units=2), world.new_model(ports=[group()])
    assert "nicht so hoch" in world.merge(a, high, name="A", code=422)["detail"]
    assert "andere Art" in world.merge(a, switch, name="A", code=422)["detail"]
    world.merge(a, a, name="A", code=422)
    b = world.panel("B")
    world.merge(a, b, name="A", photos_from=high, code=422)
    world.send("delete", f"/modelle/{b}")
    world.merge(a, b, name="A", code=409)
    world.send("post", f"/modelle/{a}/trennen/1", {}, 404)


@pytest.mark.db
def test_only_managers(world: Merging) -> None:
    a, b, c = world.panel("A"), world.panel("B"), world.panel("C")
    world.merge(a, c, name="A")
    old = world.entry("A")["former"][0]["id"]
    for roles in (EDITOR, READER, ["Bestand.Reader", "Bestand.Editor", "Netz.Admin"]):
        world.login(roles)
        world.merge(a, b, name="A", code=403)
        world.send("post", "/modelle/zusammenlegen/vorschau", {"ids": [a]}, 403)
        world.send("post", f"/modelle/{a}/trennen/{old}", {}, 403)
    world.login(ADMIN)
    # Ein früheres Modell gehört zu genau einem; über ein anderes geht es nicht
    world.send("post", f"/modelle/{b}/trennen/{old}", {}, 404)
    assert world.entry("B") and len(world.entry("A")["former"]) == 1


@pytest.mark.db
def test_model_in_the_inventory(world: Merging) -> None:
    """Hardware findet das bleibende Modell auch über die Zuordnung eines aufgegangenen"""
    maker = InventoryMaker(name=f"{PREFIX} Hersteller")
    world.db.add(maker)
    world.db.flush()
    stock = InventoryModel(maker_id=maker.id, name="P24")
    world.db.add(stock)
    world.db.commit()
    a, b = world.panel("A"), world.panel("B", inventory_model_id=stock.id)
    world.hardware("PF-NEU", model_id=stock.id)
    world.merge(a, b, name="A")
    world.login([*ADMIN, "Bestand.Reader"])
    [found] = world.send("get", "/auswahl/hardware?q=PF-NEU")
    assert found["model_id"] == a
    world.login(ADMIN)
    world.split("A", "B")
    assert world.entry("B")["inventory_model"]["id"] == stock.id


@pytest.mark.db
def test_search_finds_the_former_name(world: Merging) -> None:
    a, b = world.panel("Neutral"), world.panel("Altbezeichnung")
    world.merge(a, b, name="Neutral")
    hits = world.send("get", "/api/search?q=Altbezeichnung")
    text = str(hits)
    assert f"{PREFIX} Neutral" in text and f"auswahl=modell-{a}" in text


@pytest.mark.db
def test_split_after_renaming(world: Merging) -> None:
    """Umbenennen zieht die Geräte nicht mit: Sie tragen noch einen Namen von dazwischen"""
    a, b, c = world.panel("A"), world.panel("B"), world.panel("C")
    world.device("PF-B", model_id=b)
    second = world.device("PF-C", model_id=c)
    world.merge(a, b, name="AB")
    world.merge(a, c, name="ABC")
    world.rename("ABC", "X")
    assert world.worn() == {"PF-B": "ABC", "PF-C": "ABC"}
    assert [row["devices"] for row in world.entry("X")["former"]] == [1, 1]
    assert world.split("X", "B")["devices"] == 1
    # „ABC“ ist jetzt ein anderes Modell, und das Gerät hat es bewusst
    world.panel("ABC")
    world.wear(second, "ABC")
    assert world.entry("X")["former"][0]["devices"] == 0
    assert world.split("X", "C")["devices"] == 0
    assert world.worn() == {"PF-B": "B", "PF-C": "ABC"}


@pytest.mark.db
def test_device_belongs_to_its_last_model(world: Merging) -> None:
    a, b, c = world.panel("A"), world.panel("B"), world.panel("C")
    device = world.device("PF-X", model_id=b)
    world.merge(a, b, name="A")
    world.wear(device, "C")
    world.merge(a, c, name="A")
    assert world.split("A", "B")["devices"] == 0
    assert world.split("A", "C")["devices"] == 1
    assert world.worn() == {"PF-X": "C"}


@pytest.mark.db
def test_split_and_merge_again(world: Merging) -> None:
    a, b, d = world.panel("A"), world.panel("B"), world.panel("D")
    world.device("PF-A", model_id=a)
    world.device("PF-B", model_id=b)
    world.merge(a, b, name="A")
    world.merge(d, a, name="D")
    world.split("D", "B")
    world.merge(d, world.entry("B")["id"], name="D")
    world.split("D", "A")
    assert world.worn() == {"PF-A": "A", "PF-B": "D"}
    world.split("D", "B")
    assert world.worn() == {"PF-A": "A", "PF-B": "B"}


@pytest.mark.db
def test_old_page_sends_the_former_name(world: Merging) -> None:
    a, b = world.panel("A"), world.panel("B")
    device = world.device("PF-B", model_id=b)
    world.merge(a, b, name="A")
    world.wear(device, "b")
    assert world.worn() == {"PF-B": "A"} and world.entry("A")["devices"] == 1


@pytest.mark.db
def test_letters_with_two_lower_cases(world: Merging) -> None:
    """Python und PostgreSQL schreiben manche Buchstaben verschieden klein"""
    a, b = world.panel("A"), world.panel("\u0130\u03a3")
    world.panel("\u0130")
    world.device("PF-B", model_id=b)
    world.merge(a, b, name="\u0130", code=409)
    assert world.merge(a, b, name="A")["devices"] == 1
    assert world.entry("A")["devices"] == 1
    assert world.split("A", "\u0130\u03a3")["devices"] == 1


@pytest.mark.db
def test_photos_replaced_and_deleted_models_are_logged(world: Merging) -> None:
    a, b = world.panel("A"), world.panel("B")
    gone = world.device("PF-B", model_id=b)
    for model, side in ((a, "vorn"), (a, "hinten"), (b, "vorn")):
        world.upload(model, side, png(800, 80))
    world.merge(a, b, name="A", photos_from=b)
    photos = world.entry("A")["photos"]
    assert photos["vorn"] and photos["hinten"] is None
    world.send("delete", f"/geraete/{gone}")
    assert world.entry("A")["former"][0]["devices"] == 0
    world.send("delete", f"/modelle/{a}")
    newest = (
        select(AuditLog).where(AuditLog.action.like("rack_modell.%")).order_by(AuditLog.id.desc())
    )
    deleted, merged = world.db.scalars(newest.limit(2)).all()
    assert deleted.details and deleted.details["zusammengelegt_aus"] == [f"{PREFIX} B"]
    assert merged.details and merged.details["fotos_ersetzt"] is True
    assert f"{b}: {PREFIX} B" in merged.details["aus"]


@pytest.mark.db
def test_deliberate_change_counts(world: Merging) -> None:
    """Wer das Modell am Gerät selbst ändert, bekommt beim Trennen nicht das alte zurück, auch
    wenn das Gerät danach wieder am bleibenden steht oder Modelle umbenannt wurden"""
    a, b, other = world.panel("A"), world.panel("B"), world.panel("C")
    one, two = world.device("PF-1", model_id=b), world.device("PF-2", model_id=b)
    world.merge(a, b, name="A")
    world.wear(one, "C")
    world.wear(one, "A")
    world.wear(two, "C")
    world.rename("C", "C2")
    world.merge(a, other, name="A")
    assert world.split("A", "B")["devices"] == 0
    assert world.worn() == {"PF-1": "A", "PF-2": "C"}


@pytest.mark.db
def test_names_equal_in_the_database(world: Merging) -> None:
    world.panel("9ia")
    body = {"name": f"{PREFIX} 9\u0130a", "kind": "patchfeld", "ports": []}
    lower = func.lower(f"{PREFIX} 9\u0130a") == func.lower(f"{PREFIX} 9ia")
    same = world.db.scalar(select(lower))
    world.send("post", "/modelle", body, 409 if same else 200)
