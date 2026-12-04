from datetime import date

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.xlsx_util import sheet_rows
from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.audit_api import safe_cell
from werkbank.core.models import AuditLog
from werkbank.core.xlsx import XLSX_TYPE
from werkbank.main import create_app

ORIGIN = "https://testserver"


def make_app() -> FastAPI:
    settings = Settings(public_url=ORIGIN, environment="test", enable_test_login=True)
    return create_app(settings)


def login(roles: list[str], oid: str, name: str = "Ada Admin") -> TestClient:
    client = TestClient(make_app(), base_url=ORIGIN, follow_redirects=False)
    response = client.post(
        "/auth/test-login",
        json={"oid": oid, "name": name, "roles": roles},
        headers={"Origin": ORIGIN},
    )
    assert response.status_code == 303
    return client


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("=SUMME(A1)", "'=SUMME(A1)"),
        ("+49", "'+49"),
        ("-1", "'-1"),
        ("@cmd", "'@cmd"),
        ("normal", "normal"),
        (None, ""),
        (5, "5"),
    ],
)
def test_safe_cell(value: object, expected: str) -> None:
    assert safe_cell(value) == expected


def test_audit_requires_login() -> None:
    client = TestClient(make_app(), base_url=ORIGIN)
    assert client.get("/api/audit").status_code == 401


@pytest.mark.db
def test_audit_forbidden_for_other_roles(migrated_db: None) -> None:
    client = login(["Config.Reader"], "audit-leser")
    assert client.get("/api/audit").status_code == 403
    assert client.get("/api/audit/export.xlsx").status_code == 403
    assert client.get("/api/admin/permissions").status_code == 403


@pytest.mark.db
def test_audit_list_and_filter(migrated_db: None, db_session: Session) -> None:
    write_audit(db_session, module="evergreen", action="vorgang.test", note="x")
    db_session.commit()
    client = login(["Werkbank.Admin"], "audit-auditor", "Ada Admin")

    everything = client.get("/api/audit").json()
    actions = [entry["action"] for entry in everything["entries"]]
    assert "anmeldung.erfolgreich" in actions
    assert "vorgang.test" in actions

    filtered = client.get("/api/audit", params={"module": "evergreen"}).json()
    assert {entry["module"] for entry in filtered["entries"]} == {"evergreen"}

    future = client.get("/api/audit", params={"since": "2999-01-01"}).json()
    assert future["entries"] == []

    page = client.get("/api/audit", params={"limit": 1}).json()
    assert len(page["entries"]) == 1
    assert page["has_more"] is True


@pytest.mark.db
def test_audit_export_is_excel_and_logged(migrated_db: None, db_session: Session) -> None:
    write_audit(db_session, module="kern", action="=gefaehrlich")
    db_session.commit()
    client = login(["Werkbank.Admin"], "audit-export")
    response = client.get("/api/audit/export.xlsx", params={"until": date.today().isoformat()})
    assert response.status_code == 200
    assert response.headers["content-type"] == XLSX_TYPE
    assert "attachment" in response.headers["content-disposition"]
    rows = sheet_rows(response.content)
    assert rows[0][0] == "Zeitpunkt (UTC)"
    # Als Text in der Zelle, nie als Formel
    assert any("=gefaehrlich" in row for row in rows[1:])
    assert b"<f>" not in response.content
    exports = db_session.scalars(select(AuditLog).where(AuditLog.action == "audit.export")).all()
    assert exports


@pytest.mark.db
def test_audit_shows_truncated_origin(migrated_db: None, db_session: Session) -> None:
    write_audit(db_session, module="kern", action="test.herkunft", ip="203.0.113.77")
    db_session.commit()
    client = login(["Werkbank.Admin"], "audit-herkunft")
    entries = client.get("/api/audit", params={"action": "test.herkunft"}).json()["entries"]
    assert entries[0]["origin"] == "203.0.113.0/24"
    export = client.get("/api/audit/export.xlsx", params={"action": "test.herkunft"})
    rows = sheet_rows(export.content)
    assert rows[0][-1] == "Herkunft (gekürzte IP)"
    assert rows[1][-1] == "203.0.113.0/24"


@pytest.mark.db
def test_audit_sorts_and_groups(migrated_db: None, db_session: Session) -> None:
    write_audit(db_session, module="evergreen", action="aaa.erster", note="x")
    write_audit(db_session, module="evergreen", action="zzz.letzter", note="x")
    db_session.commit()
    client = login(["Werkbank.Admin"], "audit-sortierer", "Ada Admin")
    params = {"module": "evergreen"}
    newest = client.get("/api/audit", params=params).json()["entries"]
    assert newest[0]["id"] > newest[-1]["id"]
    by_action = client.get("/api/audit", params={**params, "sort": "aktion-auf"}).json()
    actions = [entry["action"] for entry in by_action["entries"]]
    assert actions == sorted(actions)
    grouped = client.get("/api/audit", params={"group": "modul", "limit": 1}).json()
    modules = [group["key"] for group in grouped["groups"]]
    assert modules == sorted(modules)
    assert "evergreen" in modules
    assert all(group["count"] > 0 for group in grouped["groups"])
    # Gruppe „Person“ über die verknüpfte Person; Einträge ohne Person zuletzt
    people = client.get("/api/audit", params={"group": "person"}).json()["groups"]
    assert people[-1]["key"] == ""
    assert client.get("/api/audit", params={"sort": "aktion"}).status_code == 422
