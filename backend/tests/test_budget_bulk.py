"""Mehrfachbearbeitung und Excel-Export der Budgetposten."""

import io
import zipfile
from collections.abc import Iterator, Mapping

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_budget import BASE, HEADERS, post
from tests.test_budget import db as budget_db  # noqa: F401
from tests.test_m365_api import client_for
from werkbank.core.models import AuditLog
from werkbank.modules.budget.models import BudgetItem


@pytest.fixture
def db(budget_db: Session) -> Iterator[Session]:  # noqa: F811
    yield budget_db


def bulk(client: TestClient, step: str, body: Mapping[str, object]) -> Response:
    response: Response = client.post(f"{BASE}/items/bulk/{step}", json=body, headers=HEADERS)
    return response


@pytest.mark.db
def test_bulk_change_close_delete_and_export(db: Session) -> None:
    editor = client_for(["Budget.Editor"], "mehrfach-it")
    software = post(
        editor, "/accounts", {"number": "6815", "name": "Software", "kind": "laufend"}
    ).json()
    hardware = post(
        editor, "/accounts", {"number": "0420", "name": "Hardware", "kind": "investition"}
    ).json()
    items = [
        post(editor, "/items", {"account_id": software["id"], "name": name}).json()
        for name in ("Lizenzen", "Wartung", "Schulung")
    ]
    # Gleiche Bezeichnung im Ziel-Konto: dieser Posten geht nicht
    post(editor, "/items", {"account_id": hardware["id"], "name": "Wartung"})
    ids = [item["id"] for item in items]

    move = {"ids": ids, "action": "setzen", "field": "account_id", "value": str(hardware["id"])}
    preview = bulk(editor, "preview", move).json()
    assert preview["affected"] == 2
    assert {(group["kind"], group["count"], group["reason"]) for group in preview["groups"]} == {
        ("aendern", 2, ""),
        ("nicht_moeglich", 1, "gleiche Bezeichnung gibt es im Ziel-Konto schon"),
    }
    assert preview["samples"][0]["after"] == "0420 Hardware"
    done = bulk(editor, "apply", move).json()
    assert done == {"affected": 2, "unchanged": 0, "skipped": 1, "queued": False}
    db.expire_all()
    assert db.get(BudgetItem, ids[1]).account_id == software["id"]  # type: ignore[union-attr]
    assert db.get(BudgetItem, ids[0]).account_id == hardware["id"]  # type: ignore[union-attr]

    # Stilllegen und wieder aktiv
    still = {"ids": ids, "action": "setzen", "field": "active", "value": "nein"}
    assert bulk(editor, "apply", still).json()["affected"] == 3
    assert bulk(editor, "apply", still).json()["unchanged"] == 3

    # Abschließen im laufenden Geschäftsjahr
    year = editor.get(f"{BASE}/settings").json()["current_year"]
    close = {"ids": ids, "action": "abschliessen", "year": year}
    assert bulk(editor, "apply", close).json()["affected"] == 3
    again = bulk(editor, "preview", close).json()
    assert (again["affected"], again["groups"][1]["kind"]) == (0, "gleich")
    assert bulk(editor, "preview", {"ids": ids, "action": "abschliessen"}).status_code == 422

    # Unbekannter Tag, Lesende, fremde ID
    tag = {"ids": ids, "action": "setzen", "field": "tag_add", "value": "Gibt es nicht"}
    assert bulk(editor, "preview", tag).status_code == 422
    reader = client_for(["Budget.Reader"], "mehrfach-leser")
    assert bulk(reader, "apply", still).status_code == 403
    assert bulk(editor, "apply", {"ids": [*ids, 999999], "action": "loeschen"}).status_code == 422

    # Export auch für Lesende, mit Status im Jahr
    exported = reader.post(
        f"{BASE}/items/export", json={"ids": ids[:2], "year": year}, headers=HEADERS
    )
    assert exported.status_code == 200
    with zipfile.ZipFile(io.BytesIO(exported.content)) as archive:
        sheet = archive.read("xl/worksheets/sheet1.xml").decode()
    assert "Erwartet brutto" in sheet and "Lizenzen" in sheet and "Schulung" not in sheet
    assert "abgeschlossen" in sheet

    # Löschen: alle drei gehen (keine Rechnung, kein Vertrag)
    gone = bulk(editor, "apply", {"ids": ids, "action": "loeschen"}).json()
    assert gone["affected"] == 3
    db.expire_all()
    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.module == "budget")).all())
    assert {
        "budget.posten_mehrfach_geaendert",
        "budget.posten_mehrfach_abgeschlossen",
        "budget.posten_mehrfach_geloescht",
        "budget.posten_exportiert",
    } <= actions


@pytest.mark.db
def test_invoices_book_delete_and_export(db: Session) -> None:
    manager = client_for(["Budget.Manager"], "mehrfach-rechnung-verwalter")
    editor = client_for(["Budget.Editor"], "mehrfach-rechnung-it")
    reader = client_for(["Budget.Reader"], "mehrfach-rechnung-leser")
    account = post(
        manager, "/accounts", {"number": "6815", "name": "Software", "kind": "laufend"}
    ).json()
    item = post(manager, "/items", {"account_id": account["id"], "name": "Zeiterfassung"}).json()
    partner = post(manager, "/partners", {"name": "Beispiel Software GmbH"}).json()
    year = manager.get(f"{BASE}/settings").json()["current_year"]
    base = {
        "invoicer_id": partner["id"],
        "invoice_date": f"{year}-02-10",
        "item_id": item["id"],
        "net_cents": 10_000,
        "tax_rate_bp": 1900,
    }
    # Zwei legt die IT vor (zu prüfen), eine erfasst der Verwalter (gleich gebucht)
    open_ids = [
        post(editor, "/invoices", {**base, "number": f"RE-{n}"}).json()["id"] for n in (1, 2)
    ]
    booked = post(manager, "/invoices", {**base, "number": "RE-3"}).json()["id"]
    ids = [*open_ids, booked]

    def step(client: TestClient, name: str, body: Mapping[str, object]) -> Response:
        response: Response = client.post(f"{BASE}/invoices/bulk/{name}", json=body, headers=HEADERS)
        return response

    book = {"ids": ids, "action": "buchen"}
    # Buchen darf nur der Verwalter
    assert step(editor, "preview", book).status_code == 403
    assert step(reader, "preview", book).status_code == 403
    preview = step(manager, "preview", book).json()
    assert (preview["affected"], preview["samples"][0]["after"]) == (2, "gebucht")
    assert {"kind": "gleich", "count": 1, "reason": ""} in preview["groups"]
    assert step(manager, "apply", book).json() == {
        "affected": 2,
        "unchanged": 1,
        "skipped": 0,
        "queued": False,
    }
    statuses = {
        entry["id"]: entry["status"]
        for entry in reader.get(f"{BASE}/invoices", params={"year": year}).json()["entries"]
    }
    assert set(statuses.values()) == {"gebucht"}

    # Export: Rechnungen und Positionen, alle des Jahrs oder die gewählten
    exported = reader.post(f"{BASE}/invoices/export", json={"year": year}, headers=HEADERS)
    assert exported.status_code == 200
    with zipfile.ZipFile(io.BytesIO(exported.content)) as archive:
        first = archive.read("xl/worksheets/sheet1.xml").decode()
        second = archive.read("xl/worksheets/sheet2.xml").decode()
    assert "RE-1" in first and "RE-3" in first and "Zeiterfassung" in second
    chosen = reader.post(f"{BASE}/invoices/export", json={"ids": [booked]}, headers=HEADERS)
    with zipfile.ZipFile(io.BytesIO(chosen.content)) as archive:
        only = archive.read("xl/worksheets/sheet1.xml").decode()
    assert "RE-3" in only and "RE-1" not in only

    # Löschen: Gebuchtes nur der Verwalter, die IT bekommt „geht nicht“
    delete = {"ids": ids, "action": "loeschen"}
    blocked = step(editor, "preview", delete).json()
    assert blocked["affected"] == 0
    assert blocked["groups"][-1]["reason"] == "gebucht, löschen darf nur der Budgetverwalter"
    assert step(manager, "apply", delete).json() == {
        "affected": 3,
        "unchanged": 0,
        "skipped": 0,
        "queued": False,
    }
    assert reader.get(f"{BASE}/invoices", params={"year": year}).json()["entries"] == []
    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.module == "budget")))
    assert {
        "budget.rechnungen_mehrfach_gebucht",
        "budget.rechnungen_mehrfach_geloescht",
        "budget.rechnungen_exportiert",
    } <= actions


@pytest.mark.db
def test_contracts_set_delete_and_export(db: Session) -> None:
    editor = client_for(["Budget.Editor"], "mehrfach-vertrag-it")
    reader = client_for(["Budget.Reader"], "mehrfach-vertrag-leser")
    account = post(
        editor, "/accounts", {"number": "6815", "name": "Software", "kind": "laufend"}
    ).json()
    first = post(editor, "/partners", {"name": "Beispiel A GmbH"}).json()
    second = post(editor, "/partners", {"name": "Beispiel B GmbH"}).json()
    item = post(editor, "/items", {"account_id": account["id"], "name": "Wartung"}).json()
    year = editor.get(f"{BASE}/settings").json()["current_year"]
    base = {
        "partner_id": first["id"],
        "starts_on": f"{year}-01-01",
        "net_cents": 10_000,
        "tax_rate_bp": 1900,
        "interval": "monatlich",
    }
    ids = [
        post(editor, "/contracts", {**base, "title": "Vertrag 1", "item_ids": [item["id"]]}).json()[
            "id"
        ],
        post(editor, "/contracts", {**base, "title": "Vertrag 2", "dpa_status": "fehlt"}).json()[
            "id"
        ],
    ]

    def step(name: str, body: Mapping[str, object]) -> Response:
        response: Response = editor.post(
            f"{BASE}/contracts/bulk/{name}", json=body, headers=HEADERS
        )
        return response

    dpa = {"ids": ids, "action": "setzen", "field": "dpa_status", "value": "vorhanden"}
    preview = step("preview", dpa).json()
    assert preview["affected"] == 2
    assert step("apply", dpa).json() == {
        "affected": 2,
        "unchanged": 0,
        "skipped": 0,
        "queued": False,
    }
    # Rechnungssteller: derselbe wie der Vertragspartner ist „wie Vertragspartner“
    invoicer = {"ids": ids, "action": "setzen", "field": "invoicer_id", "value": str(first["id"])}
    assert step("preview", invoicer).json()["affected"] == 0
    move = {"ids": ids, "action": "setzen", "field": "partner_id", "value": str(second["id"])}
    assert step("preview", move).json()["samples"][0]["after"] == "Beispiel B GmbH"
    step("apply", move)
    listing = reader.get(f"{BASE}/contracts").json()["entries"]
    assert {entry["partner_name"] for entry in listing} == {"Beispiel B GmbH"}
    assert step("preview", {**move, "value": "999999"}).status_code == 422
    assert reader.post(f"{BASE}/contracts/bulk/apply", json=dpa, headers=HEADERS).status_code == 403

    exported = reader.post(f"{BASE}/contracts/export", json={"ids": ids[:1]}, headers=HEADERS)
    with zipfile.ZipFile(io.BytesIO(exported.content)) as archive:
        sheet = archive.read("xl/worksheets/sheet1.xml").decode()
    assert "Vertrag 1" in sheet and "Vertrag 2" not in sheet and "Wartung" in sheet

    assert step("apply", {"ids": ids, "action": "loeschen"}).json()["affected"] == 2
    assert reader.get(f"{BASE}/contracts").json()["entries"] == []
    # Der Budgetposten bleibt
    assert db.get(BudgetItem, item["id"]) is not None


@pytest.mark.db
def test_partners_set_delete_and_export(db: Session) -> None:
    editor = client_for(["Budget.Editor"], "mehrfach-partner-it")
    reader = client_for(["Budget.Reader"], "mehrfach-partner-leser")
    account = post(
        editor, "/accounts", {"number": "6815", "name": "Software", "kind": "laufend"}
    ).json()
    used = post(editor, "/partners", {"name": "Beispiel A GmbH"}).json()
    free = post(
        editor, "/partners", {"name": "Beispiel B GmbH", "is_contract_partner": False}
    ).json()
    post(
        editor, "/items", {"account_id": account["id"], "name": "Wartung", "partner_id": used["id"]}
    )
    ids = [used["id"], free["id"]]

    def step(name: str, body: Mapping[str, object]) -> Response:
        response: Response = editor.post(f"{BASE}/partners/bulk/{name}", json=body, headers=HEADERS)
        return response

    still = {"ids": ids, "action": "setzen", "field": "active", "value": "nein"}
    assert step("apply", still).json()["affected"] == 2
    # B ist nur Rechnungssteller: die Rolle lässt sich nicht auch noch abwählen
    no_invoicer = {"ids": ids, "action": "setzen", "field": "is_invoicer", "value": "nein"}
    preview = step("preview", no_invoicer).json()
    assert preview["affected"] == 1
    assert preview["groups"][-1]["reason"] == "wäre weder Vertragspartner noch Rechnungssteller"
    # Löschen: A hat einen Budgetposten
    delete = {"ids": ids, "action": "loeschen"}
    blocked = step("preview", delete).json()
    assert blocked["affected"] == 1
    assert step("apply", delete).json() == {
        "affected": 1,
        "unchanged": 0,
        "skipped": 1,
        "queued": False,
    }
    names = [entry["name"] for entry in reader.get(f"{BASE}/partners").json()]
    assert "Beispiel A GmbH" in names and "Beispiel B GmbH" not in names

    exported = reader.post(f"{BASE}/partners/export", json={}, headers=HEADERS)
    with zipfile.ZipFile(io.BytesIO(exported.content)) as archive:
        sheet = archive.read("xl/worksheets/sheet1.xml").decode()
    # Lesende sehen keine Ansprechpartner
    assert "Beispiel A GmbH" in sheet and "Hauptkontakt" not in sheet
    assert step("preview", {**still, "value": "vielleicht"}).status_code == 422
