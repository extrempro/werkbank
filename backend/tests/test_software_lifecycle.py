"""Software: Nachweise, Außer Betrieb mit offenen Punkten, Löschen, Listen leeren, Zertifikate,
Benachrichtigungen."""

import json
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import quote

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_budget import HEADERS
from tests.test_m365_api import client_for
from tests.test_software import contract
from werkbank.config import Settings
from werkbank.modules.budget.models import BudgetContact, BudgetContract, BudgetPartner
from werkbank.modules.software.lifecycle_api import clear_job
from werkbank.modules.software.models import Software, SoftwareDecision, SoftwareQuota, SoftwareUser
from werkbank.modules.software.notifications import software_notifications
from werkbank.modules.tenant.models import TenantCredential

BASE = "/api/software"
MANAGER = ["Software.Reader", "Software.Manager"]
READER = ["Software.Reader"]
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"
APP_ID = "1a2b3c4d-0000-4000-8000-00000000abcd"


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        db_session.execute(delete(Software))
        db_session.execute(delete(TenantCredential).where(TenantCredential.app_id == APP_ID))
        db_session.execute(delete(BudgetContract))
        db_session.execute(delete(BudgetContact))
        db_session.execute(delete(BudgetPartner))
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


def clients(tmp_path: Path) -> tuple[TestClient, TestClient]:
    config = {"software_documents_dir": tmp_path}
    return (
        client_for(MANAGER, "00000000-0000-0000-0000-0000000000b1", **config),
        client_for(READER, "00000000-0000-0000-0000-0000000000b2", **config),
    )


def create(client: TestClient, **extra: Any) -> dict[str, Any]:
    body: dict[str, Any] = {"name": "Zeiterfassung Plus", "kind": "cloud", **extra}
    response = client.post(BASE, json=body, headers=HEADERS)
    assert response.status_code == 201, response.text
    data: dict[str, Any] = response.json()
    return data


def upload(client: TestClient, sid: int, data: bytes = PDF, **meta: Any) -> Any:
    info = {"kind": "lizenz", "title": "Lizenzzertifikat", "happened_on": "2026-12-02", **meta}
    return client.post(
        f"{BASE}/{sid}/evidence",
        content=data,
        headers={
            **HEADERS,
            "Content-Type": "application/octet-stream",
            "X-Nachweis": quote(json.dumps(info)),
            "X-Dateiname": quote("lizenz.pdf"),
        },
    )


def test_evidence(db: Session, tmp_path: Path) -> None:
    manager, reader = clients(tmp_path)
    sid = create(manager)["id"]
    assert upload(reader, sid).status_code == 403
    assert upload(manager, sid, data=b"<svg></svg>").status_code == 415
    assert upload(manager, sid, kind="unbekannt").status_code == 422
    created = upload(manager, sid)
    assert created.status_code == 201, created.text
    entry = created.json()[0]
    assert entry["preview"] == "pdf"
    assert entry["created_by_name"] == "Rita Reviewer"
    assert len(list((tmp_path / "nachweise").iterdir())) == 1
    assert reader.get(f"{BASE}/{sid}/evidence").json()[0]["title"] == "Lizenzzertifikat"
    view = reader.get(f"{BASE}/{sid}/evidence/{entry['id']}/file?view=true")
    assert view.status_code == 200
    assert view.headers["content-disposition"].startswith("inline")
    assert view.headers["x-content-type-options"] == "nosniff"
    assert manager.get(f"{BASE}/{sid}").json()["counts"]["evidence"] == 1
    changed = manager.put(
        f"{BASE}/{sid}/evidence/{entry['id']}",
        json={"kind": "vertrag", "title": "AV-Vertrag", "happened_on": "2024-01-15"},
        headers=HEADERS,
    )
    assert changed.json()[0]["kind"] == "vertrag"
    other = create(manager, name="Andere")["id"]
    assert manager.get(f"{BASE}/{other}/evidence/{entry['id']}/file").status_code == 404
    assert reader.delete(f"{BASE}/{sid}/evidence/{entry['id']}", headers=HEADERS).status_code == 403
    assert manager.delete(f"{BASE}/{sid}/evidence/{entry['id']}", headers=HEADERS).json() == []
    assert list((tmp_path / "nachweise").iterdir()) == []


def test_retire_check_delete_and_clear(db: Session, tmp_path: Path) -> None:
    manager, reader = clients(tmp_path)
    sid = create(manager)["id"]
    row = contract(db)
    manager.put(
        f"{BASE}/{sid}/budget", json={"link": "vertrag", "contract_id": row.id}, headers=HEADERS
    )
    check = manager.get(f"{BASE}/{sid}/retire-check")
    assert check.status_code == 200
    assert any("Wartung Zeiterfassung" in p for p in check.json()["open_points"])
    assert check.json()["delete_blockers"] == ["Vertrag „Wartung Zeiterfassung“ im IT-Budget"]
    assert reader.get(f"{BASE}/{sid}/retire-check").status_code == 403
    assert manager.delete(f"{BASE}/{sid}", headers=HEADERS).status_code == 409

    # Ohne Verknüpfung lässt sich löschen; die Nachweise gehen mit
    loose = create(manager, name="Fehleintrag")["id"]
    upload(manager, loose)
    assert reader.delete(f"{BASE}/{loose}", headers=HEADERS).status_code == 403
    assert manager.delete(f"{BASE}/{loose}", headers=HEADERS).json() == {"deleted": True}
    assert manager.get(f"{BASE}/{loose}").status_code == 404
    assert list((tmp_path / "nachweise").iterdir()) == []

    # Außer Betrieb vor 13 Monaten: der Auftrag leert die Liste, die Zahl bleibt
    quota = db.scalar(select(SoftwareQuota).where(SoftwareQuota.software_id == sid))
    assert quota is not None
    db.add(SoftwareUser(quota_id=quota.id, oid="44444444-4444-4444-4444-4444444444a1", name="A"))
    db.add(
        SoftwareDecision(
            quota_id=quota.id,
            oid="44444444-4444-4444-4444-4444444444a1",
            kind="nur_liste",
            reason="Vertretung",
        )
    )
    db.commit()
    retired = manager.post(
        f"{BASE}/{sid}/retire",
        json={"retired_on": (date.today() - timedelta(days=400)).isoformat()},
        headers=HEADERS,
    )
    assert retired.status_code == 200, retired.text
    clear_job(db, Settings(), {})
    db.expire_all()
    software = db.get(Software, sid)
    assert software is not None
    assert software.users_cleared_count == 1
    assert db.scalar(select(SoftwareUser).where(SoftwareUser.quota_id == quota.id)) is None
    assert db.scalar(select(SoftwareDecision).where(SoftwareDecision.quota_id == quota.id)) is None
    # Danach kommt niemand mehr dazu, sonst bliebe die Person für immer stehen
    late = manager.post(
        f"{BASE}/{sid}/quotas/{quota.id}/persons",
        json={"people": [{"oid": "44444444-4444-4444-4444-4444444444a1", "name": "A"}]},
        headers=HEADERS,
    )
    assert late.status_code == 409
    assert manager.post(f"{BASE}/{sid}/reactivate", headers=HEADERS).status_code == 409


def test_credentials_and_notifications(db: Session, tmp_path: Path) -> None:
    manager, reader = clients(tmp_path)
    sid = create(manager, entra_app_id=APP_ID)["id"]
    now = datetime.now(UTC)
    db.add(
        TenantCredential(
            owner_kind="sso",
            owner_id="22222222-2222-2222-2222-222222222222",
            app_id=APP_ID.upper(),
            owner_name="Zeiterfassung Plus",
            kind="zertifikat",
            key_id="k1",
            name="SAML",
            expires_at=now + timedelta(days=5),
        )
    )
    row = contract(db)
    # Kündigungsfrist in wenigen Tagen
    row.ends_on = date.today() + timedelta(days=90)
    row.renewal_months = None
    db.commit()
    manager.put(
        f"{BASE}/{sid}/budget", json={"link": "vertrag", "contract_id": row.id}, headers=HEADERS
    )
    data = reader.get(f"{BASE}/{sid}/credentials").json()
    assert data["can_open"] is False
    assert [(c["kind"], c["level"]) for c in data["items"]] == [("zertifikat", "dringend")]

    events = list(software_notifications(db, Settings(), now))
    kinds = {e.kind for e in events}
    assert "software.zertifikat" in kinds
    assert "software.kuendigung" in kinds
    assert all("Zeiterfassung Plus" in e.title for e in events)

    manager.post(f"{BASE}/{sid}/retire", json={}, headers=HEADERS)
    assert list(software_notifications(db, Settings(), now)) == []
