"""IT-Bestand: Abgleich der Stellen mit der Personalliste."""

from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS
from tests.test_licensing_import import make_workbook
from tests.test_m365_api import client_for
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryDepartmentAlias,
    InventoryEntry,
    InventoryEvent,
    InventoryHardware,
    InventoryKind,
    InventoryPosition,
)
from werkbank.modules.licensing.entra import Member, get_directory
from werkbank.modules.licensing.importer import normalize
from werkbank.modules.licensing.models import LicNameLink

BASE = "/api/inventory/staff-import"
INA = "77777777-0000-0000-0000-000000000001"
MAX = "77777777-0000-0000-0000-000000000002"
LEA = "77777777-0000-0000-0000-000000000003"
ANNA = "77777777-0000-0000-0000-000000000004"
PAUL = "77777777-0000-0000-0000-000000000005"
KIM_1 = "77777777-0000-0000-0000-000000000006"
KIM_2 = "77777777-0000-0000-0000-000000000007"
OLGA = "77777777-0000-0000-0000-000000000008"
TOM = "77777777-0000-0000-0000-000000000009"

USERS = [
    Member(INA, "Ina Beispiel", "ina@example.com", "Ina", "Beispiel", True),
    Member(MAX, "Max Muster", "max@example.com", "Max", "Muster", True),
    Member(LEA, "Lea Lang", "lea@example.com", "Lea", "Lang", True),
    Member(ANNA, "Anna Probe", "anna@example.com", "Anna", "Probe", True),
    Member(PAUL, "Paul Platz", "paul@example.com", "Paul", "Platz", True),
    Member(KIM_1, "Kim Neu", "kim1@example.com", "Kim", "Neu", True),
    Member(KIM_2, "Kim Neu", "kim2@example.com", "Kim", "Neu", True),
    Member(OLGA, "Olga Alt", "olga@example.com", "Olga", "Alt", False),
    Member(TOM, "Tom Ost", "tom@example.com", "Tom", "Ost", True),
]

HEADER = ["Bezeichnung d.KST", "Vorname", "Vorsatzwort", "Nachname", "Beschäftigungs-Gruppe"]
LIST: list[list[Any]] = [
    HEADER,
    ["Verwaltung", "Ina", None, "Beispiel", "Sachbearbeitung"],
    ["IT", "Max", None, "Muster", "Administration"],
    ["IT", "Lea", None, "Lang", "Admin"],
    ["Einkauf", "Anna", None, "Probe", "Einkauf"],
    ["Verwaltung", "Paul", None, "Platz", "Hilfe"],
    ["Verwaltung", "Kim", None, "Neu", "Sachbearbeitung"],
    ["Verwaltung", "Olga", None, "Alt", "Sachbearbeitung"],
    ["Verwaltung", "Nora", None, "Nirgends", "Sachbearbeitung"],
    ["Verwaltung", None, None, None, "Unbesetzt"],
    ["Technik", "Tom", None, "Ost", None],
]


class FakeDirectory:
    def __init__(self) -> None:
        self.people = list(USERS)

    def users(self) -> list[Member]:
        return self.people


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        db_session.execute(delete(InventoryEvent).where(InventoryEvent.position_id.is_not(None)))
        db_session.execute(delete(InventoryHardware))
        db_session.execute(delete(InventoryPosition))
        db_session.execute(delete(InventoryDepartmentAlias))
        db_session.execute(delete(InventoryDepartment))
        db_session.execute(delete(LicNameLink))
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


@pytest.fixture
def editor(db: Session) -> TestClient:
    client = client_for(["Bestand.Editor"], "bestand-liste")
    directory = FakeDirectory()
    cast(FastAPI, client.app).dependency_overrides[get_directory] = lambda: directory
    return client


def _setup(db: Session) -> dict[str, int]:
    edv = InventoryDepartment(name="EDV")
    admin = InventoryDepartment(name="Verwaltung")
    db.add_all([edv, admin])
    db.flush()

    def position(number: str, name: str, dept: int, oid: str | None, person: str) -> int:
        row = InventoryPosition(
            number=number,
            name=name,
            department_id=dept,
            person_oid=oid,
            person_name=person,
        )
        db.add(row)
        db.flush()
        return row.id

    ids = {
        "edv": edv.id,
        "verwaltung": admin.id,
        "ina": position("ST-901", "Sachbearbeitung", admin.id, INA, "Ina Beispiel"),
        "max": position("ST-902", "Admin", edv.id, MAX, "Max Muster"),
        "lea": position("ST-903", "Admin", edv.id, LEA, "Lea Lang"),
        "anna": position("ST-904", "Assistenz", admin.id, ANNA, "Anna Probe"),
        "frei": position("ST-905", "Hilfe", admin.id, None, ""),
        "alt": position("ST-906", "Sachbearbeitung", admin.id, OLGA, "Olga Alt"),
    }
    kind = db.scalars(select(InventoryKind.id).where(InventoryKind.name == "Notebook")).one()
    db.add(
        InventoryHardware(
            kind_id=kind, name="Notebook Anna", serial="SI-1", position_id=ids["anna"]
        )
    )
    db.commit()
    return ids


def _body(client: TestClient, **extra: Any) -> dict[str, Any]:
    response = client.post(
        f"{BASE}/read",
        content=make_workbook([("Personalliste", LIST)]),
        headers={**HEADERS, "Content-Type": "application/octet-stream"},
    )
    assert response.status_code == 200, response.text
    sheet = response.json()["sheets"][0]
    return {
        "sheets": [
            {
                "name": sheet["name"],
                "roles": [col["role"] for col in sheet["columns"]],
                "headers": [col["header"] for col in sheet["columns"]],
                "rows": sheet["rows"],
            }
        ],
        **extra,
    }


def _rows(data: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {row["name"] or row["staff_group"]: row for row in data["rows"]}


@pytest.mark.db
def test_cost_centers_suggest_rename(editor: TestClient, db: Session) -> None:
    ids = _setup(db)
    data = editor.post(f"{BASE}/cost-centers", json=_body(editor), headers=HEADERS).json()
    centers = {item["cost_center"]: item for item in data["cost_centers"]}
    assert centers["Verwaltung"]["status"] == "passt"
    # Beide IT-Personen sitzen heute in der EDV: umbenennen vorschlagen
    it = centers["IT"]
    assert it["status"] == "neu"
    assert it["suggestion"] == {
        "action": "umbenennen",
        "department_id": ids["edv"],
        "department_name": "EDV",
        "count": 2,
        "total": 2,
    }
    # Eine einzelne Person reicht nicht für einen Vorschlag
    assert centers["Einkauf"]["suggestion"] is None
    assert centers["Technik"]["suggestion"] is None
    assert {item["name"] for item in data["departments"]} == {"EDV", "Verwaltung"}


@pytest.mark.db
def test_preview_and_apply(editor: TestClient, db: Session) -> None:
    ids = _setup(db)
    # Ohne Entscheidung würde „IT“ neu angelegt: Max und Lea wären ein Wechsel
    plain = editor.post(f"{BASE}/preview", json=_body(editor), headers=HEADERS).json()
    assert _rows(plain)["Max Muster"]["action"] == "wechsel"

    rename = [{"cost_center": "IT", "action": "umbenennen", "department_id": ids["edv"]}]
    body = _body(editor, departments=rename)
    data = editor.post(f"{BASE}/preview", json=body, headers=HEADERS).json()
    rows = _rows(data)
    assert rows["Ina Beispiel"]["action"] == "unveraendert" and rows["Ina Beispiel"]["hints"] == []
    # Bezeichnung wird nicht überschrieben, nur ein Hinweis
    assert rows["Max Muster"]["action"] == "unveraendert"
    assert "Administration" in rows["Max Muster"]["hints"][0]
    assert rows["Max Muster"]["department"] == "IT"
    anna = rows["Anna Probe"]
    assert anna["action"] == "wechsel" and anna["move"] is None
    assert anna["department"] == "Einkauf" and anna["department_new"]
    assert anna["current"][0]["hardware"] == 1
    assert rows["Paul Platz"]["action"] == "besetzen"
    assert rows["Paul Platz"]["position"]["id"] == ids["frei"]
    assert rows["Kim Neu"]["action"] == "auswahl"
    assert {c["oid"] for c in rows["Kim Neu"]["candidates"]} == {KIM_1, KIM_2}
    # Konto deaktiviert, aber schon auf einer Stelle: die Stelle bleibt
    assert rows["Olga Alt"]["action"] == "unveraendert"
    assert rows["Olga Alt"]["position"]["number"] == "ST-906"
    # Ohne Konto: neue Stelle mit dem Namen als Text; ohne Namen: freie Stelle
    nora = rows["Nora Nirgends"]
    assert nora["action"] == "anlegen" and nora["no_account"] and nora["text"] == "Nora Nirgends"
    free_row = rows["Unbesetzt"]
    assert free_row["action"] == "anlegen" and free_row["no_account"] and free_row["text"] == ""
    assert rows["Tom Ost"]["action"] == "anlegen" and rows["Tom Ost"]["title"] == "Technik"
    assert data["counts"]["wechsel_offen"] == 1
    assert data["extra"] == [] and data["expected"] == 0
    changes = {item["cost_center"]: item for item in data["departments"]}
    assert changes["IT"]["action"] == "umbenennen" and changes["IT"]["old_name"] == "EDV"
    assert changes["Einkauf"]["action"] == "anlegen"
    # Vorschau ändert nichts
    assert db.get(InventoryDepartment, ids["edv"]).name == "EDV"  # type: ignore[union-attr]

    # Wechsel noch offen: nicht übernehmen
    assert editor.post(f"{BASE}/apply", json=body, headers=HEADERS).status_code == 422

    body["moves"] = [{"row_id": anna["id"], "action": "anpassen"}]
    body["people"] = [{"row_id": rows["Kim Neu"]["id"], "oid": KIM_2}]
    done = editor.post(f"{BASE}/apply", json=body, headers=HEADERS)
    assert done.status_code == 200, done.text
    result = done.json()
    assert result["departments_renamed"] == 1
    assert result["departments_created"] == 2  # Einkauf, Technik
    assert result["created"] == 4  # Kim, Tom, Nora (ohne Konto), freie Stelle
    assert result["filled"] == 1 and result["adapted"] == 1 and result["moved"] == 0
    db.expire_all()
    assert db.get(InventoryDepartment, ids["edv"]).name == "IT"  # type: ignore[union-attr]
    einkauf = db.scalar(select(InventoryDepartment).where(InventoryDepartment.name == "Einkauf"))
    moved = db.get(InventoryPosition, ids["anna"])
    assert einkauf is not None and moved is not None and moved.department_id == einkauf.id
    assert moved.name == "Assistenz"  # Bezeichnung bleibt
    filled = db.get(InventoryPosition, ids["frei"])
    assert filled is not None and filled.person_oid == PAUL
    kim = db.scalar(select(InventoryPosition).where(InventoryPosition.person_oid == KIM_2))
    assert kim is not None and kim.name == "Sachbearbeitung"
    tom = db.scalar(select(InventoryPosition).where(InventoryPosition.person_oid == TOM))
    assert tom is not None and tom.name == "Technik"
    nora_row = db.scalar(
        select(InventoryPosition).where(InventoryPosition.person_text == "Nora Nirgends")
    )
    assert nora_row is not None and nora_row.person_oid is None
    assert nora_row.staff_group == "Sachbearbeitung"
    vacant = db.scalar(select(InventoryPosition).where(InventoryPosition.name == "Unbesetzt"))
    assert vacant is not None and vacant.person_oid is None and vacant.person_text == ""
    events = db.scalars(
        select(InventoryEvent.text).where(InventoryEvent.position_id == ids["anna"])
    ).all()
    assert any("Abteilung Verwaltung → Einkauf" in text for text in events)
    # Gewählte Person gemerkt: beim nächsten Mal eindeutig
    assert db.scalar(select(LicNameLink.person_oid)) == KIM_2
    again = editor.post(f"{BASE}/preview", json=_body(editor), headers=HEADERS).json()
    rows_again = _rows(again)
    assert rows_again["Kim Neu"]["action"] == "unveraendert"
    assert rows_again["Max Muster"]["action"] == "unveraendert"
    assert rows_again["Anna Probe"]["action"] == "unveraendert"
    assert rows_again["Nora Nirgends"]["action"] == "unveraendert"
    assert rows_again["Unbesetzt"]["action"] == "unveraendert"
    assert again["counts"].get("wechsel", 0) == 0
    assert again["counts"].get("anlegen", 0) == 0


@pytest.mark.db
def test_positions_not_in_list(editor: TestClient, db: Session) -> None:
    ids = _setup(db)
    gone = "77777777-0000-0000-0000-0000000000ff"

    def extra(
        number: str, oid: str | None, person: str, text: str = "", name: str = "Praktikum"
    ) -> int:
        row = InventoryPosition(
            number=number,
            name=name,
            department_id=ids["verwaltung"],
            person_oid=oid,
            person_name=person,
            person_text=text,
        )
        db.add(row)
        db.flush()
        return row.id

    left = extra("ST-920", gone, "Gerd Gegangen")
    named = extra("ST-921", None, "", "Hans Früher")
    spare = extra("ST-922", None, "")
    funktion = extra("ST-923", None, "", "Empfang (Funktionskonto)")
    kind = db.scalars(select(InventoryKind.id).where(InventoryKind.name == "Notebook")).one()
    db.add(InventoryHardware(kind_id=kind, name="Notebook Gerd", serial="SI-2", position_id=left))
    db.commit()
    rename = [{"cost_center": "IT", "action": "umbenennen", "department_id": ids["edv"]}]
    body = _body(editor, departments=rename)
    anna = _rows(editor.post(f"{BASE}/preview", json=body, headers=HEADERS).json())["Anna Probe"]
    body["moves"] = [{"row_id": anna["id"], "action": "lassen"}]
    data = editor.post(f"{BASE}/preview", json=body, headers=HEADERS).json()
    # Alle drei Arten: mit Konto, Name ohne Konto, frei
    found = {item["id"]: item for item in data["extra"]}
    assert set(found) == {left, named, spare, funktion}
    assert found[left]["kind"] == "konto" and found[left]["blocker"] == "Hardware"
    assert found[named]["kind"] == "name" and found[named]["blocker"] == ""
    assert found[spare]["kind"] == "frei"
    assert data["counts"]["nicht_in_liste"] == 4
    assert data["reviews_open"] == 0

    # Löschen mit Hardware geht nicht, nichts wird übernommen
    body["extras"] = [{"position_id": left, "action": "loeschen"}]
    blocked = editor.post(f"{BASE}/apply", json=body, headers=HEADERS)
    assert blocked.status_code == 409 and "ST-920" in blocked.json()["detail"]

    body["extras"] = [
        {"position_id": left, "action": "frei"},
        {"position_id": named, "action": "frei"},
        {"position_id": spare, "action": "loeschen"},
        {"position_id": funktion, "action": "erwartet"},
    ]
    body["devices"] = [
        {"hardware_id": item["id"], "person_oid": gone, "action": "bleibt"}
        for item in found[left]["devices"]
    ]
    done = editor.post(f"{BASE}/apply", json=body, headers=HEADERS)
    assert done.status_code == 200, done.text
    result = done.json()
    assert (result["freed"], result["deleted"], result["marked"]) == (2, 1, 1)
    db.expire_all()
    freed = db.get(InventoryPosition, left)
    assert freed is not None and freed.person_oid is None and freed.person_name == ""
    assert db.get(InventoryPosition, spare) is None
    marked = db.get(InventoryPosition, funktion)
    assert marked is not None and marked.outside_list
    # Stellen der Liste tragen den Zeitpunkt, die anderen nicht
    listed = db.get(InventoryPosition, ids["ina"])
    assert listed is not None and listed.listed_at is not None
    assert freed.listed_at is None

    # Beim nächsten Mal: die erwartete Stelle nur noch als Zahl
    again = editor.post(f"{BASE}/preview", json=body, headers=HEADERS).json()
    assert {item["id"] for item in again["extra"]} == {left, named}
    assert again["expected"] == 1

    # Beide Bereiche zeigen den Stand zur Personalliste
    stellen = editor.get("/api/inventory/positions", params={"liste": "fehlt", "limit": 100}).json()
    assert {item["id"] for item in stellen["items"]} == {left, named}
    outside = editor.get("/api/inventory/positions", params={"liste": "ausserhalb"}).json()
    assert [item["id"] for item in outside["items"]] == [funktion]


@pytest.mark.db
def test_move_to_free_and_remember_cost_center(editor: TestClient, db: Session) -> None:
    ids = _setup(db)
    # Freie Stelle im Einkauf, auf die Anna wechseln kann
    einkauf = InventoryDepartment(name="Beschaffung")
    db.add(einkauf)
    db.flush()
    target = InventoryPosition(number="ST-910", name="Einkauf", department_id=einkauf.id)
    db.add(target)
    db.commit()
    decisions = [
        {"cost_center": "IT", "action": "umbenennen", "department_id": ids["edv"]},
        {"cost_center": "Einkauf", "action": "entspricht", "department_id": einkauf.id},
    ]
    body = _body(editor, departments=decisions)
    rows = _rows(editor.post(f"{BASE}/preview", json=body, headers=HEADERS).json())
    anna = rows["Anna Probe"]
    assert anna["action"] == "wechsel"
    assert [item["id"] for item in anna["free"]] == [target.id]
    body["moves"] = [{"row_id": anna["id"], "action": "umsetzen", "position_id": target.id}]
    body["people"] = [{"row_id": rows["Kim Neu"]["id"], "oid": None}]
    # Ohne Entscheidung zum Gerät wird nichts übernommen
    device = anna["current"][0]["devices"][0]
    refused = editor.post(f"{BASE}/apply", json=body, headers=HEADERS)
    assert refused.status_code == 422 and device["name"] in refused.json()["detail"]
    db.expire_all()
    assert db.scalar(
        select(InventoryPosition.person_oid).where(InventoryPosition.id == ids["anna"])
    )
    body["devices"] = [{"hardware_id": device["id"], "person_oid": ANNA, "action": "bleibt"}]
    result = editor.post(f"{BASE}/apply", json=body, headers=HEADERS).json()
    assert result["moved"] == 1 and result["devices_kept"] == 1
    db.expire_all()
    old = db.get(InventoryPosition, ids["anna"])
    new = db.get(InventoryPosition, target.id)
    assert old is not None and old.person_oid is None
    assert new is not None and new.person_oid == ANNA
    # Gerät bleibt an der alten Stelle
    assert db.scalar(select(InventoryHardware.position_id)) == ids["anna"]
    # Kim weggelassen, nichts gemerkt
    assert db.scalar(select(LicNameLink.id)) is None
    # „Einkauf“ = „Beschaffung“ ist gemerkt
    centers = {
        item["cost_center"]: item
        for item in editor.post(f"{BASE}/cost-centers", json=_body(editor), headers=HEADERS).json()[
            "cost_centers"
        ]
    }
    assert centers["Einkauf"]["status"] == "gemerkt"
    assert centers["Einkauf"]["department_name"] == "Beschaffung"
    # IT heißt jetzt wie die Abteilung
    assert centers["IT"]["status"] == "passt"


@pytest.mark.db
def test_invalid_decisions(editor: TestClient, db: Session) -> None:
    ids = _setup(db)
    # Umbenennen in einen Namen, den es schon gibt
    clash = [{"cost_center": "Verwaltung", "action": "umbenennen", "department_id": ids["edv"]}]
    response = editor.post(
        f"{BASE}/preview", json=_body(editor, departments=clash), headers=HEADERS
    )
    assert response.status_code == 422 and "gibt es schon" in response.json()["detail"]
    twice = [
        {"cost_center": "IT", "action": "umbenennen", "department_id": ids["edv"]},
        {"cost_center": "Technik", "action": "umbenennen", "department_id": ids["edv"]},
    ]
    response = editor.post(
        f"{BASE}/preview", json=_body(editor, departments=twice), headers=HEADERS
    )
    assert response.status_code == 422
    missing = [{"cost_center": "IT", "action": "entspricht"}]
    response = editor.post(
        f"{BASE}/preview", json=_body(editor, departments=missing), headers=HEADERS
    )
    assert response.status_code == 422


@pytest.mark.db
def test_rights(db: Session) -> None:
    reader = client_for(["Bestand.Reader"], "bestand-leser")
    assert reader.post(f"{BASE}/preview", json={}, headers=HEADERS).status_code == 403
    assert reader.post(f"{BASE}/apply", json={}, headers=HEADERS).status_code == 403
    assert (
        reader.post(
            f"{BASE}/read",
            content=b"x",
            headers={**HEADERS, "Content-Type": "application/octet-stream"},
        ).status_code
        == 403
    )
    # Die Lizenzverwaltung nutzt denselben Abgleich, der Lizenz-Leser nicht
    licensing = client_for(["Lizenzen.Verwaltung"], "lz-liste")
    assert licensing.post(f"{BASE}/preview", json={}, headers=HEADERS).status_code == 422
    lic_reader = client_for(["Lizenzen.Leser"], "lz-leser")
    assert lic_reader.post(f"{BASE}/preview", json={}, headers=HEADERS).status_code == 403
    # Gemerkte Zuordnungen auch für Bestand-Bearbeiter
    editor = client_for(["Bestand.Editor"], "bestand-liste")
    assert editor.get("/api/licensing/name-links").status_code == 200
    assert reader.get("/api/licensing/name-links").status_code == 403


@pytest.mark.db
def test_names_without_order_and_account_positions(editor: TestClient, db: Session) -> None:
    ids = _setup(db)
    # Nora steht schon als „Nirgends, Nora“; Tom steht mit Konto, Entra findet ihn aber nicht
    nora = InventoryPosition(
        number="ST-930",
        name="Sachbearbeitung",
        department_id=ids["verwaltung"],
        person_text="Nirgends, Nora",
    )
    db.add(nora)
    db.commit()
    rename = [{"cost_center": "IT", "action": "umbenennen", "department_id": ids["edv"]}]
    rows = _rows(
        editor.post(
            f"{BASE}/preview", json=_body(editor, departments=rename), headers=HEADERS
        ).json()
    )
    assert rows["Nora Nirgends"]["action"] == "unveraendert"
    assert rows["Nora Nirgends"]["position"]["id"] == nora.id


@pytest.mark.db
def test_row_without_account_uses_position_with_account(editor: TestClient, db: Session) -> None:
    ids = _setup(db)
    gone = "77777777-0000-0000-0000-0000000000fe"
    named = InventoryPosition(
        number="ST-931",
        name="Sachbearbeitung",
        department_id=ids["verwaltung"],
        person_oid=gone,
        person_name="Nirgends, Nora",
    )
    db.add(named)
    db.commit()
    rename = [{"cost_center": "IT", "action": "umbenennen", "department_id": ids["edv"]}]
    data = editor.post(
        f"{BASE}/preview", json=_body(editor, departments=rename), headers=HEADERS
    ).json()
    nora = _rows(data)["Nora Nirgends"]
    # Kein Konto in Entra gefunden, aber dieselbe Person steht mit Konto auf einer Stelle
    assert nora["action"] == "unveraendert" and nora["position"]["id"] == named.id
    assert "keine zweite Stelle" in nora["hints"][0]
    assert named.id not in {item["id"] for item in data["extra"]}


@pytest.mark.db
def test_similar_name_and_duplicates_after_apply(editor: TestClient, db: Session) -> None:
    ids = _setup(db)
    gone = "77777777-0000-0000-0000-0000000000fd"
    # Entra kennt Nora mit zweitem Vornamen auf einer Stelle
    named = InventoryPosition(
        number="ST-940",
        name="Sachbearbeitung",
        department_id=ids["verwaltung"],
        person_oid=gone,
        person_name="Nora Lena Nirgends",
    )
    # Und Ina steht noch einmal als Name ohne Konto da
    twin = InventoryPosition(
        number="ST-941",
        name="Sachbearbeitung",
        department_id=ids["verwaltung"],
        person_text="Beispiel, Ina",
    )
    db.add_all([named, twin])
    db.commit()
    rename = [{"cost_center": "IT", "action": "umbenennen", "department_id": ids["edv"]}]
    body = _body(editor, departments=rename)
    rows = _rows(editor.post(f"{BASE}/preview", json=body, headers=HEADERS).json())
    assert rows["Nora Nirgends"]["action"] == "unveraendert"
    assert rows["Nora Nirgends"]["position"]["id"] == named.id
    body["moves"] = [{"row_id": rows["Anna Probe"]["id"], "action": "lassen"}]
    body["people"] = [{"row_id": rows["Kim Neu"]["id"], "oid": None}]
    done = editor.post(f"{BASE}/apply", json=body, headers=HEADERS)
    assert done.status_code == 200, done.text
    # Nach dem Übernehmen sucht die Werkbank doppelte Stellen
    assert done.json()["duplicates"] >= 1


@pytest.mark.db
def test_successor_gets_no_second_position(editor: TestClient, db: Session) -> None:
    """Übergabezeit: Auf der Liste stehen beide, die Stelle gibt es nur einmal."""
    ids = _setup(db)
    today = datetime.now(UTC).date()
    for name, spot, oid in (("Tom Ost", "max", TOM), ("Nora Nirgends", "lea", None)):
        first, last = name.split()
        db.add(
            InventoryEntry(
                first_name=first,
                last_name=last,
                first_day=today,
                position_id=ids[spot],
                person_oid=oid,
                succession=True,
                leave_on=today,
            )
        )
    db.commit()
    try:
        body = _body(editor)
        rows = _rows(editor.post(f"{BASE}/preview", json=body, headers=HEADERS).json())
        for name, number in (("Tom Ost", "ST-902"), ("Nora Nirgends", "ST-903")):
            assert rows[name]["action"] == "unveraendert"
            assert rows[name]["position"]["number"] == number
            assert "Übergabe läuft" in rows[name]["hints"][0]
        moving = [row["id"] for row in rows.values() if row["action"] == "wechsel"]
        body["moves"] = [{"row_id": row, "action": "anpassen"} for row in moving]
        done = editor.post(f"{BASE}/apply", json=body, headers=HEADERS)
        assert done.status_code == 200, done.text
        db.expire_all()
        people = db.scalars(
            select(InventoryPosition.person_oid).where(InventoryPosition.person_oid.is_not(None))
        ).all()
        assert MAX in people and LEA in people and TOM not in people
        names = db.scalars(select(InventoryPosition.person_text)).all()
        assert "Nora Nirgends" not in names
    finally:
        db.rollback()
        db.execute(delete(InventoryEntry))
        db.commit()


@pytest.mark.db
def test_missing_person_is_noticed_despite_the_successor(editor: TestClient, db: Session) -> None:
    """Nur die Nachfolge steht noch auf der Liste: Die bisherige Person fehlt dort."""
    ids = _setup(db)
    today = datetime.now(UTC).date()
    row = db.get(InventoryPosition, ids["lea"])
    assert row is not None
    row.person_oid, row.person_name = "ffffffff-2222-3333-4444-555555555555", "Udo Alt"
    db.add(
        InventoryEntry(
            first_name="Nora",
            last_name="Nirgends",
            first_day=today,
            position_id=row.id,
            succession=True,
            leave_on=today,
        )
    )
    db.commit()
    try:
        data = editor.post(f"{BASE}/preview", json=_body(editor), headers=HEADERS).json()
        assert _rows(data)["Nora Nirgends"]["action"] == "unveraendert"
        assert row.number in [item["number"] for item in data["extra"]]
    finally:
        db.rollback()
        db.execute(delete(InventoryEntry))
        db.commit()


LONG = (
    "Technischer Dienst für Gebäude, Anlagen, Werkstätten und Außenflächen der Beispiel-Abteilung"
)


def _long_body(*names: str, departments: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """Liste mit je einer freien Stelle je Kostenstelle."""
    return {
        "sheets": [
            {
                "name": "Personalliste",
                "roles": ["cost_center", "given_name", "name_prefix", "surname", "staff_group"],
                "headers": [str(title) for title in HEADER],
                "rows": [[name, "", "", "", "Unbesetzt"] for name in names],
            }
        ],
        "departments": departments or [],
    }


def _centers(client: TestClient, body: dict[str, Any]) -> dict[str, tuple[str, str]]:
    response = client.post(f"{BASE}/cost-centers", json=body, headers=HEADERS)
    assert response.status_code == 200, response.text
    return {
        item["cost_center"]: (item["status"], item["department_name"])
        for item in response.json()["cost_centers"]
    }


def _names(db: Session) -> list[str]:
    db.expire_all()
    return list(db.scalars(select(InventoryDepartment.name).order_by(InventoryDepartment.id)))


@pytest.mark.db
def test_long_cost_centers_with_the_same_start(editor: TestClient, db: Session) -> None:
    north, south = f"{LONG} Nord", f"{LONG} Süd"
    # Eine dritte heißt genau wie der gekürzte Name und steht erst danach in der Liste
    body = _long_body(north, south, LONG[:80])
    response = editor.post(f"{BASE}/preview", json=body, headers=HEADERS)
    assert response.status_code == 200, response.text
    result = editor.post(f"{BASE}/apply", json=body, headers=HEADERS)
    assert result.status_code == 200, result.text
    assert result.json()["departments_created"] == 3
    names = _names(db)
    assert len(set(names)) == 3 and all(len(name) <= 80 for name in names)
    assert names[2] == LONG[:80]
    assert names[0].endswith(" (2)") and names[1].endswith(" (3)")

    # Beim nächsten Mal findet jede ihre Abteilung wieder, auch in anderer Reihenfolge
    again = _long_body(south, LONG[:80], north)
    assert _centers(editor, again) == {
        north: ("gemerkt", names[0]),
        south: ("gemerkt", names[1]),
        LONG[:80]: ("passt", names[2]),
    }
    result = editor.post(f"{BASE}/apply", json=again, headers=HEADERS)
    assert result.status_code == 200 and result.json()["departments_created"] == 0
    assert _names(db) == names


@pytest.mark.db
def test_shortened_department_from_an_earlier_import(editor: TestClient, db: Session) -> None:
    """Früher gekürzt angelegt, ohne dass die Werkbank sich die Kostenstelle gemerkt hat."""
    north, south = f"{LONG} Nord", f"{LONG} Süd"
    old = InventoryDepartment(name=LONG[:80])
    db.add(old)
    db.commit()

    def suggested(*names: str) -> dict[str, Any]:
        response = editor.post(f"{BASE}/cost-centers", json=_long_body(*names), headers=HEADERS)
        return {c["cost_center"]: c["suggestion"] for c in response.json()["cost_centers"]}

    # Kommen zwei in Frage, rät die Werkbank nicht; sonst schlägt sie vor und entscheidet nicht
    assert suggested(north, south) == {north: None, south: None}
    assert suggested(north, LONG[:80])[north] is None
    found = suggested(north)[north]
    assert (found["action"], found["department_id"], found["total"]) == ("entspricht", old.id, 0)
    assert _centers(editor, _long_body(north)) == {north: ("neu", "")}
    choice = {"cost_center": north, "action": "entspricht", "department_id": old.id}
    body = _long_body(north, departments=[choice])
    assert editor.post(f"{BASE}/apply", json=body, headers=HEADERS).status_code == 200
    # Jetzt ist sie gemerkt, eine zweite bekommt ihre eigene Abteilung
    assert suggested(south) == {south: None}
    body = _long_body(north, south)
    assert _centers(editor, body) == {north: ("gemerkt", LONG[:80]), south: ("neu", "")}
    result = editor.post(f"{BASE}/apply", json=body, headers=HEADERS)
    assert result.status_code == 200 and result.json()["departments_created"] == 1
    assert len(_names(db)) == 2


@pytest.mark.db
def test_remembered_cost_center_wins_over_the_shortened_name(
    editor: TestClient, db: Session
) -> None:
    north = f"{LONG} Nord"
    other = InventoryDepartment(name="Technik")
    db.add_all([InventoryDepartment(name=LONG[:80]), other])
    db.commit()
    choice = {"cost_center": north, "action": "entspricht", "department_id": other.id}
    body = _long_body(north, departments=[choice])
    assert editor.post(f"{BASE}/apply", json=body, headers=HEADERS).status_code == 200
    for _ in range(2):
        assert _centers(editor, _long_body(north)) == {north: ("gemerkt", "Technik")}
        result = editor.post(f"{BASE}/apply", json=_long_body(north), headers=HEADERS)
        assert result.status_code == 200 and result.json()["departments_created"] == 0


@pytest.mark.db
def test_cost_centers_longer_than_the_remembered_key(editor: TestClient, db: Session) -> None:
    # Umlaute zählen im Vergleich doppelt
    first, second = f"{'ä' * 120} Nord", f"{'ä' * 120} Süd"
    for created in (2, 0, 0):
        result = editor.post(f"{BASE}/apply", json=_long_body(first, second), headers=HEADERS)
        assert result.status_code == 200, result.text
        assert result.json()["departments_created"] == created
    found = _centers(editor, _long_body(second, first))
    assert {status for status, _ in found.values()} == {"gemerkt"}
    assert found[first][1] != found[second][1]


@pytest.mark.db
def test_rename_next_to_a_department_written_differently(editor: TestClient, db: Session) -> None:
    north, south = f"{LONG} Nord", f"{LONG} Süd"
    twin = InventoryDepartment(name=LONG[:80].replace(",", "-"))
    db.add_all([InventoryDepartment(name=LONG[:80]), twin])
    db.commit()
    choice = {"cost_center": north, "action": "umbenennen", "department_id": twin.id}
    body = _long_body(north, south, departments=[choice])
    result = editor.post(f"{BASE}/apply", json=body, headers=HEADERS)
    assert result.status_code == 200, result.text
    assert len(set(_names(db))) == 3


@pytest.mark.db
def test_rename_to_a_long_cost_center(editor: TestClient, db: Session) -> None:
    north, south = f"{LONG} Nord", f"{LONG} Süd"
    old = InventoryDepartment(name="Technik alt")
    db.add_all([old, InventoryDepartment(name=LONG[:80])])
    db.flush()
    db.add(
        InventoryDepartmentAlias(
            key=normalize(south),
            list_name=south,
            department_id=db.scalars(
                select(InventoryDepartment.id).where(InventoryDepartment.name == LONG[:80])
            ).one(),
        )
    )
    db.commit()
    choice = {"cost_center": north, "action": "umbenennen", "department_id": old.id}
    body = _long_body(north, south, departments=[choice])
    result = editor.post(f"{BASE}/apply", json=body, headers=HEADERS)
    assert result.status_code == 200, result.text
    assert result.json()["departments_renamed"] == 1
    renamed = _names(db)[0]
    assert renamed.endswith(" (2)") and len(renamed) <= 80
    # Gemerkt; noch einmal umbenannt bleibt der Name, statt weiterzuzählen
    assert _centers(editor, body)[north] == ("gemerkt", renamed)
    result = editor.post(f"{BASE}/apply", json=body, headers=HEADERS)
    assert result.status_code == 200 and result.json()["departments_renamed"] == 0
    assert _names(db)[0] == renamed
