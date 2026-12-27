# ruff: noqa: F811  (Fixtures aus test_entries und test_entry_links)
"""Nachfolge an einer besetzten Stelle: Übergabezeit, eigene Geräte, Wechsel von Hand."""

from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_entries import (
    BASE,
    HEADERS,
    OID,
    client,
    create,
    db,  # noqa: F401
    person,
    place,
    post,
    task,
)
from tests.test_entry_links import links, package  # noqa: F401
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.entra_sync import run_entra_sync
from werkbank.modules.inventory.entries import local_day
from werkbank.modules.inventory.entry_links import recognise_all
from werkbank.modules.inventory.issues import ensure_exit_return
from werkbank.modules.inventory.models import (
    InventoryExit,
    InventoryHardware,
    InventoryIssue,
    InventoryKind,
    InventoryPersonState,
    InventoryPosition,
    InventoryReturn,
    InventoryReturnItem,
)
from werkbank.modules.inventory.people import Person
from werkbank.modules.inventory.successions import running, shared_positions
from werkbank.modules.licensing.accounts import placed_oids
from werkbank.modules.licensing.deviations import compute, shortages
from werkbank.modules.licensing.models import LicAccount, LicGroupMember
from werkbank.modules.tenant.models import TenantLicense

pytestmark = pytest.mark.db

OLD = "dddddddd-2222-3333-4444-555555555555"
INVENTORY = "/api/inventory"


@pytest.fixture
def shift(links: Session) -> Iterator[Session]:
    """Räumt zusätzlich Rückgaben, Ausgaben und Austritte dieser Personen weg."""
    db = links

    def clean() -> None:
        db.rollback()
        for model in (InventoryIssue, InventoryReturn, InventoryExit):
            db.execute(delete(model).where(model.person_oid.in_([OLD, OID])))
        db.execute(delete(InventoryPersonState).where(InventoryPersonState.oid.in_([OLD, OID])))
        db.commit()

    clean()
    yield db
    clean()


def held(db: Session, number: str = "ET-1") -> InventoryPosition:
    return place(db, number, person_oid=OLD, person_name="Udo Alt", person_upn="udo@example.com")


# Wer laut Anzeige an der Stelle steht
THERE = {"person_oid": OLD, "holder": "Udo Alt"}


def day(offset: int) -> str:
    return (local_day(now_utc()) + timedelta(days=offset)).isoformat()


def succession(db: Session, spot: int, *, account: bool = True) -> dict[str, Any]:
    entry = create(db, spot, leave_on=day(60), first_day=day(40))
    if account:
        response = post(client(), f"{entry['id']}/account", {"oid": OID})
        assert response.status_code == 200, response.text
        entry = response.json()
    return entry


def device(db: Session, name: str, position_id: int | None = None) -> InventoryHardware:
    kind = db.scalar(select(InventoryKind).where(InventoryKind.name == "ET-Art"))
    if kind is None:
        kind = InventoryKind(name="ET-Art")
        db.add(kind)
        db.flush()
    row = InventoryHardware(name=name, kind_id=kind.id, position_id=position_id)
    db.add(row)
    db.commit()
    return row


def prepare(spot: int, item: int) -> str:
    """Ausgabe an die neue Person, bereit zur Übergabe; liefert ihre Adresse."""
    who = client()
    body = {
        "person_oid": OID,
        "position_id": spot,
        "reason": "neu",
        "items": [{"hardware_id": item}],
        "confirm_method": "unterschrift",
    }
    issue = who.post(f"{INVENTORY}/issues", json=body, headers=HEADERS)
    assert issue.status_code == 200, issue.text
    url = f"{INVENTORY}/issues/{issue.json()['id']}"
    for entry in issue.json()["task_list"]:
        who.put(f"{url}/tasks/{entry['id']}", json={"done": True}, headers=HEADERS)
    ready = who.post(f"{url}/ready", headers=HEADERS)
    assert ready.status_code == 200, ready.text
    return url


def hand_out(spot: int, item: int) -> None:
    signed = {"signed_name": "Ina Beispiel"}
    done = client().post(f"{prepare(spot, item)}/handover", json=signed, headers=HEADERS)
    assert done.status_code == 200, done.text


def returned(db: Session, oid: str) -> set[int]:
    db.expire_all()
    return set(
        db.scalars(
            select(InventoryReturnItem.hardware_id)
            .join(InventoryReturn, InventoryReturn.id == InventoryReturnItem.return_id)
            .where(InventoryReturn.person_oid == oid, InventoryReturn.state == "offen")
        )
    )


def choose(item: InventoryHardware, action: str, oid: str = OLD) -> dict[str, Any]:
    return {"hardware_id": item.id, "person_oid": oid, "action": action}


def test_both_people_until_the_handover(shift: Session) -> None:
    spot, everyone = held(shift), client()
    old_device = device(shift, "Notebook alt", spot.id)
    new_device = device(shift, "Notebook neu")
    entry = succession(shift, spot.id)
    shift.refresh(spot)
    # Zuständig bleibt die bisherige Person
    assert (spot.person_oid, spot.person_text) == (OLD, "")
    assert entry["succession"] == {
        "replaces": "Udo Alt",
        "replaces_oid": OLD,
        "leave_on": day(60),
        "taken_over": False,
    }
    step = task(entry, "wechsel")
    assert (step["due"], step["can_take_over"], step["can_finish"]) == (day(60), True, False)
    shown = everyone.get(f"{INVENTORY}/positions/{spot.id}").json()
    assert shown["successor"]["name"] == "Ina Beispiel" and shown["successor"]["confirmed"]

    found = everyone.get(f"{INVENTORY}/issues/positions", params={"oid": OID}).json()
    assert [row["number"] for row in found] == ["ET-1"]
    hand_out(spot.id, new_device.id)
    shift.refresh(new_device)
    assert (new_device.position_id, new_device.owner_oid) == (spot.id, OID)
    # Über das eigene Gerät der neuen Person entscheidet beim Wechsel niemand
    asked = everyone.get(f"{INVENTORY}/positions/{spot.id}/devices").json()
    assert [row["name"] for row in asked["devices"]] == ["Notebook alt"]

    path = f"{entry['id']}/takeover"
    assert post(everyone, path, {**THERE, "person_oid": OID}).status_code == 409
    open_choice = post(everyone, path, THERE)
    assert open_choice.status_code == 422 and "Notebook alt" in open_choice.text
    body = {**THERE, "devices": [choose(old_device, "zurueck")]}
    done = post(everyone, path, body)
    assert done.status_code == 200, done.text
    assert done.json()["succession"]["taken_over"]
    for row in (spot, new_device):
        shift.refresh(row)
    assert (spot.person_oid, spot.person_name) == (OID, "Ina Beispiel")
    assert (new_device.owner_oid, new_device.owner_name) == (None, "")
    assert returned(shift, OLD) == {old_device.id}
    assert post(everyone, path, body).status_code == 409


def test_exit_of_the_old_person_spares_the_new_one(shift: Session) -> None:
    spot = held(shift)
    old_device = device(shift, "Notebook alt", spot.id)
    new_device = device(shift, "Notebook neu")
    entry = succession(shift, spot.id)
    hand_out(spot.id, new_device.id)
    assert ensure_exit_return(shift, OLD, "Udo Alt")
    shift.commit()
    assert returned(shift, OLD) == {old_device.id}
    # Die Stelle wird im Austritt frei; übernehmen geht danach ohne weitere Fragen
    spot.person_oid, spot.person_name, spot.person_upn = None, "", ""
    shift.commit()
    done = post(client(), f"{entry['id']}/takeover", {"person_oid": None, "holder": ""})
    assert done.status_code == 200, done.text
    shift.refresh(new_device)
    assert new_device.owner_oid is None


def test_new_person_leaves_during_the_handover(shift: Session) -> None:
    """Das Konto der Nachfolge verschwindet: Nur ihre Geräte kommen zurück."""
    spot = held(shift)
    device(shift, "Notebook alt", spot.id)
    new_device = device(shift, "Notebook neu")
    entry = succession(shift, spot.id)
    hand_out(spot.id, new_device.id)
    assert post(client(), f"{entry['id']}/cancel").status_code == 200
    # „Falsches Konto“ oder ein zweiter Eintritt ändern nichts daran, wem das Gerät gehört
    shift.refresh(new_device)
    assert new_device.owner_oid == OID

    def gone(oid: str) -> Person | None:
        return person(OLD, "Udo Alt") if oid == OLD else None

    run_entra_sync(shift, gone)
    assert returned(shift, OID) == {new_device.id}
    assert returned(shift, OLD) == set()


def test_who_may_and_when(shift: Session) -> None:
    spot = held(shift)
    entry = succession(shift, spot.id, account=False)
    path = f"{entry['id']}/takeover"
    assert task(entry, "wechsel")["waiting"]
    assert "Konto" in post(client(), path, THERE).json()["detail"]
    assert (
        post(
            client("Lizenzen.Verwaltung"), path, {"person_oid": OLD, "holder": "Udo Alt"}
        ).status_code
        == 403
    )
    assert post(client("Bestand.Reader"), path, THERE).status_code == 403
    # Abhaken, entfallen lassen oder in eine Vorlage aufnehmen geht nicht
    step = f"{entry['id']}/tasks/{task(entry, 'wechsel')['id']}"
    assert [post(client(), f"{step}/{act}").status_code for act in ("done", "drop")] == [409, 409]


def test_one_succession_per_position(shift: Session) -> None:
    spot, free = held(shift), place(shift, "ET-2")
    options = client().get(f"{BASE}/options").json()
    assert [(row["number"], row["holder"]) for row in options["occupied"]] == [("ET-1", "Udo Alt")]
    # Ohne letzten Tag bleibt eine besetzte Stelle tabu, mit ihm eine freie
    entry = succession(shift, spot.id, account=False)
    again = {"first_name": "Eva", "last_name": "Neu", "first_day": day(40)}
    base = {**again, "template_id": 1, "position_id": spot.id}
    template = client().get(f"{BASE}/options").json()
    assert template["occupied"] == []
    base["template_id"] = template["templates"][0]["id"]
    who = client()

    def refused(**extra: Any) -> int:
        response = who.post(BASE, json={**base, **extra}, headers=HEADERS)
        return int(response.status_code)

    assert refused(leave_on=day(50)) == 409
    assert refused(leave_on=day(50), position_id=free.id) == 409
    assert refused(leave_on=day(5000)) == 422
    new = {"name": "Neu", "department_id": None}
    assert refused(leave_on=day(50), position_id=None, new_position=new) == 422
    # Name und letzter Tag lassen sich ändern, die Stelle nicht
    change = {**again, "position_id": spot.id, "leave_on": day(70)}
    url = f"{BASE}/{entry['id']}"
    changed = who.put(url, json=change, headers=HEADERS)
    assert changed.status_code == 200, changed.text
    assert task(changed.json(), "wechsel")["due"] == day(70)
    moved = who.put(url, json={**change, "position_id": free.id}, headers=HEADERS)
    assert moved.status_code == 409
    # Absagen lässt die bisherige Person, wo sie ist
    assert post(who, f"{entry['id']}/cancel").status_code == 200
    shift.refresh(spot)
    assert spot.person_oid == OLD and running(shift) == []


def test_changed_by_hand_is_recognised(shift: Session) -> None:
    spot = held(shift)
    new_device = device(shift, "Notebook neu")
    entry = succession(shift, spot.id)
    hand_out(spot.id, new_device.id)
    body = {"name": spot.name, "person": {"oid": OID, "name": "Ina Beispiel", "upn": ""}}
    changed = client().put(f"{INVENTORY}/positions/{spot.id}", json=body, headers=HEADERS)
    assert changed.status_code == 200, changed.text
    recognise_all(shift)
    shown = client().get(f"{BASE}/{entry['id']}").json()
    assert shown["succession"]["taken_over"] and task(shown, "wechsel")["done_by"] == ""
    shift.refresh(new_device)
    assert new_device.owner_oid is None


def test_wrong_account_and_open_issue(shift: Session) -> None:
    spot = held(shift)
    new_device = device(shift, "Notebook neu")
    entry = succession(shift, spot.id)
    issue = {
        "person_oid": OID,
        "position_id": spot.id,
        "reason": "neu",
        "items": [{"hardware_id": new_device.id}],
        "confirm_method": "unterschrift",
    }
    created = client().post(f"{INVENTORY}/issues", json=issue, headers=HEADERS)
    assert created.status_code == 200, created.text
    # Sonst ginge die laufende Ausgabe an die bisherige Person über
    for act in ("cancel", "account/undo"):
        refused = post(client(), f"{entry['id']}/{act}")
        assert refused.status_code == 409 and "läuft die Ausgabe" in refused.text
    client().post(f"{INVENTORY}/issues/{created.json()['id']}/cancel", headers=HEADERS)
    hand_out(spot.id, new_device.id)
    assert "schon Geräte" in post(client(), f"{entry['id']}/account/undo").text
    shift.refresh(new_device)
    new_device.position_id = None
    shift.commit()
    shift.refresh(new_device)
    assert new_device.owner_oid is None
    undone = post(client(), f"{entry['id']}/account/undo")
    assert undone.status_code == 200 and task(undone.json(), "wechsel")["waiting"]
    shift.refresh(spot)
    assert spot.person_oid == OLD


def test_two_licences_during_the_handover(shift: Session) -> None:
    spot = held(shift)
    pack = package(shift, "ET-Paket", spot.id)
    pack.fetched_at, pack.members = now_utc(), 2
    shift.add(TenantLicense(sku_id="et-sku", part_number="ET", total=1, consumed=0))
    for oid in (OLD, OID):
        name = "Udo Alt" if oid == OLD else "Ina Beispiel"
        shift.add(LicGroupMember(package_id=pack.id, oid=oid, name=name, upn="", enabled=True))
    shift.add(LicAccount(oid=OID, name="Ina Beispiel", upn="ina@example.com", enabled=True))
    shift.commit()
    assert "et-sku" not in shortages(shift)
    succession(shift, spot.id)
    shift.expire_all()
    assert shared_positions(shift) == {spot.id}
    assert "2 geplant" in shortages(shift)["et-sku"]
    use = client().get("/api/licensing/packages").json()
    row = next(item for item in use if item["id"] == pack.id)["use"]
    assert (row["positions"], row["handovers"]) == (2, 1)
    licenses = client().get("/api/licensing/overview").json()["licenses"]
    [split] = [item["planned_split"] for item in licenses if item["sku_id"] == "et-sku"]
    assert (split["positions"], split["handovers"]) == (2, 1)
    # Die neue Person ist geplant: weder „ohne Stelle“ noch „ungeplant“
    assert OID in placed_oids(shift)
    assert [item.kind for item in compute(shift) if item.person_oid == OID] == []
