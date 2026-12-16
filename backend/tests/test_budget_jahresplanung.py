"""IT-Budget: Jahresplanung (berechneter Plan, abweichend planen, festschreiben)."""

from datetime import UTC, datetime
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_budget_planart import BASE, HEADERS, db  # noqa: F401
from tests.test_m365_api import client_for
from werkbank.core.models import AuditLog
from werkbank.core.xlsx import XLSX_TYPE
from werkbank.modules.budget import api as budget_api
from werkbank.modules.budget.models import BudgetItem
from werkbank.modules.budget.plan import PlanBook

TODAY = datetime(2026, 11, 21, 10, 0, tzinfo=UTC)


def test_plan_book_prefers_frozen_then_planning_then_item() -> None:
    item = BudgetItem(id=7, plan_type="fix", start_year=2025, end_year=None, amount_cents=900)
    book = PlanBook(frozen={2025: {7: 500}}, computed={2026: {7: 1_200}})
    assert book.plan(item, 2025) == 500
    assert book.plan(item, 2026) == 1_200
    assert book.plan(item, 2027) == 900
    # Im festgeschriebenen Jahr hat ein später dazugekommener Posten keinen Plan
    later = BudgetItem(id=8, plan_type="fix", start_year=2025, end_year=None, amount_cents=300)
    assert book.plan(later, 2025) is None
    assert book.basis(later, 2025) == 300


def _post(client: Any, path: str, body: dict[str, Any]) -> dict[str, Any]:
    response = client.post(f"{BASE}{path}", json=body, headers=HEADERS)
    assert response.status_code == 201, response.text
    return dict(response.json())


@pytest.mark.db
def test_annual_plan_calculates_plans_and_can_be_frozen(
    db: Session,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(budget_api, "now_utc", lambda: TODAY)
    manager = client_for(["Budget.Manager"], "jahresplan-verwalter")
    editor = client_for(["Budget.Editor"], "jahresplan-it")
    reader = client_for(["Budget.Reader"], "jahresplan-leser")
    account = _post(manager, "/accounts", {"number": "6816", "name": "Lizenzen", "kind": "laufend"})
    partner = _post(manager, "/partners", {"name": "Beispiel Lizenz AG"})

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

    office = item("Büro-Lizenzen", 50_000, None)
    mail = item("Mail-Lizenzen", 10_000, None)
    training = item("Schulung", 4_000, 2026, plan_type="geplant")
    empty = item("Neues Werkzeug", 0, 2026, plan_type="geplant")
    surprise = item("Ersatzteil", 3_000, 2026)
    # Ein Vertrag, zwei Posten: 3 zu 1 geteilt, eine Zahlung im Jahr
    _post(
        manager,
        "/contracts",
        {
            "title": "Lizenzvertrag",
            "partner_id": partner["id"],
            "item_ids": [office, mail],
            "starts_on": "2026-10-01",
            "net_cents": 80_000,
            "tax_rate_bp": 0,
            "interval": "jaehrlich",
            "shares": {str(office): 7_500, str(mail): 2_500},
        },
    )

    # Ohne Jahr: das nächste Geschäftsjahr
    assert reader.get(f"{BASE}/annual-plan").json()["year"] == 2027
    data = reader.get(f"{BASE}/annual-plan/2026").json()
    lines = {line["item_id"]: line for line in data["lines"]}
    # Ungeplantes steht nicht in der Planung
    assert surprise not in lines
    assert (lines[office]["source"], lines[office]["calc_cents"]) == ("vertrag", 60_000)
    assert (lines[office]["share_bp"], lines[office]["payments"]) == (7_500, 1)
    assert lines[mail]["calc_cents"] == 20_000
    assert (lines[training]["source"], lines[training]["calc_cents"]) == ("posten", 4_000)
    assert lines[empty]["problem"] == "Posten ohne Betrag"
    assert (data["fix_cents"], data["extra_cents"], data["problem_count"]) == (80_000, 4_000, 1)
    assert (data["frame_cents"], data["buffer_cents"], data["frozen"]) == (None, None, False)

    # Abweichend planen: nur Verwalter, mit Grund
    body = {"plan_cents": 6_000, "reason": "Zweite Schulung geplant"}
    url = f"{BASE}/annual-plan/2026/items/{training}"
    assert editor.put(url, json=body, headers=HEADERS).status_code == 403
    assert reader.put(url, json=body, headers=HEADERS).status_code == 403
    for bad in (
        {"plan_cents": "6000", "reason": "Grund genug"},
        {"plan_cents": 6_000, "reason": "\u200b\u200b\u200b"},
        {"plan_cents": 6_000, "reason": "Grund \u202e genug"},
        {"plan_cents": 6_000, "reason": "Grund\u2028genug"},
        {"plan_cents": 6_000, "reason": "  "},
        {"plan_cents": -1, "reason": "Grund genug"},
        {"plan_cents": 6_000, "reason": "Zeile\nzwei"},
        {"plan_cents": 6_000},
    ):
        assert manager.put(url, json=bad, headers=HEADERS).status_code == 422, bad
    assert (
        manager.put(f"{BASE}/annual-plan/2026/items/{surprise}", json=body, headers=HEADERS)
    ).status_code == 404
    # Ein einzelnes Ersatzzeichen (kaputtes UTF-16) ist kein Grund
    broken = manager.put(
        url,
        content='{"plan_cents": 6000, "reason": "abc\\ud800def"}',
        headers={**HEADERS, "Content-Type": "application/json"},
    )
    assert broken.status_code == 422
    # Die Antwort spiegelt die Eingabe nicht
    assert "input" not in broken.json()["detail"][0]
    # Zu große Kennung und Jahre außerhalb des Planungsfensters
    assert (
        manager.put(f"{BASE}/annual-plan/2026/items/{2**31}", json=body, headers=HEADERS)
    ).status_code == 422
    for year in (2025, 2030):
        assert (
            manager.put(f"{BASE}/annual-plan/{year}/items/{training}", json=body, headers=HEADERS)
        ).status_code == 422
    changed = manager.put(url, json=body, headers=HEADERS)
    assert changed.status_code == 200, changed.text
    line = {entry["item_id"]: entry for entry in changed.json()["lines"]}[training]
    assert (line["calc_cents"], line["hand_cents"], line["plan_cents"]) == (4_000, 6_000, 6_000)
    assert line["reason"] == "Zweite Schulung geplant"
    # Der abweichende Plan gilt auch in der Übersicht
    overview = reader.get(f"{BASE}/overview", params={"year": 2026}).json()
    types = {entry["plan_type"]: entry for entry in overview["plan"]["types"]}
    assert (types["fix"]["plan_cents"], types["geplant"]["plan_cents"]) == (80_000, 6_000)

    # Festschreiben braucht den Rahmen und den Verwalter
    freeze = f"{BASE}/annual-plan/2026/freeze"
    assert manager.post(freeze, headers=HEADERS).status_code == 422
    assert (
        manager.put(f"{BASE}/frames/2026", json={"amount_cents": 100_000}, headers=HEADERS)
    ).status_code == 200
    assert editor.post(freeze, headers=HEADERS).status_code == 403
    frozen = manager.post(freeze, headers=HEADERS)
    assert frozen.status_code == 200, frozen.text
    assert frozen.json()["frozen"] is True
    assert frozen.json()["approved_by_name"]
    assert frozen.json()["buffer_cents"] == 100_000 - 86_000
    assert manager.post(freeze, headers=HEADERS).status_code == 409
    assert manager.put(url, json=body, headers=HEADERS).status_code == 409
    assert manager.delete(url, headers=HEADERS).status_code == 409

    # Rahmen und Posten im festgeschriebenen Plan bleiben, bis es aufgehoben ist
    assert (
        manager.put(f"{BASE}/frames/2026", json={"amount_cents": 1}, headers=HEADERS)
    ).status_code == 409
    assert manager.delete(f"{BASE}/frames/2026", headers=HEADERS).status_code == 409
    deleted = manager.delete(f"{BASE}/items/{training}", headers=HEADERS)
    assert deleted.status_code == 409, deleted.text
    # Stillgelegt oder auf ungeplant gesetzt: der feste Plan zählt weiter
    put_training = manager.put(
        f"{BASE}/items/{training}",
        json={
            "account_id": account["id"],
            "partner_id": partner["id"],
            "name": "Schulung",
            "amount_cents": 4_000,
            "start_year": 2026,
            "end_year": 2026,
            "plan_type": "ungeplant",
            "active": False,
        },
        headers=HEADERS,
    )
    assert put_training.status_code == 200, put_training.text
    still = reader.get(f"{BASE}/annual-plan/2026").json()
    assert {line["item_id"]: line for line in still["lines"]}[training]["plan_cents"] == 6_000
    assert (still["fix_cents"], still["extra_cents"]) == (80_000, 6_000)
    # Nach dem Festschreiben dazugekommen: in diesem Jahr ohne Plan
    late = item("Nachzügler", 7_000, 2026, plan_type="geplant")
    still = reader.get(f"{BASE}/annual-plan/2026").json()
    late_line = {line["item_id"]: line for line in still["lines"]}[late]
    assert (late_line["plan_cents"], late_line["calc_cents"]) == (0, 7_000)
    assert late_line["problem"].startswith("Nach dem Festschreiben")
    assert still["extra_cents"] == 6_000
    overview = reader.get(f"{BASE}/overview", params={"year": 2026}).json()
    types = {entry["plan_type"]: entry for entry in overview["plan"]["types"]}
    assert (types["fix"]["plan_cents"], types["geplant"]["plan_cents"]) == (80_000, 6_000)

    # Danach ändert ein neuer Betrag am Posten den Plan des Jahrs nicht mehr
    put = manager.put(
        f"{BASE}/items/{empty}",
        json={
            "account_id": account["id"],
            "partner_id": partner["id"],
            "name": "Neues Werkzeug",
            "amount_cents": 9_000,
            "start_year": 2026,
            "end_year": 2026,
            "plan_type": "geplant",
        },
        headers=HEADERS,
    )
    assert put.status_code == 200, put.text
    overview = reader.get(f"{BASE}/overview", params={"year": 2026}).json()
    types = {entry["plan_type"]: entry for entry in overview["plan"]["types"]}
    assert types["geplant"]["plan_cents"] == 6_000

    export = reader.get(f"{BASE}/annual-plan/2026/export")
    assert export.status_code == 200
    assert export.headers["content-type"] == XLSX_TYPE

    # Aufheben: der Plan rechnet sich wieder; abweichende Beträge bleiben
    unfreeze = f"{BASE}/annual-plan/2026/unfreeze"
    assert editor.post(unfreeze, headers=HEADERS).status_code == 403
    opened = manager.post(unfreeze, headers=HEADERS)
    assert opened.status_code == 200
    assert opened.json()["frozen"] is False
    # Die stillgelegte Schulung zählt ohne Festschreiben nicht mehr, der Nachzügler schon
    assert opened.json()["extra_cents"] == 9_000 + 7_000
    reopened = manager.put(
        f"{BASE}/items/{training}",
        json={
            "account_id": account["id"],
            "partner_id": partner["id"],
            "name": "Schulung",
            "amount_cents": 4_000,
            "start_year": 2026,
            "end_year": 2026,
            "plan_type": "geplant",
            "active": True,
        },
        headers=HEADERS,
    )
    assert reopened.status_code == 200, reopened.text
    assert manager.post(unfreeze, headers=HEADERS).status_code == 409

    reset = manager.delete(url, headers=HEADERS)
    assert reset.status_code == 200
    line = {entry["item_id"]: entry for entry in reset.json()["lines"]}[training]
    assert (line["hand_cents"], line["plan_cents"]) == (None, 4_000)
    assert manager.delete(url, headers=HEADERS).status_code == 404

    actions = set(
        db.scalars(select(AuditLog.action).where(AuditLog.action.like("budget.plan%"))).all()
    )
    assert {
        "budget.plan_abweichend",
        "budget.plan_berechnung",
        "budget.plan_festgeschrieben",
        "budget.plan_festschreiben_aufgehoben",
        "budget.planung_exportiert",
    } <= actions
