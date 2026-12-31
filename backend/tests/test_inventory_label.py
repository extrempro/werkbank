"""Anzeigename der Geräte: bei PCs und Notebooks der Hostname, sonst die Bezeichnung."""

from collections.abc import Iterator
from typing import Any

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_inventory import BASE, HEADERS
from tests.test_inventory_bulk import sheet_text
from tests.test_m365_api import client_for
from werkbank.modules.inventory.models import (
    InventoryHardware,
    InventoryKind,
    InventoryLoan,
    InventoryWorkplace,
)


def test_label_without_database() -> None:
    computer = InventoryHardware(name="Notebook 14 Zoll", hostname="NB-0001")
    # Ohne bekannte Art gilt die Bezeichnung
    assert (computer.label, computer.full_label) == ("Notebook 14 Zoll", "Notebook 14 Zoll")


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        for table in (InventoryLoan, InventoryHardware, InventoryWorkplace):
            db_session.execute(delete(table))
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


def add(db: Session, kind: str, name: str, hostname: str, **extra: Any) -> InventoryHardware:
    kind_id = db.scalars(select(InventoryKind.id).where(InventoryKind.name == kind)).one()
    row = InventoryHardware(kind_id=kind_id, name=name, hostname=hostname, **extra)
    db.add(row)
    db.commit()
    return row


@pytest.mark.db
def test_computers_are_called_by_their_hostname(db: Session) -> None:
    notebook = add(db, "Notebook", "Hersteller A Modell Z", "AA-NB-01", serial="SN-1")
    pc = add(db, "PC", "Hersteller A Modell B", "ZZ-PC-01", serial="SN-2")
    bare = add(db, "PC", "Hersteller A Modell C", "", serial="SN-3")
    monitor = add(db, "Monitor", "Monitor 27 Zoll", "MON-01", serial="SN-4")
    assert [row.label for row in (notebook, pc, bare, monitor)] == [
        "AA-NB-01",
        "ZZ-PC-01",
        "Hersteller A Modell C",
        "Monitor 27 Zoll",
    ]
    assert notebook.full_label == "AA-NB-01 · Hersteller A Modell Z"
    assert bare.full_label == "Hersteller A Modell C"
    # In der Datenbank gilt dieselbe Regel, sonst passen Sortierung und Anzeige nicht zusammen
    for row in db.scalars(select(InventoryHardware)):
        found = select(InventoryHardware.label).where(InventoryHardware.id == row.id)
        assert db.scalar(found) == row.label

    client = client_for(["Bestand.Editor"], "bestand-anzeigename")
    items = client.get(f"{BASE}/hardware", params={"sort": "geraet-auf"}).json()["items"]
    assert [item["label"] for item in items] == [
        "AA-NB-01",
        "Hersteller A Modell C",
        "Monitor 27 Zoll",
        "ZZ-PC-01",
    ]
    assert items[0]["name"] == "Hersteller A Modell Z"

    hits = client.get("/api/search", params={"q": "aa-nb"}).json()["hits"]
    hit = next(hit for hit in hits if hit["module"] == "IT-Bestand")
    assert hit["title"] == "AA-NB-01" and "Hersteller A Modell Z" in hit["subtitle"]
    looked = client.get(f"{BASE}/lookup", params={"kind": "hardware", "q": "modell z"}).json()
    assert looked["items"][0]["label"] == "AA-NB-01"
    assert "Hersteller A Modell Z" in looked["items"][0]["detail"]

    # Die Excel-Datei behält Bezeichnung und Hostname als eigene Spalten
    sent = client.post(f"{BASE}/hardware/export", json={"ids": [notebook.id]}, headers=HEADERS)
    assert sent.status_code == 200, sent.text
    text = sheet_text(sent.content)
    assert "Hersteller A Modell Z<" in text and "AA-NB-01<" in text


@pytest.mark.db
def test_new_hostname_and_kind_count_at_once(db: Session) -> None:
    row = add(db, "PC", "Rechner Empfang", "PC-ALT")
    client = client_for(["Bestand.Editor"], "bestand-anzeigename-2")
    body = {"kind_id": row.kind_id, "name": row.name, "hostname": "PC-NEU"}
    url = f"{BASE}/hardware/{row.id}"
    changed = client.put(url, json=body, headers=HEADERS).json()
    assert (changed["label"], changed["name"]) == ("PC-NEU", "Rechner Empfang")
    monitor = db.scalars(select(InventoryKind.id).where(InventoryKind.name == "Monitor")).one()
    changed = client.put(url, json={**body, "kind_id": monitor}, headers=HEADERS).json()
    assert changed["label"] == "Rechner Empfang"


@pytest.mark.db
def test_loans_show_hostname_and_model(db: Session) -> None:
    add(db, "Notebook", "Hersteller A Modell Z", "NB-LEIH-01")
    client = client_for(["Bestand.Editor"], "bestand-anzeigename-3")
    for path in ("loans/available", "issues/free-devices"):
        found = client.get(f"{BASE}/{path}")
        assert found.status_code == 200, (path, found.text)
        assert [item["name"] for item in found.json()] == ["NB-LEIH-01 · Hersteller A Modell Z"]
