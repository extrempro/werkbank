"""Access Points auf dem Grundriss: Plätze, Tausch, Rechte, Weg zum Switch und FortiGate."""

from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import select

from tests.test_admin_settings import settings_with_key
from tests.test_racks import ADMIN, EDITOR, PREFIX, READER, STOCK, World
from tests.test_racks import world as world
from tests.xlsx_util import sheet_rows
from werkbank.core.app_settings import encrypt_secret
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.models import InventoryNumberRange, InventoryRoom
from werkbank.modules.monitoring.fortigate import collector, sample
from werkbank.modules.monitoring.fortigate.client import (
    DeviceConfig,
    FortiGateClient,
    FortiGateError,
)
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgRun
from werkbank.modules.monitoring.fortigate.normalize import access_point, fetch
from werkbank.modules.racks import access_point_sync
from werkbank.modules.racks.access_point_sync import apply, drop_orphans
from werkbank.modules.racks.access_point_view import room_at
from werkbank.modules.racks.plan_models import PlanDevice, PlanPlace

NONE = {"source": "ohne"}
AP = "/access-points"


# --- ohne Datenbank -------------------------------------------------------------------------


def test_room_at() -> None:
    def room(room_id: int, *rect: float, corners: Any = None) -> InventoryRoom:
        x, y, w, h = rect
        return InventoryRoom(id=room_id, name="R", x=x, y=y, w=w, h=h, corners=corners)

    big, small = room(1, 0, 0, 50, 50), room(2, 10, 10, 10, 10)
    corner = room(
        3, 60, 0, 20, 20, corners=[[60, 0], [80, 0], [80, 20], [70, 20], [70, 10], [60, 10]]
    )
    rooms = [big, small, corner]
    found = room_at(rooms, 15, 15)
    assert found is small and room_at(rooms, 40, 40) is big
    # Im Rechteck, aber in der ausgesparten Ecke
    assert room_at(rooms, 65, 15) is None and room_at(rooms, 75, 15) is corner
    assert room_at(rooms, 99, 99) is None


def test_shape_from_fortigate() -> None:
    row = {
        "name": "AP-012",
        "serial": "FP231F0000000012",
        "is_local": False,
        "state": "authorized",
        "status": "connected",
        "os_version": "FP231F-v7.4-build0637",
        "clients": 12,
        "board_mac": "00:00:5e:00:53:01",
        "connecting_from": "10.0.0.5",
    }
    assert access_point(row) == {
        "serial": "FP231F0000000012",
        "name": "AP-012",
        "model": "FortiAP 231F",
        "firmware": "v7.4-build0637",
        "online": True,
    }
    bare = access_point({"wtp_id": "PU421E0000000001", "name": "PU421E0000000001"})
    assert bare is not None
    assert (bare["name"], bare["model"], bare["online"]) == ("", "PU421E", False)
    for skipped in ({"is_local": True}, {"state": "discovered"}, {"serial": "", "wtp_id": None}):
        assert access_point({**row, **skipped}) is None


def _answers(answer: Any) -> Any:
    def transport(config: DeviceConfig, path: str, params: Any) -> Any:
        if path != "monitor/wifi/managed_ap":
            return sample.sample_transport(config, path, params)
        if isinstance(answer, Exception):
            raise answer
        return {"status": "success", "results": answer}

    return transport


def test_fetch_reads_access_points() -> None:
    def run(name: str, transport: Any) -> Any:
        return fetch(FortiGateClient(DeviceConfig(name, "https://fw.example.com", "x"), transport))

    core = run("fw-core", sample.sample_transport)
    assert [item["name"] for item in core.runtime["access_points"]] == [
        "AP-012",
        "AP-014",
        "AP-021",
    ]
    # Ohne WLAN-Controller fehlt nichts, ohne Leserecht steht es als Hinweis am Abruf
    edge = run("fw-edge", sample.sample_transport)
    assert edge.runtime["access_points"] is None and not any("Access" in n for n in edge.notes)
    denied = run("fw-core", _answers(FortiGateError("Kein Leserecht.")))
    assert denied.runtime["access_points"] is None
    assert "Access Points: Kein Leserecht." in denied.notes
    assert run("fw-core", _answers("Unsinn")).runtime["access_points"] is None


# --- mit Datenbank --------------------------------------------------------------------------


def place(world: World, name: str, code: int = 200, **more: Any) -> Any:
    body = {
        "name": name,
        "floor_id": world.floor,
        "position": {"x": 5, "y": 5},
        "device": NONE,
        **more,
    }
    return world.send("post", AP, body, code).get("id")


def panel(world: World, name: str = "PP-1", rack: int | None = None, unit: int = 10) -> list[int]:
    rack = rack or world.rack(f"R-{name}")
    device = world.device(name, "patchfeld", place={"rack_id": rack, "unit": unit})
    detail = world.send("get", f"/geraete/{device}")
    return [device, *(port["id"] for port in detail["ports"][0]["ports"])]


def gate(world: World, name: str = "fw-core") -> int:
    row = world.db.scalars(select(FgDevice).where(FgDevice.name == name)).first()
    if row is None:
        row = FgDevice(name=name, url="https://fw.example.com", token_encrypted="x")  # noqa: S106
        world.db.add(row)
        world.db.commit()
    return row.id


@pytest.fixture
def fg(world: World) -> Any:
    yield gate(world)
    world.db.rollback()
    for row in world.db.scalars(select(FgDevice)).all():
        world.db.delete(row)
    world.db.commit()


def seen(serial: str, name: str, online: bool = True) -> dict[str, Any]:
    return {
        "serial": serial,
        "name": name,
        "model": "FortiAP 231F",
        "firmware": "v7.4-build0637",
        "online": online,
    }


def sync(world: World, gate_id: int, *found: dict[str, Any], failed: bool = False) -> None:
    apply(world.db, gate_id, None if failed else list(found), now_utc())
    world.db.commit()


def listing(world: World) -> tuple[dict[str, Any], dict[str, Any]]:
    data = world.send("get", AP)
    return (
        {entry["name"]: entry for entry in data["places"]},
        {entry["serial"]: entry for entry in data["new_devices"]},
    )


@pytest.mark.db
def test_place_life(world: World) -> None:
    world.login([*ADMIN, *STOCK, "Standorte.Admin"])
    # „AP-“ ist im leeren Bestand das Präfix der Arbeitsplätze
    assert world.send("get", AP)["next_name"] == "WLAN-001"
    device = {"source": "hand", "model": "FortiAP 231F", "serial": "FP231F0000000001"}
    first = place(world, "WLAN-007", device=device, note="Über der Decke")
    assert world.send("get", AP)["next_name"] == "WLAN-008"
    detail = world.send("get", f"{AP}/{first}")
    assert detail["room"]["name"] in ("Server", "Verteiler", "Büro")
    assert detail["note"] == "Über der Decke" and detail["device"]["by_hand"]
    assert detail["device"]["state"] == "" and detail["history"][0]["action"] == "angelegt"
    # Derselbe Name, auch anders geschrieben
    place(world, "wlan-007", 409)
    world.send("put", f"{AP}/{first}/lage", {"x": 88.126, "y": 90})
    detail = world.send("get", f"{AP}/{first}")
    assert (detail["x"], detail["room"]) == (88.13, None)
    assert detail["history"][0]["changes"][0]["feld"] == "Lage"
    # Ohne Änderung kein Eintrag im Verlauf
    world.send("put", f"{AP}/{first}/lage", {"x": 88.13, "y": 90})
    assert len(world.send("get", f"{AP}/{first}")["history"]) == 2
    for wrong in ({"x": -1, "y": 0}, {"x": 101, "y": 0}, {"x": "NaN", "y": 1}, {"x": 5}):
        world.send("put", f"{AP}/{first}/lage", wrong, 422)
    # Etage ohne Grundriss: eintragen ohne Lage
    bare = place(world, "WLAN-008", position=None)
    assert world.send("get", f"{AP}/{bare}")["x"] is None
    world.send("delete", f"/api/inventory/floors/{world.floor}", None, 409)
    world.send("delete", f"{AP}/{first}")
    world.send("get", f"{AP}/{first}", None, 404)
    # Ein Gerät von Hand geht mit seinem Platz
    assert world.db.scalars(select(PlanDevice)).all() == []


@pytest.mark.db
def test_rights(world: World) -> None:
    own, foreign = world.areas()
    world.login(ADMIN)
    place(world, "AP-0", 422)
    a, b = place(world, "AP-1", area_id=own), place(world, "AP-2", area_id=foreign)
    fields = {"name": "AP-3", "area_id": own}

    def writes(target: int) -> list[tuple[str, str, Any]]:
        return [
            ("put", f"{AP}/{target}", fields),
            ("put", f"{AP}/{target}/lage", {"x": 1, "y": 1}),
            ("put", f"{AP}/{target}/geraet", NONE),
            ("delete", f"{AP}/{target}", None),
        ]

    # Fremder Bereich, dann ganz ohne Freigabe
    world.login(READER, "rack-a")
    for method, path, body in writes(b):
        world.send(method, path, body, 403)
    place(world, "AP-4", 403, area_id=foreign)
    world.send("put", f"{AP}/{a}", {**fields, "area_id": foreign}, 403)
    world.send("put", f"{AP}/{a}", {**fields, "area_id": None}, 422)
    data = world.send("get", AP)
    assert {entry["name"]: entry["can_edit"] for entry in data["places"]} == {
        "AP-1": True,
        "AP-2": False,
    }
    assert data["can_create"] and [area["id"] for area in data["own_areas"]] == [own]
    for roles, oid in ((EDITOR, "rack-fremd"), (["Bestand.Reader", "Bestand.Editor"], "nur-stock")):
        world.login(roles, oid)
        assert not world.send("get", AP)["can_create"]
        for method, path, body in writes(a):
            world.send(method, path, body, 403)
        place(world, "AP-4", 403, area_id=own)
        world.send("get", f"{AP}/anschluesse?floor_id={world.floor}", None, 403)
    for roles in (["Netz.Reader"], ["Doku.Nutzer"], ["Monitoring.Reader"]):
        world.login(roles, "anders")
        world.send("get", AP, None, 403)
        world.send("get", f"{AP}/{a}", None, 403)
    # Eine Freigabe für den Bereich allein reicht nicht, das Recht „Racks & Kabel“ fehlt
    world.login(["Bestand.Reader"], "rack-a")
    assert not world.send("get", f"{AP}/{a}")["can_edit"]
    world.send("delete", f"{AP}/{a}", None, 403)
    # Der Bereich bleibt, solange ein Access Point dazugehört
    world.login(["Netz.Reader", "Netz.Editor", "Netz.Admin"], "rack-netz")
    counts = {
        area["id"]: area["access_points"]
        for area in world.send("get", "/api/netz/bereiche")["areas"]
    }
    assert counts == {own: 1, foreign: 1}
    world.send("delete", f"/api/netz/bereiche/{own}", None, 409)


@pytest.mark.db
def test_firewall_name_needs_its_right(world: World, fg: int) -> None:
    world.login(ADMIN, "admin")
    sync(world, fg, seen("FP1", "AP-1"), seen("FP2", "AP-9"))
    fresh = listing(world)[1]["FP1"]["id"]
    ap = place(world, "AP-1", device={"source": "fortigate", "device_id": fresh})
    place(world, "AP-2", device={"source": "hand", "serial": "FP3"})
    # Auch die Verwaltung der Racks und der Bestand allein erfahren den Namen nicht
    for roles, login in ((ADMIN, "admin"), (STOCK, "stock"), (READER, "leser")):
        world.login(roles, login)
        found = [world.send("get", AP), world.send("get", f"{AP}/{ap}")]
        assert "fw-core" not in str(found) and found[1]["device"]["firewall"] == ""
    world.login([*ADMIN, "FortiGate.Reader"], "netz")
    assert world.send("get", f"{AP}/{ap}")["device"]["firewall"] == "fw-core"
    places, new = listing(world)
    assert places["AP-2"]["device"]["firewall"] == "" and new["FP2"]["firewall"] == "fw-core"
    # Abgeschaltet: Der Stand ist unbekannt, die Herkunft bleibt zu sehen
    world.db.get_one(FgDevice, fg).enabled = False
    world.db.commit()
    device = listing(world)[0]["AP-1"]["device"]
    assert (device["state"], device["firewall"]) == ("unbekannt", "fw-core")


@pytest.mark.db
def test_what_others_see(world: World, fg: int) -> None:
    sync(world, fg, seen("FP1", "AP-9"))
    world.db.get_one(InventoryRoom, world.rooms["Büro"]).name = "2.14 Personalrat"
    for name, x in (("Server", 20), ("Verteiler", 40)):
        world.db.get_one(InventoryRoom, world.rooms[name]).x = x
    world.db.commit()
    hardware = world.hardware("ap-1", serial="fp9")
    ports = panel_ports(world)
    device = {"source": "hand", "serial": "FP9"}
    ap = place(world, "AP-1", device=device, note="geheim", port_id=ports[1])
    world.login(STOCK, "stock")
    detail = world.send("get", f"{AP}/{ap}")
    assert detail["note"] == "geheim" and detail["hardware"]["id"] == hardware.id
    assert detail["room"]["name"] == "2.14 Personalrat"
    # Ohne „Racks & Kabel“ kein Patchfeld, auch nicht im Verlauf
    assert detail["port"] is None and "PP-1" not in str(detail)
    assert [entry["name"] for entry in world.send("get", AP)["new_devices"]] == ["AP-9"]
    world.login(READER, "leser")
    detail = world.send("get", f"{AP}/{ap}")
    assert detail["note"] is None and detail["hardware"] is None
    assert detail["room"]["name"] == "2.14" and detail["port"]["title"] == "PP-1, Anschluss 1"
    assert "geheim" not in str(detail) and "Personalrat" not in str(detail)
    data = world.send("get", AP)
    assert not data["sees_new"] and data["new_devices"] == []
    assert "geheim" not in str(data) and "Personalrat" not in str(data)
    # Wer die Notiz nicht sieht, überschreibt sie auch nicht
    world.login(EDITOR, "pflege")
    fields = {"name": "AP-1", "port_id": ports[1]}
    world.send("put", f"{AP}/{ap}", {**fields, "note": "neu"}, 422)
    world.send("put", f"{AP}/{ap}", {**fields, "needs_poe": False})
    assert world.db.scalars(select(PlanPlace.note)).one() == "geheim"
    # Neue Geräte nennt die Werkbank nur der IT, auch nicht über die Nummer
    fresh = world.db.scalars(select(PlanDevice.id).where(PlanDevice.serial == "FP1")).one()
    world.send("put", f"{AP}/{ap}/geraet", {"source": "fortigate", "device_id": fresh}, 422)


def panel_ports(world: World) -> list[int]:
    world.login(ADMIN + STOCK)
    return panel(world)


@pytest.mark.db
def test_swap(world: World, fg: int) -> None:
    sync(world, fg, seen("FP1", "AP-1"), seen("FP2", "AP-2"), seen("FP3", "AP-1"))
    own, foreign = world.areas()
    world.login(ADMIN)
    _, new = listing(world)
    assert set(new) == {"FP1", "FP2", "FP3"}

    def take(serial: str, **more: int) -> dict[str, Any]:
        return {"source": "fortigate", "device_id": new[serial]["id"], **more}

    a = place(world, "AP-1", area_id=own, device=take("FP1"))
    b = place(world, "AP-2", area_id=foreign, device=take("FP2"))
    place(world, "AP-3", 409, area_id=own, device=take("FP1"))
    assert world.db.scalars(select(PlanPlace.name).where(PlanPlace.name == "AP-3")).all() == []
    # Gleicher Name, aber das Gerät am Platz läuft: kein Vorschlag zum Tausch
    assert listing(world)[1]["FP3"]["swap_place_id"] is None
    sync(world, fg, seen("FP1", "AP-1", online=False), seen("FP2", "AP-2"), seen("FP3", "AP-1"))
    assert listing(world)[1]["FP3"]["swap_place_id"] == a
    # Zwei Plätze wechseln verlangt beide Bereiche
    world.login(READER, "rack-a")
    world.send("put", f"{AP}/{a}/geraet", take("FP2"), 403)
    world.login(ADMIN)
    # Ohne den Platz, an dem es laut Oberfläche hängt, wandert es nicht still herüber
    assert "AP-2" in world.send("put", f"{AP}/{a}/geraet", take("FP2"), 409)["detail"]
    world.send("put", f"{AP}/{a}/geraet", take("FP3", from_place_id=b), 409)
    world.send("put", f"{AP}/{a}/geraet", take("FP2", from_place_id=b))
    places, _ = listing(world)
    assert places["AP-1"]["device"]["serial"] == "FP2"
    assert places["AP-2"]["device"]["serial"] == "FP1"
    change = world.send("get", f"{AP}/{b}")["history"][0]["changes"]
    assert change == [
        {"feld": "Gerät", "vorher": "FortiAP 231F, FP2", "nachher": "FortiAP 231F, FP1"}
    ]
    # Neues Gerät an den Platz: Das alte ist wieder „noch nicht eingezeichnet“
    world.send("put", f"{AP}/{a}/geraet", take("FP3"))
    assert set(listing(world)[1]) == {"FP2"}
    # Herausnehmen und wieder einsetzen
    world.send("put", f"{AP}/{a}/geraet", NONE)
    assert listing(world)[0]["AP-1"]["device"] is None
    # Von Hand mit bekannter Seriennummer ist dasselbe Gerät, an anderem Platz ein Konflikt
    world.send("put", f"{AP}/{a}/geraet", {"source": "hand", "serial": "fp3"})
    assert not listing(world)[0]["AP-1"]["device"]["by_hand"]
    world.send("put", f"{AP}/{a}/geraet", {"source": "hand", "serial": "FP1"}, 409)
    # Von Hand eingetragen und getauscht: Das Gerät ist danach weg
    world.send("put", f"{AP}/{a}/geraet", {"source": "hand", "model": "Alt"})
    world.send("put", f"{AP}/{a}/geraet", take("FP3"))
    assert world.db.scalars(select(PlanDevice).where(PlanDevice.model == "Alt")).all() == []
    for wrong in ({"source": "hand"}, {"source": "fortigate"}, {"source": "x"}):
        world.send("put", f"{AP}/{a}/geraet", wrong, 422)
    world.send("put", f"{AP}/{a}/geraet", {"source": "fortigate", "device_id": 999999}, 422)
    # Platz löschen gibt das Gerät zurück
    world.send("delete", f"{AP}/{a}")
    assert set(listing(world)[1]) == {"FP2", "FP3"}


@pytest.mark.db
def test_sync_keeps_places(world: World, fg: int) -> None:
    sync(world, fg, seen("FP1", "AP-1"), seen("FP2", "AP-2"))
    world.login(ADMIN)
    device = {"source": "fortigate", "device_id": listing(world)[1]["FP1"]["id"]}
    place(world, "Flur", device=device)

    def state() -> str:
        return str(listing(world)[0]["Flur"]["device"]["state"])

    assert state() == "online"
    # Nicht lesbar oder leer: unbekannt, nicht „fehlt“
    for kwargs in ({"failed": True}, {}):
        sync(world, fg, seen("FP1", "AP-1"), seen("FP2", "AP-2"))
        sync(world, fg, **kwargs)
        assert state() == "unbekannt" and set(listing(world)[1]) == {"FP2"}
    sync(world, fg, seen("FP2", "AP-2"))
    assert state() == "fehlt"
    # „fehlt“ bleibt, auch wenn der nächste Abruf scheitert
    sync(world, fg, failed=True)
    assert state() == "fehlt"
    sync(world, fg, seen("FP1", "Neuer Name"))
    assert state() == "online"
    # Nicht eingezeichnet und weg: verschwindet aus der Liste; der Name des Platzes bleibt
    places, new = listing(world)
    assert new == {} and places["Flur"]["device"]["name"] == "Neuer Name"
    # Zieht auf eine zweite FortiGate um; der alte Eintrag dort zählt dann nicht mehr
    second = gate(world, "fw-edge")
    sync(world, second, seen("FP1", "AP-1"))
    sync(world, fg, seen("FP1", "AP-1", online=False))
    assert state() == "online"
    # Von Hand eingetragen und später gelesen
    by_hand = {"source": "hand", "model": "?", "serial": "fp7"}
    place(world, "Lager", device=by_hand)
    sync(world, fg, seen("FP7", "AP-7"))
    lager = listing(world)[0]["Lager"]["device"]
    assert (lager["by_hand"], lager["state"], lager["model"]) == (False, "online", "FortiAP 231F")
    # Abgeschaltete oder entfernte FortiGate: Stand unbekannt, Plätze bleiben
    world.db.get_one(FgDevice, second).enabled = False
    world.db.commit()
    assert state() == "unbekannt"
    sync(world, fg, seen("FP7", "AP-7"), seen("FP8", "AP-8"))
    world.db.delete(world.db.get_one(FgDevice, fg))
    world.db.commit()
    drop_orphans(world.db)
    places, new = listing(world)
    assert new == {} and places["Lager"]["device"]["state"] == "unbekannt"
    assert world.db.scalars(select(PlanDevice).where(PlanDevice.serial == "FP8")).all() == []


@pytest.mark.db
def test_collector_takes_them_over(world: World, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    token = encrypt_secret(settings, "geheim")
    world.db.add(FgDevice(name="fw-core", url="https://fw.example.com", token_encrypted=token))
    world.db.commit()
    try:

        def run(transport: Any = sample.sample_transport) -> FgRun:
            return collector.collect(world.db, settings, force=True, transport=transport)[0]

        assert run().ok
        world.login(ADMIN)
        _, new = listing(world)
        assert {entry["name"]: entry["state"] for entry in new.values()} == {
            "AP-012": "online",
            "AP-014": "offline",
            "AP-021": "online",
        }

        def down(config: DeviceConfig, path: str, params: Any) -> Any:
            raise FortiGateError("Nicht erreichbar.")

        # Der ganze Abruf scheitert: Stand unbekannt, nichts verschwindet
        assert not run(down).ok
        _, new = listing(world)
        assert {entry["state"] for entry in new.values()} == {"unbekannt"} and len(new) == 3
        denied = run(_answers(FortiGateError("Kein Leserecht.")))
        assert denied.ok and len(listing(world)[1]) == 3
    finally:
        world.db.rollback()
        for row in world.db.scalars(select(FgDevice)).all():
            world.db.delete(row)
        world.db.commit()


@pytest.mark.db
def test_port_and_way(world: World) -> None:
    ports = panel_ports(world)
    rack = world.send("get", "")["racks"][0]["id"]
    switch = world.device("SW-1", "switch", place={"rack_id": rack, "unit": 20})
    copper = world.send("get", f"/geraete/{switch}")["ports"][0]
    world.send("post", "/kabel", {"port_id": ports[2], "other_id": copper["ports"][4]["id"]})
    world.send("put", f"/anschluesse/{copper['ports'][4]['id']}", {"label": "", "poe": ""})
    ap = place(world, "AP-1", port_id=ports[2])
    place(world, "AP-2", 409, port_id=ports[2])
    place(world, "AP-2", 422, port_id=copper["ports"][0]["id"])
    place(world, "AP-2", 422, port_id=999999)
    # Beide Richtungen: vom Patchfeld und vom Switch
    for port in (ports[2], copper["ports"][4]["id"]):
        way = world.send("get", f"/anschluesse/{port}")
        marked = [stop["access_point"] for stop in way["stops"] if stop["access_point"]]
        assert marked == [{"id": ap, "name": "AP-1", "floor_id": world.floor}]
        assert way["poe_hint"].startswith("„AP-1“ braucht PoE, „SW-1")
    world.send("put", f"/anschluesse/{copper['ports'][4]['id']}", {"label": "", "poe": "liefert"})
    assert world.send("get", f"/anschluesse/{ports[2]}")["poe_hint"] == ""
    sockets = world.send("get", f"{AP}/anschluesse?floor_id={world.floor}")
    assert sockets[0]["same_floor"] and sockets[0]["name"] == "PP-1"
    second = sockets[0]["ports"][1]
    assert second["taken_by"] == "AP-1" and second["leads_to"].startswith("SW-1")
    assert second["poe"] == "liefert PoE"
    shown = world.send("get", f"/geraete/{ports[0]}")["ports"][0]["ports"]
    assert [port["access_point"] for port in shown[:2]] == ["", "AP-1"]
    # Hinten ist nur Platz für eins: Access Point oder Strecke
    other = panel(world, "PP-2", world.rack("V1", "Verteiler"))
    run = {"name": "S1", "a_port_id": ports[1], "b_port_id": other[1], "count": 3}
    world.send("post", "/strecken", run, 409)
    world.send("post", "/strecken", {**run, "count": 1})
    place(world, "AP-2", 422, port_id=ports[1])
    # Das Patchfeld bleibt eins, solange dort ein Access Point aufgelegt ist
    kind = {"name": "PP-1", "kind": "switch", "units": 1}
    world.send("put", f"/geraete/{ports[0]}", kind, 409)
    # Fällt der Anschluss weg, bleibt der Platz, mit Eintrag im Verlauf
    third = place(world, "AP-3", port_id=other[-1])
    world.send("post", "/geraete/bulk/preview", {"ids": [other[0]], "action": "loeschen"})
    group = world.send("get", f"/geraete/{other[0]}")["ports"][0]
    keep = {"id": group["id"], "kind": "kupfer", "count": len(other) - 2}
    world.send("put", f"/geraete/{other[0]}/anschluesse", {"groups": [keep]})
    detail = world.send("get", f"{AP}/{third}")
    assert detail["port"] is None
    assert detail["history"][0]["changes"][0]["vorher"] == f"PP-2, Anschluss {len(other) - 1}"


@pytest.mark.db
def test_delete_panel_frees_places(world: World) -> None:
    ports = panel_ports(world)
    first = place(world, "AP-1", port_id=ports[1])
    world.send("delete", f"/geraete/{ports[0]}")
    ports = panel(world, "PP-3")
    second = place(world, "AP-2", port_id=ports[1])
    body = {"ids": [ports[0]], "action": "loeschen", "count": 1}
    world.send("post", "/geraete/bulk/apply", body)
    for ap in (first, second):
        detail = world.send("get", f"{AP}/{ap}")
        assert detail["port"] is None and detail["history"][0]["changes"][0]["nachher"] == ""


@pytest.mark.db
def test_number_range(world: World) -> None:
    world.login(ADMIN + STOCK)
    workplaces = world.db.get(InventoryNumberRange, "arbeitsplatz")
    before = workplaces.prefix if workplaces else None
    url = "/api/inventory/number-ranges"

    def prefix(key: str, value: str, code: int = 200) -> Any:
        return world.send("put", f"{url}/{key}", {"prefix": value}, code)

    try:
        prefix("arbeitsplatz", "AP-")
        # „AP-“ gehört schon den Arbeitsplätzen
        assert world.send("get", AP)["next_name"] == "WLAN-001"
        prefix("access_point", "ap-", 422)
        prefix("access_point", "W5", 422)
        prefix("arbeitsplatz", "PLATZ-")
        assert world.send("get", AP)["next_name"] == "AP-001"
        rows = {row["key"]: row for row in prefix("access_point", "ACP-")}
        assert rows["access_point"]["next_number"] == "ACP-001"
        prefix("arbeitsplatz", "ACP-", 422)
        assert world.send("get", AP)["next_name"] == "ACP-001"
    finally:
        prefix("arbeitsplatz", before or "AP-", 200)


@pytest.mark.db
def test_search(world: World, fg: int) -> None:
    sync(world, fg, seen("FPNEU1", f"{PREFIX}-NEU"))
    world.login(ADMIN)
    ap = place(world, f"{PREFIX}-9", device={"source": "hand", "serial": "FPALT1"}, note=None)
    world.db.get_one(PlanPlace, ap).note = "Notizwort"
    world.db.commit()

    def hits(query: str) -> list[tuple[str, str]]:
        found = world.send("get", f"/api/search?q={query}")["hits"]
        return [(hit["title"], hit["link"]) for hit in found if hit["kind"] == "Access Point"]

    link = f"/bestand/standorte/etage/{world.floor}?ap={ap}"
    assert hits("FPALT1") == [(f"{PREFIX}-9", link)]
    assert hits("FPNEU1") == [(f"{PREFIX}-NEU", "/bestand/standorte")]
    world.login(READER, "leser")
    assert hits("FPALT1") and not hits("FPNEU1") and not hits("Notizwort")
    world.login(STOCK, "stock")
    assert hits("FPALT1") and hits("FPNEU1") and hits("Notizwort")
    world.login(["Netz.Reader"], "netz")
    assert not hits("FPALT1") and not hits("FPNEU1")


# --- Nachprüfung: Befunde des unabhängigen Prüfers ---------------------------------------------


def test_shape_drops_control_characters() -> None:
    row = {"name": "a\x00b\u202e\ud800\n c", "serial": "FP1\x00", "os_version": "FP231F-v7.4\x00"}
    shaped = access_point(row)
    assert shaped is not None
    assert (shaped["serial"], shaped["name"], shaped["firmware"]) == ("FP1", "ab c", "v7.4")
    assert access_point({"serial": "İX", "name": "x"}) is None


def test_too_many_access_points_are_refused() -> None:
    answer = [{"serial": f"FP{number}"} for number in range(10_001)]
    config = DeviceConfig("fw-core", "https://fw.example.com", "x")
    fetched = fetch(FortiGateClient(config, _answers(answer)))
    assert fetched.runtime["access_points"] is None
    assert any("Mehr als 10000" in note for note in fetched.notes)


@pytest.mark.db
def test_broken_answer_stops_only_that_gate(world: World, tmp_path: Path) -> None:
    """Ein NUL-Zeichen scheitert erst in der Datenbank; die anderen Geräte sind trotzdem dran."""
    settings = settings_with_key(tmp_path)
    token = encrypt_secret(settings, "geheim")
    for name in ("fw-core", "fw-edge"):
        world.db.add(FgDevice(name=name, url="https://fw.example.com", token_encrypted=token))
    world.db.commit()

    def transport(config: DeviceConfig, path: str, params: Any) -> Any:
        answer = sample.sample_transport(config, path, params)
        if config.name == "fw-core" and path == "cmdb/firewall/policy":
            rows = [{**row, "comments": "a\x00b"} for row in answer["results"]]
            return {**answer, "results": rows}
        return answer

    try:
        runs = collector.collect(world.db, settings, force=True, transport=transport)
        assert sorted(run.ok for run in runs) == [False, True]
    finally:
        world.db.rollback()
        for row in world.db.scalars(select(FgDevice)).all():
            world.db.delete(row)
        world.db.commit()


@pytest.mark.db
def test_sync_edge_cases(world: World, fg: int, monkeypatch: pytest.MonkeyPatch) -> None:
    world.login(ADMIN)

    def states() -> dict[str, str]:
        world.db.expire_all()
        return {row.serial: row.state for row in world.db.scalars(select(PlanDevice))}

    # Doppelt in einer Antwort: online gewinnt, egal in welcher Reihenfolge
    sync(world, fg, seen("FP1", "AP-1"), seen("fp1", "AP-1", online=False))
    assert list(states().values()) == ["online"]
    # Die erste FortiGate ist abgeschaltet: Jetzt zählt die zweite
    second = gate(world, "fw-edge")
    world.db.get_one(FgDevice, fg).enabled = False
    world.db.commit()
    sync(world, second, seen("FP1", "AP-1", online=False))
    assert list(states().values()) == ["offline"]
    # Scheitert die Übernahme, gilt der alte Stand nicht als aktuell
    monkeypatch.setattr(access_point_sync, "apply", lambda *_: 1 / 0)
    access_point_sync.sync_access_points(world.db, second, [], now_utc())
    assert list(states().values()) == ["unbekannt"]


@pytest.mark.db
def test_unknown_state_suggests_no_swap(world: World, fg: int) -> None:
    second = gate(world, "fw-edge")
    sync(world, fg, seen("FP1", "AP-1"))
    world.login(ADMIN)
    device = {"source": "fortigate", "device_id": listing(world)[1]["FP1"]["id"]}
    place(world, "AP-1", device=device)
    sync(world, fg, failed=True)
    sync(world, second, seen("FP9", "AP-1"))
    assert listing(world)[1]["FP9"]["swap_place_id"] is None


@pytest.mark.db
def test_note_cannot_be_guessed(world: World) -> None:
    world.login([*ADMIN, *STOCK])
    ap = place(world, "AP-1", note="Schlüssel liegt am Empfang")
    world.login(ADMIN)
    for note in ("", "falsch", "Schlüssel liegt am Empfang"):
        body = {"name": "AP-1", "note": note}
        world.send("put", f"{AP}/{ap}", body, 422)
    world.send("put", f"{AP}/{ap}", {"name": "AP-1", "note": None})


@pytest.mark.db
def test_panel_keeps_its_kind_and_must_be_mounted(world: World) -> None:
    world.login(ADMIN)
    device, port, *_ = panel(world)
    ap = place(world, "AP-1", port_id=port)
    group = world.send("get", f"/geraete/{device}")["ports"][0]
    changed = {
        "groups": [
            {
                "id": group["id"],
                "kind": "lwl",
                "prefix": group["prefix"],
                "count": len(group["ports"]),
                "side": group["side"],
                "rows": group["rows"],
            }
        ]
    }
    detail = world.send("put", f"/geraete/{device}/anschluesse", changed, 409)["detail"]
    assert "AP-1" in str(detail)
    # Ausgebaut: Der Anschluss ist wieder frei, das steht im Verlauf, und er lässt sich nicht wählen
    world.send("put", f"/geraete/{device}/platz", {"place": None})
    history = world.send("get", f"{AP}/{ap}")["history"][0]["changes"]
    assert listing(world)[0]["AP-1"]["port"] is None and history[0]["nachher"] == ""
    world.send("put", f"{AP}/{ap}", {"name": "AP-1", "port_id": port}, 422)


@pytest.mark.db
def test_same_serial_in_odd_letters(world: World) -> None:
    world.login(ADMIN)
    place(world, "AP-1", device={"source": "hand", "serial": "İX"})
    place(world, "AP-2", 409, device={"source": "hand", "serial": "İx"})


# --- Liste über alle Standorte ----------------------------------------------------------------


def everywhere(world: World) -> dict[str, dict[str, Any]]:
    return {entry["name"]: entry for entry in world.send("get", f"{AP}/liste")}


@pytest.mark.db
def test_list_follows_the_way_to_the_switch(world: World, fg: int) -> None:
    ports = panel_ports(world)
    rack = world.send("get", "")["racks"][0]["id"]
    far = panel(world, "PP-2", world.rack("V1", "Verteiler"))
    near = panel(world, "PP-3", rack, 30)
    switch = world.device("SW-1", "switch", place={"rack_id": rack, "unit": 20})
    copper = [port["id"] for port in world.send("get", f"/geraete/{switch}")["ports"][0]["ports"]]
    # Direkt zum Switch, durch eine Strecke in den anderen Raum, Strecke ohne Kabel am Ende
    world.send("post", "/kabel", {"port_id": ports[1], "other_id": copper[0]})
    run = {"name": "S1", "a_port_id": near[1], "b_port_id": far[1], "count": 2}
    world.send("post", "/strecken", run)
    world.send("post", "/kabel", {"port_id": ports[2], "other_id": near[1]})
    world.send("post", "/kabel", {"port_id": ports[3], "other_id": near[2]})
    core = world.device(
        "SW-2", "switch", place={"rack_id": world.rack("V2", "Verteiler"), "unit": 5}
    )
    core_port = world.send("get", f"/geraete/{core}")["ports"][0]["ports"][4]["id"]
    world.send("post", "/kabel", {"port_id": far[1], "other_id": core_port})
    for number in (1, 2, 3, 4):
        place(world, f"AP-{number}", port_id=ports[number])
    place(world, "AP-5")
    rows = everywhere(world)
    ends = [(rows[f"AP-{n}"]["uplink"] or {}).get("title") for n in (1, 2, 3, 4, 5)]
    assert ends == ["SW-1, Anschluss 1", "SW-2, Anschluss 5", None, None, None]
    assert rows["AP-3"]["port"]["title"] == "PP-1, Anschluss 3" and rows["AP-5"]["port"] is None
    # Der einzige Abschnitt des Standorts steht nicht dabei
    assert rows["AP-1"]["site"] and rows["AP-1"]["section"] == ""


@pytest.mark.db
def test_list_rights_and_export(world: World, fg: int) -> None:
    world.db.get_one(InventoryRoom, world.rooms["Büro"]).name = "2.14 Personalrat"
    for name, x in (("Server", 20), ("Verteiler", 40)):
        world.db.get_one(InventoryRoom, world.rooms[name]).x = x
    world.db.commit()
    world.login([*ADMIN, *STOCK, "FortiGate.Reader"], "admin")
    sync(world, fg, seen("FP1", "AP-1"), seen("FP2", "AP-9", online=False))
    devices = {serial: entry["id"] for serial, entry in listing(world)[1].items()}
    source = {"source": "fortigate", "device_id": devices["FP1"]}
    first = place(world, "AP-1", device=source, note="geheim")
    place(world, "AP-2")
    rows = everywhere(world)
    assert (rows["AP-9"]["id"], rows["AP-9"]["floor_id"]) == (-devices["FP2"], None)
    assert rows["AP-9"]["can_place"] and not rows["AP-1"]["can_place"]
    assert rows["AP-1"]["device"]["firewall"] == "fw-core" and "geheim" not in str(rows)

    def export(ids: list[int] | None) -> list[list[str]]:
        return sheet_rows(world.send("post", f"{AP}/export", {"ids": ids}))

    head, *found = export(None)
    assert "Firewall" in head and [row[0] for row in found] == ["AP-1", "AP-2", "AP-9"]
    assert "fw-core" in found[0] and "2.14 Personalrat" in found[0] and "offline" in found[2]
    assert "kein Gerät" in found[1] and "geheim" not in str(found)
    # Platz und Gerät mit derselben Nummer bleiben auseinander
    assert [row[0] for row in export([first])[1:]] == ["AP-1"]
    assert [row[0] for row in export([-devices["FP2"]])[1:]] == ["AP-9"]
    assert len(export([])) == 1
    query = select(AuditLog).where(AuditLog.action == "access_point.exportiert")
    log = world.db.scalars(query.order_by(AuditLog.id.desc()).limit(4)).all()
    assert [entry.details for entry in log] == [{"anzahl": n} for n in (0, 1, 1, 3)]
    for wrong in ({"ids": ["x"]}, {"ids": [2**40]}):
        world.send("post", f"{AP}/export", wrong, 422)
    # Neue Geräte sehen, aber keinen Bereich pflegen: kein „Platz wählen“
    world.login([*READER, *STOCK], "sieht")
    assert not everywhere(world)["AP-9"]["can_place"]
    # Nur „Racks & Kabel“: ohne Firewall, ohne Nutzung des Büros, ohne neue Geräte
    world.login(READER, "leser")
    rows = everywhere(world)
    assert set(rows) == {"AP-1", "AP-2"} and rows["AP-1"]["device"]["firewall"] == ""
    sheet = export([first, -devices["FP2"]])
    assert "Firewall" not in sheet[0] and len(sheet) == 2
    for shown in (str(rows), str(sheet)):
        assert not any(word in shown for word in ("fw-core", "Personalrat", "geheim"))
    # Der Bestand allein sieht keine Patchfelder und Switches, also auch diese Liste nicht
    for roles in (STOCK, ["Netz.Reader"], ["FortiGate.Reader"], ["Standorte.Admin"]):
        world.login(roles, "anders")
        world.send("get", f"{AP}/liste", None, 403)
        world.send("post", f"{AP}/export", {"ids": None}, 403)
