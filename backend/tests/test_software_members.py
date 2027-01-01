"""Software: Entra-Gruppen, Nutzerlisten, Abgleich, Kosten je Abteilung, Export."""

from collections.abc import Collection, Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import timedelta
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_budget import HEADERS
from tests.test_m365_api import client_for
from tests.test_software import BASE, contract, create, manager, reader
from werkbank.config import Settings
from werkbank.core.bulk_jobs import BULK_JOB, bulk_job
from werkbank.core.models import Job
from werkbank.core.sessions import now_utc
from werkbank.db import get_sessionmaker
from werkbank.modules.budget.models import BudgetContact, BudgetContract, BudgetPartner
from werkbank.modules.inventory.models import InventoryDepartment, InventoryPosition
from werkbank.modules.licensing.entra import (
    DirectoryError,
    GroupHit,
    GroupInfo,
    Member,
    SkuPlans,
    get_directory,
)
from werkbank.modules.licensing.models import LicPackage
from werkbank.modules.software.models import Software, SoftwareUser
from werkbank.modules.software.sync import DELETED_KEEP, refresh

GROUP = "11111111-1111-1111-1111-11111111aaaa"
SSO = "22222222-2222-2222-2222-22222222aaaa"
INA = "44444444-4444-4444-4444-4444444444a1"
TOM = "44444444-4444-4444-4444-4444444444a2"
EVA = "44444444-4444-4444-4444-4444444444a3"


class FakeDirectory:
    def __init__(self) -> None:
        self.broken = False
        self.groups = {
            GROUP: GroupInfo(GROUP, "SW-Zeit-Lizenz"),
            SSO: GroupInfo(SSO, "SW-Zeit-SSO"),
        }
        self.member_lists: dict[str, list[Member]] = {
            GROUP: [
                Member(INA, "Ina Beispiel", "ina@example.com", "Ina", "Beispiel", True),
                Member(EVA, "Eva Probe", "eva@example.com", "Eva", "Probe", True),
            ]
        }
        self.accounts = [
            Member(INA, "Ina Beispiel", "ina@example.com", "Ina", "Beispiel", True),
            Member(TOM, "Tom Test", "tom@example.com", "Tom", "Test", False),
            Member(EVA, "Eva Probe", "eva@example.com", "Eva", "Probe", True),
        ]
        self.guests: list[Member] = []

    def _check(self) -> None:
        if self.broken:
            raise DirectoryError("Testfehler")

    def search_groups(self, query: str) -> list[GroupHit]:
        self._check()
        return [
            GroupHit(g.oid, g.name) for g in self.groups.values() if query.lower() in g.name.lower()
        ]

    def group(self, oid: str) -> GroupInfo | None:
        self._check()
        return self.groups.get(oid)

    def members(self, oid: str) -> list[Member]:
        self._check()
        return self.member_lists.get(oid, [])

    def users(self) -> list[Member]:
        self._check()
        return self.accounts

    def lookup(self, oids: Collection[str]) -> list[Member]:
        self._check()
        return [row for row in self.guests if row.oid in oids]

    def sku_plans(self) -> dict[str, SkuPlans]:
        return {}


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        db_session.execute(delete(Software))
        db_session.execute(delete(BudgetContract))
        db_session.execute(delete(BudgetContact))
        db_session.execute(delete(BudgetPartner))
        db_session.execute(delete(InventoryPosition))
        db_session.execute(
            delete(InventoryDepartment).where(InventoryDepartment.name.like("Test-%"))
        )
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


def with_directory(client: TestClient, directory: FakeDirectory) -> TestClient:
    cast(FastAPI, client.app).dependency_overrides[get_directory] = lambda: directory
    return client


def person(oid: str, name: str) -> dict[str, Any]:
    return {"oid": oid, "name": name, "upn": f"{name.split()[0].lower()}@example.com"}


def setup_software(client: TestClient) -> tuple[int, int]:
    created = create(client)
    sid, qid = created["id"], created["quotas"][0]["id"]
    client.put(
        f"{BASE}/{sid}/quotas/{qid}", json={"name": "Lizenz", "quantity": 4}, headers=HEADERS
    )
    return sid, qid


def decide(client: TestClient, url: str, oid: str, action: str, **extra: Any) -> Response:
    body = {"oid": oid, "action": action, **extra}
    return cast(Response, client.post(f"{url}/decide", json=body, headers=HEADERS))


def by_name(client: TestClient, url: str) -> dict[str, dict[str, Any]]:
    return {p["name"]: p for p in client.get(url).json()["items"]}


def test_groups_users_and_reconcile(db: Session) -> None:
    directory = FakeDirectory()
    client = with_directory(manager(), directory)
    sid, qid = setup_software(client)
    assert [h["name"] for h in client.get(f"{BASE}/choices/groups?q=sw-zeit").json()] == [
        "SW-Zeit-Lizenz",
        "SW-Zeit-SSO",
    ]
    groups = client.post(
        f"{BASE}/{sid}/groups", json={"group_oid": GROUP, "purpose": "lizenz"}, headers=HEADERS
    ).json()
    assert groups[0]["quota_id"] == qid and groups[0]["member_count"] == 2
    client.post(f"{BASE}/{sid}/groups", json={"group_oid": SSO, "purpose": "sso"}, headers=HEADERS)
    duplicate = client.post(f"{BASE}/{sid}/groups", json={"group_oid": GROUP}, headers=HEADERS)
    assert duplicate.status_code == 409

    url = f"{BASE}/{sid}/quotas/{qid}/persons"
    both = {"people": [person(INA, "Ina Beispiel"), person(TOM, "Tom Test")]}
    added = client.post(url, json=both, headers=HEADERS)
    assert added.status_code == 201 and added.json()["affected"] == 2
    assert client.post(url, json=both, headers=HEADERS).status_code == 409

    # Abgleich: Tom fehlt in der Gruppe und ist deaktiviert, Eva ist nur in der Gruppe
    client.post(f"{BASE}/{sid}/sync", headers=HEADERS)
    data = client.get(url).json()
    assert data["compare"] == "abgeglichen" and data["groups"] == ["SW-Zeit-Lizenz"]
    people = {p["name"]: p for p in data["items"]}
    assert list(people) == ["Eva Probe", "Ina Beispiel", "Tom Test"]
    assert {n: (p["in_list"], p["in_group"], p["status"]) for n, p in people.items()} == {
        "Eva Probe": (False, True, "offen"),
        "Ina Beispiel": (True, True, "passt"),
        "Tom Test": (True, False, "offen"),
    }
    assert sorted(i["kind"] for i in people["Tom Test"]["issues"]) == ["deaktiviert", "nur_liste"]
    assert [a["key"] for a in people["Eva Probe"]["actions"]] == ["in_liste", "bewusst"]
    assert [a["key"] for a in people["Ina Beispiel"]["actions"]] == ["aus_liste"]
    # Eine Person zählt einmal, auch mit zwei Abweichungen; nur in der Gruppe ist nicht vergeben
    listed = client.get(BASE).json()[0]
    assert listed["mismatches"] == 2 and listed["assigned"] == 2

    assert decide(client, url, EVA, "in_liste").status_code == 200
    assert decide(client, url, EVA, "in_liste").status_code == 409
    assert decide(client, url, TOM, "bewusst").status_code == 422
    assert decide(client, url, TOM, "bewusst", reason="Vertretung").status_code == 200
    tom = by_name(client, url)["Tom Test"]
    assert tom["status"] == "bewusst" and tom["reason"] == "Vertretung"
    assert [a["key"] for a in tom["actions"]] == ["wieder_oeffnen"]
    assert decide(client, url, TOM, "aus_liste").status_code == 409
    assert client.get(BASE).json()[0]["mismatches"] == 0
    assert decide(client, url, TOM, "wieder_oeffnen").status_code == 200
    assert decide(client, url, TOM, "aus_liste").status_code == 200
    assert "Tom Test" not in by_name(client, url)
    assert decide(client, url, TOM, "aus_liste").status_code == 404

    changed = client.put(
        f"{url}/{INA}", json={"since": "2026-02-01", "note": "Schulung"}, headers=HEADERS
    )
    assert changed.status_code == 200
    ina = by_name(client, url)["Ina Beispiel"]
    assert (ina["since"], ina["note"]) == ("2026-02-01", "Schulung")
    assert client.put(f"{url}/{TOM}", json={"note": "x"}, headers=HEADERS).status_code == 404


def test_reader_sees_but_changes_nothing(db: Session) -> None:
    directory = FakeDirectory()
    sid, qid = setup_software(with_directory(manager(), directory))
    url = f"{BASE}/{sid}/quotas/{qid}/persons"
    viewer = with_directory(reader(), directory)
    assert viewer.get(url).status_code == 200
    assert viewer.post(f"{url}/export", json={}, headers=HEADERS).status_code == 200
    bulk = {"oids": [INA], "action": "aus_liste"}
    for path, body in (
        ("", {"people": [person(EVA, "Eva")]}),
        ("/decide", {"oid": EVA, "action": "in_liste"}),
        ("/bulk/preview", bulk),
        ("/bulk/apply", bulk),
    ):
        assert viewer.post(url + path, json=body, headers=HEADERS).status_code == 403
    assert viewer.put(f"{url}/{INA}", json={}, headers=HEADERS).status_code == 403
    nobody = client_for(["Bestand.Reader"], "00000000-0000-0000-0000-0000000000a9")
    assert nobody.get(url).status_code == 403
    assert nobody.post(f"{url}/export", json={}, headers=HEADERS).status_code == 403


def test_unreadable_group_reports_no_missing_people(db: Session) -> None:
    directory = FakeDirectory()
    client = with_directory(manager(), directory)
    sid, qid = setup_software(client)
    url = f"{BASE}/{sid}/quotas/{qid}/persons"
    client.post(url, json={"people": [person(TOM, "Tom Test")]}, headers=HEADERS)
    assert client.get(url).json()["compare"] == "keine_gruppe"
    client.post(f"{BASE}/{sid}/groups", json={"group_oid": GROUP}, headers=HEADERS)
    assert by_name(client, url)["Tom Test"]["status"] == "offen"
    directory.broken = True
    refresh(db, directory, [sid])
    db.commit()
    data = client.get(url).json()
    assert data["compare"] == "fehler" and data["failed_groups"] == ["SW-Zeit-Lizenz"]
    assert [(p["name"], p["status"], p["in_group"]) for p in data["items"]] == [
        ("Tom Test", "ungeprueft", None)
    ]


def two_quotas(client: TestClient) -> tuple[str, str, int]:
    sid = create(client, name="Paket", is_package=True)["id"]
    for name, quantity in (("Alle Apps", 5), ("Einzel", 1)):
        client.post(
            f"{BASE}/{sid}/quotas", json={"name": name, "quantity": quantity}, headers=HEADERS
        )
    quotas = client.get(f"{BASE}/{sid}").json()["quotas"]
    first, second = (f"{BASE}/{sid}/quotas/{q['id']}/persons" for q in quotas)
    client.post(
        f"{BASE}/{sid}/groups",
        json={"group_oid": GROUP, "quota_id": quotas[0]["id"]},
        headers=HEADERS,
    )
    return first, second, quotas[1]["id"]


def test_bulk_preview_and_apply(db: Session) -> None:
    client = with_directory(manager(), FakeDirectory())
    first, second, target = two_quotas(client)
    client.post(
        first,
        json={
            "people": [person(INA, "Ina Beispiel"), person(TOM, "Tom Test")],
            "since": "2026-01-05",
            "note": "Schulung",
        },
        headers=HEADERS,
    )

    def bulk(step: str, oids: list[str], action: str, **extra: Any) -> dict[str, Any]:
        response = client.post(
            f"{first}/bulk/{step}", json={"oids": oids, "action": action, **extra}, headers=HEADERS
        )
        assert response.status_code == 200, response.text
        return cast(dict[str, Any], response.json())

    everyone = [INA, TOM, EVA]
    preview = bulk("preview", everyone, "in_liste")
    assert [(g["kind"], g["count"]) for g in preview["groups"]] == [("aendern", 1), ("gleich", 2)]
    assert preview["note"] == "Danach sind in „Alle Apps“ 3 von 5 vergeben."
    assert preview["warning"] == ""

    # Verschieben: Eva steht nicht in der Liste, das Ziel hat nur eine Lizenz
    preview = bulk("preview", everyone, "verschieben", target_quota_id=target)
    assert preview["affected"] == 2
    assert preview["groups"][1]["reason"] == "steht nicht in der Liste"
    assert "2 von 1" in preview["note"] and "Noch in der Gruppe: 1." in preview["note"]
    assert preview["warning"] == "Das sind 1 mehr, als das Kontingent hat."
    # Die Vorschau ändert nichts
    assert client.get(second).json()["items"] == []

    result = bulk("apply", everyone, "verschieben", target_quota_id=target)
    assert (result["affected"], result["skipped"]) == (2, 1)
    moved = by_name(client, second)
    assert {(p["since"], p["note"]) for p in moved.values()} == {("2026-01-05", "Schulung")}
    left = by_name(client, first)
    assert {n: p["in_list"] for n, p in left.items()} == {"Eva Probe": False, "Ina Beispiel": False}

    bulk("apply", [EVA, INA], "bewusst", reason="Testkonten")
    assert {p["status"] for p in by_name(client, first).values()} == {"bewusst"}
    preview = bulk("preview", [EVA, INA], "in_liste")
    assert preview["affected"] == 0
    assert preview["groups"][1]["reason"] == "bewusst so gelassen, erst wieder öffnen"
    bulk("apply", [EVA, INA], "wieder_oeffnen")
    assert {p["status"] for p in by_name(client, first).values()} == {"offen"}
    # Wer im Ziel schon steht, wird nicht doppelt eingetragen
    bulk("apply", [INA], "in_liste")
    preview = bulk("preview", [INA], "verschieben", target_quota_id=target)
    assert preview["groups"][1]["reason"] == "steht schon in „Einzel“"


def test_bulk_stays_within_the_software(db: Session) -> None:
    client = with_directory(manager(), FakeDirectory())
    first, _, _ = two_quotas(client)
    client.post(first, json={"people": [person(INA, "Ina Beispiel")]}, headers=HEADERS)
    other, other_quota = setup_software(client)
    move = {"oids": [INA], "action": "verschieben", "target_quota_id": other_quota}
    assert client.post(f"{first}/bulk/apply", json=move, headers=HEADERS).status_code == 422
    assert client.post(f"{first}/bulk/preview", json=move, headers=HEADERS).status_code == 422
    # Ein Kontingent über die Adresse einer anderen Software gibt es nicht
    wrong = f"{BASE}/{other}/quotas/{first.split('/')[-2]}/persons"
    assert client.get(wrong).status_code == 404
    gone = {"oids": [INA], "action": "aus_liste"}
    assert client.post(f"{wrong}/bulk/apply", json=gone, headers=HEADERS).status_code == 404
    assert client.post(f"{wrong}/export", json={}, headers=HEADERS).status_code == 404
    assert "Ina Beispiel" in by_name(client, first)


def test_input_limits(db: Session) -> None:
    client = with_directory(manager(), FakeDirectory())
    first, _, _ = two_quotas(client)

    def add(**values: Any) -> int:
        people = [{"oid": INA, "name": "Ina Beispiel", **values.pop("person", {})}]
        body = {"people": people, **values}
        response: Response = client.post(first, json=body, headers=HEADERS)
        return response.status_code

    # länger als die Spalte: abgelehnt statt Fehler der Datenbank
    assert add(person={"oid": "test:" + "a" * 32}) == 422
    for name in ("   ", "a\u0085b", "a\u202eb", "a\u2028b", "a\u2066b"):
        assert add(person={"name": name}) == 422, repr(name)
    assert add(since="0001-01-01") == 422
    assert add(note="a\u202eb") == 422
    assert add(since="1990-01-01") == 201

    big = {"oids": [INA], "target_quota_id": 2_147_483_648}
    for action in ("verschieben", "aus_liste"):
        for step in ("preview", "apply"):
            response = client.post(
                f"{first}/bulk/{step}", json={**big, "action": action}, headers=HEADERS
            )
            assert response.status_code == 422
    one = {"oid": INA, "action": "aus_liste", "target_quota_id": 2_147_483_648}
    assert client.post(f"{first}/decide", json=one, headers=HEADERS).status_code == 422
    assert "Ina Beispiel" in by_name(client, first)


def test_bulk_from_500_runs_in_the_background(db: Session) -> None:
    client = with_directory(manager(), FakeDirectory())
    sid, qid = setup_software(client)
    url = f"{BASE}/{sid}/quotas/{qid}/persons"
    oids = [f"55555555-5555-5555-5555-{number:012d}" for number in range(500)]
    db.add_all(SoftwareUser(quota_id=qid, oid=oid, name=f"Person {oid[-3:]}") for oid in oids)
    db.commit()
    body = {"oids": oids, "action": "aus_liste"}
    result = client.post(f"{url}/bulk/apply", json=body, headers=HEADERS).json()
    assert result["queued"] and result["affected"] == 500
    db.expire_all()
    job = db.scalars(select(Job).where(Job.type == BULK_JOB).order_by(Job.id.desc())).first()
    assert job is not None
    bulk_job(db, Settings(), job.payload or {})
    assert client.get(url).json()["items"] == []
    db.delete(job)
    db.commit()


def test_package_group_needs_quota(db: Session) -> None:
    client = with_directory(manager(), FakeDirectory())
    sid = create(client, name="Paket", is_package=True)["id"]
    client.post(f"{BASE}/{sid}/quotas", json={"name": "A"}, headers=HEADERS)
    client.post(f"{BASE}/{sid}/quotas", json={"name": "B"}, headers=HEADERS)
    response = client.post(f"{BASE}/{sid}/groups", json={"group_oid": GROUP}, headers=HEADERS)
    assert response.status_code == 422


def test_deleted_accounts_fall_out_after_30_days(db: Session) -> None:
    directory = FakeDirectory()
    client = with_directory(manager(), directory)
    sid, qid = setup_software(client)
    client.post(
        f"{BASE}/{sid}/quotas/{qid}/persons",
        json={"people": [person(TOM, "Tom Test")]},
        headers=HEADERS,
    )
    directory.accounts = [a for a in directory.accounts if a.oid != TOM]
    refresh(db, directory, [sid])
    db.commit()
    entry = db.scalar(select(SoftwareUser).where(SoftwareUser.oid == TOM))
    assert entry is not None and entry.entra_state == "geloescht"
    entry.missing_since = now_utc() - DELETED_KEEP - timedelta(minutes=1)
    db.commit()
    refresh(db, directory, [sid])
    db.commit()
    assert db.scalar(select(SoftwareUser).where(SoftwareUser.oid == TOM)) is None


def test_guests_stay_and_are_to_be_clarified(db: Session) -> None:
    """Vom Mitglied zum Gast: nicht gelöscht, sondern unter „Zu klären“."""
    directory = FakeDirectory()
    client = with_directory(manager(), directory)
    sid, qid = setup_software(client)
    persons = f"{BASE}/{sid}/quotas/{qid}/persons"
    client.post(persons, json={"people": [person(INA, "Ina Beispiel")]}, headers=HEADERS)
    ina = next(row for row in directory.accounts if row.oid == INA)
    directory.accounts = [row for row in directory.accounts if row.oid != INA]
    directory.guests = [replace(ina, guest=True)]
    entry = db.scalar(select(SoftwareUser).where(SoftwareUser.oid == INA))
    assert entry is not None
    # Die alte Fassung hielt das Konto für gelöscht, die Frist ist fast um
    entry.entra_state, entry.missing_since = "geloescht", now_utc() - DELETED_KEEP
    db.commit()
    refresh(db, directory, [sid])
    db.commit()
    shown = by_name(client, persons)["Ina Beispiel"]
    assert (shown["entra_state"], shown["status"]) == ("gast", "offen")
    assert [issue["label"] for issue in shown["issues"]] == ["Konto ist Gast"]
    assert decide(client, persons, INA, "bewusst", reason="Beratung").status_code == 200
    assert by_name(client, persons)["Ina Beispiel"]["status"] == "bewusst"
    db.refresh(entry)
    assert entry.missing_since is None

    # Wieder Mitglied und später erneut Gast: Die alte Entscheidung gilt nicht mehr
    guests, directory.guests = directory.guests, [ina]
    refresh(db, directory, [sid])
    directory.guests = guests
    refresh(db, directory, [sid])
    db.commit()
    assert by_name(client, persons)["Ina Beispiel"]["status"] == "offen"

    # Deaktiviert geht vor, danach wirklich gelöscht
    directory.guests = [replace(ina, guest=True, enabled=False)]
    refresh(db, directory, [sid])
    assert entry.entra_state == "deaktiviert"
    directory.guests = []
    refresh(db, directory, [sid])
    assert entry.entra_state == "geloescht" and entry.missing_since is not None


def test_refreshes_at_the_same_time(db: Session) -> None:
    """Knopf und stündlicher Abgleich zugleich: kein Fehler, jedes Mitglied einmal."""
    directory = FakeDirectory()
    client = with_directory(manager(), directory)
    sid, qid = setup_software(client)
    client.post(f"{BASE}/{sid}/groups", json={"group_oid": GROUP}, headers=HEADERS)
    persons = f"{BASE}/{sid}/quotas/{qid}/persons"

    def run(_: int) -> None:
        with get_sessionmaker()() as own:
            refresh(own, directory, [sid])
            own.commit()

    def click(_: int) -> int:
        body = {"people": [person(TOM, "Tom Test")]}
        return int(client.post(persons, json=body, headers=HEADERS).status_code)

    with ThreadPoolExecutor(6) as pool:
        runs = [pool.submit(run, index) for index in range(9)]
        clicks = [pool.submit(click, index) for index in range(3)]
        assert [entry.result() for entry in runs] == [None] * 9
        assert max(entry.result() for entry in clicks) < 500
    assert set(by_name(client, persons)) == {"Eva Probe", "Ina Beispiel", "Tom Test"}


def test_someone_added_during_the_refresh_is_not_deleted(db: Session) -> None:
    """Wer erst nach der Frage an Entra dazukommt, folgt beim nächsten Abgleich."""
    directory = FakeDirectory()
    client = with_directory(manager(), directory)
    sid, qid = setup_software(client)
    persons = f"{BASE}/{sid}/quotas/{qid}/persons"
    client.post(persons, json={"people": [person(INA, "Ina Beispiel")]}, headers=HEADERS)
    late = "44444444-4444-4444-4444-4444444444b9"

    class Slow(FakeDirectory):
        def users(self) -> list[Member]:
            body = {"people": [person(late, "Neu Dabei")]}
            assert client.post(persons, json=body, headers=HEADERS).status_code < 300
            return super().users()

    refresh(db, Slow(), [sid])
    db.commit()
    assert by_name(client, persons)["Neu Dabei"]["entra_state"] == "aktiv"


def test_empty_account_list_changes_nothing(db: Session) -> None:
    directory = FakeDirectory()
    client = with_directory(manager(), directory)
    sid, qid = setup_software(client)
    client.post(
        f"{BASE}/{sid}/quotas/{qid}/persons",
        json={"people": [person(INA, "Ina Beispiel")]},
        headers=HEADERS,
    )
    directory.accounts = []
    refresh(db, directory, [sid])
    db.commit()
    entry = db.scalar(select(SoftwareUser).where(SoftwareUser.oid == INA))
    assert entry is not None and entry.entra_state == "aktiv"


def test_sync_without_entra_is_503(db: Session) -> None:
    directory = FakeDirectory()
    directory.broken = True
    client = with_directory(manager(), directory)
    sid, _ = setup_software(client)
    assert client.post(f"{BASE}/{sid}/sync", headers=HEADERS).status_code == 503


def test_costs_per_department(db: Session) -> None:
    row = contract(db, quantity_net=48_000)
    department = InventoryDepartment(name="Test-Technik")
    db.add(department)
    db.flush()
    db.add(
        InventoryPosition(
            number="ST-T1", name="Technik", department_id=department.id, person_oid=INA
        )
    )
    db.commit()
    client = with_directory(manager(), FakeDirectory())
    sid, qid = setup_software(client)
    client.put(
        f"{BASE}/{sid}/budget", json={"link": "vertrag", "contract_id": row.id}, headers=HEADERS
    )
    for oid, name in ((INA, "Ina Beispiel"), (TOM, "Tom Test")):
        client.post(
            f"{BASE}/{sid}/quotas/{qid}/persons",
            json={"people": [person(oid, name)]},
            headers=HEADERS,
        )
    data = client.get(f"{BASE}/{sid}/costs").json()
    # 480 € im Jahr für 4 Lizenzen: 120 € je Lizenz
    assert data["quotas"][0]["price_cents"] == 12_000
    assert [(r["department"], r["counts"], r["cents"]) for r in data["rows"]] == [
        ("Test-Technik", [1], 12_000),
        ("ohne Stelle", [1], 12_000),
    ]
    # Farbe und Kürzel nur bei einer echten Abteilung
    assert [r["department_ref"] and r["department_ref"]["name"] for r in data["rows"]] == [
        "Test-Technik",
        None,
    ]
    people = client.get(f"{BASE}/{sid}/quotas/{qid}/persons").json()["items"]
    assert {(p["department_ref"] or {}).get("name") for p in people} == {"Test-Technik", None}
    assert data["free"]["counts"] == [2]
    assert data["total_cents"] == 48_000
    export = client.post(f"{BASE}/{sid}/costs/export", headers=HEADERS)
    assert export.status_code == 200
    assert export.headers["content-type"].startswith("application/vnd.openxml")


def test_list_export(db: Session) -> None:
    client = manager()
    create(client)
    response = client.post(f"{BASE}/export", json={}, headers=HEADERS)
    assert response.status_code == 200
    assert response.content[:2] == b"PK"
    nobody = client_for(["Bestand.Reader"], "00000000-0000-0000-0000-0000000000a9")
    assert nobody.post(f"{BASE}/export", json={}, headers=HEADERS).status_code == 403


@pytest.mark.db
def test_license_group_led_in_two_places_is_named(db: Session) -> None:
    directory = FakeDirectory()
    both = with_directory(
        client_for(["Software.Manager", "Lizenzen.Verwaltung"], "sw-doppelt"), directory
    )
    sid, _ = setup_software(both)
    pack = LicPackage(name="E3 doppelt", kind="basis", group_oid=GROUP, group_name="SW-Zeit-Lizenz")
    db.add(pack)
    db.commit()
    try:
        hits = both.get(f"{BASE}/choices/groups", params={"q": "SW"}).json()
        named = {hit["oid"]: hit["m365_package"] for hit in hits}
        assert named.pop(GROUP) == "E3 doppelt" and set(named.values()) <= {None}
        # Warnen, nicht verbieten
        added = both.post(f"{BASE}/{sid}/groups", json={"group_oid": GROUP}, headers=HEADERS)
        assert added.status_code == 201 and added.json()[0]["m365_package"] == "E3 doppelt"
        # Ohne Leserecht in der Lizenzverwaltung: dass, aber nicht welches Paket
        only = with_directory(manager(), directory)
        assert only.get(f"{BASE}/{sid}/groups").json()[0]["m365_package"] == ""
        # Andere Richtung
        found = both.get("/api/licensing/groups", params={"q": "SW"}).json()
        names = {hit["oid"]: hit["software"] for hit in found}
        assert len(names[GROUP]) == 1 and names[GROUP][0]
        licence = with_directory(client_for(["Lizenzen.Verwaltung"], "lz-doppelt"), directory)
        hidden = licence.get("/api/licensing/groups", params={"q": "SW"}).json()
        assert {hit["oid"]: hit["software"] for hit in hidden}[GROUP] == [""]
        # Nur Lizenzgruppen zählen, eine Anmeldegruppe ist kein Widerspruch
        gid = added.json()[0]["id"]
        sso = both.put(f"{BASE}/{sid}/groups/{gid}", json={"purpose": "sso"}, headers=HEADERS)
        assert sso.json()[0]["m365_package"] is None
        found = both.get("/api/licensing/groups", params={"q": "SW"}).json()
        assert {hit["oid"]: hit["software"] for hit in found}[GROUP] == []
    finally:
        db.rollback()
        db.execute(delete(LicPackage).where(LicPackage.group_oid == GROUP))
        db.commit()
