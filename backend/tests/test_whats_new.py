"""„Was ist neu“: Fenster einmal je Version, „Später“ bis zur nächsten Anmeldung (höchstens
dreimal), Release Notes je Person aus- und einschalten."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_auth import ORIGIN, client_for, login_as, make_app, make_settings
from werkbank.core.models import AuditLog, User

H = {"Origin": ORIGIN}
V = "0.241.0"


def login_new(client: TestClient, whats_new: bool = True) -> None:
    response = client.post(
        "/auth/test-login",
        json={
            "oid": "neu-person",
            "name": "Nora Neu",
            "roles": ["Tools.User"],
            "whats_new": whats_new,
        },
        headers=H,
    )
    assert response.status_code == 303, response.text


@pytest.mark.db
def test_window_once_later_and_admin_switch(migrated_db: None, db_session: Session) -> None:
    person = client_for(make_app())
    login_new(person)
    assert person.get("/api/me").json()["release_notes"] is True
    assert person.get(f"/api/whats-new?version={V}").json() == {"enabled": True, "show": True}
    assert person.get("/api/whats-new?version=abc").status_code == 422

    # „Später“: erst nach der nächsten Anmeldung wieder
    assert person.post("/api/whats-new/later", json={"version": V}, headers=H).status_code == 200
    assert person.get(f"/api/whats-new?version={V}").json()["show"] is False
    login_new(person)
    assert person.get(f"/api/whats-new?version={V}").json()["show"] is True
    # Nach dem dritten „Später“ kommt es nicht wieder
    for _ in range(2):
        person.post("/api/whats-new/later", json={"version": V}, headers=H)
        login_new(person)
    assert person.get(f"/api/whats-new?version={V}").json()["show"] is False
    # Neue Version mit Highlights: wieder da; „gesehen“ beendet es
    assert person.get("/api/whats-new?version=0.244.0").json()["show"] is True
    person.post("/api/whats-new/seen", json={"version": "0.244.0"}, headers=H)
    assert person.get("/api/whats-new?version=0.244.0").json()["show"] is False

    admin = client_for(make_app(make_settings(step_up_minutes=15)))
    login_as(admin, ["Werkbank.Admin"], oid="neu-admin")
    target = db_session.scalar(select(User).where(User.entra_oid == "test:neu-person"))
    assert target is not None
    url = f"/api/admin/permissions/{target.id}/release-notes"
    assert person.put(url, json={"enabled": False}, headers=H).status_code == 403
    off = admin.put(url, json={"enabled": False}, headers=H)
    assert off.status_code == 200, off.text
    assert off.json()["release_notes"] is False
    assert person.get("/api/me").json()["release_notes"] is False
    assert person.get("/api/whats-new?version=0.245.0").json() == {"enabled": False, "show": False}
    audit = db_session.scalars(
        select(AuditLog).where(AuditLog.action == "release_notes.geaendert")
    ).all()
    assert audit[-1].details == {"eingeschaltet": False}
    assert admin.put(url, json={"enabled": True}, headers=H).json()["release_notes"] is True


@pytest.mark.db
def test_test_login_skips_window_unless_asked(migrated_db: None) -> None:
    person = client_for(make_app())
    login_new(person, whats_new=False)
    assert person.get(f"/api/whats-new?version={V}").json()["show"] is False
    login_new(person, whats_new=True)
    assert person.get(f"/api/whats-new?version={V}").json()["show"] is True
