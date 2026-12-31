"""„Was ist passiert?“: Relevanz, Rechte, Zeitraum, letzter Besuch und Aufgaben."""

import uuid
from collections.abc import Iterator
from datetime import timedelta

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_m365_api import ORIGIN, client_for
from werkbank.core import catchup
from werkbank.core.models import Notification, User
from werkbank.core.notifications import KINDS
from werkbank.core.sessions import now_utc
from werkbank.modules.budget.models import (
    BudgetAccount,
    BudgetContract,
    BudgetInvoice,
    BudgetItem,
    BudgetPartner,
    BudgetStatistic,
    BudgetTag,
)
from werkbank.modules.monitoring.netbird.models import NbChange

BASE = "/api/catchup"
HEADERS = {"Origin": ORIGIN}


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        db_session.execute(delete(Notification))
        db_session.execute(delete(NbChange))
        for model in (
            BudgetStatistic,
            BudgetTag,
            BudgetInvoice,
            BudgetContract,
            BudgetItem,
            BudgetPartner,
            BudgetAccount,
        ):
            db_session.execute(delete(model))
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


def user_row(db: Session, oid: str) -> User:
    return db.scalars(select(User).where(User.entra_oid == f"test:{oid}")).one()


def note(db: Session, user_id: uuid.UUID, kind: str, title: str, ago: timedelta) -> None:
    db.add(
        Notification(user_id=user_id, kind=kind, title=title, link="/x", created_at=now_utc() - ago)
    )


def test_levels_only_name_known_kinds() -> None:
    assert set(KINDS) >= catchup.NEEDS_YOU
    assert set(KINDS) >= catchup.IMPORTANT
    assert not catchup.NEEDS_YOU & catchup.IMPORTANT
    assert catchup.level_of("budget.rechnung_pruefen") == "braucht_dich"
    assert catchup.level_of("tenant.stoerung") == "wichtig"
    assert catchup.level_of("budget.rechnung_gebucht") == "info"


def test_touch_visit_starts_new_visit_after_gap() -> None:
    now = now_utc()
    row = User(entra_oid="x", display_name="X")
    catchup.touch_visit(row, now)
    assert row.catchup_since == now - catchup.FIRST_VISIT
    # Kurz danach: derselbe Besuch, Stand bleibt
    catchup.touch_visit(row, now + timedelta(minutes=30))
    assert row.catchup_since == now - catchup.FIRST_VISIT
    # Nach der Pause: Stand ist der vorige Besuch
    later = now + timedelta(hours=5)
    catchup.touch_visit(row, later)
    assert row.catchup_since == now + timedelta(minutes=30)
    assert row.catchup_visit_at == later


@pytest.mark.db
def test_catchup_groups_by_level_and_respects_roles(db: Session) -> None:
    client = client_for(["Budget.Manager"], "catchup-a")
    db.expire_all()
    me = user_row(db, "catchup-a")
    for i in range(3):
        note(db, me.id, "budget.rechnung_pruefen", f"Rechnung {i}", timedelta(hours=i + 1))
    note(db, me.id, "budget.kuendigung", "Vertrag", timedelta(hours=2))
    note(db, me.id, "budget.rechnung_gebucht", "Gebucht", timedelta(hours=3))
    # Art ohne passende Rolle in der Sitzung: taucht nirgends auf, auch nicht als Zahl
    note(db, me.id, "tenant.stoerung", "Störung", timedelta(hours=1))
    # Zu alt für 24 Stunden
    note(db, me.id, "budget.kuendigung", "Alt", timedelta(days=3))
    db.commit()

    data = client.get(BASE, params={"period": "24h"}).json()
    assert data["period"] == "24h"
    levels = {level["level"]: level for level in data["levels"]}
    assert levels["braucht_dich"]["count"] == 3
    bundle = levels["braucht_dich"]["entries"][0]
    assert bundle["count"] == 3 and len(bundle["items"]) == 3
    assert bundle["items"][0]["title"] == "Rechnung 0"
    assert levels["wichtig"]["count"] == 1
    assert levels["info"]["count"] == 1
    assert data["total"] == 5
    assert [m["module"] for m in data["modules"]] == ["IT-Budget"]
    assert "Störung" not in str(data)

    week = client.get(BASE, params={"period": "7d"}).json()
    assert week["total"] == 6

    other = client.get(BASE, params={"period": "7d", "bereich": "Tickets"}).json()
    assert other["total"] == 0
    assert other["modules"][0]["module"] == "IT-Budget"


@pytest.mark.db
def test_other_people_see_nothing_of_mine(db: Session) -> None:
    client_for(["Budget.Manager"], "catchup-b")
    other = client_for(["Budget.Manager"], "catchup-c")
    db.expire_all()
    note(db, user_row(db, "catchup-b").id, "budget.rechnung_pruefen", "Nur B", timedelta(hours=1))
    db.commit()
    assert other.get(BASE, params={"period": "24h"}).json()["total"] == 0


@pytest.mark.db
def test_summary_seen_and_period(db: Session) -> None:
    client = client_for(["Budget.Manager"], "catchup-d")
    db.expire_all()
    me = user_row(db, "catchup-d")
    me.catchup_visit_at = None
    me.catchup_since = None
    note(db, me.id, "budget.rechnung_pruefen", "Neu", timedelta(hours=1))
    db.commit()

    summary = client.get(f"{BASE}/summary").json()
    assert summary["total"] == 1 and summary["needs_you"] == 1
    assert summary["modules"][0] == {
        "module": "IT-Budget",
        "total": 1,
        "needs_you": 1,
        "important": 0,
    }

    # Ohne Origin abgelehnt (CSRF), mit Origin gesetzt
    assert client.post(f"{BASE}/seen").status_code == 403
    assert client.post(f"{BASE}/seen", headers=HEADERS).status_code == 200
    assert client.get(f"{BASE}/summary").json()["total"] == 0
    assert client.get(BASE).json()["total"] == 0

    # Zeitraum wird je Person gemerkt
    assert client.put(f"{BASE}/period", json={"period": "7d"}, headers=HEADERS).status_code == 200
    data = client.get(BASE).json()
    assert data["period"] == "7d" and data["total"] == 1
    bad = client.put(f"{BASE}/period", json={"period": "1j"}, headers=HEADERS)
    assert bad.status_code == 422


@pytest.mark.db
def test_netbird_task_only_for_approvers(db: Session) -> None:
    db.add(
        NbChange(
            detected_at=now_utc(),
            kind="policy",
            object_id="p1",
            object_name="Beispiel",
            action="geaendert",
            summary="Regel geändert",
            fields=[],
            initiator="Ina Beispiel",
            initiator_kind="person",
            via="",
            critical=True,
            status="offen",
        )
    )
    db.commit()
    approver = client_for(["NetBird.Approver"], "catchup-nb")
    reader = client_for(["NetBird.Reader"], "catchup-nb-leser")
    tasks = approver.get("/api/tasks").json()["tasks"]
    netbird = [t for t in tasks if t["title"] == "Änderung in NetBird bestätigen"]
    assert netbird and netbird[0]["count"] == 1
    # Nur Bestätiger: auf der Startseite unter „Für dich“
    assert netbird[0]["group"] == "dich"
    assert "davon 1 kritisch" in netbird[0]["subtitle"]
    assert not [t for t in reader.get("/api/tasks").json()["tasks"] if "NetBird" in t["title"]]


@pytest.mark.db
def test_budget_managers_see_new_items_and_invoices_of_others(db: Session) -> None:
    from tests.test_budget import post

    editor = client_for(["Budget.Editor"], "catchup-budget-it")
    manager = client_for(["Budget.Manager"], "catchup-budget-verwalter")
    account = post(
        editor, "/accounts", {"number": "6815", "name": "Software", "kind": "laufend"}
    ).json()
    item = post(editor, "/items", {"account_id": account["id"], "name": "Zeiterfassung"}).json()
    post(manager, "/items", {"account_id": account["id"], "name": "Eigener Posten"})
    partner = post(editor, "/partners", {"name": "Beispiel Software GmbH"}).json()
    year = manager.get("/api/budget/settings").json()["current_year"]
    invoice = {
        "invoicer_id": partner["id"],
        "number": "RE-1",
        "invoice_date": f"{year}-02-10",
        "lines": [
            {"item_id": item["id"], "net_cents": 10_000, "tax_rate_bp": 1900, "description": "x"}
        ],
    }
    assert post(editor, "/invoices", invoice).status_code == 201
    # Eigene Rechnung des Verwalters (gleich gebucht) zählt nicht
    assert post(manager, "/invoices", {**invoice, "number": "RE-2"}).status_code == 201

    data = manager.get(BASE, params={"period": "24h"}).json()
    info = {level["level"]: level for level in data["levels"]}["info"]
    entries = {entry["kind"]: entry for entry in info["entries"]}
    items = entries["budget.posten_neu"]
    assert items["count"] == 1 and items["module"] == "IT-Budget"
    assert items["items"][0]["title"].endswith("Zeiterfassung")
    assert items["items"][0]["link"] == f"/budget/posten/{item['id']}"
    invoices = entries["budget.rechnung_neu"]
    assert invoices["count"] == 1
    assert invoices["items"][0]["title"] == "Rechnung RE-1 von Beispiel Software GmbH"
    assert "IT-Budget" in [m["module"] for m in data["modules"]]

    # Die IT (Bearbeiter) sieht das nicht
    other = editor.get(BASE, params={"period": "24h"}).json()
    assert "budget.posten_neu" not in str(other) and "budget.rechnung_neu" not in str(other)


@pytest.mark.db
def test_summary_shows_the_most_urgent_in_plain_text(db: Session) -> None:
    client = client_for(["Budget.Manager"], "catchup-klartext")
    db.expire_all()
    me = user_row(db, "catchup-klartext")
    for i in range(4):
        note(db, me.id, "budget.rechnung_pruefen", f"Prüfen {i}", timedelta(hours=i + 2))
    note(db, me.id, "budget.kuendigung", "Vertrag neu", timedelta(minutes=5))
    note(db, me.id, "budget.kuendigung", "Vertrag alt", timedelta(hours=9))
    note(db, me.id, "budget.rechnung_gebucht", "Gebucht", timedelta(minutes=1))
    # Ohne passende Rolle in der Sitzung auch nicht im Klartext
    note(db, me.id, "tenant.stoerung", "Störung", timedelta(minutes=1))
    db.commit()

    data = client.get(f"{BASE}/summary").json()
    # Erst „Braucht dich“ (neuestes zuerst), dann „Wichtig“, höchstens fünf
    assert [item["title"] for item in data["highlights"]] == [
        "Prüfen 0",
        "Prüfen 1",
        "Prüfen 2",
        "Prüfen 3",
        "Vertrag neu",
    ]
    assert data["highlights"][0]["level"] == "braucht_dich"
    assert data["highlights"][4]["level"] == "wichtig"
    assert data["info_modules"] == ["IT-Budget"]
    assert data["total"] == 7
    assert "Störung" not in str(data)
