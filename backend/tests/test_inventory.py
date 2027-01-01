"""IT-Bestand: Rechte, Hardware, Inventurnummer, Ausmustern, Stammdaten und Suche."""

import struct
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from typing import Any

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.conftest import wait_until_blocked
from tests.test_m365_api import ORIGIN, client_for
from werkbank.core.branding import PNG_SIGNATURE, ImageError
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.api import single_line
from werkbank.modules.inventory.departments import clean_short, lock_departments, suggest_short
from werkbank.modules.inventory.models import (
    InventoryCity,
    InventoryDepartment,
    InventoryFloor,
    InventoryHardware,
    InventoryKind,
    InventoryKit,
    InventoryMaker,
    InventoryPosition,
    InventoryRoom,
    InventorySection,
    InventorySite,
    InventoryWorkplace,
)
from werkbank.modules.inventory.plans import inspect_plan, jpeg_size
from werkbank.modules.inventory.search import escape_like

BASE = "/api/inventory"
HEADERS = {"Origin": ORIGIN}


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        db_session.execute(delete(InventoryHardware))
        for staff in (InventoryWorkplace, InventoryPosition, InventoryKit, InventoryDepartment):
            db_session.execute(delete(staff))
        for model in (
            InventoryRoom,
            InventoryFloor,
            InventorySection,
            InventorySite,
            InventoryCity,
        ):
            db_session.execute(delete(model))
        db_session.execute(delete(InventoryMaker))
        # Die Arten und Gründe aus der Migration bleiben, eigene kommen weg.
        db_session.execute(delete(InventoryKind).where(InventoryKind.name.like("Test%")))
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


def kind_id(client: Any, name: str) -> int:
    kinds = client.get(f"{BASE}/master-data").json()["kinds"]
    return int(next(kind["id"] for kind in kinds if kind["name"] == name))


def reason_id(client: Any, name: str = "defekt") -> int:
    reasons = client.get(f"{BASE}/master-data").json()["reasons"]
    return int(next(reason["id"] for reason in reasons if reason["name"] == name))


def hardware_body(client: Any, **extra: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "kind_id": kind_id(client, "Monitor"),
        "name": "Monitor 27 Zoll",
        "serial": "SN-TEST-0001",
        "hostname": "",
        "note": "",
    }
    body.update(extra)
    return body


# --- ohne Datenbank -------------------------------------------------------------------


def test_single_line_rejects_line_breaks() -> None:
    assert single_line("  Monitor  ") == "Monitor"
    for bad in ("a\nb", "a\rb", "a\tb", "a\x00b", "a\x7fb"):
        with pytest.raises(ValueError):
            single_line(bad)


def test_escape_like_treats_wildcards_as_text() -> None:
    assert escape_like("50%_a\\b") == "50\\%\\_a\\\\b"


def png(width: int, height: int) -> bytes:
    """Kopf einer PNG-Datei; für die Prüfung reicht der IHDR-Block."""
    header = b"\x00\x00\x00\rIHDR" + struct.pack(">II", width, height) + b"\x08\x02\x00\x00\x00"
    return PNG_SIGNATURE + header + b"\x00" * 16


def jpeg(width: int, height: int) -> bytes:
    app0 = b"\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    sof = b"\xff\xc0\x00\x11\x08" + struct.pack(">HH", height, width) + b"\x03" + b"\x00" * 9
    return b"\xff\xd8" + app0 + sof + b"\xff\xd9"


def test_plan_images_are_checked_by_content() -> None:
    assert inspect_plan(png(800, 600)).content_type == "image/png"
    info = inspect_plan(jpeg(1200, 900))
    assert (info.content_type, info.width, info.height) == ("image/jpeg", 1200, 900)
    assert jpeg_size(b"\xff\xd8\xff\xd9") is None
    for bad in (b"<svg xmlns='http://www.w3.org/2000/svg'/>", b"GIF89a....", b"", png(10, 10)):
        with pytest.raises(ImageError):
            inspect_plan(bad)
    with pytest.raises(ImageError):
        inspect_plan(png(20000, 100))


# --- mit Datenbank --------------------------------------------------------------------


@pytest.mark.db
def test_hardware_list_is_paged_and_searched_on_the_server(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "bestand-seiten")
    for number in range(3):
        body = hardware_body(editor, name=f"Monitor {number}", serial=f"SN-SEITE-{number}")
        assert editor.post(f"{BASE}/hardware", json=body, headers=HEADERS).status_code == 201
    notebook = hardware_body(
        editor, kind_id=kind_id(editor, "Notebook"), name="Notebook", serial="NB-SEITE"
    )
    assert editor.post(f"{BASE}/hardware", json=notebook, headers=HEADERS).status_code == 201

    first = editor.get(f"{BASE}/hardware", params={"limit": 2}).json()
    assert first["total"] == 4
    assert [entry["name"] for entry in first["items"]] == ["Monitor 0", "Monitor 1"]
    assert [entry["name"] for entry in first["kinds"]] == ["Monitor", "Notebook"]
    rest = editor.get(f"{BASE}/hardware", params={"limit": 2, "offset": 2}).json()
    assert [entry["name"] for entry in rest["items"]] == ["Monitor 2", "Notebook"]

    found = editor.get(f"{BASE}/hardware", params={"q": "nb-seite"}).json()
    assert [entry["name"] for entry in found["items"]] == ["Notebook"]
    only = editor.get(f"{BASE}/hardware", params={"kind": kind_id(editor, "Monitor")}).json()
    assert only["total"] == 3
    # Der Filter zeigt weiterhin alle Arten mit diesem Status
    assert len(only["kinds"]) == 2
    assert editor.get(f"{BASE}/hardware", params={"limit": 201}).status_code == 422


@pytest.mark.db
def test_inventory_needs_its_roles(db: Session) -> None:
    stranger = client_for(["Projekte.Editor"], "bestand-fremd")
    assert stranger.get(f"{BASE}/hardware").status_code == 403
    assert stranger.get(f"{BASE}/master-data").status_code == 403

    reader = client_for(["Bestand.Reader"], "bestand-leser")
    assert reader.get(f"{BASE}/hardware").json() == {
        "items": [],
        "total": 0,
        "kinds": [],
        "ids": [],
        "groups": [],
        "counts": {
            "aktiv": 0,
            "zugeordnet": 0,
            "rack": 0,
            "frei": 0,
            "verliehen": 0,
            "reserviert": 0,
            "ungeklaert": 0,
            "ausgemustert": 0,
            "alle": 0,
        },
        "todo": {"total": 0, "groups": []},
        "sites": [],
        "departments": [],
    }
    kinds = {kind["name"]: kind for kind in reader.get(f"{BASE}/master-data").json()["kinds"]}
    assert kinds["Notebook"]["has_storage"] is True
    assert kinds["Monitor"]["has_storage"] is False
    assert (
        reader.post(f"{BASE}/hardware", json=hardware_body(reader), headers=HEADERS).status_code
        == 403
    )
    assert reader.post(f"{BASE}/makers", json={"name": "X"}, headers=HEADERS).status_code == 403

    editor = client_for(["Bestand.Editor"], "bestand-bearbeiter")
    created = editor.post(f"{BASE}/hardware", json=hardware_body(editor), headers=HEADERS)
    assert created.status_code == 201, created.text
    device = created.json()
    url = f"{BASE}/hardware/{device['id']}"
    assert reader.get(url).json()["name"] == "Monitor 27 Zoll"
    assert reader.put(url, json=hardware_body(reader), headers=HEADERS).status_code == 403
    assert (
        reader.put(f"{url}/inventory-no", json={"inventory_no": "X"}, headers=HEADERS).status_code
        == 403
    )
    assert reader.post(f"{url}/reactivate", headers=HEADERS).status_code == 403
    assert reader.get(f"{BASE}/hardware/999999").status_code == 404


@pytest.mark.db
def test_hardware_create_edit_and_history(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "bestand-pflege")
    master = editor.post(f"{BASE}/makers", json={"name": "Hersteller A"}, headers=HEADERS).json()
    maker = next(entry for entry in master["makers"] if entry["name"] == "Hersteller A")
    master = editor.post(
        f"{BASE}/makers/{maker['id']}/models", json={"name": "Monitor 27 QHD"}, headers=HEADERS
    ).json()
    model_id = next(entry for entry in master["makers"] if entry["name"] == "Hersteller A")[
        "models"
    ][0]["id"]

    created = editor.post(
        f"{BASE}/hardware",
        json=hardware_body(editor, model_id=model_id, inventory_no="INV-0001"),
        headers=HEADERS,
    ).json()
    assert (created["maker"], created["model"]) == ("Hersteller A", "Monitor 27 QHD")
    assert created["inventory_no"] == "INV-0001"
    assert created["source"] == "manuell"
    assert {event["text"] for event in created["events"]} == {
        "Inventurnummer gesetzt: INV-0001",
        "Von Hand erfasst",
    }

    # Gleiche Seriennummer oder Inventurnummer ein zweites Mal: abgelehnt.
    twin = editor.post(
        f"{BASE}/hardware", json=hardware_body(editor, serial="sn-test-0001"), headers=HEADERS
    )
    assert twin.status_code == 409
    twin = editor.post(
        f"{BASE}/hardware",
        json=hardware_body(editor, serial="SN-2", inventory_no="INV-0001"),
        headers=HEADERS,
    )
    assert twin.status_code == 409
    for bad in (
        hardware_body(editor, name="  "),
        hardware_body(editor, name="a\nb"),
        hardware_body(editor, kind_id=999999),
        hardware_body(editor, model_id=999999),
        hardware_body(editor, serial="x" * 81),
    ):
        assert editor.post(f"{BASE}/hardware", json=bad, headers=HEADERS).status_code in (
            404,
            422,
        ), bad

    url = f"{BASE}/hardware/{created['id']}"
    changed = editor.put(
        url,
        json=hardware_body(editor, name="Monitor Empfang", model_id=model_id, note="am Empfang"),
        headers=HEADERS,
    ).json()
    assert changed["name"] == "Monitor Empfang"
    assert changed["events"][0]["text"].startswith("Geändert: Bezeichnung: Monitor 27 Zoll")
    assert changed["events"][0]["who"] == "Rita Reviewer"
    # Ohne Änderung kein neuer Eintrag
    again = editor.put(
        url,
        json=hardware_body(editor, name="Monitor Empfang", model_id=model_id, note="am Empfang"),
        headers=HEADERS,
    ).json()
    assert len(again["events"]) == len(changed["events"])

    # Inventurnummer ändern und entfernen
    changed = editor.put(
        f"{url}/inventory-no", json={"inventory_no": "INV-0002"}, headers=HEADERS
    ).json()
    assert changed["inventory_no"] == "INV-0002"
    assert changed["events"][0]["text"] == "Inventurnummer geändert: INV-0001 → INV-0002"
    removed = editor.put(f"{url}/inventory-no", json={"inventory_no": "  "}, headers=HEADERS).json()
    assert removed["inventory_no"] is None
    assert removed["events"][0]["text"] == "Inventurnummer entfernt (vorher INV-0002)"

    # Stammdaten in Gebrauch lassen sich nicht löschen.
    assert editor.delete(f"{BASE}/models/{model_id}", headers=HEADERS).status_code == 409
    assert editor.delete(f"{BASE}/makers/{maker['id']}", headers=HEADERS).status_code == 409
    kind = kind_id(editor, "Monitor")
    assert editor.delete(f"{BASE}/kinds/{kind}", headers=HEADERS).status_code == 409

    db.expire_all()
    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.module == "bestand")).all())
    assert {
        "bestand.geraet_angelegt",
        "bestand.geraet_geaendert",
        "bestand.inventurnummer",
        "bestand.hersteller_angelegt",
        "bestand.modell_angelegt",
    } <= actions


@pytest.mark.db
def test_retire_and_reactivate(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "bestand-ausmustern")
    notebook = editor.post(
        f"{BASE}/hardware",
        json=hardware_body(editor, kind_id=kind_id(editor, "Notebook"), name="Notebook 14 Zoll"),
        headers=HEADERS,
    ).json()
    url = f"{BASE}/hardware/{notebook['id']}"
    retire = {
        "reason_id": reason_id(editor),
        "whereabouts": "entsorgt",
        "retired_on": date.today().isoformat(),
        "wiped": False,
        "note": "Nachweis 4711",
    }
    # Notebooks haben einen Datenträger: Löschen muss bestätigt sein.
    refused = editor.post(f"{url}/retire", json=retire, headers=HEADERS)
    assert refused.status_code == 422
    assert "Datenträger" in refused.json()["detail"]
    future = {**retire, "wiped": True, "retired_on": (date.today() + timedelta(days=3)).isoformat()}
    assert editor.post(f"{url}/retire", json=future, headers=HEADERS).status_code == 422
    unknown = {**retire, "wiped": True, "whereabouts": "verschenkt"}
    assert editor.post(f"{url}/retire", json=unknown, headers=HEADERS).status_code == 422

    done = editor.post(f"{url}/retire", json={**retire, "wiped": True}, headers=HEADERS)
    assert done.status_code == 200, done.text
    device = done.json()
    assert device["status"] == "ausgemustert"
    assert device["retire"]["reason"] == "defekt"
    assert device["retire"]["whereabouts"] == "entsorgt"
    assert device["retire"]["wiped"] is True
    assert "Datenträger gelöscht oder vernichtet" in device["events"][0]["text"]
    assert "Nachweis 4711" in device["events"][0]["text"]
    again = editor.post(f"{url}/retire", json={**retire, "wiped": True}, headers=HEADERS)
    assert again.status_code == 409

    # Aus der normalen Liste verschwunden, unter „ausgemustert“ zu finden
    assert editor.get(f"{BASE}/hardware").json()["total"] == 0
    retired = editor.get(f"{BASE}/hardware?state=ausgemustert").json()["items"]
    assert [entry["id"] for entry in retired] == [notebook["id"]]
    assert editor.get(f"{BASE}/hardware?state=alle").json()["total"] == 1
    assert editor.get(f"{BASE}/hardware?state=kaputt").status_code == 422

    # Grund in Gebrauch lässt sich nicht löschen.
    assert editor.delete(f"{BASE}/reasons/{reason_id(editor)}", headers=HEADERS).status_code == 409

    back = editor.post(f"{url}/reactivate", headers=HEADERS).json()
    assert back["status"] == "aktiv"
    assert back["retire"] is None
    assert back["events"][0]["text"] == "Wieder in Betrieb genommen"
    assert editor.post(f"{url}/reactivate", headers=HEADERS).status_code == 409

    # Geräte ohne Datenträger brauchen keine Bestätigung.
    monitor = editor.post(
        f"{BASE}/hardware", json=hardware_body(editor, serial="SN-MON"), headers=HEADERS
    ).json()
    plain = editor.post(
        f"{BASE}/hardware/{monitor['id']}/retire",
        json={**retire, "whereabouts": "abgegeben"},
        headers=HEADERS,
    ).json()
    assert plain["retire"]["wiped"] is None


@pytest.mark.db
def test_master_data_crud(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "bestand-stammdaten")
    master = editor.post(
        f"{BASE}/kinds", json={"name": "Test-Scanner", "has_storage": False}, headers=HEADERS
    ).json()
    kind = next(entry for entry in master["kinds"] if entry["name"] == "Test-Scanner")
    assert kind["used"] == 0
    assert (
        editor.post(f"{BASE}/kinds", json={"name": "test-scanner"}, headers=HEADERS).status_code
        == 409
    )
    master = editor.put(
        f"{BASE}/kinds/{kind['id']}",
        json={"name": "Test-Scanner A4", "has_storage": True},
        headers=HEADERS,
    ).json()
    assert any(
        entry["name"] == "Test-Scanner A4" and entry["has_storage"] for entry in master["kinds"]
    )
    master = editor.delete(f"{BASE}/kinds/{kind['id']}", headers=HEADERS).json()
    assert all(entry["id"] != kind["id"] for entry in master["kinds"])

    master = editor.post(f"{BASE}/makers", json={"name": "Hersteller B"}, headers=HEADERS).json()
    maker = next(entry for entry in master["makers"] if entry["name"] == "Hersteller B")
    url = f"{BASE}/makers/{maker['id']}/models"
    editor.post(url, json={"name": "Dock 90 W"}, headers=HEADERS)
    assert editor.post(url, json={"name": "dock 90 w"}, headers=HEADERS).status_code == 409
    assert editor.post(url, json={"name": "a\nb"}, headers=HEADERS).status_code == 422
    master = editor.delete(f"{BASE}/makers/{maker['id']}", headers=HEADERS).json()
    assert all(entry["name"] != "Hersteller B" for entry in master["makers"])

    master = editor.post(f"{BASE}/reasons", json={"name": "Test-Grund"}, headers=HEADERS).json()
    reason = next(entry for entry in master["reasons"] if entry["name"] == "Test-Grund")
    master = editor.put(
        f"{BASE}/reasons/{reason['id']}", json={"name": "Test-Grund neu"}, headers=HEADERS
    ).json()
    assert any(entry["name"] == "Test-Grund neu" for entry in master["reasons"])
    editor.delete(f"{BASE}/reasons/{reason['id']}", headers=HEADERS)


@pytest.mark.db
def test_search_finds_hardware(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "bestand-suche")
    editor.post(
        f"{BASE}/hardware",
        json=hardware_body(editor, serial="CN0F3KDJ7781", inventory_no="INV-23-1107"),
        headers=HEADERS,
    )
    hits = editor.get("/api/search", params={"q": "inv-23-1107"}).json()["hits"]
    assert [hit["title"] for hit in hits if hit["module"] == "IT-Bestand"] == ["Monitor 27 Zoll"]
    assert all(
        hit["link"].startswith("/bestand/hardware/")
        for hit in hits
        if hit["module"] == "IT-Bestand"
    )
    # Platzhalter werden als Text gesucht
    hits = editor.get("/api/search", params={"q": "%%%"}).json()["hits"]
    assert all(hit["module"] != "IT-Bestand" for hit in hits)
    outsider = client_for(["Budget.Reader"], "bestand-suche-fremd")
    hits = outsider.get("/api/search", params={"q": "inv-23-1107"}).json()["hits"]
    assert all(hit["module"] != "IT-Bestand" for hit in hits)


def build_floor(editor: Any) -> int:
    """Stadt, Standort, Abschnitt und Etage anlegen; liefert die Kennung der Etage."""
    tree = editor.post(f"{BASE}/cities", json={"name": "Beispielstadt"}, headers=HEADERS).json()
    city = tree["cities"][0]["id"]
    tree = editor.post(
        f"{BASE}/sites", json={"name": "Verwaltung Nord", "city_id": city}, headers=HEADERS
    ).json()
    site = tree["cities"][0]["sites"][0]["id"]
    tree = editor.post(
        f"{BASE}/sections", json={"name": "Abschnitt A", "site_id": site}, headers=HEADERS
    ).json()
    section = tree["cities"][0]["sites"][0]["sections"][0]["id"]
    floor = editor.post(
        f"{BASE}/floors",
        json={"name": "1. Obergeschoss", "section_id": section, "position": 1},
        headers=HEADERS,
    )
    assert floor.status_code == 201, floor.text
    return int(floor.json()["id"])


@pytest.mark.db
def test_locations_rooms_and_plan(db: Session) -> None:
    editor = client_for(["Bestand.Editor", "Standorte.Admin"], "bestand-standorte")
    reader = client_for(["Bestand.Reader"], "bestand-standorte-leser")
    assert reader.post(f"{BASE}/cities", json={"name": "X"}, headers=HEADERS).status_code == 403
    floor_id = build_floor(editor)
    assert (
        editor.post(f"{BASE}/cities", json={"name": "beispielstadt"}, headers=HEADERS).status_code
        == 409
    )

    # Auch wo Datenbank und Python Groß und Klein verschieden sehen; zu große Nummern sind ungültig
    for code in (201, 409):
        street = editor.post(f"{BASE}/cities", json={"name": "Straßenort"}, headers=HEADERS)
        assert street.status_code == code
    for level, key in (("sites", "city_id"), ("sections", "site_id"), ("floors", "section_id")):
        huge = {"name": "X", key: 2**31}
        assert editor.post(f"{BASE}/{level}", json=huge, headers=HEADERS).status_code == 422
    [made] = [
        c for c in editor.get(f"{BASE}/locations").json()["cities"] if c["name"] == "Straßenort"
    ]
    assert editor.delete(f"{BASE}/cities/{made['id']}", headers=HEADERS).status_code == 200

    url = f"{BASE}/floors/{floor_id}"
    room = {"name": "1.12 Büro", "x": 10, "y": 12, "w": 20, "h": 15}
    floor = editor.post(f"{url}/rooms", json=room, headers=HEADERS).json()
    assert [entry["name"] for entry in floor["rooms"]] == ["1.12 Büro"]
    assert floor["city"] == "Beispielstadt"
    room_id = floor["rooms"][0]["id"]
    assert editor.post(f"{url}/rooms", json=room, headers=HEADERS).status_code == 409
    for bad in (
        {**room, "name": "Rand", "x": 90, "w": 20},
        {**room, "name": "Schmal", "w": 0.29},
        {**room, "name": "Flach", "h": 0.2},
        {**room, "name": "Null", "w": 0},
        {**room, "name": "Minus", "y": -1},
    ):
        assert editor.post(f"{url}/rooms", json=bad, headers=HEADERS).status_code == 422, bad
    moved = editor.put(
        f"{BASE}/rooms/{room_id}",
        json={**room, "x": 30.123, "name": "1.12 Büro Nord"},
        headers=HEADERS,
    ).json()
    assert moved["rooms"][0]["x"] == 30.12
    # Technikräume sind auf großen Grundrissen klein: bis 0,3 % je Seite, auch mit Ecken
    square = [[70, 70], [70.3, 70], [70.3, 70.3], [70, 70.3]]
    for corners in ([], square):
        small = {"name": "1.13", "x": 70, "y": 70, "w": 0.3, "h": 0.3, "corners": corners}
        answer = editor.post(f"{url}/rooms", json=small, headers=HEADERS)
        assert answer.status_code == 201, answer.text
        [saved] = [entry for entry in answer.json()["rooms"] if entry["name"] == "1.13"]
        assert (saved["w"], saved["h"]) == (0.3, 0.3)
        line = {**small, "corners": [[70, 70], [70.3, 70], [70.3, 70.01], [70, 70.01]]}
        room_url = f"{BASE}/rooms/{saved['id']}"
        assert editor.put(room_url, json=line, headers=HEADERS).status_code == 422
        assert editor.delete(room_url, headers=HEADERS).status_code == 200

    # Grundriss: nur echte Bilder, abrufbar nur mit Rolle
    refused = editor.put(
        f"{url}/plan", content=b"<svg/>", headers={**HEADERS, "Content-Type": "image/svg+xml"}
    )
    assert refused.status_code == 422
    uploaded = editor.put(
        f"{url}/plan", content=png(800, 600), headers={**HEADERS, "Content-Type": "image/png"}
    )
    assert uploaded.status_code == 200, uploaded.text
    plan = uploaded.json()["plan"]
    assert (plan["width"], plan["height"]) == (800, 600)
    image = reader.get(plan["url"])
    assert image.status_code == 200
    assert image.headers["content-type"] == "image/png"
    assert image.headers["x-content-type-options"] == "nosniff"
    assert "sandbox" in image.headers["content-security-policy"]
    assert image.headers["cache-control"] == "no-store"
    outsider = client_for(["Budget.Reader"], "bestand-standorte-fremd")
    assert outsider.get(plan["url"]).status_code == 403
    # Drehen: nur zum Anzeigen, nur Vierteldrehungen, nur mit Bearbeiten
    assert plan["rotation"] == 0
    turned = editor.put(f"{url}/plan/rotation", json={"rotation": 90}, headers=HEADERS)
    assert turned.status_code == 200
    assert turned.json()["plan"]["rotation"] == 90
    assert turned.json()["rooms"][0]["x"] == 30.12
    for angle in (45, 360, -90):
        wrong = editor.put(f"{url}/plan/rotation", json={"rotation": angle}, headers=HEADERS)
        assert wrong.status_code == 422
    assert (
        reader.put(f"{url}/plan/rotation", json={"rotation": 0}, headers=HEADERS).status_code == 403
    )
    # Ein neues Bild behält die Drehung
    again = editor.put(
        f"{url}/plan", content=png(800, 600), headers={**HEADERS, "Content-Type": "image/png"}
    )
    assert again.json()["plan"]["rotation"] == 90
    tree = reader.get(f"{BASE}/locations").json()
    floor_brief = tree["cities"][0]["sites"][0]["sections"][0]["floors"][0]
    assert floor_brief["has_plan"] is True
    assert floor_brief["rooms"] == [
        {"id": room_id, "name": "1.12 Büro Nord", "description": "", "kind": ""}
    ]

    # Gerät in den Raum stellen: Standort am Gerät, im Verlauf und in der Liste
    device = editor.post(
        f"{BASE}/hardware", json=hardware_body(editor, room_id=room_id), headers=HEADERS
    ).json()
    assert device["location"]["room"] == "1.12 Büro Nord"
    assert device["location"]["floor_id"] == floor_id
    assert any(event["text"].startswith("Standort: Raum 1.12") for event in device["events"])
    listed = reader.get(f"{BASE}/hardware").json()["items"][0]
    assert listed["place"] == "1.12 Büro Nord · Verwaltung Nord, 1. Obergeschoss"
    assert reader.get(url).json()["rooms"][0]["hardware"] == 1
    bad_room = hardware_body(editor, serial="SN-X", room_id=999999)
    assert editor.post(f"{BASE}/hardware", json=bad_room, headers=HEADERS).status_code == 422

    # Belegtes lässt sich nicht löschen.
    assert editor.delete(f"{BASE}/rooms/{room_id}", headers=HEADERS).status_code == 409
    assert editor.delete(url, headers=HEADERS).status_code == 409
    city_id = tree["cities"][0]["id"]
    assert editor.delete(f"{BASE}/cities/{city_id}", headers=HEADERS).status_code == 409

    # Raum gefunden über die Suche
    hits = reader.get("/api/search", params={"q": "1.12 büro"}).json()["hits"]
    links = [hit["link"] for hit in hits if hit["kind"] == "Raum"]
    assert links == [f"/bestand/standorte/etage/{floor_id}/raum/{room_id}"]

    # Gerät raus, dann Raum, Grundriss und Etage löschbar
    editor.put(
        f"{BASE}/hardware/{device['id']}",
        json=hardware_body(editor, room_id=None),
        headers=HEADERS,
    )
    assert editor.delete(f"{BASE}/rooms/{room_id}", headers=HEADERS).status_code == 200
    without = editor.delete(f"{url}/plan", headers=HEADERS).json()
    assert without["plan"] is None
    # Ohne Grundriss gibt es nichts zu drehen
    no_plan = editor.put(f"{url}/plan/rotation", json={"rotation": 90}, headers=HEADERS)
    assert no_plan.status_code == 409
    assert editor.delete(url, headers=HEADERS).status_code == 200


@pytest.mark.db
def test_workplace_spot_and_whereabouts(db: Session) -> None:
    editor = client_for(["Bestand.Editor", "Standorte.Admin"], "bestand-lageplan")
    reader = client_for(["Bestand.Reader"], "bestand-lageplan-leser")
    floor_id = build_floor(editor)
    url = f"{BASE}/floors/{floor_id}"
    floor = editor.post(
        f"{url}/rooms", json={"name": "2.14", "x": 10, "y": 20, "w": 40, "h": 20}, headers=HEADERS
    ).json()
    floor = editor.post(
        f"{url}/rooms", json={"name": "2.15", "x": 60, "y": 20, "w": 20, "h": 20}, headers=HEADERS
    ).json()
    rooms = {room["name"]: room["id"] for room in floor["rooms"]}
    position = editor.post(f"{BASE}/positions", json={"name": "Einkauf"}, headers=HEADERS).json()
    workplace = editor.post(
        f"{BASE}/workplaces",
        json={"name": "wird ignoriert", "room_id": rooms["2.14"], "position_ids": [position["id"]]},
        headers=HEADERS,
    ).json()
    assert workplace["name"] == ""
    spot_url = f"{BASE}/workplaces/{workplace['id']}/spot"

    # Platz im Raum: nur Bearbeiter, beide Werte, 0 bis 100
    assert reader.put(spot_url, json={"x": 50, "y": 50}, headers=HEADERS).status_code == 403
    assert editor.put(spot_url, json={"x": 50}, headers=HEADERS).status_code == 422
    assert editor.put(spot_url, json={"x": 101, "y": 5}, headers=HEADERS).status_code == 422
    placed = editor.put(spot_url, json={"x": 25, "y": 50}, headers=HEADERS).json()
    assert (placed["spot_x"], placed["spot_y"]) == (25, 50)
    assert placed["events"][0]["text"] == "Platz im Raum gesetzt"
    spots = reader.get(url).json()["workplaces"]
    # Raum 10 + 40 · 25 % = 20, 20 + 20 · 50 % = 30; dazu die Stelle (unbesetzt)
    assert spots == [
        {
            "id": workplace["id"],
            "number": workplace["number"],
            "room_id": rooms["2.14"],
            "x": 20,
            "y": 30,
            "shared": False,
            "pool": False,
            "positions": [
                {
                    "number": position["number"],
                    "name": "Einkauf",
                    "person_name": "",
                    "person_oid": "",
                }
            ],
            "hardware": [],
            "hardware_more": 0,
        }
    ]

    # Wo: Arbeitsplatz, Stelle, Gerät über Arbeitsplatz, Gerät mit eigenem Raum
    where = reader.get(f"{BASE}/whereabouts/arbeitsplatz/{workplace['id']}").json()
    assert where["via"] is None and where["floors"][0]["workplace_ids"] == [workplace["id"]]
    assert where["floors"][0]["rooms"][0]["room"] == "2.14"
    where = reader.get(f"{BASE}/whereabouts/stelle/{position['id']}").json()
    assert where["floors"][0]["workplace_ids"] == [workplace["id"]]
    device = editor.post(
        f"{BASE}/hardware",
        json=hardware_body(editor, workplace_id=workplace["id"]),
        headers=HEADERS,
    ).json()
    for index in range(7):
        editor.post(
            f"{BASE}/hardware",
            json=hardware_body(
                editor, serial=f"POS-{index}", name=f"Gerät {index}", position_id=position["id"]
            ),
            headers=HEADERS,
        )
    spot = reader.get(url).json()["workplaces"][0]
    # 1 am Arbeitsplatz + 7 an der Stelle: 6 gezeigt, 2 weitere
    assert len(spot["hardware"]) == 6 and spot["hardware_more"] == 2
    assert spot["hardware"][0] == {"name": "Gerät 0", "kind": "Monitor"}
    where = reader.get(f"{BASE}/whereabouts/geraet/{device['id']}").json()
    assert where["via"]["kind"] == "arbeitsplatz" and where["via"]["label"] == workplace["number"]
    assert where["floors"][0]["rooms"][0]["room_id"] == rooms["2.14"]
    other = editor.post(
        f"{BASE}/hardware",
        json=hardware_body(editor, serial="OWN-1", room_id=rooms["2.15"]),
        headers=HEADERS,
    ).json()
    where = reader.get(f"{BASE}/whereabouts/geraet/{other['id']}").json()
    assert where["via"] is None and where["floors"][0]["workplace_ids"] == []
    assert reader.get(f"{BASE}/whereabouts/geraet/999999").status_code == 404
    assert reader.get(f"{BASE}/whereabouts/raum/1").status_code == 422

    # Anderer Raum: der Platz entfällt; Liste zeigt Nummer und Raum
    moved = editor.put(
        f"{BASE}/workplaces/{workplace['id']}",
        json={"room_id": rooms["2.15"], "position_ids": [position["id"]]},
        headers=HEADERS,
    ).json()
    assert moved["spot_x"] is None
    listed = reader.get(f"{BASE}/hardware/{device['id']}").json()
    assert listed["holder"] == f"{workplace['number']} · Raum 2.15"
    assert editor.put(spot_url, json={"x": None, "y": None}, headers=HEADERS).status_code == 200


def departments(client: Any) -> dict[str, dict[str, Any]]:
    rows = client.get(f"{BASE}/master-data").json()["departments"]
    return {row["name"]: row for row in rows}


def test_department_gets_color_and_short(db: Session) -> None:
    with client_for(["Bestand.Editor"], "bestand-abteilung") as client:
        for name in ("Alpha", "Alpha Beta", "Albatros"):
            reply = client.post(f"{BASE}/departments", json={"name": name}, headers=HEADERS)
            assert reply.status_code == 201
        rows = departments(client)
        # „AL“ ist vergeben, dann nimmt die Werkbank die nächsten Buchstaben
        assert [rows[name]["short"] for name in ("Alpha", "Alpha Beta", "Albatros")] == [
            "AL",
            "AB",
            "AA",
        ]
        assert len({row["color"] for row in rows.values()}) == 3


def test_same_department_at_once(db: Session) -> None:
    """Gleichzeitig dieselbe Abteilung: eine kommt durch, die anderen erfahren es."""

    def create(name: str) -> int:
        reply = client.post(f"{BASE}/departments", json={"name": name}, headers=HEADERS)
        return int(reply.status_code)

    with client_for(["Bestand.Editor"], "bestand-abteilung") as client:
        with ThreadPoolExecutor(4) as pool:
            codes = sorted(pool.map(create, ("Gleich", "gleich", "GLEICH", "Gleich")))
        assert codes == [201, 409, 409, 409]


def test_change_waits_before_locking_the_department(db: Session) -> None:
    """Wartet die Änderung auf andere, hält sie die Abteilung noch nicht fest (sonst Verklemmen)."""
    with client_for(["Bestand.Editor"], "bestand-abteilung") as client:
        client.post(f"{BASE}/departments", json={"name": "Alpha"}, headers=HEADERS)
        url = f"{BASE}/departments/{departments(client)['Alpha']['id']}"
        lock_departments(db)
        with ThreadPoolExecutor(1) as pool:
            change = pool.submit(
                client.put, url, json={"name": "Alpha", "short": "Q1"}, headers=HEADERS
            )
            wait_until_blocked(db)
            db.scalars(
                select(InventoryDepartment)
                .where(InventoryDepartment.name == "Alpha")
                .with_for_update(nowait=True)
            ).one()
            db.rollback()
            assert change.result().status_code == 200


def test_suggestions_run_out() -> None:
    """Ist jedes Kürzel vergeben, bleibt es leer, statt zu lang zu werden."""
    taken: set[str] = set()
    for _ in range(1100):
        taken.add(suggest_short("Alpha", taken))
    assert "" in taken
    assert max(map(len, taken)) == 3


@pytest.mark.parametrize("name", ["ǰahr", "\uff30\uff22 Lager", "ﬁliale", "ß", "···"])
def test_suggestion_is_a_valid_short(name: str) -> None:
    short = suggest_short(name)
    assert clean_short(short) == short


def test_change_department_look(db: Session) -> None:
    with client_for(["Bestand.Editor"], "bestand-abteilung") as client:
        for name in ("Alpha", "Beta"):
            client.post(f"{BASE}/departments", json={"name": name}, headers=HEADERS)
        rows = departments(client)
        url = f"{BASE}/departments/{rows['Alpha']['id']}"

        def put(**body: str) -> Any:
            return client.put(url, json={"name": "Alpha", **body}, headers=HEADERS)

        assert put(color="rot", short=" ax ").status_code == 200
        assert {key: departments(client)["Alpha"][key] for key in ("color", "short")} == {
            "color": "rot",
            "short": "AX",
        }
        # Nur umbenennen lässt Farbe und Kürzel stehen
        assert client.put(url, json={"name": "Gamma"}, headers=HEADERS).status_code == 200
        assert departments(client)["Gamma"]["short"] == "AX"
        twin = put(short="be")
        assert (twin.status_code, twin.json()["detail"]) == (409, "Das Kürzel BE hat schon Beta.")
        for wrong in ("", "ABCD", "A-", "<b>"):
            assert put(short=wrong).status_code == 422
        assert put(color="gold").status_code == 422
        entry = db.scalars(
            select(AuditLog)
            .where(
                AuditLog.action == "bestand.abteilung_geaendert",
                AuditLog.object_id == str(rows["Alpha"]["id"]),
            )
            .order_by(AuditLog.id)
            .limit(1)
        ).one()
        assert entry.details is not None
        assert entry.details["kuerzel_nachher"] == "AX"
    with client_for(["Bestand.Reader"], "bestand-abteilung-leser") as client:
        assert client.put(url, json={"name": "X", "short": "X"}, headers=HEADERS).status_code == 403


@pytest.mark.parametrize(
    ("name", "taken", "short"),
    [
        ("Technik", (), "TE"),
        ("Service und Montage", (), "SM"),
        ("Technik", ("TE", "TC"), "TH"),
        ("X", ("X",), "X2"),
        ("...", (), "A"),
        ("Große-Ärzte Nord Süd", (), "GÄN"),
    ],
)
def test_suggested_short(name: str, taken: tuple[str, ...], short: str) -> None:
    assert suggest_short(name, taken) == short
