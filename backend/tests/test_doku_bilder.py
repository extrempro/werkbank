"""Dokumentation: Bilder in Seiten (hochladen, ansehen, übernehmen, aufräumen) und Angriffe."""

# ruff: noqa: F811 (Fixtures aus test_doku)

import asyncio
import struct
import uuid
import zlib
from datetime import timedelta
from time import monotonic
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session
from sqlalchemy.pool import QueuePool

from tests.test_doku import (
    BASE,
    HEADERS,
    client_for,
    db,  # noqa: F401 (Fixture)
    member,
    new_page,
    oid_of,
    space,  # noqa: F401 (Fixture)
)
from werkbank.core import uploads
from werkbank.core.branding import ImageError
from werkbank.core.models import AuditLog
from werkbank.core.sessions import SESSION_COOKIE, now_utc
from werkbank.db import get_engine, get_sessionmaker
from werkbank.modules.doku import image_store
from werkbank.modules.doku.content import ContentError, clean_content, has_foreign_attrs
from werkbank.modules.doku.image_store import image_ids, inspect
from werkbank.modules.doku.models import DokuImage, DokuPage, DokuVersion
from werkbank.modules.doku.service import cleanup
from werkbank.modules.doku.ydoc import doc_to_json, json_to_doc

EDITOR, READER, STRANGER = "Max Muster", "Lea Leser", "Udo Unbekannt"


def png(width: int = 40, height: int = 30) -> bytes:
    def chunk(kind: bytes, body: bytes) -> bytes:
        return (
            struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
        )

    rows = b"".join(b"\0" + b"\xff\x80\0" * width for _ in range(height))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(rows))
        + chunk(b"IEND", b"")
    )


JPEG = (
    b"\xff\xd8\xff\xe0\x00\x04ab"
    b"\xff\xc0\x00\x0b\x08" + struct.pack(">HH", 30, 40) + b"\x01\x01\x11\x00\xff\xd9"
)


def upload(client: TestClient, page: str, data: bytes) -> Any:
    # Die Angabe des Browsers zählt nicht, nur der Inhalt
    return client.post(
        f"{BASE}/pages/{page}/images",
        content=data,
        headers={**HEADERS, "Content-Type": "image/png"},
    )


def image_doc(image_id: str, **attrs: Any) -> dict[str, Any]:
    return {
        "type": "doc",
        "content": [
            {
                "type": "image",
                "attrs": {"id": image_id, "alt": "Startfenster", "caption": "Schritt 1", **attrs},
            }
        ],
    }


def put(client: TestClient, page: Any, content: dict[str, Any]) -> Any:
    response = client.put(
        f"{BASE}/pages/{page['id']}",
        json={"title": page["title"], "content": content, "revision": page["revision"]},
    )
    assert response.status_code == 200, response.text
    return response.json()


# --- Inhalt -------------------------------------------------------------------------------


def test_content_image_only_id_text_and_size() -> None:
    raw = image_doc(str(uuid.uuid4()), percent=60, width=40, height=30)
    cleaned, text = clean_content(raw)
    assert cleaned == raw
    assert text == "Startfenster Schritt 1"
    assert not has_foreign_attrs(raw)
    assert doc_to_json(json_to_doc(raw)) == raw
    assert list(image_ids(cleaned)) == [raw["content"][0]["attrs"]["id"]]


def test_content_image_rejects_addresses_and_drops_foreign_attributes() -> None:
    good = str(uuid.uuid4())
    for bad in (
        {"id": "https://example.com/a.png"},
        {"id": "../../" + good},
        {"id": good.upper()},
        {"id": good + "\n"},
        {"id": 5},
        {"percent": 101},
        {"percent": 9},
        {"percent": True},
        {"percent": "50%;color:red"},
        {"width": 0},
        {"width": True},
        {"height": 4001},
        {"alt": "x" * 301},
        {"caption": "a\nb"},
        {"alt": "\ud800"},
    ):
        with pytest.raises(ContentError):
            clean_content(image_doc(good, **bad))
    with pytest.raises(ContentError, match="ohne Kennung"):
        clean_content({"type": "doc", "content": [{"type": "image", "attrs": {"alt": "x"}}]})
    raw = image_doc(good, src="https://example.com/a.png", onerror="alert(1)")
    assert set(clean_content(raw)[0]["content"][0]["attrs"]) == {"id", "alt", "caption"}
    assert has_foreign_attrs(raw)


# --- Prüfung der Datei --------------------------------------------------------------------


def test_inspect_only_png_and_jpeg_by_content() -> None:
    assert inspect(png()) == ("image/png", 40, 30)
    assert inspect(JPEG) == ("image/jpeg", 40, 30)
    for data in (
        b"",
        b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>",
        b"<html><script>alert(1)</script></html>",
        b"GIF89a" + b"\0" * 40,
        b"RIFF\0\0\0\0WEBPVP8X" + b"\0" * 40,
        b"\x89PNG\r\n\x1a\n",
        b"\xff\xd8\xff",
    ):
        with pytest.raises(ImageError):
            inspect(data)
    for size in ((19, 100), (100, 4001)):
        # Nur der Kopf zählt: Riesige Angaben werden abgelehnt, ohne etwas zu entpacken
        head = png()[:16] + struct.pack(">II", *size) + png()[24:]
        with pytest.raises(ImageError, match="Pixel"):
            inspect(head)


# --- Hochladen und ansehen ----------------------------------------------------------------


@pytest.mark.db
def test_upload_and_read(db: Session, space: int) -> None:
    editor = client_for(EDITOR)
    page = new_page(editor, space, "Anleitung")
    created = upload(editor, page["id"], png())
    assert created.status_code == 201, created.text
    assert created.json()["width"] == 40
    url = f"{BASE}/pages/{page['id']}/images/{created.json()['id']}"
    shown = client_for(READER).get(url)
    assert shown.status_code == 200
    assert shown.content == png()
    assert shown.headers["content-type"] == "image/png"
    assert shown.headers["cache-control"] == "no-store"
    assert shown.headers["x-content-type-options"] == "nosniff"
    assert "sandbox" in shown.headers["content-security-policy"]
    entry = db.scalars(
        select(AuditLog).where(AuditLog.action == "bild_hochgeladen").order_by(AuditLog.id.desc())
    ).first()
    assert entry is not None and entry.object_id == page["id"]
    row = db.scalars(select(DokuImage)).one()
    assert (row.created_by_oid, row.size) == (oid_of(EDITOR), len(png()))


@pytest.mark.db
def test_rights_follow_the_page(db: Session, space: int) -> None:
    editor, reader, stranger = client_for(EDITOR), client_for(READER), client_for(STRANGER)
    page = new_page(editor, space, "Geheim")
    other = new_page(editor, space, "Offen")
    image = upload(editor, page["id"], png()).json()["id"]
    url = f"{BASE}/pages/{page['id']}/images/{image}"

    assert upload(reader, page["id"], png()).status_code == 403
    assert upload(stranger, page["id"], png()).status_code == 404
    assert stranger.get(url).status_code == 404
    assert client_for("Ada Admin", ["Doku.Admin"]).get(url).status_code == 404
    assert client_for("Otto Ohne", ["Tickets.Verwaltung"]).get(url).status_code == 403
    # Kennung des Bilds an einer anderen, lesbaren Seite: kein Umweg um die Rechte
    assert reader.get(f"{BASE}/pages/{other['id']}/images/{image}").status_code == 404

    # Entzogene Rechte gelten sofort auch für das Bild
    assert reader.get(url).status_code == 200
    rights = {"own_rights": True, "entries": [member(READER, "none")]}
    assert editor.put(f"{BASE}/pages/{page['id']}/rights", json=rights).status_code == 200
    assert reader.get(url).status_code == 404

    # Im Papierkorb ist auch das Bild weg
    assert editor.delete(f"{BASE}/pages/{page['id']}").status_code == 200
    assert editor.get(url).status_code == 404


@pytest.mark.db
def test_locked_page_and_foreign_origin(db: Session, space: int) -> None:
    editor = client_for(EDITOR)
    page = new_page(editor, space, "Gesperrt")
    foreign = editor.post(
        f"{BASE}/pages/{page['id']}/images",
        content=png(),
        headers={"Origin": "https://example.com"},
    )
    assert foreign.status_code == 403
    assert editor.post(f"{BASE}/pages/{page['id']}/lock").status_code == 200
    assert upload(editor, page["id"], png()).status_code == 409
    assert db.scalars(select(DokuImage)).all() == []


@pytest.mark.db
def test_limits(
    db: Session,
    space: int,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    editor = client_for(EDITOR)
    page = new_page(editor, space, "Viele Bilder")
    assert upload(editor, page["id"], b"<svg/>").status_code == 422
    assert upload(editor, page["id"], png() + b"\0" * image_store.MAX_BYTES).status_code == 413

    def chunks() -> Any:
        # Ohne Längenangabe
        for _ in range(4):
            yield b"\0" * 1024 * 1024

    assert editor.post(f"{BASE}/pages/{page['id']}/images", content=chunks()).status_code == 413
    assert upload(editor, page["id"], png()).status_code == 201
    monkeypatch.setattr(image_store, "PAGE_IMAGES_MAX", 1)
    assert upload(editor, page["id"], png()).status_code == 409
    monkeypatch.setattr(image_store, "PAGE_IMAGES_MAX", 5)
    monkeypatch.setattr(image_store, "PAGE_BYTES_MAX", len(png()) + 10)
    assert upload(editor, page["id"], png()).status_code == 409


@pytest.mark.db
def test_copy_needs_read_right_on_the_source(db: Session, space: int) -> None:
    boss, editor = client_for("Ina Beispiel"), client_for(EDITOR)
    source = new_page(boss, space, "Quelle")
    target = new_page(editor, space, "Ziel")
    image = upload(boss, source["id"], png()).json()["id"]
    url = f"{BASE}/pages/{target['id']}/images/copy"

    copied = editor.post(url, json={"image_id": image, "page_id": source["id"]})
    assert copied.status_code == 200
    assert copied.json()["id"] != image
    # Fremde Kennung auf einer gemeinsamen Seite: Wer dort kopiert, übernimmt sie nicht
    shared = new_page(editor, space, "Gemeinsam")
    planted = editor.post(url, json={"image_id": image, "page_id": shared["id"]})
    assert planted.status_code == 404
    # Auf derselben Seite bleibt es dasselbe Bild
    again = editor.post(url, json={"image_id": copied.json()["id"], "page_id": target["id"]})
    assert again.json()["id"] == copied.json()["id"]
    assert (
        client_for(READER).post(url, json={"image_id": image, "page_id": source["id"]}).status_code
        == 403
    )

    rights = {"own_rights": True, "entries": [member(EDITOR, "none")]}
    assert boss.put(f"{BASE}/pages/{source['id']}/rights", json=rights).status_code == 200
    refused = editor.post(url, json={"image_id": image, "page_id": source["id"]})
    missing = editor.post(url, json={"image_id": str(uuid.uuid4()), "page_id": source["id"]})
    assert refused.status_code == missing.status_code == 404
    assert refused.json() == missing.json()


def pool_in_use() -> int:
    pool = get_engine().pool
    assert isinstance(pool, QueuePool)
    return pool.checkedout()


async def held_while_sending() -> int:
    """Verbindungen, die belegt bleiben, solange der Browser nicht weiterliest.

    Das nächste Stück wird geholt, während das vorige noch unterwegs ist. Das ist nach kurzer Zeit
    vorbei; eine über das Senden gehaltene Verbindung wird dagegen auch nach der Frist nicht frei.
    """
    deadline = monotonic() + 5
    while (held := pool_in_use()) and monotonic() < deadline:
        await asyncio.sleep(0.02)
    return held


@pytest.mark.db
def test_upload_holds_no_connection_and_checks_rights_again(db: Session, space: int) -> None:
    boss, editor = client_for("Ina Beispiel"), client_for(EDITOR)
    page = new_page(boss, space, "Langsam")
    db.close()
    seen: list[int] = []

    def slow() -> Any:
        seen.append(pool_in_use())
        yield png()[:20]
        # Während des Hochladens verliert die Person ihr Recht
        rights = {"own_rights": True, "entries": [member(EDITOR, "none")]}
        assert boss.put(f"{BASE}/pages/{page['id']}/rights", json=rights).status_code == 200
        yield png()[20:]

    url = f"{BASE}/pages/{page['id']}/images"
    assert editor.post(url, content=slow()).status_code == 404
    assert seen == [0]
    assert db.scalars(select(DokuImage)).all() == []


def empty_request() -> Any:
    """Anfrage ohne Inhalt; danach bleibt die Verbindung offen, wie im Browser."""
    asked = False

    async def receive() -> Any:
        nonlocal asked
        if asked:
            await asyncio.sleep(3600)
        asked = True
        return {"type": "http.request", "body": b"", "more_body": False}

    return receive


def asgi_call(client: TestClient, method: str, url: str, receive: Any, send: Any) -> None:
    """Anfrage ohne den Testclient, um beim Lesen und Senden zuzusehen."""
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method,
        "scheme": "https",
        "path": url,
        "raw_path": url.encode(),
        "query_string": b"",
        "headers": [
            (b"host", b"testserver"),
            (b"origin", b"https://testserver"),
            (b"cookie", f"{SESSION_COOKIE}={client.cookies[SESSION_COOKIE]}".encode()),
        ],
        "client": ("127.0.0.1", 1),
        "server": ("testserver", 443),
    }
    asyncio.run(client.app(scope, receive, send))


@pytest.mark.db
def test_slow_transfers_block_nobody(
    db: Session, space: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    editor = client_for(EDITOR)
    page = new_page(editor, space, "Langsam")
    image = upload(editor, page["id"], png()).json()["id"]
    db.close()
    monkeypatch.setattr(uploads, "BASE_SECONDS", 0.2)
    monkeypatch.setattr(uploads, "SECONDS_PER_MB", 0)
    in_use: list[int] = []
    statuses: list[int] = []

    async def send(message: Any) -> None:
        # So langsam liest der Browser
        await asyncio.sleep(0.1)
        in_use.append(await held_while_sending())
        if message["type"] == "http.response.start":
            statuses.append(message["status"])

    async def endless() -> Any:
        in_use.append(pool_in_use())
        await asyncio.sleep(0.05)
        return {"type": "http.request", "body": b"x", "more_body": True}

    url = f"{BASE}/pages/{page['id']}/images"
    asgi_call(editor, "GET", f"{url}/{image}", empty_request(), send)
    asgi_call(editor, "POST", url, endless, send)
    assert statuses == [200, 408]
    assert set(in_use) == {0}


# --- Aufräumen ----------------------------------------------------------------------------


@pytest.mark.db
def test_cleanup_keeps_images_of_page_and_versions(db: Session, space: int) -> None:
    editor = client_for(EDITOR)
    page = new_page(editor, space, "Anleitung")
    on_page, in_version, unused, fresh = (
        upload(editor, page["id"], png()).json()["id"] for _ in range(4)
    )
    page = put(editor, page, image_doc(in_version))
    named = editor.post(f"{BASE}/pages/{page['id']}/versions", json={"name": "Stand 1"})
    assert named.status_code == 201
    nested = {
        "type": "doc",
        "content": [{"type": "blockquote", "content": image_doc(on_page)["content"]}],
    }
    put(editor, page, nested)

    def left() -> set[str]:
        db.expire_all()
        return {str(value) for value in db.scalars(select(DokuImage.id))}

    old = now_utc() - timedelta(days=8)
    db.execute(update(DokuImage).where(DokuImage.id != uuid.UUID(fresh)).values(created_at=old))
    db.commit()
    # Gerade bearbeitet: „Rückgängig“ könnte das Bild noch brauchen
    assert cleanup(db)["bilder"] == 0
    db.execute(update(DokuPage).values(updated_at=old))
    db.commit()
    assert cleanup(db)["bilder"] == 1
    assert left() == {on_page, in_version, fresh}
    assert unused not in left()

    db.execute(delete(DokuVersion))
    db.commit()
    assert cleanup(db)["bilder"] == 1
    assert left() == {on_page, fresh}

    # Mit der Seite verschwinden ihre Bilder
    db.execute(delete(DokuPage))
    db.commit()
    assert left() == set()


@pytest.mark.db
def test_cleanup_skips_a_page_somebody_is_saving(db: Session, space: int) -> None:
    editor = client_for(EDITOR)
    page = new_page(editor, space, "Anleitung")
    upload(editor, page["id"], png())
    old = now_utc() - timedelta(days=8)
    db.execute(update(DokuImage).values(created_at=old))
    db.execute(update(DokuPage).values(updated_at=old))
    db.commit()
    with get_sessionmaker()() as other:
        other.execute(select(DokuPage.id).with_for_update())
        assert cleanup(db)["bilder"] == 0
    assert cleanup(db)["bilder"] == 1
