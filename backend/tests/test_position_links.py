"""Was an einer Stelle hängt: Zuständigkeiten, Software und Verleih, samt Rechten und Hinweis."""

from datetime import timedelta
from io import BytesIO
from typing import Any
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_exits import BASE, HEADERS, NEXT, OID, in_software, place
from tests.test_exits import db as db
from tests.test_m365_api import client_for as sign_in
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.exits import EXIT_NONE
from werkbank.modules.inventory.models import (
    InventoryExit,
    InventoryHardware,
    InventoryLoan,
    InventoryLoanItem,
    InventoryPosition,
)
from werkbank.modules.licensing.models import LicPosition
from werkbank.modules.responsibilities.models import (
    Drive,
    Responsibility,
    ResponsibilityRole,
    Subject,
)
from werkbank.modules.software.models import Software

pytestmark = pytest.mark.db


def client_for(roles: list[str]) -> TestClient:
    return sign_in(roles, f"links-{'-'.join(roles)}")


def links(client: TestClient, row: InventoryPosition) -> Any:
    response = client.get(f"/api/inventory/positions/{row.id}/links")
    assert response.status_code == 200, response.text
    return response.json()


def leaving(client: TestClient, ids: list[int], area: str = "bestand") -> Any:
    return client.post(f"{BASE}/leaving/software", json={"area": area, "ids": ids}, headers=HEADERS)


def test_duties_hang_on_the_position(db: Session) -> None:
    row, other = place(db), place(db, "AT-2", NEXT)
    quota = in_software(db)
    drive = Drive(name="AT-Ablage")
    roles = [ResponsibilityRole(name=f"AT-Rolle {i}", position=900 + i) for i in range(2)]
    db.add_all([drive, *roles])
    db.flush()
    subjects = [
        Subject(kind="software", software_id=quota.software_id),
        Subject(kind="laufwerk", drive_id=drive.id),
    ]
    db.add_all(subjects)
    db.flush()
    for subject, role in [
        (subjects[0], roles[1]),
        (subjects[0], roles[0]),
        (subjects[1], roles[0]),
    ]:
        db.add(
            Responsibility(
                subject_id=subject.id, role_id=role.id, kind="stelle", inventory_position_id=row.id
            )
        )
    db.commit()
    try:
        client = client_for(["Bestand.Reader"])
        duties = links(client, row)["duties"]
        assert [(d["kind"], d["name"], d["roles"]) for d in duties] == [
            ("laufwerk", "AT-Ablage", ["AT-Rolle 0"]),
            ("software", "AT-Planung", ["AT-Rolle 0", "AT-Rolle 1"]),
        ]
        assert duties[1]["link"] == f"/bestand/zustaendigkeiten?auswahl={subjects[0].id}"
        assert links(client, other)["duties"] == []
        # Die Liste der Software nennt, wer über die Stelle zuständig ist
        listed = client_for(["Software.Reader"]).get("/api/software").json()
        mine = next(item for item in listed if item["id"] == quota.software_id)
        # einmal, obwohl die Stelle zwei Rollen hat
        assert [c["name"] for c in mine["responsible"]] == ["Pia Beispiel"]
        # Unbesetzt: Der Export nennt die Stelle
        row.person_oid = None
        row.person_name = ""
        db.commit()
        file = client_for(["Software.Reader"]).post(
            "/api/software/export", json={"ids": [quota.software_id]}, headers=HEADERS
        )
        assert file.status_code == 200, file.text
        with ZipFile(BytesIO(file.content)) as book:
            text = "".join(book.read(n).decode() for n in book.namelist() if n.endswith(".xml"))
        assert "AT-1 Technik (unbesetzt)" in text
    finally:
        db.execute(delete(Subject).where(Subject.id.in_([s.id for s in subjects])))
        db.execute(delete(Drive).where(Drive.name == "AT-Ablage"))
        db.execute(delete(ResponsibilityRole).where(ResponsibilityRole.name.like("AT-%")))
        db.commit()


def test_software_needs_its_own_right(db: Session) -> None:
    row, other = place(db), place(db, "AT-2", NEXT)
    quota = in_software(db)
    in_software(db, "AT-Gruppe", leader="gruppe")
    in_software(db, "AT-Alt")
    old = db.scalars(select(Software).where(Software.name == "AT-Alt")).one()
    old.status = "ausser_betrieb"
    db.commit()
    shown = links(client_for(["Bestand.Reader", "Software.Reader"]), row)
    assert [(s["name"], s["follows"]) for s in shown["software"]] == [
        ("AT-Gruppe", True),
        ("AT-Planung", False),
    ]
    assert shown["software"][1]["id"] == quota.software_id
    assert shown["software_hidden"] is False
    hidden = client_for(["Bestand.Reader"])
    assert links(hidden, row)["software"] == []
    assert links(hidden, row)["software_hidden"] is True
    assert links(hidden, other)["software_hidden"] is False


def test_open_loans_of_the_person(db: Session) -> None:
    row = place(db, devices=2)
    devices = db.scalars(
        select(InventoryHardware)
        .where(InventoryHardware.position_id == row.id)
        .order_by(InventoryHardware.id)
    ).all()
    today = now_utc().date()
    loan = InventoryLoan(
        number="AT-L1",
        person_oid=OID,
        person_name="Pia Beispiel",
        issued_on=today - timedelta(days=9),
        due_on=today - timedelta(days=3),
    )
    db.add(loan)
    db.flush()
    db.add_all(
        [
            InventoryLoanItem(loan_id=loan.id, hardware_id=devices[0].id),
            InventoryLoanItem(loan_id=loan.id, hardware_id=devices[1].id, returned_on=today),
        ]
    )
    db.commit()
    try:
        client = client_for(["Bestand.Reader"])
        [lent] = links(client, row)["loans"]
        assert (lent["number"], lent["overdue"]) == ("AT-L1", True)
        assert lent["devices"] == [devices[0].name]
        assert lent["planned"] is False
        loan.issued_on = today + timedelta(days=2)
        loan.due_on = today + timedelta(days=5)
        db.commit()
        [lent] = links(client, row)["loans"]
        assert (lent["planned"], lent["overdue"]) == (True, False)
        loan.returned_on = today
        db.commit()
        assert links(client, row)["loans"] == []
    finally:
        db.execute(delete(InventoryLoan).where(InventoryLoan.number == "AT-L1"))
        db.commit()


def test_links_need_inventory_right(db: Session) -> None:
    row = place(db)
    path = f"/api/inventory/positions/{row.id}/links"
    assert client_for(["Software.Manager"]).get(path).status_code == 403
    assert client_for(["Lizenzen.Verwaltung"]).get(path).status_code == 403
    assert client_for(["Bestand.Reader"]).get("/api/inventory/positions/0/links").status_code == 422
    missing = f"/api/inventory/positions/{row.id + 999}/links"
    assert client_for(["Bestand.Reader"]).get(missing).status_code == 404


def test_hint_when_a_person_leaves(db: Session) -> None:
    row, other = place(db), place(db, "AT-2", NEXT)
    in_software(db)
    both = client_for(["Bestand.Editor", "Software.Reader"])
    [found] = leaving(both, [row.id, other.id]).json()
    assert (found["person_name"], found["hidden"]) == ("Pia Beispiel", False)
    assert [s["name"] for s in found["software"]] == ["AT-Planung"]
    # Ohne Recht auf Software: nur, dass es Zugänge gibt
    [found] = leaving(client_for(["Bestand.Editor"]), [row.id]).json()
    assert found["software"] == []
    assert found["hidden"] is True
    # Aus der Lizenzverwaltung mit deren Kennung
    lic = db.scalar(select(LicPosition.id).where(LicPosition.inventory_position_id == row.id))
    assert lic is not None
    licenses = client_for(["Lizenzen.Verwaltung"])
    assert len(leaving(licenses, [lic], "lizenz").json()) == 1
    # Läuft ein Austritt, klärt der die Zugänge
    found_exit = InventoryExit(person_oid=OID, reason="deaktiviert", since=now_utc())
    db.add(found_exit)
    db.commit()
    assert leaving(both, [row.id]).json() == []
    # „Kein Austritt“ räumt nichts auf, der Hinweis bleibt
    found_exit.state = EXIT_NONE
    db.commit()
    assert len(leaving(both, [row.id]).json()) == 1


def test_hint_only_for_those_who_change_positions(db: Session) -> None:
    row = place(db)
    for role in ("Bestand.Reader", "Lizenzen.Leser", "Software.Manager"):
        assert leaving(client_for([role]), [row.id]).status_code == 403
    editor = client_for(["Bestand.Editor"])
    assert leaving(editor, []).status_code == 422
    assert leaving(editor, [row.id], "anderes").status_code == 422
