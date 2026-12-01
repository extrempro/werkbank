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
    assert done == {"affected": 2, "unchanged": 0, "skipped": 1}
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
