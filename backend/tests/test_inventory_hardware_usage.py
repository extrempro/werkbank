"""Hardware: bei wem ein Gerät ist, wo es steht, was zu klären ist, und das Zuordnen."""

import threading
from collections.abc import Iterator
from datetime import timedelta
from typing import Any, cast

import pytest
from fastapi import FastAPI
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.conftest import wait_until_blocked
from tests.inventory_rooms import room_for_tests
from tests.test_inventory_lists import position
from tests.test_inventory_staff import BASE, HEADERS, OID
from tests.test_inventory_staff import db as staff_db  # noqa: F401
from tests.test_inventory_staff import device as new_device
from tests.test_m365_api import client_for
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.db import get_sessionmaker
from werkbank.modules.inventory.models import (
    InventoryCase,
    InventoryDepartment,
    InventoryHardware,
    InventoryIssue,
    InventoryIssueItem,
    InventoryLoan,
    InventoryLoanItem,
    InventoryPosition,
    InventoryWorkplace,
    InventoryWorkplacePurpose,
)
from werkbank.modules.inventory.people import Person, get_person_lookup
from werkbank.modules.inventory.person_change import lock_changes
from werkbank.modules.racks.models import RackDevice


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


def lend(db: Session, hardware_id: int, number: str, days: int, start: int = -30) -> None:
    today = now_utc().date()
    loan = InventoryLoan(
        number=number,
        person_oid=OID,
        person_name="Paul Exempel",
        issued_on=today + timedelta(days=start),
        due_on=today + timedelta(days=days),
    )
    db.add(loan)
    db.flush()
    db.add(InventoryLoanItem(loan_id=loan.id, hardware_id=hardware_id))
    db.commit()


def use_of(client: Any, hardware_id: int) -> Any:
    return client.get(f"{BASE}/hardware/{hardware_id}").json()["use"]


def case(
    db: Session,
    hardware_id: int,
    number: str,
    kind: str = "weg",
    state: str = "neu",
    facts: dict[str, Any] | None = None,
) -> None:
    db.add(
        InventoryCase(
            number=number,
            kind=kind,
            status=state,
            title="Test",
            hardware_id=hardware_id,
            facts=facts or {},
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
        "aktiv": 6, "zugeordnet": 2, "rack": 0, "frei": 1, "verliehen": 2,
        "reserviert": 0, "ungeklaert": 1, "ausgemustert": 0, "alle": 6,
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


@pytest.mark.db
def test_planned_loan_and_rack_without_place(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "nutzung-geplant")
    planned, spare = device(editor, "Geplant"), device(editor, "Ausgebaut")
    lend(db, planned, "VL-6", 20, start=5)
    db.add(RackDevice(name="Pruef-Switch", kind="switch", hardware_id=spare))
    db.commit()
    try:
        row = editor.get(f"{BASE}/hardware/{planned}").json()
        # Bis zum Start liegt es noch im Lager: reserviert, nicht verliehen
        assert row["use"] == "reserviert" and row["lent"]["starts_on"] is not None
        assert listed(editor)["counts"]["verliehen"] == 0
        # Aus dem Rack genommen: wieder zu vergeben
        assert use_of(editor, spare) == "frei"
    finally:
        db.execute(delete(RackDevice).where(RackDevice.hardware_id == spare))
        db.commit()


@pytest.mark.db
def test_return_case_covers_all_devices(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "nutzung-rueckgabe")
    first, second = device(editor, "Eins"), device(editor, "Zwei")
    case(db, first, "V-6", kind="rueckgabe", facts={"hardware_ids": [first, second, "x", True]})
    body = listed(editor)
    assert {entry["use"] for entry in body["items"]} == {"ungeklaert"}
    assert body["todo"]["groups"][0]["count"] == 2
    choice = editor.get(f"{BASE}/lookup", params={"kind": "hardware", "free": "true"}).json()
    assert choice["items"] == []


@pytest.mark.db
def test_set_holder_checks_room_and_audits_it(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "zuordnen-raum")
    room = room_for_tests(db)
    item = device(editor, "Notebook", room_id=room)
    path = f"{BASE}/hardware/{item}/holder"
    stale = editor.put(path, json={"before_room_id": None}, headers=HEADERS)
    assert stale.status_code == 409
    done = editor.put(path, json={"before_room_id": room}, headers=HEADERS)
    assert done.status_code == 200 and done.json()["location"] is None
    entry = db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "bestand.geraet_zugeordnet", AuditLog.object_id == str(item))
        .order_by(AuditLog.id.desc())
    ).first()
    assert entry is not None and entry.details is not None
    assert entry.details["vorher"]["raum"] == room and entry.details["nachher"]["raum"] is None


@pytest.mark.db
def test_loan_checks_again_after_person_lookup(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "verleih-rennen")
    other = client_for(["Bestand.Editor"], "verleih-rennen-2")
    item, target = device(editor, "Notebook"), position(editor, "Einkauf")

    def slow_lookup(oid: str) -> Person:
        # Während der Abfrage in Entra ordnet jemand anders das Gerät zu
        done = other.put(
            f"{BASE}/hardware/{item}/holder", json={"position_id": target}, headers=HEADERS
        )
        assert done.status_code == 200
        return Person(
            oid=OID, name="Pia Beispiel", upn="pia@example.com", department="", job_title="",
            enabled=True, mail="pia@example.com",
        )  # fmt: skip

    cast(FastAPI, editor.app).dependency_overrides[get_person_lookup] = lambda: slow_lookup
    due = (now_utc().date() + timedelta(days=10)).isoformat()
    answer = editor.post(
        f"{BASE}/loans",
        json={"hardware_ids": [item], "person": {"oid": OID}, "due_on": due},
        headers=HEADERS,
    )
    assert answer.status_code == 409 and "zugeordnet" in answer.json()["detail"]
    assert db.scalar(select(InventoryLoan.id)) is None


@pytest.mark.db
def test_set_holder_waits_for_merge_before_locking(db: Session) -> None:
    """Läuft gerade ein Zusammenführen von Stellen, wartet das Zuordnen, ohne etwas zu sperren."""
    editor = client_for(["Bestand.Editor"], "zuordnen-reihe")
    old, new = position(editor, "Alt"), position(editor, "Neu")
    item = device(editor, "Notebook", position_id=old)
    answers: list[int] = []

    def assign() -> None:
        body = {"position_id": new, "before_position_id": old}
        answers.append(
            editor.put(f"{BASE}/hardware/{item}/holder", json=body, headers=HEADERS).status_code
        )

    with get_sessionmaker()() as session:
        lock_changes(session)
        thread = threading.Thread(target=assign)
        thread.start()
        try:
            wait_until_blocked(session)
            session.get(InventoryPosition, old, with_for_update=True)
            # Früher hielt das Zuordnen das Gerät schon fest: gegenseitiges Warten
            session.get(InventoryHardware, item, with_for_update={"nowait": True})
        finally:
            session.rollback()
            thread.join(20)
    assert answers == [200]


def _department(db: Session, name: str) -> int:
    row = InventoryDepartment(name=name, color="blau", short="")
    db.add(row)
    db.commit()
    return row.id


@pytest.fixture
def departments(db: Session) -> Iterator[tuple[int, int]]:
    """Zwei Abteilungen für die Herkunft aus Stelle, Arbeitsplatz, Pool, Verleih und Rack."""
    ids = (_department(db, "Nutzung Einkauf"), _department(db, "Nutzung Vertrieb"))
    yield ids
    db.rollback()
    db.execute(delete(RackDevice).where(RackDevice.name.like("Nutzung %")))
    for model in (InventoryIssue, InventoryLoan, InventoryHardware, InventoryWorkplace):
        db.execute(delete(model))
    db.execute(delete(InventoryPosition))
    db.execute(delete(InventoryDepartment).where(InventoryDepartment.id.in_(ids)))
    db.commit()


def _seat(client: Any, db: Session, **extra: Any) -> int:
    answer = client.post(
        f"{BASE}/workplaces", json={"room_id": room_for_tests(db), **extra}, headers=HEADERS
    )
    assert answer.status_code == 201, answer.text
    return int(answer.json()["id"])


def _names(row: Any) -> list[str]:
    return [entry["name"] for entry in row["departments"]]


@pytest.mark.db
def test_departments_come_from_existing_assignments(
    db: Session, departments: tuple[int, int]
) -> None:
    buying, sales = departments
    editor = client_for(["Bestand.Editor"], "nutzung-abteilung")
    lender = {"oid": OID, "name": "Paul Exempel", "upn": "paul@example.com"}
    first = position(editor, "Stelle Eins", department_id=buying)
    second = position(editor, "Stelle Zwei", department_id=sales, person=lender)
    bare = position(editor, "Stelle Drei")
    shared = _seat(editor, db, shared=True, position_ids=[second, first, bare])
    purpose = InventoryWorkplacePurpose(name="Nutzung Zweck")
    db.add(purpose)
    db.commit()
    pool = _seat(editor, db, pool=True, purpose_id=purpose.id, department_id=sales)
    at = {
        "direkt": device(editor, "A direkt", position_id=first),
        "geteilt": device(editor, "B geteilt", workplace_id=shared),
        "pool": device(editor, "C Pool", workplace_id=pool),
        "verliehen": device(editor, "D verliehen"),
        "rack": device(editor, "E im Rack"),
        "ohne": device(editor, "F ohne Abteilung", position_id=bare),
        "frei": device(editor, "G frei", room_id=room_for_tests(db)),
        "geplant": device(editor, "H geplant"),
        "alt": device(editor, "I ausgemustert", position_id=first),
    }
    lend(db, at["verliehen"], "VL-20", 5)
    lend(db, at["geplant"], "VL-21", 20, start=5)
    db.add(
        RackDevice(
            name="Nutzung Server",
            kind="server",
            hardware_id=at["rack"],
            department_id=buying,
            room_id=room_for_tests(db),
        )
    )
    old = db.get(InventoryHardware, at["alt"])
    assert old is not None
    old.status = "ausgemustert"
    db.commit()

    try:
        body = listed(editor, state="alle")
        rows = {entry["id"]: _names(entry) for entry in body["items"]}
        einkauf, vertrieb = "Nutzung Einkauf", "Nutzung Vertrieb"
        assert {key: rows[number] for key, number in at.items()} == {
            "direkt": [einkauf],
            # Jede Abteilung einmal, nach Name; die Stelle ohne Abteilung zählt nicht mit
            "geteilt": [einkauf, vertrieb],
            "pool": [vertrieb],
            "verliehen": [vertrieb],
            "rack": [einkauf],
            "ohne": [],
            "frei": [],
            "geplant": [],
            "alt": [],
        }
        assert [entry["id"] for entry in body["departments"]] == [buying, sales]
        assert _names(editor.get(f"{BASE}/hardware/{at['geteilt']}").json()) == [einkauf, vertrieb]

        def found(**params: Any) -> set[int]:
            return {entry["id"] for entry in listed(editor, **params)["items"]}

        bought = {at["direkt"], at["geteilt"], at["rack"]}
        assert found(department=buying) == bought
        assert found(department=sales) == {at["geteilt"], at["pool"], at["verliehen"]}
        assert found(department=0) == {at["ohne"], at["frei"], at["geplant"]}
        assert found(q="nutzung einkauf") == bought
        bad = editor.get(f"{BASE}/hardware", params={"department": -1})
        assert bad.status_code == 422

        ordered = [entry["id"] for entry in listed(editor, sort="abteilung-ab")["items"]]
        # Ohne Abteilung steht in beiden Richtungen am Ende
        assert ordered[:2] in ([at["pool"], at["verliehen"]], [at["verliehen"], at["pool"]])
        assert set(ordered[-3:]) == {at["ohne"], at["frei"], at["geplant"]}
        assert listed(editor, group="abteilung")["groups"] == [
            {"key": einkauf, "count": 2},
            {"key": f"{einkauf}, {vertrieb}", "count": 1},
            {"key": vertrieb, "count": 2},
            {"key": "", "count": 3},
        ]

        sheet = editor.post(
            f"{BASE}/hardware/export",
            json={"department": buying, "sort": "geraet-auf"},
            headers=HEADERS,
        )
        lines = sheet_rows(sheet.content)
        assert "Abteilung" in lines[0]
        # Leere Zellen fehlen in `lines`, deshalb nach dem Inhalt statt nach der Spalte
        assert [
            next(cell for cell in line if cell.startswith("Nutzung")) for line in lines[1:]
        ] == [
            einkauf,
            f"{einkauf}, {vertrieb}",
            einkauf,
        ]

        # Die Statistik zählt genauso
        stats = editor.get(f"{BASE}/statistics").json()
        assert {(entry["id"], entry["count"]) for entry in stats["departments"]} == {
            (buying, 3),
            (sales, 3),
            (0, 3),
        }
        only = editor.get(f"{BASE}/statistics", params={"department": sales}).json()
        assert only["total"] == 3
    finally:
        db.rollback()
        db.execute(delete(InventoryHardware).where(InventoryHardware.workplace_id == pool))
        db.execute(delete(InventoryWorkplace).where(InventoryWorkplace.id == pool))
        db.execute(
            delete(InventoryWorkplacePurpose).where(InventoryWorkplacePurpose.id == purpose.id)
        )
        db.commit()
