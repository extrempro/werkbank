"""Racks & Kabel: Kabelnummern je Art, beim Verbinden vergeben."""

import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_racks import ADMIN, EDITOR, READER, _clean
from tests.test_racks_cables import Net
from werkbank.core.models import AppSetting, AuditLog
from werkbank.modules.racks.cable_numbers import DEFAULTS, SETTING_KEY, _range
from werkbank.modules.racks.models import RackCable

pytestmark = pytest.mark.db


def _reset(db: Session) -> None:
    _clean(db)
    db.execute(delete(AppSetting).where(AppSetting.key == SETTING_KEY))
    db.commit()


@pytest.fixture
def net(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Net]:
    _reset(db_session)
    yield Net(db_session, client_for(make_app(settings_with_key(tmp_path))))
    _reset(db_session)


def connect(net: Net, a: int, b: int, code: int = 200, **more: Any) -> str:
    body = {"port_id": a, "other_id": b, **more}
    return str(net.send("post", "/kabel", body, code).get("label"))


def copper(net: Net, number: int) -> tuple[int, int]:
    """Switch und Server im selben Raum"""
    return net.pid(net.sw[0], str(number)), net.pid(net.srv, f"NIC {number}")


def ranges(net: Net) -> dict[str, dict[str, Any]]:
    return {row["kind"]: row for row in net.send("get", "/kabelnummern")["ranges"]}


def save(net: Net, code: int = 200, **more: Any) -> Any:
    row = {"kind": "kupfer", "on": True, "prefix": "CU-", "digits": 4, **more}
    return net.send("put", "/kabelnummern", {"ranges": [row]}, code)


def test_each_kind_counts_on_its_own(net: Net) -> None:
    first = copper(net, 1)
    assert net.send("get", f"/anschluesse/{first[0]}/freie")["number"] == "CU-0001"
    # Ansehen verbraucht keine Nummer
    assert net.send("get", f"/anschluesse/{first[0]}/freie")["number"] == "CU-0001"
    assert connect(net, *first) == "CU-0001"
    light = net.pid(net.sw[0], "SFP 1"), net.pid(net.pf[0], "1")
    assert connect(net, *light, label=None) == "LWL-0001"
    assert connect(net, *copper(net, 2)) == "CU-0002"
    assert net.way(first[0])["cable"]["label"] == "CU-0001"
    assert net.history(net.srv)[-1] == "Kabel an NIC 1:  → SW-1, Anschluss 1 (CU-0001)"


def test_numbers_do_not_come_back(net: Net) -> None:
    pair = copper(net, 1)
    connect(net, *pair)
    net.send("delete", f"/kabel/{net.way(pair[0])['cable']['id']}")
    assert connect(net, *pair) == "CU-0002"


def test_own_text_and_numbers_taken_by_hand(net: Net) -> None:
    assert connect(net, *copper(net, 1), label=" cu-0001 ") == "cu-0001"
    # Leer heißt: bewusst ohne
    assert connect(net, *copper(net, 2), label="") == ""
    # Von Hand vergebene Nummern lässt der Zähler aus
    assert connect(net, *copper(net, 3)) == "CU-0002"
    # Eine Nummer gibt es nur einmal, andere Texte dürfen sich wiederholen
    connect(net, *copper(net, 4), code=409, label="CU-0002")
    second = net.way(copper(net, 2)[0])["cable"]["id"]
    net.send("put", f"/kabel/{second}", {"label": "CU-0002"}, 409)
    third = net.way(copper(net, 3)[0])["cable"]["id"]
    for cable in (second, third):
        net.send("put", f"/kabel/{cable}", {"label": "Uplink"})
    net.send("put", f"/kabel/{third}", {"label": "CU-0002"})
    net.send("put", f"/kabel/{third}", {"label": "cu-0002"})


def test_change_the_scheme(net: Net) -> None:
    connect(net, *copper(net, 1))
    assert save(net, prefix="K/", digits=5)["ranges"][0]["example"] == "K/00002"
    assert connect(net, *copper(net, 2)) == "K/00002"
    # Ohne `next` bleibt der Zähler, sonst gilt der neue; nach 999 geht es weiter
    save(net, digits=3, next=999)
    assert [connect(net, *copper(net, n)) for n in (3, 4)] == ["CU-999", "CU-1000"]
    row = ranges(net)["kupfer"]
    assert (row["next"], row["example"]) == (1001, "CU-1001")
    # Kein zweites Protokoll ohne Änderung
    save(net, digits=3)
    query = select(AuditLog.details).where(AuditLog.action == "rack_kabelnummern.geaendert")
    details = list(net.db.scalars(query.order_by(AuditLog.id.desc())))
    assert details[0]["kupfer"]["nachher"]["next"] == 999


def test_switch_a_kind_off_and_on(net: Net) -> None:
    save(net, on=False)
    pair = copper(net, 1)
    assert net.send("get", f"/anschluesse/{pair[0]}/freie")["number"] == ""
    assert connect(net, *pair) == ""
    assert not ranges(net)["strom"]["on"]
    save(net, kind="strom", prefix="ST-")
    assert ranges(net)["strom"]["example"] == "ST-0001"


def test_checks(net: Net) -> None:
    for wrong in (
        {"prefix": ""},
        {"prefix": "zu-lang-1234"},
        {"prefix": "C U"},
        {"prefix": "<b>"},
        {"digits": 2},
        {"digits": 7},
        {"next": 0},
        {"next": 1_000_000},
        {"kind": "funk"},
        # Gleiches Präfix wie LWL
        {"prefix": "lwl-"},
    ):
        save(net, 422, **wrong)
    row = {"kind": "lwl", "on": True, "prefix": "L-", "digits": 4}
    net.send("put", "/kabelnummern", {"ranges": [row, row]}, 422)
    net.send("put", "/kabelnummern", {"ranges": []}, 422)
    assert ranges(net)["kupfer"]["prefix"] == "CU-"


def test_who_may_change_it(net: Net) -> None:
    assert net.send("get", "/kabelnummern")["can_edit"]
    for roles in (READER, EDITOR):
        net.login(roles, "rack-andere")
        assert not net.send("get", "/kabelnummern")["can_edit"]
        save(net, 403)
    net.login(["Netz.Reader"], "rack-netz")
    net.send("get", "/kabelnummern", None, 403)
    net.login(ADMIN)


def test_two_at_once_get_two_numbers(net: Net, tmp_path: Path) -> None:
    pairs = [copper(net, number) for number in (1, 2, 3)]
    others = [Net.__new__(Net) for _ in pairs]
    for other in others:
        other.client = client_for(make_app(settings_with_key(tmp_path)))
        other.login(ADMIN)
    found: list[str] = []
    threads = [
        threading.Thread(target=lambda o=other, p=pair: found.append(connect(o, *p)))
        for other, pair in zip(others, pairs, strict=True)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(found) == ["CU-0001", "CU-0002", "CU-0003"]
    assert net.count(RackCable) == 3


@pytest.mark.parametrize(
    "value",
    [
        None,
        "x",
        {},
        {"on": 1, "prefix": "A", "digits": 4, "next": 1},
        {"on": True, "prefix": "A", "digits": 4, "next": True},
        {"on": True, "prefix": "A B", "digits": 4, "next": 1},
        {"on": True, "prefix": "A", "digits": 4, "next": 10**60},
    ],
)
def test_broken_setting_falls_back(value: Any) -> None:
    assert _range(value, DEFAULTS["kupfer"]) == DEFAULTS["kupfer"]
