# ruff: noqa: F811  (Fixtures aus test_entries und test_tickets)
"""Eintritte, verknüpft mit Lizenzgruppen, Nutzerlisten, Ausgabe, Tickets und Personalliste."""

from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from tests.test_entries import (
    BASE,
    HEADERS,
    OID,
    OTHER,
    TEMPLATES,
    client,
    create,
    db,  # noqa: F401
    place,
    post,
    step,
)
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory import entry_links
from werkbank.modules.inventory.entries import (
    local_day,
    step_problem,
)
from werkbank.modules.inventory.entry_links import (
    QuotaInfo,
    before_first_day,
    forget_old_marks,
    name_mark,
    recognise_after,
    recognise_all,
    reported,
)
from werkbank.modules.inventory.issues import _queue_ready
from werkbank.modules.inventory.models import (
    InventoryEntry,
    InventoryEntryTask,
    InventoryIssue,
    InventoryIssueMessage,
    InventoryPosition,
)
from werkbank.modules.inventory.person_change import lock_changes
from werkbank.modules.licensing.models import (
    LicAccount,
    LicGroupMember,
    LicPackage,
    LicPosition,
)
from werkbank.modules.software.models import Software, SoftwareGroup, SoftwareQuota, SoftwareUser
from werkbank.modules.tenant.models import TenantLicense

THIRD = "cccccccc-2222-3333-4444-555555555555"


@pytest.fixture
def links(db: Session) -> Iterator[Session]:
    """Zusätzlich zum Bestand: Pakete, Konten und Software dieser Tests."""

    def clean() -> None:
        db.rollback()
        db.execute(delete(InventoryIssue).where(InventoryIssue.person_oid == OID))
        db.execute(delete(LicPackage).where(LicPackage.name.like("ET-%")))
        db.execute(delete(TenantLicense).where(TenantLicense.sku_id == "et-sku"))
        db.execute(delete(LicAccount).where(LicAccount.oid.in_([OID, OTHER, THIRD])))
        db.execute(delete(Software).where(Software.name.like("ET-%")))
        db.commit()

    clean()
    yield db
    clean()


def task_of(entry: dict[str, Any], kind: str) -> dict[str, Any]:
    rows: list[dict[str, Any]] = [row for row in entry["tasks"] if row["kind"] == kind]
    assert len(rows) == 1, rows
    return rows[0]


def get(entry_id: int, *roles: str) -> dict[str, Any]:
    response = client(*roles).get(f"{BASE}/{entry_id}")
    assert response.status_code == 200, response.text
    result: dict[str, Any] = response.json()
    return result


def with_account(db: Session, **extra: Any) -> dict[str, Any]:
    entry = create(db, **extra)
    response = post(client(), f"{entry['id']}/account", {"oid": OID})
    assert response.status_code == 200, response.text
    result: dict[str, Any] = response.json()
    return result


def package(db: Session, name: str, position_id: int | None = None) -> LicPackage:
    row = LicPackage(name=name, group_oid=name, group_name=f"Gruppe {name}", sku_id="et-sku")
    db.add(row)
    db.flush()
    if position_id is not None:
        spot = db.scalars(
            select(LicPosition).where(LicPosition.inventory_position_id == position_id)
        ).one()
        spot.packages.append(row)
    db.commit()
    return row


def quota(db: Session, software: str, name: str = "Voll", **values: Any) -> SoftwareQuota:
    parent = db.scalars(select(Software).where(Software.name == software)).one_or_none()
    if parent is None:
        parent = Software(name=software)
        db.add(parent)
        db.flush()
    row = SoftwareQuota(software_id=parent.id, name=name, **values)
    db.add(row)
    db.commit()
    return row


def software_step(quota_id: int | None, **extra: Any) -> dict[str, Any]:
    step = {"id": "s", "kind": "software", "title": "egal", "area": "software", "days": 0}
    return {**step, "quota_id": quota_id, **extra}


def software_template(db: Session, *quota_ids: int) -> int:
    must = [step("konto", 10), step("stelle", 10)]
    steps = [
        *(row.model_dump() for row in must),
        *(software_step(row, id=f"s-{index}") for index, row in enumerate(quota_ids)),
    ]
    steps.append(
        {"id": "e", "kind": "eigen", "title": "Bescheid sagen", "area": "bestand", "days": 0}
    )
    response = client().post(
        TEMPLATES, json={"name": f"ET-Software {quota_ids}", "steps": steps}, headers=HEADERS
    )
    assert response.status_code == 201, response.text
    found: int = response.json()["id"]
    return found


# --- Lizenz ------------------------------------------------------------------------------------


@pytest.mark.db
def test_licence_done_once_in_all_planned_groups(links: Session) -> None:
    db = links
    spot = place(db).id
    first, second = package(db, "ET-Basis", spot), package(db, "ET-Zusatz", spot)
    entry = with_account(db, position_id=spot)
    assert [row["name"] for row in entry["packages"]] == ["ET-Basis", "ET-Zusatz"]
    assert entry["packages"][0]["group"] == "Gruppe ET-Basis"

    db.add(LicGroupMember(package_id=first.id, oid=OID))
    db.commit()
    assert recognise_all(db) == 0
    db.add(LicGroupMember(package_id=second.id, oid=OID))
    db.commit()
    assert recognise_all(db) == 1
    done = task_of(get(entry["id"]), "lizenz")
    assert done["done_at"] is not None
    # Von der Werkbank erledigt, niemandem zugeschrieben; ein zweiter Lauf ändert nichts
    assert not done["done_by"]
    assert recognise_all(db) == 0


@pytest.mark.db
def test_without_plan_a_person_decides(links: Session) -> None:
    db = links
    other = package(db, "ET-Basis")
    entry = with_account(db)
    db.add(LicGroupMember(package_id=other.id, oid=OID))
    db.commit()
    assert recognise_all(db) == 0
    assert get(entry["id"])["packages"] == []


@pytest.mark.db
def test_shortage_is_named(links: Session) -> None:
    db = links
    spot = place(db).id
    db.add(TenantLicense(sku_id="et-sku", part_number="ET_SKU"))
    package(db, "ET-Basis", spot)
    entry = create(db, spot)
    assert "1" in entry["packages"][0]["shortage"]
    # Pakete sieht nur, wer die Lizenzen lesen darf
    assert get(entry["id"], "Bestand.Editor")["packages"] is None


# --- Konto vorschlagen --------------------------------------------------------------------------


@pytest.mark.db
def test_account_hints(links: Session) -> None:
    db = links
    db.add_all(
        [
            LicAccount(oid=OID, name="Beispiel, Ina", upn="ina@example.com"),
            LicAccount(oid=OTHER, name="Ina Beispiel", upn="alt@example.com", enabled=False),
            LicAccount(oid=THIRD, name="Ina Beispiel", upn="ina2@example.com"),
        ]
    )
    db.commit()
    place(db, "ET-9", person_oid=THIRD, person_name="Ina Beispiel")
    entry = create(db)
    assert [row["oid"] for row in entry["account_hints"]] == [OID]
    # Gesperrt oder schon vergeben: nicht vorschlagen; ohne die Rolle für Konten gar nichts
    assert get(entry["id"], "Bestand.Editor")["account_hints"] == []
    after = post(client(), f"{entry['id']}/account", {"oid": OID}).json()
    assert after["account_hints"] == []


# --- Software -----------------------------------------------------------------------------------


def test_software_step_rules() -> None:
    must = [step("konto", 10), step("stelle", 10)]
    first = step("software", id="a", quota_id=3)
    assert (first.area, first.needs_account, first.quota_id) == ("software", True, 3)
    assert "Jede Software" in step_problem([*must, first, step("software", id="b", quota_id=3)])
    assert step_problem([*must, first, step("software", id="b", quota_id=4)]) == ""
    assert "Vor dem Konto" in step_problem([*must, step("software", 11, quota_id=3)])
    assert step("eigen", quota_id=3).quota_id is None


@pytest.mark.db
def test_templates_with_software(links: Session) -> None:
    db = links
    seat = quota(db, "ET-CAD")
    quota(db, "ET-CAD", "Geräte", model="geraet")
    plain = quota(db, "ET-Mail", "Lizenz")
    choices = client("Bestand.Editor").get(f"{TEMPLATES}/software").json()
    assert {"id": seat.id, "title": "ET-CAD (Voll): Zugang geben"} in choices
    # Der vorgegebene Name eines einzelnen Kontingents sagt nichts dazu
    assert {"id": plain.id, "title": "ET-Mail: Zugang geben"} in choices
    assert not any("Geräte" in row["title"] for row in choices)
    assert client("Software.Manager").get(f"{TEMPLATES}/software").status_code == 403

    must = [step(kind, 10).model_dump() for kind in ("konto", "stelle")]
    for wrong in (software_step(2_000_000_000), software_step(None)):
        refused = client().post(
            TEMPLATES, json={"name": "ET-Falsch", "steps": [*must, wrong]}, headers=HEADERS
        )
        assert refused.status_code == 422, refused.text
    # Den Titel setzt der Server
    entry = create(db, template_id=software_template(db, seat.id))
    assert task_of(entry, "software")["title"] == "ET-CAD (Voll): Zugang geben"


@pytest.mark.db
def test_assign_puts_person_on_the_list(links: Session) -> None:
    db = links
    seat = quota(db, "ET-CAD")
    entry = create(db, template_id=software_template(db, seat.id))
    task = task_of(entry, "software")
    path = f"{entry['id']}/tasks/{task['id']}/assign"
    assert not task["can_assign"]
    assert post(client(), path).status_code == 409

    entry = post(client(), f"{entry['id']}/account", {"oid": OID}).json()
    assert task_of(entry, "software")["can_assign"]
    # Nur die Software-Rolle, nicht der IT-Bestand und nicht die Lizenzverwaltung
    assert post(client("Bestand.Editor", "Lizenzen.Verwaltung"), path).status_code == 403
    assert post(client("Software.Reader"), path).status_code == 403

    done = post(client("Software.Manager"), path)
    assert done.status_code == 200, done.text
    assert task_of(done.json(), "software")["done_at"] is not None
    row = db.scalars(select(SoftwareUser).where(SoftwareUser.quota_id == seat.id)).one()
    assert (row.oid, row.name) == (OID, "Ina Beispiel")
    assert db.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(AuditLog.action.like("%nutzer_hinzugefuegt"))
    )
    assert post(client(), path).status_code == 409


@pytest.mark.db
def test_assign_refuses_other_tasks(links: Session) -> None:
    db = links
    seat = quota(db, "ET-CAD")
    entry = with_account(db, template_id=software_template(db, seat.id))
    task = task_of(entry, "software")
    own = task_of(entry, "eigen")
    assert post(client(), f"{entry['id']}/tasks/{own['id']}/assign").status_code == 409
    # Kontingent inzwischen gelöscht: von Hand abhaken geht weiter
    db.execute(delete(SoftwareQuota).where(SoftwareQuota.id == seat.id))
    db.commit()
    db.expire_all()
    assert not task_of(get(entry["id"]), "software")["can_assign"]
    assert post(client(), f"{entry['id']}/tasks/{task['id']}/assign").status_code == 409
    assert post(client(), f"{entry['id']}/tasks/{task['id']}/done").status_code == 200


@pytest.mark.db
def test_group_led_list_is_recognised(links: Session) -> None:
    db = links
    seat = quota(db, "ET-Mail", leader="gruppe")
    db.add(
        SoftwareGroup(
            software_id=seat.software_id, quota_id=seat.id, group_oid=THIRD, name="ET-Gruppe"
        )
    )
    db.commit()
    entry = with_account(db, template_id=software_template(db, seat.id))
    task = task_of(entry, "software")
    assert (task["groups"], task["can_assign"]) == (["ET-Gruppe"], False)
    assert post(client(), f"{entry['id']}/tasks/{task['id']}/assign").status_code >= 400

    db.add(SoftwareUser(quota_id=seat.id, oid=OID, name="Ina Beispiel"))
    db.commit()
    assert recognise_all(db, OTHER) == 0
    assert recognise_all(db, OID) == 1
    assert task_of(get(entry["id"]), "software")["done_at"] is not None


@pytest.mark.db
def test_invisible_characters_in_software_names(links: Session) -> None:
    """Die Software-Seite lässt sie zu, eine Vorlage nicht: Der Titel kommt bereinigt an."""
    db = links
    seat = quota(db, "ET-Zei\u00adchen\u200b programm", "Voll\ufeffversion")
    template = software_template(db, seat.id)
    assert client().get(TEMPLATES).status_code == 200
    entry = create(db, template_id=template)
    assert task_of(entry, "software")["title"] == "ET-Zeichen programm (Vollversion): Zugang geben"
    long = QuotaInfo(1, 1, "x" * 160, "y" * 120, follows_group=False, groups=())
    assert len(long.title) <= 120 and long.title.endswith(": Zugang geben")


@pytest.mark.db
def test_reopened_task_stays_open(links: Session) -> None:
    db = links
    seat = quota(db, "ET-CAD")
    entry = with_account(db, template_id=software_template(db, seat.id))
    task = task_of(entry, "software")
    path = f"{entry['id']}/tasks/{task['id']}"
    assert post(client(), f"{path}/assign").status_code == 200
    assert post(client(), f"{path}/reopen").status_code == 200
    assert recognise_all(db) == 0
    assert task_of(get(entry["id"]), "software")["done_at"] is None
    # Von Hand geht es weiter, und ein neues Konto beginnt von vorn
    assert post(client(), f"{path}/done").status_code == 200
    undone = post(client(), f"{entry['id']}/account/undo")
    assert undone.status_code == 200, undone.text
    assert any("steht noch auf der Nutzerliste" in row["text"] for row in undone.json()["events"])
    db.expire_all()
    assert not db.scalars(
        select(InventoryEntryTask.reopened).where(InventoryEntryTask.id == task["id"])
    ).one()


@pytest.mark.db
def test_automatic_steps_are_in_the_audit_log(links: Session) -> None:
    db = links
    seat = quota(db, "ET-CAD")
    entry = with_account(db, template_id=software_template(db, seat.id))
    db.add(SoftwareUser(quota_id=seat.id, oid=OID, name="Ina Beispiel"))
    db.commit()
    assert recognise_all(db) == 1
    row = db.scalars(
        select(AuditLog)
        .where(AuditLog.object_type == "eintritt", AuditLog.object_id == str(entry["id"]))
        .order_by(AuditLog.id.desc())
    ).first()
    assert row is not None and row.details is not None
    assert row.details["automatisch"] is True and "Ina" not in str(row.details)


# --- Fehler danach ------------------------------------------------------------------------------


@pytest.mark.db
def test_failure_afterwards_hides_nothing(links: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    db = links
    first = with_account(db)
    calls: list[int] = []

    def broken(_db: Session, entry: InventoryEntry) -> bool:
        calls.append(entry.id)
        raise OperationalError("SELECT 1", {}, Exception("abgebrochen"))

    monkeypatch.setattr(entry_links, "recognise", broken)
    recognise_after(db, OID)
    assert calls == [first["id"]]
    # Die Sitzung ist danach weiter benutzbar
    assert db.scalar(select(func.count()).select_from(InventoryEntry)) == 1


@pytest.mark.db
def test_short_wait_for_the_queue(links: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    db = links
    with_account(db)
    monkeypatch.setattr(entry_links, "WAIT_SECONDS", 1)
    with Session(db.get_bind()) as other:
        lock_changes(other)
        recognise_after(db, OID)
        other.rollback()
    assert db.scalar(select(func.count()).select_from(InventoryEntry)) == 1


# --- Ausgabe ------------------------------------------------------------------------------------


def issue(db: Session, spot: int, state: str) -> InventoryIssue:
    # Neue Transaktion, sonst trägt die Ausgabe die Zeit von vor dem Eintritt
    db.commit()
    row = InventoryIssue(
        number=f"ET-{state}",
        position_id=spot,
        person_oid=OID,
        person_name="Ina Beispiel",
        person_mail="ina@example.com",
        reason="neu",
        state=state,
        confirm_method="link",
    )
    db.add(row)
    db.commit()
    return row


@pytest.mark.db
def test_devices_done_when_everything_is_handed_over(links: Session) -> None:
    db = links
    spot = place(db).id
    entry = with_account(db, position_id=spot)
    issue(db, spot, "uebergeben")
    waiting = issue(db, spot, "bereit")
    issue(db, spot, "abgebrochen")
    assert recognise_all(db) == 0
    assert {row["state"] for row in get(entry["id"])["issues"]} == {"uebergeben", "bereit"}
    assert get(entry["id"], "Lizenzen.Verwaltung")["issues"] == []
    waiting.state = "uebergeben"
    db.commit()
    assert recognise_all(db, OID) == 1
    assert task_of(get(entry["id"]), "geraete")["done_at"] is not None


@pytest.mark.db
def test_no_ready_message_before_the_first_day(links: Session) -> None:
    db = links
    spot = place(db).id
    with_account(db, position_id=spot)
    assert before_first_day(db, OID) is not None
    assert before_first_day(db, OTHER) is None
    row = issue(db, spot, "bereit")
    _queue_ready(db, row, "t" * 43)
    db.commit()
    message = db.scalars(
        select(InventoryIssueMessage).where(InventoryIssueMessage.issue_id == row.id)
    ).one()
    assert message.status == "aus"
    assert message.error.startswith("Erster Tag ist der")

    db.execute(update(InventoryEntry).values(first_day=local_day(now_utc())))
    db.commit()
    assert before_first_day(db, OID) is None


# --- Personalliste ------------------------------------------------------------------------------


@pytest.mark.db
def test_new_names_from_the_list(links: Session) -> None:
    db = links
    assert reported(db) == []
    now = now_utc()
    new = place(db, "ET-1", person_text="Ina Beispiel", listed_at=now)
    known = place(db, "ET-2", person_text=" Udo Ämter ", listed_at=now)
    known.entry_declined = name_mark(known.person_text)
    place(db, "ET-3", person_text="Weg Muster", listed_at=now - timedelta(days=9))
    db.commit()
    rows = client("Lizenzen.Verwaltung").get(f"{BASE}/reported").json()
    assert [(row["position_id"], row["name"]) for row in rows] == [(new.id, "Ina Beispiel")]
    assert client("Software.Manager").get(f"{BASE}/reported").status_code == 403
    path = f"reported/{new.id}/decline"
    assert post(client("Bestand.Reader"), path).status_code == 403

    assert post(client(), path).json() == []
    assert post(client(), path).status_code == 409
    forget_old_marks(db)
    db.commit()
    db.expire_all()
    # Solange der Name dort steht, bleibt die Prüfsumme, danach ist sie weg
    assert (new.entry_declined != "", known.entry_declined != "") == (True, True)
    known.person_text = ""
    db.commit()
    forget_old_marks(db)
    db.commit()
    db.refresh(known)
    assert known.entry_declined == ""
    # Ein anderer Name an derselben Stelle ist wieder neu
    db.execute(
        update(InventoryPosition).where(InventoryPosition.id == new.id).values(person_text="Bo Neu")
    )
    db.commit()
    assert [row["name"] for row in client().get(f"{BASE}/reported").json()] == ["Bo Neu"]


@pytest.mark.db
def test_mark_matches_the_migration(links: Session) -> None:
    for name in ("Ina Beispiel", " ÄNNE Öztürk ", "José Ça"):
        lowered = func.lower(func.btrim(name))
        digest = func.sha256(func.convert_to(lowered, "UTF8"))
        in_sql = links.scalar(select(func.encode(digest, "hex")))
        assert in_sql == name_mark(name)
