"""Hardware: bei wem ein Gerät ist, wo es steht, was zu klären ist, und das Zuordnen."""

from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.inventory_rooms import room_for_tests
from tests.test_inventory_lists import position
from tests.test_inventory_staff import BASE, HEADERS, OID
from tests.test_inventory_staff import db as staff_db  # noqa: F401
from tests.test_inventory_staff import device as new_device
from tests.test_m365_api import client_for
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.models import (
    InventoryCase,
    InventoryHardware,
    InventoryIssue,
    InventoryIssueItem,
    InventoryLoan,
    InventoryLoanItem,
)


def _clean(db: Session) -> None:
    for model in (InventoryIssue, InventoryLoan, InventoryCase):
        db.execute(delete(model))
    db.commit()


@pytest.fixture
def db(staff_db: Session) -> Iterator[Session]:  # noqa: F811
    _clean(staff_db)
    yield staff_db
    staff_db.rollback()
    _clean(staff_db)


def device(client: Any, name: str, **extra: Any) -> int:
    return int(new_device(client, "Notebook", name, **extra)["id"])


def lend(db: Session, hardware_id: int, number: str, days: int) -> None:
    today = now_utc().date()
    loan = InventoryLoan(
        number=number,
        person_oid=OID,
        person_name="Paul Exempel",
        issued_on=today - timedelta(days=30),
        due_on=today + timedelta(days=days),
    )
    db.add(loan)
    db.flush()
    db.add(InventoryLoanItem(loan_id=loan.id, hardware_id=hardware_id))
    db.commit()


def case(db: Session, hardware_id: int, number: str, kind: str = "weg", state: str = "neu") -> None:
    db.add(
        InventoryCase(
            number=number, kind=kind, status=state, title="Test", hardware_id=hardware_id, facts={}
        )
    )
    db.commit()


def listed(client: Any, **params: Any) -> Any:
    answer = client.get(f"{BASE}/hardware", params=params)
    assert answer.status_code == 200, answer.text
    return answer.json()


@pytest.mark.db
def test_list_shows_people_room_and_use(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "nutzung")
    room = room_for_tests(db)
    person = {"oid": OID, "name": "Ina Beispiel", "upn": "ina@example.com"}
    first = position(editor, "Einkauf", person=person)
    second = position(editor, "Empfang", person_text="Alex Neuling")
    seat = editor.post(
        f"{BASE}/workplaces",
        json={"shared": True, "room_id": room, "position_ids": [first, second]},
        headers=HEADERS,
    ).json()
    direct = device(editor, "Notebook", position_id=first)
    shared = device(editor, "Monitor", workplace_id=seat["id"])
    lent, late, free, gone = (device(editor, name) for name in ("Leih", "Spät", "Frei", "Weg"))
    lend(db, lent, "VL-1", 5)
    lend(db, late, "VL-2", -5)
    case(db, gone, "V-1")
    case(db, free, "V-2", state="fertig")

    body = listed(editor)
    rows = {entry["id"]: entry for entry in body["items"]}
    assert rows[direct]["use"] == "zugeordnet"
    assert rows[direct]["people"] == [{"name": "Ina Beispiel", "oid": OID}]
    # Eigener Raum leer, der Ort kommt über den Arbeitsplatz der Stelle
    assert rows[direct]["place"] is None and rows[direct]["where"]
    assert rows[direct]["where"] == rows[shared]["where"]
    assert {entry["name"] for entry in rows[shared]["people"]} == {"Ina Beispiel", "Alex Neuling"}
    assert rows[lent]["use"] == "verliehen" and rows[lent]["todo"] == []
    assert rows[lent]["lent"]["person"]["name"] == "Paul Exempel"
    assert rows[late]["lent"]["overdue"] is True
    assert [entry["reason"] for entry in rows[late]["todo"]] == ["ueberfaellig"]
    assert rows[gone]["use"] == "ungeklaert" and rows[free]["use"] == "frei"

    # Zahlen und „Zu klären“ gelten für den ganzen Bestand, auch bei Suche und Filter
    narrow = listed(editor, q="gibt es nicht")
    assert narrow["total"] == 0
    assert narrow["counts"] == body["counts"] and narrow["todo"] == body["todo"]
    assert body["counts"] == {
        "aktiv": 6, "zugeordnet": 2, "frei": 1, "verliehen": 2, "ausgemustert": 0, "alle": 6,
    }  # fmt: skip
    assert body["todo"]["total"] == 2
    groups = {entry["reason"]: entry for entry in body["todo"]["groups"]}
    assert groups["weg"]["hardware_id"] == gone and groups["ueberfaellig"]["count"] == 1

    assert [entry["id"] for entry in listed(editor, state="frei")["items"]] == [free]
    assert [entry["id"] for entry in listed(editor, reason="weg")["items"]] == [gone]
    assert {entry["id"] for entry in listed(editor, q="exempel")["items"]} == {lent, late}
    assert listed(editor, sort="bei-auf")["items"][0]["id"] in {direct, shared}
    assert editor.get(f"{BASE}/hardware", params={"reason": "anders"}).status_code == 422

    # Auswahl zum Zuordnen: nur, was wirklich zu vergeben ist
    choice = editor.get(f"{BASE}/lookup", params={"kind": "hardware", "free": "true"}).json()
    assert [entry["id"] for entry in choice["items"]] == [free]


@pytest.mark.db
def test_todo_counts_devices_once(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "nutzung-doppelt")
    one, two = device(editor, "Eins"), device(editor, "Zwei")
    lend(db, one, "VL-3", -2)
    for number, hardware_id in (("V-3", one), ("V-4", one), ("V-5", two)):
        case(db, hardware_id, number)
    todo = listed(editor)["todo"]
    assert todo["total"] == 2
    counted = {entry["reason"]: entry["count"] for entry in todo["groups"]}
    assert counted == {"weg": 2, "ueberfaellig": 1}
    assert todo["groups"][0]["hardware_id"] is None


@pytest.mark.db
def test_set_holder(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "zuordnen")
    reader = client_for(["Bestand.Reader"], "zuordnen-leser")
    room = room_for_tests(db)
    first, second = position(editor, "Einkauf"), position(editor, "Empfang")
    item = device(editor, "Notebook", room_id=room)
    path = f"{BASE}/hardware/{item}/holder"

    assert reader.put(path, json={"position_id": first}, headers=HEADERS).status_code == 403
    done = editor.put(path, json={"position_id": first}, headers=HEADERS)
    assert done.status_code == 200, done.text
    assert done.json()["position_id"] == first and done.json()["location"] is None
    assert "Zuordnung: niemand → Stelle" in done.json()["events"][0]["text"]
    texts = [entry["text"] for entry in editor.get(f"{BASE}/positions/{first}").json()["events"]]
    assert any(text.startswith("Gerät zugeordnet: Notebook") for text in texts)

    # Veralteter Stand: Jemand anders war schneller
    assert editor.put(path, json={"position_id": second}, headers=HEADERS).status_code == 409
    row = db.get_one(InventoryHardware, item)
    row.owner_oid, row.owner_name = OID, "Lena Entwurf"
    db.commit()
    moved = editor.put(
        path, json={"position_id": second, "before_position_id": first}, headers=HEADERS
    ).json()
    assert moved["position_id"] == second and moved["owner"] == ""
    back = editor.put(
        path, json={"room_id": room, "before_position_id": second}, headers=HEADERS
    ).json()
    assert back["holder"] is None and back["location"]["room_id"] == room and back["use"] == "frei"

    both = {"position_id": first, "workplace_id": 1}
    assert editor.put(path, json=both, headers=HEADERS).status_code == 422
    assert editor.put(path, json={"position_id": 999999}, headers=HEADERS).status_code == 422
    missing = editor.put(f"{BASE}/hardware/999999/holder", json={}, headers=HEADERS)
    assert missing.status_code == 404
    actions = db.scalars(
        select(AuditLog.action).where(
            AuditLog.object_type == "geraet", AuditLog.object_id == str(item)
        )
    ).all()
    assert actions.count("bestand.geraet_zugeordnet") == 3


@pytest.mark.db
def test_set_holder_respects_loan_issue_and_retired(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "zuordnen-belegt")
    target = position(editor, "Einkauf")
    lent, reserved, retired = (device(editor, name) for name in ("Leih", "Vorgemerkt", "Alt"))
    lend(db, lent, "VL-4", 5)
    issue = InventoryIssue(
        number="AG-1", person_oid=OID, person_name="Ina Beispiel", position_id=target,
        reason="Eintritt", confirm_method="unterschrift",
        state="vorbereitung",
    )  # fmt: skip
    db.add(issue)
    db.flush()
    db.add(InventoryIssueItem(issue_id=issue.id, hardware_id=reserved, active=True))
    row = db.get_one(InventoryHardware, retired)
    row.status = "ausgemustert"
    row.retired_on = now_utc().date()
    db.commit()
    for hardware_id, word in ((lent, "verliehen"), (reserved, "AG-1"), (retired, "ausgemustert")):
        answer = editor.put(
            f"{BASE}/hardware/{hardware_id}/holder", json={"position_id": target}, headers=HEADERS
        )
        assert answer.status_code == 409 and word in answer.json()["detail"]
    uses = {entry["id"]: entry["use"] for entry in listed(editor, state="alle")["items"]}
    assert uses == {lent: "verliehen", reserved: "reserviert", retired: "ausgemustert"}
