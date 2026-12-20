"""IT-Budget: Jahresplanung (berechneter Plan, abweichend planen, fester Rahmen)."""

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


def test_plan_book_prefers_planning_then_item() -> None:
    item = BudgetItem(id=7, plan_type="fix", start_year=2025, end_year=None, amount_cents=900)
    book = PlanBook(computed={2026: {7: 1_200}})
    assert book.plan(item, 2026) == 1_200
    assert book.plan(item, 2027) == 900
    assert book.basis(item, 2027) == 900


def _post(client: Any, path: str, body: dict[str, Any]) -> dict[str, Any]:
    response = client.post(f"{BASE}{path}", json=body, headers=HEADERS)
    assert response.status_code == 201, response.text
    return dict(response.json())


@pytest.mark.db
def test_annual_plan_calculates_plans_with_fixed_frame(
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
    assert (data["frame_cents"], data["buffer_cents"], data["frame_from"]) == (None, None, None)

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

    # Kein Bewilligen und Festschreiben mehr: die alten Schnittstellen gibt es nicht
    for gone in ("freeze", "unfreeze"):
        assert manager.post(f"{BASE}/annual-plan/2026/{gone}", headers=HEADERS).status_code in (
            404,
            405,
        )

    # Fester Rahmen: einmal eintragen, gilt auch in den Jahren danach
    assert (
        manager.put(f"{BASE}/frames/2026", json={"amount_cents": 100_000}, headers=HEADERS)
    ).status_code == 200
    data = reader.get(f"{BASE}/annual-plan/2026").json()
    assert (data["frame_cents"], data["frame_from"]) == (100_000, None)
    assert data["buffer_cents"] == 100_000 - 86_000
    later = reader.get(f"{BASE}/annual-plan/2027").json()
    assert later["frame_cents"] == 100_000
    assert later["frame_from"]  # Name des Jahrs, aus dem er kommt
    overview = reader.get(f"{BASE}/overview", params={"year": 2027}).json()
    assert overview["plan"]["frame_cents"] == 100_000
    # Vorher gibt es keinen
    assert (
        reader.get(f"{BASE}/overview", params={"year": 2025}).json()["plan"]["frame_cents"] is None
    )

    # Ändern bleibt möglich (selten); wer, wann und der Betrag davor bleiben sichtbar
    assert (
        manager.put(f"{BASE}/frames/2026", json={"amount_cents": 120_000}, headers=HEADERS)
    ).status_code == 200
    frames = {row["year"]: row for row in reader.get(f"{BASE}/frames").json()}
    assert frames[2026]["amount_cents"] == 120_000
    assert frames[2026]["previous_cents"] == 100_000
    assert frames[2026]["updated_by_name"]
    # Ein späteres Jahr mit eigenem Betrag gilt ab dort
    assert (
        manager.put(f"{BASE}/frames/2028", json={"amount_cents": 90_000}, headers=HEADERS)
    ).status_code == 200
    assert reader.get(f"{BASE}/annual-plan/2027").json()["frame_cents"] == 120_000
    assert reader.get(f"{BASE}/annual-plan/2028").json()["frame_cents"] == 90_000

    # Der Plan folgt weiter jeder Änderung an den Posten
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
    assert types["geplant"]["plan_cents"] == 6_000 + 9_000
    # Ein Posten ohne Abhängigkeiten lässt sich weiter löschen
    late = item("Nachzügler", 7_000, 2026, plan_type="geplant")
    assert manager.delete(f"{BASE}/items/{late}", headers=HEADERS).status_code == 200

    export = reader.get(f"{BASE}/annual-plan/2026/export")
    assert export.status_code == 200
    assert export.headers["content-type"] == XLSX_TYPE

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
        "budget.planung_exportiert",
    } <= actions
