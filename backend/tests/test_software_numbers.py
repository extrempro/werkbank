"""Software: Lizenzen, die nicht an Personen hängen, als Zahl „In Benutzung“."""

from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tests.test_budget import HEADERS
from tests.test_software import BASE, create, manager, reader
from tests.test_software_members import (
    GROUP,
    INA,
    FakeDirectory,
    db,  # noqa: F401
    decide,
    person,
    two_quotas,
    with_directory,
)
from werkbank.core.sessions import now_utc
from werkbank.modules.software.lifecycle_api import clear_users
from werkbank.modules.software.models import Software, SoftwarePersonChange, SoftwareUser


def devices(client: TestClient) -> tuple[str, str]:
    """Software mit einem Kontingent „Pro Gerät“ (10 Lizenzen zu 5 Euro)."""
    sid = create(client)["id"]
    qid = client.get(f"{BASE}/{sid}").json()["quotas"][0]["id"]
    body = {"name": "Lizenz", "model": "geraet", "quantity": 10, "price_cents": 500}
    changed = client.put(f"{BASE}/{sid}/quotas/{qid}", json=body, headers=HEADERS)
    assert changed.status_code == 200, changed.text
    return f"{BASE}/{sid}", f"{BASE}/{sid}/quotas/{qid}"


def test_number_counts_in_lists_and_costs(db: Session) -> None:  # noqa: F811
    client = with_directory(manager(), FakeDirectory())
    software, quota = devices(client)
    shown = client.get(software).json()["quotas"][0]
    assert shown["by_number"] and shown["used"] is None and shown["assigned"] == 0

    body = {"used": 7, "note": "laut Verwaltungskonsole"}
    assert client.put(f"{quota}/used", json=body, headers=HEADERS).json() == body
    shown = client.get(software).json()["quotas"][0]
    assert (shown["used"], shown["assigned"], shown["used_note"]) == (7, 7, body["note"])
    assert shown["used_at"]
    assert client.get(BASE).json()[0]["assigned"] == 7
    costs = client.get(f"{software}/costs").json()
    assert [(r["department"], r["counts"], r["cents"]) for r in costs["rows"]] == [
        ("nicht je Person", [7], 3500)
    ]
    assert costs["free"]["counts"] == [3] and costs["total_cents"] == 5000

    # Nur eine neue Zahl steht im Verlauf, nicht eine neue Notiz
    client.put(f"{quota}/used", json={"used": 7, "note": ""}, headers=HEADERS)
    client.put(f"{quota}/used", json={"used": 12}, headers=HEADERS)
    rows = client.get(f"{quota}/history").json()["items"]
    assert [(r["kind"], r["detail"]) for r in rows] == [("zahl", "7 → 12"), ("zahl", "leer → 7")]
    # „Personen in den Nutzerlisten“ gibt es hier nicht
    check = client.get(f"{software}/retire-check").json()
    assert "Nutzerlisten" not in str(check)


def test_no_persons_or_licence_groups(db: Session) -> None:  # noqa: F811
    client = with_directory(manager(), FakeDirectory())
    software, quota = devices(client)
    add = {"people": [person(INA, "Ina Beispiel")]}
    assert client.post(f"{quota}/persons", json=add, headers=HEADERS).status_code == 409
    group = {"group_oid": GROUP, "purpose": "lizenz"}
    assert client.post(f"{software}/groups", json=group, headers=HEADERS).status_code == 409
    sso = {**group, "purpose": "sso"}
    assert client.post(f"{software}/groups", json=sso, headers=HEADERS).status_code == 201

    # Auch nicht durch Verschieben aus einem anderen Kontingent
    first, _, second_id = two_quotas(client)
    pack = first.split("/quotas")[0]
    body = {"name": "Einzel", "model": "gleichzeitig", "quantity": 1}
    client.put(f"{pack}/quotas/{second_id}", json=body, headers=HEADERS)
    client.post(first, json=add, headers=HEADERS)
    move = decide(client, first, INA, "verschieben", target_quota_id=second_id)
    assert move.status_code == 409


def test_existing_lists_stay_when_the_model_changes(db: Session) -> None:  # noqa: F811
    client = with_directory(manager(), FakeDirectory())
    software, quota = devices(client)
    db.add(SoftwareUser(quota_id=int(quota.rsplit("/", 1)[1]), oid=INA, name="Ina Beispiel"))
    db.commit()
    shown = client.get(software).json()["quotas"][0]
    assert not shown["by_number"] and shown["assigned"] == 1
    assert client.put(f"{quota}/used", json={"used": 3}, headers=HEADERS).status_code == 409


def test_rights_and_limits(db: Session) -> None:  # noqa: F811
    client = with_directory(manager(), FakeDirectory())
    _, quota = devices(client)
    viewer = with_directory(reader(), FakeDirectory())
    assert viewer.put(f"{quota}/used", json={"used": 1}, headers=HEADERS).status_code == 403
    wrong_bodies: tuple[dict[str, Any], ...] = (
        {},
        {"used": True},
        {"used": "8"},
        {"used": -1},
        {"used": 10_000_001},
        {"used": 1, "note": "a\u202eb"},
    )
    for body in wrong_bodies:
        assert client.put(f"{quota}/used", json=body, headers=HEADERS).status_code == 422
    other = create(client, name="Andere Software")["id"]
    wrong = f"{BASE}/{other}/quotas/{quota.rsplit('/', 1)[1]}/used"
    assert client.put(wrong, json={"used": 1}, headers=HEADERS).status_code == 404


def test_old_number_never_comes_back(db: Session) -> None:  # noqa: F811
    client = with_directory(manager(), FakeDirectory())
    software, quota = devices(client)
    client.put(f"{quota}/used", json={"used": 9, "note": "alt"}, headers=HEADERS)
    base = {"name": "Lizenz", "quantity": 10}
    client.put(quota, json={**base, "model": "person"}, headers=HEADERS)
    add = {"people": [person(INA, "Ina Beispiel")]}
    assert client.post(f"{quota}/persons", json=add, headers=HEADERS).status_code == 201
    client.put(quota, json={**base, "model": "geraet"}, headers=HEADERS)
    decide(client, f"{quota}/persons", INA, "aus_liste")
    shown = client.get(software).json()["quotas"][0]
    assert shown["by_number"] and shown["assigned"] == 0
    assert (shown["used"], shown["used_note"], shown["used_at"]) == (None, "", None)
    kinds = [r["detail"] for r in client.get(f"{quota}/history").json()["items"]]
    assert "9 → leer" in kinds


def test_unconfirmed_changes_keep_the_list(db: Session) -> None:  # noqa: F811
    client = with_directory(manager(), FakeDirectory())
    software, quota = devices(client)
    change = SoftwarePersonChange(
        quota_id=int(quota.rsplit("/", 1)[1]),
        oid=INA,
        name="Ina Beispiel",
        kind="abgang",
        source="gruppe",
        pending=True,
        at=now_utc(),
    )
    db.add(change)
    db.commit()
    assert not client.get(software).json()["quotas"][0]["by_number"]
    assert decide(client, f"{quota}/persons", INA, "bestaetigen").status_code == 200
    assert client.get(software).json()["quotas"][0]["by_number"]


def test_cleared_software_keeps_the_number_without_note(db: Session) -> None:  # noqa: F811
    client = with_directory(manager(), FakeDirectory())
    software, quota = devices(client)
    client.put(f"{quota}/used", json={"used": 4, "note": "Liste von Ina"}, headers=HEADERS)
    row = db.get(Software, int(software.rsplit("/", 1)[1]))
    assert row is not None
    clear_users(db, row, now_utc())
    db.commit()
    shown = client.get(software).json()["quotas"][0]
    assert (shown["used"], shown["used_note"]) == (4, "")
    assert client.put(f"{quota}/used", json={"used": 5}, headers=HEADERS).status_code == 409
