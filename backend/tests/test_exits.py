"""Austritt: ein Vorgang je Person über alle Bereiche, jeder erledigt seinen Teil."""

from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from tests.inventory_rooms import room_for_tests
from tests.test_auth import make_settings
from tests.test_inventory_entra import FakeEntra, person, sync
from tests.test_inventory_ninja import device as ninja_device
from tests.test_m365_api import ORIGIN, client_for
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.entra_sync import run_entra_sync
from werkbank.modules.inventory.issues import found_again
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryEvent,
    InventoryExit,
    InventoryHardware,
    InventoryKind,
    InventoryLoan,
    InventoryLoanItem,
    InventoryPersonState,
    InventoryPosition,
    InventoryReturn,
    InventoryReturnItem,
)
from werkbank.modules.inventory.ninja import NinjaDevice
from werkbank.modules.inventory.notifications import inventory_notifications
from werkbank.modules.inventory.sync import apply_devices
from werkbank.modules.licensing.accounts import without_position
from werkbank.modules.licensing.deviations import compute
from werkbank.modules.licensing.models import (
    LicAccount,
    LicAccountKind,
    LicGroupMember,
    LicPackage,
    LicPosition,
    LicQuota,
    LicQuotaMember,
)
from werkbank.modules.software.models import (
    Software,
    SoftwarePersonChange,
    SoftwareQuota,
    SoftwareUser,
)

pytestmark = pytest.mark.db

HEADERS = {"Origin": ORIGIN}
BASE = "/api/inventory/exits"
OID = "aaaaaaaa-2222-3333-4444-555555555555"
NEXT = "bbbbbbbb-2222-3333-4444-555555555555"
GROUP = "eeeeeeee-0000-0000-0000-00000000ee01"
EVERYTHING = ["Bestand.Editor", "Lizenzen.Verwaltung", "Software.Manager"]
GONE = person(OID, "Pia Beispiel", "pia@example.com", enabled=False)


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        db_session.rollback()
        for table in (InventoryExit, InventoryPersonState, InventoryReturn, LicAccount):
            db_session.execute(delete(table))
        kinds = select(InventoryKind.id).where(InventoryKind.name == "AT-Art")
        db_session.execute(delete(InventoryHardware).where(InventoryHardware.kind_id.in_(kinds)))
        db_session.execute(delete(InventoryKind).where(InventoryKind.name == "AT-Art"))
        db_session.execute(delete(InventoryPosition))
        db_session.execute(delete(LicQuota).where(LicQuota.name.like("AT-%")))
        db_session.execute(
            delete(InventoryDepartment).where(InventoryDepartment.name == "AT-Abteilung")
        )
        db_session.execute(delete(LicPackage).where(LicPackage.group_oid == GROUP))
        db_session.execute(delete(LicAccountKind).where(LicAccountKind.name == "AT-Dienst"))
        db_session.execute(delete(Software).where(Software.name.like("AT-%")))
        db_session.commit()

    clean()
    yield db_session
    clean()


def place(db: Session, number: str = "AT-1", oid: str = OID, devices: int = 1) -> InventoryPosition:
    kind = db.scalar(select(InventoryKind).where(InventoryKind.name == "AT-Art"))
    if kind is None:
        kind = InventoryKind(name="AT-Art")
        db.add(kind)
    row = InventoryPosition(
        number=number, name="Technik", person_oid=oid, person_name="Pia Beispiel"
    )
    db.add(row)
    db.flush()
    db.add_all(
        InventoryHardware(name=f"{number} Gerät {i}", kind_id=kind.id, position_id=row.id)
        for i in range(devices)
    )
    db.commit()
    return row


def licensed(db: Session) -> LicPackage:
    pack = LicPackage(
        name="AT-Paket",
        kind="basis",
        group_oid=GROUP,
        group_name="LIC-AT",
        fetched_at=now_utc(),
        members=1,
    )
    db.add(pack)
    db.flush()
    db.add(LicGroupMember(package_id=pack.id, oid=OID, name="Pia Beispiel", enabled=False))
    db.commit()
    return pack


def in_quota(db: Session, oid: str = OID, name: str = "AT-Aushilfen") -> LicQuota:
    department = db.scalar(
        select(InventoryDepartment).where(InventoryDepartment.name == "AT-Abteilung")
    )
    if department is None:
        department = InventoryDepartment(name="AT-Abteilung")
        db.add(department)
        db.flush()
    quota = LicQuota(name=name, amount=5, department_id=department.id)
    db.add(quota)
    db.flush()
    db.add(LicQuotaMember(quota_id=quota.id, person_oid=oid, person_name="Pia Beispiel"))
    db.commit()
    return quota


def in_software(db: Session, name: str = "AT-Planung", leader: str = "hand") -> SoftwareQuota:
    row = Software(name=name)
    db.add(row)
    db.flush()
    quota = SoftwareQuota(software_id=row.id, name="Standard", leader=leader)
    db.add(quota)
    db.flush()
    db.add(SoftwareUser(quota_id=quota.id, oid=OID, name="Pia Beispiel", entra_state="deaktiviert"))
    db.commit()
    return quota


def leave(db: Session) -> FakeEntra:
    entra = FakeEntra()
    entra.people[OID] = GONE
    sync(db, entra)
    return entra


def the_exit(db: Session) -> InventoryExit:
    db.expire_all()
    return db.scalars(select(InventoryExit).where(InventoryExit.over.is_(False))).one()


def parts(body: dict[str, Any]) -> dict[str, bool]:
    return {part["kind"]: part["done"] for part in body["parts"]}


def post(client: TestClient, row: InventoryExit, path: str, **body: Any) -> Any:
    return client.post(f"{BASE}/{row.id}/{path}", json=body, headers=HEADERS)


def finish_return(client: TestClient, db: Session, state: str) -> None:
    number = db.scalars(select(InventoryReturn.id).where(InventoryReturn.state == "offen")).one()
    url = f"/api/inventory/returns/{number}"
    for entry in client.get(url).json()["entries"]:
        done = client.put(f"{url}/items/{entry['id']}", json={"state": state}, headers=HEADERS)
        assert done.status_code == 200, done.text
    assert client.post(f"{url}/complete", headers=HEADERS).status_code == 200


def test_every_area_does_its_part(db: Session) -> None:
    spot = place(db)
    pack = licensed(db)
    quota = in_quota(db)
    listed = in_software(db)
    leave(db)
    row = the_exit(db)
    client = client_for(EVERYTHING, "austritt-alle")
    body = client.get(f"{BASE}/{row.id}").json()
    assert parts(body) == dict.fromkeys(
        ["stelle", "geraete", "lizenz", "kontingent", "software"], False
    )
    assert body["positions"][0]["number"] == "AT-1" and body["packages"] == ["AT-Paket"]
    assert [entry["name"] for entry in body["returns"][0]["entries"]] == ["AT-1 Gerät 0"]

    free = post(client, row, "position/free", position_id=spot.id)
    assert free.status_code == 200, free.text
    assert parts(free.json())["stelle"] is True
    db.expire_all()
    assert spot.person_oid is None
    assert (
        db.scalars(select(InventoryEvent.text).where(InventoryEvent.position_id == spot.id)).all()[
            -1
        ]
        == "Austritt: Besetzung: Pia Beispiel → unbesetzt"
    )
    # Das Gerät hängt bis zum Abschluss der Rückgabe noch an der Stelle
    finish_return(client, db, "zurueck")
    assert parts(post(client, row, "quotas/remove").json())["kontingent"] is True
    assert db.scalar(select(LicQuotaMember.id).where(LicQuotaMember.quota_id == quota.id)) is None
    body = post(client, row, "software/remove").json()
    assert parts(body)["software"] is True and body["state"] == "offen"
    change = db.scalars(
        select(SoftwarePersonChange).where(SoftwarePersonChange.quota_id == listed.id)
    ).one()
    assert (change.kind, change.detail) == ("abgang", "Austritt")

    # Die Lizenz hakt der Abgleich ab, danach ist der Austritt fertig
    db.execute(delete(LicGroupMember).where(LicGroupMember.package_id == pack.id))
    db.commit()
    body = client.get(f"{BASE}/{row.id}").json()
    assert body["state"] == "abgeschlossen" and body["mine"] is False
    assert the_exit(db).state == "offen"
    leave(db)
    row = the_exit(db)
    assert row.state == "abgeschlossen" and row.closed_at is not None
    who = {part.kind: part.done_by for part in row.parts}
    assert who["lizenz"] == "" and who["stelle"] == who["software"] != ""
    texts = db.scalars(
        select(AuditLog.details).where(AuditLog.action.like("bestand.austritt%"))
    ).all()
    assert texts and "Pia" not in str(texts)


def test_single_messages_are_quiet_while_open(db: Session) -> None:
    spot = place(db, devices=0)
    pack = licensed(db)
    lic = db.scalars(select(LicPosition).where(LicPosition.inventory_position_id == spot.id)).one()
    db.add(LicAccount(oid=OID, name="Pia Beispiel", enabled=False))
    db.commit()
    assert {item.kind for item in compute(db)} >= {"deaktiviert", "ohne_plan"}
    leave(db)
    row = the_exit(db)
    client = client_for(EVERYTHING, "austritt-alle")
    assert [item for item in compute(db, include_accepted=True) if item.person_oid == OID] == []
    # Auch ohne Stelle kein „Konto ohne Stelle“, solange der Austritt läuft
    post(client, row, "position/free", position_id=lic.inventory_position_id)
    assert without_position(db) == [] and compute(db) == []
    post(client, row, "none", reason="Kommt zurück")
    db.expire_all()
    assert [item.oid for item in without_position(db)] == [OID]
    assert {item.kind for item in compute(db)} == set()
    assert pack.id


def test_missing_device_stays_missing(db: Session) -> None:
    spot = place(db)
    entra = leave(db)
    row = the_exit(db)
    client = client_for(["Bestand.Editor"], "austritt-bestand")
    finish_return(client, db, "fehlt")
    sync(db, entra)
    body = client.get(f"{BASE}/{row.id}").json()
    assert parts(body) == {"stelle": False, "geraete": True}
    assert body["returns"][0]["entries"][0]["state"] == "fehlt"
    # Frei machen geht ohne Frage nach dem fehlenden Gerät; es hängt danach an keiner Stelle
    body = post(client, row, "position/free", position_id=spot.id).json()
    assert body["state"] == "abgeschlossen"
    device = db.scalars(
        select(InventoryHardware).where(InventoryHardware.name == "AT-1 Gerät 0")
    ).one()
    db.refresh(device)
    assert device.position_id is None
    sync(db, entra)
    assert db.scalar(select(func.count()).select_from(InventoryReturn)) == 1


def reported(contact: datetime | None) -> NinjaDevice:
    return ninja_device(7001, "AT-NB", "SN-AT-1", last_contact=contact)


@pytest.mark.parametrize("freed", [True, False])
def test_missing_device_shows_up_again(db: Session, freed: bool) -> None:
    """Fehlte bei der Rückgabe, meldet sich später in NinjaOne: neue Rückgabe, genau eine."""
    spot = place(db)
    device = db.scalars(
        select(InventoryHardware).where(InventoryHardware.name == "AT-1 Gerät 0")
    ).one()
    device.serial = "SN-AT-1"
    db.commit()
    now = now_utc()

    def ninja(contact: datetime | None, at: datetime) -> int:
        result = apply_devices(db, [reported(contact)], at)
        db.commit()
        return result.returns

    assert ninja(now - timedelta(days=3), now) == 0
    entra = leave(db)
    row = the_exit(db)
    client = client_for(["Bestand.Editor"], "austritt-bestand")
    finish_return(client, db, "fehlt")
    if freed:
        post(client, row, "position/free", position_id=spot.id)
        assert the_exit(db).state == "abgeschlossen"

    # Weiter still, nur kurz weg, ohne Zeitangabe oder in der Zukunft: nichts Neues
    assert ninja(now - timedelta(days=3), now) == 0 and ninja(now, now) == 0
    assert ninja(None, now) == 0 and ninja(now + timedelta(days=90), now) == 0
    returns = select(func.count()).select_from(InventoryReturn)
    assert db.scalar(returns) == 1

    later = now + timedelta(days=20)
    assert ninja(later, later) == 1
    sync(db, entra)
    sync(db, entra)
    assert db.scalar(returns) == 2
    assert the_exit(db).state == "offen"
    body = client.get(f"{BASE}/{row.id}").json()
    assert parts(body)["geraete"] is False
    texts = db.scalars(
        select(InventoryEvent.text).where(InventoryEvent.hardware_id == device.id)
    ).all()
    assert any("Wieder aufgetaucht" in text for text in texts)

    # Wieder „fehlt“, obwohl es sich täglich meldet: keine dritte Rückgabe
    finish_return(client, db, "fehlt")
    assert ninja(later + timedelta(days=1), later + timedelta(days=1)) == 0
    sync(db, entra)
    assert db.scalar(returns) == 2


def test_found_device_of_others_is_left_alone(db: Session) -> None:
    """Hat es inzwischen jemand anders oder ist die Person wieder da, entsteht nichts."""
    spot = place(db)
    device = db.scalars(
        select(InventoryHardware).where(InventoryHardware.name == "AT-1 Gerät 0")
    ).one()
    entra = leave(db)
    row = the_exit(db)
    client = client_for(["Bestand.Editor"], "austritt-bestand")
    finish_return(client, db, "fehlt")
    post(client, row, "position/free", position_id=spot.id)
    soon = now_utc() + timedelta(minutes=1)
    other = place(db, "AT-2", oid=NEXT, devices=0)
    db.refresh(device)
    device.position_id = other.id
    db.commit()
    assert found_again(db, device.id, soon) is None
    device.position_id = None
    device.status = "ausgemustert"
    db.commit()
    assert found_again(db, device.id, soon) is None
    device.status = "aktiv"
    db.commit()
    # Kontakt vor der Rückgabe oder unbekannt
    assert found_again(db, device.id, now_utc() - timedelta(days=60)) is None
    assert found_again(db, device.id, None) is None
    # Danach verliehen und zurück: Der Verbleib ist bekannt
    today = soon.date()
    loan = InventoryLoan(
        number="AT-VL",
        person_oid=NEXT,
        person_name="Nils Nachfolge",
        issued_on=today,
        due_on=today,
        returned_on=today,
    )
    db.add(loan)
    db.flush()
    db.add(InventoryLoanItem(loan_id=loan.id, hardware_id=device.id, returned_on=today))
    db.commit()
    assert found_again(db, device.id, soon) is None
    db.delete(loan)
    db.commit()

    # Konto wieder aktiv, der Abgleich hat es noch nicht gesehen: Die Rückgabe entfällt danach
    assert found_again(db, device.id, soon) is not None
    db.commit()
    entra.people[OID] = person(OID, "Pia Beispiel", "pia@example.com")
    sync(db, entra)
    states = db.scalars(select(InventoryReturn.state).order_by(InventoryReturn.id)).all()
    assert states == ["abgeschlossen", "entfallen"]
    assert found_again(db, device.id, soon) is None
    db.commit()


def test_missing_device_leaves_its_room(db: Session) -> None:
    """Wo ein fehlendes Gerät ist, weiß niemand; liegt es später im Lager, ist es nicht vermisst."""
    place(db)
    device = db.scalars(
        select(InventoryHardware).where(InventoryHardware.name == "AT-1 Gerät 0")
    ).one()
    leave(db)
    client = client_for(["Bestand.Editor"], "austritt-bestand")
    device.room_id = room_for_tests(db)
    db.commit()
    finish_return(client, db, "fehlt")
    db.refresh(device)
    assert device.room_id is None
    device.room_id = room_for_tests(db)
    db.commit()
    assert found_again(db, device.id, now_utc()) is not None  # hängt noch an der Stelle
    db.commit()


def test_position_can_stay_for_now(db: Session) -> None:
    first, second = place(db, devices=0), place(db, "AT-2", devices=0)
    department = InventoryDepartment(name="AT-Abteilung", color="blau", short="AT")
    db.add(department)
    db.flush()
    first.department_id = department.id
    db.commit()
    entra = leave(db)
    row = the_exit(db)
    client = client_for(["Lizenzen.Verwaltung"], "austritt-lizenz")
    body = post(client, row, "position/keep", position_id=first.id).json()
    assert parts(body) == {"stelle": False}
    assert [item["kept"] for item in body["positions"]] == [True, False]
    # Mit Farbe und Kürzel, ohne Abteilung leer
    ref, empty = (item["department_ref"] for item in body["positions"])
    assert (ref["name"], ref["color"], ref["short"]) == ("AT-Abteilung", "blau", "AT")
    assert empty is None
    body = post(client, row, "position/keep", position_id=second.id).json()
    assert body["state"] == "abgeschlossen"
    sync(db, entra)
    assert the_exit(db).state == "abgeschlossen"
    # Kommt ein Gerät dazu, geht er von selbst wieder auf
    kind = db.scalars(select(InventoryKind.id).where(InventoryKind.name == "AT-Art")).one()
    db.add(InventoryHardware(name="AT-Nachzügler", kind_id=kind, position_id=first.id))
    db.commit()
    sync(db, entra)
    row = the_exit(db)
    assert row.state == "offen" and row.closed_at is None


def test_no_exit_with_reason(db: Session) -> None:
    spot = place(db)
    entra = leave(db)
    row = the_exit(db)
    client = client_for(["Bestand.Editor"], "austritt-bestand")
    assert post(client, row, "none", reason="").status_code == 422
    assert post(client, row, "none", reason="Zeile\nzwei").status_code == 422
    body = post(client, row, "none", reason="Kommt zurück").json()
    assert (body["state"], body["note"], body["mine"]) == ("kein_austritt", "Kommt zurück", False)
    # Die Rückgabe entfällt, und der nächste Abgleich legt keine neue an
    sync(db, entra)
    db.expire_all()
    assert db.scalars(select(InventoryReturn.state)).all() == ["entfallen"]
    assert post(client, row, "position/free", position_id=spot.id).status_code == 409
    assert post(client, row, "none", reason="Nochmal").status_code == 409

    body = client.post(f"{BASE}/{row.id}/reopen", headers=HEADERS).json()
    assert body["state"] == "offen" and body["note"] == ""
    assert client.post(f"{BASE}/{row.id}/reopen", headers=HEADERS).status_code == 409
    states = select(InventoryReturn.state).order_by(InventoryReturn.id)
    assert db.scalars(states).all() == ["entfallen", "offen"]

    # Der Grund galt dem deaktivierten Konto; wird es gelöscht, ist es doch ein Austritt
    post(client, row, "none", reason="Kommt zurück")
    del entra.people[OID]
    sync(db, entra)
    row = the_exit(db)
    assert (row.state, row.reason, row.note) == ("offen", "geloescht", "")


def test_started_return_survives(db: Session) -> None:
    place(db, devices=2)
    entra = leave(db)
    row = the_exit(db)
    client = client_for(["Bestand.Editor"], "austritt-bestand")
    item = db.scalars(select(InventoryReturnItem).order_by(InventoryReturnItem.id)).first()
    assert item is not None
    url = f"/api/inventory/returns/{item.return_id}/items/{item.id}"
    assert client.put(url, json={"state": "zurueck"}, headers=HEADERS).status_code == 200
    entra.people[OID] = person(OID, "Pia Beispiel", "pia@example.com")
    sync(db, entra)
    db.expire_all()
    assert (row.state, row.over) == ("wieder_aktiv", True)
    assert db.scalars(select(InventoryReturn.state)).all() == ["offen"]
    assert post(client, row, "none", reason="Zu spät").status_code == 409


def test_people_outside_the_staff_plan(db: Session) -> None:
    """Kontingent und Nutzerliste: Der eigene Abgleich fällt auf, Entra bestätigt es."""
    in_quota(db)
    listed = in_software(db)
    entra = FakeEntra()
    # Entra kennt das Konto als aktiv: kein Austritt
    assert sync(db, entra)[1] == 0
    entra.people[OID] = GONE
    assert sync(db, entra)[1] == 1
    assert parts(client_for(EVERYTHING, "austritt-alle").get(BASE).json()["exits"][0]) == {
        "kontingent": False,
        "software": False,
    }
    # Folgt die Liste der Gruppe, ändert sie nur Entra
    listed.leader = "gruppe"
    db.commit()
    client = client_for(["Software.Manager"], "austritt-software")
    row = the_exit(db)
    assert parts(post(client, row, "software/remove").json())["software"] is False
    assert client.get(f"{BASE}/{row.id}").json()["software"][0]["follows"] is True


def test_only_a_license_or_a_service_account_is_no_exit(db: Session) -> None:
    licensed(db)
    kind = LicAccountKind(name="AT-Dienst")
    db.add(kind)
    db.flush()
    db.add(LicAccount(oid=OID, name="Dienst", enabled=False, kind_id=kind.id))
    in_software(db)
    leave(db)
    assert db.scalars(select(InventoryExit)).all() == []


def test_rights_and_details(db: Session) -> None:
    spot = place(db)
    licensed(db)
    in_software(db)
    leave(db)
    row = the_exit(db)
    url = f"{BASE}/{row.id}"
    steps: dict[str, dict[str, Any]] = {
        "position/free": {"position_id": spot.id},
        "position/keep": {"position_id": spot.id},
        "quotas/remove": {},
        "software/remove": {},
        "none": {"reason": "Kommt zurück"},
        "reopen": {},
    }
    for role in ("Bestand.Reader", "Lizenzen.Leser", "Software.Reader"):
        client = client_for([role], f"austritt-{role}")
        assert client.get(url).status_code == 200
        for step, body in steps.items():
            assert post(client, row, step, **body).status_code == 403, (role, step)
    for role in ("Tools.User", "Netz.Editor", "Werkbank.Admin", "Budget.Manager"):
        client = client_for([role], f"austritt-{role}")
        assert client.get(url).status_code == 403 and client.get(BASE).status_code == 403

    body = client_for(["Software.Reader"], "austritt-Software.Reader").get(url).json()
    assert body["positions"] == body["returns"] == body["packages"] == []
    assert [item["name"] for item in body["software"]] == ["AT-Planung"]
    assert {part["kind"] for part in body["details"] if part["visible"]} == {"software"}
    body = client_for(["Lizenzen.Leser"], "austritt-Lizenzen.Leser").get(url).json()
    assert body["returns"] == body["software"] == [] and body["packages"] == ["AT-Paket"]
    manager = client_for(["Software.Manager"], "austritt-software")
    for step in ("position/free", "position/keep", "quotas/remove", "none", "reopen"):
        assert post(manager, row, step, **steps[step]).status_code == 403
    inventory = client_for(["Bestand.Editor"], "austritt-bestand")
    for step in ("quotas/remove", "software/remove"):
        assert post(inventory, row, step).status_code == 403
    # Fremde Stelle und fremde Person
    other = place(db, "AT-9", NEXT, devices=0)
    assert post(inventory, row, "position/free", position_id=other.id).status_code == 409
    assert inventory.get(f"{BASE}/999999").status_code == 404

    # Ohne Teil im eigenen Bereich ist der Austritt nicht zu sehen
    db.execute(delete(Software).where(Software.name.like("AT-%")))
    db.execute(delete(InventoryExit))
    db.commit()
    leave(db)
    row = the_exit(db)
    assert manager.get(f"{BASE}/{row.id}").status_code == 404
    assert manager.get(BASE).json()["exits"] == []


def test_tasks_and_bell(db: Session) -> None:
    place(db, devices=0)
    leave(db)
    row = the_exit(db)
    editor = client_for(["Bestand.Editor"], "austritt-bestand")
    links = [item["link"] for item in editor.get("/api/tasks").json()["tasks"]]
    assert "/bestand/austritte" in links
    software = client_for(["Software.Manager"], "austritt-software")
    tasks = software.get("/api/tasks").json()["tasks"]
    assert "/bestand/austritte" not in [item["link"] for item in tasks]
    events = [
        event
        for event in inventory_notifications(db, make_settings(), now_utc())
        if event.kind == "bestand.austritt_neu"
    ]
    assert [event.link for event in events] == [f"/bestand/austritte?auswahl={row.id}"]
    assert "Pia" not in events[0].title


def test_closed_exits_are_forgotten_after_a_year(db: Session) -> None:
    spot = place(db, devices=0)
    entra = leave(db)
    row = the_exit(db)
    client = client_for(["Bestand.Editor"], "austritt-bestand")
    post(client, row, "position/keep", position_id=spot.id)
    db.expire_all()
    row.closed_at = now_utc() - timedelta(days=366)
    db.commit()
    # Die Stelle ist noch besetzt: Sonst entstünde sofort ein neuer Austritt
    sync(db, entra)
    assert db.get(InventoryExit, row.id) is not None
    spot.person_oid, spot.person_name = None, ""
    db.commit()
    sync(db, entra)
    assert db.scalars(select(InventoryExit)).all() == []
    assert db.get(InventoryPersonState, OID) is None


def test_parallel_steps_and_sync(db: Session) -> None:
    """Gleichzeitig frei machen, schließen und abgleichen: ein Austritt, eine Rückgabe."""
    spot = place(db, devices=2)
    entra = leave(db)
    row = the_exit(db)
    clients = [client_for(["Bestand.Editor"], f"austritt-lauf-{i}") for i in range(4)]
    with ThreadPoolExecutor(4) as pool:
        codes = list(
            pool.map(
                lambda c: post(c, row, "position/free", position_id=spot.id).status_code, clients
            )
        )
    assert sorted(codes) == [200, 409, 409, 409]
    sync(db, entra)
    assert db.scalar(select(func.count()).select_from(InventoryReturn)) == 1
    assert db.scalar(select(func.count()).select_from(InventoryExit)) == 1


def test_freed_position_keeps_the_return_open(db: Session) -> None:
    """Die Geräte sollen nicht still auf die Nachfolge übergehen, wenn es kein Austritt war."""
    spot = place(db, devices=2)
    entra = leave(db)
    row = the_exit(db)
    client = client_for(["Bestand.Editor"], "austritt-bestand")
    post(client, row, "position/free", position_id=spot.id)
    assert post(client, row, "none", reason="Kommt zurück").status_code == 200
    db.expire_all()
    assert db.scalars(select(InventoryReturn.state)).all() == ["offen"]
    body = post(client, row, "reopen").json()
    assert parts(body)["geraete"] is False
    spot.person_oid, spot.person_name = NEXT, "Nils Nachfolge"
    db.commit()
    entra.people[OID] = person(OID, "Pia Beispiel", "pia@example.com")
    sync(db, entra)
    assert db.scalars(select(InventoryReturn.state)).all() == ["offen"]


def test_reason_is_only_for_those_who_decide(db: Session) -> None:
    place(db, devices=0)
    in_software(db)
    leave(db)
    row = the_exit(db)
    editor = client_for(["Bestand.Editor"], "austritt-bestand")
    for hidden in ("\u200b", "a\u202eb"):
        assert post(editor, row, "none", reason=hidden).status_code == 422
    assert post(editor, row, "none", reason="Kommt zurück").status_code == 200
    for role in ("Software.Manager", "Bestand.Reader", "Lizenzen.Leser"):
        client = client_for([role], f"austritt-{role}")
        assert client.get(f"{BASE}/{row.id}").json()["note"] == ""
        assert client.get(BASE).json()["exits"][0]["note"] == ""


def test_software_only_exit_belongs_to_software(db: Session) -> None:
    in_software(db)
    leave(db)
    row = the_exit(db)
    event = next(
        item
        for item in inventory_notifications(db, make_settings(), now_utc())
        if item.kind == "bestand.austritt_neu"
    )
    assert event.roles == ("Software.Manager",)
    editor = client_for(["Bestand.Editor"], "austritt-bestand")
    assert post(editor, row, "none", reason="x").status_code == 404
    manager = client_for(["Software.Manager"], "austritt-software")
    assert manager.get(f"{BASE}/{row.id}").json()["can_decide"] is True
    assert post(manager, row, "none", reason="Kommt zurück").json()["note"] == "Kommt zurück"
    assert post(manager, row, "reopen").json()["state"] == "offen"


def test_no_exit_is_forgotten_after_a_year(db: Session) -> None:
    spot = place(db, devices=0)
    entra = leave(db)
    row = the_exit(db)
    post(client_for(["Bestand.Editor"], "austritt-bestand"), row, "none", reason="Kommt zurück")
    db.expire_all()
    spot.person_oid, spot.person_name = None, ""
    row.closed_at = now_utc() - timedelta(days=366)
    db.commit()
    sync(db, entra)
    assert db.scalars(select(InventoryExit)).all() == []
    assert db.get(InventoryPersonState, OID) is None


def test_finished_exit_with_a_new_license_still_closes(db: Session) -> None:
    spot = place(db, devices=0)
    entra = leave(db)
    row = the_exit(db)
    client = client_for(EVERYTHING, "austritt-alle")
    assert (
        post(client, row, "position/free", position_id=spot.id).json()["state"] == "abgeschlossen"
    )
    licensed(db)
    assert client.get(f"{BASE}/{row.id}").json()["state"] == "offen"
    entra.people[OID] = person(OID, "Pia Beispiel", "pia@example.com")
    sync(db, entra)
    assert client.get(f"{BASE}/{row.id}").json()["state"] == "abgeschlossen"
    db.expire_all()
    assert row.over is True


def test_deleted_account_reopens_a_kept_position(db: Session) -> None:
    spot = place(db, devices=0)
    entra = leave(db)
    row = the_exit(db)
    client = client_for(["Bestand.Editor"], "austritt-bestand")
    assert (
        post(client, row, "position/keep", position_id=spot.id).json()["state"] == "abgeschlossen"
    )
    del entra.people[OID]
    sync(db, entra)
    assert client.get(f"{BASE}/{row.id}").json()["state"] == "offen"


def test_sync_reads_positions_after_asking_entra(db: Session) -> None:
    """Während Entra antwortet, wechselt die Stelle zu einer Person, die ebenfalls geht."""
    spot = place(db, devices=0)
    other = place(db, "AT-2", NEXT, devices=0)
    entra = FakeEntra()
    entra.people[OID] = person(OID, "Pia Neu", "pia.neu@example.com")
    entra.people[NEXT] = person(NEXT, "Nils Nachfolge", "nils@example.com", enabled=False)
    engine = db.get_bind()

    def slow(oid: str) -> Any:
        with Session(engine) as own:
            row = own.get(InventoryPosition, spot.id)
            assert row is not None
            row.person_oid, row.person_name = NEXT, "Nils Nachfolge"
            own.commit()
        return entra(oid)

    run_entra_sync(db, slow)
    db.expire_all()
    assert (spot.person_oid, spot.person_name) == (NEXT, "Nils Nachfolge")
    assert the_exit(db).person_oid == NEXT
    assert other.person_oid == NEXT
