"""IT-Budget: Planart je Budgetposten und Rahmen je Geschäftsjahr."""

import threading
from collections.abc import Iterator
from typing import Any

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_m365_api import ORIGIN, client_for
from werkbank.core.models import AppSetting, AuditLog
from werkbank.modules.budget.models import (
    BudgetAccount,
    BudgetContract,
    BudgetFrame,
    BudgetInvoice,
    BudgetItem,
    BudgetPartner,
    BudgetTag,
)
from werkbank.modules.budget.plan import suggest_plan_type
from werkbank.modules.budget.settings import SETTINGS_KEY

BASE = "/api/budget"
HEADERS = {"Origin": ORIGIN}


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        for model in (
            BudgetFrame,
            BudgetTag,
            BudgetInvoice,
            BudgetContract,
            BudgetItem,
            BudgetPartner,
            BudgetAccount,
        ):
            db_session.execute(delete(model))
        db_session.execute(delete(AppSetting).where(AppSetting.key == SETTINGS_KEY))
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


def test_suggestion_follows_contract_term_and_year() -> None:
    # Vertrag oder mehrjährig: Fixkosten
    assert suggest_plan_type(2026, 2026, True, 2026) == "fix"
    assert suggest_plan_type(2026, None, False, 2026) == "fix"
    assert suggest_plan_type(2026, 2028, False, 2026) == "fix"
    # Einmalig für ein künftiges Jahr: geplant zusätzlich
    assert suggest_plan_type(2027, 2027, False, 2026) == "geplant"
    # Einmalig im laufenden oder einem vergangenen Jahr: ungeplant
    assert suggest_plan_type(2026, 2026, False, 2026) == "ungeplant"
    assert suggest_plan_type(2025, 2025, False, 2026) == "ungeplant"


def _setup(client: Any) -> tuple[int, int, int]:
    account = client.post(
        f"{BASE}/accounts",
        json={"number": "6815", "name": "Software", "kind": "laufend"},
        headers=HEADERS,
    ).json()
    partner = client.post(
        f"{BASE}/partners", json={"name": "Beispiel Software AG"}, headers=HEADERS
    ).json()
    year = client.get(f"{BASE}/settings").json()["current_year"]
    return account["id"], partner["id"], year


@pytest.mark.db
def test_items_get_a_suggested_plan_type_that_can_be_changed(db: Session) -> None:
    editor = client_for(["Budget.Editor"], "planart-it")
    account, partner, year = _setup(editor)

    def create(name: str, **values: Any) -> dict[str, Any]:
        body = {"account_id": account, "partner_id": partner, "name": name, **values}
        response = editor.post(f"{BASE}/items", json=body, headers=HEADERS)
        assert response.status_code == 201, response.text
        return dict(response.json())

    assert create("Lizenzen", start_year=year)["plan_type"] == "fix"
    assert create("Neue Software", start_year=year + 1, end_year=year + 1)["plan_type"] == (
        "geplant"
    )
    surprise = create("Ersatzteil", start_year=year, end_year=year)
    assert surprise["plan_type"] == "ungeplant"
    chosen = create("Schulung", start_year=year, end_year=year, plan_type="geplant")
    assert chosen["plan_type"] == "geplant"

    # Ändern ohne Angabe lässt die Planart, mit Angabe setzt sie
    body = {"account_id": account, "partner_id": partner, "name": "Ersatzteil"}
    kept = editor.put(f"{BASE}/items/{surprise['id']}", json=body, headers=HEADERS).json()
    assert kept["plan_type"] == "ungeplant"
    changed = editor.put(
        f"{BASE}/items/{surprise['id']}", json={**body, "plan_type": "fix"}, headers=HEADERS
    ).json()
    assert changed["plan_type"] == "fix"
    bad = editor.put(
        f"{BASE}/items/{surprise['id']}", json={**body, "plan_type": "sonstig"}, headers=HEADERS
    )
    assert bad.status_code == 422


@pytest.mark.db
def test_plan_type_in_bulk_edit_and_export(db: Session) -> None:
    editor = client_for(["Budget.Editor"], "planart-mehrfach")
    account, partner, year = _setup(editor)
    ids = []
    for name, end in (("A", year), ("B", year), ("C", None)):
        body = {
            "account_id": account,
            "partner_id": partner,
            "name": name,
            "start_year": year,
            "end_year": end,
        }
        ids.append(editor.post(f"{BASE}/items", json=body, headers=HEADERS).json()["id"])
    request = {"ids": ids, "action": "setzen", "field": "plan_type", "value": "geplant"}
    preview = editor.post(f"{BASE}/items/bulk/preview", json=request, headers=HEADERS)
    assert preview.status_code == 200, preview.text
    data = preview.json()
    assert data["affected"] == 3
    assert {(sample["before"], sample["after"]) for sample in data["samples"]} == {
        ("Ungeplant", "Geplant zusätzlich"),
        ("Fixkosten", "Geplant zusätzlich"),
    }
    done = editor.post(f"{BASE}/items/bulk/apply", json=request, headers=HEADERS)
    assert done.status_code == 200, done.text
    db.expire_all()
    assert {row.plan_type for row in db.scalars(select(BudgetItem))} == {"geplant"}
    again = editor.post(f"{BASE}/items/bulk/preview", json=request, headers=HEADERS).json()
    assert again["affected"] == 0
    wrong = {**request, "value": "irgendwas"}
    assert editor.post(f"{BASE}/items/bulk/preview", json=wrong, headers=HEADERS).status_code == 422
    exported = editor.post(f"{BASE}/items/export", json={"ids": ids}, headers=HEADERS)
    assert exported.status_code == 200
    # Das Audit nennt den neuen Wert und die geänderten Posten
    entry = db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "budget.posten_mehrfach_geaendert")
        .order_by(AuditLog.id.desc())
    ).first()
    assert entry is not None
    assert entry.details is not None
    assert entry.details["wert"] == "geplant"
    assert entry.details["geaenderte_posten"] == sorted(ids)


@pytest.mark.db
def test_frames_are_set_by_managers_also_for_future_years(db: Session) -> None:
    manager = client_for(["Budget.Manager"], "rahmen-verwalter")
    year = manager.get(f"{BASE}/settings").json()["current_year"]
    reader = client_for(["Budget.Reader"], "rahmen-leser")
    editor = client_for(["Budget.Editor"], "rahmen-it")
    body = {"amount_cents": 48_000_000, "note": "fester Betrag"}
    assert reader.put(f"{BASE}/frames/{year}", json=body, headers=HEADERS).status_code == 403
    assert editor.put(f"{BASE}/frames/{year}", json=body, headers=HEADERS).status_code == 403

    saved = manager.put(f"{BASE}/frames/{year}", json=body, headers=HEADERS)
    assert saved.status_code == 200, saved.text
    assert saved.json()["amount_cents"] == 48_000_000
    future = manager.put(
        f"{BASE}/frames/{year + 1}", json={"amount_cents": 50_000_000}, headers=HEADERS
    )
    assert future.status_code == 200
    changed = manager.put(
        f"{BASE}/frames/{year}", json={"amount_cents": 47_000_000}, headers=HEADERS
    ).json()
    assert changed["amount_cents"] == 47_000_000

    listed = reader.get(f"{BASE}/frames").json()
    assert [entry["year"] for entry in listed] == [year + 1, year]
    for bad in ({"amount_cents": -1}, {"amount_cents": 1, "note": "a\nb"}, {}):
        assert manager.put(f"{BASE}/frames/{year}", json=bad, headers=HEADERS).status_code == 422
    assert manager.put(f"{BASE}/frames/1800", json=body, headers=HEADERS).status_code == 422

    assert editor.delete(f"{BASE}/frames/{year + 1}", headers=HEADERS).status_code == 403
    assert manager.delete(f"{BASE}/frames/{year + 1}", headers=HEADERS).status_code == 200
    assert manager.delete(f"{BASE}/frames/{year + 1}", headers=HEADERS).status_code == 404
    db.expire_all()
    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.object_type == "rahmen")).all())
    assert actions == {"budget.rahmen_gesetzt", "budget.rahmen_entfernt"}


@pytest.mark.db
def test_frames_survive_parallel_requests_and_reject_control_characters(db: Session) -> None:
    manager = client_for(["Budget.Manager"], "rahmen-parallel")
    year = manager.get(f"{BASE}/settings").json()["current_year"] + 2
    results: list[int] = []

    def put(amount: int) -> None:
        response = manager.put(
            f"{BASE}/frames/{year}", json={"amount_cents": amount}, headers=HEADERS
        )
        results.append(response.status_code)

    threads = [threading.Thread(target=put, args=(100 + n,)) for n in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert results == [200] * 8
    assert len(manager.get(f"{BASE}/frames").json()) == 1

    removed: list[int] = []

    def remove() -> None:
        removed.append(manager.delete(f"{BASE}/frames/{year}", headers=HEADERS).status_code)

    threads = [threading.Thread(target=remove) for _ in range(6)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(removed) == [200] + [404] * 5
    db.expire_all()
    deletions = db.scalars(
        select(AuditLog).where(
            AuditLog.action == "budget.rahmen_entfernt", AuditLog.object_id == str(year)
        )
    ).all()
    assert len(deletions) == 1

    for note in ("a\u202eb", "a\x7fb", "a\x85b", "a\u2028b", "a\u2066b"):
        response = manager.put(
            f"{BASE}/frames/{year}", json={"amount_cents": 1, "note": note}, headers=HEADERS
        )
        assert response.status_code == 422, note
    ok = manager.put(
        f"{BASE}/frames/{year}", json={"amount_cents": 1, "note": "Größe ok"}, headers=HEADERS
    )
    assert ok.status_code == 200
