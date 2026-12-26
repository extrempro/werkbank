"""Interne und externe Rechnungsnummern: Schema, Pflicht, Doppelte, Bestand ohne Nummer."""

from datetime import date
from io import BytesIO
from typing import Any
from zipfile import ZipFile

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_budget import BASE, HEADERS, db, post  # noqa: F401
from tests.test_m365_api import client_for
from werkbank.core.models import AppSetting, AuditLog
from werkbank.modules.budget.invoice_numbers import FORMAT_KEY, NumberFormat, load_number_format
from werkbank.modules.budget.models import BudgetInvoice

FORMAT = {"prefix": "RE", "separator": "-", "year_digits": 2, "digits": 5}


@pytest.mark.parametrize(
    ("text", "value"),
    [
        ("RE-27-00131", "RE-27-00131"),
        ("re-27-00131", "RE-27-00131"),
        ("RE-27-131", None),
        ("RE-2027-00131", None),
        ("RE/27/00131", None),
        ("XRE-27-00131", None),
        ("RE-27-00131\n", None),
        # Nur die Ziffern 0 bis 9, keine aus anderen Schriften
        ("RE-27-٠٠١٣١", None),
    ],
)
def test_format_accepts_only_its_own_shape(text: str, value: str | None) -> None:
    assert NumberFormat("RE", "-", 2, 5).normalize(text) == value


@pytest.mark.parametrize(
    ("text", "suggestion"),
    [
        ("RE/27/131", "RE-27-00131"),
        ("re 27 131", "RE-27-00131"),
        ("RE-2027-131", "RE-27-00131"),
        ("RE2700131", "RE-27-00131"),
        # Ohne Jahr, zu lang oder ohne Ziffern ist unklar, was gemeint war.
        ("RE-131", None),
        ("RE-27-1234567", None),
        ("abc", None),
        ("RE-27-1-2", None),
    ],
)
def test_format_suggests_what_was_meant(text: str, suggestion: str | None) -> None:
    assert NumberFormat("RE", "-", 2, 5).suggest(text) == suggestion


def test_format_variants() -> None:
    today = date(2027, 1, 5)
    assert NumberFormat("RE", "-", 2, 5).example(today) == "RE-27-00131"
    assert NumberFormat("", "/", 4, 3).example(today) == "2027/131"
    plain = NumberFormat("K", "", 0, 4)
    assert (plain.example(today), plain.normalize("k0007"), plain.suggest("K 7")) == (
        "K0131",
        "K0007",
        "K0007",
    )
    assert NumberFormat("RE", "-", 4, 5).suggest("RE-27-9") == "RE-2027-00009"
    # Sonderzeichen im Vorsatz gelten wörtlich.
    assert NumberFormat("R.", "-", 2, 3).normalize("RX-27-001") is None


@pytest.fixture
def base(db: Session) -> dict[str, Any]:  # noqa: F811
    manager = client_for(["Budget.Manager"], "nummern-verwalter")
    account = post(
        manager, "/accounts", {"number": "6815", "name": "Software", "kind": "laufend"}
    ).json()
    partner = post(manager, "/partners", {"name": "Beispiel Software GmbH"}).json()
    item = post(
        manager,
        "/items",
        {"account_id": account["id"], "name": "Zeiterfassung", "partner_id": partner["id"]},
    ).json()
    year = manager.get(f"{BASE}/settings").json()["current_year"]
    invoice = {
        "invoicer_id": partner["id"],
        "internal_number": "RE-27-00001",
        "number": "",
        "invoice_date": f"{year}-02-10",
        "lines": [{"item_id": item["id"], "net_cents": 10_000, "tax_rate_bp": 1900}],
    }
    return {"manager": manager, "partner": partner, "item": item, "invoice": invoice, "year": year}


def save_format(client: Any, value: dict[str, Any] | None) -> Any:
    return client.put(f"{BASE}/settings/invoice-number", json={"format": value}, headers=HEADERS)


@pytest.mark.db
def test_only_managers_set_the_format(db: Session, base: dict[str, Any]) -> None:  # noqa: F811
    manager, editor = base["manager"], client_for(["Budget.Editor"], "nummern-it")
    preview = f"{BASE}/settings/invoice-number/preview"
    for client in (editor, client_for(["Budget.Reader"], "nummern-leser")):
        assert save_format(client, FORMAT).status_code == 403
        assert client.post(preview, json=FORMAT, headers=HEADERS).status_code == 403
    assert manager.get(f"{BASE}/settings").json()["invoice_number"] is None

    for number in ("RE-27-00001", "alt 7"):
        body = {**base["invoice"], "internal_number": number}
        assert post(manager, "/invoices", body).status_code == 201
    found = manager.post(preview, json=FORMAT, headers=HEADERS).json()
    assert (found["total"], found["matching"]) == (2, 1)
    assert load_number_format(db) is None

    saved = save_format(manager, {**FORMAT, "prefix": " RE "}).json()["invoice_number"]
    assert {key: saved[key] for key in FORMAT} == FORMAT
    assert editor.get(f"{BASE}/settings").json()["invoice_number"]["example"].startswith("RE-")
    # Das Geschäftsjahr zu speichern lässt das Schema stehen.
    settings = {"start_month": 1, "year_label": "Geschäftsjahr", "cost_center": ""}
    kept = manager.put(f"{BASE}/settings", json=settings, headers=HEADERS).json()
    assert kept["invoice_number"]["digits"] == 5
    for bad in (
        {**FORMAT, "separator": "#"},
        {**FORMAT, "year_digits": 3},
        {**FORMAT, "digits": 2},
        {**FORMAT, "digits": 9},
        {**FORMAT, "prefix": "a\nb"},
        {**FORMAT, "prefix": "x" * 11},
    ):
        assert save_format(manager, bad).status_code == 422, bad
    entry = db.scalars(select(AuditLog).where(AuditLog.object_id == FORMAT_KEY)).first()
    assert entry is not None

    # Unbrauchbare Werte gelten als „kein Schema“.
    row = db.get(AppSetting, FORMAT_KEY)
    assert row is not None
    row.value = {**FORMAT, "digits": "fünf"}
    db.commit()
    assert load_number_format(db) is None
    assert save_format(manager, None).json()["invoice_number"] is None


@pytest.mark.db
def test_internal_number_is_required_checked_and_unique(
    db: Session,  # noqa: F811
    base: dict[str, Any],
) -> None:
    manager, invoice = base["manager"], base["invoice"]
    assert save_format(manager, FORMAT).status_code == 200

    def error(**values: Any) -> str:
        response = post(manager, "/invoices", {**invoice, **values})
        assert response.status_code == 422, response.text
        return str(response.json()["detail"])

    assert error(internal_number=" ") == "Trag die interne Rechnungsnummer ein."
    assert error(internal_number="RE-27-1").startswith("Passt nicht zum Schema.")

    # Klein geschrieben passt; gespeichert wird die Schreibweise des Schemas. Extern bleibt leer.
    first = post(manager, "/invoices", {**invoice, "internal_number": "re-27-00001"})
    assert first.status_code == 201, first.text
    assert (first.json()["internal_number"], first.json()["number"]) == ("RE-27-00001", "")
    assert "schon vergeben: Beispiel Software GmbH" in error(internal_number="RE-27-00001")

    # Das Jahr in der Nummer wird nicht mit dem Rechnungsdatum verglichen.
    other = post(
        manager, "/invoices", {**invoice, "internal_number": "RE-99-00001", "number": "X-1"}
    )
    assert other.status_code == 201
    assert error(internal_number="RE-27-00002", number="x-1") == (
        "Die Rechnung x-1 von Beispiel Software GmbH gibt es schon (intern RE-99-00001)."
    )

    # Beim Bearbeiten steht sich eine Rechnung nicht selbst im Weg, eine andere schon.
    url = f"{BASE}/invoices/{other.json()['id']}"
    same = {**invoice, "internal_number": "RE-99-00001", "number": "X-1"}
    assert manager.put(url, json=same, headers=HEADERS).status_code == 200
    taken = manager.put(url, json={**same, "internal_number": "RE-27-00001"}, headers=HEADERS)
    assert taken.status_code == 422


@pytest.mark.db
def test_older_invoices_stay_valid_until_changed(
    db: Session,  # noqa: F811
    base: dict[str, Any],
) -> None:
    manager, invoice = base["manager"], base["invoice"]
    editor = client_for(["Budget.Editor"], "nummern-it")
    old = post(editor, "/invoices", {**invoice, "internal_number": "alt 7", "number": "A-1"})
    bare = post(editor, "/invoices", {**invoice, "internal_number": "weg", "number": "A-2"})
    row = db.get(BudgetInvoice, bare.json()["id"])
    assert row is not None
    row.internal_number = ""
    db.commit()
    save_format(manager, FORMAT)

    # Unverändert bleibt eine Nummer gültig, auch wenn sie nicht zum Schema passt.
    old_url = f"{BASE}/invoices/{old.json()['id']}"
    body = {**invoice, "internal_number": "alt 7", "number": "A-1"}
    assert editor.put(old_url, json=body, headers=HEADERS).status_code == 200
    body["internal_number"] = "alt 8"
    assert editor.put(old_url, json=body, headers=HEADERS).status_code == 422

    # Ohne interne Nummer: sichtbar mit der externen, aber nicht zu buchen.
    bare_url = f"{BASE}/invoices/{row.id}"
    refused = manager.post(f"{bare_url}/book", headers=HEADERS)
    assert refused.status_code == 409 and "interne Rechnungsnummer fehlt" in refused.text
    plan = manager.post(
        f"{BASE}/invoices/bulk/preview",
        json={"ids": [row.id, old.json()["id"]], "action": "buchen"},
        headers=HEADERS,
    ).json()
    assert plan["affected"] == 1
    assert "die interne Rechnungsnummer fehlt" in str(plan)
    refs = manager.get(f"{BASE}/items", params={"year": base["year"]}).json()[0]["invoices"]
    assert sorted(ref["number"] for ref in refs) == ["A-2", "alt 7"]

    fixed = {**invoice, "internal_number": "RE-27-00003", "number": "A-2"}
    assert editor.put(bare_url, json=fixed, headers=HEADERS).status_code == 200
    assert manager.post(f"{bare_url}/book", headers=HEADERS).status_code == 200

    export = manager.post(
        f"{BASE}/invoices/export", json={"ids": None, "year": base["year"]}, headers=HEADERS
    )
    sheet = ZipFile(BytesIO(export.content)).read("xl/worksheets/sheet1.xml").decode()
    assert sheet.index("Interne Rechnungsnummer") < sheet.index("Externe Rechnungsnummer")


@pytest.mark.db
def test_check_while_typing(db: Session, base: dict[str, Any]) -> None:  # noqa: F811
    manager, invoice = base["manager"], base["invoice"]
    editor = client_for(["Budget.Editor"], "nummern-it")
    save_format(manager, FORMAT)
    booked = post(manager, "/invoices", {**invoice, "number": "X-1"}).json()

    def check(client: Any = editor, **values: Any) -> Any:
        return client.post(f"{BASE}/invoices/check", json=values, headers=HEADERS)

    assert check(client_for(["Budget.Reader"], "nummern-leser")).status_code == 403
    typo = check(internal_number="re/27/7").json()
    assert typo["internal_suggestion"] == "RE-27-00007"
    assert check(internal_number="RE-27-00007").json() == {
        "internal_problem": None,
        "internal_suggestion": None,
        "external_problem": None,
        "similar": None,
    }
    partner = base["partner"]["id"]
    assert "gibt es schon" in check(invoicer_id=partner, number="x-1").json()["external_problem"]
    alike = {
        "invoicer_id": partner,
        "invoice_date": invoice["invoice_date"],
        "gross_cents": 11_900,
    }
    assert "Vielleicht doppelt: Rechnung RE-27-00001" in check(**alike).json()["similar"]
    assert check(**alike, number="X-2").json()["similar"] is None
    # Beim Bearbeiten zählt die eigene Rechnung nicht; gebuchte prüft nur, wer sie ändern darf.
    own = check(manager, invoice_id=booked["id"], internal_number="RE-27-00001", **alike).json()
    assert (own["internal_problem"], own["similar"]) == (None, None)
    assert check(invoice_id=booked["id"]).status_code == 403


@pytest.mark.db
def test_quick_entry_checks_internal_numbers(db: Session, base: dict[str, Any]) -> None:  # noqa: F811
    manager, item = base["manager"], base["item"]
    save_format(manager, FORMAT)
    assert post(manager, "/invoices", base["invoice"]).status_code == 201
    row = {
        "item_id": item["id"],
        "invoice_date": base["invoice"]["invoice_date"],
        "gross_cents": 11_900,
    }
    numbers = ["re-27-00002", "RE-27-00002", "RE-27-00001", "RE 27 3", ""]
    rows = [{**row, "internal_number": number} for number in numbers]
    done = manager.post(f"{BASE}/invoices/batch", json={"rows": rows}, headers=HEADERS).json()
    problems = [entry["problem"] for entry in done["rows"]]
    assert problems[:2] == [None, "Die interne Nummer RE-27-00002 steht doppelt in der Liste."]
    assert "schon vergeben" in problems[2]
    assert problems[3].endswith("Meintest du RE-27-00003?")
    assert problems[4] == "Trag die interne Rechnungsnummer ein."
    # Ohne externe Nummer: Hinweis auf die vielleicht doppelte Rechnung, erfasst wird trotzdem.
    assert "Vielleicht doppelt" in done["rows"][0]["notes"][0]
    db.expire_all()
    saved = db.get(BudgetInvoice, done["rows"][0]["invoice_id"])
    assert saved is not None and (saved.internal_number, saved.number) == ("RE-27-00002", "")
