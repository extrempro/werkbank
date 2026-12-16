"""IT-Budget: Anteile der Budgetposten an den Kosten eines Vertrags."""

from collections.abc import Iterator
from datetime import date
from typing import Any

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_m365_api import ORIGIN, client_for
from werkbank.core.models import AppSetting, AuditLog
from werkbank.modules.budget.contracts import item_shares, item_weights, split_cents
from werkbank.modules.budget.models import (
    BudgetAccount,
    BudgetContract,
    BudgetContractItem,
    BudgetFrame,
    BudgetInvoice,
    BudgetItem,
    BudgetPartner,
    BudgetTag,
)
from werkbank.modules.budget.settings import SETTINGS_KEY
from werkbank.modules.budget.statistics import contract_split, project_year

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


def test_split_keeps_every_cent() -> None:
    assert split_cents(100, {1: 1, 2: 1, 3: 1}) == {1: 34, 2: 33, 3: 33}
    assert split_cents(1_000, {1: 6_000, 2: 4_000}) == {1: 600, 2: 400}
    # Ohne Gewicht: gleich verteilt
    assert split_cents(10, {5: 0, 6: 0}) == {5: 5, 6: 5}
    assert split_cents(7, {}) == {}
    for cents in (0, 1, 99, 12_345):
        assert sum(split_cents(cents, {1: 3, 2: 7, 3: 11}).values()) == cents


def test_weights_follow_own_shares_only_when_all_are_set() -> None:
    assert item_weights([(1, 6_000, 100), (2, 4_000, 900)]) == {1: 6_000, 2: 4_000}
    # Einer ohne eigenen Anteil: automatisch nach den Beträgen
    assert item_weights([(1, 6_000, 100), (2, None, 900)]) == {1: 100, 2: 900}
    assert item_shares([(1, None, 300), (2, None, 100)]) == {1: 7_500, 2: 2_500}
    assert sum(item_shares([(1, None, 1), (2, None, 1), (3, None, 1)]).values()) == 10_000


def _item(item_id: int, amount: int, start: int, end: int | None) -> BudgetItem:
    return BudgetItem(id=item_id, amount_cents=amount, start_year=start, end_year=end, account_id=1)


def test_contract_split_uses_items_running_in_the_year() -> None:
    old = _item(1, 1_200, 2025, 2025)
    new = _item(2, 1_200, 2026, 2026)
    other = _item(3, 3_600, 2026, None)
    links: list[tuple[BudgetItem, int | None]] = [(old, None), (new, None), (other, None)]
    # 2026 laufen nur der neue und der laufende Posten: 1:3
    assert contract_split(400, links, 2026) == {2: 100, 3: 300}
    # Eigene Anteile für alle laufenden gelten
    assert contract_split(400, [(new, 5_000), (other, 5_000)], 2026) == {2: 200, 3: 200}
    # Läuft keiner, zählen alle
    assert contract_split(300, [(old, None)], 2030) == {1: 300}
    assert contract_split(300, [], 2026) == {}


def _setup(client: Any) -> dict[str, Any]:
    software = client.post(
        f"{BASE}/accounts",
        json={"number": "6815", "name": "Software", "kind": "laufend"},
        headers=HEADERS,
    ).json()
    hardware = client.post(
        f"{BASE}/accounts",
        json={"number": "0800", "name": "Hardware", "kind": "investition"},
        headers=HEADERS,
    ).json()
    partner = client.post(
        f"{BASE}/partners", json={"name": "Beispiel Service KG"}, headers=HEADERS
    ).json()
    year = client.get(f"{BASE}/settings").json()["current_year"]

    def item(name: str, account: int, amount: int) -> int:
        body = {
            "account_id": account,
            "partner_id": partner["id"],
            "name": name,
            "amount_cents": amount,
            "start_year": year,
        }
        return int(client.post(f"{BASE}/items", json=body, headers=HEADERS).json()["id"])

    return {
        "partner": partner["id"],
        "year": year,
        "lizenz": item("Lizenzen", software["id"], 30_000),
        "geraete": item("Geräte", hardware["id"], 10_000),
    }


@pytest.mark.db
def test_contract_keeps_own_shares_and_checks_them(db: Session) -> None:
    editor = client_for(["Budget.Editor"], "anteile-it")
    ids = _setup(editor)
    body = {
        "title": "Betreuung",
        "partner_id": ids["partner"],
        "item_ids": [ids["lizenz"], ids["geraete"]],
        "starts_on": f"{ids['year']}-01-01",
        "net_cents": 1_000,
        "tax_rate_bp": 0,
        "interval": "monatlich",
    }
    created = editor.post(f"{BASE}/contracts", json=body, headers=HEADERS)
    assert created.status_code == 201, created.text
    data = created.json()
    # Ohne eigene Anteile: nach den Beträgen der Posten (3:1)
    assert data["shares_manual"] is False
    assert {entry["id"]: entry["share_bp"] for entry in data["items"]} == {
        ids["lizenz"]: 7_500,
        ids["geraete"]: 2_500,
    }

    path = f"{BASE}/contracts/{data['id']}"
    own = {**body, "shares": {str(ids["lizenz"]): 4_000, str(ids["geraete"]): 6_000}}
    saved = editor.put(path, json=own, headers=HEADERS)
    assert saved.status_code == 200, saved.text
    assert saved.json()["shares_manual"] is True
    assert {entry["id"]: entry["share_bp"] for entry in saved.json()["items"]} == {
        ids["lizenz"]: 4_000,
        ids["geraete"]: 6_000,
    }
    db.expire_all()
    stored = {
        row.item_id: row.share_bp
        for row in db.scalars(
            select(BudgetContractItem).where(BudgetContractItem.contract_id == data["id"])
        )
    }
    assert stored == {ids["lizenz"]: 4_000, ids["geraete"]: 6_000}
    entry = db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "budget.vertrag_geaendert")
        .order_by(AuditLog.id.desc())
    ).first()
    assert entry is not None

    for bad in (
        {str(ids["lizenz"]): 5_000, str(ids["geraete"]): 4_000},
        {str(ids["lizenz"]): 10_000},
        {str(ids["lizenz"]): 11_000, str(ids["geraete"]): -1_000},
        {str(ids["lizenz"]): 5_000, str(ids["geraete"]): 5_000, "999999": 0},
    ):
        response = editor.put(path, json={**body, "shares": bad}, headers=HEADERS)
        assert response.status_code == 422, bad

    # Zurück auf automatisch
    auto = editor.put(path, json={**body, "shares": None}, headers=HEADERS).json()
    assert auto["shares_manual"] is False


@pytest.mark.db
def test_projection_splits_contract_payments_by_share(db: Session) -> None:
    manager = client_for(["Budget.Manager"], "anteile-verwalter")
    ids = _setup(manager)
    body = {
        "title": "Betreuung",
        "partner_id": ids["partner"],
        "item_ids": [ids["lizenz"], ids["geraete"]],
        "starts_on": f"{ids['year'] + 1}-01-01",
        "net_cents": 1_000,
        "tax_rate_bp": 0,
        "interval": "jaehrlich",
        "shares": {str(ids["lizenz"]): 2_000, str(ids["geraete"]): 8_000},
    }
    assert manager.post(f"{BASE}/contracts", json=body, headers=HEADERS).status_code == 201
    year = ids["year"] + 1
    items = list(db.scalars(select(BudgetItem)))
    projection = project_year(db, items, year, 1, date(2000, 1, 1))
    accounts = {row.number: row.id for row in db.scalars(select(BudgetAccount))}
    assert projection.contracts == {accounts["6815"]: 200, accounts["0800"]: 800}
    assert projection.contract_items == {ids["lizenz"]: 200, ids["geraete"]: 800}


@pytest.mark.db
def test_own_shares_survive_item_edits_and_reset_on_changes(db: Session) -> None:
    editor = client_for(["Budget.Editor"], "anteile-posten")
    ids = _setup(editor)
    body = {
        "title": "Betreuung",
        "partner_id": ids["partner"],
        "item_ids": [ids["lizenz"], ids["geraete"]],
        "starts_on": f"{ids['year']}-01-01",
        "net_cents": 1_000,
        "tax_rate_bp": 0,
        "interval": "monatlich",
        "shares": {str(ids["lizenz"]): 2_000, str(ids["geraete"]): 8_000},
    }
    contract = editor.post(f"{BASE}/contracts", json=body, headers=HEADERS).json()
    item = editor.get(f"{BASE}/items").json()
    lizenz = next(entry for entry in item if entry["id"] == ids["lizenz"])
    update = {
        "account_id": lizenz["account_id"],
        "partner_id": ids["partner"],
        "name": "Lizenzen neu",
        "amount_cents": 30_000,
        "start_year": ids["year"],
        "contract_id": contract["id"],
    }
    # Bearbeiten mit demselben Vertrag lässt die eigenen Anteile
    assert (
        editor.put(f"{BASE}/items/{ids['lizenz']}", json=update, headers=HEADERS).status_code == 200
    )
    listed = editor.get(f"{BASE}/contracts").json()["entries"]
    assert listed[0]["shares_manual"] is True

    # Ein Posten verlässt den Vertrag: wieder automatisch, mit Audit am Vertrag
    left = editor.put(
        f"{BASE}/items/{ids['lizenz']}", json={**update, "contract_id": None}, headers=HEADERS
    )
    assert left.status_code == 200
    db.expire_all()
    rows = db.scalars(
        select(BudgetContractItem).where(BudgetContractItem.contract_id == contract["id"])
    ).all()
    assert [row.share_bp for row in rows] == [None]
    reset = db.scalars(
        select(AuditLog).where(AuditLog.action == "budget.vertrag_anteile_zurueckgesetzt")
    ).all()
    assert len(reset) == 1

    # Monatsposten setzen eigene Anteile ebenso zurück
    again = {**body, "item_ids": [ids["lizenz"], ids["geraete"]]}
    editor.put(f"{BASE}/contracts/{contract['id']}", json=again, headers=HEADERS)
    accounts = editor.get(f"{BASE}/accounts").json()
    monthly = editor.post(
        f"{BASE}/contracts/{contract['id']}/monthly-items",
        json={"year": ids["year"], "account_id": accounts[0]["id"]},
        headers=HEADERS,
    )
    assert monthly.status_code == 201, monthly.text
    entry = next(
        row
        for row in editor.get(f"{BASE}/contracts").json()["entries"]
        if row["id"] == contract["id"]
    )
    assert entry["shares_manual"] is False

    # Nur ganze Zahlen als Anteil
    strict = {**body, "shares": {str(ids["lizenz"]): True, str(ids["geraete"]): 9_999}}
    response = editor.put(f"{BASE}/contracts/{contract['id']}", json=strict, headers=HEADERS)
    assert response.status_code == 422


@pytest.mark.db
def test_shares_shown_for_the_chosen_year(db: Session) -> None:
    editor = client_for(["Budget.Editor"], "anteile-jahr")
    ids = _setup(editor)
    account = editor.get(f"{BASE}/accounts").json()[0]["id"]
    later = editor.post(
        f"{BASE}/items",
        json={
            "account_id": account,
            "partner_id": ids["partner"],
            "name": "Später",
            "amount_cents": 40_000,
            "start_year": ids["year"] + 2,
            "end_year": ids["year"] + 2,
        },
        headers=HEADERS,
    ).json()["id"]
    body = {
        "title": "Betreuung",
        "partner_id": ids["partner"],
        "item_ids": [ids["lizenz"], later],
        "starts_on": f"{ids['year']}-01-01",
        "net_cents": 1_000,
        "tax_rate_bp": 0,
        "interval": "jaehrlich",
    }
    assert editor.post(f"{BASE}/contracts", json=body, headers=HEADERS).status_code == 201
    now = editor.get(f"{BASE}/contracts", params={"year": ids["year"]}).json()["entries"][0]
    # Im laufenden Jahr läuft nur „Lizenzen“: 100 %
    assert {entry["id"]: entry["share_bp"] for entry in now["items"]} == {
        ids["lizenz"]: 10_000,
        later: 0,
    }
    future = editor.get(f"{BASE}/contracts", params={"year": ids["year"] + 2}).json()["entries"][0]
    # Später laufen beide: 30.000 zu 40.000
    assert {entry["id"]: entry["share_bp"] for entry in future["items"]} == {
        ids["lizenz"]: 4_286,
        later: 5_714,
    }
