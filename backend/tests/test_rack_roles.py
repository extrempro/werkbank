"""Rolle der Rack-Geräte: Pflege in den Stammdaten, Zuordnung, Import und NetBox."""

import time
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_exchange import ALL, _clean_all
from tests.test_exchange_netbox import FILES, NetBox
from tests.test_racks import EDITOR, PREFIX, READER, STOCK
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import InventoryRackRole
from werkbank.modules.network.models import NetAreaGrant
from werkbank.modules.racks.common import lock_racks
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
    assert shown == [{"id": core, "name": "Core-Switch", "color": "blau", "used": 1}]
    # Verwendet: umbenennen ja, löschen nein
    nb.send("put", f"{URL}/{core}", {"name": "Kern-Switch"})
    assert _only(nb)["role"] == {"id": core, "name": "Kern-Switch", "color": "blau"}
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


def test_names_that_look_the_same(nb: NetBox, monkeypatch: pytest.MonkeyPatch) -> None:
    nb.login([*EDITOR, *STOCK])
    _role(nb, "Kern-Gerät")
    twins = ["Kern-Gerät\u200b", "Kern-Gera\u0308t", "Kern-Gerät\ufe0f", "Kern-Ger\u034fät"]
    for url in (URL, "/rollen"):
        for name in [*twins, "\uff2bern-Gerät"]:
            nb.send("post", url, {"name": name}, 409)
        for name in ["\u200b", "\u3164", "\u2800", "\u115f", "-"]:
            nb.send("post", url, {"name": name}, 422)
    model = {"name": "SW-1", "kind": "switch", "units": 1}
    device = nb.device("SW-1", "switch")
    nb.send("put", f"/geraete/{device}", {**model, "new_role": twins[0]}, 409)
    nb.send("put", f"/geraete/{device}", {**model, "new_role": "\u3164"}, 422)
    assert [row["name"] for row in nb.send("get", "/modelle")["roles"]] == ["Kern-Gerät"]
    # Obergrenze der gemeinsamen Liste
    monkeypatch.setattr("werkbank.modules.inventory.rack_roles.ROLES_MAX", 1)
    for url in (URL, "/rollen"):
        nb.send("post", url, {"name": "Router"}, 409)


def test_rights_count_after_waiting_for_the_lock(nb: NetBox) -> None:
    a, _ = nb.areas()
    nb.login(READER, "rack-a")
    core = nb.send("post", "/rollen", {"name": "Core-Switch", "area_id": a})["id"]
    lock_racks(nb.db)
    with ThreadPoolExecutor(1) as pool:
        waiting = pool.submit(nb.client.delete, f"/api/racks/rollen/{core}", headers=HEADERS)
        time.sleep(0.5)
        assert not waiting.done()
        nb.db.execute(delete(NetAreaGrant).where(NetAreaGrant.area_id == a))
        nb.db.commit()
        assert waiting.result().status_code == 403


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
    catalog = nb.send("get", "/modelle")
    assert [(row["id"], row["name"]) for row in catalog["roles"]] == [(core, "Core-Switch")]
    assert catalog["can_create_roles"] is False and catalog["role_areas"] == []
    assert nb.send("get", "/geraete")["roles"] == [
        {"id": core, "name": "Core-Switch", "color": "blau"}
    ]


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


def test_areas_add_roles(nb: NetBox) -> None:
    a, b = nb.areas()
    nb.login([*STOCK], "rack-stamm")
    ours = _role(nb, "Firewall")
    nb.login(READER, "rack-a")
    catalog = nb.send("get", "/modelle")
    assert catalog["can_create_roles"] is True and catalog["can_manage"] is False
    assert catalog["role_areas"] == [{"id": a, "name": "A"}]
    core = nb.send("post", "/rollen", {"name": " Core-Switch ", "area_id": a})["id"]
    nb.send("post", "/rollen", {"name": "Neu"}, 422)
    nb.send("post", "/rollen", {"name": "Neu", "area_id": b}, 403)
    nb.send("post", "/rollen", {"name": "Neu", "area_id": 2_000_000_000}, 422)
    nb.send("post", "/rollen", {"name": "CORE-SWITCH", "area_id": a}, 409)
    nb.send("post", "/rollen", {"name": " "}, 422)
    nb.send("post", "/rollen", {"name": "x" * 81}, 422)
    # Umbenennen wirkt auf alle, auch bei der eigenen; löschen nur selbst angelegte ohne Gerät
    nb.send("put", f"/rollen/{core}", {"name": "Neu"}, 403)
    nb.send("delete", f"/rollen/{ours}", None, 403)
    flags = {"used": 0, "can_rename": False}
    assert nb.send("get", "/modelle")["roles"] == [
        {**flags, "id": core, "name": "Core-Switch", "area": {"id": a, "name": "A"}}
        | {"color": "petrol", "can_edit": True},
        {**flags, "id": ours, "name": "Firewall", "area": None}
        | {"color": "blau", "can_edit": False},
    ]
    device = nb.device("SW-1", "switch", area_id=a, role_id=core)
    nb.send("delete", f"/rollen/{core}", None, 409)
    nb.send("delete", f"/geraete/{device}")
    nb.send("delete", f"/rollen/{core}")
    core = nb.send("post", "/rollen", {"name": "Core-Switch", "area_id": a})["id"]
    # Ein anderer Bereich nutzt sie, löscht sie aber nicht
    nb.login(READER, "rack-b")
    nb.login(["Netz.Reader", "Netz.Editor", "Netz.Admin"], "rack-netz")
    grants = [{"user_id": nb.user("rack-b")}]
    nb.send("put", f"/api/netz/bereiche/{b}", {"name": "B", "grants": grants})
    nb.login(READER, "rack-b")
    nb.device("SW-B", "switch", area_id=b, role_id=core)
    nb.send("delete", f"/rollen/{core}", None, 403)
    nb.login(READER, "rack-a")
    nb.send("delete", f"/rollen/{core}", None, 409)
    # Lesen ohne Bereich genügt nicht, der Bestand allein auch nicht
    nb.login(READER, "rack-ohne")
    nb.send("post", "/rollen", {"name": "Neu", "area_id": a}, 403)
    nb.send("delete", f"/rollen/{core}", None, 403)
    assert nb.send("get", "/modelle")["can_create_roles"] is False
    nb.login(["Bestand.Editor"], "rack-bestand")
    nb.send("post", "/rollen", {"name": "Neu"}, 403)
    # Mit „Verwalten“ oder „Bestand: Bearbeiten“ geht auch das Ändern
    for index, roles in enumerate(([*EDITOR, "Racks.Admin"], [*READER, "Bestand.Editor"])):
        nb.login(roles, f"rack-pflege-{index}")
        extra = nb.send("post", "/rollen", {"name": f"Rolle {index}"})["id"]
        nb.send("put", f"/rollen/{extra}", {"name": "core-switch"}, 409)
        nb.send("put", f"/rollen/{extra}", {"name": f"Aufgabe {index}"})
        nb.send("delete", f"/rollen/{extra}")
        nb.send("delete", f"/rollen/{extra}", None, 404)


def test_color(nb: NetBox) -> None:
    a, b = nb.areas()
    nb.login([*EDITOR, *STOCK], "rack-stamm")
    # Ohne Angabe die am seltensten genutzte, unbekannte Farben gibt es nicht
    ours = _role(nb, "Firewall")
    nb.send("post", URL, {"name": "Router", "color": "grau"}, 201)
    nb.send("post", URL, {"name": "Neu", "color": "gold"}, 422)
    nb.send("put", f"{URL}/{ours}", {"name": "Firewall", "color": "#ff0000"}, 422)
    nb.send("put", f"{URL}/{ours}", {"name": "Firewall", "color": "rot"})
    # Umbenennen ohne Farbe lässt sie, wie sie ist
    rows = nb.send("put", f"{URL}/{ours}", {"name": "Firewalls"})["rack_roles"]
    assert {row["name"]: row["color"] for row in rows} == {"Firewalls": "rot", "Router": "grau"}

    nb.login(READER, "rack-a")
    core = nb.send("post", "/rollen", {"name": "Core-Switch", "area_id": a})["id"]
    nb.device("SW-1", "switch", area_id=a, role_id=core)
    assert _only(nb)["role"]["color"] == "blau"
    # Die eigene umfärben, auch wenn ein Gerät sie hat; nicht umbenennen, auch nicht dabei
    nb.send("put", f"/rollen/{core}", {"color": "pink"})
    nb.send("put", f"/rollen/{core}", {"name": "Neu", "color": "rot"}, 403)
    nb.send("put", f"/rollen/{core}", {"color": "gold"}, 422)
    nb.send("put", f"/rollen/{ours}", {"color": "blau"}, 403)
    nb.send("put", "/rollen/2000000000", {"color": "blau"}, 404)
    assert _only(nb)["role"] == {"id": core, "name": "Core-Switch", "color": "pink"}
    log = nb.db.scalars(
        select(AuditLog.details)
        .where(AuditLog.action.endswith("rack_rolle.geaendert"))
        .order_by(AuditLog.id.desc())
    ).first()
    assert log is not None and (log["farbe_vorher"], log["farbe_nachher"]) == ("blau", "pink")

    # Ohne Änderung kein Eintrag
    count = select(func.count()).where(AuditLog.object_type == "rackrolle")
    before = nb.db.scalar(count)
    for body in ({}, {"name": None, "color": None}, {"color": "pink"}):
        nb.send("put", f"/rollen/{core}", body)
    assert nb.db.scalar(count) == before

    nb.login(["Netz.Reader", "Netz.Editor", "Netz.Admin"], "rack-netz")
    grants = [{"user_id": nb.user("rack-b")}]
    nb.send("put", f"/api/netz/bereiche/{b}", {"name": "B", "grants": grants})
    for name in ("rack-b", "rack-ohne"):
        nb.login(READER, name)
        nb.send("put", f"/rollen/{core}", {"color": "blau"}, 403)
    nb.login([*READER, "Racks.Admin"], "rack-chef")
    nb.send("put", f"/rollen/{core}", {"name": "Kern", "color": "gruen"})
    assert _only(nb)["role"] == {"id": core, "name": "Kern", "color": "gruen"}


def test_new_role_with_the_device(nb: NetBox) -> None:
    a, b = nb.areas()
    nb.login(READER, "rack-a")
    device = nb.device("SW-1", "switch", area_id=a, new_role="Core-Switch")
    core = _only(nb)["role"]
    assert core["name"] == "Core-Switch"
    body = {"name": "SW-1", "kind": "switch", "units": 1, "area_id": a}
    nb.send("put", f"/geraete/{device}", {**body, "new_role": "core-switch"}, 409)
    nb.send("put", f"/geraete/{device}", {**body, "new_role": "Neu", "role_id": core["id"]}, 422)
    nb.send("put", f"/geraete/{device}", {**body, "new_role": "  "}, 422)
    # Scheitert das Speichern des Geräts, entsteht auch keine Rolle
    nb.send("put", f"/geraete/{device}", {**body, "area_id": b, "new_role": "Fremd"}, 403)
    nb.device("SW-1", "switch", 409, area_id=a, new_role="Doppelt")
    nb.send("put", f"/geraete/{device}", {**body, "new_role": "Access-Switch"})
    assert _only(nb)["role"]["name"] == "Access-Switch"
    assert {row["name"] for row in nb.send("get", "/modelle")["roles"]} == {
        "Core-Switch",
        "Access-Switch",
    }
    # Die Rolle gehört dem Bereich des Geräts, mit „Verwalten“ angelegt gehört sie keinem
    areas = {row["name"]: row["area"] for row in nb.send("get", "/modelle")["roles"]}
    assert areas["Core-Switch"] == {"id": a, "name": "A"}
    # Verwendet: löschen gesperrt
    nb.login([*READER, "Racks.Admin"], "rack-chef")
    nb.send("delete", f"/rollen/{_only(nb)['role']['id']}", None, 409)
    nb.send("delete", f"/rollen/{core['id']}")
    nb.device("SW-2", "switch", area_id=a, new_role="Firewall")
    assert (
        next(row for row in nb.send("get", "/modelle")["roles"] if row["name"] == "Firewall")[
            "area"
        ]
        is None
    )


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
    assert device["role"] == {"id": core, "name": "Core-Switch", "color": "blau"}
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
