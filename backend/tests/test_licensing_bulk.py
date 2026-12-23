"""Mehrfachbearbeitung und Excel-Export der Stellen."""

import io
import zipfile
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_licensing import (
    BASE,
    GROUP_F3,
    GROUP_FULL,
    GROUP_LIMITED,
    HEADERS,
    FakeDirectory,
    dept,
    post,
)
from tests.test_licensing import db as licensing_db  # noqa: F401
from tests.test_licensing import manager as licensing_manager  # noqa: F401
from tests.test_m365_api import client_for
from werkbank.core.models import AuditLog
from werkbank.modules.licensing.models import LicPosition, LicPositionEvent


@pytest.fixture
def db(licensing_db: Session) -> Iterator[Session]:  # noqa: F811
    yield licensing_db


@pytest.fixture
def manager(
    licensing_manager: tuple[TestClient, FakeDirectory],  # noqa: F811
) -> tuple[TestClient, FakeDirectory]:
    return licensing_manager


@pytest.mark.db
def test_bulk_preview_apply_delete_export(
    manager: tuple[TestClient, FakeDirectory], db: Session
) -> None:
    client, _ = manager
    full = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    f3 = post(client, "/packages", {"name": "F3 full", "group_oid": GROUP_F3})
    extra = post(
        client, "/packages", {"name": "Zusatz A", "group_oid": GROUP_LIMITED, "kind": "zusatz"}
    )
    dept_a = dept(db, "Fachgruppe A")
    dept_b = dept(db, "Fachgruppe B")
    ids = [
        post(client, "/positions", {"title": f"Stelle {n}", "department_id": dept_a})["id"]
        for n in range(3)
    ]
    client.put(
        f"{BASE}/positions/{ids[0]}",
        json={"title": "Stelle 0", "department_id": dept_a, "package_ids": [full["id"]]},
        headers=HEADERS,
    )

    body = {"ids": ids, "action": "setzen", "field": "package_add", "value": str(full["id"])}
    preview = client.post(f"{BASE}/positions/bulk/preview", json=body, headers=HEADERS).json()
    assert (preview["total"], preview["affected"]) == (3, 2)
    assert [(group["kind"], group["count"]) for group in preview["groups"]] == [
        ("aendern", 2),
        ("gleich", 1),
    ]
    assert preview["samples"][0] == {
        "id": ids[1],
        "title": "Stelle 1",
        "before": "keine Lizenz",
        "after": "E3 full",
    }
    # Die Vorschau ändert nichts
    assert db.get(LicPosition, ids[1]).package_ids == []  # type: ignore[union-attr]

    done = client.post(f"{BASE}/positions/bulk/apply", json=body, headers=HEADERS).json()
    assert done == {"affected": 2, "unchanged": 1, "skipped": 0, "queued": False}
    db.expire_all()
    assert [db.get(LicPosition, i).package_ids for i in ids] == [[full["id"]]] * 3  # type: ignore[union-attr]

    # Zusatzpaket kommt dazu, ein anderes Basispaket ersetzt das bisherige
    add = {**body, "value": str(extra["id"])}
    assert (
        client.post(f"{BASE}/positions/bulk/apply", json=add, headers=HEADERS).json()["affected"]
        == 3
    )
    swap = {**body, "value": str(f3["id"])}
    preview = client.post(f"{BASE}/positions/bulk/preview", json=swap, headers=HEADERS).json()
    assert preview["samples"][0]["before"] == "E3 full, Zusatz A"
    assert preview["samples"][0]["after"] == "F3 full, Zusatz A"
    client.post(f"{BASE}/positions/bulk/apply", json=swap, headers=HEADERS)
    remove = {**body, "field": "package_remove", "value": str(extra["id"])}
    client.post(f"{BASE}/positions/bulk/apply", json=remove, headers=HEADERS)
    db.expire_all()
    assert db.get(LicPosition, ids[0]).package_ids == [f3["id"]]  # type: ignore[union-attr]
    clear = {"ids": ids[:1], "action": "setzen", "field": "package_clear"}
    client.post(f"{BASE}/positions/bulk/apply", json=clear, headers=HEADERS)
    db.expire_all()
    assert db.get(LicPosition, ids[0]).package_ids == []  # type: ignore[union-attr]
    events = db.scalars(
        select(LicPositionEvent.text).where(LicPositionEvent.position_id == ids[1])
    ).all()
    assert any("mehrere Stellen" in text for text in events)
    assert db.scalar(select(AuditLog.id).where(AuditLog.action == "lizenzen.stellen_mehrfach"))

    # Abteilung, Textfeld, unbekanntes Paket, fehlendes Feld, fremde ID
    move = {"ids": ids, "action": "setzen", "field": "department_id", "value": str(dept_b)}
    preview = client.post(f"{BASE}/positions/bulk/preview", json=move, headers=HEADERS).json()
    assert preview["samples"][0]["before"] == "Abt Fachgruppe A"
    assert preview["samples"][0]["after"] == "Abt Fachgruppe B"
    assert client.post(f"{BASE}/positions/bulk/apply", json=move, headers=HEADERS).json() == {
        "affected": 3,
        "unchanged": 0,
        "skipped": 0,
        "queued": False,
    }
    db.expire_all()
    assert db.get(LicPosition, ids[2]).department_id == dept_b  # type: ignore[union-attr]
    unknown = {**move, "value": "999999"}
    assert (
        client.post(f"{BASE}/positions/bulk/preview", json=unknown, headers=HEADERS).status_code
        == 422
    )
    text = {"ids": ids, "action": "setzen", "field": "group_label", "value": " Gruppe B "}
    assert (
        client.post(f"{BASE}/positions/bulk/apply", json=text, headers=HEADERS).json()["affected"]
        == 3
    )
    bad = {"ids": ids, "action": "setzen", "field": "package_add", "value": "999999"}
    assert client.post(f"{BASE}/positions/bulk/apply", json=bad, headers=HEADERS).status_code == 422
    nofield = {"ids": ids, "action": "setzen"}
    assert (
        client.post(f"{BASE}/positions/bulk/preview", json=nofield, headers=HEADERS).status_code
        == 422
    )
    gone = {"ids": [*ids, 999999], "action": "loeschen"}
    assert (
        client.post(f"{BASE}/positions/bulk/apply", json=gone, headers=HEADERS).status_code == 422
    )

    # Export: Excel mit Kopfzeile und den Stellen
    exported = client.post(f"{BASE}/positions/export", json={"ids": ids[:2]}, headers=HEADERS)
    assert exported.status_code == 200
    assert exported.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    with zipfile.ZipFile(io.BytesIO(exported.content)) as archive:
        sheet = archive.read("xl/worksheets/sheet1.xml").decode()
    assert "Geplante Pakete" in sheet and "Stelle 0" in sheet and "Stelle 2" not in sheet

    # Leser dürfen exportieren, aber nichts ändern
    reader = client_for(["Lizenzen.Leser"], "lz-bulk-leser")
    assert reader.post(f"{BASE}/positions/export", json={}, headers=HEADERS).status_code == 200
    assert (
        reader.post(f"{BASE}/positions/bulk/apply", json=body, headers=HEADERS).status_code == 403
    )
    assert (
        reader.post(f"{BASE}/positions/bulk/preview", json=body, headers=HEADERS).status_code == 403
    )

    # Löschen
    delete = {"ids": ids, "action": "loeschen"}
    preview = client.post(f"{BASE}/positions/bulk/preview", json=delete, headers=HEADERS).json()
    # Geplante Pakete halten die Stelle, wie im IT-Bestand und beim Abgleich mit der Liste
    assert {
        "kind": "nicht_moeglich",
        "count": 2,
        "reason": "hängt noch: Lizenzpakete",
    } in preview["groups"]
    empty = {"ids": ids, "action": "setzen", "field": "package_clear"}
    client.post(f"{BASE}/positions/bulk/apply", json=empty, headers=HEADERS)
    preview = client.post(f"{BASE}/positions/bulk/preview", json=delete, headers=HEADERS).json()
    assert preview["groups"] == [{"kind": "loeschen", "count": 3, "reason": ""}]
    assert client.post(f"{BASE}/positions/bulk/apply", json=delete, headers=HEADERS).json() == {
        "affected": 3,
        "unchanged": 0,
        "skipped": 0,
        "queued": False,
    }
    db.expire_all()
    assert db.scalars(select(LicPosition).where(LicPosition.id.in_(ids))).all() == []


@pytest.mark.db
def test_quota_members_bulk_and_export(
    manager: tuple[TestClient, FakeDirectory], db: Session
) -> None:
    client, _directory = manager
    full = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    dept_b = dept(db, "B")
    base = {"package_id": full["id"], "amount": 1, "department_id": dept_b}
    first = post(client, "/quotas", {**base, "name": "Bereich A"})
    second = post(client, "/quotas", {**base, "name": "Bereich B"})
    people = [
        ("44444444-4444-4444-4444-444444444444", "Ina Beispiel"),
        ("66666666-6666-6666-6666-666666666666", "Max Muster"),
        ("77777777-7777-7777-7777-777777777777", "Otto Muster"),
    ]
    for oid, name in people:
        body = {"oid": oid, "name": name, "upn": f"{name.split()[0].lower()}@example.com"}
        client.post(f"{BASE}/quotas/{first['id']}/members", json=body, headers=HEADERS)
    # Ina ist schon in Bereich B
    ina = {"oid": people[0][0], "name": "Ina Beispiel", "upn": "ina@example.com"}
    client.post(f"{BASE}/quotas/{second['id']}/members", json=ina, headers=HEADERS)
    listing = client.get(f"{BASE}/quotas", params={"department_id": dept_b}).json()
    ids = {member["name"]: member["id"] for member in listing[0]["members"]}

    url = f"{BASE}/quotas/{first['id']}/members/bulk"
    move = {"ids": list(ids.values()), "action": "verschieben", "target_quota_id": second["id"]}
    # Ohne Ziel: 422
    no_target = {**move, "target_quota_id": None}
    assert client.post(f"{url}/preview", json=no_target, headers=HEADERS).status_code == 422
    # Leser darf nicht
    leser = client_for(["Lizenzen.Leser"], "lz-leser")
    assert leser.post(f"{url}/preview", json=move, headers=HEADERS).status_code == 403

    preview = client.post(f"{url}/preview", json=move, headers=HEADERS).json()
    assert preview["affected"] == 2
    assert {"kind": "nicht_moeglich", "count": 1, "reason": "schon in Bereich B"} in preview[
        "groups"
    ]
    result = client.post(f"{url}/apply", json=move, headers=HEADERS).json()
    assert result == {"affected": 2, "unchanged": 0, "skipped": 1, "queued": False}
    listing = client.get(f"{BASE}/quotas", params={"department_id": dept_b}).json()
    by_name = {row["name"]: {m["name"] for m in row["members"]} for row in listing}
    assert by_name == {
        "Bereich A": {"Ina Beispiel"},
        "Bereich B": {"Ina Beispiel", "Max Muster", "Otto Muster"},
    }

    # Entfernen: Ina aus A; eine fremde Kennung wird übersprungen
    remove = {"ids": [ids["Ina Beispiel"], ids["Max Muster"]], "action": "entfernen"}
    assert client.post(f"{url}/apply", json=remove, headers=HEADERS).json() == {
        "affected": 1,
        "unchanged": 0,
        "skipped": 1,
        "queued": False,
    }
    actions = set(db.scalars(select(AuditLog.action)))
    assert {
        "lizenzen.kontingent_personen_verschoben",
        "lizenzen.kontingent_personen_entfernt",
    } <= actions

    # Export: auch für Leser, zwei Blätter
    exported = leser.post(f"{BASE}/quotas/export", headers=HEADERS)
    assert exported.status_code == 200
    with zipfile.ZipFile(io.BytesIO(exported.content)) as archive:
        quotas = archive.read("xl/worksheets/sheet1.xml").decode()
        persons = archive.read("xl/worksheets/sheet2.xml").decode()
    assert "Bereich B" in quotas and "Überbucht" in quotas
    assert "Otto Muster" in persons and "otto@example.com" in persons
    assert "Abt B" in quotas
    assert "lizenzen.kontingente_exportiert" in set(db.scalars(select(AuditLog.action)))


@pytest.mark.db
def test_bulk_person_and_personnel_list(
    manager: tuple[TestClient, FakeDirectory], db: Session
) -> None:
    client, _ = manager
    dept_a = dept(db, "Fachgruppe A")
    ids = [
        post(
            client,
            "/positions",
            {"title": f"Stelle {n}", "department_id": dept_a, "person_text": f"Person {n}"},
        )["id"]
        for n in range(2)
    ]
    # Ohne Abgleich mit der Personalliste: kein Stand
    rows = {row["id"]: row for row in client.get(f"{BASE}/positions").json()}
    assert rows[ids[0]]["list_status"] == ""

    body = {"ids": ids, "action": "setzen", "field": "outside_list", "value": "ja"}
    done = client.post(f"{BASE}/positions/bulk/apply", json=body, headers=HEADERS).json()
    assert done["affected"] == 2
    rows = {row["id"]: row for row in client.get(f"{BASE}/positions").json()}
    assert rows[ids[0]]["list_status"] == "ausserhalb"
    bad = {**body, "value": "vielleicht"}
    assert (
        client.post(f"{BASE}/positions/bulk/preview", json=bad, headers=HEADERS).status_code == 422
    )

    # Einzeln zurücksetzen; ohne Angabe bleibt der Wert
    client.put(
        f"{BASE}/positions/{ids[1]}",
        json={"title": "Stelle 1", "department_id": dept_a, "outside_list": False},
        headers=HEADERS,
    )
    client.put(
        f"{BASE}/positions/{ids[0]}",
        json={"title": "Stelle 0", "department_id": dept_a, "person_text": "Person 0"},
        headers=HEADERS,
    )
    db.expire_all()
    first = db.get(LicPosition, ids[0])
    second = db.get(LicPosition, ids[1])
    assert first is not None and first.stelle.outside_list
    assert second is not None and not second.stelle.outside_list

    clear = {"ids": ids, "action": "setzen", "field": "person_clear"}
    preview = client.post(f"{BASE}/positions/bulk/preview", json=clear, headers=HEADERS).json()
    # Stelle 1 hat durch das Speichern ohne Namen keine Person mehr
    assert preview["affected"] == 1
    client.post(f"{BASE}/positions/bulk/apply", json=clear, headers=HEADERS)
    db.expire_all()
    first = db.get(LicPosition, ids[0])
    assert first is not None and first.person_text == "" and first.person_oid is None
    detail = client.get(f"{BASE}/positions/{ids[0]}").json()
    shared = [event["text"] for event in detail["events"] if event["source"] == "bestand"]
    lead = "In der Lizenzverwaltung geändert (mehrere Stellen): "
    assert f"{lead}Besetzung: Person 0 (ohne Konto) → unbesetzt" in shared
    assert f"{lead}Steht nicht in der Personalliste (erwartet)" in shared
