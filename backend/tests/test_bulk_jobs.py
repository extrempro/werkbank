"""Mehrfachaktionen ab BACKGROUND_FROM Einträgen laufen im Hintergrund, Meldung per Glocke."""

from collections.abc import Iterator
from dataclasses import replace
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from tests.test_licensing import BASE, HEADERS, FakeDirectory, post
from tests.test_licensing import db as licensing_db  # noqa: F401
from tests.test_licensing import manager as licensing_manager  # noqa: F401
from werkbank.config import Settings
from werkbank.core import bulk_jobs
from werkbank.core.models import Job, Notification, User
from werkbank.core.permissions import set_permissions
from werkbank.modules.licensing.models import LicPosition


@pytest.fixture
def db(licensing_db: Session) -> Iterator[Session]:  # noqa: F811
    def clean() -> None:
        licensing_db.execute(delete(Job).where(Job.type == bulk_jobs.BULK_JOB))
        licensing_db.execute(delete(Notification).where(Notification.kind == bulk_jobs.BULK_JOB))
        licensing_db.commit()

    clean()
    yield licensing_db
    licensing_db.rollback()
    clean()


@pytest.fixture
def manager(
    licensing_manager: tuple[TestClient, FakeDirectory],  # noqa: F811
) -> tuple[TestClient, FakeDirectory]:
    return licensing_manager


def _queued_job(db: Session) -> Job:
    jobs = db.scalars(select(Job).where(Job.type == bulk_jobs.BULK_JOB)).all()
    assert len(jobs) == 1
    return jobs[0]


@pytest.mark.db
def test_background_apply_runs_in_worker_and_notifies(
    manager: tuple[TestClient, FakeDirectory], db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(bulk_jobs, "BACKGROUND_FROM", 2)
    client, _ = manager
    ids = [post(client, "/positions", {"title": f"Stelle {n}"})["id"] for n in range(3)]
    body = {"ids": ids, "action": "setzen", "field": "group_label", "value": "Gruppe B"}
    done = client.post(f"{BASE}/positions/bulk/apply", json=body, headers=HEADERS).json()
    assert done == {"affected": 3, "unchanged": 0, "skipped": 0, "queued": True}

    # Noch nichts geändert, nur ein Auftrag eingetragen
    db.expire_all()
    assert {db.get(LicPosition, i).group_label for i in ids} == {""}  # type: ignore[union-attr]
    job = _queued_job(db)
    assert job.payload is not None and job.payload["runner"] == "lizenzen.stellen"

    bulk_jobs.bulk_job(db, Settings(), job.payload)
    db.expire_all()
    assert {db.get(LicPosition, i).group_label for i in ids} == {"Gruppe B"}  # type: ignore[union-attr]
    user_id = job.payload["user_id"]
    titles = db.scalars(
        select(Notification.title).where(
            Notification.kind == bulk_jobs.BULK_JOB, Notification.user_id == user_id
        )
    ).all()
    assert titles == ["Mehrfachaktion fertig: 3 Stellen geändert"]

    # Unter der Grenze läuft die Aktion sofort, ohne Auftrag
    small = {**body, "ids": ids[:1], "value": "Gruppe C"}
    assert client.post(f"{BASE}/positions/bulk/apply", json=small, headers=HEADERS).json() == {
        "affected": 1,
        "unchanged": 0,
        "skipped": 0,
        "queued": False,
    }


@pytest.mark.db
def test_background_job_checks_rights_again(
    manager: tuple[TestClient, FakeDirectory], db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(bulk_jobs, "BACKGROUND_FROM", 2)
    client, _ = manager
    ids = [post(client, "/positions", {"title": f"Stelle {n}"})["id"] for n in range(2)]
    body = {"ids": ids, "action": "loeschen"}
    assert client.post(f"{BASE}/positions/bulk/apply", json=body, headers=HEADERS).json()["queued"]
    job = _queued_job(db)
    assert job.payload is not None

    # Recht inzwischen entzogen: nichts löschen, aber Bescheid geben
    user = db.get(User, job.payload["user_id"])
    assert user is not None
    set_permissions(user, ["Lizenzen.Leser"], exact=True)
    db.commit()
    bulk_jobs.bulk_job(db, Settings(), job.payload)
    db.expire_all()
    assert all(db.get(LicPosition, i) is not None for i in ids)
    titles = db.scalars(
        select(Notification.title).where(Notification.kind == bulk_jobs.BULK_JOB)
    ).all()
    assert titles == ["Mehrfachaktion nicht ausgeführt: Dir fehlt inzwischen das Recht dazu."]


@pytest.mark.db
def test_background_job_reports_an_order_that_no_longer_fits(
    manager: tuple[TestClient, FakeDirectory], db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Vor einem Update vorgemerkt: nichts ausführen, aber Bescheid geben."""
    monkeypatch.setattr(bulk_jobs, "BACKGROUND_FROM", 2)
    client, _ = manager
    ids = [post(client, "/positions", {"title": f"Stelle {n}"})["id"] for n in range(2)]
    body = {"ids": ids, "action": "loeschen"}
    assert client.post(f"{BASE}/positions/bulk/apply", json=body, headers=HEADERS).json()["queued"]
    job = _queued_job(db)
    assert job.payload is not None
    bulk_jobs.bulk_job(db, Settings(), {**job.payload, "body": {**body, "action": "frueher"}})
    db.expire_all()
    assert all(db.get(LicPosition, i) is not None for i in ids)
    titles = db.scalars(
        select(Notification.title).where(Notification.kind == bulk_jobs.BULK_JOB)
    ).all()
    assert titles == ["Mehrfachaktion nicht ausgeführt: Bitte starte sie noch einmal."]


class DeadlockError(Exception):
    sqlstate = "40P01"


@pytest.mark.db
def test_blocked_by_another_change(
    manager: tuple[TestClient, FakeDirectory], db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Bricht die Datenbank ab, weil zwei aufeinander warten, kommt ein Hinweis statt 500."""
    client, _ = manager
    ids = [post(client, "/positions", {"title": f"Stelle {n}"})["id"] for n in range(2)]
    body = {"ids": ids, "action": "loeschen"}

    def blocked(*_: Any) -> Any:
        raise OperationalError("DELETE", {}, DeadlockError())

    runner = bulk_jobs.RUNNERS["lizenzen.stellen"]
    monkeypatch.setitem(bulk_jobs.RUNNERS, "lizenzen.stellen", replace(runner, run=blocked))
    answer = client.post(f"{BASE}/positions/bulk/apply", json=body, headers=HEADERS)
    assert answer.status_code == 503 and "viel geändert" in answer.json()["detail"]

    monkeypatch.setattr(bulk_jobs, "BACKGROUND_FROM", 2)
    assert client.post(f"{BASE}/positions/bulk/apply", json=body, headers=HEADERS).json()["queued"]
    job = _queued_job(db)
    assert job.payload is not None
    bulk_jobs.bulk_job(db, Settings(), job.payload)
    (title,) = db.scalars(
        select(Notification.title).where(Notification.kind == bulk_jobs.BULK_JOB)
    ).all()
    assert title.startswith("Mehrfachaktion nicht ausgeführt: Gerade wird dort viel geändert")
