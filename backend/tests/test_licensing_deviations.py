"""Lizenzverwaltung: Abweichungen mit Zusammenhang, Korrekturen am Plan, „bewusst so lassen“."""

import io
import zipfile
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_licensing import (
    BASE,
    GROUP_FULL,
    GROUP_LIMITED,
    HEADERS,
    MAX,
    PERSON,
    SKU_F3,
    FakeDirectory,
    dept,
    post,
)
from tests.test_licensing import db as licensing_db  # noqa: F401
from tests.test_licensing import manager as licensing_manager  # noqa: F401
from tests.test_m365_api import client_for
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.person_change import lock_changes
from werkbank.modules.licensing.entra import GroupInfo, Member
from werkbank.modules.licensing.models import (
    LicDeviationSeen,
    LicPackage,
    LicPosition,
    LicPositionEvent,
)

INA = Member(PERSON, "Ina Beispiel", "ina@example.com", "Ina", "Beispiel", True)


@pytest.fixture
def db(licensing_db: Session) -> Iterator[Session]:  # noqa: F811
    yield licensing_db


@pytest.fixture
def manager(
    licensing_manager: tuple[TestClient, FakeDirectory],  # noqa: F811
) -> tuple[TestClient, FakeDirectory]:
    return licensing_manager


def _entries(client: TestClient) -> dict[str, dict[str, Any]]:
    data = client.get(f"{BASE}/deviations").json()
    return {entry["kind"]: entry for entry in data["entries"]}


@pytest.mark.db
def test_context_fix_and_accept(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    client, directory = manager
    directory.member_lists = {GROUP_FULL: [], GROUP_LIMITED: [INA]}
    full = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    limited = post(client, "/packages", {"name": "E3 limited", "group_oid": GROUP_LIMITED})
    ina = {"oid": PERSON, "name": "Ina Beispiel", "upn": "ina@example.com"}
    stelle = post(
        client,
        "/positions",
        {"title": "Sachbearbeitung", "person": ina, "package_ids": [full["id"]]},
    )
    post(client, "/positions", {"title": "Frei", "package_ids": [full["id"]]})
    assert client.post(f"{BASE}/packages/refresh", headers=HEADERS).status_code == 200

    entries = _entries(client)
    other = entries["anderes_paket"]
    # Zusammenhang: geplant gegen Entra, Stelle, Person, Korrektur
    assert [group["package_name"] for group in other["planned"]] == ["E3 full"]
    assert [group["group_oid"] for group in other["in_entra"]] == [GROUP_LIMITED]
    assert other["person_oid"] == PERSON and other["person_upn"] == "ina@example.com"
    assert other["position"] == {
        "id": stelle["id"],
        "number": stelle["number"],
        "title": "Sachbearbeitung",
        "department": "",
        "department_ref": None,
    }
    assert other["fixes"] == [
        {"action": "paket_tauschen", "label": "Plan an Entra anpassen", "after": "E3 limited"}
    ]
    # Eine freie Stelle mit Paket ist vorgehalten, keine Abweichung
    assert "frei_mit_lizenz" not in entries
    assert (
        next(row for row in client.get(f"{BASE}/packages").json() if row["id"] == full["id"])[
            "planned"
        ]
        == 2
    )

    # Falsche Korrektur und unbekannte Abweichung
    wrong = client.post(
        f"{BASE}/deviations/fix",
        json={"key": other["key"], "action": "paket_entfernen", "after": "keine Lizenz"},
        headers=HEADERS,
    )
    assert wrong.status_code == 422
    gone = client.post(
        f"{BASE}/deviations/fix",
        json={"key": "gibt:es:nicht", "action": "paket_entfernen", "after": ""},
        headers=HEADERS,
    )
    assert gone.status_code == 404

    # Angekündigt war etwas anderes: nichts ändern, neu laden lassen
    stale = client.post(
        f"{BASE}/deviations/fix",
        json={"key": other["key"], "action": "paket_tauschen", "after": "F3"},
        headers=HEADERS,
    )
    assert stale.status_code == 409
    fixed = client.post(
        f"{BASE}/deviations/fix",
        json={"key": other["key"], "action": "paket_tauschen", "after": "E3 limited"},
        headers=HEADERS,
    )
    assert fixed.status_code == 200, fixed.text
    db.expire_all()
    row = db.get(LicPosition, stelle["id"])
    assert row is not None and row.package_ids == [limited["id"]]
    events = db.scalars(
        select(LicPositionEvent.text).where(LicPositionEvent.position_id == stelle["id"])
    ).all()
    assert "Lizenz geplant (Abgleich): E3 full → E3 limited" in events
    assert "anderes_paket" not in _entries(client)

    max_ = post(
        client,
        "/positions",
        {
            "title": "Lager",
            "person": {"oid": MAX, "name": "Max Muster"},
            "package_ids": [full["id"]],
        },
    )
    # Bewusst so lassen: aus Übersicht und Liste „offen“ raus, bis sich etwas ändert
    key = _entries(client)["nicht_in_gruppe"]["key"]
    detail = _entries(client)["nicht_in_gruppe"]["detail"]
    for body, code in (
        ({"key": key, "detail": detail, "reason": " "}, 422),
        # Nur der Stand, den die Person gesehen hat
        ({"key": key, "detail": "früherer Stand", "reason": "ok"}, 409),
    ):
        response = client.post(f"{BASE}/deviations/accept", json=body, headers=HEADERS)
        assert response.status_code == code
    kept = client.post(
        f"{BASE}/deviations/accept",
        json={"key": key, "detail": detail, "reason": "Kommt nächste Woche"},
        headers=HEADERS,
    ).json()
    assert kept["accepted"] and kept["accepted_reason"] == "Kommt nächste Woche"
    listed = _entries(client)["nicht_in_gruppe"]
    assert listed["accepted"] is True
    positions = {item["id"]: item for item in client.get(f"{BASE}/positions").json()}
    assert positions[max_["id"]]["deviations"] == []
    # Einzelheiten ändern sich (anderes Paket geplant): wieder offen
    seen = db.get(LicDeviationSeen, key)
    assert seen is not None
    seen.accepted_detail = "früherer Stand"
    db.commit()
    assert _entries(client)["nicht_in_gruppe"]["accepted"] is False
    # Zurücknehmen
    client.post(
        f"{BASE}/deviations/accept",
        json={"key": key, "detail": detail, "reason": "Kommt nächste Woche"},
        headers=HEADERS,
    )
    reopened = client.post(f"{BASE}/deviations/reopen", json={"key": key}, headers=HEADERS).json()
    assert reopened["accepted"] is False
    # Paket aus dem Plan nehmen
    client.post(
        f"{BASE}/deviations/fix",
        json={"key": key, "action": "paket_entfernen", "after": "keine Lizenz"},
        headers=HEADERS,
    )
    db.expire_all()
    cleared = db.get(LicPosition, max_["id"])
    assert cleared is not None and cleared.package_ids == []


@pytest.mark.db
def test_leave_quota_and_places(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    client, directory = manager
    directory.member_lists = {GROUP_FULL: []}
    full = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    quota = post(
        client,
        "/quotas",
        {
            "department_id": dept(db, "K"),
            "name": "Aushilfen",
            "package_id": full["id"],
            "amount": 2,
        },
    )
    ina = {"oid": PERSON, "name": "Ina Beispiel", "upn": "ina@example.com"}
    post(client, f"/quotas/{quota['id']}/members", ina)
    stelle = post(client, "/positions", {"title": "Technik", "person": ina})
    # Beim Zuordnen: Wo steht die Person schon?
    places = client.get(f"{BASE}/people/{PERSON}/places").json()
    assert places == {
        "positions": [{"id": stelle["id"], "name": f"{stelle['number']} Technik"}],
        "quotas": [{"id": quota["id"], "name": "Aushilfen"}],
    }
    assert client.get(f"{BASE}/people/{MAX}/places").json() == {"positions": [], "quotas": []}
    assert (
        client_for(["Lizenzen.Leser"], "lic-leser")
        .get(f"{BASE}/people/{PERSON}/places")
        .status_code
        == 403
    )

    entries = _entries(client)
    for kind in ("nicht_in_gruppe", "doppelte_stelle"):
        assert entries[kind]["fixes"] == [
            {
                "action": "aus_kontingent",
                "label": "Person aus dem Kontingent nehmen",
                "after": "nicht mehr in „Aushilfen“",
            }
        ]
    body = {
        "key": entries["nicht_in_gruppe"]["key"],
        "action": "aus_kontingent",
        "after": "nicht mehr in „Aushilfen“",
        "quota_id": quota["id"],
    }
    assert client.post(f"{BASE}/deviations/fix", json=body, headers=HEADERS).status_code == 200
    assert client.get(f"{BASE}/quotas").json()[0]["members"] == []
    assert _entries(client) == {}
    assert client.post(f"{BASE}/deviations/fix", json=body, headers=HEADERS).status_code == 404


@pytest.mark.db
def test_leave_quota_only_hits_the_shown_one(
    manager: tuple[TestClient, FakeDirectory], db: Session
) -> None:
    """Ein zweiter Klick auf eine veraltete Liste trifft nicht das nächste Kontingent."""
    client, _ = manager
    ina = {"oid": PERSON, "name": "Ina Beispiel", "upn": "ina@example.com"}
    ids = []
    for department in ("K", "L"):
        # Gleicher Name in zwei Abteilungen: Der Name allein genügt nicht
        quota = post(
            client,
            "/quotas",
            {"department_id": dept(db, department), "name": "Aushilfen", "amount": 2},
        )
        post(client, f"/quotas/{quota['id']}/members", ina)
        ids.append(quota["id"])
    post(client, "/positions", {"title": "Technik", "person": ina})
    entry = _entries(client)["doppelte_stelle"]
    body = {
        "key": entry["key"],
        "action": "aus_kontingent",
        "after": entry["fixes"][0]["after"],
        "quota_id": entry["quota_id"],
    }
    assert client.post(f"{BASE}/deviations/fix", json=body, headers=HEADERS).status_code == 200
    assert client.post(f"{BASE}/deviations/fix", json=body, headers=HEADERS).status_code == 409
    left = {row["id"]: len(row["members"]) for row in client.get(f"{BASE}/quotas").json()}
    assert left == {entry["quota_id"]: 0, (set(ids) - {entry["quota_id"]}).pop(): 1}


@pytest.mark.db
def test_deviation_rights(db: Session) -> None:
    from tests.test_m365_api import client_for

    reader = client_for(["Lizenzen.Leser"], "lz-leser")
    assert reader.get(f"{BASE}/deviations").status_code == 200
    for path, body in (
        ("/deviations/fix", {"key": "x", "action": "plan_leeren"}),
        ("/deviations/accept", {"key": "x", "detail": "", "reason": "y"}),
        ("/deviations/reopen", {"key": "x"}),
        ("/deviations/adopt/preview", {"keys": ["x"]}),
        ("/deviations/adopt", {"items": []}),
    ):
        assert reader.post(f"{BASE}{path}", json=body, headers=HEADERS).status_code == 403


GROUP_VISIO = "77777777-7777-7777-7777-777777777777"


def _member(number: int, name: str, enabled: bool = True) -> Member:
    oid = f"aaaaaaaa-0000-0000-0000-{number:012d}"
    return Member(oid, name, f"p{number}@example.com", name, "Beispiel", enabled)


def _person(member: Member) -> dict[str, str]:
    return {"oid": member.oid, "name": member.name, "upn": member.upn}


def _adopt_setup(
    client: TestClient, directory: FakeDirectory
) -> tuple[dict[str, int], dict[str, int], dict[str, Member]]:
    """Personen mit allen Fällen: tauschen, neu, dazu, schon passend, nicht möglich."""
    people = {
        name: _member(number, name, name != "Dora")
        for number, name in enumerate(["Anna", "Bert", "Cleo", "Dora", "Emil", "Fred"], start=1)
    }
    directory.groups[GROUP_VISIO] = GroupInfo(GROUP_VISIO, "LIC-Visio", {SKU_F3: frozenset()})
    directory.member_lists = {
        GROUP_FULL: [people["Anna"], people["Bert"], people["Dora"], people["Emil"]],
        GROUP_LIMITED: [people["Cleo"], people["Emil"]],
        GROUP_VISIO: [people["Cleo"]],
    }
    packs = {
        name: post(client, "/packages", {"name": name, "group_oid": oid, "kind": kind})["id"]
        for name, oid, kind in (
            ("E3 full", GROUP_FULL, "basis"),
            ("E3 limited", GROUP_LIMITED, "basis"),
            ("Visio", GROUP_VISIO, "zusatz"),
        )
    }
    planned: dict[str, list[str]] = {
        "Anna": ["E3 limited"],
        "Bert": [],
        "Cleo": ["E3 limited"],
        "Dora": [],
        "Emil": ["E3 limited"],
        "Fred": ["E3 full"],
    }
    stellen = {
        name: post(
            client,
            "/positions",
            {
                "title": f"Stelle {name}",
                "person": _person(people[name]),
                "package_ids": [packs[pack] for pack in wanted],
            },
        )["id"]
        for name, wanted in planned.items()
    }
    assert client.post(f"{BASE}/packages/refresh", headers=HEADERS).status_code == 200
    return packs, stellen, people


def _keys(client: TestClient) -> list[str]:
    return [entry["key"] for entry in client.get(f"{BASE}/deviations").json()["entries"]]


def _accept(client: TestClient, key: str) -> None:
    entries = client.get(f"{BASE}/deviations").json()["entries"]
    detail = next(entry["detail"] for entry in entries if entry["key"] == key)
    body = {"key": key, "detail": detail, "reason": "Bleibt vorerst so"}
    done = client.post(f"{BASE}/deviations/accept", json=body, headers=HEADERS)
    assert done.status_code == 200, done.text


def _preview(client: TestClient, keys: list[str], skip: list[int] | None = None) -> dict[str, Any]:
    response = client.post(
        f"{BASE}/deviations/adopt/preview",
        json={"keys": keys, "skip": skip or []},
        headers=HEADERS,
    )
    assert response.status_code == 200, response.text
    result: dict[str, Any] = response.json()
    return result


def _items(preview: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        {
            "position_id": line["position"]["id"],
            "person_oid": line["person_oid"],
            "before_ids": line["before_ids"],
            "after_ids": line["after_ids"],
        }
        for line in preview["lines"]
    ]


@pytest.mark.db
def test_adopt_groups_for_several(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    client, directory = manager
    packs, stellen, _ = _adopt_setup(client, directory)
    keys = _keys(client)
    preview = _preview(client, [*keys, "gibt:es:nicht"])
    assert {line["person_name"]: (line["before"], line["after"]) for line in preview["lines"]} == {
        "Anna": ("E3 limited", "E3 full"),
        "Bert": ("keine Lizenz", "E3 full"),
        "Cleo": ("E3 limited", "E3 limited, Visio"),
    }
    assert preview["gone"] == 1
    blocked = {(row["subject"], row["reason"]) for row in preview["blocked"]}
    assert ("Dora", "Das Konto ist deaktiviert") in blocked
    assert ("Emil", "In Entra in mehreren Basispaketen, geplant sein darf nur eines") in blocked
    assert (
        "Fred",
        "In keiner weiteren Lizenzgruppe, es gibt nichts zu übernehmen",
    ) in blocked
    # Geplante Lizenzen davor und danach; abgewählte Stellen zählen nicht
    changes = {row["name"]: (row["before"], row["after"]) for row in preview["licenses"]}
    assert sorted(changes.values()) == [(0, 1), (4, 5)]
    fewer = _preview(client, keys, skip=[stellen["Bert"], stellen["Cleo"]])
    assert len(fewer["lines"]) == 3 and fewer["licenses"] == []
    # Die Vorschau ändert nichts
    assert _keys(client) == keys

    # Eine Stelle hat sich inzwischen geändert: nur diese überspringen
    items = _items(preview)
    changed = db.get(LicPosition, stellen["Cleo"])
    assert changed is not None
    changed.packages = []
    db.commit()
    done = client.post(f"{BASE}/deviations/adopt", json={"items": items}, headers=HEADERS)
    assert done.status_code == 200, done.text
    assert done.json() == {"affected": 2, "unchanged": 0, "skipped": 1, "queued": False}
    db.expire_all()
    plans = {name: db.get(LicPosition, number) for name, number in stellen.items()}
    after = {name: row.package_ids for name, row in plans.items() if row is not None}
    assert after["Anna"] == [packs["E3 full"]] and after["Bert"] == [packs["E3 full"]]
    assert after["Cleo"] == [] and after["Dora"] == [] and after["Fred"] == [packs["E3 full"]]
    events = db.scalars(
        select(LicPositionEvent.text).where(LicPositionEvent.position_id == stellen["Anna"])
    ).all()
    assert "Lizenz geplant (Abgleich, mehrere Stellen): E3 limited → E3 full" in events
    audit = db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "lizenzen.abweichungen_uebernommen")
        .order_by(AuditLog.id.desc())
    ).first()
    assert audit is not None and audit.details == {
        "stellen": 2,
        "uebersprungen": 1,
        "stellen_ids": sorted([stellen["Anna"], stellen["Bert"]]),
    }
    # Noch einmal: Es gibt nichts mehr zu tun
    again = client.post(f"{BASE}/deviations/adopt", json={"items": items}, headers=HEADERS)
    assert again.json()["affected"] == 0


@pytest.mark.db
def test_adopt_only_what_was_shown(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    """Erfundene oder nicht erlaubte Zusammenstellungen ändern nichts."""
    client, directory = manager
    packs, stellen, people = _adopt_setup(client, directory)
    anna = next(
        item
        for item in _items(_preview(client, _keys(client)))
        if item["position_id"] == stellen["Anna"]
    )
    wrong = [
        {**anna, "after_ids": [packs["Visio"]]},
        {**anna, "person_oid": people["Bert"].oid},
        {**anna, "position_id": 2_147_483_647},
        # Deaktiviertes Konto und zwei Basispakete: in der Vorschau nicht angeboten
        {
            "position_id": stellen["Dora"],
            "person_oid": people["Dora"].oid,
            "before_ids": [],
            "after_ids": [packs["E3 full"]],
        },
        {
            "position_id": stellen["Emil"],
            "person_oid": people["Emil"].oid,
            "before_ids": [packs["E3 limited"]],
            "after_ids": sorted([packs["E3 full"], packs["E3 limited"]]),
        },
    ]
    for item in wrong:
        done = client.post(f"{BASE}/deviations/adopt", json={"items": [item]}, headers=HEADERS)
        assert done.status_code == 200 and done.json()["affected"] == 0, item
    # Bewusst so gelassen: nicht nebenbei mitnehmen
    key = next(key for key in _keys(client) if key.startswith(f"anderes_paket:{stellen['Anna']}:"))
    _accept(client, key)
    assert _preview(client, [key])["blocked"] == [
        {"subject": "Anna", "reason": "Ist bewusst so gelassen"}
    ]
    done = client.post(f"{BASE}/deviations/adopt", json={"items": [anna]}, headers=HEADERS)
    assert done.json()["affected"] == 0
    invalid: tuple[dict[str, Any], ...] = (
        {"items": []},
        {"items": [{**anna, "position_id": 2_147_483_648}]},
    )
    for body in invalid:
        assert (
            client.post(f"{BASE}/deviations/adopt", json=body, headers=HEADERS).status_code == 422
        )


@pytest.mark.db
def test_adopt_keeps_accepted_exceptions(
    manager: tuple[TestClient, FakeDirectory], db: Session
) -> None:
    """Ist an der Stelle etwas anderes bewusst so gelassen, wird ihr Plan nicht mehrfach ersetzt."""
    client, directory = manager
    packs, stellen, _ = _adopt_setup(client, directory)
    row = db.get(LicPosition, stellen["Anna"])
    visio = db.get(LicPackage, packs["Visio"])
    assert row is not None and visio is not None
    row.packages = [*row.packages, visio]
    db.commit()
    keys = [key for key in _keys(client) if f":{stellen['Anna']}:" in key]
    other = next(key for key in keys if key.startswith("anderes_paket:"))
    items = _items(_preview(client, [other]))
    assert len(keys) == 2 and len(items) == 1
    _accept(client, next(key for key in keys if key != other))
    preview = _preview(client, [other])
    assert preview["lines"] == [] and preview["blocked"] == [
        {"subject": "Anna", "reason": "An dieser Stelle ist etwas bewusst so gelassen"}
    ]
    done = client.post(f"{BASE}/deviations/adopt", json={"items": items}, headers=HEADERS)
    assert done.json()["affected"] == 0
    db.expire_all()
    assert packs["Visio"] in row.package_ids
    audit = db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "lizenzen.abweichung_so_gelassen")
        .order_by(AuditLog.id.desc())
    ).first()
    assert audit is not None and audit.details is not None
    assert audit.details["stelle"] == stellen["Anna"]


@pytest.mark.db
def test_fix_waits_for_person_change(
    manager: tuple[TestClient, FakeDirectory], db: Session
) -> None:
    """Wechselt gerade die Person der Stelle, gilt die Korrektur für die alte nicht mehr."""
    client, directory = manager
    packs, stellen, people = _adopt_setup(client, directory)
    entry = next(
        item
        for item in client.get(f"{BASE}/deviations").json()["entries"]
        if item["key"].startswith(f"anderes_paket:{stellen['Anna']}:")
    )
    body = {
        "key": entry["key"],
        "action": entry["fixes"][0]["action"],
        "after": entry["fixes"][0]["after"],
    }
    lock_changes(db)
    row = db.get(LicPosition, stellen["Anna"])
    assert row is not None
    row.person_oid = people["Fred"].oid
    db.flush()
    with ThreadPoolExecutor(1) as pool:
        waiting = pool.submit(
            lambda: client.post(f"{BASE}/deviations/fix", json=body, headers=HEADERS)
        )
        try:
            with pytest.raises(TimeoutError):
                waiting.result(timeout=0.5)
        finally:
            db.commit()
        assert waiting.result(timeout=20).status_code in (404, 409, 422)
    db.expire_all()
    assert row.package_ids == [packs["E3 limited"]]


@pytest.mark.db
def test_adopt_leaves_several_places_alone(
    manager: tuple[TestClient, FakeDirectory], db: Session
) -> None:
    """Wer auf zwei Stellen steht, bekommt das Paket nicht doppelt geplant; einzeln zählt nicht
    als fehlend, was die andere Stelle schon plant."""
    client, directory = manager
    directory.groups[GROUP_VISIO] = GroupInfo(GROUP_VISIO, "LIC-Visio", {SKU_F3: frozenset()})
    directory.member_lists = {GROUP_FULL: [], GROUP_LIMITED: [INA], GROUP_VISIO: [INA]}
    full, limited, visio = (
        post(client, "/packages", {"name": name, "group_oid": oid, "kind": kind})["id"]
        for name, oid, kind in (
            ("E3 full", GROUP_FULL, "basis"),
            ("E3 limited", GROUP_LIMITED, "basis"),
            ("Visio", GROUP_VISIO, "zusatz"),
        )
    )
    for title, ids in (("Technik", [full]), ("Lager", [visio])):
        post(
            client,
            "/positions",
            {"title": title, "person": _person(INA), "package_ids": ids},
        )
    assert client.post(f"{BASE}/packages/refresh", headers=HEADERS).status_code == 200
    assert limited
    entry = _entries(client)["anderes_paket"]
    # „Visio“ plant schon die andere Stelle
    assert entry["fixes"][0]["after"] == "E3 limited"
    preview = _preview(client, _keys(client))
    assert preview["lines"] == []
    assert {row["reason"] for row in preview["blocked"]} == {
        "Steht auf mehreren Stellen oder Kontingenten"
    }


@pytest.mark.db
def test_export(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    client, directory = manager
    _adopt_setup(client, directory)

    def text(body: dict[str, Any], who: TestClient = client) -> str:
        response = who.post(f"{BASE}/deviations/export", json=body, headers=HEADERS)
        assert response.status_code == 200, response.text
        assert response.headers["content-disposition"].endswith('"lizenz-abgleich.xlsx"')
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            return " ".join(
                archive.read(name).decode() for name in archive.namelist() if name.endswith(".xml")
            )

    entries = client.get(f"{BASE}/deviations").json()["entries"]
    anna = next(entry for entry in entries if entry["subject"] == "Anna")
    everything = text({})
    assert "Stelle Anna" in everything and "Stelle Bert" in everything
    assert "Anmeldename" in everything and "p1@example.com" in everything
    chosen = text({"keys": [anna["key"]]})
    assert "Stelle Anna" in chosen and "Stelle Bert" not in chosen
    # Bewusst so gelassene: eigene Liste mit Grund; exportieren darf auch, wer nur liest
    client.post(
        f"{BASE}/deviations/accept",
        json={"key": anna["key"], "detail": anna["detail"], "reason": "Absprache"},
        headers=HEADERS,
    )
    reader = client_for(["Lizenzen.Leser"], "lz-leser")
    assert "Stelle Anna" not in text({}, reader)
    left = text({"accepted": True}, reader)
    assert "Absprache" in left and "Stelle Bert" not in left
    audit = db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "lizenzen.abweichungen_exportiert")
        .order_by(AuditLog.id)
    ).all()
    assert len(audit) == 4 and audit[1].details == {"zeilen": 1}
    # Ohne Rolle für die Lizenzverwaltung nichts
    other = client_for(["Bestand.Reader"], "ohne-recht")
    assert other.post(f"{BASE}/deviations/export", json={}, headers=HEADERS).status_code == 403
