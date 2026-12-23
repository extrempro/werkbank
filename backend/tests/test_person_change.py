"""Personenwechsel: je Gerät eine Entscheidung, auf jedem Weg, der die Person ändert."""

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from tests.test_m365_api import ORIGIN, client_for
from werkbank.modules.inventory.issues import ensure_exit_return
from werkbank.modules.inventory.models import (
    InventoryEvent,
    InventoryHardware,
    InventoryKind,
    InventoryPosition,
    InventoryReturn,
    InventoryReturnItem,
)
from werkbank.modules.licensing.cases_api import KIND_MISSING
from werkbank.modules.licensing.models import LicCase, LicPosition

pytestmark = pytest.mark.db

HEADERS = {"Origin": ORIGIN}
INVENTORY = "/api/inventory/positions"
LICENSING = "/api/licensing"
OLD = "aaaaaaaa-0000-0000-0000-000000000001"
NEW = "aaaaaaaa-0000-0000-0000-000000000002"
PERSON = {"oid": NEW, "name": "Tom Muster", "upn": "tom@example.com"}


class Place:
    """Eine besetzte Stelle mit Geräten, für beide Bereiche."""

    def __init__(self, db: Session, number: str, devices: int = 2, oid: str | None = OLD) -> None:
        kind = db.scalar(select(InventoryKind).where(InventoryKind.name == "PW-Art"))
        if kind is None:
            kind = InventoryKind(name="PW-Art")
            db.add(kind)
        row = InventoryPosition(
            number=number, name="Technik", person_oid=oid, person_name="Pia Beispiel" if oid else ""
        )
        db.add(row)
        db.flush()
        items = [
            InventoryHardware(name=f"{number} Gerät {i}", kind_id=kind.id, position_id=row.id)
            for i in range(devices)
        ]
        db.add_all(items)
        db.commit()
        self.id, self.number = row.id, number
        self.devices = [item.id for item in items]
        lic = db.scalar(select(LicPosition.id).where(LicPosition.inventory_position_id == row.id))
        assert lic is not None
        self.lic = lic


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        db_session.rollback()
        kinds = select(InventoryKind.id).where(InventoryKind.name == "PW-Art")
        db_session.execute(
            delete(InventoryReturn).where(InventoryReturn.person_oid.in_([OLD, NEW]))
        )
        db_session.execute(delete(InventoryHardware).where(InventoryHardware.kind_id.in_(kinds)))
        db_session.execute(delete(InventoryKind).where(InventoryKind.name == "PW-Art"))
        db_session.execute(delete(InventoryPosition).where(InventoryPosition.number.like("PW-%")))
        db_session.commit()

    clean()
    yield db_session
    clean()


def choice(device: int, action: str, oid: str = OLD, target: int | None = None) -> dict[str, Any]:
    return {"hardware_id": device, "person_oid": oid, "action": action, "position_id": target}


def put(client: TestClient, place: Place, person: Any, devices: list[dict[str, Any]]) -> Any:
    body = {"name": "Technik", "person": person, "devices": devices}
    return client.put(f"{INVENTORY}/{place.id}", json=body, headers=HEADERS)


def holder(db: Session, device: int) -> int | None:
    db.expire_all()
    return db.scalar(select(InventoryHardware.position_id).where(InventoryHardware.id == device))


def person_of(db: Session, place: Place) -> str | None:
    db.expire_all()
    return db.scalar(select(InventoryPosition.person_oid).where(InventoryPosition.id == place.id))


def returned(db: Session, oid: str = OLD, state: str = "offen") -> list[int]:
    db.expire_all()
    return list(
        db.scalars(
            select(InventoryReturnItem.hardware_id)
            .join(InventoryReturn, InventoryReturn.id == InventoryReturnItem.return_id)
            .where(InventoryReturn.person_oid == oid, InventoryReturn.state == state)
            .order_by(InventoryReturnItem.hardware_id)
        )
    )


def finish(client: TestClient, db: Session, state: str) -> None:
    row = db.scalars(select(InventoryReturn).where(InventoryReturn.state == "offen")).one()
    url = f"/api/inventory/returns/{row.id}"
    for item in client.get(url).json()["entries"]:
        body = {"state": state, "condition": "in_ordnung"}
        assert client.put(f"{url}/items/{item['id']}", json=body, headers=HEADERS).is_success
    done = client.post(f"{url}/complete", headers=HEADERS)
    assert done.status_code == 200, done.text


def test_every_device_needs_a_choice(db: Session) -> None:
    client = client_for(["Bestand.Editor"], "pw-editor")
    place, second = Place(db, "PW-1", 3), Place(db, "PW-2", 0)
    first, stays, along = place.devices

    shown = client.get(f"{INVENTORY}/{place.id}/devices").json()
    assert [item["id"] for item in shown["devices"]] == place.devices
    assert [item["number"] for item in shown["others"]] == ["PW-2"]
    assert client.get(f"{INVENTORY}/{second.id}/devices").json() is None

    for person in (None, PERSON):
        refused = put(client, place, person, [choice(first, "zurueck")])
        assert refused.status_code == 422
        assert "PW-1 Gerät 1, PW-1 Gerät 2" in refused.json()["detail"]
    assert person_of(db, place) == OLD and returned(db) == []

    # Name der Stelle ändern geht ohne Entscheidung
    same = {"oid": OLD, "name": "Pia Beispiel", "upn": "pia@example.com"}
    assert put(client, place, same, []).status_code == 200

    decided = [
        choice(first, "zurueck"),
        choice(stays, "bleibt"),
        choice(along, "mit", target=second.id),
    ]
    assert put(client, place, PERSON, decided).status_code == 200
    assert person_of(db, place) == NEW
    # Bis zum Abschluss der Rückgabe hängt das Gerät noch an der Stelle
    assert returned(db) == [first] and holder(db, first) == place.id
    assert holder(db, stays) == place.id and holder(db, along) == second.id
    texts = " ".join(
        db.scalars(select(InventoryEvent.text).where(InventoryEvent.hardware_id == stays))
    )
    assert "Tom Muster übernimmt von Pia Beispiel" in texts

    # Geht die neue Person, zählt nur, was sie wirklich hat
    assert ensure_exit_return(db, NEW, "Tom Muster") is True
    db.commit()
    assert returned(db, NEW) == [stays]


def test_target_must_be_another_position_of_the_person(db: Session) -> None:
    client = client_for(["Bestand.Editor"], "pw-editor")
    place, foreign = Place(db, "PW-1", 1), Place(db, "PW-3", 0, NEW)
    device = place.devices[0]
    for target in (None, place.id, foreign.id, 2_147_483_647):
        answer = put(client, place, None, [choice(device, "mit", target=target)])
        assert answer.status_code == 422, target
    # Entscheidung für eine andere Person: Die Stelle ist inzwischen anders besetzt
    assert put(client, place, None, [choice(device, "bleibt", NEW)]).status_code == 409
    assert person_of(db, place) == OLD and holder(db, device) == place.id


@pytest.mark.parametrize("state", ["zurueck", "fehlt"])
def test_return_leaves_the_successor_alone(db: Session, state: str) -> None:
    client = client_for(["Bestand.Editor"], "pw-editor")
    place = Place(db, "PW-1", 1)
    device = place.devices[0]
    assert put(client, place, PERSON, [choice(device, "zurueck")]).status_code == 200
    # Das Gerät steht schon in der Rückgabe: beim nächsten Wechsel keine Frage mehr
    shown = client.get(f"{INVENTORY}/{place.id}/devices").json()
    assert shown["devices"][0]["return_number"]
    assert put(client, place, None, []).status_code == 200
    finish(client, db, state)
    assert holder(db, device) is None


def test_open_return_is_extended(db: Session) -> None:
    client = client_for(["Bestand.Editor"], "pw-editor")
    place, second, third = Place(db, "PW-1", 1), Place(db, "PW-2", 1), Place(db, "PW-3", 1)
    assert put(client, place, None, [choice(place.devices[0], "zurueck")]).is_success
    assert put(client, second, None, [choice(second.devices[0], "zurueck")]).is_success
    assert returned(db) == [*place.devices, *second.devices]
    assert db.scalar(select(func.count()).where(InventoryReturn.person_oid == OLD)) == 1
    # Geht die Person danach ganz, kommt der Rest dazu, aber nur einmal
    for _ in range(2):
        assert ensure_exit_return(db, OLD, "Pia Beispiel") is False
        db.commit()
    assert returned(db) == [*place.devices, *second.devices, *third.devices]
    # Von Hand: nichts mehr offen
    again = client.post("/api/inventory/returns", json={"position_id": third.id}, headers=HEADERS)
    assert again.status_code == 409


def test_licensing_asks_too(db: Session) -> None:
    client = client_for(["Lizenzen.Verwaltung"], "pw-lizenz")
    place = Place(db, "PW-1", 1)
    device = place.devices[0]
    shown = client.post(
        f"{LICENSING}/positions/devices", json={"ids": [place.lic]}, headers=HEADERS
    ).json()
    assert [item["id"] for item in shown[0]["devices"]] == [device]
    body: dict[str, Any] = {"title": "Technik", "person": PERSON}
    url = f"{LICENSING}/positions/{place.lic}"
    assert client.put(url, json=body, headers=HEADERS).status_code == 422
    body["devices"] = [choice(device, "zurueck")]
    assert client.put(url, json=body, headers=HEADERS).status_code == 200
    assert returned(db) == [device]
    reader = client_for(["Lizenzen.Leser"], "pw-leser")
    assert (
        reader.post(
            f"{LICENSING}/positions/devices", json={"ids": [place.lic]}, headers=HEADERS
        ).status_code
        == 403
    )


def test_bulk_skips_positions_without_choice(db: Session) -> None:
    client = client_for(["Lizenzen.Verwaltung"], "pw-lizenz")
    first, second = Place(db, "PW-1", 1), Place(db, "PW-2", 1)
    body: dict[str, Any] = {
        "ids": [first.lic, second.lic],
        "action": "setzen",
        "field": "person_clear",
        "devices": [choice(first.devices[0], "bleibt")],
    }
    url = f"{LICENSING}/positions/bulk"
    shown = client.post(f"{url}/preview", json=body, headers=HEADERS).json()
    assert shown["affected"] == 1 and "Entscheidung" in shown["groups"][1]["reason"]
    result = client.post(f"{url}/apply", json=body, headers=HEADERS).json()
    assert (result["affected"], result["skipped"]) == (1, 1)
    assert person_of(db, first) is None and person_of(db, second) == OLD
    # Mitgehen an eine Stelle, die im selben Vorgang frei wird, geht nicht
    third = Place(db, "PW-3", 1)
    body["ids"] = [second.lic, third.lic]
    body["devices"] = [
        choice(second.devices[0], "mit", target=third.id),
        choice(third.devices[0], "bleibt"),
    ]
    assert client.post(f"{url}/apply", json=body, headers=HEADERS).status_code == 422
    assert person_of(db, second) == OLD and person_of(db, third) == OLD


@pytest.mark.parametrize("many", [False, True])
def test_license_case(db: Session, many: bool) -> None:
    client = client_for(["Lizenzen.Verwaltung"], "pw-lizenz")
    place = Place(db, "PW-1", 1)
    case = LicCase(position_id=place.lic, kind=KIND_MISSING, detail={})
    db.add(case)
    db.commit()
    url = f"{LICENSING}/cases/bulk/apply" if many else f"{LICENSING}/cases/{case.id}/austragen"
    body: dict[str, Any] = {"ids": [case.id], "action": "austragen"} if many else {}
    refused = client.post(url, json=body, headers=HEADERS)
    assert refused.json()["affected"] == 0 if many else refused.status_code == 422
    assert person_of(db, place) == OLD
    body["devices"] = [choice(place.devices[0], "zurueck")]
    assert client.post(url, json=body, headers=HEADERS).is_success
    assert person_of(db, place) is None and returned(db) == place.devices


def test_parallel_changes_give_one_return(db: Session) -> None:
    clients = [client_for(["Bestand.Editor"], f"pw-{name}") for name in "ab"]
    for number in range(8):
        places = [Place(db, f"PW-{number}-{side}", 1) for side in "ab"]
        # Beide Stellen gleichzeitig frei, dazu dieselbe Stelle doppelt
        jobs = [(clients[0], places[0]), (clients[1], places[1]), (clients[0], places[0])]
        with ThreadPoolExecutor(3) as pool:
            answers = list(
                pool.map(
                    lambda job: put(job[0], job[1], None, [choice(job[1].devices[0], "zurueck")]),
                    jobs,
                )
            )
        assert all(answer.status_code in (200, 409) for answer in answers), [
            answer.text for answer in answers
        ]
        assert person_of(db, places[0]) is None and person_of(db, places[1]) is None
    count = select(func.count()).where(
        InventoryReturn.person_oid == OLD, InventoryReturn.state == "offen"
    )
    assert db.scalar(count) == 1 and len(returned(db)) == 16
