"""Profilseite einer Person und Profilbild über die Objekt-ID."""

from typing import cast

import pytest
from fastapi import FastAPI
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_m365_api import client_for
from tests.test_tickets import BASE, areas, db, new_ticket, oid_of
from tests.test_tickets import client_for as ticket_client
from werkbank.core.models import User, UserAvatar
from werkbank.modules.inventory.people import PeopleError, Person, get_person_lookup

__all__ = ["areas", "db"]

pytestmark = pytest.mark.db

GUID = "12345678-1234-1234-1234-123456789abc"


def test_profile_from_entra_and_fallback(db: Session) -> None:
    reader = client_for(["Evergreen.Reader"], "profil-leser")
    person = Person(
        oid=GUID,
        name="Ina Beispiel",
        upn="ina@example.com",
        department="IT",
        job_title="Systemadministration",
        enabled=True,
        mail="ina@example.com",
        phone="+49 40 000000-12",
    )
    overrides = cast(FastAPI, reader.app).dependency_overrides
    overrides[get_person_lookup] = lambda: lambda oid: person if oid == GUID else None
    data = reader.get(f"/api/personen/{GUID.upper()}").json()
    assert data["name"] == "Ina Beispiel" and data["department"] == "IT"
    assert data["phone"] == "+49 40 000000-12" and data["from_entra"] is True
    assert data["werkbank_user"] is False and data["avatar_url"] is None
    assert reader.get("/api/personen/00000000-0000-0000-0000-000000000000").status_code == 404
    assert reader.get("/api/personen/<script>").status_code in (404, 422)

    # Entra nicht erreichbar: Name aus der Werkbank, wenn die Person sich angemeldet hat
    def broken(oid: str) -> Person | None:
        raise PeopleError("aus")

    overrides[get_person_lookup] = lambda: broken
    me = reader.get("/api/personen/test:profil-leser").json()
    assert me["from_entra"] is False and me["werkbank_user"] is True and me["me"] is True
    assert me["name"] == "Rita Reviewer"


def test_avatar_by_oid(db: Session) -> None:
    reader = client_for(["Evergreen.Reader"], "bild-leser")
    missing = reader.get("/api/personen/test:bild-leser/bild")
    assert missing.status_code == 404 and "max-age" in missing.headers["cache-control"]
    user = db.scalar(select(User).where(User.entra_oid == "test:bild-leser"))
    assert user is not None
    db.execute(delete(UserAvatar).where(UserAvatar.user_id == user.id))
    db.add(UserAvatar(user_id=user.id, content_type="image/png", data=b"\x89PNG", etag="abc"))
    db.commit()
    found = reader.get("/api/personen/test:bild-leser/bild")
    assert found.status_code == 200 and found.content == b"\x89PNG"
    assert found.headers["content-type"] == "image/png"
    db.execute(delete(UserAvatar).where(UserAvatar.user_id == user.id))
    db.commit()


def test_tickets_on_profile_only_with_shared_area(db: Session, areas: dict[str, int]) -> None:
    max_ = ticket_client("Max Muster")
    olga = ticket_client("Olga Ober")
    hans = ticket_client("Hans Haus")
    number = new_ticket(max_, areas["it"])["number"]
    max_.post(f"{BASE}/bulk/apply", json={"numbers": [number], "field": "assignee", "value": "ich"})
    data = olga.get(f"{BASE}/personen/{oid_of('Max Muster')}").json()
    assert [area["name"] for area in data["areas"]] == ["IT"]
    assert data["areas"][0]["open"] == 1 and data["areas"][0]["role"] == "Bearbeiten"
    # Hans aus der Haustechnik teilt keinen Bereich mit Max
    assert hans.get(f"{BASE}/personen/{oid_of('Max Muster')}").status_code == 404
