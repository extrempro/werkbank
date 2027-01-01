"""IT-Bestand, Netz: zuständige Abteilung an DNS-Zonen und öffentlichen IP-Blöcken."""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, login_as, make_app
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import InventoryDepartment
from werkbank.modules.network.models import NetIpAddress, NetIpBlock, NetRecord, NetZone

pytestmark = pytest.mark.db

API = "/api/netz"
EDITOR = ["Netz.Reader", "Netz.Editor"]
PREFIX = "Netzzuständig"
# Pfad der Liste, Schlüssel der Einträge darin, Tabelle, Angaben zweier Einträge
ZONES = ("/zones", "zones", NetZone, {"name": "example.com"}, {"name": "example.org"})
BLOCKS = (
    "/ip-blocks",
    "blocks",
    NetIpBlock,
    {"cidr": "203.0.113.8/29"},
    {"cidr": "198.51.100.0/28"},
)
KINDS = pytest.mark.parametrize("kind", [ZONES, BLOCKS], ids=["zonen", "bloecke"])


def clean(db: Session) -> None:
    db.rollback()
    for table in (NetIpAddress, NetIpBlock, NetRecord, NetZone):
        db.execute(delete(table))
    db.execute(delete(InventoryDepartment).where(InventoryDepartment.name.like(f"{PREFIX}%")))
    db.commit()


@pytest.fixture
def db(migrated_db: None, db_session: Session) -> Iterator[Session]:
    clean(db_session)
    yield db_session
    clean(db_session)


@pytest.fixture
def client(db: Session, tmp_path: Path) -> TestClient:
    found: TestClient = client_for(make_app(settings_with_key(tmp_path)))
    login_as(found, EDITOR, oid="netz-pflege")
    return found


def send(client: TestClient, method: str, path: str, body: Any = None, code: int = 200) -> Any:
    answer = client.request(method, f"{API}{path}", json=body, headers=HEADERS)
    assert answer.status_code == code, answer.text
    return answer.json()


def departments(db: Session) -> tuple[int, int]:
    rows = [InventoryDepartment(name=f"{PREFIX} {name}", short=name) for name in ("N1", "N2")]
    db.add_all(rows)
    db.commit()
    return rows[0].id, rows[1].id


def listed(client: TestClient, kind: Any) -> dict[int, Any]:
    path = "/zones" if kind is ZONES else "/ips"
    return {row["id"]: row["department"] for row in send(client, "get", path)[kind[1]]}


@KINDS
def test_department_is_required(db: Session, client: TestClient, kind: Any) -> None:
    path, _, _, body, second = kind
    # Ohne Abteilungen in den Stammdaten geht es ohne
    old = send(client, "post", path, body)["id"]
    first, other = departments(db)
    assert listed(client, kind) == {old: None}
    for missing in ({}, {"department_id": None}):
        assert "Abteilung" in send(client, "post", path, {**second, **missing}, 422)["detail"]
        # Auch wer einen älteren Eintrag bearbeitet, wählt eine
        send(client, "put", f"{path}/{old}", {**body, **missing}, 422)
    send(client, "post", path, {**second, "department_id": 2_000_000_000}, 422)
    new = send(client, "post", path, {**second, "department_id": first})["id"]
    send(client, "put", f"{path}/{old}", {**body, "department_id": other})
    shown = listed(client, kind)
    assert (shown[new]["id"], shown[old]["id"]) == (first, other)
    assert shown[new]["short"] == "N1" and shown[new]["color"]
    # Eine vor dem Update geöffnete Seite schickt das Feld nicht mit: Die Angabe bleibt
    send(client, "put", f"{path}/{new}", second)
    assert listed(client, kind)[new]["id"] == first
    send(client, "put", f"{path}/{new}", {**second, "department_id": None}, 422)
    # Vorher und nachher stehen im Audit-Log
    db.rollback()
    entry = db.scalars(
        select(AuditLog)
        .where(AuditLog.object_id == str(old), AuditLog.action.endswith(".geaendert"))
        .order_by(AuditLog.id.desc())
    ).first()
    assert entry is not None and entry.details is not None
    assert entry.details["vorher"]["abteilung"] is None
    assert entry.details["nachher"]["abteilung"] == other


@KINDS
def test_several_at_once(db: Session, client: TestClient, kind: Any) -> None:
    path, _, table, body, second = kind
    ids = [send(client, "post", path, item)["id"] for item in (body, second)]
    first, other = departments(db)
    send(client, "put", f"{path}/{ids[0]}", {**body, "department_id": first})
    bulk = {"ids": [*ids, 2_000_000_000], "action": "abteilung", "value": first}
    preview = send(client, "post", f"{path}/bulk/preview", bulk)
    assert preview["affected"] == 1 and preview["total"] == 3
    assert {group["kind"]: group["count"] for group in preview["groups"]} == {
        "aendern": 1,
        "gleich": 1,
        "nicht_moeglich": 1,
    }
    assert (preview["samples"][0]["before"], preview["samples"][0]["after"]) == (
        "ohne",
        f"{PREFIX} N1",
    )
    assert listed(client, kind)[ids[1]] is None
    send(client, "post", f"{path}/bulk/apply", bulk)
    assert {row["id"] for row in listed(client, kind).values()} == {first}
    # Das Audit-Log nennt den Eintrag und was vorher galt
    db.rollback()
    entry = db.scalars(
        select(AuditLog)
        .where(AuditLog.action.endswith(".mehrfach_abteilung"))
        .order_by(AuditLog.id.desc())
    ).first()
    assert entry is not None and entry.details is not None
    (line,) = entry.details["liste"]
    assert line.startswith(f"{ids[1]}: ") and line.endswith("(vorher ohne)")
    # Austragen geht nicht, solange es Abteilungen gibt; unbekannte auch nicht
    for value in (None, 2_000_000_000):
        for step in ("preview", "apply"):
            send(client, "post", f"{path}/bulk/{step}", {**bulk, "value": value}, 422)
    send(client, "post", f"{path}/bulk/apply", {**bulk, "action": "loeschen"}, 422)
    assert {row["id"] for row in listed(client, kind).values()} == {first}
    # Nur lesen: weder einzeln noch gesammelt
    login_as(client, ["Netz.Reader"], oid="netz-leser")
    for step in ("preview", "apply"):
        send(client, "post", f"{path}/bulk/{step}", {**bulk, "value": other}, 403)
    send(client, "put", f"{path}/{ids[0]}", {**body, "department_id": other}, 403)
    login_as(client, ["Bestand.Reader", "Bestand.Editor"], oid="bestand")
    send(client, "post", f"{path}/bulk/apply", {**bulk, "value": other}, 403)
    db.rollback()
    assert set(db.scalars(select(table.department_id))) == {first}


@KINDS
def test_used_department_stays(db: Session, client: TestClient, kind: Any) -> None:
    path, _, _, body, _ = kind
    first, other = departments(db)
    entry = send(client, "post", path, {**body, "department_id": first})["id"]
    login_as(client, ["Bestand.Reader", "Bestand.Editor"], oid="bestand")
    url = "/api/inventory/departments"
    answer = client.delete(f"{url}/{first}", headers=HEADERS)
    assert answer.status_code == 409 and "zuständig" in answer.json()["detail"]
    assert client.delete(f"{url}/{other}", headers=HEADERS).status_code == 200
    login_as(client, EDITOR, oid="netz-pflege")
    send(client, "delete", f"{path}/{entry}")
    login_as(client, ["Bestand.Reader", "Bestand.Editor"], oid="bestand")
    assert client.delete(f"{url}/{first}", headers=HEADERS).status_code == 200


def test_shown_elsewhere(db: Session, client: TestClient) -> None:
    """Seite der Zone, Liste der Netze und die Excel-Dateien"""
    first, _ = departments(db)
    zone = send(client, "post", "/zones", {"name": "example.com", "department_id": first})["id"]
    block = send(client, "post", "/ip-blocks", {"cidr": "203.0.113.8/29", "department_id": first})
    send(client, "post", "/ips", {"address": "203.0.113.10", "purpose": "nat"})
    detail = send(client, "get", f"/zones/{zone}")
    assert detail["zone"]["department"]["id"] == first
    assert first in [row["id"] for row in detail["departments"]]
    public = send(client, "get", "/netze")["public"]
    assert [(row["id"], row["department"]["id"]) for row in public] == [(block["id"], first)]
    for path in ("/zones/export", "/ips/export"):
        answer = client.post(f"{API}{path}", json={"ids": None}, headers=HEADERS)
        rows = sheet_rows(answer.content)
        assert "Zuständig" in rows[0] and f"{PREFIX} N1" in rows[1], path
