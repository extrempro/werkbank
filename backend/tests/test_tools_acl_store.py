"""ACL-Simulator: eigene Szenarien speichern, Verlauf, Zurückholen, Aufräumen."""

import copy
import json
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS
from tests.test_tools_account import tools_client
from werkbank.core.models import AuditLog, User
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.people import PeopleError, Person
from werkbank.modules.tools.acl_store import MAX_VERSIONS, cleanup_scenarios
from werkbank.modules.tools.models import AclOwnerState, AclScenario, AclScenarioVersion

BASE = "/api/tools/acl/scenarios"
EXAMPLE: dict[str, Any] = json.loads(
    (Path(__file__).parent / "fixtures" / "acl_beispiel.json").read_text()
)


def scenario(name: str = "Mein Szenario") -> dict[str, Any]:
    content = copy.deepcopy(EXAMPLE)
    content["name"] = name
    return content


@pytest.fixture
def db(migrated_db: None, db_session: Session) -> Session:
    db_session.execute(delete(AclScenario))
    db_session.execute(delete(AclOwnerState))
    db_session.commit()
    return db_session


@pytest.mark.db
def test_only_with_role(db: Session) -> None:
    client = tools_client("acl-ohne-rolle", ["Budget.Reader"])
    assert client.get(BASE).status_code == 403
    assert client.post(BASE, json={"content": scenario()}, headers=HEADERS).status_code == 403


@pytest.mark.db
def test_save_list_versions_restore_delete(db: Session) -> None:
    client = tools_client("acl-eigen")
    created = client.post(BASE, json={"content": scenario()}, headers=HEADERS)
    assert created.status_code == 201
    first = created.json()
    assert first["revision"] == 1 and first["name"] == "Mein Szenario"
    sid = first["id"]

    changed = scenario("Umbenannt")
    saved = client.put(
        f"{BASE}/{sid}", json={"content": changed, "revision": 1}, headers=HEADERS
    ).json()
    assert saved["revision"] == 2 and saved["name"] == "Umbenannt"
    # veralteter Stand → 409
    stale = client.put(f"{BASE}/{sid}", json={"content": changed, "revision": 1}, headers=HEADERS)
    assert stale.status_code == 409

    listed = client.get(BASE).json()
    assert [row["name"] for row in listed] == ["Umbenannt"]
    assert "content" not in listed[0]

    versions = client.get(f"{BASE}/{sid}/versions").json()
    assert [v["revision"] for v in versions] == [2, 1]
    restored = client.post(
        f"{BASE}/{sid}/versions/{versions[1]['id']}/restore", headers=HEADERS
    ).json()
    assert restored["name"] == "Mein Szenario" and restored["revision"] == 3
    assert (
        client.post(
            f"{BASE}/{sid}/versions/{versions[0]['id']}/restore", headers=HEADERS
        ).status_code
        == 200
    )

    assert client.delete(f"{BASE}/{sid}", headers=HEADERS).json() == {"deleted": True}
    assert client.get(f"{BASE}/{sid}").status_code == 404
    assert db.scalar(select(func.count()).select_from(AclScenarioVersion)) == 0

    actions = db.scalars(
        select(AuditLog.details).where(AuditLog.action.like("tools.acl_szenario_%"))
    ).all()
    assert actions and all("Umbenannt" not in json.dumps(d) for d in actions)


@pytest.mark.db
def test_keeps_twenty_versions(db: Session) -> None:
    client = tools_client("acl-versionen")
    row = client.post(BASE, json={"content": scenario()}, headers=HEADERS).json()
    revision = row["revision"]
    for index in range(MAX_VERSIONS + 3):
        row = client.put(
            f"{BASE}/{row['id']}",
            json={"content": scenario(f"Stand {index}"), "revision": revision},
            headers=HEADERS,
        ).json()
        revision = row["revision"]
    versions = client.get(f"{BASE}/{row['id']}/versions").json()
    assert len(versions) == MAX_VERSIONS
    assert versions[0]["revision"] == revision


@pytest.mark.db
def test_foreign_scenarios_are_not_found(db: Session) -> None:
    owner = tools_client("acl-besitzerin")
    sid = owner.post(BASE, json={"content": scenario()}, headers=HEADERS).json()["id"]
    other = tools_client("acl-fremd")
    assert other.get(BASE).json() == []
    assert other.get(f"{BASE}/{sid}").status_code == 404
    assert other.get(f"{BASE}/{sid}/versions").status_code == 404
    assert (
        other.put(
            f"{BASE}/{sid}", json={"content": scenario(), "revision": 1}, headers=HEADERS
        ).status_code
        == 404
    )
    assert other.delete(f"{BASE}/{sid}", headers=HEADERS).status_code == 404


@pytest.mark.db
def test_rejects_invalid_content(db: Session) -> None:
    client = tools_client("acl-ungueltig")
    bad = scenario()
    bad["nodes"] = []
    response = client.post(BASE, json={"content": bad}, headers=HEADERS)
    assert response.status_code == 422
    assert response.json()["detail"]["errors"]
    extra = scenario()
    extra["geheim"] = "x"
    assert client.post(BASE, json={"content": extra}, headers=HEADERS).status_code == 422


def _person(oid: str, enabled: bool) -> Person:
    return Person(oid=oid, name="", upn="", department="", job_title="", enabled=enabled)


@pytest.mark.db
def test_cleanup_deleted_now_disabled_after_30_days(db: Session) -> None:
    for oid in ("acl-aktiv", "acl-aus", "acl-weg"):
        tools_client(oid).post(BASE, json={"content": scenario()}, headers=HEADERS)
    users = {u.entra_oid: u.id for u in db.scalars(select(User)).all()}
    states = {"test:acl-aktiv": True, "test:acl-aus": False}

    def lookup(oid: str) -> Person | None:
        return _person(oid, states[oid]) if oid in states else None

    def count(oid: str) -> int:
        return (
            db.scalar(
                select(func.count())
                .select_from(AclScenario)
                .where(AclScenario.user_id == users[f"test:{oid}"])
            )
            or 0
        )

    now = now_utc()
    assert cleanup_scenarios(db, lookup, now) == 1
    assert count("acl-weg") == 0 and count("acl-aus") == 1 and count("acl-aktiv") == 1
    assert cleanup_scenarios(db, lookup, now + timedelta(days=29)) == 0
    assert cleanup_scenarios(db, lookup, now + timedelta(days=30)) == 1
    assert count("acl-aus") == 0 and count("acl-aktiv") == 1


@pytest.mark.db
def test_cleanup_reactivated_and_entra_error(db: Session) -> None:
    tools_client("acl-wieder").post(BASE, json={"content": scenario()}, headers=HEADERS)
    state = {"enabled": False}
    now = now_utc()
    cleanup_scenarios(db, lambda oid: _person(oid, state["enabled"]), now)
    state["enabled"] = True
    cleanup_scenarios(db, lambda oid: _person(oid, state["enabled"]), now + timedelta(days=10))
    state["enabled"] = False
    # neue Frist ab erneuter Deaktivierung
    assert cleanup_scenarios(db, lambda oid: _person(oid, False), now + timedelta(days=31)) == 0

    def broken(oid: str) -> Person | None:
        raise PeopleError("nicht erreichbar")

    assert cleanup_scenarios(db, broken, now + timedelta(days=90)) == 0
    assert db.scalar(select(func.count()).select_from(AclScenario)) == 1
