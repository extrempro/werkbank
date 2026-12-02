"""IT-Bestand: Mehrfachbearbeitung und Excel-Export der Hardware."""

import io
import zipfile
from datetime import date
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.inventory_rooms import room_for_tests
from tests.test_inventory import BASE, HEADERS, db, hardware_body, kind_id, reason_id
from tests.test_m365_api import client_for
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import InventoryEvent

__all__ = ["db"]


def make(client: Any, name: str, serial: str, kind: str = "Monitor") -> int:
    created = client.post(
        f"{BASE}/hardware",
        json=hardware_body(client, name=name, serial=serial, kind_id=kind_id(client, kind)),
        headers=HEADERS,
    )
    assert created.status_code == 201, created.text
    return int(created.json()["id"])


def sheet_text(content: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        return archive.read("xl/worksheets/sheet1.xml").decode()


@pytest.mark.db
def test_bulk_needs_editor_and_existing_devices(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "bestand-mehrfach-rechte")
    reader = client_for(["Bestand.Reader"], "bestand-mehrfach-leser")
    first = make(editor, "Monitor A", "SN-B1")
    body = {"ids": [first], "action": "setzen", "field": "purchased_on", "value": "2024-05-01"}
    assert (
        reader.post(f"{BASE}/hardware/bulk/preview", json=body, headers=HEADERS).status_code == 403
    )
    assert reader.post(f"{BASE}/hardware/bulk/apply", json=body, headers=HEADERS).status_code == 403
    missing = {**body, "ids": [first, 999_999]}
    assert (
        editor.post(f"{BASE}/hardware/bulk/preview", json=missing, headers=HEADERS).status_code
        == 422
    )
    for bad in (
        {**body, "value": "morgen"},
        {**body, "value": "1980-01-01"},
        {**body, "field": "kind_id", "value": "999999"},
        {**body, "field": "room_id", "value": "x"},
        {**body, "field": None},
        {"ids": [first], "action": "ausmustern"},
    ):
        response = editor.post(f"{BASE}/hardware/bulk/preview", json=bad, headers=HEADERS)
        assert response.status_code == 422, bad
    # Lesen darf exportieren
    exported = reader.post(f"{BASE}/hardware/export", json={}, headers=HEADERS)
    assert exported.status_code == 200
    assert "Monitor A" in sheet_text(exported.content)


@pytest.mark.db
def test_bulk_set_room_and_model_with_history(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "bestand-mehrfach-setzen")
    first = make(editor, "Monitor A", "SN-B1")
    second = make(editor, "Monitor B", "SN-B2")
    room = room_for_tests(db, "T.42")
    db.commit()
    body = {"ids": [first, second], "action": "setzen", "field": "room_id", "value": str(room)}
    preview = editor.post(f"{BASE}/hardware/bulk/preview", json=body, headers=HEADERS).json()
    assert preview["affected"] == 2
    assert preview["samples"][0]["before"] == "kein Raum"
    assert "T.42" in preview["samples"][0]["after"]
    done = editor.post(f"{BASE}/hardware/bulk/apply", json=body, headers=HEADERS).json()
    assert done == {"affected": 2, "unchanged": 0, "skipped": 0, "queued": False}
    # Noch einmal: ist schon so
    again = editor.post(f"{BASE}/hardware/bulk/preview", json=body, headers=HEADERS).json()
    assert again["affected"] == 0
    assert {"kind": "gleich", "count": 2, "reason": ""} in again["groups"]
    device = editor.get(f"{BASE}/hardware/{first}").json()
    assert device["location"]["room"].startswith("T.42")
    events = db.scalars(select(InventoryEvent.text).where(InventoryEvent.hardware_id == first))
    assert any("Mehrfachbearbeitung" in text and "Standort" in text for text in events)
    audit = db.scalars(
        select(AuditLog).where(AuditLog.action == "bestand.mehrfach_geaendert")
    ).all()
    assert audit and (audit[-1].details or {})["geraete"] == 2

    # Raum wieder entfernen, Datum setzen
    cleared = editor.post(
        f"{BASE}/hardware/bulk/apply", json={**body, "value": ""}, headers=HEADERS
    ).json()
    assert cleared["affected"] == 2
    dated = editor.post(
        f"{BASE}/hardware/bulk/apply",
        json={**body, "field": "purchased_on", "value": "2024-05-01"},
        headers=HEADERS,
    ).json()
    assert dated["affected"] == 2
    assert editor.get(f"{BASE}/hardware/{second}").json()["purchased_on"] == "2024-05-01"


@pytest.mark.db
def test_bulk_retire_skips_what_cannot_be_retired(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "bestand-mehrfach-ausmustern")
    monitor = make(editor, "Monitor A", "SN-B1")
    notebook = make(editor, "Notebook A", "SN-B2", kind="Notebook")
    retire: dict[str, Any] = {
        "reason_id": reason_id(editor),
        "whereabouts": "entsorgt",
        "retired_on": date.today().isoformat(),
        "wiped": False,
    }
    body: dict[str, Any] = {"ids": [monitor, notebook], "action": "ausmustern", "retire": retire}
    preview = editor.post(f"{BASE}/hardware/bulk/preview", json=body, headers=HEADERS).json()
    assert preview["affected"] == 1
    assert any(
        group["kind"] == "nicht_moeglich" and "Datenträger" in group["reason"]
        for group in preview["groups"]
    )
    done = editor.post(f"{BASE}/hardware/bulk/apply", json=body, headers=HEADERS).json()
    assert done == {"affected": 1, "unchanged": 0, "skipped": 1, "queued": False}
    assert editor.get(f"{BASE}/hardware/{monitor}").json()["status"] == "ausgemustert"
    assert editor.get(f"{BASE}/hardware/{notebook}").json()["status"] == "aktiv"

    # Mit Bestätigung geht das Notebook; der Monitor ist schon ausgemustert
    wiped = {**body, "retire": {**retire, "wiped": True}}
    second = editor.post(f"{BASE}/hardware/bulk/apply", json=wiped, headers=HEADERS).json()
    assert second == {"affected": 1, "unchanged": 1, "skipped": 0, "queued": False}
    device = editor.get(f"{BASE}/hardware/{notebook}").json()
    assert device["retire"]["wiped"] is True
    # Standort ausgemusterter Geräte bleibt, wie er war
    room = room_for_tests(db, "T.43")
    db.commit()
    moved = editor.post(
        f"{BASE}/hardware/bulk/preview",
        json={"ids": [monitor], "action": "setzen", "field": "room_id", "value": str(room)},
        headers=HEADERS,
    ).json()
    assert moved["affected"] == 0
    future = {**body, "retire": {**retire, "retired_on": "2999-01-01"}}
    assert (
        editor.post(f"{BASE}/hardware/bulk/preview", json=future, headers=HEADERS).status_code
        == 422
    )


@pytest.mark.db
def test_list_ids_and_export_follow_the_filter(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "bestand-mehrfach-export")
    first = make(editor, "Monitor A", "SN-B1")
    second = make(editor, "Monitor B", "SN-B2")
    listed = editor.get(f"{BASE}/hardware?limit=1").json()
    assert len(listed["items"]) == 1
    assert sorted(listed["ids"]) == sorted([first, second])
    only_b = editor.post(f"{BASE}/hardware/export", json={"q": "Monitor B"}, headers=HEADERS)
    text = sheet_text(only_b.content)
    assert "Monitor B" in text and "Monitor A" not in text
    chosen = editor.post(f"{BASE}/hardware/export", json={"ids": [first]}, headers=HEADERS)
    text = sheet_text(chosen.content)
    assert "Monitor A" in text and "Monitor B" not in text
    assert chosen.headers["content-disposition"].endswith('"hardware.xlsx"')
    audit = db.scalars(
        select(AuditLog).where(AuditLog.action == "bestand.geraete_exportiert")
    ).all()
    assert audit
