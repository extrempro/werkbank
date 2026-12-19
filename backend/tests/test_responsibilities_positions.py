"""Zuständigkeiten an Stellen: eintragen, Person aus der Stelle, unbesetzt, Stelle zuordnen,
Mehrfachaktionen, Software, Löschen und Zusammenführen von Stellen."""

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_budget import HEADERS
from tests.test_responsibilities import (
    BASE,
    INA,
    TOM,
    add,
    client,
    drive,
    inventory_editor,
    roles,
    software,
    software_manager,
)
from tests.test_responsibilities import db as db
from werkbank.core.models import AuditLog, User
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.responsibilities.models import Responsibility

pytestmark = pytest.mark.db


@pytest.fixture
def positions(db: Session) -> Iterator[dict[str, int]]:
    """Drei Stellen: mit Ina, mit Tom, unbesetzt."""
    db.execute(delete(Responsibility).where(Responsibility.inventory_position_id.is_not(None)))
    db.execute(delete(InventoryPosition).where(InventoryPosition.number.like("ZK-%")))
    rows = {
        "ina": InventoryPosition(
            number="ZK-1", name="IT-Betrieb", person_oid=INA, person_name="Ina Beispiel"
        ),
        "tom": InventoryPosition(
            number="ZK-2", name="Leitung Bau", person_oid=TOM, person_name="Tom Muster"
        ),
        "leer": InventoryPosition(number="ZK-3", name="Sachbearbeitung"),
    }
    db.add_all(rows.values())
    db.commit()
    yield {key: row.id for key, row in rows.items()}
    db.rollback()
    db.execute(delete(Responsibility).where(Responsibility.inventory_position_id.is_not(None)))
    db.execute(delete(InventoryPosition).where(InventoryPosition.number.like("ZK-%")))
    db.commit()


def add_position(c: Any, subject: int, role_id: int, position_id: int) -> Any:
    return c.post(
        f"{BASE}/subjects/{subject}/people",
        json={"role_id": role_id, "kind": "stelle", "position_id": position_id},
        headers=HEADERS,
    )


def test_position_shows_person_and_vacancy(db: Session, positions: dict[str, int]) -> None:
    editor = inventory_editor()
    role = roles(editor)
    drive_id = drive(editor)
    added = add_position(editor, drive_id, role["verantwortlich"], positions["ina"])
    assert added.status_code == 201, added.text
    person = added.json()["people"][0]
    assert person["kind"] == "stelle"
    assert (person["name"], person["oid"]) == ("Ina Beispiel", INA)
    assert person["position_label"] == "ZK-1 IT-Betrieb"
    assert person["position_link"] == f"/bestand/stellen/{positions['ina']}"
    assert not [h for h in added.json()["hints"] if "verantwortlich" in h or "Stelle" in h]
    again = add_position(editor, drive_id, role["verantwortlich"], positions["ina"])
    assert again.status_code == 409
    # Unbesetzte Stelle: zählt nicht als Pflichtrolle, Hinweis „Stelle unbesetzt“
    other = drive(editor, "Ablage")
    vacant = add_position(editor, other, role["gibt Zugriffe frei"], positions["leer"]).json()
    assert vacant["people"][0]["vacant"] is True and vacant["people"][0]["name"] == ""
    assert "fehlt: gibt Zugriffe frei" in vacant["hints"]
    assert "Stelle unbesetzt: ZK-3 Sachbearbeitung" in vacant["hints"]
    # Wechselt die Person auf der Stelle, stimmt die Zuständigkeit sofort
    row = db.get(InventoryPosition, positions["ina"])
    assert row is not None
    row.person_oid, row.person_name = TOM, "Tom Muster"
    db.commit()
    people = editor.get(f"{BASE}/subjects/{drive_id}").json()["people"]
    assert (people[0]["name"], people[0]["oid"]) == ("Tom Muster", TOM)
    # Unbekannte Stelle, falsche Typen
    assert add_position(editor, drive_id, role["Vertretung"], 2_000_000_000).status_code == 422
    assert (
        editor.post(
            f"{BASE}/subjects/{drive_id}/people",
            json={"role_id": role["Vertretung"], "kind": "stelle", "position_id": "1"},
            headers=HEADERS,
        ).status_code
        == 422
    )
    # Software-Leserecht ohne IT-Bestand: Stelle und Person, aber kein Link in den Stellenplan
    reader = client("Software.Reader", oid="00000000-0000-0000-0000-0000000000d1")
    seen = reader.get(f"{BASE}/subjects/{drive_id}").json()["people"][0]
    assert seen["position_label"] == "ZK-1 IT-Betrieb" and seen["position_link"] is None


def test_choices_and_assign(db: Session, positions: dict[str, int]) -> None:
    editor = inventory_editor()
    role = roles(editor)
    hits = editor.get(f"{BASE}/choices/positions", params={"q": "ina"}).json()
    assert [(h["number"], h["person"]) for h in hits] == [("ZK-1", "Ina Beispiel")]
    assert editor.get(f"{BASE}/choices/positions", params={"q": "zk-"}).json()[2]["person"] == ""
    reader = client("Bestand.Reader", oid="00000000-0000-0000-0000-0000000000d2")
    assert reader.get(f"{BASE}/choices/positions", params={"q": "zk"}).status_code == 403

    drive_id = drive(editor)
    person = add(editor, drive_id, role["verantwortlich"]).json()["people"][0]
    row = db.get(Responsibility, person["id"])
    assert row is not None
    row.needs_position = True
    db.commit()
    detail = editor.get(f"{BASE}/subjects/{drive_id}").json()
    assert detail["people"][0]["needs_position"] is True
    assert "Stelle zuordnen: Ina Beispiel" in detail["hints"]
    # Bewusst als Person lassen
    kept = editor.put(
        f"{BASE}/subjects/{drive_id}/people/{person['id']}/stelle",
        json={"position_id": None},
        headers=HEADERS,
    ).json()
    assert kept["people"][0]["kind"] == "intern"
    assert not [h for h in kept["hints"] if h.startswith("Stelle")]
    # Stelle zuordnen: die Zeile wird zur Stelle
    assigned = editor.put(
        f"{BASE}/subjects/{drive_id}/people/{person['id']}/stelle",
        json={"position_id": positions["ina"]},
        headers=HEADERS,
    ).json()
    assert [(p["kind"], p["position_label"]) for p in assigned["people"]] == [
        ("stelle", "ZK-1 IT-Betrieb")
    ]
    # Nur für Personen direkt
    again = editor.put(
        f"{BASE}/subjects/{drive_id}/people/{person['id']}/stelle",
        json={"position_id": positions["tom"]},
        headers=HEADERS,
    )
    assert again.status_code == 422
    # Steht die Stelle schon in der Rolle, fällt die Person weg
    second = add(editor, drive_id, role["verantwortlich"], TOM, "Tom Muster").json()
    tom_row = next(p for p in second["people"] if p["kind"] == "intern")
    merged = editor.put(
        f"{BASE}/subjects/{drive_id}/people/{tom_row['id']}/stelle",
        json={"position_id": positions["ina"]},
        headers=HEADERS,
    ).json()
    assert len(merged["people"]) == 1
    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.module == "zustaendigkeiten")))
    assert {"zustaendigkeiten.stelle_zugeordnet", "zustaendigkeiten.person_bleibt"} <= actions


def test_bulk_with_positions(db: Session, positions: dict[str, int]) -> None:
    editor = inventory_editor()
    role = roles(editor)
    drives = [drive(editor, f"Laufwerk {n}") for n in range(2)]
    ina = {"kind": "stelle", "position_id": positions["ina"]}
    tom = {"kind": "stelle", "position_id": positions["tom"]}
    body = {"ids": drives, "action": "hinzufuegen", "role_id": role["Vertretung"], "person": ina}
    preview = editor.post(f"{BASE}/bulk/preview", json=body, headers=HEADERS).json()
    assert preview["affected"] == 2
    assert "Stelle ZK-1 IT-Betrieb" in str(preview)
    assert editor.post(f"{BASE}/bulk/apply", json=body, headers=HEADERS).json()["affected"] == 2
    # Person direkt durch Stelle ersetzen
    add(editor, drives[0], role["verantwortlich"], TOM, "Tom Muster")
    person = {"kind": "person", "oid": TOM, "name": "Tom Muster"}
    swap = {"ids": drives, "action": "ersetzen", "person": person, "new_person": tom}
    result = editor.post(f"{BASE}/bulk/apply", json=swap, headers=HEADERS).json()
    assert result["affected"] == 1
    people = editor.get(f"{BASE}/subjects/{drives[0]}").json()["people"]
    assert {(p["kind"], p["role"], p["name"]) for p in people} == {
        ("stelle", "verantwortlich", "Tom Muster"),
        ("stelle", "Vertretung", "Ina Beispiel"),
    }
    remove = {"ids": drives, "action": "entfernen", "person": ina}
    assert editor.post(f"{BASE}/bulk/apply", json=remove, headers=HEADERS).json()["affected"] == 2
    same = {"ids": drives, "action": "ersetzen", "person": tom, "new_person": tom}
    assert editor.post(f"{BASE}/bulk/preview", json=same, headers=HEADERS).status_code == 422
    missing = {"ids": drives, "action": "entfernen", "person": {"kind": "stelle"}}
    assert editor.post(f"{BASE}/bulk/preview", json=missing, headers=HEADERS).status_code == 422
    export = editor.post(f"{BASE}/export", json={"ids": drives}, headers=HEADERS)
    assert export.status_code == 200


def test_software_contacts_with_position(db: Session, positions: dict[str, int]) -> None:
    manager = software_manager()
    subject = software(manager)
    software_id = int(
        next(i for i in manager.get(BASE).json()["items"] if i["id"] == subject)["link"].rsplit(
            "/", 1
        )[1]
    )
    role = roles(manager)
    added = manager.post(
        f"/api/software/{software_id}/contacts",
        json={"kind": "stelle", "role_id": role["verantwortlich"], "position_id": positions["ina"]},
        headers=HEADERS,
    )
    assert added.status_code == 201, added.text
    contact = added.json()[0]
    assert (contact["kind"], contact["name"], contact["position_label"]) == (
        "stelle",
        "Ina Beispiel",
        "ZK-1 IT-Betrieb",
    )
    # Ohne Leserecht im IT-Bestand kein Link in den Stellenplan
    assert contact["position_link"] is None


def test_positions_in_use_cannot_vanish(db: Session, positions: dict[str, int]) -> None:
    editor = inventory_editor()
    role = roles(editor)
    drive_id = drive(editor)
    add_position(editor, drive_id, role["verantwortlich"], positions["leer"])
    response = editor.delete(f"/api/inventory/positions/{positions['leer']}", headers=HEADERS)
    assert response.status_code == 409
    assert "Zuständigkeiten" in response.json()["detail"]
    from werkbank.modules.inventory.personnel_list import usage

    assert usage(db, {positions["leer"]})[positions["leer"]].blocker == "Zuständigkeiten"


def test_merge_moves_responsibilities(db: Session, positions: dict[str, int]) -> None:
    from werkbank.core.sessions import CurrentUser
    from werkbank.modules.inventory.position_reviews import merge_positions

    editor = inventory_editor()
    role = roles(editor)
    drive_id = drive(editor)
    add_position(editor, drive_id, role["verantwortlich"], positions["ina"])
    add_position(editor, drive_id, role["verantwortlich"], positions["leer"])
    add_position(editor, drive_id, role["Vertretung"], positions["leer"])
    keep = db.get(InventoryPosition, positions["ina"])
    other = db.get(InventoryPosition, positions["leer"])
    assert keep is not None and other is not None
    now = datetime.now(UTC)
    user_id = db.scalars(select(User.id)).first()
    assert user_id is not None
    user = CurrentUser(
        user_id=user_id,
        session_id=uuid.uuid4(),
        display_name="Ina Beispiel",
        email=None,
        roles=(),
        authenticated_at=now,
        expires_at=now,
    )
    merge_positions(db, user, keep, other)
    db.commit()
    people = editor.get(f"{BASE}/subjects/{drive_id}").json()["people"]
    assert sorted((p["role"], p["position_label"]) for p in people) == [
        ("Vertretung", "ZK-1 IT-Betrieb"),
        ("verantwortlich", "ZK-1 IT-Betrieb"),
    ]


def test_review_findings(db: Session, positions: dict[str, int]) -> None:
    """Angriffstests aus der Nachprüfung (docs/security/asvs-l2.md, P118 bis P122)."""
    editor = inventory_editor()
    role = roles(editor)
    # Rollen zusammenlegen: Stellen in beiden Rollen bleiben erhalten
    source = editor.post(
        f"{BASE}/roles",
        json={"name": "Quelle", "for_drive": True, "for_software": True, "for_team": True},
        headers=HEADERS,
    )
    assert source.status_code == 201, source.text
    source_id = next(r["id"] for r in source.json() if r["name"] == "Quelle")
    drive_id = drive(editor)
    add_position(editor, drive_id, source_id, positions["ina"])
    add_position(editor, drive_id, role["Vertretung"], positions["tom"])
    merged = editor.post(
        f"{BASE}/roles/{source_id}/merge",
        json={"target_id": role["Vertretung"]},
        headers=HEADERS,
    )
    assert merged.status_code == 200, merged.text
    people = editor.get(f"{BASE}/subjects/{drive_id}").json()["people"]
    assert sorted(p["position_label"] for p in people) == ["ZK-1 IT-Betrieb", "ZK-2 Leitung Bau"]
    # Mehrfach löschen im Stellenplan: gesperrte Stelle als „nicht möglich“, kein 500
    body = {"ids": [positions["ina"]], "action": "loeschen"}
    preview = editor.post("/api/inventory/positions/bulk/preview", json=body, headers=HEADERS)
    reasons = {g["reason"] for g in preview.json()["groups"] if g["kind"] == "nicht_moeglich"}
    assert reasons == {"in Zuständigkeiten eingetragen"}
    applied = editor.post("/api/inventory/positions/bulk/apply", json=body, headers=HEADERS)
    assert applied.status_code == 200 and applied.json()["affected"] == 0
    # Steuerzeichen und zu kurze Suche: 422 statt 500
    for q in ("a\x00b", " a ", "  "):
        found = editor.get(f"{BASE}/choices/positions", params={"q": q})
        assert found.status_code == 422, q
    assert editor.get(f"{BASE}/choices/contacts", params={"q": "a\x00b"}).status_code == 422
    # Audit nennt die Stelle
    details = db.scalars(
        select(AuditLog.details).where(AuditLog.action == "zustaendigkeiten.person_eingetragen")
    ).all()
    assert any(d and d.get("stelle") == positions["ina"] for d in details)


def test_parallel_insert_and_delete_of_position(db: Session, positions: dict[str, int]) -> None:
    """Eintragen und Löschen derselben Stelle gleichzeitig: nie 500."""
    from concurrent.futures import ThreadPoolExecutor

    editor = inventory_editor()
    role = roles(editor)
    drive_id = drive(editor)
    for _ in range(4):
        row = InventoryPosition(number=f"ZK-R{_}", name="Rennen")
        db.add(row)
        db.commit()
        with ThreadPoolExecutor(2) as pool:
            insert = pool.submit(add_position, editor, drive_id, role["Vertretung"], row.id)
            remove = pool.submit(
                editor.delete, f"/api/inventory/positions/{row.id}", headers=HEADERS
            )
            codes = {insert.result().status_code, remove.result().status_code}
        assert 500 not in codes, codes
        db.execute(delete(Responsibility).where(Responsibility.inventory_position_id == row.id))
        db.execute(delete(InventoryPosition).where(InventoryPosition.id == row.id))
        db.commit()
