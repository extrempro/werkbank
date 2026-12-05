"""ACL-Simulator: Matrix als Excel."""

import io
import zipfile

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS
from tests.test_tools_account import tools_client
from werkbank.core.models import AuditLog

URL = "/api/tools/acl/matrix.xlsx"

BODY = {
    "name": "Beispiel",
    "platform": "windows",
    "network": True,
    "folders": ["\\\\server-a\\Ablage", "\\\\server-a\\Ablage\\Einkauf"],
    "rows": [
        {"person": "Ina Beispiel", "levels": ["list", "none"]},
        {"person": "Max Muster", "levels": ["list", "read"]},
    ],
}


@pytest.mark.db
def test_only_with_role(migrated_db: None) -> None:
    client = tools_client("acl-ohne", ["Budget.Reader"])
    assert client.post(URL, json=BODY, headers=HEADERS).status_code == 403


@pytest.mark.db
def test_export_builds_workbook_and_audits_without_content(
    migrated_db: None, db_session: Session
) -> None:
    client = tools_client("acl-export")
    response = client.post(URL, json=BODY, headers=HEADERS)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        text = "".join(
            archive.read(name).decode() for name in archive.namelist() if name.endswith(".xml")
        )
    assert "Ina Beispiel" in text and "Auflisten" in text and "Kein Zugriff" in text
    entry = db_session.scalars(
        select(AuditLog)
        .where(AuditLog.action == "tools.acl_matrix_export")
        .order_by(AuditLog.id.desc())
    ).first()
    assert entry is not None
    assert entry.details == {"plattform": "windows", "ordner": 2, "personen": 2}
    assert "Ina" not in str(entry.details)


@pytest.mark.db
def test_rejects_bad_shape(migrated_db: None) -> None:
    client = tools_client("acl-falsch")
    bad_width = {**BODY, "rows": [{"person": "Ina", "levels": ["list"]}]}
    assert client.post(URL, json=bad_width, headers=HEADERS).status_code == 422
    bad_level = {**BODY, "rows": [{"person": "Ina", "levels": ["list", "alles"]}]}
    assert client.post(URL, json=bad_level, headers=HEADERS).status_code == 422
    extra = {**BODY, "inhalt": "x"}
    assert client.post(URL, json=extra, headers=HEADERS).status_code == 422
    too_big = {
        **BODY,
        "folders": [f"/srv/{i}" for i in range(2000)],
        "rows": [{"person": f"P{i}", "levels": ["none"] * 2000} for i in range(101)],
    }
    assert client.post(URL, json=too_big, headers=HEADERS).status_code == 422
