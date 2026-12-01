"""Mehrfachbearbeitung und Excel-Export der Stellen."""

import io
import zipfile
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_licensing import BASE, GROUP_FULL, HEADERS, FakeDirectory, post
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
    org = post(client, "/orgs", {"name": "Organisation A"})[0]
    ids = [
        post(
            client,
            "/positions",
            {"org_id": org["id"], "title": f"Stelle {n}", "department": "Fachgruppe A"},
        )["id"]
        for n in range(3)
    ]
    client.put(
        f"{BASE}/positions/{ids[0]}",
        json={"org_id": org["id"], "title": "Stelle 0", "package_id": full["id"]},
        headers=HEADERS,
    )

    body = {"ids": ids, "action": "setzen", "field": "package_id", "value": str(full["id"])}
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
    assert db.get(LicPosition, ids[1]).package_id is None  # type: ignore[union-attr]

    done = client.post(f"{BASE}/positions/bulk/apply", json=body, headers=HEADERS).json()
    assert done == {"affected": 2, "unchanged": 1}
    db.expire_all()
    assert {db.get(LicPosition, i).package_id for i in ids} == {full["id"]}  # type: ignore[union-attr]
    events = db.scalars(
        select(LicPositionEvent.text).where(LicPositionEvent.position_id == ids[1])
    ).all()
    assert any("mehrere Stellen" in text for text in events)
    assert db.scalar(select(AuditLog.id).where(AuditLog.action == "lizenzen.stellen_mehrfach"))

    # Textfeld, unbekanntes Paket, fehlendes Feld, fremde ID
    text = {"ids": ids, "action": "setzen", "field": "department", "value": " Fachgruppe B "}
    assert client.post(f"{BASE}/positions/bulk/apply", json=text, headers=HEADERS).json() == {
        "affected": 3,
        "unchanged": 0,
    }
    bad = {"ids": ids, "action": "setzen", "field": "package_id", "value": "999999"}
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
    assert "Geplantes Paket" in sheet and "Stelle 0" in sheet and "Stelle 2" not in sheet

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
    assert preview["groups"] == [{"kind": "loeschen", "count": 3, "reason": ""}]
    assert client.post(f"{BASE}/positions/bulk/apply", json=delete, headers=HEADERS).json() == {
        "affected": 3,
        "unchanged": 0,
    }
    db.expire_all()
    assert db.scalars(select(LicPosition).where(LicPosition.id.in_(ids))).all() == []
