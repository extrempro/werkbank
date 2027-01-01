"""Eintritte: Aufgaben der IT für eine neue Person, je Bereich, mit Vorlagen."""

import zipfile
from collections.abc import Iterator
from datetime import date, timedelta
from io import BytesIO
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from tests.test_auth import make_settings
from tests.test_m365_api import ORIGIN, client_for
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.entries import (
    TemplateStep,
    due_of,
    forget_old_entries,
    local_day,
    same_person,
    step_problem,
    workdays_before,
)
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryEntry,
    InventoryEntryTask,
    InventoryEntryTemplate,
    InventoryEvent,
    InventoryHardware,
    InventoryIssue,
    InventoryKind,
    InventoryPosition,
    InventoryPositionReview,
    InventoryWorkplace,
    InventoryWorkplacePosition,
)
from werkbank.modules.inventory.notifications import inventory_notifications
from werkbank.modules.inventory.people import (
    PeopleError,
    Person,
    get_people_finder,
    get_person_lookup,
)

HEADERS = {"Origin": ORIGIN}
BASE = "/api/inventory/entries"
TEMPLATES = "/api/inventory/entry-templates"
OID = "aaaaaaaa-2222-3333-4444-555555555555"
OTHER = "bbbbbbbb-2222-3333-4444-555555555555"
EVERYTHING = ["Bestand.Editor", "Lizenzen.Verwaltung", "Software.Manager"]


def person(oid: str, name: str, *, enabled: bool = True) -> Person:
    return Person(
        oid=oid,
        name=name,
        upn=f"{name.split()[0].lower()}@example.com",
        department="Einkauf",
        job_title="",
        enabled=enabled,
    )


PEOPLE = {OID: person(OID, "Ina Beispiel"), OTHER: person(OTHER, "Udo Muster", enabled=False)}


def lookup(oid: str) -> Person | None:
    if oid == "00000000-0000-0000-0000-000000000000":
        raise PeopleError("Keine Verbindung")
    return PEOPLE.get(oid)


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        db_session.rollback()
        db_session.execute(delete(InventoryEntry))
        db_session.execute(
            delete(InventoryEntryTemplate).where(InventoryEntryTemplate.name.like("ET-%"))
        )
        kinds = select(InventoryKind.id).where(InventoryKind.name == "ET-Art")
        db_session.execute(delete(InventoryHardware).where(InventoryHardware.kind_id.in_(kinds)))
        db_session.execute(delete(InventoryKind).where(InventoryKind.name == "ET-Art"))
        db_session.execute(delete(InventoryPosition))
        db_session.execute(
            delete(InventoryDepartment).where(InventoryDepartment.name == "ET-Abteilung")
        )
        db_session.commit()

    clean()
    yield db_session
    clean()


def client(*roles: str) -> TestClient:
    result = client_for(list(roles) or EVERYTHING, f"eintritt-{'-'.join(roles) or 'alles'}")
    app = cast(FastAPI, result.app)
    app.dependency_overrides[get_person_lookup] = lambda: lookup
    app.dependency_overrides[get_people_finder] = lambda: lambda query: list(PEOPLE.values())
    return result


def place(db: Session, number: str = "ET-1", **values: Any) -> InventoryPosition:
    row = InventoryPosition(number=number, name="Sachbearbeitung", **values)
    db.add(row)
    db.commit()
    return row


def template_id(db: Session, name: str = "Büroarbeitsplatz") -> int:
    return db.scalars(
        select(InventoryEntryTemplate.id).where(InventoryEntryTemplate.name == name)
    ).one()


def body(db: Session, position_id: int | None, **extra: Any) -> dict[str, Any]:
    return {
        "first_name": "Ina",
        "last_name": "Beispiel",
        "first_day": (local_day(now_utc()) + timedelta(days=40)).isoformat(),
        "template_id": template_id(db),
        "position_id": position_id,
        **extra,
    }


def create(db: Session, position_id: int | None = None, **extra: Any) -> dict[str, Any]:
    spot = position_id or place(db).id
    response = client().post(BASE, json=body(db, spot, **extra), headers=HEADERS)
    assert response.status_code == 201, response.text
    return cast(dict[str, Any], response.json())


def post(who: TestClient, path: str, json: Any = None) -> Response:
    return cast(Response, who.post(f"{BASE}/{path}", json=json, headers=HEADERS))


def task(entry: dict[str, Any], kind: str) -> dict[str, Any]:
    found: dict[str, Any] = next(item for item in entry["tasks"] if item["kind"] == kind)
    return found


# --- Rechnen ohne Datenbank ---------------------------------------------------------------


def test_workdays_skip_weekends() -> None:
    monday = date(2027, 2, 1)
    assert workdays_before(monday, 0) == monday
    assert workdays_before(monday, 1) == date(2027, 1, 29)
    assert workdays_before(monday, 10) == date(2027, 1, 18)
    # Ein erster Tag am Sonntag: der Arbeitstag davor ist Freitag
    assert workdays_before(date(2027, 1, 31), 1) == date(2027, 1, 29)


def test_due_never_before_creation() -> None:
    created = now_utc()
    entry = InventoryEntry(first_day=date(2027, 2, 1), created_at=created)
    entry.first_day = local_day(created) + timedelta(days=1)
    assert due_of(entry, InventoryEntryTask(days=10)) == local_day(created)
    later = local_day(created) + timedelta(days=9)
    assert due_of(entry, InventoryEntryTask(days=10, due_on=later)) == later


def test_same_person_in_any_order() -> None:
    assert same_person("Ina Beispiel", "ina beispiel")
    assert same_person("Beispiel, Ina", "Ina Beispiel")
    assert not same_person("Ina Beispiel", "Udo Muster")
    # Ein einzelnes Wort ergibt keinen Schlüssel und gilt nicht als gleich
    assert not same_person("Ina", "Udo")


def step(kind: str, days: int = 0, **values: Any) -> TemplateStep:
    base = {"id": kind, "kind": kind, "title": "Aufgabe", "area": "bestand", "days": days}
    return TemplateStep.model_validate({**base, **values})


def test_template_rules() -> None:
    must = [step("konto", 10), step("stelle", 10)]
    assert step_problem(must) == ""
    # Titel und Bereich fester Aufgaben kommen nie aus der Anfrage
    assert must[0].title == "Konto in Entra anlegen"
    assert must[0].area == "lizenz"
    assert "gehören immer dazu" in step_problem([step("konto")])
    assert "nur einmal" in step_problem([*must, step("konto", id="zwei")])
    assert "nur einmal" in step_problem([*must, step("eigen", id="konto")])
    assert "Vor dem Konto" in step_problem([*must, step("geraete", 11)])
    assert "Vor dem Konto" in step_problem([*must, step("eigen", 11, needs_account=True)])
    assert step_problem([*must, step("eigen", 11)]) == ""


# --- Ablauf -------------------------------------------------------------------------------


@pytest.mark.db
def test_whole_way(db: Session) -> None:
    spot = place(db)
    everyone = client()
    entry = create(db, spot.id, skip=["platz"])
    assert entry["state"] == "offen"
    assert entry["template_name"] == "Büroarbeitsplatz"
    assert [item["kind"] for item in entry["tasks"]].count("eigen") == 2
    db.refresh(spot)
    assert (spot.person_text, spot.person_oid) == ("Ina Beispiel", None)

    # Ohne Konto geht nichts, was es braucht; das Konto selbst hakt niemand von Hand ab
    devices = task(entry, "geraete")
    assert devices["waiting"] and not devices["can_finish"]
    path = f"{entry['id']}/tasks/{devices['id']}/done"
    assert post(everyone, path).status_code == 409
    by_hand = f"{entry['id']}/tasks/{task(entry, 'konto')['id']}/done"
    assert post(everyone, by_hand).status_code == 409

    entry = post(everyone, f"{entry['id']}/account", {"oid": OID.upper()}).json()
    assert (entry["person_oid"], entry["person_upn"]) == (OID, "ina@example.com")
    assert task(entry, "konto")["done_by"] and task(entry, "stelle")["done_at"]
    assert task(entry, "stelle")["done_by"] == ""
    db.refresh(spot)
    assert (spot.person_oid, spot.person_name, spot.person_text) == (OID, "Ina Beispiel", "")

    for item in entry["tasks"]:
        if item["done_at"] is None:
            entry = post(everyone, f"{entry['id']}/tasks/{item['id']}/done").json()
    assert entry["state"] == "abgeschlossen"
    assert not entry["can_decide"]
    assert entry["events"][0]["text"] == "Alle Aufgaben erledigt, abgeschlossen"

    # Wieder öffnen geht auch danach, Ändern erst wieder, wenn er offen ist
    assert post(everyone, f"{entry['id']}/cancel").status_code == 409
    entry = post(everyone, f"{entry['id']}/tasks/{devices['id']}/reopen").json()
    assert entry["state"] == "offen"
    assert post(everyone, f"{entry['id']}/tasks/{devices['id']}/reopen").status_code == 409


@pytest.mark.db
def test_account_checks(db: Session) -> None:
    entry = create(db)
    everyone = client()
    path = f"{entry['id']}/account"
    assert post(everyone, path, {"oid": "0" * 8 + "-0000-0000-0000-" + "0" * 12}).status_code == 503
    assert post(everyone, path, {"oid": OID.replace("a", "c")}).status_code == 422
    disabled = post(everyone, path, {"oid": OTHER})
    assert disabled.status_code == 409
    assert "deaktiviert" in disabled.json()["detail"]
    # Steht das Konto schon woanders, ist es vermutlich eine andere Person gleichen Namens
    other = place(db, "ET-2", person_oid=OID, person_name="Ina Beispiel")
    taken = post(everyone, path, {"oid": OID})
    assert taken.status_code == 409
    assert "ET-2" in taken.json()["detail"]
    db.delete(other)
    db.commit()
    assert post(everyone, path, {"oid": OID}).status_code == 200
    assert post(everyone, path, {"oid": OID}).status_code == 409


@pytest.mark.db
def test_account_already_at_the_position(db: Session) -> None:
    """Jemand hat das Konto schon an der Stelle eingetragen: Es fehlt nur die Bestätigung."""
    spot = place(db)
    entry = create(db, spot.id)
    db.refresh(spot)
    spot.person_oid, spot.person_name, spot.person_text = OID, "Ina Beispiel", ""
    db.commit()
    done = post(client(), f"{entry['id']}/account", {"oid": OID})
    assert done.status_code == 200


@pytest.mark.db
def test_position_taken_meanwhile(db: Session) -> None:
    spot = place(db)
    entry = create(db, spot.id)
    db.refresh(spot)
    spot.person_oid, spot.person_name, spot.person_text = OTHER, "Udo Muster", ""
    db.commit()
    refused = post(client(), f"{entry['id']}/account", {"oid": OID})
    assert refused.status_code == 409
    assert "besetzt" in refused.json()["detail"]


@pytest.mark.db
def test_undo_account(db: Session) -> None:
    spot = place(db)
    entry = create(db, spot.id)
    everyone = client()
    undo = f"{entry['id']}/account/undo"
    assert post(everyone, undo).status_code == 409
    post(everyone, f"{entry['id']}/account", {"oid": OID})
    kind = InventoryKind(name="ET-Art")
    db.add(kind)
    db.flush()
    device = InventoryHardware(name="Notebook", kind_id=kind.id, position_id=spot.id)
    db.add(device)
    db.commit()
    blocked = post(everyone, undo)
    assert blocked.status_code == 409
    assert "Geräte" in blocked.json()["detail"]
    db.delete(device)
    db.commit()
    back = post(everyone, undo).json()
    assert back["person_oid"] is None
    assert task(back, "konto")["done_at"] is None and task(back, "stelle")["done_at"] is None
    db.refresh(spot)
    assert (spot.person_oid, spot.person_text) == (None, "Ina Beispiel")


@pytest.mark.db
def test_positions_free_named_or_occupied(db: Session) -> None:
    everyone = client()
    occupied = place(db, "ET-1", person_oid=OTHER, person_name="Udo Muster")
    named = place(db, "ET-2", person_text="Beispiel, Ina")
    foreign = place(db, "ET-3", person_text="Udo Muster")
    options = everyone.get(f"{BASE}/options").json()
    assert {item["number"] for item in options["positions"]} == {"ET-2", "ET-3"}
    for spot, text in ((occupied, "besetzt"), (foreign, "anderer Name")):
        refused = everyone.post(BASE, json=body(db, spot.id), headers=HEADERS)
        assert refused.status_code == 409
        assert text in refused.json()["detail"]
    # Der Name aus der Personalliste, in anderer Reihenfolge
    create(db, named.id)
    options = everyone.get(f"{BASE}/options").json()
    assert {item["number"] for item in options["positions"]} == {"ET-3"}
    again = body(db, named.id, confirm_duplicate=True)
    assert "wartet schon" in everyone.post(BASE, json=again, headers=HEADERS).json()["detail"]


@pytest.mark.db
def test_new_position(db: Session) -> None:
    department = InventoryDepartment(name="ET-Abteilung", color="rot", short="ETA")
    db.add(department)
    db.commit()
    wanted = {"name": "Neue Stelle", "department_id": department.id}
    made = client().post(BASE, json=body(db, None, new_position=wanted), headers=HEADERS).json()
    assert made["position"]["name"] == "Neue Stelle"
    assert made["position"]["department"] == "ET-Abteilung"
    assert made["position"]["department_ref"] == {
        "id": department.id,
        "name": "ET-Abteilung",
        "color": "rot",
        "short": "ETA",
    }
    # Beim Absagen bleibt sie als freie Stelle
    post(client(), f"{made['id']}/cancel")
    row = db.get(InventoryPosition, made["position"]["id"])
    assert row is not None and row.person_text == ""
    unknown = body(db, None, new_position={"name": "X", "department_id": 2_000_000_000})
    assert client().post(BASE, json=unknown, headers=HEADERS).status_code == 422
    both = body(db, row.id, new_position=wanted)
    assert client().post(BASE, json=both, headers=HEADERS).status_code == 422
    assert client().post(BASE, json=body(db, None), headers=HEADERS).status_code == 422


@pytest.mark.db
def test_duplicate_needs_a_second_look(db: Session) -> None:
    create(db)
    second = place(db, "ET-2")
    refused = client().post(BASE, json=body(db, second.id), headers=HEADERS)
    assert refused.status_code == 409
    assert "schon einen offenen Eintritt" in refused.json()["detail"]
    create(db, second.id, confirm_duplicate=True)


@pytest.mark.db
def test_change_and_cancel(db: Session) -> None:
    first, second = place(db), place(db, "ET-2")
    entry = create(db, first.id)
    everyone = client()
    due = task(entry, "konto")["due"]
    new_day = (local_day(now_utc()) + timedelta(days=60)).isoformat()
    changed = everyone.put(
        f"{BASE}/{entry['id']}",
        json={
            "first_name": "Ina Maria",
            "last_name": "Beispiel",
            "first_day": new_day,
            "position_id": second.id,
            "lead": {"oid": OTHER, "name": "Udo Muster"},
        },
        headers=HEADERS,
    ).json()
    assert changed["name"] == "Ina Maria Beispiel"
    assert changed["lead_name"] == "Udo Muster"
    assert task(changed, "konto")["due"] > due
    assert "Name und Stelle" in changed["events"][0]["text"]
    db.refresh(first)
    db.refresh(second)
    assert (first.person_text, second.person_text) == ("", "Ina Maria Beispiel")

    post(everyone, f"{entry['id']}/account", {"oid": OID})
    fixed = {
        "first_name": "Ina",
        "last_name": "Beispiel",
        "first_day": new_day,
        "position_id": second.id,
    }
    url = f"{BASE}/{entry['id']}"
    assert everyone.put(url, json=fixed, headers=HEADERS).status_code == 409
    same = everyone.put(url, json={**fixed, "first_name": "Ina Maria"}, headers=HEADERS).json()
    assert same["lead_name"] == ""

    # Mit Konto bleibt die Person an der Stelle, damit der Austritt alles aufräumt
    over = post(everyone, f"{entry['id']}/cancel").json()
    assert over["state"] == "abgesagt"
    assert not any(item["can_finish"] or item["can_drop"] for item in over["tasks"])
    db.refresh(second)
    assert second.person_oid == OID
    assert post(everyone, f"{entry['id']}/account/undo").status_code == 409


@pytest.mark.db
def test_extra_task_and_drop(db: Session) -> None:
    entry = create(db)
    everyone = client()
    day = local_day(now_utc())
    extra = {"title": "Headset bestellen", "area": "bestand", "due_on": day.isoformat()}
    entry = post(everyone, f"{entry['id']}/tasks", extra).json()
    added = entry["tasks"][-1]
    assert (added["title"], added["due"], added["waiting"]) == (
        "Headset bestellen",
        day.isoformat(),
        False,
    )
    past = {**extra, "due_on": (day - timedelta(days=1)).isoformat()}
    assert post(everyone, f"{entry['id']}/tasks", past).status_code == 422
    gone = post(everyone, f"{entry['id']}/tasks/{added['id']}/drop").json()
    assert added["id"] not in [item["id"] for item in gone["tasks"]]
    must = task(entry, "konto")["id"]
    assert post(everyone, f"{entry['id']}/tasks/{must}/drop").status_code == 409
    assert post(everyone, f"{entry['id']}/tasks/{added['id']}/drop").status_code == 404


@pytest.mark.db
def test_input_limits(db: Session) -> None:
    spot = place(db)
    today = local_day(now_utc())
    for wrong in (
        {"first_name": " "},
        {"last_name": "Bei\nspiel"},
        {"first_name": "I\u202ena"},
        {"first_day": (today - timedelta(days=32)).isoformat()},
        {"first_day": (today + timedelta(days=800)).isoformat()},
        {"lead": {"oid": "x" * 36, "name": "Udo"}},
        {"skip": ["konto"]},
        {"position_id": 2**31},
    ):
        response = client().post(BASE, json={**body(db, spot.id), **wrong}, headers=HEADERS)
        assert response.status_code == 422, wrong
    late = create(db, spot.id, first_day=(today - timedelta(days=20)).isoformat())
    assert {item["due"] for item in late["tasks"]} == {today.isoformat()}
    # Startseite: einzeln mit Frist, ohne den Namen; nur Aufgaben des eigenen Bereichs
    tasks = client("Lizenzen.Verwaltung").get("/api/tasks").json()["tasks"]
    (task,) = [t for t in tasks if t["area"] == "Eintritte" and t["group"] == "frist"]
    (row,) = task["entries"]
    assert row["due"] == today.isoformat() and row["link"].endswith(f"?auswahl={late['id']}")
    assert row["title"].endswith("Konto in Entra anlegen")
    assert "Ina" not in str(row) and "Beispiel" not in str(row)
    tasks = client("Software.Manager").get("/api/tasks").json()["tasks"]
    assert not any(t["area"] == "Eintritte" for t in tasks)


# --- Rechte -------------------------------------------------------------------------------


@pytest.mark.db
def test_roles_see_and_do_only_their_part(db: Session) -> None:
    entry = create(db)
    path = f"{BASE}/{entry['id']}"
    for role in ("Tenant.Reader", "Werkbank.Admin", "Netz.Editor"):
        stranger = client(role)
        assert stranger.get(BASE).status_code == 403
        assert stranger.get(path).status_code == 403
        assert stranger.get(TEMPLATES).status_code == 403

    reader = client("Software.Reader")
    seen = reader.get(path).json()
    assert {item["area"] for item in seen["tasks"]} == {"software"}
    assert not any(item["can_finish"] for item in seen["tasks"])
    assert {area["area"] for area in seen["areas"]} == {"lizenz", "bestand", "software"}
    assert reader.get(f"{BASE}/options").status_code == 403
    assert reader.get(f"{BASE}/people?q=ina").status_code == 403
    for url in ("cancel", "account/undo"):
        assert post(reader, f"{entry['id']}/{url}").status_code == 403

    # Software erledigt nur Software, fremde Aufgaben gibt es für sie nicht
    manager = client("Software.Manager")
    foreign = next(item for item in entry["tasks"] if item["title"] == "Arbeitsplatz einrichten")
    assert post(manager, f"{entry['id']}/tasks/{foreign['id']}/done").status_code == 404
    assert post(manager, f"{entry['id']}/tasks/{foreign['id']}/drop").status_code == 403
    assert manager.post(BASE, json={}, headers=HEADERS).status_code == 403

    # Der IT-Bestand legt an, bestätigt aber kein Konto
    stock = client("Bestand.Editor")
    assert post(stock, f"{entry['id']}/account", {"oid": OID}).status_code == 403
    licenses = client("Lizenzen.Verwaltung")
    assert post(licenses, f"{entry['id']}/tasks/{foreign['id']}/done").status_code == 404
    assert post(licenses, f"{entry['id']}/account", {"oid": OID}).status_code == 200
    assert client("Bestand.Reader").post(BASE, json={}, headers=HEADERS).status_code == 403


@pytest.mark.db
def test_workplace_from_the_task(db: Session) -> None:
    spot = place(db)
    entry = create(db, spot.id)

    def row(who: TestClient) -> dict[str, Any]:
        tasks = who.get(f"{BASE}/{entry['id']}").json()["tasks"]
        return cast(
            dict[str, Any], next(t for t in tasks if t["title"] == "Arbeitsplatz einrichten")
        )

    assert row(client())["can_add_workplace"] is True
    assert row(client("Bestand.Reader"))["can_add_workplace"] is False
    # Andere Aufgaben bieten es nicht an
    assert not any(t["can_add_workplace"] for t in entry["tasks"] if t["kind"] != "eigen")

    desk = InventoryWorkplace(number="ET-AP", note="")
    db.add(desk)
    db.flush()
    db.add(InventoryWorkplacePosition(workplace_id=desk.id, position_id=spot.id))
    db.commit()
    try:
        now = row(client())
        assert now["can_add_workplace"] is False
        assert now["workplaces"] == [{"id": desk.id, "number": "ET-AP", "room": ""}]
        # Ältere Eintritte kennen den Schritt der Vorlage nicht, nur den Titel
        db.execute(
            update(InventoryEntryTask).where(InventoryEntryTask.id == now["id"]).values(step="")
        )
        db.commit()
        assert row(client())["workplaces"]
        assert post(client(), f"{entry['id']}/tasks/{now['id']}/done").status_code == 200
        assert row(client())["workplaces"]
    finally:
        db.delete(desk)
        db.commit()


def test_events_hide_foreign_areas(db: Session) -> None:
    entry = create(db)
    foreign = next(item for item in entry["tasks"] if item["title"] == "Arbeitsplatz einrichten")
    post(client(), f"{entry['id']}/tasks/{foreign['id']}/done")
    texts = [
        e["text"] for e in client("Software.Reader").get(f"{BASE}/{entry['id']}").json()["events"]
    ]
    assert texts == ["Angelegt mit der Vorlage „Büroarbeitsplatz“"]


@pytest.mark.db
def test_entry_without_own_area_is_hidden(db: Session) -> None:
    entry = create(db, skip=["software"])
    outsider = client("Software.Manager")
    assert outsider.get(BASE).json()["entries"] == []
    assert outsider.get(f"{BASE}/{entry['id']}").status_code == 404
    # Auch nicht über den Export
    answer = outsider.post(f"{BASE}/export", json={"ids": [entry["id"]]}, headers=HEADERS)
    with zipfile.ZipFile(BytesIO(answer.content)) as book:
        assert "Beispiel" not in "".join(book.read(name).decode() for name in book.namelist())


@pytest.mark.db
def test_audit_and_export_without_names(db: Session) -> None:
    entry = create(db)
    everyone = client()
    post(everyone, f"{entry['id']}/account", {"oid": OID})
    answer = everyone.post(f"{BASE}/export", json={"ids": [entry["id"], 999]}, headers=HEADERS)
    assert answer.status_code == 200
    with zipfile.ZipFile(BytesIO(answer.content)) as book:
        assert "Ina Beispiel" in book.read("xl/worksheets/sheet1.xml").decode()
    rows = db.scalars(
        select(AuditLog)
        .where(AuditLog.action.like("bestand.%"))
        .order_by(AuditLog.id.desc())
        .limit(3)
    ).all()
    assert [row.action for row in rows] == [
        "bestand.eintritte_exportiert",
        "bestand.eintritt_konto",
        "bestand.eintritt_angelegt",
    ]
    assert rows[0].details == {"zeilen": 1}
    assert not any("Beispiel" in str(row.details) for row in rows)


# --- Vorlagen -----------------------------------------------------------------------------


def template(name: str = "ET-Vorlage", *extra: dict[str, Any]) -> dict[str, Any]:
    steps = [
        {"id": kind, "kind": kind, "title": "x", "area": "bestand", "days": 10}
        for kind in ("konto", "stelle")
    ]
    return {"name": name, "steps": [*steps, *extra]}


@pytest.mark.db
def test_templates(db: Session) -> None:
    editor = client("Bestand.Editor")
    own = {"id": "e1", "kind": "eigen", "title": "Karte", "area": "software", "days": 3}
    made = editor.post(TEMPLATES, json=template("ET-Vorlage", own), headers=HEADERS)
    assert made.status_code == 201, made.text
    url = f"{TEMPLATES}/{made.json()['id']}"
    assert editor.post(TEMPLATES, json=template("et-vorlage"), headers=HEADERS).status_code == 409
    early = template("ET-Zu früh", {**own, "days": 20, "needs_account": True})
    assert editor.post(TEMPLATES, json=early, headers=HEADERS).status_code == 422

    # Laufende Eintritte behalten ihre Aufgaben
    entry = create(db, template_id=made.json()["id"])
    assert editor.put(url, json=template("ET-Vorlage"), headers=HEADERS).status_code == 200
    kept = editor.get(f"{BASE}/{entry['id']}").json()
    assert {area["area"] for area in kept["areas"]} == {"lizenz", "bestand", "software"}

    licenses = client("Lizenzen.Verwaltung")
    assert licenses.get(TEMPLATES).status_code == 200
    assert licenses.put(url, json=template("ET-Fremd"), headers=HEADERS).status_code == 403
    assert licenses.delete(url, headers=HEADERS).status_code == 403
    assert editor.delete(url, headers=HEADERS).status_code == 200
    assert editor.delete(url, headers=HEADERS).status_code == 404
    gone = client().post(
        BASE,
        json=body(db, place(db, "ET-9").id, template_id=made.json()["id"], confirm_duplicate=True),
        headers=HEADERS,
    )
    assert gone.status_code == 409


@pytest.mark.db
def test_last_template_stays(db: Session) -> None:
    """Der Test löscht die mitgelieferten Vorlagen und stellt sie danach wieder her."""
    seeds = [
        {"id": row.id, "name": row.name, "steps": row.steps}
        for row in db.scalars(select(InventoryEntryTemplate).order_by(InventoryEntryTemplate.id))
    ]
    editor = client("Bestand.Editor")
    try:
        codes = [
            editor.delete(f"{TEMPLATES}/{seed['id']}", headers=HEADERS).status_code
            for seed in seeds
        ]
        assert codes == [200, 200, 409]
    finally:
        db.rollback()
        db.execute(delete(InventoryEntryTemplate))
        db.add_all(InventoryEntryTemplate(**seed) for seed in seeds)
        db.commit()


# --- Umfeld -------------------------------------------------------------------------------


@pytest.mark.db
def test_position_with_open_entry_stays(db: Session) -> None:
    entry = create(db)
    editor = client("Bestand.Editor")
    url = f"/api/inventory/positions/{entry['position']['id']}"
    refused = editor.delete(url, headers=HEADERS)
    assert refused.status_code == 409
    assert "Eintritt" in refused.json()["detail"]
    post(editor, f"{entry['id']}/cancel")
    assert editor.delete(url, headers=HEADERS).status_code == 200
    assert editor.get(f"{BASE}/{entry['id']}").json()["position"] is None


def bell(db: Session, days: int = 0) -> list[tuple[str, str, tuple[str, ...] | None]]:
    db.expire_all()
    return [
        (event.kind, event.title, event.roles)
        for event in inventory_notifications(db, make_settings(), now_utc() + timedelta(days=days))
        if event.kind.startswith("bestand.eintritt")
    ]


@pytest.mark.db
def test_tasks_and_bell(db: Session) -> None:
    day = local_day(now_utc()) + timedelta(days=40)
    while day.weekday() != 2:  # Mittwoch: Der Arbeitstag davor ist der Kalendertag davor
        day += timedelta(days=1)
    left = (day - local_day(now_utc())).days
    entry = create(db, first_day=day.isoformat())
    [(kind, title, roles)] = bell(db)
    assert kind == "bestand.eintritt_neu"
    assert set(roles or ()) == {"Bestand.Editor", "Lizenzen.Verwaltung", "Software.Manager"}
    assert "Ina" not in title and "Beispiel" not in title

    # Ohne Konto kann die Software noch nichts tun: weder Aufgabe noch Glocke
    links = [t["link"] for t in client("Software.Manager").get("/api/tasks").json()["tasks"]]
    assert "/bestand/eintritte?ansicht=dein" not in links
    mine = [
        t
        for t in client("Lizenzen.Verwaltung").get("/api/tasks").json()["tasks"]
        if t["area"] == "Eintritte"
    ]
    assert [(t["count"], t["group"]) for t in mine] == [(1, "stapel")]

    first = bell(db, left)
    assert any("noch kein Konto" in title for _, title, _ in first)
    assert not any(roles == ("Software.Manager",) for _, _, roles in first)
    post(client(), f"{entry['id']}/account", {"oid": OID})
    eve = bell(db, left - 1)
    assert ("Software.Manager",) in [
        roles for _, title, roles in eve if title.startswith("Nächster Arbeitstag")
    ]
    assert not any("kein Konto" in title for _, title, _ in bell(db, left))


@pytest.mark.db
def test_closed_entries_are_forgotten_after_a_year(db: Session) -> None:
    entry = create(db)
    post(client(), f"{entry['id']}/cancel")
    row = db.get(InventoryEntry, entry["id"])
    assert row is not None and row.closed_at is not None
    closed = row.closed_at
    forget_old_entries(db, closed + timedelta(days=364))
    db.commit()
    assert db.scalar(select(InventoryEntry.id)) == entry["id"]
    forget_old_entries(db, closed + timedelta(days=366))
    db.commit()
    assert db.scalar(select(InventoryEntry.id)) is None
    assert db.scalar(select(InventoryEntryTask.id)) is None


@pytest.mark.db
def test_position_history_names_the_entry(db: Session) -> None:
    entry = create(db)
    texts = db.scalars(
        select(InventoryEvent.text).where(InventoryEvent.position_id == entry["position"]["id"])
    ).all()
    assert any(text.startswith("Eintritt: ") for text in texts)


# --- Angriffe und Sonderfälle aus der Nachprüfung -------------------------------------------


@pytest.mark.db
def test_wrong_account_reopens_its_tasks(db: Session) -> None:
    """Sonst hätte die falsche Person Lizenz und Zugänge und die richtige nichts."""
    entry = create(db)
    everyone = client()
    entry = post(everyone, f"{entry['id']}/account", {"oid": OID}).json()
    for item in entry["tasks"]:
        if item["kind"] not in ("konto", "stelle"):
            entry = post(everyone, f"{entry['id']}/tasks/{item['id']}/done").json()
    assert entry["state"] == "abgeschlossen"
    back = post(everyone, f"{entry['id']}/account/undo").json()
    assert back["state"] == "offen"
    assert task(back, "lizenz")["done_at"] is None and task(back, "geraete")["done_at"] is None
    # Was ohne Konto geht, bleibt erledigt
    own = next(row for row in back["tasks"] if row["title"] == "Arbeitsplatz einrichten")
    assert own["done_at"] is not None


@pytest.mark.db
def test_undo_waits_for_the_open_issue(db: Session) -> None:
    spot = place(db)
    entry = create(db, spot.id)
    everyone = client()
    post(everyone, f"{entry['id']}/account", {"oid": OID})
    issue = InventoryIssue(
        number="ET-A1",
        reason="neu",
        confirm_method="unterschrift",
        person_oid=OID,
        person_name="Ina Beispiel",
        position_id=spot.id,
    )
    db.add(issue)
    db.commit()
    try:
        blocked = post(everyone, f"{entry['id']}/account/undo")
        assert blocked.status_code == 409
        assert "ET-A1" in blocked.json()["detail"]
    finally:
        db.delete(issue)
        db.commit()


@pytest.mark.db
def test_software_roles_do_not_see_the_position(db: Session) -> None:
    entry = create(db, place(db, "ET-GEHEIM").id)
    other = place(db, "ET-NEU")
    moved = {key: value for key, value in body(db, other.id).items() if key not in ("template_id",)}
    assert client().put(f"{BASE}/{entry['id']}", json=moved, headers=HEADERS).status_code == 200
    reader = client("Software.Reader")
    detail = reader.get(f"{BASE}/{entry['id']}")
    assert detail.json()["position"] is None
    assert "ET-NEU" not in detail.text and "ET-GEHEIM" not in detail.text
    assert "ET-NEU" not in reader.get(BASE).text
    assert client("Lizenzen.Verwaltung").get(f"{BASE}/{entry['id']}").json()["position"]


@pytest.mark.db
def test_invisible_characters_are_refused(db: Session) -> None:
    spot = place(db)
    for name in ("\u200b", "Ina\u200b", "In\u00ada", "\ufeffIna"):
        answer = client().post(BASE, json=body(db, spot.id, first_name=name), headers=HEADERS)
        assert answer.status_code == 422, repr(name)
    hidden = client().post(TEMPLATES, json=template("ET-\u200b"), headers=HEADERS)
    assert hidden.status_code == 422


@pytest.mark.db
def test_late_entry_can_still_change(db: Session) -> None:
    """Der erste Tag zählt nur, wenn ihn jemand ändert."""
    entry = create(db)
    long_ago = local_day(now_utc()) - timedelta(days=40)
    db.execute(update(InventoryEntry).values(first_day=long_ago))
    db.commit()
    data = body(db, entry["position"]["id"], first_day=long_ago.isoformat())
    data["lead"] = {"oid": OTHER, "name": "Udo Muster"}
    url = f"{BASE}/{entry['id']}"
    assert client().put(url, json=data, headers=HEADERS).status_code == 200
    data["first_day"] = (long_ago - timedelta(days=1)).isoformat()
    assert client().put(url, json=data, headers=HEADERS).status_code == 422
    # Andere Aufteilung desselben Namens geht nicht verloren
    data = {**data, "first_day": long_ago.isoformat(), "first_name": "Ina B", "last_name": "eta"}
    assert client().put(url, json=data, headers=HEADERS).json()["last_name"] == "eta"
    data = {**data, "first_name": "Ina", "last_name": "B eta"}
    assert client().put(url, json=data, headers=HEADERS).json()["last_name"] == "B eta"


@pytest.mark.db
def test_one_open_entry_per_position_and_account(db: Session) -> None:
    spot = place(db)
    everyone = client()
    first = create(db, spot.id)
    first = post(everyone, f"{first['id']}/account", {"oid": OID}).json()
    for item in first["tasks"]:
        if item["kind"] not in ("konto", "stelle"):
            first = post(everyone, f"{first['id']}/tasks/{item['id']}/done").json()
    db.refresh(spot)
    spot.person_oid = None
    db.commit()
    second = create(db, spot.id)
    done = task(first, "lizenz")["id"]
    assert post(everyone, f"{first['id']}/tasks/{done}/reopen").status_code == 409
    assert post(everyone, f"{first['id']}/account/undo").status_code == 409
    # Dasselbe Konto geht nicht in zwei offenen Eintritten
    assert post(everyone, f"{second['id']}/account", {"oid": OID}).json()["person_oid"] == OID
    db.refresh(spot)
    spot.person_oid = None
    db.commit()
    third = create(db, place(db, "ET-3").id, last_name="Zwei")
    again = post(everyone, f"{third['id']}/account", {"oid": OID})
    assert again.status_code == 409
    review = InventoryPositionReview(
        kind="gleiche_person",
        position_ids=[spot.id, third["position"]["id"]],
        detail={},
    )
    db.add(review)
    db.commit()
    try:
        merged = everyone.post(
            f"/api/stellenplan/reviews/{review.id}/zusammenfuehren",
            json={"keep_id": spot.id, "merge_id": third["position"]["id"]},
            headers=HEADERS,
        )
        assert merged.status_code == 409
        assert "offener Eintritt" in merged.json()["detail"]
    finally:
        db.delete(review)
        db.commit()


@pytest.mark.db
def test_unknown_department(db: Session) -> None:
    answer = client().post(
        BASE,
        json=body(db, None, new_position={"name": "Empfang", "department_id": 2_000_000_000}),
        headers=HEADERS,
    )
    assert answer.status_code == 422
