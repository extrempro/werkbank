"""Rolle der Rack-Geräte: Pflege in den Stammdaten, Zuordnung, Import und NetBox."""

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_exchange import ALL, _clean_all
from tests.test_exchange_netbox import FILES, NetBox
from tests.test_racks import EDITOR, PREFIX, READER, STOCK
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import InventoryRackRole
from werkbank.modules.racks.models import RackDevice, RackHistory

pytestmark = pytest.mark.db
URL = "/api/inventory/rack-roles"


@pytest.fixture
def nb(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[NetBox]:
    def clean() -> None:
        _clean_all(db_session)
        db_session.execute(delete(InventoryRackRole))
        db_session.commit()

    clean()
    yield NetBox(db_session, client_for(make_app(settings_with_key(tmp_path))))
    clean()


def _role(nb: NetBox, name: str) -> int:
    rows = nb.send("post", URL, {"name": name}, 201)["rack_roles"]
    return next(int(row["id"]) for row in rows if row["name"] == name)


def _only(nb: NetBox) -> Any:
    return nb.send("get", "/geraete")["devices"][0]


def test_maintained_in_master_data(nb: NetBox) -> None:
    nb.login([*EDITOR, *STOCK])
    core = _role(nb, "Core-Switch")
    nb.send("post", URL, {"name": "core-switch"}, 409)
    nb.send("post", URL, {"name": "  "}, 422)
    nb.send("post", URL, {"name": "x" * 81}, 422)
    device = nb.device("SW-1", "switch", role_id=core)
    shown = nb.send("get", "/api/inventory/master-data")["rack_roles"]
    assert shown == [{"id": core, "name": "Core-Switch", "used": 1}]
    # Verwendet: umbenennen ja, löschen nein
    nb.send("put", f"{URL}/{core}", {"name": "Kern-Switch"})
    assert _only(nb)["role"] == {"id": core, "name": "Kern-Switch"}
    nb.send("delete", f"{URL}/{core}", None, 409)
    nb.send("delete", f"/geraete/{device}")
    nb.send("delete", f"{URL}/{core}")
    nb.send("delete", f"{URL}/{core}", None, 404)
    nb.send("put", f"{URL}/{core}", {"name": "Neu"}, 404)
    actions = set(nb.db.scalars(select(AuditLog.action).where(AuditLog.object_type == "rackrolle")))
    assert {action.rsplit(".", 1)[-1] for action in actions} == {
        "rackrolle_angelegt",
        "rackrolle_geaendert",
        "rackrolle_geloescht",
    }


def test_name_is_unique_for_the_import_and_at_the_same_time(nb: NetBox) -> None:
    nb.login(STOCK)
    # Der Import vergleicht ohne Groß und klein, auch bei „ß“
    _role(nb, "Straßen-Switch")
    nb.send("post", URL, {"name": "STRASSEN-SWITCH"}, 409)
    for number in range(3):
        names = [f"Rolle {number}", f"ROLLE {number}"] * 2
        with ThreadPoolExecutor(len(names)) as pool:
            codes = list(
                pool.map(
                    lambda name: (
                        nb.client.post(URL, json={"name": name}, headers=HEADERS).status_code
                    ),
                    names,
                )
            )
        assert sorted(codes) == [201, 409, 409, 409]


def test_only_the_inventory_maintains(nb: NetBox) -> None:
    nb.login(STOCK)
    core = _role(nb, "Core-Switch")
    # Auch „Racks & Kabel: Verwalten“ pflegt die Stammdaten nicht; Lesen im Bestand genügt nicht
    for roles in (["Racks.Reader", "Racks.Editor", "Racks.Admin"], ["Bestand.Reader"]):
        nb.login(roles, "rack-rollen")
        nb.send("post", URL, {"name": "Neu"}, 403)
        nb.send("put", f"{URL}/{core}", {"name": "Neu"}, 403)
        nb.send("delete", f"{URL}/{core}", None, 403)
    # Wer Racks liest, sieht die Rollen zur Auswahl
    nb.login(READER, "rack-leser")
    assert nb.send("get", "/modelle")["roles"] == [{"id": core, "name": "Core-Switch"}]
    assert nb.send("get", "/geraete")["roles"] == [{"id": core, "name": "Core-Switch"}]


def test_at_the_device(nb: NetBox) -> None:
    nb.login([*EDITOR, *STOCK])
    core, access = _role(nb, "Core-Switch"), _role(nb, "Access-Switch")
    device = nb.device("SW-1", "switch")
    assert _only(nb)["role"] is None
    nb.device("SW-2", "switch", 422, role_id=2_000_000_000)
    body = {"name": "SW-1", "kind": "switch", "units": 1}
    nb.send("put", f"/geraete/{device}", {**body, "role_id": core})
    nb.send("put", f"/geraete/{device}", {**body, "role_id": 2_000_000_000}, 422)
    # Eine vor dem Update geöffnete Seite schickt keine Rolle: Die bisherige bleibt
    nb.send("put", f"/geraete/{device}", body)
    assert nb.send("get", f"/geraete/{device}")["device"]["role"]["name"] == "Core-Switch"
    # Mehrere auf einmal
    bulk = {"ids": [device], "action": "rolle", "value": access}
    sample = nb.send("post", "/geraete/bulk/preview", bulk)["samples"][0]
    assert (sample["before"], sample["after"]) == ("Core-Switch", "Access-Switch")
    assert nb.send("post", "/geraete/bulk/apply", bulk)["affected"] == 1
    assert nb.send("post", "/geraete/bulk/apply", bulk)["affected"] == 0
    nb.send("post", "/geraete/bulk/preview", {**bulk, "value": 2_000_000_000}, 422)
    # Entfernen nur ausdrücklich, nicht durch eine vergessene Angabe
    nb.send("post", "/geraete/bulk/apply", {"ids": [device], "action": "rolle"}, 422)
    nb.send("post", "/bulk/preview", bulk, 422)
    # Suche und Excel
    hits = nb.send("get", "/api/search?q=access-switch")
    assert "Access-Switch" in str(hits) and f"/bestand/racks/geraete/{device}" in str(hits)
    head, row = sheet_rows(nb.send("post", "/geraete/export", {"ids": None}))[:2]
    assert row[head.index("Rolle")] == "Access-Switch"
    # Austragen
    assert nb.send("post", "/geraete/bulk/apply", {**bulk, "value": None})["affected"] == 1
    assert _only(nb)["role"] is None
    changes = [
        (change["vorher"], change["nachher"])
        for changes in nb.db.scalars(select(RackHistory.changes).order_by(RackHistory.id))
        for change in changes
        if change["feld"] == "Rolle"
    ]
    assert changes == [("", "Core-Switch"), ("Core-Switch", "Access-Switch"), ("Access-Switch", "")]


def test_only_in_the_own_area(nb: NetBox) -> None:
    nb.login(STOCK)
    core = _role(nb, "Core-Switch")
    a, b = nb.areas()
    nb.login(["Racks.Reader", "Racks.Editor", "Racks.Admin"])
    mine, other = nb.device("SW-A", area_id=a), nb.device("SW-B", area_id=b)
    nb.login(READER, "rack-a")
    body = {"kind": "server", "units": 1, "role_id": core}
    nb.send("put", f"/geraete/{other}", {**body, "name": "SW-B", "area_id": b}, 403)
    bulk = {"ids": [mine, other], "action": "rolle", "value": core}
    assert nb.send("post", "/geraete/bulk/apply", bulk)["affected"] == 1
    nb.db.rollback()
    found = dict(nb.db.execute(select(RackDevice.name, RackDevice.role_id)).all())
    assert found == {"SW-A": core, "SW-B": None}


def test_csv(nb: NetBox) -> None:
    nb.login([*ALL, *STOCK])
    core = _role(nb, "Core-Switch")
    models = f"Modell;Art;Höhe (HE)\n{PREFIX} Switch;Switch;1\n"
    rows = (
        "Gerät;Modell;Rolle\n"
        f"SW-1;{PREFIX} Switch;core-switch\n"
        f"SW-2;{PREFIX} Switch;Gibt es nicht\n"
        f"SW-3;{PREFIX} Switch;\n"
    )
    preview = nb.preview(models, rows)
    failed = [row["reason"] for row in preview["rows"] if row["status"] == "fehler"]
    assert failed == ["Die Rolle „Gibt es nicht“ gibt es nicht."]
    nb.apply(models, rows)
    device = next(row for row in nb.send("get", "/geraete")["devices"] if row["name"] == "SW-1")
    assert device["role"] == {"id": core, "name": "Core-Switch"}
    # Der eigene Export ändert nichts; ohne die Spalte bleibt die Rolle, leer nimmt sie heraus
    assert nb.preview(nb.export("geraete"))["rows"] == []
    nb.apply("Gerät;Firmware\nSW-1;1.0\n")
    assert next(line for line in nb.lines("geraete") if ";SW-1;" in line).count("Core-Switch") == 1
    # Ein doppelter Name aus einem alten Stand stört beim Ändern anderer Spalten nicht
    nb.db.add(InventoryRackRole(name="CORE-SWITCH"))
    nb.db.commit()
    result = nb.apply("Gerät;Firmware;Seriennummer\nSW-1;1.1;S-1\n")
    assert [row for row in result["rows"] if row["status"] == "fehler"] == []
    assert device["id"] in nb.db.scalars(
        select(RackDevice.id).where(RackDevice.role_id == core, RackDevice.serial == "S-1")
    )
    nb.apply("Gerät;Rolle\nSW-1;\n")
    assert not any("Core-Switch" in line for line in nb.lines("geraete"))


def test_from_netbox(nb: NetBox) -> None:
    nb.login([*ALL, *STOCK])
    files = tuple(FILES.values())
    rooms = {"Standort A / Etage 1": nb.rooms["Verteiler"]}
    preview = nb.preview(*files, rooms=rooms)
    note = next(
        note for file in preview["files"] for note in file["notes"] if "Diese Rollen" in note
    )
    wanted = note.split(": ")[1].split(". Ohne")[0].split(", ")
    assert wanted
    nb.apply(*files, rooms=rooms)
    assert {row["role"] for row in nb.send("get", "/geraete")["devices"]} == {None}
    # Angelegt und noch einmal eingelesen: Jetzt kommen sie mit, Groß und klein egal
    for name in wanted:
        _role(nb, name.upper())
    again = nb.preview(*files, rooms=rooms)
    assert not any("Diese Rollen" in note for file in again["files"] for note in file["notes"])
    nb.apply(*files, rooms=rooms)
    found = {row["name"]: row["role"] for row in nb.send("get", "/geraete")["devices"]}
    assert {role["name"] for role in found.values() if role} == {name.upper() for name in wanted}
