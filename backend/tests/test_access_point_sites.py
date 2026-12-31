"""Standorte der FortiGates: von selbst erkannt, von Hand gewählt, Rechte und Prüfung."""

import os
import threading
from typing import Any

import pytest
from sqlalchemy import create_engine, select, update

from tests.test_access_points import AP, everywhere, listing, place, seen, sync
from tests.test_access_points import fg as fg
from tests.test_access_points import gate as make_gate
from tests.test_racks import ADMIN, PREFIX, READER, STOCK, World
from tests.test_racks import world as world
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import (
    InventoryCity,
    InventoryFloor,
    InventorySection,
    InventorySite,
)
from werkbank.modules.monitoring.fortigate.models import FgDevice
from werkbank.modules.racks.models import RackModel
from werkbank.modules.racks.plan_models import PlanGateSite

pytestmark = pytest.mark.db

URL = f"{AP}/standorte"
ALL = [*ADMIN, *STOCK, "FortiGate.Reader"]


def own_site(world: World) -> int:
    return world.db.scalars(
        select(InventorySection.site_id)
        .join(InventoryFloor, InventoryFloor.section_id == InventorySection.id)
        .where(InventoryFloor.id == world.floor)
    ).one()


def second_site(world: World, name: str = "Standort B") -> int:
    city = world.db.scalars(
        select(InventorySite.city_id).where(InventorySite.id == own_site(world))
    ).one()
    row = InventorySite(city_id=city, name=name)
    world.db.add(row)
    world.db.commit()
    return row.id


def state(world: World, gate_id: int) -> dict[str, Any]:
    gates = world.send("get", URL)["gates"]
    return next(dict(entry) for entry in gates if entry["id"] == gate_id)


def save(world: World, gate_id: int, *site_ids: int, code: int = 200) -> Any:
    return world.send("put", URL, {"gates": [{"id": gate_id, "site_ids": site_ids}]}, code)


def runtime(world: World, gate_id: int, **values: Any) -> None:
    world.db.get_one(FgDevice, gate_id).runtime = {"model": "FG-60F", **values}
    world.db.commit()


def firewall(world: World, name: str, **more: Any) -> int:
    """Rack-Gerät; ein Modell dieser Art liefert die Werkbank nicht mit"""
    if world.db.scalars(select(RackModel.id).where(RackModel.kind == "firewall")).first() is None:
        world.send("post", "/modelle", {"name": f"{PREFIX} FW", "kind": "firewall"})
    return int(world.device(name, "firewall", **more))


def test_rack_tells_the_site(world: World, fg: int) -> None:
    world.login(ALL, "admin")
    sync(world, fg, seen("FP1", "AP-1"), seen("FP2", "AP-2"))
    assert listing(world)[1]["FP1"]["site_ids"] == []
    assert world.send("get", AP)["gate_sites"] == []
    runtime(world, fg, serial="FGT60F0000000001", hostname="fw-core")
    # Ein Gerät ohne Rack sagt nichts über den Ort
    device = firewall(world, "anders", serial="fgt60f0000000001")
    assert listing(world)[1]["FP1"]["site_ids"] == []
    spot = {"rack_id": world.rack(), "unit": 3}
    world.send("put", f"/geraete/{device}/platz", {"place": spot})
    here = own_site(world)
    assert listing(world)[1]["FP1"]["site_ids"] == [here]
    assert world.send("get", AP)["gate_sites"] == [here]
    row = everywhere(world)["AP-1"]
    color = world.db.get_one(InventorySite, here).color
    assert (row["site"], [(site["id"], site["color"]) for site in row["sites"]]) == (
        "",
        [(here, color)],
    )
    found = state(world, fg)
    assert (found["chosen"], found["detected"], found["open"]) == ([], [here], 2)


def test_rack_device_without_serial_matches_by_name(world: World, fg: int) -> None:
    world.login(ALL, "admin")
    sync(world, fg, seen("FP1", "AP-1"))
    runtime(world, fg, serial="FGT60F0000000001", hostname="fw-core")
    firewall(world, "FW-CORE", place={"rack_id": world.rack(), "unit": 3})
    assert listing(world)[1]["FP1"]["site_ids"] == [own_site(world)]


def test_cluster_in_two_racks(world: World, fg: int) -> None:
    world.login(ALL, "admin")
    sync(world, fg, seen("FP1", "AP-1"))
    peers = [{"serial": "FGT1", "hostname": "a"}, {"serial": "FGT2", "hostname": "b"}]
    runtime(world, fg, serial="FGT1", hostname="a", ha_peers=peers)
    # Schon ein Mitglied genügt
    spot = {"rack_id": world.rack(), "unit": 3}
    firewall(world, "zweite", serial="FGT2", place=spot)
    assert listing(world)[1]["FP1"]["site_ids"] == [own_site(world)]


def test_placed_points_tell_the_site_until_someone_chooses(world: World, fg: int) -> None:
    world.login(ALL, "admin")
    other = make_gate(world, "fw-zwei")
    sync(world, fg, seen("FP1", "AP-1"), seen("FP2", "AP-2"))
    sync(world, other, seen("FP3", "AP-3"))
    first = listing(world)[1]["FP1"]["id"]
    place(world, "AP-1", device={"source": "fortigate", "device_id": first})
    here, there = own_site(world), second_site(world)
    fresh = listing(world)[1]
    assert (fresh["FP2"]["site_ids"], fresh["FP3"]["site_ids"]) == ([here], [])
    # Von Hand Gewähltes gilt allein, auch mehrere Standorte
    assert save(world, fg, there) == {"changed": 1}
    assert listing(world)[1]["FP2"]["site_ids"] == [there]
    assert save(world, fg, there, here, there) == {"changed": 1}
    assert listing(world)[1]["FP2"]["site_ids"] == sorted((here, there))
    found = state(world, fg)
    assert (found["chosen"], found["detected"]) == (sorted((here, there)), [here])
    assert found["by"] and found["at"] and found["open"] == 1
    # Gleiches noch einmal ändert nichts und steht nicht im Audit-Log
    assert save(world, fg, here, there) == {"changed": 0}
    query = select(AuditLog).where(AuditLog.action == "access_point.firewall_standorte")
    log = world.db.scalars(query.order_by(AuditLog.id.desc()).limit(2)).all()
    assert log[0].details == {
        "firewall": "fw-core",
        "vorher": ["Standort B"],
        "nachher": ["Standort A", "Standort B"],
    }
    rows = everywhere(world)
    assert [site["name"] for site in rows["AP-2"]["sites"]] == ["Standort A", "Standort B"]
    assert [site["id"] for site in rows["AP-1"]["sites"]] == [here]
    sheet = str(sheet_rows(world.send("post", f"{AP}/export", {"ids": [rows["AP-2"]["id"]]})))
    assert "noch nicht eingezeichnet, vermutlich Standort A, Standort B" in sheet
    # Leer: wieder von selbst
    assert save(world, fg) == {"changed": 1}
    assert listing(world)[1]["FP2"]["site_ids"] == [here]


def test_all_or_nothing(world: World, fg: int) -> None:
    world.login(ALL, "admin")
    sync(world, fg, seen("FP1", "AP-1"))
    here = own_site(world)
    good = {"id": fg, "site_ids": [here]}
    for bad in ({"id": 2_000_000_000, "site_ids": [here]}, good, {"id": fg + 1, "site_ids": [0]}):
        world.send("put", URL, {"gates": [good, bad]}, 422)
    save(world, fg, here, 2_000_000_000, code=422)
    broken: list[Any] = [[], [{"id": fg}], [{"id": fg, "site_ids": "x"}]]
    for gates in broken:
        world.send("put", URL, {"gates": gates}, 422)
    assert world.db.scalars(select(PlanGateSite)).all() == []


def test_deleted_site_and_disabled_gate(world: World, fg: int) -> None:
    world.login(ALL, "admin")
    sync(world, fg, seen("FP1", "AP-1"))
    there = second_site(world)
    save(world, fg, there)
    world.db.delete(world.db.get_one(InventorySite, there))
    world.db.commit()
    assert state(world, fg)["chosen"] == [] and listing(world)[1]["FP1"]["site_ids"] == []
    save(world, fg, own_site(world))
    world.db.get_one(FgDevice, fg).enabled = False
    world.db.commit()
    # Ihre Geräte stehen nicht mehr zur Wahl, also gehört sie auch zu keinem Standort
    assert world.send("get", AP)["gate_sites"] == [] and world.send("get", URL)["gates"] == []


def test_only_gates_with_access_points_count(world: World, fg: int) -> None:
    world.login(ALL, "admin")
    here = own_site(world)
    runtime(world, fg, serial="FGT60F0000000001", hostname="fw-core")
    spot = {"rack_id": world.rack(), "unit": 3}
    firewall(world, "FW", serial="FGT60F0000000001", place=spot)
    assert world.send("get", AP)["gate_sites"] == []
    assert world.send("get", URL)["gates"] == []
    save(world, fg, here, code=422)
    sync(world, fg, seen("FP1", "AP-1"))
    assert world.send("get", AP)["gate_sites"] == [here]


def test_running_fetch_does_not_block(world: World, fg: int) -> None:
    """Ein Abruf schreibt die Zeile der Firewall und kann danach lange dauern"""
    world.login(ALL, "admin")
    sync(world, fg, seen("FP1", "AP-1"))
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        with engine.connect() as other:
            other.execute(update(FgDevice).where(FgDevice.id == fg).values(position=9))
            # Säße das Speichern fest, gäbe der Abruf nach drei Sekunden auf
            waited = threading.Event()

            def give_up() -> None:
                waited.set()
                other.rollback()

            timer = threading.Timer(3, give_up)
            timer.start()
            assert save(world, fg, own_site(world)) == {"changed": 1}
            timer.cancel()
            assert not waited.is_set()
            other.rollback()
    finally:
        engine.dispose()


def test_limits(world: World, fg: int) -> None:
    world.login(ALL, "admin")
    sync(world, fg, seen("FP1", "AP-1"))
    save(world, fg, *range(1, 52), code=422)
    many = [{"id": key, "site_ids": list(range(1, 51))} for key in range(1, 42)]
    world.send("put", URL, {"gates": many}, 422)
    sites = [second_site(world, f"Haus {number:02}") for number in range(12)]
    save(world, fg, *sites)
    sheet = str(sheet_rows(world.send("post", f"{AP}/export", {"ids": None})))
    assert "Haus 09 + 2 weitere" in sheet and "Haus 10" not in sheet


def test_same_name_in_two_cities(world: World, fg: int) -> None:
    world.login(ALL, "admin")
    here = own_site(world)
    city = InventoryCity(name="ZZ-Racks andere")
    world.db.add(city)
    world.db.flush()
    twin = InventorySite(city_id=city.id, name="standort a")
    world.db.add(twin)
    world.db.commit()
    names = {site["id"]: site["name"] for site in world.send("get", URL)["sites"]}
    assert names[here].startswith("Standort A, ")
    world.db.delete(twin)
    world.db.flush()
    world.db.delete(city)
    world.db.commit()


def test_rights(world: World, fg: int) -> None:
    world.login(ALL, "admin")
    sync(world, fg, seen("FP1", "AP-1"))
    here = own_site(world)
    save(world, fg, here)
    denied: list[list[str]] = [
        [*ADMIN, *STOCK],
        [*READER, *STOCK, "FortiGate.Reader"],
        [*READER, "FortiGate.Reader"],
        [*STOCK, "FortiGate.Reader"],
        ["FortiGate.Reader"],
        ["Netz.Reader", "Netz.Editor", "Netz.Admin"],
    ]
    for roles in denied:
        world.login(roles, "anders")
        world.send("get", URL, None, 403)
        save(world, fg, code=403)
    # Ohne „FortiGate“ hilft die Zuordnung trotzdem, nennt aber keine Firewall
    world.login([*ADMIN, *STOCK], "ohne-fg")
    data = world.send("get", AP)
    assert data["new_devices"][0]["site_ids"] == [here] and "fw-core" not in str(data)
    # Wer neue Geräte nicht sieht, erfährt auch nichts über die Firewalls
    world.login(READER, "leser")
    data = world.send("get", AP)
    assert (data["new_devices"], data["gate_sites"]) == ([], [])


def test_other_department_without_sight_of_new_devices(world: World, fg: int) -> None:
    """Pflegt einen Bereich und liest FortiGate, sieht neue Geräte aber nicht"""
    world.areas()
    world.login([*READER, "FortiGate.Reader"], "rack-a")
    world.send("get", URL, None, 403)
    save(world, fg, own_site(world), code=403)
    world.login(ALL, "admin")
