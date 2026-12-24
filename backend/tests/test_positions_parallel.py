"""Stellen löschen, während jemand etwas an sie hängt: nie 500, nichts verschwindet still."""

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from tests.test_m365_api import ORIGIN, client_for
from werkbank.modules.inventory.models import (
    InventoryHardware,
    InventoryKind,
    InventoryPosition,
    InventoryWorkplace,
    InventoryWorkplacePosition,
)
from werkbank.modules.licensing.models import LicPackage, LicPosition, lic_position_packages

pytestmark = pytest.mark.db

HEADERS = {"Origin": ORIGIN}
GROUP = "a1650000-0000-0000-0000-00000000000a"
ROLES = ["Bestand.Editor", "Lizenzen.Verwaltung"]
ROUNDS = 12


@pytest.mark.parametrize("way", ["bestand", "lizenz", "bestand_mehrfach", "lizenz_mehrfach"])
@pytest.mark.parametrize("what", ["paket", "paket_mehrfach", "geraet", "arbeitsplatz"])
def test_delete_and_attach(db_session: Session, way: str, what: str) -> None:
    db = db_session
    # Je Anfrage eine eigene Sitzung im selben Prozess
    first, second = client_for(ROLES, "lauf-a"), client_for(ROLES, "lauf-b")
    kind = InventoryKind(name="Lauf-Art")
    pack = LicPackage(name="Lauf-Paket", kind="basis", group_oid=GROUP, group_name="LIC-Lauf")
    db.add_all([kind, pack])
    db.commit()
    kind_id, pack_id = kind.id, pack.id
    try:
        for number in range(ROUNDS):
            row = InventoryPosition(number=f"LAUF-{number}", name="Rennen")
            db.add(row)
            db.commit()
            stelle = row.id
            lic = db.scalar(
                select(LicPosition.id).where(LicPosition.inventory_position_id == stelle)
            )
            assert lic is not None
            attach, remove = _attach(what, stelle, lic, kind_id, pack_id), _remove(way, stelle, lic)
            with ThreadPoolExecutor(2) as pool:
                jobs = [pool.submit(attach, first), pool.submit(remove, second)]
                attached, removed = (job.result() for job in jobs)
            assert attached.status_code < 500 and removed.status_code < 500, (
                attached.text,
                removed.text,
            )
            db.expire_all()
            left = db.scalar(select(InventoryPosition.id).where(InventoryPosition.id == stelle))
            if attached.is_success and attached.json().get("affected", 1):
                assert left is not None, "Zugesagt und trotzdem mit gelöscht"
                assert _count(db, stelle, lic) == 1
    finally:
        db.rollback()
        numbers = select(InventoryPosition.id).where(InventoryPosition.number.like("LAUF-%"))
        db.execute(delete(InventoryHardware).where(InventoryHardware.kind_id == kind_id))
        places = list(
            db.scalars(
                select(InventoryWorkplacePosition.workplace_id).where(
                    InventoryWorkplacePosition.position_id.in_(numbers)
                )
            )
        )
        db.execute(delete(InventoryWorkplace).where(InventoryWorkplace.id.in_(places)))
        db.execute(delete(InventoryPosition).where(InventoryPosition.number.like("LAUF-%")))
        db.execute(delete(LicPackage).where(LicPackage.id == pack_id))
        db.execute(delete(InventoryKind).where(InventoryKind.id == kind_id))
        db.commit()


def _count(db: Session, stelle: int, lic: int) -> int:
    return sum(
        db.scalar(select(func.count()).where(condition)) or 0
        for condition in (
            InventoryHardware.position_id == stelle,
            InventoryWorkplacePosition.position_id == stelle,
            lic_position_packages.c.position_id == lic,
        )
    )


def _attach(
    what: str, stelle: int, lic: int, kind_id: int, pack_id: int
) -> Callable[[TestClient], Any]:
    path, body = {
        "paket": (f"/api/licensing/positions/{lic}", {"title": "Rennen", "package_ids": [pack_id]}),
        "paket_mehrfach": (
            "/api/licensing/positions/bulk/apply",
            {"ids": [lic], "action": "setzen", "field": "package_add", "value": str(pack_id)},
        ),
        "geraet": (
            "/api/inventory/hardware",
            {"kind_id": kind_id, "name": "Gerät", "position_id": stelle},
        ),
        "arbeitsplatz": ("/api/inventory/workplaces", {"position_ids": [stelle]}),
    }[what]
    method = "PUT" if what == "paket" else "POST"
    return lambda client: client.request(method, path, json=body, headers=HEADERS)


def _remove(way: str, stelle: int, lic: int) -> Callable[[TestClient], Any]:
    area, number = ("licensing", lic) if way.startswith("lizenz") else ("inventory", stelle)
    base = f"/api/{area}/positions"
    if way.endswith("mehrfach"):
        body = {"ids": [number], "action": "loeschen"}
        return lambda client: client.post(f"{base}/bulk/apply", json=body, headers=HEADERS)
    return lambda client: client.delete(f"{base}/{number}", headers=HEADERS)


@pytest.mark.parametrize("area", ["licensing", "inventory"])
def test_numbers_beyond_the_database_are_refused(db_session: Session, area: str) -> None:
    client = client_for(ROLES, "lauf-a")
    base = f"/api/{area}/positions"
    huge = 99999999999999999999
    assert client.delete(f"{base}/{huge}", headers=HEADERS).status_code == 422
    for number in (2_147_483_648, huge):
        body: dict[str, Any] = {"ids": [number], "action": "loeschen"}
        assert client.post(f"{base}/bulk/preview", json=body, headers=HEADERS).status_code == 422
    created = client.post(
        base, json={"title": "Grenze", "name": "Grenze", "department_id": huge}, headers=HEADERS
    )
    assert created.status_code == 422


def test_bulk_text_fits_the_column(db_session: Session) -> None:
    client = client_for(ROLES, "lauf-a")
    created = client.post("/api/licensing/positions", json={"title": "Grenze"}, headers=HEADERS)
    lic = created.json()["id"]
    try:
        for field, value in (
            ("group_label", "x" * 41),
            ("staff_group", "x" * 121),
            ("staff_group", "a\x00\nb"),
            ("department_id", "99999999999999999999"),
            ("package_add", "99999999999999999999"),
        ):
            body = {"ids": [lic], "action": "setzen", "field": field, "value": value}
            answer = client.post("/api/licensing/positions/bulk/apply", json=body, headers=HEADERS)
            assert answer.status_code == 422, (field, answer.text)
    finally:
        client.delete(f"/api/licensing/positions/{lic}", headers=HEADERS)
