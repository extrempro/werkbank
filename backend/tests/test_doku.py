"""Dokumentation (Phase D1): Rollen, Arbeitsbereiche, Seiten, Inhalt, eigene Rechte, Sperren,
Versionen, Papierkorb, Verwaltung."""

import asyncio
import json
import tempfile
import threading
import time
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from functools import partial
from pathlib import Path
from typing import Any, cast

import anyio
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pycrdt import Doc, XmlElement, XmlFragment, create_update_message, write_var_uint
from sqlalchemy import delete, select, update
from sqlalchemy.exc import DataError
from sqlalchemy.orm import Session
from starlette.websockets import WebSocketDisconnect

from werkbank.config import Settings
from werkbank.core.app_settings import set_setting
from werkbank.core.deps import STEP_UP_HEADER
from werkbank.core.models import AuditLog, UserSession
from werkbank.core.sessions import SESSION_COOKIE, hash_token, now_utc
from werkbank.main import create_app
from werkbank.modules.doku import collab
from werkbank.modules.doku.access import DokuAccess, lock_space
from werkbank.modules.doku.collab import _with_name, encode_awareness, parse_awareness
from werkbank.modules.doku.content import (
    ContentError,
    clean_content,
    clean_icon,
    has_foreign_attrs,
    vault_items,
)
from werkbank.modules.doku.models import (
    DokuPage,
    DokuPageRight,
    DokuSpace,
    DokuSpaceMember,
    DokuVersion,
)
from werkbank.modules.doku.service import cleanup, flush_versions
from werkbank.modules.doku.ydoc import TYPES_MAX, apply_update, doc_state, doc_to_json, json_to_doc
from werkbank.modules.doku.yupdate import UpdateError, check_update
from werkbank.modules.inventory.people import Person, get_people_finder

ORIGIN = "https://testserver"
HEADERS = {"Origin": ORIGIN}
BASE = "/api/doku"
ADMIN = f"{BASE}/admin"
KEY_FILE = Path(tempfile.mkdtemp()) / "settings_key"
KEY_FILE.write_text("nur-fuer-tests-" + "x" * 40, encoding="utf-8")


def client_for(name: str, roles: list[str] | None = None) -> TestClient:
    settings = Settings(
        public_url=ORIGIN, environment="test", enable_test_login=True, settings_key_file=KEY_FILE
    )
    client = TestClient(
        create_app(settings), base_url=ORIGIN, follow_redirects=False, headers=HEADERS
    )
    response = client.post(
        "/auth/test-login",
        json={
            "oid": name.lower().replace(" ", "-"),
            "name": name,
            "roles": roles or ["Doku.Nutzer"],
        },
    )
    assert response.status_code == 303, response.text
    return client


def oid_of(name: str) -> str:
    return "test:" + name.lower().replace(" ", "-")


def member(name: str, role: str) -> dict[str, str]:
    return {"oid": oid_of(name), "name": name, "role": role}


def doc(*paragraphs: str) -> dict[str, Any]:
    return {
        "type": "doc",
        "content": [
            {"type": "paragraph", "content": [{"type": "text", "text": p}]} for p in paragraphs
        ],
    }


@pytest.fixture
def db(db_session: Session) -> Session:
    for table in (DokuVersion, DokuPageRight, DokuPage, DokuSpaceMember, DokuSpace):
        db_session.execute(delete(table))
    set_setting(db_session, "doku", {}, None)
    db_session.commit()
    return db_session


@pytest.fixture
def space(db: Session) -> int:
    admin = client_for("Ada Admin", ["Doku.Admin"])
    created = admin.post(
        f"{ADMIN}/spaces",
        json={
            "name": "IT",
            "description": "Abteilung IT",
            "members": [
                member("Ina Beispiel", "manage"),
                member("Max Muster", "edit"),
                member("Lea Leser", "read"),
            ],
        },
    )
    assert created.status_code == 201, created.text
    return int(created.json()["id"])


def new_page(client: TestClient, space_id: int, title: str, parent: str | None = None) -> Any:
    response = client.post(
        f"{BASE}/pages", json={"space_id": space_id, "parent_id": parent, "title": title}
    )
    assert response.status_code == 201, response.text
    return response.json()


def save(client: TestClient, page: Any, *paragraphs: str, title: str | None = None) -> Any:
    return client.put(
        f"{BASE}/pages/{page['id']}",
        json={
            "title": title or page["title"],
            "content": doc(*paragraphs),
            "revision": page["revision"],
        },
    )


# --- ohne Datenbank -------------------------------------------------------------------------


def test_clean_icon_allows_one_emoji_only() -> None:
    for ok in ("", "🔒", "🖥️", "🧑‍💻", "1️⃣", "🇩🇪", "☁️", "\u2139\ufe0f"):
        assert clean_icon(ok) == ok
    assert clean_icon("  ⭐ ") == "⭐"
    for bad in ("A", "1", "<b>", "🔒x", "\u200d", "\ufe0f", "🔒" * 11, "🔒\t🔒"):
        with pytest.raises(ValueError):
            clean_icon(bad)


def test_content_size_limit() -> None:
    # Viele leere Absätze bleiben unter der Zahl der Bausteine, aber über der Größe
    paragraphs = [{"type": "paragraph", "attrs": {"textAlign": None}}] * 50_000
    with pytest.raises(ContentError, match="zu groß"):
        clean_content({"type": "doc", "content": paragraphs})


def test_code_block_keeps_line_breaks() -> None:
    """Zeilenumbrüche sind im Codeblock Inhalt (Skripte, Mermaid), sonst nicht erlaubt."""
    code = "flowchart LR\n  A --> B\r\n\tC\x00"
    content, _ = clean_content(
        {
            "type": "doc",
            "content": [
                {
                    "type": "codeBlock",
                    "attrs": {"language": "mermaid"},
                    "content": [{"type": "text", "text": code}],
                },
                {"type": "paragraph", "content": [{"type": "text", "text": "eins\nzwei"}]},
            ],
        }
    )
    assert content["content"][0]["content"][0]["text"] == "flowchart LR\n  A --> B\n\tC"
    assert content["content"][1]["content"][0]["text"] == "einszwei"


def test_content_whitelist() -> None:
    content, text = clean_content(
        {
            "type": "doc",
            "content": [
                {
                    "type": "heading",
                    "attrs": {"level": 2, "id": "x"},
                    "content": [{"type": "text", "text": "Drucker"}],
                },
                {
                    "type": "callout",
                    "attrs": {"kind": "warnung"},
                    "content": [
                        {
                            "type": "paragraph",
                            "content": [
                                {
                                    "type": "text",
                                    "text": "Siehe Handbuch",
                                    "marks": [
                                        {
                                            "type": "link",
                                            "attrs": {
                                                "href": "https://example.com",
                                                "target": "_self",
                                            },
                                        }
                                    ],
                                }
                            ],
                        }
                    ],
                },
                {
                    "type": "taskList",
                    "content": [
                        {
                            "type": "taskItem",
                            "attrs": {"checked": True},
                            "content": [
                                {
                                    "type": "paragraph",
                                    "content": [{"type": "text", "text": "Toner"}],
                                }
                            ],
                        }
                    ],
                },
            ],
        }
    )
    # Unbekannte Eigenschaft fällt weg, Link-Ziel ist fest
    assert content["content"][0]["attrs"] == {"level": 2}
    link = content["content"][1]["content"][0]["content"][0]["marks"][0]["attrs"]
    assert link["target"] == "_blank" and link["rel"] == "noopener noreferrer nofollow"
    assert text == "Drucker Siehe Handbuch Toner"
    with pytest.raises(ContentError):
        clean_content({"type": "doc", "content": [{"type": "iframe"}]})
    bad_link = {
        "type": "text",
        "text": "x",
        "marks": [{"type": "link", "attrs": {"href": "javascript:alert(1)"}}],
    }
    with pytest.raises(ContentError):
        clean_content({"type": "doc", "content": [{"type": "paragraph", "content": [bad_link]}]})
    # Browser lesen „/\host“ wie „//host“: Backslash in Pfaden ist nicht erlaubt
    for href in ("/\\evil.example", "/doku\\..\\x", "//evil.example"):
        foreign = {**bad_link, "marks": [{"type": "link", "attrs": {"href": href}}]}
        with pytest.raises(ContentError):
            clean_content({"type": "doc", "content": [{"type": "paragraph", "content": [foreign]}]})
    with pytest.raises(ContentError):
        clean_content({"type": "doc", "content": [{"type": "heading", "attrs": {"level": 7}}]})
    deep: dict[str, Any] = {"type": "paragraph"}
    for _ in range(50):
        deep = {"type": "blockquote", "content": [deep]}
    with pytest.raises(ContentError):
        clean_content({"type": "doc", "content": [deep]})


# --- mit Datenbank --------------------------------------------------------------------------


@pytest.mark.db
def test_roles_and_admin(db: Session, space: int) -> None:
    assert client_for("Ohne Rolle", ["Tools.User"]).get(f"{BASE}/me").status_code == 403
    assert client_for("Ina Beispiel").get(f"{ADMIN}/spaces").status_code == 403
    admin = client_for("Ada Admin", ["Doku.Admin"])
    listed = admin.get(f"{ADMIN}/spaces").json()
    assert [(s["name"], s["people"], s["pages"]) for s in listed] == [("IT", 3, 0)]
    # Doku.Admin ist nicht automatisch Mitglied und sieht keine Inhalte
    assert admin.get(f"{BASE}/me").json() == {"is_admin": True, "spaces": [], "vault_url": ""}
    assert admin.post(f"{ADMIN}/spaces", json={"name": "it"}).status_code == 409
    me = client_for("Ina Beispiel").get(f"{BASE}/me").json()
    assert me["spaces"][0]["role"] == "manage" and me["is_admin"] is False
    assert client_for("Nora Niemand").get(f"{BASE}/tree").json() == []


@pytest.mark.db
def test_pages_save_search_and_conflict(db: Session, space: int) -> None:
    max_ = client_for("Max Muster")
    lea = client_for("Lea Leser")
    page = new_page(max_, space, "Drucker einrichten")
    child = new_page(max_, space, "Treiber", page["id"])
    assert child["path"] == [{"id": page["id"], "title": "Drucker einrichten", "icon": ""}]
    # Lesen darf nicht anlegen oder speichern
    assert lea.post(f"{BASE}/pages", json={"space_id": space, "title": "X"}).status_code == 403
    assert save(lea, page, "Hallo").status_code == 403
    saved = save(max_, page, "Toner wechseln im Lager", title="Drucker einrichten")
    assert saved.status_code == 200, saved.text
    assert saved.json()["revision"] == 2
    # Veralteter Stand: 409
    assert save(max_, page, "anderer Text").status_code == 409
    bad = max_.put(
        f"{BASE}/pages/{page['id']}",
        json={
            "title": "x",
            "content": {"type": "doc", "content": [{"type": "script"}]},
            "revision": 2,
        },
    )
    assert bad.status_code == 422
    hits = lea.get(f"{BASE}/search", params={"q": "toner"}).json()
    assert [h["title"] for h in hits] == ["Drucker einrichten"]
    assert "Toner" in hits[0]["snippet"]
    tree = lea.get(f"{BASE}/tree").json()
    assert [(p["title"], p["parent_id"] is not None) for p in tree[0]["pages"]] == [
        ("Drucker einrichten", False),
        ("Treiber", True),
    ]
    assert client_for("Nora Niemand").get(f"{BASE}/pages/{page['id']}").status_code == 404
    # Nicht unter die eigene Unterseite schieben
    moved = max_.post(f"{BASE}/pages/{page['id']}/move", json={"parent_id": child["id"]})
    assert moved.status_code == 409
    up = max_.post(
        f"{BASE}/pages/{child['id']}/move", json={"parent_id": None, "before_id": page["id"]}
    )
    assert up.status_code == 200
    order = [p["title"] for p in max_.get(f"{BASE}/tree").json()[0]["pages"]]
    assert order == ["Treiber", "Drucker einrichten"]


@pytest.mark.db
def test_own_rights_lock_and_guests(db: Session, space: int) -> None:
    ina = client_for("Ina Beispiel")
    lea = client_for("Lea Leser")
    page = new_page(ina, space, "Gehälter")
    child = new_page(ina, space, "Details", page["id"])
    rights = ina.put(
        f"{BASE}/pages/{page['id']}/rights",
        json={
            "own_rights": True,
            "entries": [member("Lea Leser", "none"), member("Gast Person", "read")],
        },
    )
    assert rights.status_code == 200, rights.text
    # Kein Zugriff gilt auch für die Unterseite
    assert lea.get(f"{BASE}/pages/{page['id']}").status_code == 404
    assert lea.get(f"{BASE}/pages/{child['id']}").status_code == 404
    assert lea.get(f"{BASE}/tree").json()[0]["pages"] == []
    inherited = ina.get(f"{BASE}/pages/{child['id']}/rights").json()
    assert inherited["inherited_from"]["id"] == page["id"]
    assert ina.get(f"{BASE}/pages/{child['id']}").json()["rights_from"]["title"] == "Gehälter"
    # Gast ohne Mitgliedschaft sieht nur diese Seiten, darf nicht schreiben
    guest = client_for("Gast Person")
    titles = [p["title"] for p in guest.get(f"{BASE}/tree").json()[0]["pages"]]
    assert sorted(titles) == ["Details", "Gehälter"]
    assert save(guest, guest.get(f"{BASE}/pages/{page['id']}").json(), "x").status_code == 403
    admin = client_for("Ada Admin", ["Doku.Admin"])
    listed = admin.get(f"{ADMIN}/own-rights").json()
    assert listed[0]["summary"] == "1 lesen, 1 ohne Zugriff"
    assert admin.post(f"{ADMIN}/pages/{page['id']}/reset-rights").status_code == 200
    assert lea.get(f"{BASE}/pages/{child['id']}").status_code == 200

    # Sperren: niemand speichert, bis jemand entsperrt
    max_ = client_for("Max Muster")
    locked = max_.post(f"{BASE}/pages/{page['id']}/lock").json()
    assert locked["locked"] is True and locked["locked_by_name"] == "Max Muster"
    # Objekt-ID für Avatar und Profil (design.md „Personen anzeigen“)
    assert locked["locked_by_oid"] == oid_of("Max Muster")
    assert save(ina, locked, "neu").status_code == 409
    assert ina.delete(f"{BASE}/pages/{page['id']}").status_code == 409
    unlocked = ina.delete(f"{BASE}/pages/{page['id']}/lock").json()
    assert save(ina, unlocked, "neu").status_code == 200
    assert lea.post(f"{BASE}/pages/{page['id']}/lock").status_code == 403


@pytest.mark.db
def test_versions_named_restore_and_job(db: Session, space: int) -> None:
    max_ = client_for("Max Muster")
    page = new_page(max_, space, "Notizen")
    first = save(max_, page, "Stand eins").json()
    # Bearbeitung seit über 10 Minuten: der nächste Speicher-Vorgang legt eine Version an
    db.execute(
        update(DokuPage)
        .where(DokuPage.title == "Notizen")
        .values(editing_since=now_utc() - timedelta(minutes=11))
    )
    db.commit()
    second = save(max_, first, "Stand zwei").json()
    versions = max_.get(f"{BASE}/pages/{page['id']}/versions").json()
    assert len(versions) == 1 and versions[0]["authors"] == "Max Muster"
    named = max_.post(f"{BASE}/pages/{page['id']}/versions", json={"name": "Freigegeben"})
    assert named.status_code == 201
    old = versions[0]["id"]
    detail = max_.get(f"{BASE}/pages/{page['id']}/versions/{old}").json()
    assert detail["content"] == doc("Stand zwei")
    third = save(max_, second, "Stand drei").json()
    restored = max_.post(
        f"{BASE}/pages/{page['id']}/versions/{old}/restore", json={"reason": "Fehler"}
    )
    assert restored.status_code == 200
    assert restored.json()["content"] == doc("Stand zwei")
    assert restored.json()["revision"] > third["revision"]
    notes = [v["note"] for v in max_.get(f"{BASE}/pages/{page['id']}/versions").json()]
    assert notes[0].startswith("Wiederhergestellt: Stand vom") and notes[0].endswith(
        "Grund: Fehler"
    )
    assert "Stand vor dem Wiederherstellen" in notes
    lea = client_for("Lea Leser")
    assert lea.post(f"{BASE}/pages/{page['id']}/versions/{old}/restore", json={}).status_code == 403
    # Auftrag: liegt die letzte Bearbeitung länger zurück, entsteht die Version ohne Speichern
    save(max_, restored.json(), "Stand vier")
    db.execute(
        update(DokuPage)
        .where(DokuPage.title == "Notizen")
        .values(editing_since=now_utc() - timedelta(minutes=20))
    )
    db.commit()
    assert flush_versions(db) == 1
    assert flush_versions(db) == 0


@pytest.mark.db
def test_trash_restore_purge_and_cleanup(db: Session, space: int) -> None:
    max_ = client_for("Max Muster")
    admin = client_for("Ada Admin", ["Doku.Admin"])
    page = new_page(max_, space, "Alt")
    new_page(max_, space, "Unterseite", page["id"])
    assert max_.delete(f"{BASE}/pages/{page['id']}").status_code == 200
    assert max_.get(f"{BASE}/tree").json()[0]["pages"] == []
    trash = admin.get(f"{ADMIN}/trash").json()
    assert [(t["title"], t["pages"], t["deleted_by_name"]) for t in trash] == [
        ("Alt", 2, "Max Muster")
    ]
    assert admin.post(f"{ADMIN}/trash/{page['id']}/restore").status_code == 200
    assert len(max_.get(f"{BASE}/tree").json()[0]["pages"]) == 2
    max_.delete(f"{BASE}/pages/{page['id']}")
    assert admin.delete(f"{ADMIN}/trash/{page['id']}").status_code == 200
    assert db.scalars(select(DokuPage)).all() == []
    # Nach 30 Tagen leert der Auftrag den Papierkorb
    other = new_page(max_, space, "Weg")
    max_.delete(f"{BASE}/pages/{other['id']}")
    db.execute(update(DokuPage).values(deleted_at=now_utc() - timedelta(days=31)))
    db.commit()
    assert cleanup(db)["seiten"] == 1
    # Leerer Arbeitsbereich lässt sich löschen, mit Seiten nicht
    new_page(max_, space, "Bleibt")
    assert admin.delete(f"{ADMIN}/spaces/{space}").status_code == 409


@pytest.mark.db
def test_members_by_manager_archive_and_settings(db: Session, space: int) -> None:
    ina = client_for("Ina Beispiel")
    max_ = client_for("Max Muster")
    page = new_page(max_, space, "Seite")
    body = {"members": [member("Ina Beispiel", "manage"), member("Max Muster", "read")]}
    assert max_.put(f"{BASE}/spaces/{space}/members", json=body).status_code == 404
    assert ina.put(f"{BASE}/spaces/{space}/members", json=body).status_code == 200
    assert save(max_, page, "x").status_code == 403
    selfless = {"members": [member("Ina Beispiel", "edit")]}
    assert ina.put(f"{BASE}/spaces/{space}/members", json=selfless).status_code == 409
    admin = client_for("Ada Admin", ["Doku.Admin"])
    archived = admin.put(
        f"{ADMIN}/spaces/{space}",
        json={"name": "IT", "archived": True, "members": [member("Ina Beispiel", "manage")]},
    )
    assert archived.status_code == 200
    assert client_for("Ina Beispiel").get(f"{BASE}/pages/{page['id']}").json()["role"] == "read"
    assert admin.get(f"{ADMIN}/settings").json() == {
        "version_minutes": 10,
        "keep_auto": "1y",
        "vault_url": "",
    }
    changed = admin.put(f"{ADMIN}/settings", json={"version_minutes": 30, "keep_auto": "immer"})
    assert changed.json() == {"version_minutes": 30, "keep_auto": "immer", "vault_url": ""}
    assert (
        admin.put(f"{ADMIN}/settings", json={"version_minutes": 7, "keep_auto": "1y"}).status_code
        == 422
    )


@pytest.mark.db
def test_people_search_needs_edit(db: Session, space: int) -> None:
    ina = client_for("Ina Beispiel")
    cast(FastAPI, ina.app).dependency_overrides[get_people_finder] = lambda: (
        lambda q: [
            Person(
                oid="ABC-1",
                name="Ina Beispiel",
                upn="ina@example.com",
                department="IT",
                job_title="",
                enabled=True,
            )
        ]
    )
    found = ina.get(f"{BASE}/people", params={"q": "ina"})
    assert found.status_code == 200 and found.json()[0]["oid"] == "abc-1"
    assert client_for("Lea Leser").get(f"{BASE}/people", params={"q": "ina"}).status_code == 403


def age_login(db: Session, client: TestClient) -> None:
    """Anmeldung älter machen als die Grenze für die frische Anmeldung (Step-up)."""
    token = client.cookies.get(SESSION_COOKIE) or ""
    db.execute(
        update(UserSession)
        .where(UserSession.token_hash == hash_token(token))
        .values(authenticated_at=now_utc() - timedelta(minutes=16))
    )
    db.commit()


@pytest.mark.db
def test_granting_rights_needs_recent_login(db: Session, space: int) -> None:
    admin = client_for("Ada Admin", ["Doku.Admin"])
    ina = client_for("Ina Beispiel")
    for client in (admin, ina):
        age_login(db, client)
    page = new_page(client_for("Max Muster"), space, "Seite")
    members = [
        member("Ina Beispiel", "manage"),
        member("Max Muster", "edit"),
        member("Lea Leser", "read"),
    ]
    # Name ändern ohne neue Rechte geht weiter ohne erneute Anmeldung
    renamed = admin.put(f"{ADMIN}/spaces/{space}", json={"name": "IT neu", "members": members})
    assert renamed.status_code == 200, renamed.text
    # Sich selbst (oder andere) eintragen verlangt eine frische Anmeldung
    grab = {"name": "IT neu", "members": [*members, member("Ada Admin", "manage")]}
    stale = admin.put(f"{ADMIN}/spaces/{space}", json=grab)
    assert stale.status_code == 403 and stale.headers[STEP_UP_HEADER] == "required"
    created = admin.post(f"{ADMIN}/spaces", json={"name": "Neu", "members": members})
    assert created.status_code == 403
    assert admin.post(f"{ADMIN}/spaces", json={"name": "Leer"}).status_code == 201
    reset = admin.post(f"{ADMIN}/pages/{page['id']}/reset-rights")
    assert reset.status_code == 403
    more = {"members": [*members, member("Ada Admin", "read")]}
    assert ina.put(f"{BASE}/spaces/{space}/members", json=more).status_code == 403
    assert ina.put(f"{BASE}/spaces/{space}/members", json={"members": members}).status_code == 200
    # Nach erneuter Anmeldung klappt es
    fresh = client_for("Ada Admin", ["Doku.Admin"])
    assert fresh.put(f"{ADMIN}/spaces/{space}", json=grab).status_code == 200


def test_vault_items_only_links_and_names() -> None:
    good = json.dumps(
        [
            {
                "url": "https://vault.example.com/#/vault?itemId=abc",
                "name": "Firewall",
                "hint": "Admin",
            },
            {"url": "https://vault.example.com/#/vault?collectionId=x", "name": "Netzwerk"},
        ]
    )
    assert [item["name"] for item in vault_items(good)] == ["Firewall", "Netzwerk"]
    content, text = clean_content(
        {"type": "doc", "content": [{"type": "bitwarden", "attrs": {"items": good}}]}
    )
    assert content["content"][0]["attrs"]["items"] == good
    assert "Firewall Admin" in text
    bad_items = [
        [{"url": "http://vault.example.com/", "name": "X"}],
        [{"url": "javascript:alert(1)", "name": "X"}],
        [{"url": "https://vault.example.com/", "name": ""}],
        [{"url": "https://vault.example.com/", "name": "X", "password": "geheim"}],
        [{"url": "https://vault.example.com/", "name": "X\nY"}],
        [{"url": "https://vault.example.com/", "name": "X", "hint": "h" * 161}],
        [{"url": "https://vault.example.com/", "name": "X"}] * 21,
    ]
    for items in bad_items:
        with pytest.raises(ContentError):
            clean_content(
                {
                    "type": "doc",
                    "content": [{"type": "bitwarden", "attrs": {"items": json.dumps(items)}}],
                }
            )
    with pytest.raises(ContentError):
        clean_content({"type": "doc", "content": [{"type": "bitwarden", "attrs": {"items": "{"}}]})


def test_date_in_text() -> None:
    def doc(attrs: dict[str, Any]) -> dict[str, Any]:
        paragraph = {
            "type": "paragraph",
            "content": [{"type": "text", "text": "bis "}, {"type": "date", "attrs": attrs}],
        }
        return {"type": "doc", "content": [paragraph]}

    raw = doc({"day": "2028-02-29"})
    content, text = clean_content(raw)
    assert content == raw
    assert text == "bis 29.02.2028"
    # Auch über das gemeinsame Dokument der Live-Bearbeitung unverändert
    assert doc_to_json(json_to_doc(content)) == raw
    for day in ("2027-02-29", "29.02.2028", "20280229", "2028-W09-2", "0002-01-01", "", None, 5):
        with pytest.raises(ContentError):
            clean_content(doc({"day": day}))
    with pytest.raises(ContentError):
        clean_content(doc({}))
    assert not has_foreign_attrs(raw)
    assert has_foreign_attrs(doc({"day": "2028-02-29", "onclick": "x"}))


def test_toc_block() -> None:
    content, text = clean_content(
        {"type": "doc", "content": [{"type": "toc", "attrs": {"levels": 3, "numbered": True}}]}
    )
    assert content["content"][0] == {"type": "toc", "attrs": {"levels": 3, "numbered": True}}
    assert text == ""
    for attrs in ({"levels": 4}, {"levels": "2"}, {"numbered": "ja"}):
        with pytest.raises(ContentError):
            clean_content({"type": "doc", "content": [{"type": "toc", "attrs": attrs}]})
    assert not has_foreign_attrs({"type": "toc", "attrs": {"levels": 2, "numbered": False}})
    assert has_foreign_attrs({"type": "toc", "attrs": {"levels": 2, "onclick": "x"}})


@pytest.mark.db
def test_vault_url_setting(db: Session, space: int) -> None:
    admin = client_for("Ada Admin", ["Doku.Admin"])
    base = {"version_minutes": 10, "keep_auto": "1y"}
    saved = admin.put(f"{ADMIN}/settings", json={**base, "vault_url": "https://vault.example.com/"})
    assert saved.status_code == 200 and saved.json()["vault_url"] == "https://vault.example.com"
    for bad in (
        "http://vault.example.com",
        "https://user:pw@vault.example.com",
        "https://vault.example.com/?x=1",
        "https://vault.example.com/#/vault",
        "javascript:alert(1)",
        "https:///pfad",
    ):
        response = admin.put(f"{ADMIN}/settings", json={**base, "vault_url": bad})
        assert response.status_code == 422, bad
    # Mitglieder bekommen die Adresse für den Baustein, nicht die übrigen Einstellungen
    me = client_for("Lea Leser").get(f"{BASE}/me").json()
    assert me["vault_url"] == "https://vault.example.com"
    assert client_for("Lea Leser").get(f"{ADMIN}/settings").status_code == 403


@pytest.mark.db
def test_page_and_space_icons(db: Session, space: int) -> None:
    max_ = client_for("Max Muster")
    lea = client_for("Lea Leser")
    created = max_.post(
        f"{BASE}/pages", json={"space_id": space, "title": "Netzwerk", "icon": "🌐"}
    )
    assert created.status_code == 201, created.text
    page = created.json()
    assert page["icon"] == "🌐"
    child = new_page(max_, space, "VLAN", page["id"])
    assert child["path"][0]["icon"] == "🌐"
    # Kein Text und kein Markup statt eines Emojis
    bad = max_.post(f"{BASE}/pages", json={"space_id": space, "title": "X", "icon": "<b>"})
    assert bad.status_code == 422
    assert max_.put(f"{BASE}/pages/{page['id']}/icon", json={"icon": "abc"}).status_code == 422
    # Lesen darf das Emoji nicht ändern
    assert lea.put(f"{BASE}/pages/{page['id']}/icon", json={"icon": "🔒"}).status_code == 403
    changed = max_.put(f"{BASE}/pages/{page['id']}/icon", json={"icon": "🔒"})
    assert changed.status_code == 200 and changed.json()["icon"] == "🔒"
    tree = lea.get(f"{BASE}/tree").json()[0]
    assert {p["title"]: p["icon"] for p in tree["pages"]} == {"Netzwerk": "🔒", "VLAN": ""}
    hits = lea.get(f"{BASE}/search", params={"q": "Netz"}).json()
    assert hits[0]["icon"] == "🔒"
    # Gesperrte Seite: Emoji bleibt
    assert max_.post(f"{BASE}/pages/{page['id']}/lock").status_code == 200
    assert max_.put(f"{BASE}/pages/{page['id']}/icon", json={"icon": ""}).status_code == 409
    # Emoji am Arbeitsbereich setzt die Doku-Verwaltung
    admin = client_for("Ada Admin", ["Doku.Admin"])
    listed = admin.get(f"{ADMIN}/spaces").json()[0]
    body = {
        "name": listed["name"],
        "description": listed["description"],
        "icon": "🖥️",
        "archived": False,
        "members": listed["members"],
    }
    updated = admin.put(f"{ADMIN}/spaces/{space}", json=body)
    assert updated.status_code == 200, updated.text
    assert updated.json()["icon"] == "🖥️"
    assert lea.get(f"{BASE}/tree").json()[0]["icon"] == "🖥️"
    assert admin.put(f"{ADMIN}/spaces/{space}", json={**body, "icon": "IT"}).status_code == 422


# --- Verschieben und Rechte -------------------------------------------------------------------


LIVE = "wss://testserver/api/doku/live"


def _ends_with(ws: Any, seconds: float = 3.0) -> int | None:
    """Womit der Server die offene Seite trennt; None, wenn sie verbunden bleibt."""
    codes: list[int] = []

    def wait() -> None:
        try:
            while True:
                ws.receive_bytes()
        except WebSocketDisconnect as closed:
            codes.append(closed.code)
        except anyio.ClosedResourceError:
            # Der Test ist mit der Verbindung fertig
            pass

    thread = threading.Thread(target=wait, daemon=True)
    thread.start()
    thread.join(seconds)
    return codes[0] if codes else None


@pytest.mark.db
def test_move_applies_rights_to_open_pages(db: Session, space: int) -> None:
    ina = client_for("Ina Beispiel")
    closed = new_page(ina, space, "Nur wenige")
    ina.put(
        f"{BASE}/pages/{closed['id']}/rights",
        json={"own_rights": True, "entries": [member("Max Muster", "none")]},
    )
    page = new_page(ina, space, "Ablauf")
    child = new_page(ina, space, "Einzelheiten", page["id"])
    other = new_page(ina, space, "Anderes")
    with client_for("Max Muster") as max_:
        # Nur umsortiert: Rechte bleiben, offene Seiten bleiben verbunden
        with max_.websocket_connect(f"{LIVE}/{child['id']}") as ws:
            move = {"parent_id": None, "before_id": closed["id"]}
            assert ina.post(f"{BASE}/pages/{page['id']}/move", json=move).status_code == 200
            assert _ends_with(ws, 0.5) is None
        with (
            max_.websocket_connect(f"{LIVE}/{child['id']}") as ws,
            max_.websocket_connect(f"{LIVE}/{other['id']}") as untouched,
        ):
            move = {"parent_id": closed["id"], "rights": "neu"}
            assert ina.post(f"{BASE}/pages/{page['id']}/move", json=move).status_code == 200
            assert _ends_with(ws) == 4001
            assert _ends_with(untouched, 0.5) is None
        assert max_.get(f"{BASE}/pages/{child['id']}").status_code == 404
        with max_.websocket_connect(f"{LIVE}/{child['id']}") as ws:
            assert _ends_with(ws) == 4403
    details = [
        entry.details
        for entry in db.scalars(
            select(AuditLog)
            .where(AuditLog.action == "seite_verschoben", AuditLog.object_id == page["id"])
            .order_by(AuditLog.id)
        )
    ]
    # Umsortieren steht nicht im Protokoll, ein Wechsel der Rechte schon
    assert details == [
        {
            "rechte_vorher": "arbeitsbereich",
            "rechte_nachher": closed["id"],
            "seiten": 2,
            "auswahl": "neu",
        }
    ]
    # Der Weg zur Seite nennt keine Titel von Seiten, die die Person nicht sieht
    ina.put(
        f"{BASE}/pages/{child['id']}/rights",
        json={"own_rights": True, "entries": [member("Max Muster", "read")]},
    )
    seen = client_for("Max Muster").get(f"{BASE}/pages/{child['id']}").json()
    assert seen["path"] == []


def _together(*calls: Callable[[], Any]) -> list[Any]:
    with ThreadPoolExecutor(len(calls)) as pool:
        return [task.result() for task in [pool.submit(call) for call in calls]]


def _move(client: TestClient, page: str, parent: str) -> Any:
    return client.post(f"{BASE}/pages/{page}/move", json={"parent_id": parent, "rights": "neu"})


def _closed_for_max(ina: TestClient, space_id: int) -> str:
    page = new_page(ina, space_id, "Nur wenige")
    ina.put(
        f"{BASE}/pages/{page['id']}/rights",
        json={"own_rights": True, "entries": [member("Max Muster", "none")]},
    )
    return str(page["id"])


@pytest.mark.db
def test_moves_at_the_same_time_make_no_circle(db: Session, space: int) -> None:
    first, second = client_for("Ina Beispiel"), client_for("Ina Beispiel")
    closed = _closed_for_max(first, space)
    for _ in range(12):
        a, b = (new_page(first, space, title, closed)["id"] for title in ("A", "B"))
        answers = _together(
            partial(_move, first, a, b),
            partial(_move, second, b, a),
        )
        assert sorted(answer.status_code for answer in answers) == [200, 409]


@pytest.mark.db
def test_moves_at_the_same_time_reach_open_pages(db: Session, space: int) -> None:
    first, second = client_for("Ina Beispiel"), client_for("Ina Beispiel")
    closed = _closed_for_max(first, space)
    with client_for("Max Muster") as max_:
        for _ in range(4):
            page, target = (new_page(first, space, title)["id"] for title in ("P", "Q"))
            with max_.websocket_connect(f"{LIVE}/{page}") as ws:
                answers = _together(
                    partial(_move, first, page, target),
                    partial(_move, second, target, closed),
                )
                assert [answer.status_code for answer in answers] == [200, 200]
                assert max_.get(f"{BASE}/pages/{page}").status_code == 404
                assert _ends_with(ws) == 4001


@pytest.mark.db
def test_move_while_the_target_is_deleted(db: Session, space: int) -> None:
    first, second = client_for("Ina Beispiel"), client_for("Ina Beispiel")
    for _ in range(12):
        page, target = (new_page(first, space, title)["id"] for title in ("P", "Q"))
        moved, deleted = _together(
            partial(_move, first, page, target),
            partial(second.delete, f"{BASE}/pages/{target}"),
        )
        assert deleted.status_code == 200
        # Entweder wandert die Seite mit in den Papierkorb, oder sie bleibt, wo sie war
        assert moved.status_code in (200, 404)
        still_there = first.get(f"{BASE}/pages/{page}").status_code == 200
        assert still_there == (moved.status_code == 404)


@pytest.mark.db
def test_joining_during_a_move_checks_rights_again(
    db: Session, space: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    ina = client_for("Ina Beispiel")
    closed = _closed_for_max(ina, space)
    page = new_page(ina, space, "Ablauf")["id"]
    original = collab._room

    async def move_first(page_id: uuid.UUID) -> collab.Room | None:
        # Die Rechte sind schon geprüft, die Person ist aber noch nicht in der offenen Seite
        await anyio.to_thread.run_sync(
            lambda: _move(ina, page, closed),
        )
        return await original(page_id)

    monkeypatch.setattr(collab, "_room", move_first)
    with client_for("Max Muster") as max_, max_.websocket_connect(f"{LIVE}/{page}") as ws:
        with pytest.raises(WebSocketDisconnect) as refused:
            ws.receive_bytes()
        assert refused.value.code == 4403


@pytest.mark.db
def test_older_damage_in_the_tree(db: Session, space: int) -> None:
    """Kreise und Seiten unter Gelöschtem aus älteren Versionen: kein Hängen, kein Verlust."""
    ina = client_for("Ina Beispiel")
    a, b = (new_page(ina, space, title)["id"] for title in ("A", "B"))
    db.execute(update(DokuPage).where(DokuPage.id == a).values(parent_id=b))
    db.execute(update(DokuPage).where(DokuPage.id == b).values(parent_id=a))
    db.commit()
    assert ina.post(f"{BASE}/pages/{a}/move", json={"parent_id": None}).status_code == 200
    assert ina.post(f"{BASE}/pages/{a}/move", json={"parent_id": b}).status_code == 409

    gone, left = (new_page(ina, space, title)["id"] for title in ("Weg", "Bleibt"))
    assert ina.delete(f"{BASE}/pages/{gone}").status_code == 200
    db.execute(update(DokuPage).where(DokuPage.id == left).values(parent_id=gone))
    db.commit()
    assert (
        client_for("Ada Admin", ["Doku.Admin"]).delete(f"{ADMIN}/trash/{gone}").status_code == 200
    )
    assert ina.get(f"{BASE}/pages/{left}").status_code == 200


@pytest.mark.db
def test_waiting_changes_use_current_rights(
    db: Session, space: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Rechte, die während des Wartens auf eine andere Änderung wegfallen, gelten schon."""
    max_ = client_for("Max Muster")
    page = new_page(max_, space, "Ablauf")["id"]
    original = lock_space

    def after_removal(session: Session, access: DokuAccess, space_id: int) -> DokuAccess:
        db.execute(delete(DokuSpaceMember).where(DokuSpaceMember.oid == oid_of("Max Muster")))
        db.commit()
        return original(session, access, space_id)

    monkeypatch.setattr("werkbank.modules.doku.api.lock_space", after_removal)
    calls: dict[str, Callable[[], Any]] = {
        "move": lambda: max_.post(f"{BASE}/pages/{page}/move", json={"parent_id": None}),
        "rights": lambda: max_.put(
            f"{BASE}/pages/{page}/rights",
            json={"own_rights": True, "entries": [member("Max Muster", "edit")]},
        ),
        "delete": lambda: max_.delete(f"{BASE}/pages/{page}"),
        "create": lambda: max_.post(f"{BASE}/pages", json={"space_id": space, "title": "Neu"}),
    }
    db.execute(delete(DokuSpaceMember).where(DokuSpaceMember.oid == oid_of("Max Muster")))
    for name, call in calls.items():
        db.add(
            DokuSpaceMember(
                space_id=space, oid=oid_of("Max Muster"), name="Max Muster", role="edit"
            )
        )
        db.commit()
        assert call().status_code == 404, name


@pytest.mark.db
def test_joining_while_the_page_is_saved(
    db: Session, space: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Wer beim Trennen schon wieder beitritt, bekommt den gespeicherten Stand."""
    page = uuid.UUID(new_page(client_for("Ina Beispiel"), space, "Ablauf")["id"])
    original = collab._save

    def slowly(*args: Any) -> Any:
        time.sleep(0.3)
        return original(*args)

    monkeypatch.setattr(collab, "_save", slowly)

    async def run() -> str:
        room = await collab._room(page)
        assert room is not None
        room.doc = json_to_doc(doc("Letzte Eingabe"))
        room.dirty = True
        closing = asyncio.create_task(collab._close_room(room, 4001, persist=True))
        await asyncio.sleep(0.05)
        again = await collab._room(page)
        await closing
        assert again is not None and again is not room
        return json.dumps(doc_to_json(again.doc))

    assert "Letzte Eingabe" in asyncio.run(run())


def _roles(client: TestClient, page: str) -> str:
    answer = client.get(f"{BASE}/pages/{page}")
    return str(answer.json()["role"]) if answer.status_code == 200 else "none"


def _place(client: TestClient, page: str) -> tuple[str | None, str | None]:
    """Seite darüber und danach, wie im Seitenbaum der Person."""
    pages = client.get(f"{BASE}/tree").json()[0]["pages"]
    parent = next(p["parent_id"] for p in pages if p["id"] == page)
    siblings = [p["id"] for p in pages if p["parent_id"] == parent]
    after = siblings[siblings.index(page) + 1 :]
    return parent, after[0] if after else None


@pytest.fixture
def closed_tree(db: Session, space: int) -> dict[str, str]:
    """„Geheim“ mit eigenen Rechten: Max sieht nichts, Lea darf bearbeiten, Gast darf lesen."""
    ina = client_for("Ina Beispiel")
    geheim = new_page(ina, space, "Geheim")["id"]
    entries = [
        member("Max Muster", "none"),
        member("Lea Leser", "edit"),
        member("Gast Beispiel", "read"),
    ]
    ina.put(f"{BASE}/pages/{geheim}/rights", json={"own_rights": True, "entries": entries})
    page = new_page(ina, space, "Ablauf", geheim)["id"]
    child = new_page(ina, space, "Einzelheiten", page)["id"]
    return {"geheim": geheim, "page": page, "child": child}


@pytest.mark.db
def test_move_preview_names_people(space: int, closed_tree: dict[str, str]) -> None:
    ina = client_for("Ina Beispiel")
    url = f"{BASE}/pages/{closed_tree['page']}/move"
    preview = ina.get(url).json()
    assert [(c["name"], c["before"], c["after"]) for c in preview["changes"]] == [
        ("Gast Beispiel", "read", "none"),
        ("Lea Leser", "edit", "read"),
        ("Max Muster", "none", "edit"),
    ]
    assert preview["subpages"] == 1
    # Im selben Zweig und mit eigenen Rechten ändert sich nichts
    assert ina.get(url, params={"parent_id": closed_tree["geheim"]}).json()["changes"] == []
    top = f"{BASE}/pages/{closed_tree['geheim']}/move"
    other = new_page(ina, space, "Anderes")["id"]
    assert ina.get(top, params={"parent_id": other}).json()["changes"] == []

    # Namen und Rechte erfährt nur, wer die Seite dorthin schieben dürfte
    assert client_for("Max Muster").get(url).status_code == 404
    assert client_for("Gast Beispiel").get(url).status_code == 403
    lea = client_for("Lea Leser")
    assert lea.get(url).status_code == 403
    assert lea.get(url, params={"parent_id": other}).status_code == 403
    max_ = client_for("Max Muster")
    hidden = max_.get(f"{BASE}/pages/{other}/move", params={"parent_id": closed_tree["geheim"]})
    assert hidden.status_code == 404
    assert "Geheim" not in hidden.text


@pytest.mark.db
def test_move_asks_before_rights_change(space: int, closed_tree: dict[str, str]) -> None:
    ina, page = client_for("Ina Beispiel"), closed_tree["page"]
    url = f"{BASE}/pages/{page}/move"
    for choice in (None, "zuruecknehmen"):
        refused = ina.post(url, json={"parent_id": None, "rights": choice})
        assert refused.status_code == 409
        assert "andere Rechte" in refused.json()["detail"]
    assert ina.post(url, json={"parent_id": None, "rights": "egal"}).status_code == 422
    assert _roles(client_for("Max Muster"), page) == "none"
    moved = ina.post(url, json={"parent_id": None, "rights": "neu"})
    assert moved.status_code == 200
    assert _roles(client_for("Max Muster"), closed_tree["child"]) == "edit"
    # Rückgängig stellt Platz und Rechte wieder her
    assert moved.json()["undo"]["rights"] == "neu"
    assert ina.post(url, json=moved.json()["undo"]).status_code == 200
    assert _place(ina, page) == (closed_tree["geheim"], None)
    assert _roles(client_for("Max Muster"), closed_tree["child"]) == "none"


@pytest.mark.db
def test_move_keeps_rights_for_everyone(
    db: Session, space: int, closed_tree: dict[str, str]
) -> None:
    ina, page, child = client_for("Ina Beispiel"), closed_tree["page"], closed_tree["child"]
    url = f"{BASE}/pages/{page}/move"
    everyone = ["Ina Beispiel", "Max Muster", "Lea Leser", "Gast Beispiel"]

    def roles() -> list[str]:
        return [_roles(client_for(name), child) for name in everyone]

    before = roles()
    assert before == ["edit", "none", "edit", "read"]
    moved = ina.post(url, json={"parent_id": None, "rights": "behalten"}).json()
    assert moved["own_rights"] is True
    assert roles() == before
    audit = db.scalars(
        select(AuditLog).where(AuditLog.action == "seite_verschoben", AuditLog.object_id == page)
    ).one()
    assert audit.details is not None and audit.details["auswahl"] == "behalten"
    # Rückgängig nimmt auch das Schloss wieder weg
    assert moved["undo"]["rights"] == "zuruecknehmen"
    back = ina.post(url, json=moved["undo"]).json()
    assert (back["own_rights"], back["parent_id"]) == (False, closed_tree["geheim"])
    assert roles() == before
    assert db.scalar(select(DokuPageRight).where(DokuPageRight.page_id == uuid.UUID(page))) is None

    # Hat inzwischen jemand die Rechte der Seite geändert, bleibt das Schloss und der Platz
    undo = ina.post(url, json={"parent_id": None, "rights": "behalten"}).json()["undo"]
    entries = [member("Max Muster", "read")]
    ina.put(f"{BASE}/pages/{page}/rights", json={"own_rights": True, "entries": entries})
    assert ina.post(url, json=undo).status_code == 409
    assert _place(ina, page)[0] is None
    assert _roles(client_for("Max Muster"), page) == "read"


@pytest.mark.db
def test_move_out_of_the_space_rights_keeps_them(space: int, closed_tree: dict[str, str]) -> None:
    """Behalten geht auch, wenn bisher der Arbeitsbereich galt: Schloss ohne Einträge."""
    ina = client_for("Ina Beispiel")
    page = new_page(ina, space, "Offen")["id"]
    body = {"parent_id": closed_tree["geheim"], "rights": "behalten"}
    assert ina.post(f"{BASE}/pages/{page}/move", json=body).json()["own_rights"] is True
    names = ("Max Muster", "Lea Leser", "Gast Beispiel")
    assert [_roles(client_for(name), page) for name in names] == ["edit", "read", "none"]


@pytest.mark.db
def test_move_notices_changes_by_others(space: int) -> None:
    ina = client_for("Ina Beispiel")
    a, b, c = (new_page(ina, space, title)["id"] for title in ("A", "B", "C"))
    max_ = client_for("Max Muster")
    seen = {"parent_id": None, "before_id": b}
    assert max_.post(f"{BASE}/pages/{a}/move", json={"parent_id": c}).status_code == 200
    late = ina.post(f"{BASE}/pages/{a}/move", json={"parent_id": b, "seen": seen})
    assert late.status_code == 409
    assert _place(ina, a) == (c, None)
    # Ziel daneben inzwischen verschoben: nicht still ans Ende
    late = ina.post(f"{BASE}/pages/{b}/move", json={"parent_id": None, "before_id": a})
    assert late.status_code == 409
    moved = ina.post(
        f"{BASE}/pages/{c}/move",
        json={"parent_id": None, "before_id": b, "seen": {"parent_id": None, "before_id": None}},
    )
    assert moved.status_code == 200
    assert _place(ina, c) == (None, b)
    assert ina.post(f"{BASE}/pages/{c}/move", json=moved.json()["undo"]).status_code == 200
    assert _place(ina, c) == (None, None)


@pytest.mark.db
def test_move_below_hidden_pages(space: int, closed_tree: dict[str, str]) -> None:
    """Seiten, deren Seite darüber die Person nicht sieht, stehen für sie oben."""
    ina, max_ = client_for("Ina Beispiel"), client_for("Max Muster")
    page = closed_tree["page"]
    ina.put(
        f"{BASE}/pages/{page}/rights",
        json={"own_rights": True, "entries": [member("Max Muster", "edit")]},
    )
    last = new_page(ina, space, "Zuletzt")["id"]
    first = new_page(ina, space, "Anfang")["id"]
    assert _place(max_, page)[0] is None
    # Davor kann nichts liegen: es zählt die nächste, die wirklich oben steht
    seen = dict(zip(("parent_id", "before_id"), _place(max_, first), strict=True))
    body = {"parent_id": None, "before_id": page, "seen": seen}
    assert max_.post(f"{BASE}/pages/{first}/move", json=body).status_code == 200
    assert _place(ina, first) == (None, last)
    # Herausziehen geht, zurück nicht: Dort darf Max nichts ablegen
    seen = dict(zip(("parent_id", "before_id"), _place(max_, page), strict=True))
    moved = max_.post(f"{BASE}/pages/{page}/move", json={"parent_id": last, "seen": seen})
    assert moved.status_code == 200
    assert moved.json()["undo"] is None


@pytest.mark.db
def test_move_applies_only_confirmed_changes(space: int, closed_tree: dict[str, str]) -> None:
    ina, page = client_for("Ina Beispiel"), closed_tree["page"]
    url, rights = f"{BASE}/pages/{page}/move", f"{BASE}/pages/{closed_tree['geheim']}/rights"
    check = ina.get(url).json()["check"]
    entries = [member("Max Muster", "none"), member("Lea Leser", "edit")]
    # Während der Rückfrage fällt der Gast weg: die Liste stimmt nicht mehr
    assert ina.put(rights, json={"own_rights": True, "entries": entries}).status_code == 200
    late = ina.post(url, json={"parent_id": None, "rights": "neu", "check": check})
    assert late.status_code == 409
    assert _place(ina, page)[0] == closed_tree["geheim"]
    check = ina.get(url).json()["check"]
    moved = ina.post(url, json={"parent_id": None, "rights": "neu", "check": check})
    assert moved.status_code == 200
    # Am alten Platz bekäme jetzt jemand Zugriff, den es vorher dort nicht gab
    entries.append(member("Robin Probe", "read"))
    assert ina.put(rights, json={"own_rights": True, "entries": entries}).status_code == 200
    assert ina.post(url, json=moved.json()["undo"]).status_code == 409
    assert _place(ina, page)[0] is None


@pytest.mark.db
def test_order_is_the_same_everywhere_on_a_tie(db: Session, space: int) -> None:
    """Bei gleicher Position zählt überall dieselbe Reihenfolge, sonst passte `seen` nie."""
    ina = client_for("Ina Beispiel")
    pages = [
        new_page(ina, space, title)["id"] for title in ("Zebra", "Änderung", "Gleich", "Gleich")
    ]
    db.execute(update(DokuPage).values(position=1))
    db.commit()
    for page in pages:
        parent, before = _place(ina, page)
        place = {"parent_id": parent, "before_id": before}
        moved = ina.post(f"{BASE}/pages/{page}/move", json={**place, "seen": place})
        assert moved.status_code == 200, moved.text


@pytest.mark.db
def test_move_does_not_block_other_changes(
    db: Session, space: int, closed_tree: dict[str, str]
) -> None:
    """Wer mehrere Seiten der Reihe nach ändert (Versionen ablegen), verklemmt sich nicht."""
    ina, page = client_for("Ina Beispiel"), closed_tree["page"]
    sibling = uuid.UUID(new_page(ina, space, "Daneben")["id"])
    first, second = sorted((sibling, uuid.UUID(page)))
    lock = select(DokuPage.id).with_for_update()
    db.execute(lock.where(DokuPage.id == first))
    with ThreadPoolExecutor(1) as pool:
        body = {"parent_id": None, "rights": "behalten"}
        move = pool.submit(ina.post, f"{BASE}/pages/{page}/move", json=body)
        time.sleep(0.5)
        db.execute(lock.where(DokuPage.id == second))
        db.commit()
        assert move.result().status_code == 200


# --- Wiederherstellen und Speichern -----------------------------------------------------------


@pytest.mark.db
def test_restore_keeps_rights_of_the_page_above(db: Session, space: int) -> None:
    ina, max_ = client_for("Ina Beispiel"), client_for("Max Muster")
    admin = client_for("Ada Admin", ["Doku.Admin"])
    closed = _closed_for_max(ina, space)
    middle = new_page(ina, space, "Mitte", closed)["id"]
    page = new_page(ina, space, "Ablauf", middle)["id"]
    child = new_page(ina, space, "Einzelheiten", page)["id"]

    def restore_page(page_id: str) -> Any:
        answer = admin.post(f"{ADMIN}/trash/{page_id}/restore")
        assert answer.status_code == 200, answer.text
        return answer.json()

    def readable(client: TestClient, page_id: str) -> bool:
        return bool(client.get(f"{BASE}/pages/{page_id}").status_code == 200)

    # Die Seite darüber ist noch da: Alles bleibt, wie es war
    ina.delete(f"{BASE}/pages/{page}")
    assert restore_page(page) == {"ok": True, "rights_kept": False}
    assert readable(ina, page) and not readable(max_, page)
    # Nur die Seite direkt darüber fehlt, die Rechte kommen von weiter oben
    ina.delete(f"{BASE}/pages/{page}")
    ina.delete(f"{BASE}/pages/{middle}")
    assert restore_page(page) == {"ok": True, "rights_kept": True}
    assert readable(ina, child) and not readable(max_, page) and not readable(max_, child)
    assert ina.get(f"{BASE}/pages/{page}/rights").json()["own_rights"] is True
    entry = db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "seite_wiederhergestellt", AuditLog.object_id == page)
        .order_by(AuditLog.id.desc())
    ).first()
    assert entry is not None and entry.details == {"rechte_von": closed}
    # Auch wenn die Seite mit den Rechten selbst gelöscht ist
    other = new_page(ina, space, "Anderes", closed)["id"]
    ina.delete(f"{BASE}/pages/{other}")
    ina.delete(f"{BASE}/pages/{closed}")
    assert restore_page(other) == {"ok": True, "rights_kept": True}
    assert readable(ina, other) and not readable(max_, other)
    # Ohne besondere Rechte darüber gilt weiter der Arbeitsbereich
    top = new_page(ina, space, "Offen")["id"]
    below = new_page(ina, space, "Darunter", top)["id"]
    ina.delete(f"{BASE}/pages/{below}")
    ina.delete(f"{BASE}/pages/{top}")
    assert restore_page(below) == {"ok": True, "rights_kept": False}
    assert readable(max_, below)


def _nested(levels: int) -> bytes:
    doc: Doc[Any] = Doc()
    current: Any = doc.get("default", type=XmlFragment)
    with doc.transaction():
        for _ in range(levels):
            current = current.children.append(XmlElement("blockquote"))
        current.children.append(XmlElement("paragraph"))
    return doc.get_update()


def _with_value(value: bytes) -> bytes:
    """Ein Absatz mit einer Eigenschaft, deren Wert so im Format steht."""
    doc: Doc[Any] = Doc()
    fragment = doc.get("default", type=XmlFragment)
    fragment.children.append(XmlElement("paragraph")).attributes["a"] = "MARKE"
    update_ = doc.get_update()
    assert update_.count(b"\x77\x05MARKE") == 1
    return update_.replace(b"\x77\x05MARKE", value)


def test_update_check_accepts_what_the_editor_sends() -> None:
    content = {
        "type": "doc",
        "content": [
            {
                "type": "paragraph",
                "attrs": {"a": [1, -70, 2.5, None, True, {"b": "ä", "c": [2**40]}]},
                "content": [
                    {"type": "text", "text": "Hallo "},
                    {
                        "type": "text",
                        "text": "Welt 🖥️",
                        "marks": [{"type": "link", "attrs": {"href": "https://example.com"}}],
                    },
                ],
            },
        ],
    }
    doc = json_to_doc(content)
    check_update(doc.get_update())
    changes: list[bytes] = []
    subscription = doc.observe(lambda event: changes.append(event.update))
    fragment = doc.get("default", type=XmlFragment)
    text = fragment.children[0].children[0]
    text.insert(3, "neu")
    del text[1:4]
    fragment.children[0].attributes["a"] = 7
    del fragment.children[0]
    doc.unobserve(subscription)
    assert len(changes) == 4
    for change in [*changes, doc.get_update(), _with_value(b"\x75\x01" * 15 + b"\x7e")]:
        check_update(change)
        Doc().apply_update(change)


@pytest.mark.parametrize(
    "broken",
    [
        b"",
        b"\x01",
        b"\xff\xff\xff\xff\x0f\x00",
        b"\x00\x00\x00",
        _with_value(b"\x75\x01" * 17 + b"\x7e"),
        _with_value(b"\x75\x01" * 300_000 + b"\x7e"),
        _with_value(b"\x76\x01\x01a" * 300_000 + b"\x7e"),
        # Tief hinter anderen Werten
        _with_value(b"\x75\x02\x7e" * 300_000 + b"\x7e"),
        _with_value(b"\x75\xff\xff\xff\xff\x0f"),
        _with_value(b"\x01"),
        # Eingebettetes Dokument
        b"\x01\x01\x01\x00\x09\x01\x07default\x01g" + b"\x75\x01" * 300_000 + b"\x7e\x00",
        b"\x01\x01\x01\x00\x19\x01\x07default\x01g\x7e\x00",
    ],
)
def test_update_check_refuses(broken: bytes) -> None:
    with pytest.raises(UpdateError):
        check_update(broken)


def _deep(levels: int) -> bytes:
    """Tief verschachtelte Absätze, von Hand geschrieben (Browser-Fenster 1)."""
    first = b"\x07\x01\x07default\x03\x01p"
    below = b"".join(
        b"\x07\x00\x01" + write_var_uint(clock) + b"\x03\x01p" for clock in range(levels - 1)
    )
    return b"\x01" + write_var_uint(levels) + b"\x01\x00" + first + below + b"\x00"


DELETE_FIRST = b"\x00\x01\x01\x01\x00\x01"


def test_deep_documents_can_be_deleted() -> None:
    doc: Doc[Any] = Doc()
    # Mehr als das Doppelte der Grenze kommt in einem Dokument nicht zusammen
    types = check_update(_deep(2 * TYPES_MAX))
    assert types == 2 * TYPES_MAX
    apply_update(doc, _deep(2 * TYPES_MAX), types)
    apply_update(doc, DELETE_FIRST, types)
    assert doc_to_json(doc)["content"] == []
    assert check_update(doc_state(doc)) == 0
    with pytest.raises(ValueError):
        apply_update(doc, b"\x01", types)


def test_awareness_is_limited() -> None:
    entry = (7, 1, "{}")
    assert parse_awareness(encode_awareness([entry])) == [entry]
    with pytest.raises(UpdateError):
        parse_awareness(encode_awareness([entry] * 501))
    long = _with_name(json.dumps({"cursor": "x" * 5000, "user": {"color": "#123456"}}), "Ina")
    assert json.loads(long) == {"user": {"name": "Ina", "color": "#123456"}}


@pytest.mark.db
@pytest.mark.parametrize("kind", [b"\x00\x00", b"\x00\x02", b"\x01"])
def test_live_page_refuses_endless_lengths(db: Session, space: int, kind: bytes) -> None:
    page = new_page(client_for("Ina Beispiel"), space, "Ablauf")["id"]
    with client_for("Ina Beispiel") as ina, ina.websocket_connect(f"{LIVE}/{page}") as ws:
        start = time.monotonic()
        ws.send_bytes(kind + b"\xff" * 1_500_000 + b"\x01")
        assert _ends_with(ws) == 1003
        assert time.monotonic() - start < 2


@pytest.mark.db
def test_live_page_survives_too_many_blocks(
    db: Session, space: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(collab, "TYPES_MAX", 50)
    page = new_page(client_for("Ina Beispiel"), space, "Ablauf")["id"]
    with client_for("Ina Beispiel") as ina:
        with ina.websocket_connect(f"{LIVE}/{page}") as ws:
            ws.send_bytes(create_update_message(_deep(30)))
            ws.send_bytes(create_update_message(DELETE_FIRST))
            assert _ends_with(ws, 0.3) is None
        with ina.websocket_connect(f"{LIVE}/{page}") as ws:
            ws.send_bytes(create_update_message(_deep(60)))
            assert _ends_with(ws) == 1003
        # Viele kleine Änderungen: Gespeichert wird trotzdem, dann laden alle neu
        with ina.websocket_connect(f"{LIVE}/{page}") as ws:
            text = json_to_doc(
                {"content": [{"type": "paragraph", "content": [{"type": "text", "text": "Neu"}]}]}
            )
            ws.send_bytes(create_update_message(text.get_update()))
            for _ in range(2):
                ws.send_bytes(create_update_message(_deep(30)))
            assert _ends_with(ws) == 4001
        assert "Neu" in json.dumps(ina.get(f"{BASE}/pages/{page}").json()["content"])


@pytest.mark.db
def test_stored_state_is_rebuilt_when_it_does_not_fit(
    db: Session, space: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(collab, "HIDDEN_TYPES_MAX", 10)
    page = uuid.UUID(new_page(client_for("Ina Beispiel"), space, "Ablauf")["id"])
    for state in (_deep(30), b"\x01"):
        db.execute(update(DokuPage).where(DokuPage.id == page).values(ystate=state))
        db.commit()
        loaded = collab._load(page)
        assert loaded is not None and loaded[2] < 5
        assert doc_to_json(loaded[0])["content"][0]["type"] == "paragraph"


def test_content_refuses_null_characters() -> None:
    for node in (
        {"type": "codeBlock", "attrs": {"language": "py\x00"}},
        {"type": "liveBlock", "attrs": {"kind": "tickets", "q": "a\x00"}},
    ):
        with pytest.raises(ContentError):
            clean_content({"type": "doc", "content": [node]})


@pytest.mark.db
def test_live_page_recovers_when_the_database_refuses(
    db: Session, space: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    def refuses(*_args: Any) -> Any:
        raise DataError("", {}, Exception())

    monkeypatch.setattr(collab, "SAVE_DELAY_SECONDS", 0.1)
    monkeypatch.setattr(collab, "_save", refuses)
    page = new_page(client_for("Ina Beispiel"), space, "Ablauf")["id"]
    with client_for("Ina Beispiel") as ina, ina.websocket_connect(f"{LIVE}/{page}") as ws:
        ws.send_bytes(create_update_message(_nested(2)))
        assert _ends_with(ws) == 4001


def _wait_for(condition: Callable[[], bool], seconds: float = 5.0) -> bool:
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if condition():
            return True
        time.sleep(0.05)
    return condition()


@pytest.mark.db
@pytest.mark.parametrize("levels", [60, 5000])
def test_live_page_recovers_from_deep_nesting(
    db: Session, space: int, monkeypatch: pytest.MonkeyPatch, levels: int
) -> None:
    monkeypatch.setattr(collab, "SAVE_DELAY_SECONDS", 0.1)
    page = new_page(client_for("Ina Beispiel"), space, "Ablauf")["id"]
    with client_for("Ina Beispiel") as ina, ina.websocket_connect(f"{LIVE}/{page}") as ws:
        ws.send_bytes(create_update_message(_nested(levels)))
        # Alle laden den letzten gespeicherten Stand neu, statt nie wieder zu speichern
        assert _ends_with(ws) == 4001
        with ina.websocket_connect(f"{LIVE}/{page}") as again:
            assert _ends_with(again, 0.3) is None


@pytest.mark.db
def test_live_page_refuses_deep_values(db: Session, space: int) -> None:
    page = new_page(client_for("Ina Beispiel"), space, "Ablauf")["id"]
    with (
        client_for("Ina Beispiel") as ina,
        ina.websocket_connect(f"{LIVE}/{page}") as other,
        ina.websocket_connect(f"{LIVE}/{page}") as ws,
    ):
        ws.send_bytes(create_update_message(_with_value(b"\x75\x01" * 300_000 + b"\x7e")))
        assert _ends_with(ws) == 1003
        assert _ends_with(other, 0.3) is None


@pytest.mark.db
def test_live_page_saves_again_after_a_failure(
    db: Session, space: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(collab, "RETRY_DELAY_SECONDS", 0.1)
    monkeypatch.setattr(collab, "SAVE_DELAY_SECONDS", 0.1)
    original, saved = collab._save, []

    def fails_once(*args: Any) -> Any:
        saved.append(args[3])
        if len(saved) == 1:
            raise RuntimeError("Datenbank nicht erreichbar")
        return original(*args)

    monkeypatch.setattr(collab, "_save", fails_once)
    page = new_page(client_for("Ina Beispiel"), space, "Ablauf")["id"]
    with client_for("Ina Beispiel") as ina, ina.websocket_connect(f"{LIVE}/{page}") as ws:
        ws.send_bytes(create_update_message(_nested(2)))
        assert _wait_for(lambda: len(saved) >= 2)
        assert saved[0] == saved[1] and saved[1][0][0] == "Ina Beispiel"
        assert _wait_for(
            lambda: "blockquote" in json.dumps(ina.get(f"{BASE}/pages/{page}").json()["content"])
        )
