"""Vorhandene Stellen und Arbeitsplätze auf ein neues Präfix umstellen (renumber.py)."""

import io
import threading
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any
from zipfile import ZipFile

import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from tests.conftest import wait_until_blocked
from tests.test_m365_api import ORIGIN, client_for
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import (
    InventoryEvent,
    InventoryNumberRange,
    InventoryPosition,
    InventoryWorkplace,
    InventoryWorkplacePosition,
)
from werkbank.modules.inventory.renumber import plan, split_value
from werkbank.modules.licensing.models import LicDeviationSeen

BASE = "/api/inventory"
HEADERS = {"Origin": ORIGIN}


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    """Bekannter Stand der Nummernkreise; danach gilt wieder der vorige."""
    keys = ("stelle", "arbeitsplatz", "access_point")
    ranges = [
        (row.key, row.prefix, row.next_value)
        for row in db_session.scalars(
            select(InventoryNumberRange).where(InventoryNumberRange.key.in_(keys))
        )
    ]

    def clean() -> None:
        for model in (InventoryWorkplace, InventoryPosition, LicDeviationSeen):
            db_session.execute(delete(model))
        db_session.execute(delete(InventoryNumberRange).where(InventoryNumberRange.key.in_(keys)))

    clean()
    db_session.add_all(
        [
            InventoryNumberRange(key="stelle", prefix="ST-", next_value=20),
            InventoryNumberRange(key="arbeitsplatz", prefix="AP-", next_value=20),
        ]
    )
    db_session.commit()
    yield db_session
    db_session.rollback()
    clean()
    db_session.add_all([InventoryNumberRange(key=k, prefix=p, next_value=n) for k, p, n in ranges])
    db_session.commit()


def workplaces(db: Session, *numbers: str) -> list[int]:
    rows = [InventoryWorkplace(number=number) for number in numbers]
    db.add_all(rows)
    db.commit()
    return [row.id for row in rows]


def put(client: Any, key: str, prefix: str, renumber: int | None = None, status: int = 200) -> Any:
    body: dict[str, Any] = {"prefix": prefix}
    if renumber is not None:
        body["renumber"] = renumber
    response = client.put(f"{BASE}/number-ranges/{key}", json=body, headers=HEADERS)
    assert response.status_code == status, response.text
    return response.json()


def preview(client: Any, key: str, prefix: str) -> Any:
    response = client.post(
        f"{BASE}/number-ranges/{key}/renumber/preview", json={"prefix": prefix}, headers=HEADERS
    )
    assert response.status_code == 200, response.text
    return response.json()


def numbers(db: Session, table: Any = InventoryWorkplace) -> list[str]:
    db.expire_all()
    return list(db.scalars(select(table.number).order_by(table.id)))


# --- ohne Datenbank -------------------------------------------------------------------


@pytest.mark.parametrize(
    ("number", "prefixes", "following", "value"),
    [
        ("AP-017", ["AP-"], 43, 17),
        ("ALT017", ["AP-"], 43, 17),
        ("017", [""], 43, 17),
        ("AP-1234", ["AP-"], 2000, 1234),
        # Präfix endet mit einer Ziffer
        ("R2017", ["R2"], 43, 17),
        # Keine (eindeutige) Nummer aus diesem Kreis
        ("R2017", ["AP-"], 43, None),
        ("HR-2031", ["AP-"], 43, None),
        ("AP-17", ["AP-"], 43, None),
        ("AP-099", ["AP-"], 43, None),
        ("Fenster", ["AP-"], 43, None),
        ("AP-\u0660\u0661\u0667", ["AP-"], 43, None),
    ],
)
def test_split_value(number: str, prefixes: list[str], following: int, value: int | None) -> None:
    assert split_value(number, prefixes, following) == value


def test_plan_changes_only_the_prefix() -> None:
    found = plan(["AP-001", "ALT-002", "P-003", "Fenster"], "AP-", "P-", 10)
    assert found.changes == {"AP-001": "P-001", "ALT-002": "P-002"}
    assert (found.total, found.unknown, found.clashes) == (4, 1, {})


# --- mit Datenbank --------------------------------------------------------------------


@pytest.mark.db
def test_only_new_entries_without_renumber(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "nummern-nur-neue")
    workplaces(db, "AP-001", "AP-002")
    ranges = {row["key"]: row for row in put(editor, "arbeitsplatz", "PLATZ-")}
    assert ranges["arbeitsplatz"]["next_number"] == "PLATZ-020"
    # Die vorhandenen lassen sich auch später noch umstellen
    assert ranges["arbeitsplatz"]["outdated"] == 2
    assert ranges["stelle"]["outdated"] == 0
    assert numbers(db) == ["AP-001", "AP-002"]

    ranges = {row["key"]: row for row in put(editor, "arbeitsplatz", "PLATZ-", 2)}
    assert ranges["arbeitsplatz"]["outdated"] == 0
    assert numbers(db) == ["PLATZ-001", "PLATZ-002"]


@pytest.mark.db
def test_renumber_workplaces_with_history_search_and_audit(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "nummern-umstellen")
    first, _ = workplaces(db, "AP-017", "AP-018")
    seen = preview(editor, "arbeitsplatz", "PLATZ-")
    assert (seen["total"], seen["affected"], seen["warning"]) == (2, 2, "")
    assert seen["samples"][0] == {
        "id": first,
        "title": "ohne Raum",
        "before": "AP-017",
        "after": "PLATZ-017",
    }
    # Die Vorschau ändert nichts
    assert numbers(db) == ["AP-017", "AP-018"]

    put(editor, "arbeitsplatz", "PLATZ-", 2)
    detail = editor.get(f"{BASE}/workplaces/{first}").json()
    assert detail["number"] == "PLATZ-017"
    assert detail["events"][0]["text"] == "Nummer geändert: AP-017 → PLATZ-017"
    assert detail["events"][0]["who_oid"]

    # Liste, Auswahlfeld und globale Suche finden auch die frühere Nummer
    listed = editor.get(f"{BASE}/workplaces", params={"q": "ap-017"}).json()
    assert [row["id"] for row in listed["items"]] == [first]
    picked = editor.get(f"{BASE}/lookup", params={"kind": "workplace", "q": "AP-017"}).json()
    assert [row["id"] for row in picked["items"]] == [first]
    hits = editor.get("/api/search", params={"q": "AP-017"}).json()["hits"]
    hit = next(row for row in hits if row["kind"] == "Arbeitsplatz")
    assert hit["title"] == "PLATZ-017" and "früher AP-017" in hit["subtitle"]
    hits = editor.get("/api/search", params={"q": "PLATZ-017"}).json()["hits"]
    assert "früher" not in next(row for row in hits if row["kind"] == "Arbeitsplatz")["subtitle"]

    # Ein Eintrag im Audit-Log für den ganzen Vorgang
    entry = db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "bestand.nummernkreis")
        .order_by(AuditLog.id.desc())
    ).first()
    assert entry is not None and entry.details == {
        "kreis": "arbeitsplatz",
        "vorher": "AP-",
        "nachher": "PLATZ-",
        "umgestellt": 2,
    }


@pytest.mark.db
def test_former_numbers_after_going_back(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "nummern-zurueck")
    (only,) = workplaces(db, "AP-001")
    for prefix, former in (("B-", "AP-001"), ("C-", "AP-001 B-001"), ("AP-", "B-001 C-001")):
        put(editor, "arbeitsplatz", prefix, 1)
        db.expire_all()
        row = db.get_one(InventoryWorkplace, only)
        assert (row.number, row.former_numbers) == (f"{prefix}001", former)


@pytest.mark.db
def test_existing_number_stops_everything(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "nummern-doppelt")
    workplaces(db, "AP-001", "AP-002", "PLATZ-002")
    seen = preview(editor, "arbeitsplatz", "PLATZ-")
    assert seen["affected"] == 0 and "„PLATZ-002“" in seen["warning"]
    assert [row["before"] for row in seen["samples"]] == ["AP-002"]
    failed = put(editor, "arbeitsplatz", "PLATZ-", 1, status=409)
    assert "„PLATZ-002“" in failed["detail"]
    refused = editor.post(
        f"{BASE}/number-ranges/arbeitsplatz/renumber/export",
        json={"prefix": "PLATZ-"},
        headers=HEADERS,
    )
    assert refused.status_code == 409
    assert numbers(db) == ["AP-001", "AP-002", "PLATZ-002"]
    # Auch das Präfix ist nicht gespeichert
    assert db.get_one(InventoryNumberRange, "arbeitsplatz").prefix == "AP-"


@pytest.mark.db
def test_count_must_match_the_preview(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "nummern-veraltet")
    workplaces(db, "AP-001", "AP-002")
    failed = put(editor, "arbeitsplatz", "PLATZ-", 1, status=409)
    assert "Vorschau" in failed["detail"]
    assert numbers(db) == ["AP-001", "AP-002"]
    assert db.get_one(InventoryNumberRange, "arbeitsplatz").prefix == "AP-"


@pytest.mark.db
def test_rights_and_other_ranges(db: Session) -> None:
    reader = client_for(["Bestand.Reader"], "nummern-leser")
    editor = client_for(["Bestand.Editor"], "nummern-rechte")
    workplaces(db, "AP-001")
    put(reader, "arbeitsplatz", "PLATZ-", 1, status=403)
    for path in ("preview", "export"):
        url = f"{BASE}/number-ranges/arbeitsplatz/renumber/{path}"
        assert reader.post(url, json={"prefix": "P-"}, headers=HEADERS).status_code == 403
        assert editor.post(url, json={"prefix": "a b"}, headers=HEADERS).status_code == 422
        # Belege behalten ihre Nummern
        for key in ("vorgang", "verleih", "ausgabe", "rueckgabe", "rack_server", "access_point"):
            other = f"{BASE}/number-ranges/{key}/renumber/{path}"
            assert editor.post(other, json={"prefix": "P-"}, headers=HEADERS).status_code == 422
    put(editor, "verleih", "LX-", 1, status=422)
    put(editor, "arbeitsplatz", "PLATZ-", 0, status=422)
    assert numbers(db) == ["AP-001"]


@pytest.mark.db
def test_export_lists_old_and_new_numbers(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "nummern-export")
    workplaces(db, "AP-017")
    response = editor.post(
        f"{BASE}/number-ranges/arbeitsplatz/renumber/export",
        json={"prefix": "PLATZ-"},
        headers=HEADERS,
    )
    assert response.status_code == 200
    with ZipFile(io.BytesIO(response.content)) as book:
        content = "".join(book.read(name).decode() for name in book.namelist())
    assert "AP-017" in content and "PLATZ-017" in content and "ohne Raum" in content


@pytest.mark.db
def test_positions_keep_accepted_deviations(db: Session) -> None:
    editor = client_for(["Bestand.Editor"], "nummern-stellen")
    row = InventoryPosition(number="ST-004", name="Einkauf")
    db.add(row)
    now = datetime.now(UTC)
    texts = {
        "ohne_plan:1": "Stelle ST-004 Einkauf plant keine Lizenz, Person ist in „Basis“",
        "ohne_plan:2": "Stelle ST-0045 Lager plant keine Lizenz",
        "ohne_stelle:3": "In „Stelle ST-004 “",
    }
    db.add_all(
        [
            LicDeviationSeen(key=key, accepted_at=now, accepted_detail=text)
            for key, text in texts.items()
        ]
    )
    db.commit()
    put(editor, "stelle", "PLAN-", 1)
    assert numbers(db, InventoryPosition) == ["PLAN-004"]
    kept = {row.key: row.accepted_detail for row in db.scalars(select(LicDeviationSeen))}
    assert kept == {
        **texts,
        "ohne_plan:1": "Stelle PLAN-004 Einkauf plant keine Lizenz, Person ist in „Basis“",
    }
    listed = editor.get(f"{BASE}/positions", params={"q": "ST-004", "hidden": True}).json()
    assert [entry["number"] for entry in listed["items"]] == ["PLAN-004"]
    assert db.scalar(
        select(func.count())
        .select_from(InventoryEvent)
        .where(
            InventoryEvent.position_id == row.id,
            InventoryEvent.text == "Nummer geändert: ST-004 → PLAN-004",
        )
    )


@pytest.mark.db
def test_new_entry_waits_for_the_renumbering(db: Session) -> None:
    """Wer gleichzeitig anlegt, bekommt schon das neue Präfix, und keiner behält das alte."""
    editor = client_for(["Bestand.Editor"], "nummern-gleichzeitig")
    other = client_for(["Bestand.Editor"], "nummern-gleichzeitig-anlegen")
    db.add(InventoryPosition(number="ST-004", name="Einkauf"))
    db.commit()
    # Hält das Umstellen mittendrin an: Es hat den Nummernkreis schon, wartet aber auf die Stelle
    db.scalars(select(InventoryPosition).with_for_update()).all()
    answers: dict[str, Any] = {}

    def create() -> None:
        response = other.post(f"{BASE}/positions", json={"name": "Neu"}, headers=HEADERS)
        answers["neu"] = response.json()

    renaming = threading.Thread(target=lambda: answers.update(alt=put(editor, "stelle", "PL-", 1)))
    creating = threading.Thread(target=create)
    renaming.start()
    wait_until_blocked(db)
    creating.start()
    creating.join(timeout=1)
    assert creating.is_alive()
    db.commit()
    renaming.join()
    creating.join()
    assert answers["neu"]["number"] == "PL-020"
    assert numbers(db, InventoryPosition) == ["PL-004", "PL-020"]


@pytest.mark.db
def test_editing_a_workplace_waits_for_its_turn(db: Session) -> None:
    """Umhängen auf eine andere Stelle und Umstellen warten nacheinander statt aufeinander."""
    editor = client_for(["Bestand.Editor"], "nummern-reihe")
    other = client_for(["Bestand.Editor"], "nummern-reihe-umhaengen")
    first = InventoryPosition(number="ST-001", name="Einkauf")
    second = InventoryPosition(number="ST-002", name="Lager")
    db.add_all([first, second])
    (place,) = workplaces(db, "AP-001")
    db.add(InventoryWorkplacePosition(workplace_id=place, position_id=first.id))
    db.commit()
    target = second.id
    # Hält das Umhängen an, nachdem es die neue Stelle schon gesperrt hat
    db.scalars(select(InventoryWorkplace).with_for_update()).all()
    status: dict[str, int] = {}

    def move() -> None:
        body = {"position_ids": [target], "shared": False}
        response = other.put(f"{BASE}/workplaces/{place}", json=body, headers=HEADERS)
        status["umhaengen"] = response.status_code

    moving = threading.Thread(target=move)
    renaming = threading.Thread(target=put, args=(editor, "stelle", "PL-", 2))
    moving.start()
    wait_until_blocked(db)
    renaming.start()
    renaming.join(timeout=1)
    assert renaming.is_alive()
    db.commit()
    moving.join()
    renaming.join()
    assert status == {"umhaengen": 200}
    assert numbers(db, InventoryPosition) == ["PL-001", "PL-002"]


@pytest.mark.db
def test_deadlock_asks_to_try_again(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    """Bricht die Datenbank ab, weil zwei aufeinander warten: 503 statt Serverfehler."""
    editor = client_for(["Bestand.Editor"], "nummern-abbruch")
    workplaces(db, "AP-001")

    class AbortedError(Exception):
        sqlstate = "40P01"

    def abort(*_: Any) -> None:
        raise OperationalError("", {}, AbortedError())

    monkeypatch.setattr("werkbank.modules.inventory.renumber.former_with", abort)
    failed = put(editor, "arbeitsplatz", "PLATZ-", 1, status=503)
    assert "noch einmal" in failed["detail"]
    assert numbers(db) == ["AP-001"]
