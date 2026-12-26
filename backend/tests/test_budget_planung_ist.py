"""IT-Budget: Planung und Ist nach Planart (Übersicht und Statistik)."""

from datetime import UTC, datetime
from typing import Any

import pytest
from sqlalchemy.orm import Session

from tests.test_budget_planart import BASE, HEADERS, db  # noqa: F401
from tests.test_m365_api import client_for
from werkbank.modules.budget import api as budget_api
from werkbank.modules.budget.statistics import item_expected

TODAY = datetime(2026, 11, 21, 10, 0, tzinfo=UTC)


def test_expected_takes_the_higher_of_plan_and_sure_costs() -> None:
    # Offen: das Höhere aus Plan und Sicherem (Vertragszahlungen sind Teil des Plans)
    assert item_expected(12_000, 1_190, 0, 100, closed=False) == 12_000
    assert item_expected(1_000, 900, 300, 0, closed=False) == 1_200
    # Ohne Plan (läuft nicht oder ungeplant ohne Betrag)
    assert item_expected(None, 0, 2_380, 0, closed=False) == 2_380
    # Abgeschlossen: nur noch das Sichere
    assert item_expected(12_000, 1_190, 0, 100, closed=True) == 1_290


def _post(client: Any, path: str, body: dict[str, Any]) -> dict[str, Any]:
    response = client.post(f"{BASE}{path}", json=body, headers=HEADERS)
    assert response.status_code == 201, response.text
    return dict(response.json())


@pytest.mark.db
def test_overview_and_summary_show_plan_and_actual_by_plan_type(
    db: Session,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(budget_api, "now_utc", lambda: TODAY)
    manager = client_for(["Budget.Manager"], "planung-verwalter")
    editor = client_for(["Budget.Editor"], "planung-it")
    reader = client_for(["Budget.Reader"], "planung-leser")
    account = _post(manager, "/accounts", {"number": "6815", "name": "Software", "kind": "laufend"})
    partner = _post(manager, "/partners", {"name": "Beispiel Software AG"})

    def item(name: str, amount: int, end: int | None, **extra: Any) -> int:
        body = {
            "account_id": account["id"],
            "partner_id": partner["id"],
            "name": name,
            "amount_cents": amount,
            "start_year": 2026,
            "end_year": end,
            **extra,
        }
        return int(_post(manager, "/items", body)["id"])

    fixed = item("Lizenzen", 12_000, None)
    planned = item("Schulung", 5_000, 2026, plan_type="geplant")
    surprise = item("Ersatzteil", 3_000, 2026)

    def invoice(client: Any, item_id: int, number: str, net: int) -> None:
        _post(
            client,
            "/invoices",
            {
                "invoicer_id": partner["id"],
                "internal_number": number,
                "number": number,
                "invoice_date": "2026-10-01",
                "lines": [{"item_id": item_id, "net_cents": net, "description": "Test"}],
            },
        )

    # Vertrag vor den Rechnungen: Positionen auf Posten mit Vertrag schließen nicht ab
    _post(
        manager,
        "/contracts",
        {
            "title": "Wartung",
            "partner_id": partner["id"],
            "item_ids": [fixed],
            "starts_on": "2026-10-01",
            "net_cents": 12_000,
            "tax_rate_bp": 0,
            "interval": "jaehrlich",
        },
    )

    invoice(manager, fixed, "RE-1", 1_000)  # gebucht: 1.190 brutto
    invoice(editor, surprise, "RE-2", 2_000)  # zu prüfen: 2.380 brutto
    plan = reader.get(f"{BASE}/overview", params={"year": 2026}).json()["plan"]
    assert plan["frame_cents"] is None
    assert plan["buffer_cents"] is None and plan["room_cents"] is None
    by_type = {entry["plan_type"]: entry for entry in plan["types"]}
    assert by_type["fix"] == {
        "plan_type": "fix",
        "plan_cents": 12_000,
        "actual_cents": 1_190,
        "expected_cents": 12_000,
        "items": 1,
    }
    assert (by_type["geplant"]["plan_cents"], by_type["geplant"]["expected_cents"]) == (
        5_000,
        5_000,
    )
    # Ungeplant hat keinen Plan; erwartet wird das Höhere aus Betrag und zu Prüfendem
    assert by_type["ungeplant"]["plan_cents"] is None
    assert by_type["ungeplant"]["expected_cents"] == 3_000
    assert (plan["planned_cents"], plan["expected_cents"], plan["actual_cents"]) == (
        17_000,
        20_000,
        1_190,
    )
    assert [entry["id"] for entry in plan["unplanned_recent"]] == [surprise]
    # Auch je Konto und je Posten zählt Ungeplantes nicht zum Geplanten
    overview = reader.get(f"{BASE}/overview", params={"year": 2026}).json()
    assert overview["rows"][0]["expected_cents"] == 17_000
    rows = {row["item"]["id"]: row for row in overview["items"]}
    assert rows[surprise]["expected_cents"] is None
    assert planned in {entry["id"] for entry in reader.get(f"{BASE}/items").json()}

    assert (
        manager.put(f"{BASE}/frames/2026", json={"amount_cents": 30_000}, headers=HEADERS)
    ).status_code == 200
    plan = reader.get(f"{BASE}/overview", params={"year": 2026}).json()["plan"]
    assert (plan["frame_cents"], plan["buffer_cents"], plan["room_cents"]) == (
        30_000,
        13_000,
        10_000,
    )
    summary = reader.get(f"{BASE}/statistics/summary", params={"year": 2026}).json()["plan"]
    assert summary == plan


def test_items_running_on_count_as_fixed_costs_after_their_first_year() -> None:
    from werkbank.modules.budget.models import BudgetItem
    from werkbank.modules.budget.plan import plan_in, plan_type_in

    surprise = BudgetItem(plan_type="ungeplant", start_year=2025, end_year=None, amount_cents=900)
    assert plan_type_in(surprise, 2025) == "ungeplant"
    assert plan_in(surprise, 2025) is None
    assert plan_type_in(surprise, 2026) == "fix"
    assert plan_in(surprise, 2026) == 900
    added = BudgetItem(plan_type="geplant", start_year=2026, end_year=2028, amount_cents=100)
    assert [plan_type_in(added, year) for year in (2026, 2027)] == ["geplant", "fix"]
