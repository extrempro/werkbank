"""Assistent für neue Ticket-Bereiche: Gruppe der Ticket-Postfächer, Postfach nachschlagen,
PowerShell-Befehle (sicher maskiert) und Verbindung prüfen."""

from typing import Any

import pytest
from sqlalchemy.orm import Session

from tests.test_tickets import SETTINGS, areas, client_for, db  # noqa: F401  (Fixtures)
from werkbank.core.app_settings import set_setting
from werkbank.modules.inventory.people import PeopleError, Person, get_people_finder
from werkbank.modules.tickets.mailbox_setup import GROUP_KEY, mailbox_script, ps_text
from werkbank.modules.tickets.models import TicketArea

pytestmark = pytest.mark.db


def test_ps_text_escapes_quotes_and_controls() -> None:
    assert ps_text("Ticket-Postfaecher") == "'Ticket-Postfaecher'"
    assert ps_text("a'b") == "'a''b'"
    # Typografische Anführungszeichen liest PowerShell ebenfalls als einfache Anführungszeichen
    assert ps_text("a\u2019b\u2018c") == "'a\u2019\u2019b\u2018\u2018c'"
    assert ps_text("x\ny\r$(Remove-Item)") == "'xy$(Remove-Item)'"
    assert ps_text("a\x00b\x1fc\x7fd\u2028e\u2029f") == "'abcdef'"


def test_script_with_previous_and_placeholders() -> None:
    script = mailbox_script(
        group="",
        app_id="",
        mailbox="neu@example.com",
        previous="alt@example.com",
        area_name="IT\nRemove-Item C:\\",
    )
    lines = script.splitlines()
    assert lines[0] == "# Werkbank: Postfach für den Ticket-Bereich „IT Remove-Item C:\\“ freigeben"
    assert "Connect-ExchangeOnline" in lines
    assert (
        "Add-DistributionGroupMember -Identity '<Name der Gruppe der Ticket-Postfächer>' "
        "-Member 'neu@example.com'"
    ) in lines
    assert any(
        line.startswith("Remove-DistributionGroupMember") and "'alt@example.com'" in line
        for line in lines
    )
    assert any(
        "Test-ServicePrincipalAuthorization -Identity '<Anwendungs-ID" in line for line in lines
    )
    # Ohne Wechsel kein Entfernen
    plain = mailbox_script(
        group="G", app_id="app", mailbox="a@example.com", previous="A@example.com"
    )
    assert "Remove-DistributionGroupMember" not in plain


def test_setup_and_script_need_manager(db: Session, areas: dict[str, int]) -> None:  # noqa: F811
    editor = client_for("Max Muster")
    assert editor.get(f"{SETTINGS}/mailbox-setup").status_code == 403
    assert (
        editor.post(f"{SETTINGS}/mailbox-script", json={"mailbox": "a@example.com"}).status_code
        == 403
    )
    manager = client_for("Vera Verwaltung", ["Tickets.Verwaltung"])
    saved = manager.put(f"{SETTINGS}/mailbox-setup", json={"group": "Ticket-Postfaecher"})
    assert saved.json()["group"] == "Ticket-Postfaecher"
    bad = manager.put(f"{SETTINGS}/mailbox-setup", json={"group": "a\nb"})
    assert bad.status_code == 422
    script = manager.post(
        f"{SETTINGS}/mailbox-script", json={"mailbox": "neu@example.com", "area_name": "Neu"}
    ).json()
    assert script["group_missing"] is False
    assert "-Identity 'Ticket-Postfaecher' -Member 'neu@example.com'" in script["script"]
    invalid = manager.post(f"{SETTINGS}/mailbox-script", json={"mailbox": "kein postfach"})
    assert invalid.status_code == 422


def test_area_script_after_mailbox_change(db: Session, areas: dict[str, int]) -> None:  # noqa: F811
    set_setting(db, GROUP_KEY, {"group": "Ticket-Postfaecher"}, None)
    db.commit()
    manager = client_for("Vera Verwaltung", ["Tickets.Verwaltung"])
    changed = manager.put(
        f"{SETTINGS}/areas/{areas['it']}",
        json={"name": "IT", "mailbox": "it-neu@example.com", "active": True},
    )
    assert changed.status_code == 200, changed.text
    script = manager.get(f"{SETTINGS}/areas/{areas['it']}/mailbox-script").json()
    assert script["previous"] == "it@example.com"
    assert "-Member 'it@example.com' -Confirm:$false" in script["script"]
    # Nutzt ein anderer Bereich das alte Postfach, bleibt es in der Gruppe
    manager.put(
        f"{SETTINGS}/areas/{areas['ht']}",
        json={"name": "Haustechnik", "mailbox": "it@example.com", "active": True},
    )
    again = manager.get(f"{SETTINGS}/areas/{areas['it']}/mailbox-script").json()
    assert again["previous"] == "" and "Remove-DistributionGroupMember" not in again["script"]


def test_lookup_and_check(db: Session, areas: dict[str, int]) -> None:  # noqa: F811
    manager = client_for("Vera Verwaltung", ["Tickets.Verwaltung"])
    found = [
        Person(
            oid="o1",
            name="Postfach IT",
            upn="it@example.com",
            department="",
            job_title="",
            enabled=False,
            mail="it@example.com",
        )
    ]

    def finder(query: str) -> list[Person]:
        return found

    app: Any = manager.app
    app.dependency_overrides[get_people_finder] = lambda: finder
    hit = manager.get(f"{SETTINGS}/mailbox-lookup", params={"address": "IT@example.com"}).json()
    assert hit == {"status": "vorhanden", "name": "Postfach IT", "used_by": "IT"}
    missing = manager.get(f"{SETTINGS}/mailbox-lookup", params={"address": "neu@example.com"})
    assert missing.json()["status"] == "fehlt"

    def broken(query: str) -> list[Person]:
        raise PeopleError("nicht eingerichtet")

    app.dependency_overrides[get_people_finder] = lambda: broken
    unknown = manager.get(f"{SETTINGS}/mailbox-lookup", params={"address": "neu@example.com"})
    assert unknown.json()["status"] == "unbekannt"

    # Verbindung prüfen: Testumgebung erreicht jedes Postfach; Bereich ohne Postfach 409
    check = manager.post(f"{SETTINGS}/areas/{areas['it']}/mailbox-check")
    assert check.status_code == 200 and check.json()["ok"] is True
    assert db.get(TicketArea, areas["it"]) is not None
    assert manager.post(f"{SETTINGS}/areas/{areas['ht']}/mailbox-check").status_code == 409
    # Bereichsverwaltung darf prüfen, wer nur bearbeitet nicht
    assert (
        client_for("Ina Beispiel").post(f"{SETTINGS}/areas/{areas['it']}/mailbox-check").status_code
        == 200
    )
    assert (
        client_for("Max Muster").post(f"{SETTINGS}/areas/{areas['it']}/mailbox-check").status_code
        == 403
    )
