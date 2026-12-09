"""Farbthemes: Standard und Wahl aus der Verwaltung, eigenes Theme je Person."""

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_auth import ORIGIN, client_for, login_as, make_app, make_settings
from werkbank.core.color_themes import SETTING_KEY
from werkbank.core.models import AppSetting, AuditLog

HEADERS = {"Origin": ORIGIN}
ADMIN = "/api/admin/branding/themes"
OWN = "/api/me/color-theme"


@pytest.fixture
def clean(migrated_db: None, db_session: Session) -> Session:
    db_session.execute(delete(AppSetting).where(AppSetting.key == SETTING_KEY))
    db_session.commit()
    return db_session


@pytest.mark.db
def test_personal_theme_follows_admin_choice(clean: Session) -> None:
    person = client_for(make_app())
    login_as(person, ["Config.Reader"], oid="farben-person")
    assert person.get("/api/me").json()["color_theme"] is None
    saved = person.put(OWN, json={"color_theme": "petrol"}, headers=HEADERS)
    assert saved.status_code == 200 and saved.json() == {"color_theme": "petrol"}
    assert person.get("/api/me").json()["color_theme"] == "petrol"
    assert person.put(OWN, json={"color_theme": "lila"}, headers=HEADERS).status_code == 422
    assert person.put(OWN, json={"color_theme": "petrol"}).status_code == 403

    admin = client_for(make_app())
    login_as(admin, ["Werkbank.Admin"], oid="farben-admin")
    body = {"default": "graphit", "choice": False}
    assert person.put(ADMIN, json=body, headers=HEADERS).status_code == 403
    changed = admin.put(ADMIN, json=body, headers=HEADERS)
    assert changed.status_code == 200, changed.text
    branding = client_for(make_app()).get("/api/branding").json()
    assert branding["color_theme"] == "graphit" and branding["color_theme_choice"] is False
    # Abgeschaltet: eigene Wahl gilt nicht mehr, neue Wahl wird abgelehnt, zurücksetzen geht
    assert person.get("/api/me").json()["color_theme"] is None
    assert person.put(OWN, json={"color_theme": "aubergine"}, headers=HEADERS).status_code == 409
    assert person.put(OWN, json={"color_theme": None}, headers=HEADERS).status_code == 200
    audit = clean.scalar(
        select(AuditLog).where(AuditLog.action == "einstellungen.farbthemes_geaendert")
    )
    assert audit is not None and audit.details == body


@pytest.mark.db
def test_admin_needs_recent_login(clean: Session) -> None:
    stale = client_for(make_app(make_settings(step_up_minutes=0)))
    login_as(stale, ["Werkbank.Admin"], oid="farben-admin")
    response = stale.put(ADMIN, json={"default": "petrol", "choice": True}, headers=HEADERS)
    assert response.status_code == 403
