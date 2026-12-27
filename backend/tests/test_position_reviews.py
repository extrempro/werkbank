"""Gemeinsamer Stellenplan: Vorgänge „Zusammenführung prüfen“."""

from collections.abc import Iterator

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_licensing import clean_positions
from tests.test_m365_api import ORIGIN, client_for
from werkbank.core.models import AuditLog
from werkbank.modules.inventory.models import (
    InventoryDepartment,
    InventoryDepartmentAlias,
    InventoryHardware,
    InventoryKind,
    InventoryPosition,
    InventoryPositionReview,
)
from werkbank.modules.licensing.models import LicPackage, LicPosition, LicPositionEvent, LicQuota

BASE = "/api/stellenplan/reviews"
HEADERS = {"Origin": ORIGIN}
OID = "88888888-0000-0000-0000-000000000001"


@pytest.fixture
def db(db_session: Session) -> Iterator[Session]:
    def clean() -> None:
        db_session.execute(delete(InventoryHardware).where(InventoryHardware.name == "SP-Gerät"))
        db_session.execute(delete(InventoryKind).where(InventoryKind.name == "SP-Art"))
        db_session.execute(delete(LicQuota))
        db_session.execute(delete(LicPositionEvent))
        db_session.execute(delete(LicPosition))
        db_session.execute(delete(LicPackage).where(LicPackage.name.like("SP %")))
        db_session.execute(delete(InventoryDepartmentAlias))
        clean_positions(db_session)
        db_session.commit()

    clean()
    yield db_session
    db_session.rollback()
    clean()


def _stelle(
    db: Session, number: str, oid: str | None = None, **values: object
) -> InventoryPosition:
    row = InventoryPosition(
        number=number,
        name=str(values.pop("name", "Sachbearbeitung")),
        person_oid=oid,
        person_name="Ina Beispiel" if oid == OID else ("Max Muster" if oid else ""),
        **values,
    )
    db.add(row)
    db.flush()
    return row


def _review(db: Session, kind: str, ids: list[int], **values: object) -> InventoryPositionReview:
    row = InventoryPositionReview(kind=kind, position_ids=ids, **values)
    db.add(row)
    db.commit()
    return row


def _package(db: Session, name: str, kind: str, group: str) -> LicPackage:
    pack = LicPackage(name=name, kind=kind, group_oid=group)
    db.add(pack)
    db.flush()
    return pack


@pytest.mark.db
def test_merge_two_positions(db: Session) -> None:
    keep = _stelle(db, "SP-1", OID, note="Bestand")
    other = _stelle(db, "SP-2", OID, staff_group="EG 9", note="Lizenz")
    kind = InventoryKind(name="SP-Art")
    db.add(kind)
    db.flush()
    db.add(InventoryHardware(kind_id=kind.id, name="SP-Gerät", position_id=other.id))
    e3 = _package(db, "SP E3", "basis", "99999999-0000-0000-0000-000000000001")
    f3 = _package(db, "SP F3", "basis", "99999999-0000-0000-0000-000000000002")
    extra = _package(db, "SP Zusatz", "zusatz", "99999999-0000-0000-0000-000000000003")
    db.flush()
    keep_lic = db.scalar(select(LicPosition).where(LicPosition.inventory_position_id == keep.id))
    other_lic = db.scalar(select(LicPosition).where(LicPosition.inventory_position_id == other.id))
    assert keep_lic is not None and other_lic is not None
    keep_lic.packages = [e3]
    other_lic.packages = [f3, extra]
    other_lic.group_label = "A"
    review = _review(db, "gleiche_person", [keep.id, other.id], detail={"person": "Ina Beispiel"})
    later = _review(db, "kostenstelle", [other.id], detail={"kostenstelle": "KST 1"})

    client = client_for(["Lizenzen.Verwaltung"], "sp-lizenz")
    listing = client.get(BASE).json()
    item = next(entry for entry in listing["items"] if entry["id"] == review.id)
    assert item["summary"].startswith("Ina Beispiel steht auf 2 Stellen")
    assert [ref["number"] for ref in item["positions"]] == ["SP-1", "SP-2"]
    assert item["positions"][1]["hardware"] == 1
    assert item["positions"][1]["packages"] == ["SP F3", "SP Zusatz"]
    assert {action["action"] for action in item["actions"]} == {"zusammenfuehren", "lassen"}
    assert listing["open_counts"] == {"gleiche_person": 1, "kostenstelle": 1}

    keep_id, other_id, review_id, later_id = keep.id, other.id, review.id, later.id
    url = f"{BASE}/{review_id}/zusammenfuehren"
    for bad in ({"keep_id": keep_id, "merge_id": keep_id}, {"keep_id": keep_id, "merge_id": 1}):
        assert client.post(url, json=bad, headers=HEADERS).status_code == 422
    done = client.post(url, json={"keep_id": keep_id, "merge_id": other_id}, headers=HEADERS)
    assert done.status_code == 200, done.text
    result = done.json()
    assert result["status"] == "erledigt" and result["actions"] == []
    assert "SP-2 in SP-1 zusammengeführt" in result["resolution"]
    assert "Basispaket „SP F3“" in result["resolution"]
    db.expire_all()
    assert db.get(InventoryPosition, other_id) is None
    merged = db.get(InventoryPosition, keep_id)
    assert merged is not None and merged.staff_group == "EG 9"
    assert merged.note == "Bestand · Lizenz"
    assert (
        db.scalar(select(InventoryHardware.position_id).where(InventoryHardware.name == "SP-Gerät"))
        == keep_id
    )
    lic = db.scalar(select(LicPosition).where(LicPosition.inventory_position_id == keep_id))
    assert lic is not None
    assert [pack.name for pack in lic.packages] == ["SP E3", "SP Zusatz"]
    assert lic.group_label == "A"
    # Der andere Vorgang zeigt jetzt auf die bleibende Stelle
    assert db.get(InventoryPositionReview, later_id).position_ids == [keep_id]  # type: ignore[union-attr]
    # Schon entschieden
    again = client.post(url, json={"keep_id": keep_id, "merge_id": other_id}, headers=HEADERS)
    assert again.status_code == 409
    assert (
        client.post(f"{BASE}/999999/lassen", json={"reason": "abc"}, headers=HEADERS).status_code
        == 404
    )


@pytest.mark.db
def test_department_rename_quotas_and_keep(db: Session) -> None:
    stelle = _stelle(db, "SP-3")
    target = InventoryDepartment(name="Abt Kasse")
    created = InventoryDepartment(name="Abt Firma A")
    db.add_all([target, created])
    db.flush()
    db.add(LicQuota(department_id=created.id, name="Aushilfen", amount=3))
    cost = _review(db, "kostenstelle", [stelle.id], detail={"kostenstelle": "Kasse Nord"})
    quotas = _review(
        db,
        "kontingente",
        [],
        department_id=created.id,
        detail={"organisation": "Firma A", "kontingente": 1},
    )
    person = _review(db, "gleiche_person", [stelle.id], detail={"person": "x"})
    client = client_for(["Bestand.Editor"], "sp-bestand")

    names = [row["name"] for row in client.get(f"{BASE}/departments").json()]
    assert "Abt Kasse" in names and "Abt Firma A" in names
    # Abteilung wählen und die Kostenstelle merken
    wrong = client.post(f"{BASE}/{cost.id}/umbenennen", json={"name": "X"}, headers=HEADERS)
    assert wrong.status_code == 422
    picked = client.post(
        f"{BASE}/{cost.id}/abteilung", json={"department_id": target.id}, headers=HEADERS
    ).json()
    assert picked["resolution"] == "Abteilung „Abt Kasse“ gesetzt und Kostenstelle gemerkt"
    db.expire_all()
    assert db.get(InventoryPosition, stelle.id).department_id == target.id  # type: ignore[union-attr]
    alias = db.scalar(select(InventoryDepartmentAlias))
    assert alias is not None and alias.key == "kasse nord" and alias.department_id == target.id

    # Kontingente: umbenennen geht nicht auf einen vorhandenen Namen
    clash = client.post(
        f"{BASE}/{quotas.id}/umbenennen", json={"name": "abt kasse"}, headers=HEADERS
    )
    assert clash.status_code == 409
    moved = client.post(
        f"{BASE}/{quotas.id}/kontingente", json={"department_id": target.id}, headers=HEADERS
    ).json()
    assert moved["resolution"] == "1 Kontingent(e) an „Abt Kasse“ gegeben"
    assert db.scalar(select(LicQuota.department_id)) == target.id

    # Nur eine Stelle: zusammenführen wird nicht angeboten; bewusst so lassen mit Grund
    listing = {entry["id"]: entry for entry in client.get(BASE).json()["items"]}
    assert [a["action"] for a in listing[person.id]["actions"]] == ["lassen"]
    short = client.post(f"{BASE}/{person.id}/lassen", json={"reason": "x"}, headers=HEADERS)
    assert short.status_code == 422
    kept = client.post(
        f"{BASE}/{person.id}/lassen", json={"reason": "Zwei Verträge"}, headers=HEADERS
    ).json()
    assert kept["status"] == "gelassen" and kept["resolution"] == "Zwei Verträge"
    assert client.get(BASE).json()["items"] == []
    done = client.get(BASE, params={"status": "erledigt"}).json()["items"]
    assert {entry["id"] for entry in done} == {cost.id, quotas.id, person.id}
    reopened = client.post(f"{BASE}/{person.id}/oeffnen", headers=HEADERS).json()
    assert reopened["status"] == "offen"
    assert client.post(f"{BASE}/{cost.id}/oeffnen", headers=HEADERS).status_code == 409

    # Mehrfach: bewusst so lassen
    body = {"ids": [person.id, cost.id], "reason": "Später klären"}
    preview = client.post(f"{BASE}/bulk/preview", json=body, headers=HEADERS).json()
    assert preview["affected"] == 1
    assert {"kind": "nicht_moeglich", "count": 1, "reason": "schon entschieden"} in preview[
        "groups"
    ]
    result = client.post(f"{BASE}/bulk/apply", json=body, headers=HEADERS).json()
    assert result == {"affected": 1, "unchanged": 0, "skipped": 1, "queued": False}
    exported = client.post(f"{BASE}/export", json={"status": "alle"}, headers=HEADERS)
    assert exported.status_code == 200
    actions = set(db.scalars(select(AuditLog.action).where(AuditLog.module == "bestand")))
    assert {"bestand.stellenplan_abteilung", "bestand.stellenplan_exportiert"} <= actions


@pytest.mark.db
def test_rights_and_task(db: Session) -> None:
    stelle = _stelle(db, "SP-4")
    _review(db, "kostenstelle", [stelle.id], detail={"kostenstelle": "X"})
    for roles in (["Bestand.Reader"], ["Lizenzen.Leser"], ["Tenant.Reader"]):
        other = client_for(roles, "sp-fremd")
        assert other.get(BASE).status_code == 403
        assert (
            other.post(f"{BASE}/1/lassen", json={"reason": "abc"}, headers=HEADERS).status_code
            == 403
        )
    lizenz = client_for(["Lizenzen.Verwaltung"], "sp-lizenz")
    task = next(
        t
        for t in lizenz.get("/api/tasks").json()["tasks"]
        if t["title"] == "Zusammenführung prüfen"
    )
    assert task["count"] == 1 and task["link"] == "/m365/lizenzverwaltung/zusammenfuehrung"
    assert (task["module"], task["area"]) == ("Microsoft 365", "Lizenzverwaltung")
    bestand = client_for(["Bestand.Editor"], "sp-bestand")
    task = next(
        t
        for t in bestand.get("/api/tasks").json()["tasks"]
        if t["title"] == "Zusammenführung prüfen"
    )
    assert task["link"] == "/bestand/stellen/zusammenfuehrung"
    assert (task["module"], task["area"]) == ("IT-Bestand", "Stellen")
    assert not [
        t
        for t in client_for(["Bestand.Reader"], "sp-leser").get("/api/tasks").json()["tasks"]
        if t["title"] == "Zusammenführung prüfen"
    ]


@pytest.mark.db
def test_find_and_merge_duplicates(db: Session) -> None:
    from werkbank.modules.inventory.duplicates import person_key

    assert person_key("Muster, Dr. Max") == person_key("Max von Muster") == "max muster"
    assert person_key("Max") == ""
    other_oid = "88888888-0000-0000-0000-000000000002"
    konto = _stelle(db, "SP-10", OID)  # Ina Beispiel mit Konto
    text = _stelle(db, "SP-11", person_text="Beispiel, Ina")
    swapped_a = _stelle(db, "SP-12", person_text="Hans Früher")
    swapped_b = _stelle(db, "SP-13", person_text="Früher Hans")
    first = _stelle(db, "SP-14", other_oid, person_upn="kai.alt@example.com")
    first.person_name = "Kai Konto"
    third_oid = "88888888-0000-0000-0000-000000000003"
    second = _stelle(db, "SP-15", third_oid)
    second.person_name = "Konto, Kai"
    _stelle(db, "SP-16", person_text="Eine Andere")
    db.commit()
    konto_id, first_id = konto.id, first.id
    client = client_for(["Bestand.Editor"], "sp-bestand")
    found = client.post(f"{BASE}/doppelte", headers=HEADERS)
    assert found.status_code == 200 and found.json() == {"created": 3}
    # Ein zweites Mal entstehen keine neuen Vorgänge
    assert client.post(f"{BASE}/doppelte", headers=HEADERS).json() == {"created": 0}
    items = client.get(BASE).json()["items"]
    by_ids = {tuple(sorted(p["id"] for p in item["positions"])): item for item in items}
    mixed = by_ids[tuple(sorted((konto.id, text.id)))]
    assert mixed["kind"] == "doppelt" and mixed["detail"]["grund"] == "konto_und_name"
    assert "einmal mit Konto" in mixed["summary"]
    assert by_ids[tuple(sorted((swapped_a.id, swapped_b.id)))]["detail"]["grund"] == "name"
    accounts = by_ids[tuple(sorted((first.id, second.id)))]
    assert accounts["detail"]["grund"] == "verschiedene_konten"

    # Zusammenführen: das Konto geht vor dem Namen, auch wenn die Stelle mit Namen bleibt
    done = client.post(
        f"{BASE}/{mixed['id']}/zusammenfuehren",
        json={"keep_id": text.id, "merge_id": konto.id},
        headers=HEADERS,
    )
    assert done.status_code == 200, done.text
    db.expire_all()
    kept = db.get(InventoryPosition, text.id)
    assert kept is not None and kept.person_oid == OID and kept.person_text == ""
    assert db.get(InventoryPosition, konto_id) is None
    # Verschiedene Konten: das der bleibenden Stelle bleibt, mit Hinweis
    done = client.post(
        f"{BASE}/{accounts['id']}/zusammenfuehren",
        json={"keep_id": second.id, "merge_id": first_id},
        headers=HEADERS,
    )
    assert done.status_code == 200, done.text
    assert "kai.alt@example.com" in done.json()["resolution"]
    db.expire_all()
    stays = db.get(InventoryPosition, second.id)
    assert stays is not None and stays.person_oid == third_oid


@pytest.mark.db
def test_similar_names_as_pairs(db: Session) -> None:
    from werkbank.modules.inventory.duplicates import person_key, similar_keys

    assert person_key("Muster, Max (Extern)") == "max muster"
    assert person_key("Muster, Max " + "(" * 50) == "max muster"
    assert similar_keys("anna muster", "anna beispiel maria muster")
    assert not similar_keys("anna muster", "anna muster")
    assert not similar_keys("anna muster", "maria muster")
    short = _stelle(db, "SP-20", OID)
    short.person_name = "Anna Muster"
    long_name = _stelle(db, "SP-21", person_text="Anna Maria Muster-Beispiel")
    other = _stelle(db, "SP-22", person_text="Maria Muster-Beispiel")
    extern = _stelle(db, "SP-23", person_text="Kai Konto")
    with_note = _stelle(db, "SP-24", "88888888-0000-0000-0000-000000000009")
    with_note.person_name = "Konto, Kai (Extern)"
    db.commit()
    client = client_for(["Bestand.Editor"], "sp-bestand")
    assert client.post(f"{BASE}/doppelte", headers=HEADERS).status_code == 200
    items = client.get(BASE).json()["items"]
    found = {tuple(sorted(p["id"] for p in item["positions"])): item for item in items}
    # Klammerzusatz zählt nicht: gleicher Name
    assert found[tuple(sorted((extern.id, with_note.id)))]["detail"]["grund"] == "konto_und_name"
    # Ähnliche Namen nur paarweise, keine Kette von Anna Muster zu Maria Muster-Beispiel
    first = found[tuple(sorted((short.id, long_name.id)))]
    assert first["detail"]["grund"] == "aehnlich"
    assert "„Anna Muster“ und „Anna Maria Muster-Beispiel“" in first["summary"]
    assert found[tuple(sorted((long_name.id, other.id)))]["detail"]["grund"] == "aehnlich"
    assert tuple(sorted((short.id, other.id))) not in found
    assert not any(len(key) > 2 for key in found)


@pytest.mark.db
def test_cost_center_once_for_all_and_without_positions(db: Session) -> None:
    """Eine Kostenstelle entscheidet man einmal, auch als Mehrfachaktion; ohne Stelle nicht."""
    first = _stelle(db, "SP-K1")
    second = _stelle(db, "SP-K2")
    third_pos = _stelle(db, "SP-K3")
    dept = InventoryDepartment(name="Abt Akademie")
    other_dept = InventoryDepartment(name="Abt Verwaltung")
    db.add_all([dept, other_dept])
    db.flush()
    a = _review(db, "kostenstelle", [first.id], detail={"kostenstelle": "Akademie"})
    b = _review(db, "kostenstelle", [second.id], detail={"kostenstelle": " akademie "})
    lone = _review(db, "kostenstelle", [], detail={"kostenstelle": "Verwaltung"})
    third = _review(db, "kostenstelle", [third_pos.id], detail={"kostenstelle": "Werkstatt"})
    person = _review(db, "gleiche_person", [first.id], detail={"person": "x"})
    client = client_for(["Bestand.Editor"], "sp-bestand")

    items = {r["id"]: r for r in client.get(BASE).json()["items"]}
    # Ohne Stelle kein „Abteilung wählen“; das fragt der nächste Abgleich
    assert "abteilung" not in {x["action"] for x in items[lone.id]["actions"]}
    nothing = client.post(
        f"{BASE}/{lone.id}/abteilung", json={"department_id": dept.id}, headers=HEADERS
    )
    assert nothing.status_code == 422
    assert items[a.id]["same_cost"] == 1
    picked = client.post(
        f"{BASE}/{a.id}/abteilung", json={"department_id": dept.id}, headers=HEADERS
    )
    assert picked.status_code == 200, picked.text
    db.expire_all()
    for row in (a, b):
        assert db.get(InventoryPositionReview, row.id).status == "erledigt"  # type: ignore[union-attr]
    assert db.get(InventoryPosition, first.id).department_id == dept.id  # type: ignore[union-attr]
    assert db.get(InventoryPosition, second.id).department_id == dept.id  # type: ignore[union-attr]
    assert (
        db.scalar(
            select(InventoryDepartmentAlias.department_id).where(
                InventoryDepartmentAlias.key == "akademie"
            )
        )
        == dept.id
    )
    again = client.post(
        f"{BASE}/{a.id}/abteilung", json={"department_id": dept.id}, headers=HEADERS
    )
    assert again.status_code == 409

    # Mehrfachaktion: nur Kostenstellen mit Stelle, sonst „geht nicht“
    body = {
        "ids": [lone.id, third.id, person.id],
        "action": "abteilung",
        "department_id": other_dept.id,
    }
    preview = client.post(f"{BASE}/bulk/preview", json=body, headers=HEADERS).json()
    assert preview["affected"] == 1
    assert {g["reason"] for g in preview["groups"] if g["kind"] == "nicht_moeglich"} == {
        "betrifft keine Kostenstelle",
        "keine Stelle mehr",
    }
    result = client.post(f"{BASE}/bulk/apply", json=body, headers=HEADERS).json()
    assert result["affected"] == 1
    db.expire_all()
    assert db.get(InventoryPositionReview, third.id).status == "erledigt"  # type: ignore[union-attr]
    assert db.get(InventoryPositionReview, lone.id).status == "offen"  # type: ignore[union-attr]
    assert db.get(InventoryPositionReview, person.id).status == "offen"  # type: ignore[union-attr]
    missing = {"ids": [person.id], "action": "abteilung"}
    assert client.post(f"{BASE}/bulk/preview", json=missing, headers=HEADERS).status_code == 422
    keep = {"ids": [person.id], "action": "lassen", "reason": ""}
    assert client.post(f"{BASE}/bulk/preview", json=keep, headers=HEADERS).status_code == 422
    audit = set(db.scalars(select(AuditLog.action)))
    assert any(action.endswith("stellenplan_mehrfach_abteilung") for action in audit)


@pytest.mark.db
def test_deleting_positions_tidies_reviews(db: Session) -> None:
    keep = _stelle(db, "SP-D1")
    gone = _stelle(db, "SP-D2")
    db.commit()
    pair = _review(db, "gleiche_person", [keep.id, gone.id], detail={"person": "x"})
    cost = _review(db, "kostenstelle", [gone.id], detail={"kostenstelle": "Werkstatt"})
    client = client_for(["Bestand.Editor"], "sp-bestand")
    removed = client.delete(f"/api/inventory/positions/{gone.id}", headers=HEADERS)
    assert removed.status_code == 200, removed.text
    db.expire_all()
    closed = db.get(InventoryPositionReview, pair.id)
    assert closed is not None
    assert (closed.status, closed.resolution, closed.position_ids) == (
        "erledigt",
        "Stelle gelöscht",
        [keep.id],
    )
    done = db.get(InventoryPositionReview, cost.id)
    assert done is not None
    assert (done.status, done.resolution, done.position_ids) == (
        "erledigt",
        "Keine Stelle mehr; die Kostenstelle fragt der nächste Abgleich ab",
        [],
    )


@pytest.mark.db
def test_review_findings_cost_center(db: Session) -> None:
    """Angriffstests aus der Nachprüfung (docs/security/asvs-l2.md, P128 bis P134)."""
    from concurrent.futures import ThreadPoolExecutor

    manual = InventoryDepartment(name="Abt Manuell")
    target = InventoryDepartment(name="Abt Ziel")
    db.add_all([manual, target])
    db.flush()
    free = _stelle(db, "SP-F1")
    owned = _stelle(db, "SP-F2", department_id=manual.id)
    one = _review(db, "kostenstelle", [free.id], detail={"kostenstelle": "KST Ölbau-1"})
    two = _review(db, "kostenstelle", [owned.id], detail={"kostenstelle": "kst ölbau 1"})
    # Schon gemerkter Schlüssel (z. B. vom Abgleich): kein Fehler, wird überschrieben
    db.add(InventoryDepartmentAlias(key="kst oelbau 1", list_name="alt", department_id=manual.id))
    db.commit()
    client = client_for(["Bestand.Editor"], "sp-bestand")
    # Mehrfachaktion nimmt die ganze Kostenstelle mit; Stellen mit Abteilung bleiben
    body = {"ids": [one.id], "action": "abteilung", "department_id": target.id}
    preview = client.post(f"{BASE}/bulk/preview", json=body, headers=HEADERS).json()
    assert preview["affected"] == 2
    befores = {s["before"] for s in preview["samples"]}
    assert "bleibt: Abt Manuell" in befores and "1 ohne Abteilung" in befores
    applied = client.post(f"{BASE}/bulk/apply", json=body, headers=HEADERS)
    assert applied.status_code == 200, applied.text
    assert applied.json()["affected"] == 2
    db.expire_all()
    assert db.get(InventoryPosition, free.id).department_id == target.id  # type: ignore[union-attr]
    assert db.get(InventoryPosition, owned.id).department_id == manual.id  # type: ignore[union-attr]
    assert db.get(InventoryPositionReview, two.id).status == "erledigt"  # type: ignore[union-attr]
    aliases = db.scalars(select(InventoryDepartmentAlias)).all()
    assert [(a.key, a.department_id) for a in aliases] == [("kst oelbau 1", target.id)]
    # Kennungen außerhalb des Zahlenbereichs: 422 statt 500
    huge = 99_999_999_999
    assert (
        client.post(
            f"{BASE}/{one.id}/abteilung", json={"department_id": huge}, headers=HEADERS
        ).status_code
        == 422
    )
    assert (
        client.post(
            f"{BASE}/bulk/preview",
            json={"ids": [huge], "action": "lassen", "reason": "abc"},
            headers=HEADERS,
        ).status_code
        == 422
    )
    assert client.post(f"{BASE}/2147483648/abteilung", json={}, headers=HEADERS).status_code == 422

    # Gleichzeitig entscheiden und Stelle löschen: nie 500
    for n in range(4):
        many = [_stelle(db, f"SP-R{n}-{i}") for i in range(30)]
        db.commit()
        review = _review(
            db, "kostenstelle", [p.id for p in many], detail={"kostenstelle": f"Rennen {n}"}
        )
        with ThreadPoolExecutor(2) as pool:
            decide = pool.submit(
                client.post,
                f"{BASE}/{review.id}/abteilung",
                json={"department_id": target.id},
                headers=HEADERS,
            )
            remove = pool.submit(
                client.delete, f"/api/inventory/positions/{many[7].id}", headers=HEADERS
            )
            codes = {decide.result().status_code, remove.result().status_code}
        assert 500 not in codes, codes


@pytest.mark.db
def test_license_bulk_delete_tidies_reviews(db: Session) -> None:
    keep = _stelle(db, "SP-L1")
    gone = _stelle(db, "SP-L2")
    db.commit()
    lic = db.scalar(select(LicPosition).where(LicPosition.inventory_position_id == gone.id))
    if lic is None:
        lic = LicPosition(inventory_position_id=gone.id)
        db.add(lic)
        db.commit()
    pair = _review(db, "gleiche_person", [keep.id, gone.id], detail={"person": "x"})
    client = client_for(["Lizenzen.Verwaltung"], "sp-lizenz")
    body = {"ids": [lic.id], "action": "loeschen"}
    result = client.post("/api/licensing/positions/bulk/apply", json=body, headers=HEADERS)
    assert result.status_code == 200, result.text
    db.expire_all()
    closed = db.get(InventoryPositionReview, pair.id)
    assert closed is not None and closed.status == "erledigt"
    assert closed.position_ids == [keep.id]


@pytest.mark.db
def test_reopen_without_position_closes(db: Session) -> None:
    """Wieder öffnen, wenn nichts mehr zu entscheiden ist: erledigt statt offen ohne Aktion."""
    stelle = _stelle(db, "SP-R1")
    db.commit()
    cost = _review(db, "kostenstelle", [stelle.id], detail={"kostenstelle": "Lager"})
    kept = _review(db, "kostenstelle", [stelle.id], detail={"kostenstelle": "Hof"})
    for row in (cost, kept):
        row.status = "gelassen"
    db.commit()
    client = client_for(["Bestand.Editor"], "sp-bestand")
    still = client.post(f"{BASE}/{kept.id}/oeffnen", headers=HEADERS)
    assert still.status_code == 200 and still.json()["status"] == "offen"
    removed = client.delete(f"/api/inventory/positions/{stelle.id}", headers=HEADERS)
    assert removed.status_code == 200, removed.text
    out = client.post(f"{BASE}/{cost.id}/oeffnen", headers=HEADERS)
    assert out.status_code == 200, out.text
    assert (out.json()["status"], out.json()["resolution"]) == (
        "erledigt",
        "Keine Stelle mehr; die Kostenstelle fragt der nächste Abgleich ab",
    )
    audit = set(db.scalars(select(AuditLog.action)))
    assert any(action.endswith("stellenplan_erledigt") for action in audit)
