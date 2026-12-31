"""IT-Bestand: Sortieren, Gruppieren, Excel-Export und Mehrfachbearbeitung der Listen."""

import io
import zipfile
from collections.abc import Iterator
from typing import Any

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.inventory_rooms import room_for_tests
from tests.test_inventory_staff import BASE, HEADERS, OID, device
from tests.test_inventory_staff import db as staff_db  # noqa: F401
from tests.test_m365_api import client_for
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import (
    InventoryCase,
    InventoryEvent,
    InventoryKit,
    InventoryPosition,
    InventoryWorkplace,
)


@pytest.fixture
def db(staff_db: Session) -> Iterator[Session]:  # noqa: F811
    staff_db.execute(delete(InventoryCase))
    staff_db.commit()
    yield staff_db
    staff_db.rollback()
    staff_db.execute(delete(InventoryCase))
    staff_db.commit()


def sheet(content: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        return archive.read("xl/worksheets/sheet1.xml").decode()


def position(client: Any, name: str, **extra: Any) -> int:
    created = client.post(f"{BASE}/positions", json={"name": name, **extra}, headers=HEADERS)
    assert created.status_code == 201, created.text
    return int(created.json()["id"])


def department(client: Any, name: str) -> int:
    master = client.post(f"{BASE}/departments", json={"name": name}, headers=HEADERS).json()
    return int(next(entry["id"] for entry in master["departments"] if entry["name"] == name))


@pytest.mark.db
def test_positions_sort_group_export_and_bulk(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "listen-stellen")
    reader = client_for(["Bestand.Reader"], "listen-stellen-leser")
    first = department(editor, "Abteilung A")
    second = department(editor, "Abteilung B")
    person = {"oid": OID, "name": "Ina Beispiel", "upn": "ina@example.com"}
    ids = [
        position(editor, "Cora", department_id=second),
        position(editor, "anton", department_id=first, person=person),
        position(editor, "Berta"),
    ]

    # Unbesetzt ohne Arbeitsplatz und Hardware: nur mit „Ausgeblendete zeigen“
    default = reader.get(f"{BASE}/positions", params={"sort": "stelle-ab"}).json()
    assert [entry["name"] for entry in default["items"]] == ["anton"] and default["hidden"] == 2
    listed = reader.get(f"{BASE}/positions", params={"sort": "stelle-ab", "hidden": "true"}).json()
    assert [entry["name"] for entry in listed["items"]] == ["Cora", "Berta", "anton"]
    assert sorted(listed["ids"]) == sorted(ids)
    grouped = reader.get(
        f"{BASE}/positions",
        params={"group": "abteilung", "sort": "stelle-auf", "limit": 2, "hidden": "true"},
    ).json()
    assert [entry["name"] for entry in grouped["items"]] == ["anton", "Cora"]
    assert grouped["groups"] == [
        {"key": "Abteilung A", "count": 1},
        {"key": "Abteilung B", "count": 1},
        {"key": "", "count": 1},
    ]
    assert reader.get(f"{BASE}/positions", params={"sort": "x;y"}).status_code == 422

    exported = reader.post(
        f"{BASE}/positions/export", json={"sort": "stelle-auf", "hidden": True}, headers=HEADERS
    )
    assert exported.status_code == 200
    text = sheet(exported.content)
    assert "Besetzt durch" in text and text.index("anton") < text.index("Cora")
    only = reader.post(f"{BASE}/positions/export", json={"ids": [ids[2]]}, headers=HEADERS)
    assert "Berta" in sheet(only.content) and "Cora" not in sheet(only.content)
    assert db.scalar(select(AuditLog.id).where(AuditLog.action == "bestand.stellen_exportiert"))

    # Abteilung für alle setzen: eine ist schon so
    body = {"ids": ids, "action": "setzen", "value": str(second)}
    assert (
        reader.post(f"{BASE}/positions/bulk/preview", json=body, headers=HEADERS).status_code == 403
    )
    preview = editor.post(f"{BASE}/positions/bulk/preview", json=body, headers=HEADERS).json()
    assert (preview["affected"], [group["kind"] for group in preview["groups"]]) == (
        2,
        ["aendern", "gleich"],
    )
    done = editor.post(f"{BASE}/positions/bulk/apply", json=body, headers=HEADERS).json()
    assert done == {"affected": 2, "unchanged": 1, "skipped": 0, "queued": False}
    db.expire_all()
    assert {db.get(InventoryPosition, i).department_id for i in ids} == {second}  # type: ignore[union-attr]
    events = db.scalars(select(InventoryEvent.text).where(InventoryEvent.position_id == ids[1]))
    assert any("Mehrfachbearbeitung" in text for text in events)
    bad = {**body, "value": "999999"}
    assert (
        editor.post(f"{BASE}/positions/bulk/preview", json=bad, headers=HEADERS).status_code == 422
    )

    # Löschen: Stelle mit Hardware bleibt
    device(editor, "Monitor", "Monitor an Stelle", position_id=ids[0])
    delete_body = {"ids": ids, "action": "loeschen"}
    preview = editor.post(f"{BASE}/positions/bulk/preview", json=delete_body, headers=HEADERS)
    groups = preview.json()["groups"]
    assert {"kind": "loeschen", "count": 2, "reason": ""} in groups
    assert {"kind": "nicht_moeglich", "count": 1, "reason": "hängt noch: Hardware"} in groups
    done = editor.post(f"{BASE}/positions/bulk/apply", json=delete_body, headers=HEADERS).json()
    assert (done["affected"], done["skipped"]) == (2, 1)
    db.expire_all()
    assert db.scalars(select(InventoryPosition.id)).all() == [ids[0]]
    assert db.scalar(
        select(AuditLog.id).where(AuditLog.action == "bestand.stellen_mehrfach_geloescht")
    )


@pytest.mark.db
def test_workplaces_bulk_room_kit_delete_and_export(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "listen-plaetze")
    room = room_for_tests(db, "T.11")
    other = room_for_tests(db, "T.12")
    db.commit()
    created = [
        editor.post(f"{BASE}/workplaces", json={"room_id": room}, headers=HEADERS).json()["id"]
        for _ in range(3)
    ]
    editor.put(f"{BASE}/workplaces/{created[0]}/spot", json={"x": 10, "y": 20}, headers=HEADERS)
    kit = InventoryKit(name="Vorlage A")
    db.add(kit)
    db.commit()

    listed = editor.get(f"{BASE}/workplaces", params={"group": "standort"}).json()
    site_id = listed["items"][0]["site_id"]
    assert listed["groups"] == [{"key": f"Testhaus #{site_id}", "count": 3}]
    assert listed["items"][0]["site"] == "Testhaus"

    move = {"ids": created, "action": "setzen", "field": "room_id", "value": str(other)}
    preview = editor.post(f"{BASE}/workplaces/bulk/preview", json=move, headers=HEADERS).json()
    assert preview["affected"] == 3 and "T.12" in preview["samples"][0]["after"]
    editor.post(f"{BASE}/workplaces/bulk/apply", json=move, headers=HEADERS)
    db.expire_all()
    first = db.get(InventoryWorkplace, created[0])
    assert first is not None and first.room_id == other and first.spot_x is None

    set_kit = {"ids": created, "action": "setzen", "field": "kit_id", "value": str(kit.id)}
    done = editor.post(f"{BASE}/workplaces/bulk/apply", json=set_kit, headers=HEADERS).json()
    assert done["affected"] == 3
    for bad in (
        {**move, "value": "999999"},
        {**set_kit, "value": "x"},
        {"ids": created, "action": "setzen"},
        {"ids": [*created, 999_999], "action": "loeschen"},
    ):
        response = editor.post(f"{BASE}/workplaces/bulk/preview", json=bad, headers=HEADERS)
        assert response.status_code == 422, bad

    exported = editor.post(f"{BASE}/workplaces/export", json={}, headers=HEADERS)
    assert "Vorlage A" in sheet(exported.content)

    device(editor, "Monitor", "Monitor am Platz", workplace_id=created[1])
    done = editor.post(
        f"{BASE}/workplaces/bulk/apply",
        json={"ids": created, "action": "loeschen"},
        headers=HEADERS,
    ).json()
    assert (done["affected"], done["skipped"]) == (2, 1)
    db.expire_all()
    assert db.scalars(select(InventoryWorkplace.id)).all() == [created[1]]


@pytest.mark.db
def test_cases_bulk_take_status_sort_and_export(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "listen-vorgaenge")
    reader = client_for(["Bestand.Reader"], "listen-vorgaenge-leser")
    rows = [
        InventoryCase(number=f"VG-T{n}", kind="neu", title=f"Gerät {n}", status=state)
        for n, state in ((1, "neu"), (2, "arbeit"), (3, "fertig"))
    ]
    db.add_all(rows)
    db.commit()
    ids = [row.id for row in rows]

    listed = reader.get(f"{BASE}/cases", params={"state": "alle", "sort": "nummer-auf"}).json()
    assert [entry["number"] for entry in listed["cases"]] == ["VG-T1", "VG-T2", "VG-T3"]
    by_status = reader.get(f"{BASE}/cases", params={"state": "alle", "group": "status"}).json()
    assert [group["key"] for group in by_status["groups"]] == ["arbeit", "fertig", "neu"]

    take = {"ids": ids, "action": "uebernehmen"}
    preview = editor.post(f"{BASE}/cases/bulk/preview", json=take, headers=HEADERS).json()
    assert {"kind": "nicht_moeglich", "count": 1, "reason": "schon abgeschlossen"} in preview[
        "groups"
    ]
    done = editor.post(f"{BASE}/cases/bulk/apply", json=take, headers=HEADERS).json()
    assert (done["affected"], done["skipped"]) == (2, 1)
    again = editor.post(f"{BASE}/cases/bulk/apply", json=take, headers=HEADERS).json()
    assert (again["affected"], again["unchanged"]) == (0, 2)

    back = {"ids": ids[:2], "action": "status", "status": "neu"}
    assert (
        editor.post(f"{BASE}/cases/bulk/apply", json=back, headers=HEADERS).json()["affected"] == 2
    )
    db.expire_all()
    assert [db.get(InventoryCase, i).status for i in ids] == ["neu", "neu", "fertig"]  # type: ignore[union-attr]
    no_status = {"ids": ids, "action": "status"}
    assert (
        editor.post(f"{BASE}/cases/bulk/preview", json=no_status, headers=HEADERS).status_code
        == 422
    )
    assert reader.post(f"{BASE}/cases/bulk/apply", json=take, headers=HEADERS).status_code == 403

    exported = reader.post(f"{BASE}/cases/export", json={"state": "alle"}, headers=HEADERS)
    text = sheet(exported.content)
    assert "Bearbeitet von" in text and "VG-T3" in text


@pytest.mark.db
def test_card_lists_sort_and_export(db: Session) -> None:
    reader = client_for(["Bestand.Reader"], "listen-karten-leser")
    for path, key in (("issues", "issues"), ("loans", "loans"), ("returns", "returns")):
        listed = reader.get(
            f"{BASE}/{path}", params={"state": "alle", "sort": "nummer-ab", "group": "status"}
        )
        assert listed.status_code == 200, path
        assert key in listed.json() and listed.json()["groups"] == []
        exported = reader.post(f"{BASE}/{path}/export", json={"state": "alle"}, headers=HEADERS)
        assert exported.status_code == 200, path
        assert "Nummer" in sheet(exported.content)
