"""DNS-Abgleich: zuletzt Entschiedenes, mehrere auf einmal, Stand beim Ansehen, Export."""

from datetime import timedelta
from io import BytesIO
from pathlib import Path
from typing import Any
from zipfile import ZipFile

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS
from tests.test_auth import login_as
from tests.test_network import CHECK_API, adopt_setup, check_with, status_of
from tests.test_network import db as db  # Fixture
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.compare import PublicAnswer
from werkbank.modules.monitoring.models import MonDnsRow
from werkbank.modules.network.models import NetRecord

pytestmark = pytest.mark.db

A, B, C = (f"{name}.example.com|A" for name in ("a", "b", "c"))
RECORDS = [{"name": name, "type": "A", "value": "192.0.2.1"} for name in ("a", "b", "c")]
ANSWERS = {
    A: PublicAnswer(values=["192.0.2.2"], ttl=300),
    B: PublicAnswer(values=["192.0.2.1"], ttl=300, ttl_server="ns1.example.net"),
    C: PublicAnswer(values=["192.0.2.1"], ttl=300),
}


def post(client: Any, path: str, body: dict[str, Any]) -> Any:
    return client.post(f"{CHECK_API}/{path}", json=body, headers=HEADERS)


def seen(client: Any, key: str, **extra: Any) -> dict[str, Any]:
    return {"key": key, "stamp": status_of(client, key)["stamp"], **extra}


def test_exact_ttl_is_taken_as_it_is(db: Session, tmp_path: Path) -> None:
    client, _, settings = adopt_setup(db, tmp_path, RECORDS)
    check_with(db, settings, ANSWERS)
    row = status_of(client, B)
    assert (row["public_ttl"], row["zone_ttl"], row["suggested_ttl"]) == (300, 3600, 300)
    assert row["ttl_server"] == "ns1.example.net"
    # Eine andere Angabe bliebe abweichend; es gilt, was der Nameserver sagt
    assert post(client, "adopt", {"key": B, "ttl": 7200}).json()["ttl"] == 300
    check_with(db, settings, ANSWERS)
    assert status_of(client, B)["status"] == "ok"


def test_decided_entries_show_the_result_of_the_next_run(db: Session, tmp_path: Path) -> None:
    client, _, settings = adopt_setup(db, tmp_path, RECORDS)
    check_with(db, settings, ANSWERS)
    assert client.get(CHECK_API).json()["decided"] == []
    assert post(client, "adopt", seen(client, A)).status_code == 200
    assert post(client, "accept", {**seen(client, B), "reason": "So gewollt"}).status_code == 200

    def decided() -> dict[str, dict[str, Any]]:
        return {item["key"]: item for item in client.get(CHECK_API).json()["decided"]}

    first = decided()
    assert first[A]["kind"] == "uebernommen" and first[A]["state"] == "wartet"
    assert first[A]["result"]["added"] == 1 and first[A]["by_oid"] == "test:netz-pflege"
    assert first[B]["kind"] == "gelassen" and first[B]["reason"] == "So gewollt"
    check_with(db, settings, ANSWERS)
    assert decided()[A]["state"] == "stimmt"
    # Danach wieder anders: Das steht auch dort
    check_with(db, settings, {**ANSWERS, A: PublicAnswer(values=["192.0.2.9"], ttl=300)})
    assert decided()[A]["state"] == "weicht_ab"

    # Nach 24 Stunden ist es vorbei, auch im nächsten Lauf
    row = db.scalars(select(MonDnsRow).where(MonDnsRow.key == A).order_by(MonDnsRow.id.desc()))
    latest = row.first()
    assert latest is not None
    old = (now_utc() - timedelta(hours=25)).isoformat()
    latest.data = {**latest.data, "decided": {**latest.data["decided"], "at": old}}
    db.commit()
    assert A not in decided()
    check_with(db, settings, ANSWERS)
    db.expire_all()
    newest = db.scalars(
        select(MonDnsRow).where(MonDnsRow.key == A).order_by(MonDnsRow.id.desc())
    ).first()
    assert newest is not None and newest.data["decided"] is None


def test_decision_needs_the_state_that_was_shown(db: Session, tmp_path: Path) -> None:
    client, _, settings = adopt_setup(db, tmp_path, RECORDS)
    check_with(db, settings, ANSWERS)
    old = seen(client, A)
    check_with(db, settings, ANSWERS)
    assert seen(client, A) == old  # gleicher Stand, gleiches Kennzeichen
    check_with(db, settings, {**ANSWERS, A: PublicAnswer(values=["192.0.2.66"], ttl=300)})
    for path, extra in (("adopt", {}), ("accept", {"reason": "x"})):
        answer = post(client, path, {**old, **extra})
        assert answer.status_code == 409 and "inzwischen geändert" in answer.json()["detail"]
    values = db.scalars(select(NetRecord.value).where(NetRecord.name == "a")).all()
    assert values == ["192.0.2.1"]
    assert post(client, "adopt", seen(client, A)).status_code == 200


def test_remaining_ttl_does_not_change_the_mark(db: Session, tmp_path: Path) -> None:
    client, _, settings = adopt_setup(db, tmp_path, RECORDS)
    marks = []
    for ttl in (7101, 6899):
        check_with(db, settings, {**ANSWERS, C: PublicAnswer(values=["192.0.2.1"], ttl=ttl)})
        marks.append(seen(client, C)["stamp"])
    assert marks[0] == marks[1]


def test_bulk_adopt_skips_what_does_not_work(db: Session, tmp_path: Path) -> None:
    client, _, settings = adopt_setup(db, tmp_path, RECORDS)
    check_with(db, settings, ANSWERS)
    items = [
        seen(client, B),
        seen(client, A),
        {"key": C},
        {"key": "weg.example.com|A"},
        {**seen(client, A), "key": "b.example.com|AAAA"},
    ]
    answer = post(client, "adopt/bulk", {"items": items})
    assert answer.status_code == 200, answer.text
    out = answer.json()
    assert out["done"] == [A, B] and out["recheck"] is True
    assert {item["key"] for item in out["skipped"]} == {
        *(C, "weg.example.com|A", "b.example.com|AAAA"),
    }
    assert all(item["reason"] for item in out["skipped"])
    entries = db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "abgleich.mehrere_uebernommen")
        .order_by(AuditLog.id.desc())
    ).first()
    assert entries is not None and entries.details is not None
    assert entries.details["anzahl"] == 2
    assert entries.details["eintraege"][0]["vorher"] == ["192.0.2.1"]
    check_with(db, settings, ANSWERS)
    assert {row["status"] for row in client.get(CHECK_API).json()["rows"]} == {"ok"}


def test_bulk_keeps_the_rest_when_one_value_is_refused(db: Session, tmp_path: Path) -> None:
    """Eine Zeile scheitert mitten in der Änderung: Von ihr bleibt nichts, die andere gilt."""
    client, _, settings = adopt_setup(db, tmp_path, RECORDS)
    check_with(db, settings, {**ANSWERS, A: PublicAnswer(values=["kaputt"], ttl=300)})
    out = post(client, "adopt/bulk", {"items": [{"key": A}, {"key": B}]}).json()
    assert out["done"] == [B] and out["skipped"][0]["key"] == A
    db.expire_all()
    assert db.scalars(select(NetRecord.value).where(NetRecord.name == "a")).all() == ["192.0.2.1"]
    assert status_of(client, A)["status"] == "abweichend"


def test_bulk_accept_with_one_reason(db: Session, tmp_path: Path) -> None:
    client, _, settings = adopt_setup(db, tmp_path, RECORDS)
    check_with(db, settings, ANSWERS)
    body = {"reason": "Wird\nbald umgezogen", "items": [seen(client, A), seen(client, B)]}
    assert post(client, "accept/bulk", body).json()["done"] == [A, B]
    assert status_of(client, A)["accepted_reason"] == "Wird bald umgezogen"
    again = post(client, "accept/bulk", body).json()
    assert again["done"] == [] and len(again["skipped"]) == 2
    assert post(client, "accept/bulk", {**body, "reason": " "}).status_code == 422
    many = [{"key": f"n{number}.example.com|A"} for number in range(501)]
    assert post(client, "accept/bulk", {"reason": "x", "items": many}).status_code == 422
    assert post(client, "adopt/bulk", {"items": many}).status_code == 422


def test_export_and_rights(db: Session, tmp_path: Path) -> None:
    client, _, settings = adopt_setup(db, tmp_path, RECORDS)
    check_with(db, settings, ANSWERS)

    def sheet(body: dict[str, Any]) -> str:
        answer = post(client, "export", body)
        assert answer.status_code == 200
        with ZipFile(BytesIO(answer.content)) as file:
            return "".join(
                file.read(name).decode() for name in file.namelist() if name.endswith(".xml")
            )

    everything = sheet({})
    assert "a.example.com" in everything and "c.example.com" in everything
    chosen = sheet({"keys": [A]})
    assert "a.example.com" in chosen and "c.example.com" not in chosen
    assert "abgleich.exportiert" in set(db.scalars(select(AuditLog.action)))

    login_as(client, ["Netz.Reader"], oid="netz-leser")
    assert post(client, "export", {}).status_code == 200
    for path, extra in (("adopt/bulk", {}), ("accept/bulk", {"reason": "x"})):
        assert post(client, path, {"items": [{"key": A}], **extra}).status_code == 403
    login_as(client, ["Monitoring.Reader"], oid="mon-leser")
    assert post(client, "export", {}).status_code == 403
