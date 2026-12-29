"""DNS-Abgleich: zuletzt Entschiedenes, mehrere auf einmal, Stand beim Ansehen, Export."""

import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from io import BytesIO
from pathlib import Path
from typing import Any
from zipfile import ZipFile

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS
from tests.test_auth import login_as
from tests.test_network import CHECK_API, adopt_setup, check_with, status_of
from tests.test_network import db as db  # Fixture
from werkbank.core.models import AuditLog, Job, JobStatus
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.compare import PublicAnswer
from werkbank.modules.monitoring.dns_check import DNS_CHECK
from werkbank.modules.monitoring.models import MonDnsRow
from werkbank.modules.network.check_api import _cell
from werkbank.modules.network.models import NetRecord, NetZone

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
        seen(client, C),
        {"key": "weg.example.com|A", "stamp": "x"},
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
    out = post(client, "adopt/bulk", {"items": [seen(client, A), seen(client, B)]}).json()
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
    many = [{"key": f"n{number}.example.com|A", "stamp": "x"} for number in range(501)]
    assert post(client, "accept/bulk", {"reason": "x", "items": many}).status_code == 422
    assert post(client, "adopt/bulk", {"items": many}).status_code == 422
    # Ohne Kennzeichen des gezeigten Stands geht es nicht
    assert post(client, "adopt/bulk", {"items": [{"key": A}]}).status_code == 422


def test_export_and_rights(db: Session, tmp_path: Path) -> None:
    client, _, settings = adopt_setup(db, tmp_path, RECORDS)
    check_with(db, settings, ANSWERS)

    names = {row["fqdn"] for row in client.get(CHECK_API).json()["rows"]}
    first = min(names)

    def exported(body: dict[str, Any]) -> set[str]:
        """Namen der Einträge, die in der Datei stehen."""
        answer = post(client, "export", body)
        assert answer.status_code == 200
        with ZipFile(BytesIO(answer.content)) as file:
            parts = [file.read(name).decode() for name in file.namelist() if name.endswith(".xml")]
        return names & set(re.findall(r">([^<>]+)<", "".join(parts)))

    assert len(names) == 3 and exported({}) == names
    assert exported({"keys": [f"{first}|A"]}) == {first}
    assert "abgleich.exportiert" in set(db.scalars(select(AuditLog.action)))

    login_as(client, ["Netz.Reader"], oid="netz-leser")
    assert post(client, "export", {}).status_code == 200
    for path, extra in (("adopt/bulk", {}), ("accept/bulk", {"reason": "x"})):
        assert post(client, path, {"items": [{"key": A}], **extra}).status_code == 403
    login_as(client, ["Monitoring.Reader"], oid="mon-leser")
    assert post(client, "export", {}).status_code == 403


def values_of(db: Session, name: str) -> set[str]:
    db.expire_all()
    return set(db.scalars(select(NetRecord.value).where(NetRecord.name == name)))


def test_adopt_only_replaces_what_the_comparison_showed(db: Session, tmp_path: Path) -> None:
    unchecked = {"name": "a", "type": "A", "value": "198.51.100.7", "checked": False, "note": "x"}
    client, zone, settings = adopt_setup(db, tmp_path, [*RECORDS, unchecked])
    check_with(db, settings, ANSWERS)
    # Seit dem Lauf kam ein Wert dazu, bei b hat jemand die TTL geändert
    db.add(NetRecord(zone_id=zone.id, name="a", type="A", value="203.0.113.5"))
    for record in db.scalars(select(NetRecord).where(NetRecord.name == "b")):
        record.ttl = 600
    db.commit()
    items = [seen(client, A), seen(client, B)]
    answer = post(client, "adopt", items[0])
    assert answer.status_code == 409 and "Jetzt prüfen" in answer.json()["detail"]
    out = post(client, "adopt/bulk", {"items": items}).json()
    assert out["done"] == [] and len(out["skipped"]) == 2
    assert values_of(db, "a") == {"192.0.2.1", "198.51.100.7", "203.0.113.5"}

    check_with(db, settings, ANSWERS)
    out = post(client, "adopt/bulk", {"items": [seen(client, A), seen(client, B)]}).json()
    assert out["done"] == [A, B]
    # Der nicht geprüfte Eintrag stand nicht im Vergleich und bleibt
    assert values_of(db, "a") == {"192.0.2.2", "198.51.100.7"}
    check_with(db, settings, ANSWERS)
    assert status_of(client, A)["status"] == "ok" and status_of(client, B)["status"] == "ok"


def test_missing_entry_leaves_unchecked_ones_alone(db: Session, tmp_path: Path) -> None:
    unchecked = {"name": "a", "type": "A", "value": "198.51.100.7", "checked": False}
    client, _, settings = adopt_setup(db, tmp_path, [*RECORDS, unchecked])
    check_with(db, settings, {})
    assert post(client, "adopt", seen(client, A)).json()["deactivated"] == 1
    active = select(NetRecord.value).where(NetRecord.name == "a", NetRecord.active.is_(True))
    assert db.scalars(active).all() == ["198.51.100.7"]


def test_impossible_ttl_in_a_stored_run_does_not_stop_the_others(
    db: Session, tmp_path: Path
) -> None:
    client, _, settings = adopt_setup(db, tmp_path, RECORDS)
    check_with(db, settings, ANSWERS)
    row = db.scalars(select(MonDnsRow).where(MonDnsRow.key == B)).one()
    row.data = {**row.data, "public_ttl": 4_294_967_295}
    db.commit()
    out = post(client, "adopt/bulk", {"items": [seen(client, A), seen(client, B)]})
    assert out.status_code == 200 and out.json()["done"] == [A]
    assert post(client, "adopt", {"key": B}).status_code == 409
    for path in ("adopt", "reopen"):
        assert post(client, path, {"key": "a\x00|A"}).status_code == 422


def test_decisions_at_the_same_time(db: Session, tmp_path: Path) -> None:
    """Zwei Zonen über Kreuz, dieselben Einträge, mehrere Anstöße: keine Fehler, nichts doppelt."""
    client, _, settings = adopt_setup(db, tmp_path, RECORDS)
    sub = NetZone(name="sub.example.com", kind="oeffentlich", check="oeffentlich", default_ttl=3600)
    db.add(sub)
    db.flush()
    db.add_all(
        NetRecord(zone_id=sub.id, name=name, type="A", value="192.0.2.1") for name in ("d", "e")
    )
    db.commit()
    keys = [A, B, "d.sub.example.com|A", "e.sub.example.com|A"]
    check_with(db, settings, {key: ANSWERS[A] for key in keys})
    items = [seen(client, key) for key in keys]

    def together(path: str, bodies: list[dict[str, Any]]) -> list[int]:
        with ThreadPoolExecutor(max_workers=len(bodies)) as pool:
            return [a.status_code for a in pool.map(lambda body: post(client, path, body), bodies)]

    reason = {"reason": "So gewollt"}
    states = together("accept", [{**items[0], **reason}] * 6)
    assert sorted(states) == [200, *[409] * 5]
    assert set(together("accept/bulk", [{"items": items[1:], **reason}] * 4)) == {200}
    assert set(together("run", [{}] * 6)) == {200}
    jobs = select(func.count()).select_from(Job).where(Job.type == DNS_CHECK)
    assert db.scalar(jobs.where(Job.status == JobStatus.PLANNED)) == 1
    crossed = [{"items": [items[0], items[3]]}, {"items": [items[2], items[1]]}] * 3
    assert set(together("adopt/bulk", crossed)) == {200}
    assert values_of(db, "a") == values_of(db, "e") == {"192.0.2.2"}


def test_bulk_stays_quick_and_the_audit_log_small(db: Session, tmp_path: Path) -> None:
    text = "x" * 180
    records: list[dict[str, Any]] = [
        {"name": f"n{number}", "type": "TXT", "value": f'"{text}{index}"'}
        for number in range(150)
        for index in range(10)
    ]
    client, _, settings = adopt_setup(db, tmp_path, records)
    answer = PublicAnswer(values=[f'"{text}neu{index}"' for index in range(10)], ttl=300)
    check_with(db, settings, {f"n{number}.example.com|TXT": answer for number in range(150)})
    rows = client.get(CHECK_API).json()["rows"]
    items = [{"key": row["key"], "stamp": row["stamp"]} for row in rows]
    began = time.monotonic()
    assert len(post(client, "adopt/bulk", {"items": items}).json()["done"]) == 150
    assert time.monotonic() - began < 10
    entry = db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "abgleich.mehrere_uebernommen")
        .order_by(AuditLog.id.desc())
    ).first()
    assert entry is not None and entry.details is not None
    assert len(entry.details["eintraege"]) == 150 and entry.details["eintraege"][-1]["neu"] == 10
    assert len(json.dumps(entry.details)) < 200_000


def test_export_fits_into_excel_cells() -> None:
    assert _cell(["a", "b"]) == "a\nb"
    long = _cell(["x" * 40_000])
    assert len(long) == 32_767 and long.endswith("(gekürzt)")


def test_cname_and_its_address_records_together(db: Session, tmp_path: Path) -> None:
    """Der A-Eintrag bringt den CNAME schon mit; dessen eigene Zeile ist dann einfach erledigt."""
    records: list[dict[str, Any]] = [
        {"name": "a", "type": "A", "value": "192.0.2.1"},
        {"name": "a", "type": "CNAME", "value": "web.example.net.", "active": False},
    ]
    client, _, settings = adopt_setup(db, tmp_path, records)
    cname = "a.example.com|CNAME"
    answers = {
        A: PublicAnswer(cname="web.example.net"),
        cname: PublicAnswer(values=["web.example.net."], ttl=300),
    }
    check_with(db, settings, answers)
    out = post(client, "adopt/bulk", {"items": [seen(client, A), seen(client, cname)]}).json()
    assert out["done"] == [A, cname] and out["skipped"] == []
    check_with(db, settings, answers)
    assert status_of(client, cname)["status"] == "ok"


def test_change_in_progress_is_not_overwritten(db: Session, tmp_path: Path) -> None:
    client, _, settings = adopt_setup(db, tmp_path, RECORDS)
    check_with(db, settings, ANSWERS)
    item = seen(client, A)
    record = db.scalars(select(NetRecord).where(NetRecord.name == "a").with_for_update()).one()
    record.value = "203.0.113.5"
    db.flush()
    with ThreadPoolExecutor(max_workers=1) as pool:
        waiting = pool.submit(post, client, "adopt/bulk", {"items": [item]})
        time.sleep(0.5)
        assert not waiting.done()
        db.commit()
        assert waiting.result(timeout=10).json()["done"] == []
    assert values_of(db, "a") == {"203.0.113.5"}
