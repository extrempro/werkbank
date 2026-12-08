# ruff: noqa: F811  (Fixtures aus test_tickets)
"""Tickets: Kategorien, Lösungsarten und Bereiche löschen (mit Ersatz bzw. nur ohne Tickets)."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_tickets import BASE, SETTINGS, areas, client_for, db, new_ticket  # noqa: F401
from werkbank.modules.tickets.models import TicketArea, TicketAudit, TicketCategory


def test_delete_category_with_and_without_replacement(db: Session, areas: dict[str, int]) -> None:
    ina = client_for("Ina Beispiel")
    url = f"{SETTINGS}/areas/{areas['it']}/categories"
    for name in ("Drucker", "Hardware", "Leer"):
        cats = ina.post(url, json={"name": name}).json()
    ids = {c["name"]: c["id"] for c in cats}
    ticket = new_ticket(client_for("Max Muster"), areas["it"], category_id=ids["Drucker"])
    listed = {c["name"]: c["tickets"] for c in ina.get(url).json()}
    assert listed == {"Drucker": 1, "Hardware": 0, "Leer": 0}
    # Ungenutzt: direkt löschen
    left = ina.delete(f"{url}/{ids['Leer']}").json()
    assert [c["name"] for c in left] == ["Drucker", "Hardware"]
    # Genutzt: nur mit Ersatz aus demselben Bereich
    blocked = ina.delete(f"{url}/{ids['Drucker']}")
    assert blocked.status_code == 409 and "1 Ticket hat" in blocked.json()["detail"]
    other = client_for("Hans Haus").post(
        f"{SETTINGS}/areas/{areas['ht']}/categories", json={"name": "Heizung"}
    )
    foreign = other.json()[0]["id"]
    for bad in (foreign, ids["Drucker"]):
        response = ina.delete(f"{url}/{ids['Drucker']}", params={"replacement": bad})
        assert response.status_code == 422
    done = ina.delete(f"{url}/{ids['Drucker']}", params={"replacement": ids["Hardware"]})
    assert done.status_code == 200 and [c["name"] for c in done.json()] == ["Hardware"]
    after = client_for("Max Muster").get(f"{BASE}/{ticket['number']}").json()
    assert after["category"] == "Hardware"
    assert "Kategorie „Drucker“ wurde gelöscht, jetzt „Hardware“." in [
        e["body"] for e in after["entries"]
    ]
    audit = db.scalar(select(TicketAudit).where(TicketAudit.action == "kategorie_geloescht"))
    assert audit is not None
    assert set(db.scalars(select(TicketCategory.name))) == {"Hardware", "Heizung"}
    # Mitglieder dürfen nicht löschen
    assert client_for("Max Muster").delete(f"{url}/{ids['Hardware']}").status_code == 404


def test_delete_solution_type_with_replacement(db: Session, areas: dict[str, int]) -> None:
    ina = client_for("Ina Beispiel")
    url = f"{SETTINGS}/areas/{areas['it']}/solution-types"
    for name in ("Neu gestartet", "Ersetzt"):
        kinds = ina.post(url, json={"name": name}).json()
    ids = {k["name"]: k["id"] for k in kinds}
    max_ = client_for("Max Muster")
    ticket = new_ticket(max_, areas["it"])
    solved = max_.patch(
        f"{BASE}/{ticket['number']}",
        json={
            "expected_status": ticket["status"],
            "expected_assignee_oid": None,
            "status": "solved",
            "solution": {"type_id": ids["Neu gestartet"], "text": ""},
        },
    )
    assert solved.status_code == 200, solved.text
    assert {k["name"]: k["tickets"] for k in ina.get(url).json()}["Neu gestartet"] == 1
    assert ina.delete(f"{url}/{ids['Neu gestartet']}").status_code == 409
    done = ina.delete(f"{url}/{ids['Neu gestartet']}", params={"replacement": ids["Ersetzt"]})
    assert [k["name"] for k in done.json()] == ["Ersetzt"]
    assert ina.delete(f"{url}/{ids['Ersetzt']}", params={"replacement": 999}).status_code == 422


def test_delete_area_only_without_tickets(db: Session, areas: dict[str, int]) -> None:
    manager = client_for("Vera Verwaltung", ["Tickets.Verwaltung"])
    overview = {a["name"]: a for a in manager.get(SETTINGS).json()["areas"]}
    assert overview["Haustechnik"]["tickets"] == 0
    new_ticket(client_for("Max Muster"), areas["it"])
    assert {a["name"]: a for a in manager.get(SETTINGS).json()["areas"]}["IT"]["tickets"] == 1
    url = f"{SETTINGS}/areas"
    # Nur die Ticket-Verwaltung, nur mit richtigem Namen, nur ohne Tickets
    assert (
        client_for("Ina Beispiel").delete(f"{url}/{areas['ht']}", params={"name": "Haustechnik"})
    ).status_code == 403
    assert manager.delete(f"{url}/{areas['ht']}", params={"name": "Haus"}).status_code == 422
    blocked = manager.delete(f"{url}/{areas['it']}", params={"name": "IT"})
    assert blocked.status_code == 409 and "Deaktiviere" in blocked.json()["detail"]
    client_for("Hans Haus").post(
        f"{SETTINGS}/areas/{areas['ht']}/categories", json={"name": "Heizung"}
    )
    gone = manager.delete(f"{url}/{areas['ht']}", params={"name": " haustechnik "})
    assert gone.status_code == 200 and gone.json() == {"id": areas["ht"]}
    assert db.get(TicketArea, areas["ht"]) is None
    assert db.scalar(select(TicketCategory).where(TicketCategory.area_id == areas["ht"])) is None
    audit = db.scalar(select(TicketAudit).where(TicketAudit.action == "bereich_geloescht"))
    assert audit is not None and audit.details["name"] == "Haustechnik"
    assert manager.delete(f"{url}/{areas['ht']}", params={"name": "Haustechnik"}).status_code == 404
