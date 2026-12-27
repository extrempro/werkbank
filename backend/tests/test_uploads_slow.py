"""Langsames Hochladen und Herunterladen hält keine Datenbankverbindung (core/uploads.py)."""

import asyncio
import os
import uuid
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest
from fastapi import HTTPException
from sqlalchemy import delete
from sqlalchemy.orm import Session

from tests.test_doku_bilder import asgi_call, empty_request, pool_in_use
from tests.test_inventory import (
    HEADERS,
    build_floor,
    db,  # noqa: F401 (Fixture)
    png,
)
from tests.test_m365_api import client_for
from werkbank.core import blobs, sessions, uploads
from werkbank.core.deps import DbDep
from werkbank.core.models import UserSession
from werkbank.modules.inventory.models import InventoryFloorPlan

APP = Path(uploads.__file__).parents[1]
EDITOR = ["Bestand.Editor"]


def test_only_the_shared_way_reads_request_bodies() -> None:
    """Neue Datei-Endpunkte nutzen receive_file."""
    readers = {
        path.relative_to(APP).as_posix()
        for path in APP.rglob("*.py")
        if any(
            word in path.read_text() for word in ("request.stream(", "UploadFile", "request.body(")
        )
    }
    assert readers == {"core/uploads.py"}


def test_database_session_ends_before_the_response_is_sent() -> None:
    assert DbDep.__metadata__[0].scope == "function"  # type: ignore[attr-defined]


@pytest.mark.db
def test_slow_transfers_hold_no_connection(
    db: Session,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    editor = client_for(EDITOR, "bestand-langsam")
    url = f"/api/inventory/floors/{build_floor(editor)}/plan"
    assert editor.put(url, content=png(80, 60), headers=HEADERS).status_code == 200
    db.close()
    monkeypatch.setattr(uploads, "BASE_SECONDS", 0.2)
    monkeypatch.setattr(uploads, "SECONDS_PER_MB", 0)
    in_use: list[int] = []
    statuses: list[int] = []

    async def send(message: Any) -> None:
        # So langsam liest der Browser: Das nächste Stück wird höchstens kurz vorher geholt
        await asyncio.sleep(0.1)
        in_use.append(pool_in_use())
        if message["type"] == "http.response.start":
            statuses.append(message["status"])

    async def endless() -> Any:
        in_use.append(pool_in_use())
        await asyncio.sleep(0.05)
        return {"type": "http.request", "body": b"x", "more_body": True}

    asgi_call(editor, "GET", url, empty_request(), send)
    # Auch eine große Antwort ohne Datei
    asgi_call(editor, "GET", "/api/inventory/locations", empty_request(), send)
    asgi_call(editor, "PUT", url, endless, send)
    assert statuses == [200, 200, 408]
    assert set(in_use) == {0}


@pytest.mark.db
def test_session_is_checked_again_after_the_upload(db: Session) -> None:  # noqa: F811
    editor = client_for(EDITOR, "bestand-langsam")
    floor = build_floor(editor)
    url = f"/api/inventory/floors/{floor}/plan"
    db.close()

    def slow() -> Iterator[bytes]:
        yield png(80, 60)[:20]
        # Während des Hochladens meldet sich die Person ab
        db.execute(delete(UserSession))
        db.commit()
        yield png(80, 60)[20:]

    assert editor.put(url, content=slow(), headers=HEADERS).status_code == 401
    assert db.get(InventoryFloorPlan, floor) is None


@pytest.mark.db
def test_lost_role_stops_the_upload(
    db: Session,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    editor = client_for(EDITOR, "bestand-langsam")
    floor = build_floor(editor)
    url = f"/api/inventory/floors/{floor}/plan"
    db.close()

    def slow() -> Iterator[bytes]:
        yield png(80, 60)[:20]
        monkeypatch.setattr(sessions, "effective_roles", lambda _: ["Bestand.Reader"])
        yield png(80, 60)[20:]

    assert editor.put(url, content=slow(), headers=HEADERS).status_code == 403
    assert db.get(InventoryFloorPlan, floor) is None


def test_uploads_wait_for_a_free_slot(monkeypatch: pytest.MonkeyPatch) -> None:
    """Je Person und für alle zusammen begrenzt; wer wartet, bekommt nach der Frist 429."""
    monkeypatch.setattr(uploads, "WAIT_SECONDS", 0.15)
    ina, max_ = uuid.uuid4(), uuid.uuid4()

    async def refused(user: uuid.UUID, size: int) -> bool:
        try:
            async with uploads._slot(user, size):
                return False
        except HTTPException as error:
            assert error.status_code == 429
            return True

    async def run() -> None:
        async with uploads._slot(ina, 1), uploads._slot(ina, 1), uploads._slot(ina, 1):
            assert await refused(ina, 1)
            assert not await refused(max_, 1)
            waiting = asyncio.create_task(refused(max_, uploads.MEMORY_BYTES))
        # Frei geworden, bevor die Frist um ist
        assert not await waiting
        async with uploads._slot(ina, uploads.MEMORY_BYTES):
            assert await refused(max_, 1)

    asyncio.run(run())
    assert not uploads._running and not uploads._reserved


@pytest.mark.db
def test_parallel_plans_replace_each_other(db: Session) -> None:  # noqa: F811
    editor = client_for(EDITOR, "bestand-langsam")
    url = f"/api/inventory/floors/{build_floor(editor)}/plan"
    db.close()
    with ThreadPoolExecutor(6) as pool:
        codes = list(
            pool.map(
                lambda _: editor.put(url, content=png(80, 60), headers=HEADERS).status_code,
                range(12),
            )
        )
    assert codes == [200] * 12


@pytest.mark.db
def test_large_images_are_sent_in_pieces(
    db: Session,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    editor = client_for(EDITOR, "bestand-langsam")
    url = f"/api/inventory/floors/{build_floor(editor)}/plan"
    data = png(80, 60) + os.urandom(5000)
    assert editor.put(url, content=data, headers=HEADERS).status_code == 200
    db.close()
    monkeypatch.setattr(blobs, "CHUNK_BYTES", 1000)
    parts: list[bytes] = []

    async def send(message: Any) -> None:
        if message.get("body"):
            parts.append(message["body"])

    asgi_call(editor, "GET", url, empty_request(), send)
    assert b"".join(parts) == data
    assert max(map(len, parts)) <= 1000
    assert editor.get(url).headers["content-length"] == str(len(data))
