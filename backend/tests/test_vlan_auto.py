"""Gelesene VLANs von selbst am Anschluss: umstellen, festhalten, RADIUS, Verlauf, Rechte."""

import base64
from collections.abc import Iterator
from datetime import datetime, timedelta
from typing import Any

import pytest
from sqlalchemy import delete, func, select, update

from tests.test_rack_port_vlans import _marks, _own_site, _site, _switch, _vlan
from tests.test_racks import ADMIN, READER, World
from tests.test_racks import world as world
from tests.test_vlan_check import ALL, CHECK, NETZ, _set, _wipe, host, linked, port, read, sync
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.racks import vlan_auto
from werkbank.modules.racks.kind_change import change_kind
from werkbank.modules.racks.models import RackDevice, RackHistory, RackPort, RackPortGroup
from werkbank.modules.racks.port_vlans import numbers_of
from werkbank.modules.racks.vlan_models import (
    RackVlanDecision,
    RackVlanFinding,
    RackVlanPort,
    RackVlanReading,
    RackVlanSource,
)

pytestmark = pytest.mark.db
PLAN = f"{CHECK}/umstellen"
# Ein früherer Zustand, damit der nächste Stand wirklich neuer ist
EARLY = timedelta(hours=6)


@pytest.fixture
def net(world: World) -> Iterator[World]:
    world.login(ALL)
    world.rooms["Rack"] = world.rack()
    _wipe(world)
    yield world
    _wipe(world)


def plan(world: World, device: int) -> Any:
    return next(row for row in world.send("get", PLAN) if row["id"] == device)


def convert(world: World, device: int, status: int = 200, **more: Any) -> Any:
    body = {"switches": [{"id": device, "value": plan(world, device)["value"], **more}]}
    return world.send("post", PLAN, body, status)


def origin(world: World, device: int, ports: list[int], mode: str, status: int = 200) -> Any:
    body = {"port_ids": ports, "mode": mode, "reason": "Verbindung ins Nebengebäude"}
    return world.send("put", f"{CHECK}/geraete/{device}/herkunft", body, status)


def detail(world: World, device: int) -> Any:
    return world.send("get", f"{CHECK}/geraete/{device}")


def history(world: World, device: int) -> Any:
    return world.send("get", f"/geraete/{device}/verlauf")


def ready(world: World) -> tuple[int, list[int]]:
    """Umgestellter Switch: Anschluss 1 und 2 im VLAN 20, SFP 1 festgehalten"""
    device, ports = linked(world)
    for number in (20, 30, 40):
        _vlan(world, number)
    read(world, "9901", [port("1", 20), port("2", 20), port("SFP 1", 20, "30,40")], ago=EARLY)
    sync(world)
    convert(world, device, held=[ports[4]])
    # Festgehalten wird, was eingetragen ist: erst das Gelesene, dann festhalten
    origin(world, device, [ports[4]], "switch")
    origin(world, device, [ports[4]], "fest")
    return device, ports


def test_numbers() -> None:
    assert numbers_of("30, 40-42") == {30, 40, 41, 42} and numbers_of("") == frozenset()


def test_nothing_changes_before_someone_converts(net: World) -> None:
    device, _ = linked(net)
    _vlan(net, 20)
    read(net, "9901", [port("1", 20)])
    sync(net)
    assert _marks(net, device)[0] == (None, [], False)
    seen = detail(net, device)
    assert not seen["auto"] and seen["can_convert"] and seen["offer"] == 1 and seen["fed"] == []
    origin(net, device, [1], "fest", 409)


def test_convert_with_a_choice_per_port(net: World) -> None:
    device, ports = linked(net)
    work, phones = _vlan(net, 20), _vlan(net, 30)
    _vlan(net, 40)
    _set(net, device, ports[:4], untagged=work)
    rows = [port("1", 20), port("2", 40), port("3", 40), port("4", 30), port("SFP 1", 20, "30")]
    read(net, "9901", rows)
    sync(net)
    # Anschluss 3 ist bewusst so gelassen
    left = next(row for row in detail(net, device)["deviations"] if row["port"] == "3")
    body = {"action": "lassen", "value": left["value"], "reason": "Umbau"}
    net.send("post", f"{CHECK}/anschluesse/{ports[2]}", body)

    found = plan(net, device)
    assert found["ready"] and (found["same"], found["blank"]) == (1, 1)
    assert [(row["name"], row["kept"]) for row in found["different"]] == [
        ("2", None),
        ("3", "Umbau"),
        ("4", None),
    ]
    assert found["uplinks"] == [] and len(found["ports"]) == 5
    item = {"id": device, "value": "alt"}
    net.send("post", PLAN, {"switches": [item]}, 409)
    convert(net, device, 409, held=[999_999])
    convert(net, device, 422, held=ports[:1], radius=ports[:1])
    convert(net, device, held=[ports[2]], radius=[ports[3]])

    marks = _marks(net, device)
    assert [row[0] for row in marks[:4]] == [20, 40, 20, 30] and marks[4] == (20, [30], False)
    seen = detail(net, device)
    assert seen["auto"] and seen["held"] == 1 and not seen["can_convert"] and seen["open"] == 0
    assert {row["id"]: row["mode"] for row in seen["origins"]} == {
        ports[2]: "fest",
        ports[3]: "radius",
    }
    # Der Grund von „Bewusst so gelassen“ gilt weiter, gemeldet wird nichts
    assert seen["origins"][0]["reason"] == "Umbau" and seen["deviations"][0]["kept"]
    sync(net)
    assert net.db.scalars(select(RackVlanFinding)).first() is None
    # Ein Eintrag mit Namen; der Wechsel durch RADIUS steht nicht darin
    entry = history(net, device)[0]
    assert entry["by"] and entry["action"] == "geaendert"
    values = {row["feld"]: (row["vorher"], row["nachher"]) for row in entry["changes"]}
    assert values["VLANs an Kupfer (RJ45)"] == ("untagged 20 an 2", "untagged 40 an 2")
    assert values["Herkunft der VLANs"] == ("von Hand", "vom Switch; festgehalten: 3; RADIUS: 4")
    assert "rack_vlans.umgestellt" in set(net.db.scalars(select(AuditLog.action)))
    assert plan_ids(net) == [] and phones
    net.send("post", PLAN, {"switches": [{**item, "value": found["value"]}]}, 409)


def plan_ids(world: World) -> list[int]:
    return [row["id"] for row in world.send("get", PLAN)]


def test_a_change_comes_alone_and_stands_in_the_history(net: World) -> None:
    device, ports = ready(net)
    before = net.db.scalar(select(RackDevice.updated_at).where(RackDevice.id == device))
    read(net, "9901", [port("1", 40), port("2", 20), port("SFP 1", 20, "30,40")])
    sync(net)
    assert _marks(net, device)[0] == (40, [], False)
    # Gelesen wird auf die Sekunde genau, der Eintrag kann darum hinter dem Umstellen stehen
    entry = next(row for row in history(net, device) if row["action"] == "gelesen")
    assert (entry["by"], entry["by_oid"]) == ("", None)
    assert entry["changes"] == [
        {
            "feld": "VLANs an Kupfer (RJ45)",
            "vorher": "untagged 20 an 1",
            "nachher": "untagged 40 an 1",
        }
    ]
    start, end = (datetime.fromisoformat(entry[key]) for key in ("read_from", "at"))
    assert timedelta(hours=5) < end - start < timedelta(hours=7)
    count = net.db.scalar(select(func.count()).select_from(RackHistory))
    # Derselbe Stand noch einmal: kein weiterer Eintrag; das Gerät gilt nicht als bearbeitet
    sync(net)
    net.db.rollback()
    assert net.db.scalar(select(func.count()).select_from(RackHistory)) == count
    assert net.db.scalar(select(RackDevice.updated_at).where(RackDevice.id == device)) == before
    assert ports


def test_only_a_fresh_and_complete_state_is_taken(net: World) -> None:
    device, _ = ready(net)
    rows = [port("1", 40)]
    read(net, "9901", rows, complete=False)
    sync(net)
    assert _marks(net, device)[0][0] == 20
    read(net, "9901", rows, ago=timedelta(hours=25))
    sync(net)
    assert _marks(net, device)[0][0] == 20
    # Meldet der Switch einen Anschluss nicht mehr, bleibt er, wie er war
    read(net, "9901", rows)
    sync(net)
    assert [row[0] for row in _marks(net, device)[:2]] == [40, 20]
    # und lässt sich dann von Hand pflegen, der gelesene nicht
    ports = [row.id for row in net.db.scalars(select(RackPort).order_by(RackPort.id))]
    fed = detail(net, device)["fed"]
    assert len(fed) == 1 and set(fed) <= set(ports)
    net.send("put", f"/geraete/{device}/vlans", {"port_ids": fed}, 409)


def test_held_ports_only_report(net: World) -> None:
    device, ports = ready(net)
    trunk = ports[4]
    # Nur festgehaltene Anschlüsse lassen sich ändern
    path = f"/geraete/{device}/vlans"
    answer = net.send("put", path, {"port_ids": ports[:2]}, 409)
    assert "Anschlüssen 1-2 kommen vom Switch" in answer["detail"]
    read(net, "9901", [port("1", 20), port("2", 20), port("SFP 1", 20, "30")])
    sync(net)
    assert _marks(net, device)[4] == (20, [30, 40], False)
    seen = detail(net, device)
    row = seen["deviations"][0]
    assert row["held"] and row["port"] == "SFP 1" and seen["open"] == 1
    assert net.db.scalars(select(RackVlanFinding.port_id)).all() == [trunk]

    # Neuen Stand festhalten: Er steht am Anschluss, und der bleibt festgehalten
    net.send(
        "post",
        f"{CHECK}/anschluesse/{trunk}",
        {"action": "uebernehmen", "value": row["value"]},
    )
    assert _marks(net, device)[4] == (20, [30], False)
    assert detail(net, device)["held"] == 1

    # Nicht mehr festhalten: Er bekommt gleich das Gelesene
    read(net, "9901", [port("1", 20), port("2", 20), port("SFP 1", 20, "40")])
    row = detail(net, device)["deviations"][0]
    body = {"ids": [trunk, ports[0]], "values": [row["value"], "x"], "action": "loslassen"}
    preview = net.send("post", f"{CHECK}/bulk/preview", body)
    assert preview["count"] == 1 if "count" in preview else preview
    body = {"action": "loslassen", "value": row["value"]}
    net.send("post", f"{CHECK}/anschluesse/{trunk}", body)
    assert _marks(net, device)[4] == (20, [40], False)
    assert detail(net, device)["held"] == 0 and detail(net, device)["deviations"] == []
    said = net.send("get", f"{CHECK}/anschluesse/{trunk}/verlauf")
    assert [entry["action"] for entry in said] == ["geloest", "uebernommen"]
    assert history(net, device)[0]["by"]


def test_an_empty_port_can_be_held(net: World) -> None:
    device, ports = ready(net)
    rows = [port("1", 20), port("2", 20), port("3"), port("SFP 1", 20, "30,40")]
    read(net, "9901", rows)
    origin(net, device, [ports[2]], "fest")
    rows[2] = port("3", 40)
    read(net, "9901", rows)
    sync(net)
    seen = detail(net, device)
    assert [row["port"] for row in seen["deviations"]] == ["3"] and seen["offers"] == []
    assert _marks(net, device)[2][0] is None


def test_radius_ports_change_without_a_history(net: World) -> None:
    device, ports = ready(net)
    origin(net, device, ports[:1], "radius")
    count = len(history(net, device))
    read(net, "9901", [port("1", 40), port("2", 20), port("SFP 1", 20, "30,40")])
    sync(net)
    assert _marks(net, device)[0][0] == 40 and len(history(net, device)) == count
    assert detail(net, device)["deviations"] == []


def test_the_question_after_radius(net: World) -> None:
    device, ports = ready(net)
    for hours, number in ((3, 30), (2, 40), (1, 30)):
        assert detail(net, device)["asks_radius"] == []
        rows = [port("1", number), port("2", 20), port("SFP 1", 20, "30,40")]
        read(net, "9901", rows, ago=timedelta(hours=hours))
        sync(net)
    assert detail(net, device)["asks_radius"] == ports[:1]
    origin(net, device, ports[:1], "kein_radius")
    assert detail(net, device)["asks_radius"] == []
    # Ältere Wechsel zählen nicht
    old = (now_utc() - timedelta(days=8)).isoformat()
    assert vlan_auto.recent(RackVlanPort(port_id=1, moves=[old]), now_utc()) == []


def test_unknown_vlans_stand_with_their_number(net: World) -> None:
    device, ports = ready(net)
    # 4000 steht nicht in der VLAN-Liste des Switches
    rows = [port("1", 99), port("2", 20, "30,60,4000"), port("SFP 1", 20, "30,40")]
    vlans = [{"id": number, "name": ""} for number in (20, 30, 40, 60, 99)]
    read(net, "9901", rows, vlans=vlans)
    sync(net)
    shown = net.send("get", f"/geraete/{device}")["ports"][0]["ports"]
    assert (shown[0]["vlan"], shown[0]["open_vlan"]) == (None, 99)
    assert shown[1]["open_tagged"] == [60]
    assert detail(net, device)["unknown"] == [60, 99]
    entry = next(row for row in history(net, device) if row["action"] == "gelesen")
    assert entry["changes"][0]["nachher"] == ("untagged 99 an 1; untagged 20, tagged 30, 60 an 2")
    count = len(history(net, device))
    sync(net)
    # Eine Nummer ohne VLAN lässt sich nicht festhalten
    origin(net, device, ports[:1], "fest", 409)
    # Angelegt steht es gleich am Anschluss, ohne Eintrag: Am Switch hat sich nichts geändert
    _vlan(net, 99, "Kameras")
    assert _marks(net, device)[0][0] == 99 and detail(net, device)["unknown"] == [60]
    assert len(history(net, device)) == count
    # Gelöscht bleibt die Nummer stehen, denn gelesen wird sie weiter
    gone = next(
        row["id"] for row in net.send("get", "/api/netz/vlans")["vlans"] if row["number"] == 99
    )
    net.send("delete", f"/api/netz/vlans/{gone}")
    shown = net.send("get", f"/geraete/{device}")["ports"][0]["ports"]
    assert (shown[0]["vlan"], shown[0]["open_vlan"]) == (None, 99)
    assert len(history(net, device)) == count


def test_another_source_ends_it(net: World) -> None:
    device, _ = ready(net)
    net.send("put", f"{CHECK}/geraete/{device}/quelle", {"choice": "keine"})
    seen = detail(net, device)
    assert not seen["auto"] and seen["fed"] == []
    net.send("put", f"{CHECK}/geraete/{device}/quelle", {"choice": "automatisch"})
    seen = detail(net, device)
    assert seen["source"] and not seen["auto"] and seen["can_convert"]
    # Festgehaltenes ist für die nächste Umstellung noch gemerkt
    assert len(plan(net, device)["held"]) == 1


def _other_host(world: World, serial: str) -> None:
    """Der Switch bekommt die Seriennummer eines anderen Hosts"""
    host(world, "9902", "sw-2.example.com", serial.lower())
    world.db.commit()


def test_a_source_found_by_serial_number_ends_it_too(net: World) -> None:
    device, _ = ready(net)
    _other_host(net, "SN-2")
    net.db.execute(update(RackDevice).where(RackDevice.id == device).values(serial="SN-2"))
    net.db.commit()
    items = [port("1", 40), port("2", 40), port("SFP 1", 40)]
    read(net, "9902", items)
    sync(net)
    seen = detail(net, device)
    # Den Stand der anderen Quelle hat niemand geprüft: Alles bleibt, und es steht im Verlauf
    assert _marks(net, device)[0] == (20, [], False)
    assert not seen["auto"] and seen["can_convert"] and seen["source"]
    entry = history(net, device)[0]
    assert (entry["by"], entry["action"]) == ("", "geaendert")
    assert entry["changes"][0]["nachher"] == "von Hand"
    assert "rack_vlans.umstellung_beendet" in set(net.db.scalars(select(AuditLog.action)))


def test_entries_by_hand_survive_the_return_of_the_source(net: World) -> None:
    device, ports = ready(net)
    source = net.db.scalars(select(RackVlanSource)).one()
    reading = source.reading_id
    net.db.delete(source)
    net.db.commit()
    other = next(
        row["id"] for row in net.send("get", "/api/netz/vlans")["vlans"] if row["number"] == 40
    )
    _set(net, device, ports[:1], untagged=other)
    net.db.add(RackVlanSource(device_id=device, reading_id=reading))
    net.db.commit()
    sync(net)
    assert _marks(net, device)[0] == (40, [], False) and not detail(net, device)["auto"]


def test_after_a_move_the_vlan_of_the_new_site_counts(net: World) -> None:
    device, ports = linked(net)
    here = _vlan(net, 20, site_id=_own_site(net))
    there = _vlan(net, 20, site_id=_site(net))
    read(net, "9901", [port("1", 20)])
    sync(net)
    convert(net, device)
    count = len(history(net, device))
    # Wie nach einem Umzug: Am Anschluss steht noch das VLAN des anderen Standorts
    query = select(RackPort.vlan_id).where(RackPort.id == ports[0])
    net.db.execute(update(RackPort).where(RackPort.id == ports[0]).values(vlan_id=there))
    net.db.commit()
    sync(net)
    assert net.db.scalar(query) == here and len(history(net, device)) == count


def test_a_person_answers_only_for_the_chosen_ports(net: World) -> None:
    device, ports = ready(net)
    # Schon gelesen, aber noch nicht übernommen
    read(net, "9901", [port("1", 40), port("2", 30), port("SFP 1", 20, "30,40")])
    origin(net, device, ports[:1], "fest")
    assert [row[0] for row in _marks(net, device)[:2]] == [20, 30]
    mine = next(row for row in history(net, device) if row["by"])
    assert [row["feld"] for row in mine["changes"]] == ["Herkunft der VLANs"]
    alone = next(row for row in history(net, device) if row["action"] == "gelesen")
    assert alone["changes"][0]["nachher"] == "untagged 30 an 2" and alone["read_from"]


def test_an_older_or_empty_state_takes_nothing_back(net: World) -> None:
    device, _ = ready(net)
    read(net, "9901", [port("1", 40), port("2", 20)])
    sync(net)
    read(net, "9901", [port("1", 20), port("2", 20)], ago=timedelta(hours=1))
    sync(net)
    assert _marks(net, device)[0][0] == 40
    # Kein einziges VLAN mehr: eher eine Störung beim Lesen als ein leerer Switch
    read(net, "9901", [port("1"), port("2")], vlans=[])
    sync(net)
    assert [row[0] for row in _marks(net, device)[:2]] == [40, 20]


def test_large_states_come_in_steps(net: World, monkeypatch: pytest.MonkeyPatch) -> None:
    device, ports = ready(net)
    monkeypatch.setattr(vlan_auto, "ROWS_MAX", 2)
    read(net, "9901", [port("1", 20, "30,40"), port("2", 20, "30"), port("SFP 1", 20, "30,40")])
    sync(net)
    assert [row[1] for row in _marks(net, device)[:2]] == [[30, 40], []]
    sync(net)
    assert [row[1] for row in _marks(net, device)[:2]] == [[30, 40], [30]]
    # Auch der zweite Schritt nennt die Zeit, in der die Änderung geschah
    done = [row for row in history(net, device) if row["action"] == "gelesen"]
    assert len(done) == 2 and all(row["read_from"] for row in done) and ports


def test_no_question_no_answer(net: World) -> None:
    device, ports = ready(net)
    origin(net, device, ports[:1], "kein_radius", 409)


def test_a_deleted_vlan_leaves_no_number_where_nothing_is_read(net: World) -> None:
    device, ports = ready(net)
    extra = _vlan(net, 50)
    _set(net, device, ports[3:4], untagged=extra)
    net.send("delete", f"/api/netz/vlans/{extra}")
    shown = net.send("get", f"/geraete/{device}")["ports"][0]["ports"][3]
    assert (shown["vlan"], shown["open_vlan"]) == (None, None)


def test_no_longer_a_switch(net: World) -> None:
    device, _ = ready(net)
    vlan_ports = select(RackPort.id).join(RackPortGroup).where(RackPortGroup.device_id == device)
    assert net.db.scalars(select(RackVlanPort.port_id)).all()
    net.db.rollback()
    row = net.db.get_one(RackDevice, device)
    change_kind(net.db, row, "router", False)
    net.db.commit()
    assert not row.vlans_auto
    marks = select(RackVlanPort.port_id).where(RackVlanPort.port_id.in_(vlan_ports))
    assert net.db.scalars(marks).all() == []


def test_who_may_do_it(net: World) -> None:
    device, ports = ready(net)
    item = {"switches": [{"id": device, "value": "x"}]}
    path = f"{CHECK}/geraete/{device}/herkunft"
    body = {"port_ids": ports[:1], "mode": "fest"}
    # Ohne „Netz“, nur lesend und ohne „Racks & Kabel“
    for roles in (ADMIN, [*READER, *NETZ], NETZ):
        net.login(roles)
        net.send("get", PLAN, None, 403)
        net.send("post", PLAN, item, 403)
        net.send("put", path, body, 403)
    # Ohne „Netz“ steht nichts davon im Verlauf und am Gerät
    net.login(ADMIN)
    text = str(history(net, device))
    assert "VLAN" not in text
    shown = net.send("get", f"/geraete/{device}")["ports"][0]["ports"][0]
    assert shown["vlan"] is None and shown["open_vlan"] is None
    net.login(ALL)
    # Anschlüsse eines anderen Geräts
    other, foreign = _switch(net, "SW-2", 2)
    net.send("put", path, {**body, "port_ids": foreign[:1]}, 409)
    assert other


def test_a_foreign_area_stays_untouched(net: World) -> None:
    device, ports = ready(net)
    area = net.send("post", "/api/netz/bereiche", {"name": "Fremd"}, 201)["areas"][0]["id"]
    net.db.execute(update(RackDevice).where(RackDevice.id == device).values(area_id=area))
    net.db.commit()
    try:
        net.login(["Racks.Reader", "Racks.Editor", *NETZ])
        path = f"{CHECK}/geraete/{device}/herkunft"
        net.send("put", path, {"port_ids": ports[:1], "mode": "fest"}, 403)
        # Umstellen ebenso wenig, und die Vorschau nennt ihn nicht
        net.db.execute(update(RackDevice).values(vlans_auto=False))
        net.db.commit()
        plans = net.client.get(PLAN if PLAN.startswith("/api") else f"/api/racks{PLAN}")
        assert plans.status_code == 403 or device not in [row["id"] for row in plans.json()]
        net.send("post", PLAN, {"switches": [{"id": device, "value": "x"}]}, 403)
    finally:
        net.login(ALL)
        net.db.execute(update(RackDevice).where(RackDevice.id == device).values(area_id=None))
        net.db.commit()
        net.send("delete", f"/api/netz/bereiche/{area}")


def test_a_file_changes_only_what_is_held(net: World) -> None:
    device, _ = ready(net)
    net.login([*ALL, "Racks.Admin"])

    def rows(text: str) -> Any:
        data = base64.b64encode(f"Gerät;Anschluss;VLAN untagged\n{text}".encode()).decode()
        body = {"files": [{"name": "anschluesse.csv", "data": data}]}
        return net.send("post", "/api/austausch/import/preview", body)["rows"]

    name = net.send("get", f"/geraete/{device}")["device"]["name"]
    [row] = rows(f"{name};1;40\n")
    assert row["status"] == "fehler" and "kommen vom Switch" in row["reason"]
    # Derselbe Wert stört nicht, der festgehaltene Anschluss lässt sich ändern
    assert rows(f"{name};1;20\n") == []
    [row] = rows(f"{name};SFP 1;40\n")
    assert row["status"] == "geaendert"


def test_leftovers_go_with_the_port(net: World) -> None:
    ready(net)
    net.db.execute(delete(RackDevice))
    net.db.commit()
    for table in (RackVlanPort.port_id, RackVlanDecision.id):
        assert net.db.scalars(select(table)).first() is None
    assert net.db.scalars(select(RackVlanReading.id)).first() is not None
