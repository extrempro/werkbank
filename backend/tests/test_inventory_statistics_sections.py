"""IT-Bestand, Statistik: Auswertungen je Bereich der Seite und ihre Filter."""

from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.inventory_rooms import room_for_tests
from tests.test_m365_api import client_for
from werkbank.core.app_settings import ZABBIX_KEY, ZABBIX_OPTIONS_KEY, set_setting
from werkbank.core.models import AppSetting
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryFloor,
    InventoryHardware,
    InventoryKind,
    InventoryKit,
    InventoryKitRow,
    InventoryKitRowKind,
    InventoryLoan,
    InventoryLoanItem,
    InventoryPosition,
    InventoryRetireReason,
    InventoryRoom,
    InventorySection,
    InventoryWorkplace,
    InventoryWorkplacePosition,
)
from werkbank.modules.monitoring.zabbix.models import ZbxHost

URL = "/api/inventory/statistics"
ZABBIX_KEYS = (ZABBIX_KEY, ZABBIX_OPTIONS_KEY)


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        for table in (
            InventoryLoan,
            InventoryHardware,
            InventoryWorkplace,
            InventoryPosition,
            InventoryKit,
            ZbxHost,
        ):
            db_session.execute(delete(table))
        db_session.execute(
            delete(InventoryDepartment).where(InventoryDepartment.name.like("Statistik %"))
        )
        db_session.execute(delete(AppSetting).where(AppSetting.key.in_(ZABBIX_KEYS)))
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


def kind(db: Session, name: str) -> int:
    return db.scalars(select(InventoryKind.id).where(InventoryKind.name == name)).one()


def device(db: Session, serial: str, name: str = "Notebook", **values: Any) -> InventoryHardware:
    row = InventoryHardware(kind_id=kind(db, name), name=serial, serial=serial, **values)
    db.add(row)
    db.flush()
    return row


def load(**filters: int) -> dict[str, Any]:
    """Antwort der Statistik, die Auswertungen zusätzlich nach Schlüssel unter „charts“."""
    response = client_for(["Bestand.Reader"], "statistik-bereiche").get(URL, params=filters)
    assert response.status_code == 200, response.text
    data: dict[str, Any] = response.json()
    data["charts"] = {c["key"]: c for section in data["sections"] for c in section["charts"]}
    return data


def counts(data: dict[str, Any], chart: str) -> dict[str, int]:
    return {item["label"]: item["count"] for item in data["charts"][chart]["items"]}


def warned(data: dict[str, Any], chart: str) -> set[str]:
    return {item["label"] for item in data["charts"][chart]["items"] if item["warn"]}


def chosen(data: dict[str, Any], options: str) -> dict[str, int]:
    return {item["name"]: item["count"] for item in data[options]}


@pytest.mark.db
def test_places_positions_and_filters(db: Session) -> None:
    room = room_for_tests(db)
    site = db.scalars(
        select(InventorySection.site_id)
        .join(InventoryFloor, InventoryFloor.section_id == InventorySection.id)
        .join(InventoryRoom, InventoryRoom.floor_id == InventoryFloor.id)
        .where(InventoryRoom.id == room)
    ).one()
    north = InventoryDepartment(name="Statistik Nord")
    south = InventoryDepartment(name="Statistik Süd")
    kit = InventoryKit(name="Statistik Vorlage")
    db.add_all([north, south, kit])
    db.flush()
    row = InventoryKitRow(kit_id=kit.id, label="Monitor", count=1)
    db.add(row)
    db.flush()
    db.add(InventoryKitRowKind(row_id=row.id, kind_id=kind(db, "Monitor")))

    def position(number: str, department: int | None, person: str | None) -> InventoryPosition:
        entry = InventoryPosition(
            number=number, name=f"Stelle {number}", department_id=department, person_oid=person
        )
        db.add(entry)
        db.flush()
        return entry

    def workplace(number: str, kit_id: int | None, *users: InventoryPosition) -> InventoryWorkplace:
        entry = InventoryWorkplace(
            number=number, room_id=room, kit_id=kit_id, shared=len(users) > 1
        )
        db.add(entry)
        db.flush()
        for user in users:
            db.add(InventoryWorkplacePosition(workplace_id=entry.id, position_id=user.id))
        return entry

    direct = position("ST-1", north.id, "aaaaaaaa-0000-0000-0000-000000000001")
    at_desk = position("ST-2", south.id, None)
    empty = position("ST-3", north.id, "aaaaaaaa-0000-0000-0000-000000000003")
    position("ST-4", None, None)
    # Zwei Abteilungen teilen sich den Arbeitsplatz: Das Gerät zählt bei beiden
    complete = workplace("AP-1", kit.id, at_desk, empty)
    workplace("AP-2", kit.id, direct)
    workplace("AP-3", None)
    device(db, "S-1", position_id=direct.id)
    device(db, "S-2", "Monitor", workplace_id=complete.id)
    device(db, "S-3", room_id=room)
    device(db, "S-4", "Headset")
    db.commit()

    data = load()
    assert counts(data, "status") == {
        "An einer Stelle": 1,
        "Am Arbeitsplatz": 1,
        "Im Lager, frei": 2,
    }
    assert counts(data, "standort") == {"Testhaus": 2, "Ohne Standort": 2}
    assert counts(data, "lager") == {"Notebook": 1, "Headset": 1}
    assert counts(data, "ausstattung") == {
        "Vollständig": 1,
        "Es fehlt etwas": 1,
        "Ohne Vorlage": 1,
    }
    assert warned(data, "ausstattung") == {"Es fehlt etwas"}
    assert counts(data, "stellen") == {
        "Besetzt mit Hardware": 2,
        "Unbesetzt mit Hardware": 1,
        "Unbesetzt ohne Hardware": 1,
    }
    assert data["kpis"]["workplaces_gap"] == 1
    # Ohne Raum: weder am Gerät noch über den Arbeitsplatz
    assert counts(data, "luecken")["Ohne Raum"] == 2
    assert chosen(data, "departments") == {
        "Statistik Nord": 2,
        "Statistik Süd": 1,
        "Ohne Abteilung": 2,
    }

    in_north = load(department=north.id)
    assert in_north["kpis"]["total"] == 2 and in_north["department_id"] == north.id
    assert counts(in_north, "stellen") == {"Besetzt mit Hardware": 2}
    assert counts(in_north, "ausstattung") == {"Vollständig": 1, "Es fehlt etwas": 1}
    # Die Auswahl der Abteilungen zählt weiter alle, die der Standorte nur die gefilterten
    assert chosen(in_north, "departments") == chosen(data, "departments")
    assert chosen(in_north, "sites") == {"Testhaus": 1, "Ohne Standort": 1}
    without = load(department=0)
    assert without["kpis"]["total"] == 2
    assert counts(without, "stellen") == {"Unbesetzt ohne Hardware": 1}
    assert counts(without, "ausstattung") == {"Ohne Vorlage": 1}

    in_house = load(site=site)
    assert in_house["kpis"]["total"] == 2
    assert sum(counts(in_house, "ausstattung").values()) == 3
    assert counts(load(site=0), "ausstattung") == {}
    both = load(site=site, department=south.id)
    assert both["kpis"]["total"] == 1 and counts(both, "art") == {"Monitor": 1}


@pytest.mark.db
def test_retired_devices(db: Session) -> None:
    today = date.today()
    reason = db.scalars(select(InventoryRetireReason).order_by(InventoryRetireReason.id)).first()
    assert reason is not None
    storage = db.scalars(select(InventoryKind.name).where(InventoryKind.has_storage)).first()
    plain = db.scalars(select(InventoryKind.name).where(~InventoryKind.has_storage)).first()
    assert storage is not None and plain is not None
    old = {"status": "ausgemustert", "retired_on": today}
    device(db, "R-1", storage, **old, retire_whereabouts="entsorgt", retire_wiped=True)
    device(db, "R-2", storage, **old, retire_whereabouts="leasing", retire_reason_id=reason.id)
    device(db, "R-3", plain, **old)
    device(db, "R-4", storage, status="ausgemustert", retired_on=date(today.year - 1, 6, 1))
    db.commit()

    data = load()
    assert data["kpis"]["total"] == 0
    assert counts(data, "jahr") == {str(today.year - 1): 1, str(today.year): 3}
    assert counts(data, "grund") == {"Ohne Grund": 2, reason.name: 1}
    assert counts(data, "verbleib") == {
        "entsorgt": 1,
        "an Leasing zurück": 1,
        "ohne Angabe": 1,
    }
    note = "Datenträger gelöscht oder vernichtet: 1 von 2 bestätigt."
    assert data["charts"]["verbleib"]["note"] == note
    only_plain = load(kind=kind(db, plain))
    assert counts(only_plain, "jahr") == {str(today.year): 1}
    assert only_plain["charts"]["verbleib"]["note"] == ""


@pytest.mark.db
def test_loans_follow_the_filter(db: Session) -> None:
    today = date.today()
    notebook = device(db, "L-1")
    headset = device(db, "L-2", "Headset")
    for number, item, late in (("LF-1", notebook, 3), ("LF-2", headset, 0)):
        loan = InventoryLoan(
            number=number,
            person_oid="11111111-2222-3333-4444-555555555555",
            person_name="Ina Beispiel",
            issued_on=today - timedelta(days=10),
            due_on=today - timedelta(days=late),
            returned_on=today,
        )
        db.add(loan)
        db.flush()
        db.add(InventoryLoanItem(loan_id=loan.id, hardware_id=item.id, returned_on=today))
    db.commit()

    data = load()
    assert counts(data, "rueckgabe") == {"Pünktlich": 1, "Bis 7 Tage später": 1}
    assert warned(data, "rueckgabe") == {"Bis 7 Tage später"}
    assert data["charts"]["rueckgabe"]["note"] == "Durchschnittliche Dauer: 10 Tage."
    assert counts(data, "verleih_art") == {"Notebook": 1, "Headset": 1}
    assert sum(counts(data, "monate").values()) == 2
    # Zurückgegeben: wieder frei im Lager
    assert counts(data, "status") == {"Im Lager, frei": 2}
    only = load(kind=kind(db, "Headset"))
    assert counts(only, "rueckgabe") == {"Pünktlich": 1}
    assert counts(only, "verleih_art") == {"Headset": 1}


@pytest.mark.db
def test_other_sources(db: Session) -> None:
    now = datetime.now(UTC)
    for number, days in (("Q-1", 31), ("Q-2", 29)):
        contact = (now - timedelta(days=days)).isoformat()
        device(db, number, ninja_id=int(number[2:]), ninja_facts={"last_contact": contact})
    # Ohne Verbindung zu NinjaOne zählt ein alter Kontakt nicht
    device(db, "Q-3", ninja_facts={"last_contact": (now - timedelta(days=90)).isoformat()})
    db.commit()
    offline = "Seit 30 Tagen nicht online (NinjaOne)"
    data = load()
    assert counts(data, "abgleich") == {offline: 1} and warned(data, "abgleich") == {offline}
    assert data["charts"]["abgleich"]["note"] == "Zabbix ist nicht eingerichtet."

    set_setting(db, ZABBIX_KEY, {"enabled": True}, None)
    set_setting(db, ZABBIX_OPTIONS_KEY, {"kind_ids": [kind(db, "Notebook")]}, None)
    db.add(ZbxHost(hostid="1", host="a", name="a", serial="Q-1"))
    db.add(ZbxHost(hostid="2", host="b", name="b", serial="UNBEKANNT"))
    db.commit()
    # Der ganze Bestand, auch wenn die Seite gefiltert ist
    for data in (load(), load(kind=kind(db, "Headset"))):
        found = counts(data, "abgleich")
        assert found["Nicht in Zabbix überwacht"] == 2
        assert found["In Zabbix ohne Bestandseintrag"] == 1
        assert "ohne Filter" in data["charts"]["abgleich"]["note"]


@pytest.mark.db
def test_renewal_without_dates(db: Session) -> None:
    notebook = db.get(InventoryKind, kind(db, "Notebook"))
    assert notebook is not None
    device(db, "E-1")
    device(db, "E-2", purchased_on=date.today())
    # Erst nach den gezeigten Geschäftsjahren fällig: in keinem Balken
    notebook.lifetime_years = 9
    db.commit()
    try:
        data = load()
    finally:
        notebook.lifetime_years = None
        db.commit()
    assert data["kpis"]["renewal_due"] == 0
    assert list(counts(data, "erneuerung").values()) == [0, 0, 0, 0, 0]
    assert data["charts"]["erneuerung"]["note"] == "1 Geräte ohne Datum sind nicht dabei."
    assert "Noch keine Nutzungsdauer" in load()["charts"]["erneuerung"]["note"]
