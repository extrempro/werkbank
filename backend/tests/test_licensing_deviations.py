"""Lizenzverwaltung: Abweichungen mit Zusammenhang, Korrekturen am Plan, „bewusst so lassen“."""

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_licensing import (
    BASE,
    GROUP_FULL,
    GROUP_LIMITED,
    HEADERS,
    MAX,
    PERSON,
    FakeDirectory,
    dept,
    post,
)
from tests.test_licensing import db as licensing_db  # noqa: F401
from tests.test_licensing import manager as licensing_manager  # noqa: F401
from tests.test_m365_api import client_for
from werkbank.modules.licensing.entra import Member
from werkbank.modules.licensing.models import LicDeviationSeen, LicPosition, LicPositionEvent

INA = Member(PERSON, "Ina Beispiel", "ina@example.com", "Ina", "Beispiel", True)


@pytest.fixture
def db(licensing_db: Session) -> Iterator[Session]:  # noqa: F811
    yield licensing_db


@pytest.fixture
def manager(
    licensing_manager: tuple[TestClient, FakeDirectory],  # noqa: F811
) -> tuple[TestClient, FakeDirectory]:
    return licensing_manager


def _entries(client: TestClient) -> dict[str, dict[str, Any]]:
    data = client.get(f"{BASE}/deviations").json()
    return {entry["kind"]: entry for entry in data["entries"]}


@pytest.mark.db
def test_context_fix_and_accept(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    client, directory = manager
    directory.member_lists = {GROUP_FULL: [], GROUP_LIMITED: [INA]}
    full = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    limited = post(client, "/packages", {"name": "E3 limited", "group_oid": GROUP_LIMITED})
    ina = {"oid": PERSON, "name": "Ina Beispiel", "upn": "ina@example.com"}
    stelle = post(
        client,
        "/positions",
        {"title": "Sachbearbeitung", "person": ina, "package_ids": [full["id"]]},
    )
    post(client, "/positions", {"title": "Frei", "package_ids": [full["id"]]})
    assert client.post(f"{BASE}/packages/refresh", headers=HEADERS).status_code == 200

    entries = _entries(client)
    other = entries["anderes_paket"]
    # Zusammenhang: geplant gegen Entra, Stelle, Person, Korrektur
    assert [group["package_name"] for group in other["planned"]] == ["E3 full"]
    assert [group["group_oid"] for group in other["in_entra"]] == [GROUP_LIMITED]
    assert other["person_oid"] == PERSON and other["person_upn"] == "ina@example.com"
    assert other["position"] == {
        "id": stelle["id"],
        "number": stelle["number"],
        "title": "Sachbearbeitung",
        "department": "",
    }
    assert other["fixes"] == [
        {"action": "paket_tauschen", "label": "Plan an Entra anpassen", "after": "E3 limited"}
    ]
    # Eine freie Stelle mit Paket ist vorgehalten, keine Abweichung
    assert "frei_mit_lizenz" not in entries
    assert (
        next(row for row in client.get(f"{BASE}/packages").json() if row["id"] == full["id"])[
            "planned"
        ]
        == 2
    )

    # Falsche Korrektur und unbekannte Abweichung
    wrong = client.post(
        f"{BASE}/deviations/fix",
        json={"key": other["key"], "action": "paket_entfernen", "after": "keine Lizenz"},
        headers=HEADERS,
    )
    assert wrong.status_code == 422
    gone = client.post(
        f"{BASE}/deviations/fix",
        json={"key": "gibt:es:nicht", "action": "paket_entfernen", "after": ""},
        headers=HEADERS,
    )
    assert gone.status_code == 404

    # Angekündigt war etwas anderes: nichts ändern, neu laden lassen
    stale = client.post(
        f"{BASE}/deviations/fix",
        json={"key": other["key"], "action": "paket_tauschen", "after": "F3"},
        headers=HEADERS,
    )
    assert stale.status_code == 409
    fixed = client.post(
        f"{BASE}/deviations/fix",
        json={"key": other["key"], "action": "paket_tauschen", "after": "E3 limited"},
        headers=HEADERS,
    )
    assert fixed.status_code == 200, fixed.text
    db.expire_all()
    row = db.get(LicPosition, stelle["id"])
    assert row is not None and row.package_ids == [limited["id"]]
    events = db.scalars(
        select(LicPositionEvent.text).where(LicPositionEvent.position_id == stelle["id"])
    ).all()
    assert "Lizenz geplant (Abgleich): E3 full → E3 limited" in events
    assert "anderes_paket" not in _entries(client)

    max_ = post(
        client,
        "/positions",
        {
            "title": "Lager",
            "person": {"oid": MAX, "name": "Max Muster"},
            "package_ids": [full["id"]],
        },
    )
    # Bewusst so lassen: aus Übersicht und Liste „offen“ raus, bis sich etwas ändert
    key = _entries(client)["nicht_in_gruppe"]["key"]
    assert (
        client.post(
            f"{BASE}/deviations/accept", json={"key": key, "reason": " "}, headers=HEADERS
        ).status_code
        == 422
    )
    kept = client.post(
        f"{BASE}/deviations/accept",
        json={"key": key, "reason": "Kommt nächste Woche"},
        headers=HEADERS,
    ).json()
    assert kept["accepted"] and kept["accepted_reason"] == "Kommt nächste Woche"
    listed = _entries(client)["nicht_in_gruppe"]
    assert listed["accepted"] is True
    positions = {item["id"]: item for item in client.get(f"{BASE}/positions").json()}
    assert positions[max_["id"]]["deviations"] == []
    # Einzelheiten ändern sich (anderes Paket geplant): wieder offen
    seen = db.get(LicDeviationSeen, key)
    assert seen is not None
    seen.accepted_detail = "früherer Stand"
    db.commit()
    assert _entries(client)["nicht_in_gruppe"]["accepted"] is False
    # Zurücknehmen
    client.post(
        f"{BASE}/deviations/accept",
        json={"key": key, "reason": "Kommt nächste Woche"},
        headers=HEADERS,
    )
    reopened = client.post(f"{BASE}/deviations/reopen", json={"key": key}, headers=HEADERS).json()
    assert reopened["accepted"] is False
    # Paket aus dem Plan nehmen
    client.post(
        f"{BASE}/deviations/fix",
        json={"key": key, "action": "paket_entfernen", "after": "keine Lizenz"},
        headers=HEADERS,
    )
    db.expire_all()
    cleared = db.get(LicPosition, max_["id"])
    assert cleared is not None and cleared.package_ids == []


@pytest.mark.db
def test_leave_quota_and_places(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    client, directory = manager
    directory.member_lists = {GROUP_FULL: []}
    full = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    quota = post(
        client,
        "/quotas",
        {
            "department_id": dept(db, "K"),
            "name": "Aushilfen",
            "package_id": full["id"],
            "amount": 2,
        },
    )
    ina = {"oid": PERSON, "name": "Ina Beispiel", "upn": "ina@example.com"}
    post(client, f"/quotas/{quota['id']}/members", ina)
    stelle = post(client, "/positions", {"title": "Technik", "person": ina})
    # Beim Zuordnen: Wo steht die Person schon?
    places = client.get(f"{BASE}/people/{PERSON}/places").json()
    assert places == {
        "positions": [{"id": stelle["id"], "name": f"{stelle['number']} Technik"}],
        "quotas": [{"id": quota["id"], "name": "Aushilfen"}],
    }
    assert client.get(f"{BASE}/people/{MAX}/places").json() == {"positions": [], "quotas": []}
    assert (
        client_for(["Lizenzen.Leser"], "lic-leser")
        .get(f"{BASE}/people/{PERSON}/places")
        .status_code
        == 403
    )

    entries = _entries(client)
    for kind in ("nicht_in_gruppe", "doppelte_stelle"):
        assert entries[kind]["fixes"] == [
            {
                "action": "aus_kontingent",
                "label": "Person aus dem Kontingent nehmen",
                "after": "nicht mehr in „Aushilfen“",
            }
        ]
    body = {
        "key": entries["nicht_in_gruppe"]["key"],
        "action": "aus_kontingent",
        "after": "nicht mehr in „Aushilfen“",
        "quota_id": quota["id"],
    }
    assert client.post(f"{BASE}/deviations/fix", json=body, headers=HEADERS).status_code == 200
    assert client.get(f"{BASE}/quotas").json()[0]["members"] == []
    assert _entries(client) == {}
    assert client.post(f"{BASE}/deviations/fix", json=body, headers=HEADERS).status_code == 404


@pytest.mark.db
def test_leave_quota_only_hits_the_shown_one(
    manager: tuple[TestClient, FakeDirectory], db: Session
) -> None:
    """Ein zweiter Klick auf eine veraltete Liste trifft nicht das nächste Kontingent."""
    client, _ = manager
    ina = {"oid": PERSON, "name": "Ina Beispiel", "upn": "ina@example.com"}
    ids = []
    for department in ("K", "L"):
        # Gleicher Name in zwei Abteilungen: Der Name allein genügt nicht
        quota = post(
            client,
            "/quotas",
            {"department_id": dept(db, department), "name": "Aushilfen", "amount": 2},
        )
        post(client, f"/quotas/{quota['id']}/members", ina)
        ids.append(quota["id"])
    post(client, "/positions", {"title": "Technik", "person": ina})
    entry = _entries(client)["doppelte_stelle"]
    body = {
        "key": entry["key"],
        "action": "aus_kontingent",
        "after": entry["fixes"][0]["after"],
        "quota_id": entry["quota_id"],
    }
    assert client.post(f"{BASE}/deviations/fix", json=body, headers=HEADERS).status_code == 200
    assert client.post(f"{BASE}/deviations/fix", json=body, headers=HEADERS).status_code == 409
    left = {row["id"]: len(row["members"]) for row in client.get(f"{BASE}/quotas").json()}
    assert left == {entry["quota_id"]: 0, (set(ids) - {entry["quota_id"]}).pop(): 1}


@pytest.mark.db
def test_deviation_rights(db: Session) -> None:
    from tests.test_m365_api import client_for

    reader = client_for(["Lizenzen.Leser"], "lz-leser")
    assert reader.get(f"{BASE}/deviations").status_code == 200
    for path, body in (
        ("/deviations/fix", {"key": "x", "action": "plan_leeren"}),
        ("/deviations/accept", {"key": "x", "reason": "y"}),
        ("/deviations/reopen", {"key": "x"}),
    ):
        assert reader.post(f"{BASE}{path}", json=body, headers=HEADERS).status_code == 403
