# ruff: noqa: F811  (Fixtures aus test_doku)
"""Dokumentation: Verweise auf Abteilungen und Rückverweise auf ihrer Seite."""

from collections.abc import Iterator

import pytest
from sqlalchemy import delete
from sqlalchemy.orm import Session

from tests.test_doku import BASE, client_for, db, space  # noqa: F401
from tests.test_doku_d3 import page_with, ref
from werkbank.modules.inventory.models import InventoryDepartment

IT = ["Doku.Nutzer", "Bestand.Editor"]
NAME = "Doku-Abteilung 100%"


@pytest.fixture
def department(db: Session) -> Iterator[int]:
    made = client_for("Ina Beispiel", IT).post(
        "/api/inventory/departments", json={"name": NAME, "color": "blau", "short": "DA7"}
    )
    assert made.status_code == 201, made.text
    row = next(entry for entry in made.json()["departments"] if entry["name"] == NAME)
    yield int(row["id"])
    db.rollback()
    db.execute(delete(InventoryDepartment).where(InventoryDepartment.id == row["id"]))
    db.commit()


def test_refs_and_backlinks(db: Session, space: int, department: int) -> None:
    ina = client_for("Ina Beispiel", IT)
    lea = client_for("Lea Leser", ["Doku.Nutzer"])
    wanted = {"refs": [{"kind": "abteilung", "id": str(department)}]}
    [seen] = ina.post(f"{BASE}/refs/resolve", json=wanted).json()
    assert (seen["title"], seen["href"]) == (NAME, f"/bestand/abteilungen/{department}")
    # Ohne Recht im IT-Bestand: nichts über die Abteilung, auch nicht, dass es sie gibt
    [hidden] = lea.post(f"{BASE}/refs/resolve", json=wanted).json()
    assert not hidden["allowed"] and not hidden["found"] and not hidden["title"]

    for query in ("doku-abt", "DA7", "100%"):
        params = {"kind": "abteilung", "q": query}
        assert str(department) in [
            hit["id"] for hit in ina.get(f"{BASE}/refs/search", params=params).json()
        ]
        assert lea.get(f"{BASE}/refs/search", params=params).json() == []

    odd = ina.get(f"{BASE}/refs/search", params={"kind": "abteilung", "q": "a\x00b"})
    assert (odd.status_code, odd.json()) == (200, [])

    page = page_with(ina, space, "Notfallplan", ref("abteilung", str(department)))
    params = {"kind": "abteilung", "id": str(department)}
    back = ina.get(f"{BASE}/backlinks", params=params).json()
    assert [entry["id"] for entry in back] == [page["id"]]
    assert lea.get(f"{BASE}/backlinks", params=params).json() == []

    # Gelöschte Abteilung: Der Verweis bleibt auf der Seite und sagt, dass es sie nicht gibt
    db.execute(delete(InventoryDepartment).where(InventoryDepartment.id == department))
    db.commit()
    [gone] = ina.post(f"{BASE}/refs/resolve", json=wanted).json()
    assert gone["allowed"] and not gone["found"] and not gone["title"]
