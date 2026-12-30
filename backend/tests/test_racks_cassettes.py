"""Racks & Kabel: Kassettenrahmen, jede Kassette ein Patchkabel mit eigener Nummer."""

import base64
import os
import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any, get_args

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, delete, inspect, select, text
from sqlalchemy.orm import Session

from tests.conftest import BACKEND_DIR
from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_racks import ADMIN, EDITOR, READER, _clean
from tests.test_racks_cables import Net
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AppSetting, AuditLog
from werkbank.modules.racks import cassettes
from werkbank.modules.racks.cable_numbers import SETTING_KEY
from werkbank.modules.racks.cassette_link import by_label
from werkbank.modules.racks.models import (
    CABLE_COLORS,
    CASSETTE_CABLES,
    CASSETTE_REACH,
    FRAME,
    RackCable,
    RackCassette,
)

pytestmark = pytest.mark.db


class Frame(Net):
    """Dazu ein Rahmen im ersten Rack, direkt über dem Server"""

    def __init__(self, db: Session, client: Any) -> None:
        super().__init__(db, client)
        self.frame = self.device("KR-1", FRAME, place={"rack_id": self.racks[0], "unit": 10})

    def insert(self, slots: list[int], code: int = 200, **more: Any) -> Any:
        body = {"slots": slots, "cable": "cat6a-utp", "length": 180, "color": "blau", **more}
        return self.send("post", f"/geraete/{self.frame}/kassetten", body, code)

    def view(self) -> dict[str, Any]:
        return dict(self.send("get", f"/geraete/{self.frame}/kassetten"))

    def slot(self, number: int) -> dict[str, Any]:
        return dict(next(row for row in self.view()["cassettes"] if row["slot"] == number))

    def copper(self, number: int) -> tuple[int, int]:
        return self.pid(self.sw[0], str(number)), self.pid(self.srv, f"NIC {number}")

    def pull(self, slot: int, port: int, code: int = 200, **more: Any) -> Any:
        """Steckt die Kassette zwischen Switch und Server"""
        a, b = self.copper(port)
        body = {"port_id": a, "other_id": b, "cassette_id": self.slot(slot)["id"], **more}
        return self.send("post", "/kabel", body, code)

    def seen(self) -> list[str]:
        return [
            f"{c['feld']}: {c['vorher']} → {c['nachher']}"
            for item in self.send("get", f"/geraete/{self.frame}/verlauf")
            for c in item["changes"]
            if "assette" in c["feld"]
        ]


@pytest.fixture
def net(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Frame]:
    def reset() -> None:
        _clean(db_session)
        db_session.execute(delete(AppSetting).where(AppSetting.key == SETTING_KEY))
        db_session.commit()

    reset()
    yield Frame(db_session, client_for(make_app(settings_with_key(tmp_path))))
    reset()


def test_choices_match_the_model() -> None:
    assert set(get_args(cassettes.Cable)) == set(CASSETTE_CABLES)
    assert set(get_args(cassettes.Length)) == set(CASSETTE_REACH)
    assert set(get_args(cassettes.Color)) == set(CABLE_COLORS)


def test_migration_up_and_down(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        with engine.begin() as db:
            db.execute(text("DELETE FROM rack_models WHERE name = 'MIGTEST Rahmen'"))
            db.execute(
                text(
                    "INSERT INTO rack_models (name, kind, units, half_depth, ports)"
                    " VALUES ('MIGTEST Rahmen', 'kassettenrahmen', 1, false, '[]'::jsonb)"
                )
            )
        command.downgrade(cfg, "0208-1")
        assert "rack_cassettes" not in inspect(engine).get_table_names()
        with engine.begin() as db:
            kinds = "SELECT kind FROM rack_models WHERE name = 'MIGTEST Rahmen'"
            assert db.scalar(text(kinds)) == "kabelfuehrung"
            db.execute(text("DELETE FROM rack_models WHERE name = 'MIGTEST Rahmen'"))
        command.upgrade(cfg, "head")
        assert "rack_cassettes" in inspect(engine).get_table_names()
    finally:
        command.upgrade(cfg, "head")
        engine.dispose()


def test_insert_with_numbers(net: Frame) -> None:
    assert net.view()["numbers"] == {"kupfer": "CU-0001", "lwl": "LWL-0001"}
    assert net.insert([3, 1, 2]) == {"count": 3}
    net.insert([24], cable="om4-lc-sc", length=250, color="violett")
    view = net.view()
    assert [(c["slot"], c["label"]) for c in view["cassettes"]] == [
        (1, "CU-0001"),
        (2, "CU-0002"),
        (3, "CU-0003"),
        (24, "LWL-0001"),
    ]
    last = view["cassettes"][-1]
    assert (last["cable_text"], last["length_text"], last["reach"]) == (
        "OM4, LC auf SC",
        "2,5 m",
        46,
    )
    assert last["color_text"] == "Violett" and last["ends"] == [] and not last["defect"]
    # Eingezogene Kassetten halten ihre Nummer; auch lose Kabel gehen daran vorbei
    assert view["numbers"]["kupfer"] == "CU-0004"
    a, b = net.copper(1)
    assert net.send("post", "/kabel", {"port_id": a, "other_id": b})["label"] == "CU-0004"
    # Belegt, außerhalb, unbekannt
    net.insert([2, 4], 409)
    for slots in ([0], [25], []):
        net.insert(slots, 422)
    net.insert([5], 422, color="pink")
    net.insert([5], 422, cable="cat5")
    net.insert([5], 422, length=100)
    assert len(net.view()["cassettes"]) == 4
    assert "Kassette 1:  → CU-0001, Cat.6a UTP, 1,8 m, Blau" in net.seen()


def test_own_numbers(net: Frame) -> None:
    """Steht schon etwas auf den Kassetten, wird es übernommen."""
    net.insert([1], label=" K 17 ")
    net.insert([2], label="CU-0001")
    net.insert([3, 4], 422, label="K 18")
    # Eine Nummer nach Vorgabe gibt es nur einmal, egal ob an Kabel oder Kassette
    net.insert([3], 409, label="cu-0001")
    net.insert([3])
    assert [c["label"] for c in net.view()["cassettes"]] == ["K 17", "CU-0001", "CU-0002"]
    a, b = net.copper(1)
    net.plug(a, b, "CU-0002", 409)
    cable = net.plug(a, b, "CU-0050")
    row = net.slot(3)
    base = {"cable": "cat6a-stp", "length": 80, "color": "gelb"}
    net.send("put", f"/kassetten/{row['id']}", {**base, "label": "CU-0050"}, 409)
    net.send("put", f"/kabel/{cable}", {"label": "CU-0001"}, 409)
    net.send("put", f"/kassetten/{row['id']}", {**base, "label": "K 19"})
    row = net.slot(3)
    assert (row["label"], row["cable"], row["length"], row["color"]) == (
        "K 19",
        "cat6a-stp",
        80,
        "gelb",
    )
    # Ohne Angabe bleibt die Nummer
    assert net.send("put", f"/kassetten/{row['id']}", base) == {"count": 0}


def test_plug_and_pull(net: Frame) -> None:
    net.insert([1, 2, 3])
    net.insert([4], cable="om4-lc-lc")
    a = net.copper(1)[0]
    free = net.send("get", f"/anschluesse/{a}/freie")
    assert [(f["name"], f["unit"], len(f["cassettes"])) for f in free["frames"]] == [
        ("KR-1", 10, 4)
    ]
    assert (free["rack_id"], free["devices"][0]["unit"]) == (net.racks[0], 1)
    made = net.pull(1, 1)
    assert made["label"] == "CU-0001"
    # Kein Halt im Weg: Die Kassette ist das Kabel
    way = net.way(a)
    ref = {"id": net.slot(1)["id"], "device_id": net.frame, "device": "KR-1", "slot": 1}
    assert [stop["device"] for stop in way["stops"]] == ["SW-1", "SRV-1"]
    assert way["stops"][1]["via"]["cassette"] == ref and way["cable"]["cassette"] == ref
    row = net.slot(1)
    assert sorted(end["title"] for end in row["ends"]) == ["SRV-1, NIC 1", "SW-1, Anschluss 1"]
    assert row["cable_id"] == made["id"] and row["can_unplug"]
    listed = net.send("get", "/kabel")["cables"][0]
    assert listed["cassette"] == ref
    sheet = sheet_rows(net.send("post", "/kabel/export", {"ids": None}))
    assert "KR-1, Kassette 1" in sheet[1]
    # Belegt und falsche Art
    net.pull(1, 2, 409)
    net.pull(4, 2, 409)
    a2, b2 = net.copper(2)
    net.send("post", "/kabel", {"port_id": a2, "other_id": b2, "cassette_id": 2_000_000_000}, 409)
    # Umbenennen gilt für Kabel und Kassette
    net.send("put", f"/kabel/{made['id']}", {"label": "K 1"})
    assert net.slot(1)["label"] == "K 1"
    net.send("delete", f"/kabel/{made['id']}")
    row = net.slot(1)
    assert (row["label"], row["cable_id"], row["ends"]) == ("K 1", None, [])
    assert net.pull(1, 3)["label"] == "K 1"
    assert net.count(RackCassette) == 4 and net.count(RackCable) == 1
    first = "SRV-1, NIC 1 nach SW-1, Anschluss 1"
    assert f"Kabel aus Kassette 1:  → {first}" in net.seen()
    assert f"Kabel aus Kassette 1: {first} → " in net.seen()


def test_swap_defect_and_remove(net: Frame) -> None:
    net.insert([1, 2])
    cable = net.pull(1, 1)["id"]
    row = net.slot(1)
    # Steckt sie, bleibt die Verbindung, das Kabel heißt neu
    assert net.send("post", f"/kassetten/{row['id']}/tausch", {"label": "CU-0001"}) == {
        "label": "CU-0003"
    }
    # Zwei zugleich: Der zweite sieht noch die alte Nummer
    net.send("post", f"/kassetten/{row['id']}/tausch", {"label": "CU-0001"}, 409)
    # Ohne Nummer im Auftrag bleibt sie, wie sie inzwischen ist
    red = {"cable": "cat6a-utp", "length": 180, "color": "rot"}
    net.send("put", f"/kassetten/{row['id']}", red)
    assert net.slot(1)["label"] == "CU-0003"
    assert (
        net.slot(1)["cable_id"] == cable
        and net.way(net.copper(1)[0])["cable"]["label"] == "CU-0003"
    )
    assert "SRV-1, NIC 1 (CU-0001) → SRV-1, NIC 1 (CU-0003)" in net.history(net.sw[0])[0]
    base = {"cable": "om4-lc-lc", "length": 180, "color": "blau"}
    net.send("put", f"/kassetten/{row['id']}", base, 409)
    net.send("put", f"/kassetten/{row['id']}/defekt", {"defect": True}, 409)
    net.send("delete", f"/kassetten/{row['id']}", None, 409)
    # Defekte lassen sich nicht stecken und stehen nicht zur Wahl
    other = net.slot(2)["id"]
    net.send("put", f"/kassetten/{other}/defekt", {"defect": True})
    assert net.send("put", f"/kassetten/{other}/defekt", {"defect": True}) == {"count": 0}
    net.pull(2, 2, 409)
    assert net.send("get", f"/anschluesse/{net.copper(2)[0]}/freie")["frames"] == []
    net.send("post", f"/kassetten/{other}/tausch", {"label": "CU-0002"})
    assert (net.slot(2)["defect"], net.slot(2)["label"]) == (False, "CU-0004")
    net.send("delete", f"/kassetten/{other}")
    net.send("delete", f"/kassetten/{other}", None, 404)
    assert [c["slot"] for c in net.view()["cassettes"]] == [1]
    net.db.rollback()
    actions = set(net.db.scalars(select(AuditLog.action).where(AuditLog.action.like("rack_kass%"))))
    assert {f"rack_kassette.{a}" for a in ("eingesetzt", "getauscht", "gemeldet", "entnommen")} <= (
        actions
    )


def test_assign_existing_cables(net: Frame) -> None:
    # Zwischen Switch und Server liegen 39 Höheneinheiten: Dafür braucht es die lange
    net.insert([1, 2, 9], length=250)
    net.insert([3])
    ids = [net.plug(*net.copper(n), label) for n, label in ((2, "CU-0031"), (1, ""), (3, "Uplink"))]
    # Führt aus dem Rack heraus oder hat keine passende Art: bleibt lose
    light = net.plug(net.pid(net.sw[0], "SFP 1"), net.pid(net.pf[0], "1"))
    assert net.view()["loose"] == 4
    path = f"/geraete/{net.frame}/kassetten"
    rows = {row["id"]: row for row in net.send("get", f"{path}/kabel")}
    slots = {c["id"]: c["slot"] for c in net.view()["cassettes"]}
    assert [slots.get(rows[key]["cassette_id"]) for key in (*ids, light)] == [2, 1, 9, None]
    assert rows[ids[0]]["label"] == "CU-0031"
    pairs = [{"cassette_id": rows[key]["cassette_id"], "cable_id": key} for key in ids[:2]]
    double = [pairs[0], {**pairs[1], "cassette_id": pairs[0]["cassette_id"]}]
    net.send("post", f"{path}/zuordnen", {"pairs": double}, 422)
    net.send("post", f"{path}/zuordnen", {"pairs": [pairs[0], pairs[0]]}, 422)
    wrong = [{"cassette_id": pairs[0]["cassette_id"], "cable_id": light}]
    net.send("post", f"{path}/zuordnen", {"pairs": wrong}, 409)
    assert net.send("post", f"{path}/zuordnen", {"pairs": pairs}) == {"count": 2}
    net.send("post", f"{path}/zuordnen", {"pairs": pairs}, 409)
    assert net.way(net.copper(2)[0])["cable"]["label"] == "CU-0002"
    assert net.count(RackCable) == 4 and net.view()["loose"] == 2
    assert net.history(net.srv)[0].endswith("(CU-0031) → SW-1, Anschluss 2 (CU-0002)")


def test_connect_from_the_cassette(net: Frame) -> None:
    net.insert([1])
    net.plug(*net.copper(1))
    devices = net.send("get", f"/kassetten/{net.slot(1)['id']}/anschluesse")
    assert [d["name"] for d in devices] == ["SRV-1", "SW-1"]
    assert [p["name"] for p in devices[0]["ports"]] == ["NIC 2", "NIC 3", "NIC 4"]
    net.send("get", "/kassetten/2000000000/anschluesse", None, 404)
    net.send("put", f"/geraete/{net.frame}/platz", {"place": None})
    net.send("get", f"/kassetten/{net.slot(1)['id']}/anschluesse", None, 409)
    net.pull(1, 2, 409)


def test_frame_leaves_or_goes(net: Frame) -> None:
    """Ohne den Rahmen steckt auch das Kabel nicht mehr."""
    net.insert([1, 2])
    net.pull(1, 1)
    room = f"/raum/{net.rooms['Server']}/kabel"
    seen = net.send("get", room)["frames"]
    assert [(f["id"], [c["slot"] for c in f["cassettes"]]) for f in seen] == [(net.frame, [1, 2])]
    # Umsetzen im selben Raum ändert nichts
    here = {"rack_id": net.racks[0], "unit": 12}
    net.send("put", f"/geraete/{net.frame}/platz", {"place": here})
    assert net.count(RackCable) == 1
    preview = {"ids": [net.frame], "action": "ausbauen"}
    assert "1 Kabel" in str(net.send("post", "/geraete/bulk/preview", preview))
    net.send("put", f"/geraete/{net.frame}/platz", {"place": {"rack_id": net.racks[1], "unit": 12}})
    assert net.count(RackCable) == 0 and net.slot(1)["label"] == "CU-0001"
    net.send("put", f"/geraete/{net.frame}/platz", {"place": here})
    net.pull(1, 1)
    net.send("put", f"/geraete/{net.frame}/platz", {"place": None})
    assert net.count(RackCable) == 0
    net.send("put", f"/geraete/{net.frame}/platz", {"place": here})
    net.pull(2, 1)
    # Fällt ein Ende weg, ist die Kassette wieder frei
    net.send("delete", f"/geraete/{net.srv}")
    assert net.slot(2)["cable_id"] is None
    net.send("delete", f"/geraete/{net.frame}")
    assert net.count(RackCassette) == 0


def test_rack_moves_only_without_cables_to_others(net: Frame) -> None:
    """Der Rahmen sitzt im Nachbarrack: Das Kabel hält beide Racks im Raum."""
    second = net.rack("A2")
    net.send("put", f"/geraete/{net.frame}/platz", {"place": {"rack_id": second, "unit": 5}})
    net.insert([1])
    net.pull(1, 1)
    body = {"room_id": net.rooms["Verteiler"], "name": "A2", "units": 42}
    net.send("put", f"/rack/{second}", body, 409)
    net.send("put", f"/rack/{net.racks[0]}", {**body, "name": "A1"}, 409)


def test_frame_has_no_ports(net: Frame) -> None:
    group = {"groups": [{"kind": "kupfer", "count": 24}]}
    net.send("put", f"/geraete/{net.frame}/anschluesse", group, 422)
    model = {"name": "RACKTEST Rahmen", "kind": FRAME, "units": 1, "ports": group["groups"]}
    net.send("post", "/modelle", model, 422)
    base = {"units": 1, "name": "SRV-1", "kind": FRAME}
    net.send("put", f"/geraete/{net.srv}", base, 409)
    net.insert([1])
    net.send("put", f"/geraete/{net.frame}", {**base, "name": "KR-1", "kind": "blende"}, 409)
    # Kassetten gibt es nur hier
    net.send("get", f"/geraete/{net.srv}/kassetten", None, 422)
    net.send("get", "/geraete/2000000000/kassetten", None, 404)
    net.send("delete", f"/kassetten/{net.slot(1)['id']}")
    net.send("put", f"/geraete/{net.frame}", {**base, "name": "KR-1", "kind": "blende"})


def test_file_finds_the_cassette_by_its_number(net: Frame) -> None:
    """Beim Einlesen steht nur die Bezeichnung da."""
    net.insert([1])
    net.db.rollback()
    kind, room = "kupfer", net.rooms["Server"]
    found = by_label(net.db, "cu-0001", kind, room)
    assert found is not None and found.slot == 1
    for label, wrong_kind, place in (
        ("CU-0002", kind, room),
        ("CU-0001", "lwl", room),
        ("CU-0001", kind, net.rooms["Verteiler"]),
        ("", kind, room),
    ):
        assert by_label(net.db, label, wrong_kind, place) is None


CABLE_HEAD = "Von Gerät;Von Anschluss;Nach Gerät;Nach Anschluss;Bezeichnung"


def _read_in(net: Frame, port: int, label: str) -> tuple[str, str]:
    """Liest ein Kabel aus einer Datei ein; liefert Stand und Grund aus der Vorschau"""
    text = f"{CABLE_HEAD}\nSW-1;{port};SRV-1;NIC {port};{label}\n"
    files = [{"name": "k.csv", "data": base64.b64encode(text.encode()).decode()}]
    path = "/api/austausch/import"
    [row] = net.send("post", f"{path}/preview", {"files": files})["rows"]
    if row["status"] != "fehler":
        body = {"files": files, "rows": {row["key"]: row["digest"]}}
        net.send("post", f"{path}/apply", body)
    return row["status"], row["reason"]


def test_file_never_doubles_a_cassette(net: Frame) -> None:
    net.insert([1, 2, 3])
    cable = net.pull(1, 1)["id"]
    # Kabel aus Kassette 1 auf die Nummer von Kassette 2: Fehler in der Zeile
    status, reason = _read_in(net, 1, "CU-0002")
    assert status == "fehler" and "hat schon eine Kassette" in reason
    # Eine freie Bezeichnung geht, auch die Kassette heißt so, mit Verlauf am Rahmen
    _read_in(net, 1, "Neu")
    assert (net.slot(1)["label"], net.slot(1)["cable_id"]) == ("Neu", cable)
    assert "Nummer von Kassette 1: CU-0001 → Neu" in net.seen()
    # Neues Kabel mit der Nummer einer freien Kassette, dann ein loses, das so umbenannt wird
    _read_in(net, 2, "CU-0002")
    loose = net.plug(*net.copper(3), "lose")
    _read_in(net, 3, "CU-0003")
    assert net.slot(2)["cable_id"] and net.slot(3)["cable_id"] == loose
    assert net.count(RackCable) == 3


def test_assign_keeps_the_label_without_a_number(net: Frame) -> None:
    net.insert([1], label="", length=250)
    cable = net.plug(*net.copper(1), "Alt 7")
    pairs = {"pairs": [{"cassette_id": net.slot(1)["id"], "cable_id": cable}]}
    net.send("post", f"/geraete/{net.frame}/kassetten/zuordnen", pairs)
    assert net.slot(1)["label"] == "Alt 7" == net.way(net.copper(1)[0])["cable"]["label"]


def test_export(net: Frame) -> None:
    net.insert([1, 2])
    net.pull(1, 1)
    rows = sheet_rows(net.send("post", f"/geraete/{net.frame}/kassetten/export"))
    assert rows[0][:2] == ["Platz", "Nummer"]
    assert "gesteckt" in rows[1] and "SRV-1, NIC 1" in rows[1] and "frei" in rows[2]


def test_rights(net: Frame) -> None:
    """Den Rahmen pflegt, wer sein Gerät pflegt; stecken darf, wer ein Ende pflegt."""
    net.insert([1, 2])
    cassette = net.slot(1)["id"]
    path = f"/geraete/{net.frame}/kassetten"
    base = {"cable": "cat6a-utp", "length": 180, "color": "blau"}
    writes: list[tuple[str, str, Any]] = [
        ("post", path, {**base, "slots": [5]}),
        ("post", f"{path}/zuordnen", {"pairs": [{"cassette_id": cassette, "cable_id": 1}]}),
        ("put", f"/kassetten/{cassette}", base),
        ("post", f"/kassetten/{cassette}/tausch", {"label": "CU-0001"}),
        ("put", f"/kassetten/{cassette}/defekt", {"defect": True}),
        ("delete", f"/kassetten/{cassette}", None),
    ]
    reads: list[tuple[str, str, Any]] = [
        ("get", path, None),
        ("get", f"{path}/kabel", None),
        ("post", f"{path}/export", None),
    ]
    choose = f"/kassetten/{cassette}/anschluesse"
    net.login(READER, "kassette-lesen")
    assert not net.view()["can_edit"] and not net.view()["can_connect"]
    for method, where, body in reads:
        net.send(method, where, body)
    for method, where, body in [*writes, ("get", choose, None)]:
        net.send(method, where, body, 403)
    net.login(["Netz.Reader", "Bestand.Editor"], "kassette-fremd")
    for method, where, body in [*writes, *reads, ("get", choose, None)]:
        net.send(method, where, body, 403)
    net.login(EDITOR, "kassette-pflege")
    assert net.view()["can_edit"] and net.view()["can_connect"]
    net.send("post", f"/kassetten/{cassette}/tausch", {"label": "CU-0001"})


def test_areas(net: Frame) -> None:
    a, b = net.areas()
    net.login(ADMIN, "rack-chef")
    net.insert([1, 2, 3])
    loose = net.plug(*net.copper(2), "lose")
    base = {"kind": "server", "units": 1}
    net.send("put", f"/geraete/{net.srv}", {**base, "name": "SRV-1", "area_id": a})
    sw = {"kind": "switch", "units": 1, "name": "SW-1", "area_id": b}
    net.send("put", f"/geraete/{net.sw[0]}", sw)
    frame = {"kind": FRAME, "units": 1, "name": "KR-1"}
    net.send("put", f"/geraete/{net.frame}", {**frame, "area_id": b})
    cassette = net.slot(1)["id"]
    net.login(READER, "rack-a")
    # Fremder Rahmen: stecken geht mit einem eigenen Ende, ändern nicht
    net.insert([5], 403)
    assert not net.view()["can_edit"] and net.view()["can_connect"]
    net.send("post", f"/kassetten/{cassette}/tausch", {"label": "CU-0001"}, 403)
    cable = net.pull(1, 1)["id"]
    # Die Nummer gehört zur Kassette: Umbenennen darf nur, wer den Rahmen pflegt
    shown = net.way(net.copper(1)[1])["cable"]
    assert shown["can_edit"] and not shown["can_rename"]
    row = next(row for row in net.send("get", "/kabel")["cables"] if row["id"] == cable)
    assert row["can_edit"] and not row["can_rename"]
    net.send("put", f"/kabel/{cable}", {"label": "Anders"}, 403)
    assert net.slot(1)["label"] == "CU-0001"
    first = net.send("get", f"/kassetten/{net.slot(3)['id']}/anschluesse")
    assert [d["name"] for d in first] == ["SRV-1"]
    net.send("delete", f"/kabel/{cable}")
    # Eigener Rahmen, aber beide Enden fremd: kein Stecken, kein Zuordnen
    net.login(ADMIN, "rack-chef")
    net.send("put", f"/geraete/{net.frame}", {**frame, "area_id": a})
    net.send("put", f"/geraete/{net.srv}", {**base, "name": "SRV-1", "area_id": b})
    net.login(READER, "rack-a")
    net.pull(1, 1, 403)
    path = f"/geraete/{net.frame}/kassetten"
    assert net.send("get", f"{path}/kabel") == [] and net.view()["loose"] == 0
    pairs = {"pairs": [{"cassette_id": cassette, "cable_id": loose}]}
    net.send("post", f"{path}/zuordnen", pairs, 409)
    assert net.way(net.copper(2)[0])["cable"]["label"] == "lose"


def test_two_pull_the_same_cassette(net: Frame) -> None:
    net.insert([1])
    cassette = net.slot(1)["id"]
    bodies = [
        dict(zip(("port_id", "other_id"), net.copper(n), strict=True), cassette_id=cassette)
        for n in (1, 2, 3)
    ]
    codes: list[int] = []

    def pull(body: dict[str, int]) -> None:
        codes.append(net.client.post("/api/racks/kabel", json=body, headers=HEADERS).status_code)

    threads = [threading.Thread(target=pull, args=(body,)) for body in bodies]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(codes) == [200, 409, 409] and net.count(RackCable) == 1
