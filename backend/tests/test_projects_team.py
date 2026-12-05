"""IT-Projekte: Rechte je Projekt, Module, Ansprechpartner aus dem IT-Budget und Nachweise."""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any, cast
from urllib.parse import quote

import pytest
from fastapi import FastAPI
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_budget import BASE as BUDGET
from tests.test_budget import HEADERS, PDF
from tests.test_doku import age_login
from tests.test_m365_api import client_for
from tests.test_projects import project_body
from werkbank.core.deps import STEP_UP_HEADER
from werkbank.core.models import AuditLog
from werkbank.modules.budget.models import BudgetContact, BudgetPartner
from werkbank.modules.inventory.people import Person, get_people_finder
from werkbank.modules.projects.access import clean_rights
from werkbank.modules.projects.evidence import clean_name, detect_type, read_mail
from werkbank.modules.projects.models import Project, ProjectContact, ProjectEvidence

BASE = "/api/projects"
LEAD = "11111111-1111-1111-1111-111111111111"
WORKER = "22222222-2222-2222-2222-222222222222"
VIEWER = "33333333-3333-3333-3333-333333333333"
OUTSIDER = "44444444-4444-4444-4444-444444444444"
ALL_MODULES = ["budget", "zeitplan", "jour_fixe", "aufgaben", "nachweise", "links"]
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
EML = (
    b"From: Ina Beispiel <ina@example.com>\r\n"
    b"To: projekt@example.com\r\n"
    b"Subject: Zusage Termin\r\n"
    b"Date: Wed, 04 Nov 2026 10:00:00 +0100\r\n"
    b"MIME-Version: 1.0\r\n"
    b'Content-Type: multipart/mixed; boundary="x"\r\n\r\n'
    b"--x\r\nContent-Type: text/html; charset=utf-8\r\n\r\n"
    b"<p>Hallo,<br>der Termin steht.</p><script>alert(1)</script>\r\n"
    b"--x\r\nContent-Type: application/pdf\r\n"
    b'Content-Disposition: attachment; filename="angebot.pdf"\r\n\r\n%PDF-1.4\r\n--x--\r\n'
)
MSG = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 64


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        db_session.execute(delete(Project))
        db_session.execute(delete(BudgetContact))
        db_session.execute(delete(BudgetPartner))
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


def team(members: list[dict[str, Any]], **extra: Any) -> dict[str, Any]:
    body: dict[str, Any] = {"members_only": True, "modules": ALL_MODULES, "members": members}
    body.update(extra)
    return body


def member(oid: str, role: str, **rights: str) -> dict[str, Any]:
    # Die Testanmeldung setzt „test:“ vor die Objekt-ID.
    return {"oid": f"test:{oid}", "name": f"Person {oid[:4]}", "role": role, "rights": rights}


def upload(client: Any, project_id: int, data: bytes, name: str, **meta: Any) -> Any:
    info = {"kind": "angebot", "title": "Angebot", "happened_on": "2026-09-28", **meta}
    return client.post(
        f"{BASE}/{project_id}/evidence",
        content=data,
        headers={
            **HEADERS,
            "Content-Type": "application/octet-stream",
            "X-Dateiname": quote(name),
            "X-Nachweis": quote(json.dumps(info)),
        },
    )


# --- ohne Datenbank -------------------------------------------------------------------


def test_member_rights_follow_role() -> None:
    assert set(clean_rights("leitung", {"budget": "none"}).values()) == {"write"}
    assert clean_rights("mitarbeit", {}) == {
        "budget": "read",
        "zeitplan": "write",
        "jour_fixe": "write",
        "aufgaben": "write",
        "nachweise": "write",
    }
    # Lesen bleibt höchstens Lesen, Unbekanntes wird ignoriert
    assert clean_rights("lesen", {"budget": "write", "xyz": "write"})["budget"] == "read"


def test_evidence_types_are_detected_by_content() -> None:
    assert detect_type(PDF, "x.txt") == "application/pdf"
    assert detect_type(PNG, "bild") == "image/png"
    assert detect_type(b"\xff\xd8\xff\xe0abc", "a.jpg") == "image/jpeg"
    assert detect_type(EML, "mail.eml") == "message/rfc822"
    assert detect_type(MSG, "mail.msg") == "application/vnd.ms-outlook"
    assert detect_type(MSG, "tabelle.xls") is None
    assert detect_type(b"<svg onload=alert(1)>", "x.svg") is None
    assert detect_type(b"MZ\x90\x00", "programm.exe") is None
    assert clean_name("../../etc/passwd", "application/pdf") == "passwd.pdf"
    assert clean_name("", "image/png") == "Nachweis.png"


def test_mail_is_read_as_text() -> None:
    mail = read_mail(EML)
    assert mail.subject == "Zusage Termin"
    assert mail.sender == "Ina Beispiel <ina@example.com>"
    assert mail.date and mail.date.startswith("2026-11-04")
    assert "der Termin steht" in mail.text
    assert "<script>" not in mail.text and "<p>" not in mail.text
    assert mail.attachments == ["angebot.pdf"]


# --- mit Datenbank --------------------------------------------------------------------


@pytest.mark.db
def test_rights_per_project_and_module(db: Session) -> None:
    lead = client_for(["Projekte.Editor"], LEAD)
    worker = client_for(["Projekte.Reader"], WORKER)
    viewer = client_for(["Projekte.Reader"], VIEWER)
    outsider = client_for(["Projekte.Editor"], OUTSIDER)
    admin = client_for(["Projekte.Reader", "Projekte.Editor", "Projekte.Admin"], "verwaltung")
    project = lead.post(BASE, json=project_body(), headers=HEADERS).json()
    url = f"{BASE}/{project['id']}"

    # Ohne Mitgliedschaft unsichtbar, auch für andere Bearbeiter; die Verwaltung sieht alles.
    assert outsider.get(url).status_code == 404
    assert outsider.get(BASE).json() == []
    assert admin.get(url).json()["access"]["manage"] is True

    saved = lead.put(
        f"{url}/team",
        json=team(
            [
                member(LEAD, "leitung"),
                member(WORKER, "mitarbeit", budget="none"),
                member(VIEWER, "lesen"),
            ]
        ),
        headers=HEADERS,
    )
    assert saved.status_code == 200, saved.text
    assert [m["role"] for m in saved.json()["members"]] == ["leitung", "mitarbeit", "lesen"]

    # Mitarbeit: Aufgaben ja, Budget nein, Einstellungen nein
    seen = worker.get(url).json()
    assert seen["budget"] is None
    assert seen["access"]["rights"]["budget"] == "none"
    assert worker.get(f"{url}/budget").status_code == 403
    task = worker.post(f"{url}/tasks", json={"text": "Angebote holen"}, headers=HEADERS)
    assert task.status_code == 201
    assert worker.put(url, json=project_body(), headers=HEADERS).status_code == 403
    assert worker.get(f"{url}/team").status_code == 403
    assert worker.get(BASE).json()[0]["budget"] is None

    # Lesen: lesen ja, schreiben nein, Budget standardmäßig nicht
    assert viewer.get(f"{url}/tasks").status_code == 200
    assert viewer.post(f"{url}/tasks", json={"text": "x"}, headers=HEADERS).status_code == 403
    assert viewer.get(f"{url}/budget").status_code == 403

    # Modul aus: für niemanden, auch nicht für die Leitung; Daten bleiben
    lead.put(
        f"{url}/team",
        json=team(
            [member(LEAD, "leitung"), member(WORKER, "mitarbeit")],
            modules=["budget", "jour_fixe", "nachweise"],
        ),
        headers=HEADERS,
    )
    assert lead.get(f"{url}/tasks").status_code == 403
    assert lead.get(url).json()["links"] == []
    assert viewer.get(url).status_code == 404

    # Mindestens eine Leitung; sich selbst die Leitung nehmen geht nicht
    assert (
        lead.put(
            f"{url}/team", json=team([member(WORKER, "mitarbeit")]), headers=HEADERS
        ).status_code
        == 422
    )
    assert (
        lead.put(
            f"{url}/team",
            json=team([member(WORKER, "leitung"), member(LEAD, "mitarbeit")]),
            headers=HEADERS,
        ).status_code
        == 422
    )
    assert (
        lead.put(
            f"{url}/team",
            json=team([member(LEAD, "leitung"), member(LEAD, "lesen")]),
            headers=HEADERS,
        ).status_code
        == 422
    )
    assert worker.delete(url, headers=HEADERS).status_code == 403
    db.expire_all()
    assert "projekte.mitglieder_geaendert" in set(
        db.scalars(select(AuditLog.action).where(AuditLog.module == "projekte")).all()
    )


@pytest.mark.db
def test_contacts_come_from_the_budget(db: Session) -> None:
    lead = client_for(["Projekte.Editor"], LEAD)
    budget = client_for(["Budget.Editor"], "budget-pflege")
    partner = budget.post(
        f"{BUDGET}/partners", json={"name": "Firma A Software GmbH"}, headers=HEADERS
    ).json()
    contact = budget.post(
        f"{BUDGET}/partners/{partner['id']}/contacts",
        json={"name": "Max Muster", "function": "Vertrieb", "email": "max@example.com"},
        headers=HEADERS,
    ).json()
    project = lead.post(BASE, json=project_body(), headers=HEADERS).json()
    url = f"{BASE}/{project['id']}/contacts"

    choices = lead.get(f"{BASE}/partners").json()
    assert [c["name"] for c in choices[0]["contacts"]] == ["Max Muster"]
    assert client_for(["Projekte.Reader"], VIEWER).get(f"{BASE}/partners").status_code == 403

    added = lead.post(
        url,
        json={"kind": "extern", "budget_contact_ids": [contact["id"]], "role": "Vertrieb"},
        headers=HEADERS,
    )
    assert added.status_code == 201, added.text
    entry = added.json()[0]
    assert (entry["name"], entry["partner_name"], entry["email"]) == (
        "Max Muster",
        "Firma A Software GmbH",
        "max@example.com",
    )
    # Neuer Ansprechpartner bei einem neuen Partner landet im IT-Budget
    created = lead.post(
        url,
        json={
            "kind": "extern",
            "new_contact": {"partner_name": "Firma B KG", "name": "Eva Probe"},
        },
        headers=HEADERS,
    ).json()
    assert [c["partner_name"] for c in created] == ["Firma A Software GmbH", "Firma B KG"]
    intern = lead.post(
        url,
        json={"kind": "intern", "oid": WORKER, "name": "Tom Test", "role": "Fachbereich"},
        headers=HEADERS,
    ).json()
    assert intern[-1]["oid"] == WORKER
    assert lead.post(url, json={"kind": "intern"}, headers=HEADERS).status_code == 422

    # Im Budget: Verwendung sichtbar, Löschen gesperrt
    usage = budget.get(f"{BUDGET}/partners/{partner['id']}/projects").json()
    assert usage["projects"] == [] and usage["hidden"] == 1
    assert usage["contacts"] == {str(contact["id"]): 1}
    assert budget.delete(f"{BUDGET}/contacts/{contact['id']}", headers=HEADERS).status_code == 409
    assert budget.delete(f"{BUDGET}/partners/{partner['id']}", headers=HEADERS).status_code == 409

    # Aus dem Projekt nehmen: im Budget bleibt er, Löschen geht wieder
    first = intern[0]["id"]
    left = lead.delete(f"{url}/{first}", headers=HEADERS).json()
    assert all(c["id"] != first for c in left)
    assert db.get(BudgetContact, contact["id"]) is not None
    assert budget.delete(f"{BUDGET}/contacts/{contact['id']}", headers=HEADERS).status_code == 204


@pytest.mark.db
def test_people_search_for_members(db: Session) -> None:
    lead = client_for(["Projekte.Editor"], LEAD)
    cast(FastAPI, lead.app).dependency_overrides[get_people_finder] = lambda: (
        lambda q: [
            Person(
                oid=WORKER.upper(),
                name="Tom Test",
                upn="tom@example.com",
                department="IT",
                job_title="",
                enabled=True,
            )
        ]
    )
    hits = lead.get(f"{BASE}/people", params={"q": "tom"}).json()
    assert hits == [
        {"oid": WORKER, "name": "Tom Test", "upn": "tom@example.com", "department": "IT"}
    ]
    viewer = client_for(["Projekte.Reader"], VIEWER)
    assert viewer.get(f"{BASE}/people", params={"q": "tom"}).status_code == 403


@pytest.mark.db
def test_evidence_upload_preview_and_rights(db: Session, tmp_path: Path) -> None:
    config = {"project_documents_dir": tmp_path, "project_document_max_mb": 1}
    lead = client_for(["Projekte.Editor"], LEAD, **config)
    viewer = client_for(["Projekte.Reader"], VIEWER, **config)
    project = lead.post(BASE, json=project_body(), headers=HEADERS).json()
    pid = project["id"]
    lead.put(
        f"{BASE}/{pid}/team",
        json=team([member(LEAD, "leitung"), member(VIEWER, "lesen")]),
        headers=HEADERS,
    )

    pdf = upload(lead, pid, PDF, "Angebot.pdf")
    assert pdf.status_code == 201, pdf.text
    png = upload(lead, pid, PNG, "foto", kind="abnahme", title="Foto", happened_on="2026-10-01")
    assert png.status_code == 201
    analyzed = lead.post(
        f"{BASE}/{pid}/evidence/analyze",
        content=EML,
        headers={**HEADERS, "X-Dateiname": "zusage.eml"},
    ).json()
    assert (analyzed["kind"], analyzed["title"], analyzed["happened_on"]) == (
        "mail",
        "Zusage Termin",
        "2026-11-04",
    )
    mail = upload(lead, pid, EML, "zusage.eml", kind="mail", title="Zusage")
    msg = upload(lead, pid, MSG, "outlook.msg", kind="mail", title="Outlook")
    assert mail.status_code == 201 and msg.status_code == 201
    assert upload(lead, pid, b"<svg/>", "x.svg").status_code == 415
    assert upload(lead, pid, PDF, "a.pdf", title="").status_code == 422
    assert upload(lead, pid, PDF, "a.pdf", partner_id=999999).status_code == 404
    assert upload(lead, pid, b"%PDF-" + b"0" * (1024 * 1024 + 1), "gross.pdf").status_code == 413
    assert upload(viewer, pid, PDF, "a.pdf").status_code == 403

    entries = viewer.get(f"{BASE}/{pid}/evidence").json()
    by_title = {e["title"]: e for e in entries}
    assert len(entries) == 4
    assert by_title["Angebot"]["preview"] == "pdf"
    assert by_title["Foto"]["preview"] == "image"
    assert by_title["Zusage"]["preview"] == "mail"
    assert by_title["Outlook"]["preview"] == ""
    assert by_title["Angebot"]["created_by_oid"] == f"test:{LEAD}"

    base = f"{BASE}/{pid}/evidence"
    shown = viewer.get(f"{base}/{by_title['Angebot']['id']}/file", params={"view": True})
    assert shown.status_code == 200
    assert shown.headers["content-disposition"].startswith("inline")
    assert "object-src 'self'" in shown.headers["content-security-policy"]
    image = viewer.get(f"{base}/{by_title['Foto']['id']}/file", params={"view": True})
    assert "sandbox" in image.headers["content-security-policy"]
    assert image.headers["x-content-type-options"] == "nosniff"
    outlook = by_title["Outlook"]["id"]
    assert viewer.get(f"{base}/{outlook}/file", params={"view": True}).status_code == 404
    download = viewer.get(f"{base}/{outlook}/file")
    assert download.headers["content-disposition"].startswith("attachment")
    assert download.headers["content-type"] == "application/octet-stream"
    text = viewer.get(f"{base}/{by_title['Zusage']['id']}/mail").json()
    assert text["subject"] == "Zusage Termin" and "<script>" not in text["text"]
    assert viewer.get(f"{base}/{outlook}/mail").status_code == 404
    export = viewer.get(f"{base}/export")
    assert export.status_code == 200 and export.content.startswith(b"PK")

    # Andere sehen nichts, auch nicht über die Nummer des Nachweises
    outsider = client_for(["Projekte.Editor"], OUTSIDER, **config)
    assert outsider.get(f"{base}/{outlook}/file").status_code == 404

    changed = lead.put(
        f"{base}/{outlook}",
        json={"kind": "sonstiges", "title": "Outlook-Mail", "happened_on": "2026-11-05"},
        headers=HEADERS,
    )
    assert changed.status_code == 200
    assert viewer.delete(f"{base}/{outlook}", headers=HEADERS).status_code == 403
    left = lead.delete(f"{base}/{outlook}", headers=HEADERS).json()
    assert len(left) == 3
    db.expire_all()
    keys = set(db.scalars(select(ProjectEvidence.key)).all())
    assert len(list((tmp_path / "nachweise").glob("*.bin"))) == len(keys) == 3

    # Projekt löschen räumt die Dateien mit ab
    assert lead.delete(f"{BASE}/{pid}", headers=HEADERS).status_code == 200
    assert list((tmp_path / "nachweise").glob("*.bin")) == []
    assert db.scalars(select(ProjectContact)).all() == []


@pytest.mark.db
def test_choices_hide_member_only_projects_from_non_members(db: Session) -> None:
    """Die Auswahl am Budgetposten verrät Projekte nur für Mitglieder nicht (Nachprüfung E7)."""
    lead = client_for(["Projekte.Editor"], "wahl-leitung")
    secret = lead.post(BASE, json=project_body(name="Nur für Mitglieder"), headers=HEADERS).json()

    def names(client: Any) -> set[str]:
        return {entry["name"] for entry in client.get(f"{BASE}/choices").json()}

    assert secret["members_only"] is True
    assert "Nur für Mitglieder" in names(lead)
    # andere mit Recht auf IT-Projekte, aber ohne Mitgliedschaft
    assert "Nur für Mitglieder" not in names(client_for(["Projekte.Editor"], "wahl-fremd"))
    assert "Nur für Mitglieder" not in names(client_for(["Projekte.Reader"], "wahl-leser"))
    # Projekte-Verwaltung und das IT-Budget (ordnet Posten zu) sehen alle
    admin = client_for(["Projekte.Reader", "Projekte.Editor", "Projekte.Admin"], "wahl-admin")
    assert "Nur für Mitglieder" in names(admin)
    assert "Nur für Mitglieder" in names(client_for(["Budget.Editor"], "wahl-budget"))
    both = client_for(["Projekte.Reader", "Budget.Reader"], "wahl-beides")
    assert "Nur für Mitglieder" in names(both)


@pytest.mark.db
def test_changing_members_needs_recent_login(db: Session) -> None:
    """Mitglieder und Rechte ändern nur mit frischer Anmeldung, Module ohne (Nachprüfung E9)."""
    lead = client_for(["Projekte.Editor"], "frisch-leitung")
    project = lead.post(BASE, json=project_body(name="Frische Anmeldung"), headers=HEADERS).json()
    url = f"{BASE}/{project['id']}/team"
    own = member("frisch-leitung", "leitung")
    age_login(db, lead)

    # nur Module: geht weiter
    modules_only = lead.put(url, json=team([own], modules=["aufgaben"]), headers=HEADERS)
    assert modules_only.status_code == 200, modules_only.text
    # neues Mitglied, geändertes Recht, Sichtbarkeit: frische Anmeldung nötig
    for body in (
        team([own, member("frisch-neu", "lesen")], modules=["aufgaben"]),
        team([own], modules=["aufgaben"], members_only=False),
    ):
        stale = lead.put(url, json=body, headers=HEADERS)
        assert stale.status_code == 403
        assert stale.headers[STEP_UP_HEADER] == "required"
    assert [m["oid"] for m in lead.get(url).json()["members"]] == ["test:frisch-leitung"]

    fresh = client_for(["Projekte.Editor"], "frisch-leitung")
    added = fresh.put(
        url,
        json=team([own, member("frisch-neu", "lesen")], modules=["aufgaben"]),
        headers=HEADERS,
    )
    assert added.status_code == 200
    # geändertes Recht eines Mitglieds zählt auch
    age_login(db, fresh)
    changed = team([own, member("frisch-neu", "mitarbeit", budget="none")], modules=["aufgaben"])
    assert fresh.put(url, json=changed, headers=HEADERS).headers[STEP_UP_HEADER] == "required"
