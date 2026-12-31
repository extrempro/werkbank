"""IT-Bestand: Stellen, Arbeitsplätze, Ausstattungsvorlagen, Nummernkreise, Personensuche."""

import re
from collections.abc import Iterator
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_m365_api import ORIGIN, client_for
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import (
    InventoryCity,
    InventoryDepartment,
    InventoryFloor,
    InventoryHardware,
    InventoryKind,
    InventoryKit,
    InventoryPosition,
    InventoryRoom,
    InventorySection,
    InventorySite,
    InventoryWorkplace,
)
from werkbank.modules.inventory.people import (
    PeopleError,
    Person,
    get_people_finder,
    parse_people,
    search_term,
)
from werkbank.modules.inventory.staff import format_number

BASE = "/api/inventory"
HEADERS = {"Origin": ORIGIN}
OID = "11111111-2222-3333-4444-555555555555"
OID_2 = "66666666-7777-8888-9999-000000000000"


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        db_session.execute(delete(InventoryHardware))
        for model in (
            InventoryWorkplace,
            InventoryPosition,
            InventoryKit,
            InventoryDepartment,
            InventoryRoom,
            InventoryFloor,
            InventorySection,
            InventorySite,
            InventoryCity,
        ):
            db_session.execute(delete(model))
        db_session.execute(delete(InventoryKind).where(InventoryKind.name.like("Test%")))
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


def overrides(client: TestClient) -> dict[Any, Any]:
    return cast(FastAPI, client.app).dependency_overrides


def kind_id(client: Any, name: str) -> int:
    kinds = client.get(f"{BASE}/master-data").json()["kinds"]
    return int(next(kind["id"] for kind in kinds if kind["name"] == name))


def device(client: Any, kind: str, name: str, **extra: Any) -> dict[str, Any]:
    response = client.post(
        f"{BASE}/hardware",
        json={"kind_id": kind_id(client, kind), "name": name, **extra},
        headers=HEADERS,
    )
    assert response.status_code == 201, response.text
    return dict(response.json())


# --- ohne Datenbank -------------------------------------------------------------------


def test_search_term_and_people_parsing() -> None:
    assert search_term('  Alex "Beispiel"\\ ') == "Alex Beispiel"
    assert len(search_term("x" * 200)) == 60
    people = parse_people(
        [
            {
                "id": OID.upper(),
                "displayName": " Alex Beispiel ",
                "userPrincipalName": "alex@example.com",
                "accountEnabled": False,
            },
            {"id": "keine-id", "displayName": "Falsch"},
            {"displayName": "ohne id"},
        ]
    )
    assert people == [
        Person(
            oid=OID,
            name="Alex Beispiel",
            upn="alex@example.com",
            department="",
            job_title="",
            enabled=False,
        )
    ]
    assert format_number("ST-", 7) == "ST-007"
    assert format_number("AP", 1234) == "AP1234"


# --- mit Datenbank --------------------------------------------------------------------


@pytest.mark.db
def test_people_search_needs_editor_and_reports_errors(db: Session) -> None:
    reader = client_for(["Bestand.Reader"], "stellen-leser")
    assert reader.get(f"{BASE}/people", params={"q": "alex"}).status_code == 403

    editor = client_for(["Bestand.Editor"], "stellen-suche")
    seen: list[str] = []

    def finder(query: str) -> list[Person]:
        seen.append(query)
        return [Person(OID, "Alex Beispiel", "alex@example.com", "Einkauf", "", True)]

    overrides(editor)[get_people_finder] = lambda: finder
    hits = editor.get(f"{BASE}/people", params={"q": "alex"}).json()
    assert hits[0]["oid"] == OID and hits[0]["department"] == "Einkauf"
    assert seen == ["alex"]
    assert editor.get(f"{BASE}/people", params={"q": "a"}).status_code == 422

    def broken(query: str) -> list[Person]:
        raise PeopleError("Die Verbindung zu Entra ist nicht eingerichtet.")

    overrides(editor)[get_people_finder] = lambda: broken
    failed = editor.get(f"{BASE}/people", params={"q": "alex"})
    assert failed.status_code == 503
    assert "nicht eingerichtet" in failed.json()["detail"]


@pytest.mark.db
def test_positions_numbers_and_people(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "stellen-pflege")
    reader = client_for(["Bestand.Reader"], "stellen-lesen")
    master = editor.post(f"{BASE}/departments", json={"name": "Einkauf"}, headers=HEADERS).json()
    department = master["departments"][0]
    assert department["used"] == 0

    ranges = editor.put(
        f"{BASE}/number-ranges/stelle", json={"prefix": "TST-"}, headers=HEADERS
    ).json()
    assert next(entry for entry in ranges if entry["key"] == "stelle")["prefix"] == "TST-"
    for bad in ("", "a b", "x" * 11, "-ST", "ST<"):
        assert (
            editor.put(
                f"{BASE}/number-ranges/stelle", json={"prefix": bad}, headers=HEADERS
            ).status_code
            == 422
        ), bad
    assert (
        reader.put(
            f"{BASE}/number-ranges/stelle", json={"prefix": "X"}, headers=HEADERS
        ).status_code
        == 403
    )

    body = {
        "name": "Sachbearbeitung Einkauf",
        "department_id": department["id"],
        "person": {"oid": OID, "name": "Alex Beispiel", "upn": "alex@example.com"},
    }
    created = editor.post(f"{BASE}/positions", json=body, headers=HEADERS)
    assert created.status_code == 201, created.text
    position = created.json()
    assert re.fullmatch(r"TST-\d{3,}", position["number"])
    assert position["person"]["name"] == "Alex Beispiel"
    assert position["department"] == "Einkauf"
    assert [event["text"] for event in position["events"]][::-1] == [
        "Stelle angelegt",
        "Besetzt durch Alex Beispiel",
    ]
    second = editor.post(f"{BASE}/positions", json={"name": "Zweite"}, headers=HEADERS).json()
    assert second["number"] != position["number"]
    assert second["person"] is None

    for invalid in (
        {"name": " "},
        {"name": "a\nb"},
        {"name": "X", "department_id": 999999},
        {"name": "X", "person": {"oid": "keine-oid", "name": "A"}},
        {"name": "X", "person": {"oid": OID, "name": " "}},
    ):
        response = editor.post(f"{BASE}/positions", json=invalid, headers=HEADERS)
        assert response.status_code == 422, invalid
    assert reader.post(f"{BASE}/positions", json={"name": "X"}, headers=HEADERS).status_code == 403

    url = f"{BASE}/positions/{position['id']}"
    changed = editor.put(
        url,
        json={**body, "person": {"oid": OID_2, "name": "Kim Muster", "upn": "kim@example.com"}},
        headers=HEADERS,
    ).json()
    assert changed["person"]["oid"] == OID_2
    assert "Besetzung: Alex Beispiel → Kim Muster" in changed["events"][0]["text"]
    vacant = editor.put(url, json={**body, "person": None}, headers=HEADERS).json()
    assert vacant["person"] is None
    assert reader.get(url).json()["number"] == position["number"]
    # Unbesetzt, ohne Arbeitsplatz und Hardware: im IT-Bestand ausgeblendet
    default = reader.get(f"{BASE}/positions").json()
    assert default["total"] == 0 and default["hidden"] == 2
    listed = reader.get(f"{BASE}/positions", params={"hidden": "true"}).json()
    assert listed["total"] == 2 and listed["hidden"] == 2
    assert {entry["id"] for entry in listed["items"]} == {position["id"], second["id"]}
    assert all(entry["hidden"] for entry in listed["items"])
    # Name ohne Konto und Beschäftigungsgruppe gehören zur gemeinsamen Stelle
    texted = editor.put(
        url,
        json={**body, "person": None, "person_text": "Ina Ohnekonto", "staff_group": "EG 5"},
        headers=HEADERS,
    ).json()
    assert texted["person_text"] == "Ina Ohnekonto" and texted["staff_group"] == "EG 5"
    assert "Ina Ohnekonto (ohne Konto)" in texted["events"][0]["text"]
    # Suche und Seiten im Backend
    found = reader.get(f"{BASE}/positions", params={"q": "ohnekonto", "hidden": "true"}).json()
    assert [entry["id"] for entry in found["items"]] == [position["id"]]
    found = reader.get(f"{BASE}/positions", params={"q": "einkauf", "hidden": "true"}).json()
    assert [entry["id"] for entry in found["items"]] == [position["id"]]
    paged = reader.get(
        f"{BASE}/positions", params={"limit": 1, "offset": 1, "hidden": "true"}
    ).json()
    assert paged["total"] == 2 and len(paged["items"]) == 1
    assert reader.get(f"{BASE}/positions", params={"limit": 201}).status_code == 422

    # Audit ohne Namen der Personen
    details = db.scalars(
        select(AuditLog.details).where(AuditLog.action == "bestand.stelle_geaendert")
    ).all()
    assert details and all("Kim" not in str(entry) for entry in details)

    # Abteilung in Gebrauch: nicht löschbar
    assert (
        editor.delete(f"{BASE}/departments/{department['id']}", headers=HEADERS).status_code == 409
    )

    # Stelle mit Hardware: nicht löschbar
    notebook = device(editor, "Notebook", "Notebook 14", position_id=position["id"])
    assert notebook["holder"] == f"{position['number']} Sachbearbeitung Einkauf"
    assert notebook["holder_ref"] == {
        "kind": "stelle",
        "id": position["id"],
        "label": notebook["holder"],
    }
    assert editor.delete(url, headers=HEADERS).status_code == 409
    assert reader.get(url).json()["hardware"] == 1
    assert editor.delete(f"{BASE}/positions/{second['id']}", headers=HEADERS).status_code == 200

    # Suche findet Stellen
    hits = reader.get("/api/search", params={"q": "sachbearbeitung"}).json()["hits"]
    assert any(hit["kind"] == "Stelle" for hit in hits)


@pytest.mark.db
def test_workplaces_kits_and_equipment(db: Session) -> None:
    editor = client_for(["Bestand.Editor", "Standorte.Admin"], "plaetze-pflege")
    city = editor.post(f"{BASE}/cities", json={"name": "Musterstadt"}, headers=HEADERS).json()
    city_id = city["cities"][0]["id"]
    site = editor.post(
        f"{BASE}/sites", json={"name": "Haus Nord", "city_id": city_id}, headers=HEADERS
    ).json()
    site_id = site["cities"][0]["sites"][0]["id"]
    section = editor.post(
        f"{BASE}/sections", json={"name": "Bauteil A", "site_id": site_id}, headers=HEADERS
    ).json()
    section_id = section["cities"][0]["sites"][0]["sections"][0]["id"]
    floor = editor.post(
        f"{BASE}/floors",
        json={"name": "EG", "section_id": section_id, "position": 0},
        headers=HEADERS,
    ).json()
    room = editor.post(
        f"{BASE}/floors/{floor['id']}/rooms",
        json={"name": "0.12", "x": 10, "y": 10, "w": 20, "h": 20},
        headers=HEADERS,
    ).json()["rooms"][0]

    monitor_kind = kind_id(editor, "Monitor")
    notebook_kind = kind_id(editor, "Notebook")
    pc_kind = kind_id(editor, "PC")
    master = editor.post(
        f"{BASE}/kits",
        json={
            "name": "Büro Standard",
            "rows": [
                {"label": "Rechner", "count": 1, "kind_ids": [notebook_kind, pc_kind]},
                {"label": "Monitor", "count": 2, "kind_ids": [monitor_kind]},
            ],
        },
        headers=HEADERS,
    ).json()
    kit = master["kits"][0]
    assert kit["rows"][1] == {"label": "Monitor", "count": 2, "kind_ids": [monitor_kind]}
    for bad in (
        {"name": "Leer", "rows": []},
        {"name": "X", "rows": [{"label": "A", "count": 0, "kind_ids": [monitor_kind]}]},
        {"name": "X", "rows": [{"label": "A", "count": 1, "kind_ids": []}]},
        {"name": "X", "rows": [{"label": "A", "count": 1, "kind_ids": [999999]}]},
    ):
        assert editor.post(f"{BASE}/kits", json=bad, headers=HEADERS).status_code == 422, bad

    alex = editor.post(f"{BASE}/positions", json={"name": "Stelle A"}, headers=HEADERS).json()
    kim = editor.post(f"{BASE}/positions", json={"name": "Stelle B"}, headers=HEADERS).json()

    # Einzelarbeitsplatz mit zwei Stellen: abgelehnt
    too_many = editor.post(
        f"{BASE}/workplaces",
        json={"room_id": room["id"], "position_ids": [alex["id"], kim["id"]]},
        headers=HEADERS,
    )
    assert too_many.status_code == 422

    created = editor.post(
        f"{BASE}/workplaces",
        json={
            "name": "Fenster",
            "room_id": room["id"],
            "kit_id": kit["id"],
            "position_ids": [alex["id"]],
        },
        headers=HEADERS,
    )
    assert created.status_code == 201, created.text
    workplace = created.json()
    assert workplace["place"] == "0.12 · Haus Nord, EG"
    assert workplace["location"]["room_id"] == room["id"]
    assert workplace["equipment"]["missing"] == 3
    assert workplace["complete"] is False

    # Hardware am Platz und an der Stelle zählt; jedes Gerät nur einmal
    device(editor, "Notebook", "Notebook A", position_id=alex["id"])
    device(editor, "Monitor", "Monitor 1", workplace_id=workplace["id"])
    url = f"{BASE}/workplaces/{workplace['id']}"
    check = editor.get(url).json()["equipment"]
    assert [(row["label"], row["have"], row["need"]) for row in check["rows"]] == [
        ("Rechner", 1, 1),
        ("Monitor", 1, 2),
    ]
    assert check["missing"] == 1
    device(editor, "Monitor", "Monitor 2", workplace_id=workplace["id"])
    done = editor.get(url).json()
    assert done["complete"] is True and done["equipment"]["missing"] == 0

    # Gerät an Stelle und Platz zugleich: abgelehnt
    both = editor.post(
        f"{BASE}/hardware",
        json={
            "kind_id": monitor_kind,
            "name": "Doppelt",
            "position_id": alex["id"],
            "workplace_id": workplace["id"],
        },
        headers=HEADERS,
    )
    assert both.status_code == 422

    # Geteilt mit zwei Stellen; der Verlauf beider Stellen vermerkt das
    shared = editor.put(
        url,
        json={
            "name": "Fenster",
            "room_id": room["id"],
            "shared": True,
            "kit_id": kit["id"],
            "position_ids": [alex["id"], kim["id"]],
        },
        headers=HEADERS,
    ).json()
    assert [entry["id"] for entry in shared["positions"]] == [alex["id"], kim["id"]]
    kim_view = editor.get(f"{BASE}/positions/{kim['id']}").json()
    assert kim_view["workplaces"] == 1
    assert kim_view["sites"] == "Haus Nord"
    assert kim_view["events"][0]["text"].startswith("Arbeitsplatz verknüpft:")
    # Hardware des Arbeitsplatzes erscheint bei der Stelle getrennt von der eigenen
    assert kim_view["hardware_list"] == []
    via = kim_view["workplace_hardware"]
    assert [entry["workplace"]["id"] for entry in via] == [workplace["id"]]
    assert via[0]["positions"] == 2 and via[0]["workplace"]["shared"] is True
    assert {item["name"] for item in via[0]["devices"]} >= {"Monitor 2"}

    assignees = editor.get(f"{BASE}/assignees").json()
    assert {entry["id"] for entry in assignees["workplaces"]} == {workplace["id"]}

    # Löschsperren: Vorlage und Raum in Gebrauch, Platz mit Hardware, Art in Vorlage
    assert editor.delete(f"{BASE}/kits/{kit['id']}", headers=HEADERS).status_code == 409
    assert editor.delete(f"{BASE}/rooms/{room['id']}", headers=HEADERS).status_code == 409
    assert editor.delete(url, headers=HEADERS).status_code == 409
    test_kind = editor.post(f"{BASE}/kinds", json={"name": "Test Kamera"}, headers=HEADERS).json()
    test_kind_id = next(
        entry["id"] for entry in test_kind["kinds"] if entry["name"] == "Test Kamera"
    )
    editor.put(
        f"{BASE}/kits/{kit['id']}",
        json={
            "name": "Büro Standard",
            "rows": [{"label": "Kamera", "count": 1, "kind_ids": [test_kind_id]}],
        },
        headers=HEADERS,
    )
    assert editor.delete(f"{BASE}/kinds/{test_kind_id}", headers=HEADERS).status_code == 409

    # Platz ohne Hardware lässt sich löschen
    empty = editor.post(
        f"{BASE}/workplaces", json={"position_ids": [], "room_id": room["id"]}, headers=HEADERS
    ).json()
    assert empty["complete"] is None
    lists = editor.get(f"{BASE}/workplaces", params={"filter": "frei"}).json()
    assert [entry["id"] for entry in lists["items"]] == [empty["id"]]
    found = editor.get(f"{BASE}/workplaces", params={"q": "stelle a"}).json()
    assert [entry["id"] for entry in found["items"]] == [workplace["id"]]
    assert editor.get(f"{BASE}/workplaces", params={"filter": "x"}).status_code == 422
    gone = editor.delete(f"{BASE}/workplaces/{empty['id']}", headers=HEADERS)
    assert gone.status_code == 200
    assert gone.json() == {"id": empty["id"]}
    left = editor.get(f"{BASE}/workplaces").json()
    assert {entry["id"] for entry in left["items"]} == {workplace["id"]}

    # Suche findet Arbeitsplätze
    hits = editor.get("/api/search", params={"q": workplace["number"]}).json()["hits"]
    assert any(
        hit["kind"] == "Arbeitsplatz" and hit["title"] == workplace["number"] for hit in hits
    )


@pytest.mark.db
def test_room_list_description_and_occupancy(db: Session) -> None:
    editor = client_for(["Bestand.Editor", "Standorte.Admin"], "raumliste-pflege")
    city = editor.post(f"{BASE}/cities", json={"name": "Beispielstadt"}, headers=HEADERS).json()
    city_id = city["cities"][0]["id"]
    site = editor.post(
        f"{BASE}/sites", json={"name": "Haus Süd", "city_id": city_id}, headers=HEADERS
    ).json()
    site_id = site["cities"][0]["sites"][0]["id"]
    section = editor.post(
        f"{BASE}/sections", json={"name": "Bauteil B", "site_id": site_id}, headers=HEADERS
    ).json()
    section_id = section["cities"][0]["sites"][0]["sections"][0]["id"]
    floor = editor.post(
        f"{BASE}/floors",
        json={"name": "1. OG", "section_id": section_id, "position": 1},
        headers=HEADERS,
    ).json()
    rooms_url = f"{BASE}/floors/{floor['id']}/rooms"
    created = editor.post(
        rooms_url,
        json={"name": "R. 101", "description": "  Besprechung  ", "x": 0, "y": 0, "w": 20, "h": 20},
        headers=HEADERS,
    ).json()
    meeting = created["rooms"][0]
    assert meeting["description"] == "Besprechung"
    office = editor.post(
        rooms_url,
        json={"name": "R. 102", "x": 30, "y": 0, "w": 20, "h": 20},
        headers=HEADERS,
    ).json()["rooms"][1]
    assert office["description"] == "" and office["workplaces"] == 0 and office["people"] == []

    # Verschieben ohne Beschreibung lässt sie stehen; leerer Text löscht sie
    moved = editor.put(
        f"{BASE}/rooms/{meeting['id']}",
        json={"name": "R. 101", "x": 1, "y": 0, "w": 20, "h": 20},
        headers=HEADERS,
    ).json()
    assert moved["rooms"][0]["description"] == "Besprechung"
    cleared = editor.put(
        f"{BASE}/rooms/{meeting['id']}",
        json={"name": "R. 101", "description": "", "x": 1, "y": 0, "w": 20, "h": 20},
        headers=HEADERS,
    ).json()
    assert cleared["rooms"][0]["description"] == ""

    # Zwei Arbeitsplätze im Büro: einer mit Stelle und Person, einer ohne Stelle
    staffed = editor.post(f"{BASE}/positions", json={"name": "Stelle Raum"}, headers=HEADERS).json()
    position = db.get(InventoryPosition, staffed["id"])
    assert position is not None
    position.person_name = "Ina Beispiel"
    position.person_oid = "00000000-0000-0000-0000-00000000000a"
    db.commit()
    for ids in ([staffed["id"]], []):
        done = editor.post(
            f"{BASE}/workplaces",
            json={"room_id": office["id"], "position_ids": ids},
            headers=HEADERS,
        )
        assert done.status_code == 201, done.text
    shown = editor.get(f"{BASE}/floors/{floor['id']}").json()["rooms"][1]
    assert shown["name"] == "R. 102"
    assert shown["workplaces"] == 2 and shown["workplaces_free"] == 1
    # Mit Objekt-ID für den Avatar; ohne Konto in Entra bleibt sie leer
    assert shown["people"] == [
        {"name": "Ina Beispiel", "oid": "00000000-0000-0000-0000-00000000000a"}
    ]
    position.person_oid = None
    db.commit()
    shown = editor.get(f"{BASE}/floors/{floor['id']}").json()["rooms"][1]
    assert shown["people"] == [{"name": "Ina Beispiel", "oid": None}]
    # Im Standortbaum: freie Plätze je Etage
    briefs = [
        brief
        for city in editor.get(f"{BASE}/locations").json()["cities"]
        for site in city["sites"]
        for section in site["sections"]
        for brief in section["floors"]
    ]
    assert next(b for b in briefs if b["id"] == floor["id"])["workplaces_free"] == 1


@pytest.mark.db
def test_pool_workplaces_with_purpose_and_department(db: Session) -> None:
    editor = client_for(["Bestand.Editor", "Standorte.Admin"], "pool-pflege")
    master = editor.get(f"{BASE}/master-data").json()
    # Vorschläge aus der Migration
    assert {"Desk-Sharing", "Gast", "Schulung", "Besprechung"} <= {
        entry["name"] for entry in master["purposes"]
    }
    purposes = editor.post(f"{BASE}/purposes", json={"name": "Werkstatt"}, headers=HEADERS)
    assert purposes.status_code == 201, purposes.text
    werkstatt = next(p for p in purposes.json()["purposes"] if p["name"] == "Werkstatt")
    assert (
        editor.post(f"{BASE}/purposes", json={"name": "werkstatt"}, headers=HEADERS).status_code
        == 409
    )
    departments = editor.post(f"{BASE}/departments", json={"name": "Abt. Pool"}, headers=HEADERS)
    department = next(d for d in departments.json()["departments"] if d["name"] == "Abt. Pool")

    city = editor.post(f"{BASE}/cities", json={"name": "Poolstadt"}, headers=HEADERS).json()
    site = editor.post(
        f"{BASE}/sites",
        json={"name": "Haus P", "city_id": city["cities"][0]["id"]},
        headers=HEADERS,
    ).json()
    section = editor.post(
        f"{BASE}/sections",
        json={"name": "Teil P", "site_id": site["cities"][0]["sites"][0]["id"]},
        headers=HEADERS,
    ).json()
    floor = editor.post(
        f"{BASE}/floors",
        json={"name": "EG", "section_id": section["cities"][0]["sites"][0]["sections"][0]["id"]},
        headers=HEADERS,
    ).json()
    room = editor.post(
        f"{BASE}/floors/{floor['id']}/rooms",
        json={"name": "P.01", "x": 0, "y": 0, "w": 20, "h": 20},
        headers=HEADERS,
    ).json()["rooms"][0]
    position = editor.post(f"{BASE}/positions", json={"name": "Stelle P"}, headers=HEADERS).json()

    # Pool ohne Zweck, mit Stelle oder mit unbekanntem Zweck: abgelehnt
    for bad in (
        {"room_id": room["id"], "pool": True},
        {
            "room_id": room["id"],
            "pool": True,
            "purpose_id": werkstatt["id"],
            "position_ids": [position["id"]],
        },
        {"room_id": room["id"], "pool": True, "purpose_id": 999999},
    ):
        assert editor.post(f"{BASE}/workplaces", json=bad, headers=HEADERS).status_code == 422, bad

    created = editor.post(
        f"{BASE}/workplaces",
        json={
            "room_id": room["id"],
            "pool": True,
            "shared": True,
            "purpose_id": werkstatt["id"],
            "department_id": department["id"],
        },
        headers=HEADERS,
    )
    assert created.status_code == 201, created.text
    pool = created.json()
    assert pool["pool"] is True and pool["shared"] is False
    assert pool["purpose"] == "Werkstatt" and pool["department"] == "Abt. Pool"
    # Ein freier Arbeitsplatz zum Vergleich
    free = editor.post(f"{BASE}/workplaces", json={"room_id": room["id"]}, headers=HEADERS).json()

    listed = editor.get(f"{BASE}/workplaces", params={"filter": "pool"}).json()["items"]
    assert [entry["id"] for entry in listed] == [pool["id"]]
    free_ids = [
        e["id"] for e in editor.get(f"{BASE}/workplaces", params={"filter": "frei"}).json()["items"]
    ]
    assert free["id"] in free_ids and pool["id"] not in free_ids
    found = editor.get(f"{BASE}/workplaces", params={"q": "werkstatt"}).json()["items"]
    assert [entry["id"] for entry in found] == [pool["id"]]
    # In der Raumliste zählt nur der freie Platz als frei
    shown = editor.get(f"{BASE}/floors/{floor['id']}").json()["rooms"][0]
    assert shown["workplaces"] == 2 and shown["workplaces_free"] == 1

    # Stellen der Abteilung sehen den Pool als möglichen Arbeitsplatz, andere nicht
    member = editor.post(
        f"{BASE}/positions",
        json={"name": "Stelle im Pool", "department_id": department["id"]},
        headers=HEADERS,
    ).json()
    detail = editor.get(f"{BASE}/positions/{member['id']}").json()
    assert [entry["id"] for entry in detail["pool_list"]] == [pool["id"]]
    assert detail["pool_list"][0]["purpose"] == "Werkstatt"
    assert detail["pool_positions"] == 1 and detail["pool_workplaces"] == 1
    # Feste Arbeitsplätze und Hardware bleiben davon unberührt
    assert detail["workplaces"] == 0 and detail["workplace_list"] == []
    other = editor.get(f"{BASE}/positions/{position['id']}").json()
    assert other["pool_list"] == [] and other["pool_workplaces"] == 0
    found_member = editor.get(
        f"{BASE}/positions", params={"q": "Stelle im Pool", "hidden": "true"}
    ).json()["items"]
    assert found_member[0]["pool_workplaces"] == 1
    # Der Pool-Arbeitsplatz nennt die Stellen seiner Abteilung
    assert [
        p["id"] for p in editor.get(f"{BASE}/workplaces/{pool['id']}").json()["pool_positions"]
    ] == [member["id"]]
    # Standort der Stelle: die Räume des Pools als möglich
    where = editor.get(f"{BASE}/whereabouts/stelle/{member['id']}").json()
    assert where["floors"] == []
    assert where["pool"][0]["workplace_ids"] == [pool["id"]]
    editor.delete(f"{BASE}/positions/{member['id']}", headers=HEADERS)

    # Zweck und Abteilung lassen sich nicht löschen, solange sie verwendet werden
    assert editor.delete(f"{BASE}/purposes/{werkstatt['id']}", headers=HEADERS).status_code == 409
    assert (
        editor.delete(f"{BASE}/departments/{department['id']}", headers=HEADERS).status_code == 409
    )
    used = editor.get(f"{BASE}/master-data").json()
    assert next(p for p in used["purposes"] if p["id"] == werkstatt["id"])["used"] == 1
    assert next(d for d in used["departments"] if d["id"] == department["id"])["used"] == 1

    # Zurück zum Einzelarbeitsplatz: Zweck und Abteilung fallen weg, Verlauf nennt den Typ
    back = editor.put(
        f"{BASE}/workplaces/{pool['id']}",
        json={"room_id": room["id"], "position_ids": [position["id"]]},
        headers=HEADERS,
    )
    assert back.status_code == 200, back.text
    single = back.json()
    assert (
        single["pool"] is False and single["purpose_id"] is None and single["department_id"] is None
    )
    assert any("Typ: einzeln" in event["text"] for event in single["events"])
    assert editor.delete(f"{BASE}/purposes/{werkstatt['id']}", headers=HEADERS).status_code == 200


def test_history_keeps_old_and_new_person_with_long_names() -> None:
    from werkbank.modules.inventory.staff import PositionState, state_changes

    old = PositionState("A" * 120, "a" * 120, "", "", (None, "x"), "X" * 200, False)
    new = PositionState("B" * 120, "b" * 120, "", "", (None, "y"), "Y" * 200, False)
    text = "In der Lizenzverwaltung geändert (mehrere Stellen): " + "; ".join(
        state_changes(old, new).values()
    )
    assert f"{'X' * 119}… → {'Y' * 119}…" in text[:400]
