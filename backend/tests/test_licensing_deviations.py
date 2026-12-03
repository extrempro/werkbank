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
    PERSON,
    FakeDirectory,
    post,
)
from tests.test_licensing import db as licensing_db  # noqa: F401
from tests.test_licensing import manager as licensing_manager  # noqa: F401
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
    org = post(client, "/orgs", {"name": "Organisation A"})[0]
    ina = {"oid": PERSON, "name": "Ina Beispiel", "upn": "ina@example.com"}
    stelle = post(
        client,
        "/positions",
        {
            "org_id": org["id"],
            "title": "Sachbearbeitung",
            "person": ina,
            "package_ids": [full["id"]],
        },
    )
    frei = post(
        client, "/positions", {"org_id": org["id"], "title": "Frei", "package_ids": [full["id"]]}
    )
    assert client.post(f"{BASE}/packages/refresh", headers=HEADERS).status_code == 200

    entries = _entries(client)
    other = entries["anderes_paket"]
    # Zusammenhang: geplant gegen Entra, Stelle, Person, Korrektur
    assert [group["package_name"] for group in other["planned"]] == ["E3 full"]
    assert [group["group_oid"] for group in other["in_entra"]] == [GROUP_LIMITED]
    assert other["person_oid"] == PERSON and other["person_upn"] == "ina@example.com"
    assert other["position"] == {
        "id": stelle["id"],
        "title": "Sachbearbeitung",
        "org_name": "Organisation A",
        "cost_center": "",
    }
    assert other["fixes"] == [
        {"action": "paket_tauschen", "label": "Plan an Entra anpassen", "after": "E3 limited"}
    ]
    assert entries["frei_mit_lizenz"]["fixes"][0]["action"] == "plan_leeren"

    # Falsche Korrektur und unbekannte Abweichung
    wrong = client.post(
        f"{BASE}/deviations/fix",
        json={"key": other["key"], "action": "plan_leeren"},
        headers=HEADERS,
    )
    assert wrong.status_code == 422
    gone = client.post(
        f"{BASE}/deviations/fix",
        json={"key": "gibt:es:nicht", "action": "plan_leeren"},
        headers=HEADERS,
    )
    assert gone.status_code == 404

    fixed = client.post(
        f"{BASE}/deviations/fix",
        json={"key": other["key"], "action": "paket_tauschen"},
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

    # Bewusst so lassen: aus Übersicht und Liste „offen“ raus, bis sich etwas ändert
    free_key = _entries(client)["frei_mit_lizenz"]["key"]
    assert (
        client.post(
            f"{BASE}/deviations/accept", json={"key": free_key, "reason": " "}, headers=HEADERS
        ).status_code
        == 422
    )
    kept = client.post(
        f"{BASE}/deviations/accept",
        json={"key": free_key, "reason": "Stelle wird bald besetzt"},
        headers=HEADERS,
    ).json()
    assert kept["accepted"] and kept["accepted_reason"] == "Stelle wird bald besetzt"
    listed = _entries(client)["frei_mit_lizenz"]
    assert listed["accepted"] is True
    positions = {item["id"]: item for item in client.get(f"{BASE}/positions").json()}
    assert positions[frei["id"]]["deviations"] == []
    # Einzelheiten ändern sich (anderes Paket geplant): wieder offen
    seen = db.get(LicDeviationSeen, free_key)
    assert seen is not None
    seen.accepted_detail = "früherer Stand"
    db.commit()
    assert _entries(client)["frei_mit_lizenz"]["accepted"] is False
    # Zurücknehmen
    client.post(
        f"{BASE}/deviations/accept",
        json={"key": free_key, "reason": "Stelle wird bald besetzt"},
        headers=HEADERS,
    )
    reopened = client.post(
        f"{BASE}/deviations/reopen", json={"key": free_key}, headers=HEADERS
    ).json()
    assert reopened["accepted"] is False
    # Plan leeren
    client.post(
        f"{BASE}/deviations/fix", json={"key": free_key, "action": "plan_leeren"}, headers=HEADERS
    )
    db.expire_all()
    cleared = db.get(LicPosition, frei["id"])
    assert cleared is not None and cleared.package_ids == []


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
