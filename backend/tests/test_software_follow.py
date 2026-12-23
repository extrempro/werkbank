"""Software: Kontingente, die der Gruppe folgen, und der Verlauf der Nutzerliste."""

import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from typing import Any

from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_budget import HEADERS
from tests.test_m365_api import client_for
from tests.test_software import BASE, create, manager, reader
from tests.test_software_members import (
    EVA,
    GROUP,
    INA,
    SSO,
    TOM,
    FakeDirectory,
    by_name,
    db,  # noqa: F401
    decide,
    person,
    setup_software,
    two_quotas,
    with_directory,
)
from werkbank.config import Settings
from werkbank.core.bulk_jobs import bulk_job
from werkbank.core.models import Notification, User
from werkbank.core.sessions import now_utc
from werkbank.modules.licensing.entra import Member
from werkbank.modules.software.follow import HISTORY_KEEP, lock_groups
from werkbank.modules.software.lifecycle_api import clear_job, clear_users
from werkbank.modules.software.models import (
    Software,
    SoftwarePersonChange,
    SoftwareQuota,
    SoftwareUser,
)
from werkbank.modules.software.notifications import software_notifications
from werkbank.modules.software.sync import refresh

TOM_ACTIVE = Member(TOM, "Tom Test", "tom@example.com", "Tom", "Test", True)


def following(directory: FakeDirectory) -> tuple[TestClient, int, str]:
    """Kontingent mit Ina und Eva, das der Gruppe folgt."""
    client = with_directory(manager(), directory)
    sid, qid = setup_software(client)
    client.post(f"{BASE}/{sid}/groups", json={"group_oid": GROUP}, headers=HEADERS)
    quota = f"{BASE}/{sid}/quotas/{qid}"
    lead = client.put(
        f"{quota}/leader", json={"leader": "gruppe", "come": 2, "go": 0}, headers=HEADERS
    )
    assert lead.status_code == 200, lead.text
    return client, sid, quota


def sync(client: TestClient, sid: int) -> None:
    assert client.post(f"{BASE}/{sid}/sync", headers=HEADERS).status_code == 200


def group_events(session: Session) -> list[str]:
    session.expire_all()
    return [
        e.title
        for e in software_notifications(session, Settings(), now_utc())
        if e.kind == "software.gruppe"
    ]


def history(client: TestClient, quota: str, **params: Any) -> list[tuple[str, str, str]]:
    items = client.get(f"{quota}/history", params=params).json()["items"]
    return [(i["name"], i["kind"], i["source"]) for i in items]


def test_switch_shows_preview_and_sets_the_baseline(db: Session) -> None:  # noqa: F811
    client = with_directory(manager(), FakeDirectory())
    sid, qid = setup_software(client)
    quota = f"{BASE}/{sid}/quotas/{qid}"
    persons = f"{quota}/persons"
    # Ohne Lizenzgruppe geht es nicht
    assert client.get(f"{quota}/leader/preview").status_code == 409
    follow = {"leader": "gruppe", "come": 1, "go": 1}
    assert client.put(f"{quota}/leader", json=follow, headers=HEADERS).status_code == 409

    client.post(f"{BASE}/{sid}/groups", json={"group_oid": GROUP}, headers=HEADERS)
    both = {"people": [person(INA, "Ina Beispiel"), person(TOM, "Tom Test")]}
    client.post(persons, json=both, headers=HEADERS)
    decide(client, persons, TOM, "bewusst", reason="Vertretung")
    preview = client.get(f"{quota}/leader/preview").json()
    assert (preview["come"], preview["go"], preview["kept"]) == (1, 1, 1)
    assert preview["come_names"] == ["Eva Probe"] and preview["go_names"] == ["Tom Test"]
    assert "2 von 4" in preview["note"]

    # Andere Zahlen als in der Vorschau: nichts passiert
    old = {**follow, "come": 0}
    assert client.put(f"{quota}/leader", json=old, headers=HEADERS).status_code == 409
    assert client.put(f"{quota}/leader", json=follow, headers=HEADERS).status_code == 200
    assert client.put(f"{quota}/leader", json=follow, headers=HEADERS).status_code == 409
    data = client.get(persons).json()
    assert data["leader"] == "gruppe"
    assert {p["name"]: p["status"] for p in data["items"]} == {
        "Eva Probe": "passt",
        "Ina Beispiel": "passt",
    }
    assert client.get(f"{BASE}/{sid}").json()["quotas"][0]["leader"] == "gruppe"
    # Der Ausgangsstand meldet nichts, steht aber im Verlauf
    assert group_events(db) == []
    assert ("Tom Test", "abgang", "umstellung") in history(client, quota)
    assert ("", "folgt_gruppe", "hand") in history(client, quota)


def test_changes_apply_at_once_and_wait_for_confirmation(db: Session) -> None:  # noqa: F811
    directory = FakeDirectory()
    client, sid, quota = following(directory)
    persons = f"{quota}/persons"
    client.put(
        f"{persons}/{EVA}", json={"since": "2026-02-01", "note": "Schulung"}, headers=HEADERS
    )
    ina, _ = directory.member_lists[GROUP]
    directory.member_lists[GROUP] = [ina, TOM_ACTIVE]
    directory.accounts[1] = TOM_ACTIVE
    sync(client, sid)

    people = by_name(client, persons)
    tom, eva = people["Tom Test"], people["Eva Probe"]
    assert tom["in_list"] and tom["issues"][0]["label"] == "neu in der Gruppe"
    assert not eva["in_list"] and eva["issues"][0]["label"] == "nicht mehr in der Gruppe"
    assert [a["key"] for a in tom["actions"]] == ["bestaetigen"]
    listed = client.get(BASE).json()[0]
    assert listed["mismatches"] == 2 and listed["assigned"] == 2
    assert group_events(db) == ["Zeiterfassung Plus: 1 dazu, 1 weg in der Gruppe (Lizenz)"]
    # Ein weiterer Abgleich ohne Änderung meldet nichts Neues
    sync(client, sid)
    assert len(group_events(db)) == 1

    # Eva kommt zurück, bevor jemand bestätigt hat: „Seit“ und Notiz gelten wieder
    directory.member_lists[GROUP].append(
        Member(EVA, "Eva Probe", "eva@example.com", "Eva", "Probe", True)
    )
    sync(client, sid)
    eva = by_name(client, persons)["Eva Probe"]
    assert (eva["since"], eva["note"]) == ("2026-02-01", "Schulung")
    assert eva["issues"][0]["kind"] == "zugang"

    bulk = {"oids": [EVA, TOM, INA], "action": "bestaetigen"}
    preview = client.post(f"{persons}/bulk/preview", json=bulk, headers=HEADERS).json()
    assert [len(preview["groups"]), preview["groups"][1]["reason"]] == [
        2,
        "hier ist nichts zu bestätigen",
    ]
    assert client.post(f"{persons}/bulk/apply", json=bulk, headers=HEADERS).status_code == 200
    assert {p["status"] for p in by_name(client, persons).values()} == {"passt"}
    assert client.get(BASE).json()[0]["mismatches"] == 0
    assert group_events(db) == []
    rows = client.get(f"{quota}/history", params={"oid": EVA}).json()
    assert [i["kind"] for i in rows["items"]] == ["zugang", "abgang", "zugang"]
    assert rows["items"][0]["confirmed_by_name"] and not rows["items"][0]["pending"]


def test_confirmed_departure_only_stays_in_history(db: Session) -> None:  # noqa: F811
    directory = FakeDirectory()
    client, sid, quota = following(directory)
    directory.member_lists[GROUP].pop()
    sync(client, sid)
    assert decide(client, f"{quota}/persons", INA, "bestaetigen").status_code == 409
    assert decide(client, f"{quota}/persons", EVA, "bestaetigen").status_code == 200
    assert decide(client, f"{quota}/persons", EVA, "bestaetigen").status_code == 404
    assert list(by_name(client, f"{quota}/persons")) == ["Ina Beispiel"]
    assert history(client, quota, oid=EVA)[0] == ("Eva Probe", "abgang", "gruppe")
    # „Seit“ und Notiz sind mit der Bestätigung wirklich weg
    rows = db.scalars(select(SoftwarePersonChange).where(SoftwarePersonChange.oid == EVA)).all()
    assert {(row.since, row.note) for row in rows} == {(None, "")}


def test_unreadable_or_empty_group_keeps_the_list(db: Session) -> None:  # noqa: F811
    directory = FakeDirectory()
    client, sid, quota = following(directory)
    persons = f"{quota}/persons"
    members = directory.member_lists[GROUP]
    empty = f"{quota}/leader/empty"

    # Gruppe in Entra gelöscht: alter Stand bleibt
    info = directory.groups.pop(GROUP)
    sync(client, sid)
    data = client.get(persons).json()
    assert data["compare"] == "fehler" and all(p["in_list"] for p in data["items"])
    assert group_events(db) == ["Zeiterfassung Plus: Gruppe gibt es in Entra nicht mehr (Lizenz)"]
    assert client.post(empty, headers=HEADERS).status_code == 409
    directory.groups[GROUP] = info

    # Plötzlich leer: alter Stand bleibt, bis jemand es bestätigt
    directory.member_lists[GROUP] = []
    sync(client, sid)
    data = client.get(persons).json()
    assert data["empty_since"] and [p["in_list"] for p in data["items"]] == [True, True]
    assert group_events(db) == ["Zeiterfassung Plus: Gruppe ist plötzlich leer (Lizenz)"]
    # Wieder gefüllt: die Warnung ist weg
    directory.member_lists[GROUP] = members
    sync(client, sid)
    assert client.get(persons).json()["empty_since"] is None
    assert client.post(empty, headers=HEADERS).status_code == 409

    # Ein noch offener Zugang ist mit dem Leeren auch erledigt
    directory.member_lists[GROUP] = [*members, TOM_ACTIVE]
    sync(client, sid)
    directory.member_lists[GROUP] = []
    sync(client, sid)
    assert client.post(empty, headers=HEADERS).status_code == 200
    data = client.get(persons).json()
    assert data["items"] == [] and data["empty_since"] is None
    sync(client, sid)
    assert client.get(persons).json()["empty_since"] is None
    assert group_events(db) == []


def test_members_are_only_changed_in_entra(db: Session) -> None:  # noqa: F811
    directory = FakeDirectory()
    client = with_directory(manager(), directory)
    first, second, second_id = two_quotas(client)
    quota = first.removesuffix("/persons")
    follow = {"leader": "gruppe", "come": 2, "go": 0}
    assert client.put(f"{quota}/leader", json=follow, headers=HEADERS).status_code == 200
    add = {"people": [person(TOM, "Tom Test")]}
    assert client.post(first, json=add, headers=HEADERS).status_code == 409
    assert decide(client, first, INA, "aus_liste").status_code == 409
    move = decide(client, first, INA, "verschieben", target_quota_id=second_id)
    assert move.status_code == 409
    # Auch nicht von außen hinein
    client.post(second, json=add, headers=HEADERS)
    into = decide(client, second, TOM, "verschieben", target_quota_id=int(quota.rsplit("/", 1)[1]))
    assert into.status_code == 409

    # Die letzte Lizenzgruppe bleibt, bis das Kontingent wieder von Hand geführt wird
    sid = int(quota.split("/")[-3])
    group_id = client.get(f"{BASE}/{sid}/groups").json()[0]["id"]
    group = f"{BASE}/{sid}/groups/{group_id}"
    assert client.delete(group, headers=HEADERS).status_code == 409
    assert client.put(group, json={"purpose": "sso"}, headers=HEADERS).status_code == 409
    # Eine zweite Lizenzgruppe zählt sofort dazu
    directory.member_lists[SSO] = [TOM_ACTIVE]
    body = {"group_oid": SSO, "quota_id": int(quota.rsplit("/", 1)[1])}
    assert client.post(f"{BASE}/{sid}/groups", json=body, headers=HEADERS).status_code == 201
    assert by_name(client, first)["Tom Test"]["issues"][0]["kind"] == "zugang"

    by_hand = {"leader": "hand"}
    assert client.put(f"{quota}/leader", json=by_hand, headers=HEADERS).status_code == 200
    assert decide(client, first, INA, "aus_liste").status_code == 200
    assert client.delete(group, headers=HEADERS).status_code == 200


def while_locked(session: Session, quota: str, request: Callable[[], Response]) -> Response:
    """Schickt eine Anfrage, während ein anderer Vorgang das Kontingent gerade umstellt."""
    row = session.get(
        SoftwareQuota, int(quota.rsplit("/", 1)[1]), with_for_update=True, populate_existing=True
    )
    assert row is not None
    row.leader = "gruppe"
    session.flush()
    with ThreadPoolExecutor(1) as pool:
        waiting = pool.submit(request)
        time.sleep(0.5)
        assert not waiting.done()
        session.commit()
        return waiting.result(timeout=10)


def test_switching_wins_over_changes_that_waited(db: Session) -> None:  # noqa: F811
    client = with_directory(manager(), FakeDirectory())
    first, second, second_id = two_quotas(client)
    client.post(first, json={"people": [person(INA, "Ina Beispiel")]}, headers=HEADERS)
    quota = first.removesuffix("/persons")
    by_hand = {"leader": "hand"}
    for body in (
        {"oids": [INA], "action": "aus_liste"},
        {"oids": [INA], "action": "verschieben", "target_quota_id": second_id},
        {"oids": [EVA], "action": "in_liste"},
    ):
        late = while_locked(
            db,
            quota,
            lambda body=body: client.post(f"{first}/bulk/apply", json=body, headers=HEADERS),  # type: ignore[misc]
        )
        assert late.status_code == 409, body
        assert client.put(f"{quota}/leader", json=by_hand, headers=HEADERS).status_code == 200
    # Verschieben in ein Kontingent, das inzwischen der Gruppe folgt
    into = {"oids": [INA], "action": "verschieben", "target_quota_id": second_id}
    late = while_locked(
        db,
        second.removesuffix("/persons"),
        lambda: client.post(f"{first}/bulk/apply", json=into, headers=HEADERS),
    )
    assert late.status_code == 409
    # Die letzte Gruppe bleibt, auch wenn das Umstellen gerade erst passiert
    group_id = client.get(f"{quota.split('/quotas')[0]}/groups").json()[0]["id"]
    group = f"{quota.split('/quotas')[0]}/groups/{group_id}"
    late = while_locked(db, quota, lambda: client.delete(group, headers=HEADERS))
    assert late.status_code == 409
    big = {"purpose": "lizenz", "quota_id": 1_000_000_000_000}
    assert client.put(group, json=big, headers=HEADERS).status_code == 422


def test_removing_a_quota_waits_for_the_sync(db: Session) -> None:  # noqa: F811
    client = with_directory(manager(), FakeDirectory())
    first, _, _ = two_quotas(client)
    quota = first.removesuffix("/persons")
    # Wie der Abgleich: erst die Gruppen, dann das Kontingent
    lock_groups(db, int(quota.split("/")[-3]))
    with ThreadPoolExecutor(1) as pool:
        waiting = pool.submit(client.delete, quota, headers=HEADERS)
        time.sleep(0.5)
        assert not waiting.done()
        db.get(SoftwareQuota, int(quota.rsplit("/", 1)[1]), with_for_update={"nowait": True})
        db.commit()
        assert waiting.result(timeout=10).status_code == 200


def test_background_action_reports_when_it_is_too_late(db: Session) -> None:  # noqa: F811
    directory = FakeDirectory()
    client = with_directory(manager(), directory)
    sid, qid = setup_software(client)
    quota = f"{BASE}/{sid}/quotas/{qid}"
    client.post(f"{BASE}/{sid}/groups", json={"group_oid": GROUP}, headers=HEADERS)
    manager_oid = "test:00000000-0000-0000-0000-0000000000a1"
    user = db.scalar(select(User).where(User.entra_oid == manager_oid))
    assert user is not None
    follow = {"leader": "gruppe", "come": 2, "go": 0}
    client.put(f"{quota}/leader", json=follow, headers=HEADERS)
    body = {"oids": [INA], "action": "aus_liste", "software_id": sid, "quota_id": qid}
    payload = {"runner": "software.personen", "user_id": str(user.id), "body": body}
    bulk_job(db, Settings(), payload)
    titles = db.scalars(select(Notification.title).where(Notification.user_id == user.id)).all()
    assert any("nicht ausgeführt" in title and "folgt der Gruppe" in title for title in titles)
    assert "Ina Beispiel" in by_name(client, f"{quota}/persons")


def test_deactivated_account_can_stay_on_purpose(db: Session) -> None:  # noqa: F811
    directory = FakeDirectory()
    client, sid, quota = following(directory)
    persons = f"{quota}/persons"
    directory.member_lists[GROUP].append(directory.accounts[1])
    sync(client, sid)
    tom = by_name(client, persons)["Tom Test"]
    assert [i["kind"] for i in tom["issues"]] == ["zugang", "deaktiviert"]
    assert [a["key"] for a in tom["actions"]] == ["bestaetigen", "bewusst"]
    assert decide(client, persons, TOM, "bewusst", reason="Vertretung").status_code == 200
    assert by_name(client, persons)["Tom Test"]["status"] == "offen"
    assert decide(client, persons, TOM, "bestaetigen").status_code == 200
    assert by_name(client, persons)["Tom Test"]["status"] == "bewusst"


def test_history_of_lists_kept_by_hand(db: Session) -> None:  # noqa: F811
    client = with_directory(manager(), FakeDirectory())
    first, second, second_id = two_quotas(client)
    quota = first.removesuffix("/persons")
    client.post(first, json={"people": [person(INA, "Ina Beispiel")]}, headers=HEADERS)
    decide(client, first, EVA, "bewusst", reason="Testkonto")
    decide(client, first, INA, "verschieben", target_quota_id=second_id)
    decide(client, second, INA, "aus_liste")
    assert history(client, quota) == [
        ("Ina Beispiel", "verschoben_weg", "hand"),
        ("Eva Probe", "bewusst", "hand"),
        ("Ina Beispiel", "zugang", "hand"),
    ]
    rows = client.get(f"{second.removesuffix('/persons')}/history").json()["items"]
    assert [(r["kind"], r["detail"]) for r in rows] == [
        ("abgang", ""),
        ("verschoben_hin", "Alle Apps"),
    ]
    assert rows[0]["by_name"]


def test_rights(db: Session) -> None:  # noqa: F811
    directory = FakeDirectory()
    client, _sid, quota = following(directory)
    viewer = with_directory(reader(), directory)
    assert viewer.get(f"{quota}/history").status_code == 200
    assert viewer.get(f"{quota}/leader/preview").status_code == 403
    body = {"leader": "hand"}
    assert viewer.put(f"{quota}/leader", json=body, headers=HEADERS).status_code == 403
    assert viewer.post(f"{quota}/leader/empty", headers=HEADERS).status_code == 403
    nobody = client_for(["Bestand.Reader"], "00000000-0000-0000-0000-0000000000a9")
    assert nobody.get(f"{quota}/history").status_code == 403
    # Kontingent einer anderen Software in der Adresse
    other = create(client, name="Andere Software")["id"]
    wrong = f"{BASE}/{other}/quotas/{quota.rsplit('/', 1)[1]}"
    assert client.get(f"{wrong}/history").status_code == 404
    assert client.put(f"{wrong}/leader", json=body, headers=HEADERS).status_code == 404
    assert client.post(f"{wrong}/leader/empty", headers=HEADERS).status_code == 404


def test_history_is_kept_for_a_year_and_cleared_with_the_list(db: Session) -> None:  # noqa: F811
    directory = FakeDirectory()
    _client, sid, _ = following(directory)
    directory.member_lists[GROUP].append(TOM_ACTIVE)
    refresh(db, directory, [sid])
    long_ago = now_utc() - HISTORY_KEEP - timedelta(days=1)
    for row in db.scalars(select(SoftwarePersonChange)).all():
        row.at = long_ago
    db.flush()
    clear_job(db, Settings(), {})
    # Was noch zu klären ist, bleibt
    assert [r.oid for r in db.scalars(select(SoftwarePersonChange)).all()] == [TOM]

    software = db.get(Software, sid)
    assert software is not None
    clear_users(db, software, now_utc())
    db.commit()
    assert db.scalars(select(SoftwarePersonChange)).all() == []
    # Eine geleerte Liste füllt sich nicht wieder aus der Gruppe
    refresh(db, directory, [sid])
    assert db.scalars(select(SoftwareUser)).all() == []
