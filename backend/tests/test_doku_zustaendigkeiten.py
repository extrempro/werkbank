# ruff: noqa: F811  (Fixtures aus test_doku)
"""Dokumentation und Zuständigkeiten: Verweise auf Laufwerke und Teams, Live-Baustein
„Zuständigkeiten“ und Rückverweise im Eintrag."""

from collections.abc import Iterator
from typing import Any

import pytest
from sqlalchemy import delete
from sqlalchemy.orm import Session

from tests.test_doku import BASE, client_for, db, space  # noqa: F401
from tests.test_doku_d3 import page_with, ref
from werkbank.modules.responsibilities.models import Drive, Team

ZK = "/api/responsibilities"
IT = ["Doku.Nutzer", "Bestand.Reader", "Bestand.Editor"]


@pytest.fixture
def entries(db: Session) -> Iterator[dict[str, Any]]:
    db.execute(delete(Drive))
    db.execute(delete(Team))
    db.commit()
    ina = client_for("Ina Beispiel", IT)
    roles = {r["name"]: r["id"] for r in ina.get(f"{ZK}/roles").json()}
    drive = ina.post(f"{ZK}/drives", json={"name": "Planung", "path": r"\\nas-a\Planung"}).json()
    ina.post(
        f"{ZK}/subjects/{drive['id']}/people",
        json={
            "role_id": roles["verantwortlich"],
            "kind": "intern",
            "oid": "test:tom-muster",
            "name": "Tom Muster",
        },
    )
    team = ina.post(
        f"{ZK}/teams", json={"group_oid": "10000000-0000-4000-8000-000000000001"}
    ).json()
    yield {"drive": drive["id"], "team": team["id"]}
    db.rollback()
    db.execute(delete(Drive))
    db.execute(delete(Team))
    db.commit()


def test_refs_live_block_and_backlinks(db: Session, space: int, entries: dict[str, Any]) -> None:
    ina = client_for("Ina Beispiel", IT)
    lea = client_for("Lea Leser", ["Doku.Nutzer"])
    drive, team = str(entries["drive"]), str(entries["team"])
    refs = [{"kind": "laufwerk", "id": drive}, {"kind": "team", "id": team}]
    seen = ina.post(f"{BASE}/refs/resolve", json={"refs": refs}).json()
    assert [(r["title"], r["detail"]) for r in seen] == [
        ("Planung", r"\\nas-a\Planung"),
        ("Team Projekt Neubau", "Team"),
    ]
    assert seen[0]["href"] == f"/bestand/zustaendigkeiten?auswahl={drive}"
    # Ohne IT-Rolle: nichts über den Eintrag
    hidden = lea.post(f"{BASE}/refs/resolve", json={"refs": refs}).json()
    assert all(not r["allowed"] and not r["found"] and not r["title"] for r in hidden)
    hits = ina.get(f"{BASE}/refs/search", params={"kind": "laufwerk", "q": "nas-a"}).json()
    assert [h["id"] for h in hits] == [drive]
    assert (
        ina.get(f"{BASE}/refs/search", params={"kind": "team", "q": "neubau"}).json()[0]["id"]
        == team
    )
    assert lea.get(f"{BASE}/refs/search", params={"kind": "team", "q": "neubau"}).json() == []

    # Live-Baustein
    block = ina.post(
        f"{BASE}/live-bausteine/daten",
        json={"kind": "zustaendigkeiten", "subject": int(drive)},
    ).json()
    assert block["title"] == "Laufwerk: Planung"
    assert [(r["number"], r["who"], r["who_oid"]) for r in block["rows"]] == [
        ("verantwortlich", "Tom Muster", "test:tom-muster")
    ]
    owners = ina.post(
        f"{BASE}/live-bausteine/daten",
        json={"kind": "zustaendigkeiten", "subject": int(team)},
    ).json()
    assert {r["number"] for r in owners["rows"]} == {"Besitzer · Entra"}
    empty = ina.post(f"{BASE}/live-bausteine/daten", json={"kind": "zustaendigkeiten"}).json()
    assert empty["rows"] is None and empty["note"]
    assert (
        lea.post(
            f"{BASE}/live-bausteine/daten",
            json={"kind": "zustaendigkeiten", "subject": int(drive)},
        ).json()["allowed"]
        is False
    )
    options = ina.get(f"{BASE}/live-bausteine/optionen").json()
    assert {"id": int(drive), "name": "Laufwerk: Planung"} in options["subjects"]
    assert lea.get(f"{BASE}/live-bausteine/optionen").json()["subjects"] == []

    # Rückverweise: über Verweis und über den Live-Baustein
    by_ref = page_with(ina, space, "Freigaben", ref("laufwerk", drive))
    live_page = page_with(ina, space, "Teams", {"type": "text", "text": "Teams"})
    body = {
        "type": "doc",
        "content": [
            {"type": "liveBlock", "attrs": {"kind": "zustaendigkeiten", "subject": int(team)}}
        ],
    }
    saved = ina.put(
        f"{BASE}/pages/{live_page['id']}",
        json={"title": "Teams", "content": body, "revision": live_page["revision"]},
    )
    assert saved.status_code == 200, saved.text
    back = ina.get(f"{BASE}/backlinks", params={"kind": "laufwerk", "id": drive}).json()
    assert [p["id"] for p in back] == [by_ref["id"]]
    back_team = ina.get(f"{BASE}/backlinks", params={"kind": "team", "id": team}).json()
    assert [p["id"] for p in back_team] == [live_page["id"]]
    # Ohne IT-Rolle keine Rückverweise
    assert lea.get(f"{BASE}/backlinks", params={"kind": "laufwerk", "id": drive}).json() == []


def test_software_backlink_via_live_block(db: Session, space: int) -> None:
    from werkbank.modules.software.models import Software

    ina = client_for("Ina Beispiel", [*IT, "Software.Reader", "Software.Manager"])
    software = ina.post("/api/software", json={"name": "Zeiterfassung Plus"}).json()
    subject = next(
        item["id"]
        for item in ina.get(ZK).json()["items"]
        if item["link"] == f"/bestand/software/{software['id']}"
    )
    page = page_with(ina, space, "Leer", {"type": "text", "text": "x"})
    body = {
        "type": "doc",
        "content": [
            {"type": "liveBlock", "attrs": {"kind": "zustaendigkeiten", "subject": subject}}
        ],
    }
    saved = ina.put(
        f"{BASE}/pages/{page['id']}",
        json={"title": "Leer", "content": body, "revision": page["revision"]},
    )
    assert saved.status_code == 200, saved.text
    back = ina.get(f"{BASE}/backlinks", params={"kind": "software", "id": str(software["id"])})
    assert [p["id"] for p in back.json()] == [page["id"]]
    db.execute(delete(Software))
    db.commit()


def test_ref_ids_and_backlinks_without_rights(db: Session, space: int) -> None:
    """Nur ASCII-Ziffern ohne führende Null; Rückverweise über den Live-Baustein verraten
    Personen ohne IT-Rolle nicht, ob eine Software einen Eintrag hat."""
    from werkbank.modules.software.models import Software

    ina = client_for("Ina Beispiel", [*IT, "Software.Reader", "Software.Manager"])
    for bad in ("\u00b2", "\uff11\uff12", "0", "012"):
        page = page_with(ina, space, f"Kennung {bad}", {"type": "text", "text": "x"})
        body = {"type": "doc", "content": [{"type": "paragraph", "content": [ref("team", bad)]}]}
        saved = ina.put(
            f"{BASE}/pages/{page['id']}",
            json={"title": page["title"], "content": body, "revision": page["revision"]},
        )
        assert saved.status_code == 422, bad
        assert ina.get(f"{BASE}/backlinks", params={"kind": "team", "id": bad}).status_code == 422
    assert ina.get(f"{BASE}/refs/search", params={"kind": "ticket", "q": "T-²"}).status_code == 200
    assert (
        ina.post(
            f"{BASE}/live-bausteine/daten", json={"kind": "zustaendigkeiten", "subject": "13"}
        ).status_code
        == 422
    )

    software = ina.post("/api/software", json={"name": "Zeiterfassung Plus"}).json()
    subject = next(
        item["id"]
        for item in ina.get(ZK).json()["items"]
        if item["link"] == f"/bestand/software/{software['id']}"
    )
    page = page_with(ina, space, "Nur Baustein", {"type": "text", "text": "x"})
    body = {
        "type": "doc",
        "content": [
            {"type": "liveBlock", "attrs": {"kind": "zustaendigkeiten", "subject": subject}}
        ],
    }
    ina.put(
        f"{BASE}/pages/{page['id']}",
        json={"title": "Nur Baustein", "content": body, "revision": page["revision"]},
    )
    lea = client_for("Lea Leser", ["Doku.Nutzer"])
    params = {"kind": "software", "id": str(software["id"])}
    assert lea.get(f"{BASE}/backlinks", params=params).json() == []
    assert [p["id"] for p in ina.get(f"{BASE}/backlinks", params=params).json()] == [page["id"]]
    db.execute(delete(Software))
    db.commit()
