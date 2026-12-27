"""Nachfolge: Was sonst still die falsche Person träfe (Funde der unabhängigen Prüfung)."""

import threading
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_entries import (  # noqa: F401
    BASE,
    HEADERS,
    OID,
    PEOPLE,
    client,
    create,
    db,
    person,
    place,
    post,
    task,
)
from tests.test_entry_links import links  # noqa: F401
from tests.test_successions import (  # noqa: F401
    INVENTORY,
    OLD,
    THERE,
    day,
    device,
    hand_out,
    held,
    prepare,
    returned,
    shift,
    succession,
)
from werkbank.modules.inventory.entra_sync import run_entra_sync
from werkbank.modules.inventory.entry_links import recognise_all
from werkbank.modules.inventory.models import (
    InventoryEntry,
    InventoryEntryTask,
    InventoryPosition,
    InventoryPositionReview,
    InventoryRetireReason,
)
from werkbank.modules.inventory.people import Person, get_person_lookup
from werkbank.modules.inventory.successions import owners, running, shared_positions
from werkbank.modules.tickets.inventory_link import reporter_inventory

pytestmark = pytest.mark.db

THIRD = "cccccccc-2222-3333-4444-555555555555"


@pytest.fixture(autouse=True)
def people() -> Iterator[None]:
    before = dict(PEOPLE)
    PEOPLE.update(
        {
            OLD: person(OLD, "Udo Alt"),
            THIRD: person(THIRD, "Toni Dritt"),
            OID: person(OID, "Ina Beispiel"),
        }
    )
    yield
    PEOPLE.clear()
    PEOPLE.update(before)


def put_person(spot: InventoryPosition, oid: str, name: str) -> int:
    """Personenwechsel von Hand auf der Seite der Stelle."""
    body = {"name": spot.name, "person": {"oid": oid, "name": name, "upn": ""}}
    url = f"{INVENTORY}/positions/{spot.id}"
    return int(client().put(url, json=body, headers=HEADERS).status_code)


def sign(who: TestClient, url: str) -> Any:
    return who.post(f"{url}/handover", json={"signed_name": "Ina Beispiel"}, headers=HEADERS)


def test_no_handover_to_someone_no_longer_there(shift: Session) -> None:  # noqa: F811
    spot = held(shift)
    item = device(shift, "Notebook neu")
    succession(shift, spot.id)
    url = prepare(spot.id, item.id)
    # Von Hand eingetragen (gilt als übergeben) und wieder zurück
    assert put_person(spot, OID, "Ina Beispiel") == 200
    recognise_all(shift)
    assert put_person(spot, OLD, "Udo Alt") == 200
    refused = sign(client(), url)
    assert refused.status_code == 409 and "steht nicht mehr" in refused.text
    shift.refresh(item)
    assert item.position_id is None


def test_cancelled_while_the_issue_asks_entra(shift: Session) -> None:  # noqa: F811
    spot = held(shift)
    item = device(shift, "Notebook neu")
    entry = succession(shift, spot.id)
    who = client()

    def cancelled_meanwhile() -> Any:
        def look(oid: str) -> Person | None:
            assert post(client(), f"{entry['id']}/cancel").status_code == 200
            return PEOPLE.get(oid)

        return look

    who.app.dependency_overrides[get_person_lookup] = cancelled_meanwhile  # type: ignore[attr-defined]
    body = {
        "person_oid": OID,
        "position_id": spot.id,
        "reason": "neu",
        "items": [{"hardware_id": item.id}],
        "confirm_method": "unterschrift",
    }
    refused = who.post(f"{INVENTORY}/issues", json=body, headers=HEADERS)
    assert refused.status_code == 422 and "nicht eingetragen" in refused.text


def test_handover_and_takeover_wait_for_each_other(
    shift: Session,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from werkbank.modules.inventory import issues

    spot = held(shift)
    item = device(shift, "Notebook neu")
    entry = succession(shift, spot.id)
    url = prepare(spot.id, item.id)
    inside, go_on, rules = threading.Event(), threading.Event(), issues._rules_for

    def slow(*args: Any) -> str:
        inside.set()
        go_on.wait(10)
        return rules(*args)

    monkeypatch.setattr(issues, "_rules_for", slow)
    codes: dict[str, int] = {}
    first, second = client(), client()

    def run_first() -> None:
        codes["ausgabe"] = sign(first, url).status_code

    def run_second() -> None:
        codes["wechsel"] = post(second, f"{entry['id']}/takeover", THERE).status_code

    one, two = threading.Thread(target=run_first), threading.Thread(target=run_second)
    one.start()
    assert inside.wait(10)
    two.start()
    two.join(1)
    go_on.set()
    one.join()
    two.join()
    assert codes == {"ausgabe": 200, "wechsel": 200}
    shift.refresh(item)
    assert (item.position_id, item.owner_oid) == (spot.id, None)


def test_account_of_the_old_person_is_refused(shift: Session) -> None:  # noqa: F811
    spot = held(shift)
    entry = succession(shift, spot.id, account=False)
    refused = post(client(), f"{entry['id']}/account", {"oid": OLD})
    assert refused.status_code == 409 and "bisherigen Person" in refused.text


def test_wrong_account_after_the_takeover(shift: Session) -> None:  # noqa: F811
    """Übergeben ist übergeben: Danach ist es ein gewöhnlicher Eintritt an dieser Stelle."""
    spot = held(shift)
    entry = succession(shift, spot.id)
    assert post(client(), f"{entry['id']}/takeover", THERE).status_code == 200
    undone = post(client(), f"{entry['id']}/account/undo")
    assert undone.status_code == 200, undone.text
    assert undone.json()["succession"] is None
    assert "wechsel" not in [row["kind"] for row in undone.json()["tasks"]]
    shift.expire_all()
    assert running(shift) == [] and shared_positions(shift) == set()
    assert post(client(), f"{entry['id']}/account", {"oid": THIRD}).status_code == 200
    shift.refresh(spot)
    assert (spot.person_oid, spot.person_text) == (THIRD, "")


def test_no_takeover_by_a_disabled_account(shift: Session) -> None:  # noqa: F811
    spot = held(shift)
    entry = succession(shift, spot.id)
    PEOPLE[OID] = person(OID, "Ina Beispiel", enabled=False)
    run_entra_sync(shift, PEOPLE.get)
    assert client().get(f"{BASE}/{entry['id']}").json()["account_inactive"]
    refused = post(client(), f"{entry['id']}/takeover", THERE)
    assert refused.status_code == 409 and "deaktiviert" in refused.text


def test_name_without_account_must_still_be_there(shift: Session) -> None:  # noqa: F811
    spot = place(shift, "ET-1", person_text="Udo Alt")
    entry = succession(shift, spot.id)
    spot.person_text = "Toni Dritt"
    shift.commit()
    path = f"{entry['id']}/takeover"
    stale = post(client(), path, {"person_oid": None, "holder": "Udo Alt"})
    assert stale.status_code == 409 and "anders besetzt" in stale.text
    assert post(client(), path, {"person_oid": None, "holder": "Toni Dritt"}).status_code == 200


def test_same_name_as_at_the_position(shift: Session) -> None:  # noqa: F811
    """Sonst leerte das Absagen die Stelle der bisherigen Person."""
    spot = place(shift, "ET-1", person_text="Udo Alt")
    entry = succession(shift, spot.id, account=False)
    body = {"first_name": "Udo", "last_name": "Alt", "first_day": day(40), "position_id": spot.id}
    renamed = client().put(f"{BASE}/{entry['id']}", json=body, headers=HEADERS)
    assert renamed.status_code == 409 and "schon dieser Name" in renamed.text
    assert post(client(), f"{entry['id']}/cancel").status_code == 200
    shift.refresh(spot)
    assert spot.person_text == "Udo Alt"


def test_retired_device_belongs_to_nobody(shift: Session) -> None:  # noqa: F811
    spot = held(shift)
    item = device(shift, "Notebook neu")
    entry = succession(shift, spot.id)
    hand_out(spot.id, item.id)
    reason = shift.scalar(select(InventoryRetireReason.id).limit(1))
    assert reason is not None
    body = {
        "retired_on": day(0),
        "reason_id": reason,
        "whereabouts": "entsorgt",
        "wiped": True,
    }
    done = client().post(f"{INVENTORY}/hardware/{item.id}/retire", json=body, headers=HEADERS)
    assert done.status_code == 200, done.text
    shift.expire_all()
    assert OID not in owners(shift)
    assert post(client(), f"{entry['id']}/account/undo").status_code == 200


def test_last_day_only_for_those_who_see_the_position(shift: Session) -> None:  # noqa: F811
    spot = held(shift)
    entry = succession(shift, spot.id, account=False)
    shift.add(
        InventoryEntryTask(
            entry_id=entry["id"], kind="eigen", title="Zugang", area="software", due_on=None
        )
    )
    shift.commit()
    body = {
        "first_name": "Ina",
        "last_name": "Beispiel",
        "first_day": day(40),
        "position_id": spot.id,
        "leave_on": day(70),
    }
    url = f"{BASE}/{entry['id']}"
    assert client().put(url, json=body, headers=HEADERS).status_code == 200

    def history(role: str) -> str:
        return str(client(role).get(url).json()["events"])

    assert "Übergabe bis" in history("Bestand.Reader")
    assert "Übergabe bis" not in history("Software.Reader")


def test_merging_keeps_the_people_apart(shift: Session) -> None:  # noqa: F811
    spot = held(shift)
    other = place(shift, "ET-2", person_oid=THIRD, person_name="Toni Dritt", person_upn="")
    succession(shift, spot.id)
    review = InventoryPositionReview(
        kind="doppelt", status="offen", position_ids=[spot.id, other.id], detail={}
    )
    shift.add(review)
    shift.commit()
    try:
        url = f"/api/stellenplan/reviews/{review.id}/zusammenfuehren"
        body = {"keep_id": other.id, "merge_id": spot.id}
        refused = client().post(url, json=body, headers=HEADERS)
        assert refused.status_code == 409 and "Nachfolge" in refused.text
    finally:
        shift.execute(delete(InventoryPositionReview))
        shift.commit()


def test_one_licence_without_common_days(shift: Session) -> None:  # noqa: F811
    spot = held(shift)
    entry = create(shift, spot.id, leave_on=day(10), first_day=day(40))
    assert [row.id for row in running(shift)] == [entry["id"]]
    assert shared_positions(shift) == set()


def test_ticket_shows_everyone_their_own_devices(shift: Session) -> None:  # noqa: F811
    spot = held(shift)
    device(shift, "Notebook alt", spot.id)
    item = device(shift, "Notebook neu")
    succession(shift, spot.id)
    hand_out(spot.id, item.id)
    upn = shift.scalars(select(InventoryEntry.person_upn)).one()

    def names(mail: str) -> list[tuple[str, list[str]]]:
        found = reporter_inventory(shift, mail).positions
        return [(row.number, [hardware.name for hardware in row.devices]) for row in found]

    assert names("udo@example.com") == [("ET-1", ["Notebook alt"])]
    assert names(upn) == [("ET-1", ["Notebook neu"])]
