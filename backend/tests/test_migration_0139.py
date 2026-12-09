"""Migration 0139: IT-Bestand und Lizenzverwaltung bekommen einen gemeinsamen Stellenplan."""

import os
from typing import Any

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Connection, create_engine, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

OID_A = "00000000-0000-4000-8000-00000000000a"
OID_B = "00000000-0000-4000-8000-00000000000b"
OID_C = "00000000-0000-4000-8000-00000000000c"
OID_D = "00000000-0000-4000-8000-00000000000d"


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def _clean(conn: Connection, *, old: bool = True) -> None:
    for table in (
        "lic_quota_members",
        "lic_quotas",
        "lic_cases",
        "lic_position_events",
        "lic_position_packages",
        "lic_positions",
        "lic_orgs",
        "inventory_workplace_positions",
        "inventory_events",
        "inventory_positions",
        "inventory_department_aliases",
        "inventory_departments",
    ):
        if old or table != "lic_orgs":
            conn.execute(text(f"DELETE FROM {table}"))  # noqa: S608
    conn.execute(text("DELETE FROM inventory_number_ranges WHERE key = 'stelle'"))


def _id(conn: Connection, sql: str, **params: Any) -> int:
    return int(conn.execute(text(sql + " RETURNING id"), params).scalar_one())


def _seed(conn: Connection) -> dict[str, int]:
    ids: dict[str, int] = {}
    ids["dept_it"] = _id(conn, "INSERT INTO inventory_departments (name) VALUES ('Verwaltung')")
    ids["dept_alias"] = _id(conn, "INSERT INTO inventory_departments (name) VALUES ('Werkstatt')")
    conn.execute(
        text(
            "INSERT INTO inventory_department_aliases (key, list_name, department_id)"
            " VALUES ('ws technik', 'WS Technik', :d)"
        ),
        {"d": ids["dept_alias"]},
    )
    conn.execute(
        text(
            "INSERT INTO inventory_number_ranges (key, prefix, next_value)"
            " VALUES ('stelle', 'ST-', 2)"
        )
    )

    def inv(number: str, name: str, oid: str | None, dept: int | None = None) -> int:
        return _id(
            conn,
            "INSERT INTO inventory_positions (number, name, department_id, person_oid,"
            " person_name, person_upn, note) VALUES (:n, :name, :d, :oid, :pn, '', 'IT')",
            n=number,
            name=name,
            d=dept,
            oid=oid,
            pn=f"Person {oid[-1]}" if oid else "",
        )

    ids["inv_a"] = inv("ST-001", "Sachbearbeitung", OID_A, ids["dept_it"])
    ids["inv_b"] = inv("ST-002", "Leitung", OID_B)
    ids["inv_manual"] = inv("ST-003", "Empfang", None)
    ids["inv_conflict"] = inv("ST-004", "Technik", OID_C)
    ids["inv_d1"] = inv("ST-010", "Disposition", OID_D)
    ids["inv_d2"] = inv("ST-011", "Disposition", OID_D)
    ids["org"] = _id(conn, "INSERT INTO lic_orgs (name, mode) VALUES ('Firma A', 'kontingente')")
    ids["org_dept"] = _id(conn, "INSERT INTO lic_orgs (name) VALUES ('Verwaltung')")

    def lic(title: str, **values: Any) -> int:
        row = {
            "org": ids["org"],
            "title": title,
            "sg": values.get("staff_group", ""),
            "cc": values.get("cost_center", ""),
            "dep": values.get("department", ""),
            "oid": values.get("oid"),
            "pn": values.get("person_name", ""),
            "pt": values.get("person_text", ""),
            "note": values.get("note", ""),
            "inv": values.get("inv"),
        }
        return _id(
            conn,
            "INSERT INTO lic_positions (org_id, title, staff_group, cost_center, department,"
            " person_oid, person_name, person_upn, person_text, note, inventory_position_id)"
            " VALUES (:org, :title, :sg, :cc, :dep, :oid, :pn, '', :pt, :note, :inv)",
            **row,
        )

    # Dieselbe Person: zusammenführen
    ids["lic_a"] = lic("SB Lizenz", oid=OID_A, person_name="Person a", staff_group="EG 9", note="L")
    # Von Hand verknüpft, Stelle ohne Person: zusammenführen, Person kommt dazu
    ids["lic_manual"] = lic("Empfang", oid=OID_B, person_name="Person b", inv=ids["inv_manual"])
    # Verknüpfung widerspricht der Person: neue Stelle und Vorgang
    ids["lic_conflict"] = lic("Technik", oid=OID_A, person_name="Person a", inv=ids["inv_conflict"])
    # Nur Lizenz, Kostenstelle über Alias, Name als Text
    ids["lic_text"] = lic("Bühne", cost_center="WS-Technik", person_text="Ina Beispiel")
    # Nur Lizenz, Kostenstelle unbekannt
    ids["lic_unknown"] = lic("Kasse", cost_center="Kasse Nord")
    conn.execute(
        text("INSERT INTO lic_quotas (org_id, name, amount) VALUES (:o, 'Aushilfen', 5)"),
        {"o": ids["org"]},
    )
    conn.execute(
        text("INSERT INTO lic_quotas (org_id, name, amount) VALUES (:o, 'Praktikum', 2)"),
        {"o": ids["org_dept"]},
    )
    return ids


def test_merges_stellen_and_creates_reviews(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    command.downgrade(alembic_cfg, "0138")
    try:
        with engine.begin() as conn:
            _clean(conn)
            ids = _seed(conn)
        command.upgrade(alembic_cfg, "0139")
        with engine.begin() as conn:
            stellen = {
                row.id: row
                for row in conn.execute(
                    text(
                        "SELECT p.id, p.number, p.name, p.department_id, p.person_oid,"
                        " p.person_text, p.staff_group, p.note, l.id AS lic_id"
                        " FROM inventory_positions p"
                        " JOIN lic_positions l ON l.inventory_position_id = p.id"
                    )
                )
            }
            by_lic = {row.lic_id: row for row in stellen.values()}
            reviews = conn.execute(
                text(
                    "SELECT kind, position_ids, department_id, detail"
                    " FROM inventory_position_reviews ORDER BY id"
                )
            ).all()
            quotas: dict[str, int] = dict(
                conn.execute(text("SELECT name, department_id FROM lic_quotas")).all()
            )
            depts: dict[str, int] = dict(
                conn.execute(text("SELECT name, id FROM inventory_departments")).all()
            )
            next_value = conn.execute(
                text("SELECT next_value FROM inventory_number_ranges WHERE key = 'stelle'")
            ).scalar_one()
            events = conn.execute(text("SELECT count(*) FROM lic_position_events")).scalar_one()
            _clean(conn, old=False)
    finally:
        command.upgrade(alembic_cfg, "head")

    # Jede Stelle hat genau einen Lizenz-Teil; keine Stelle ist verloren gegangen
    assert len(stellen) == 6 + 3
    merged = by_lic[ids["lic_a"]]
    assert merged.id == ids["inv_a"]
    assert merged.name == "Sachbearbeitung"
    assert merged.staff_group == "EG 9"
    assert merged.note == "IT · L"
    manual = by_lic[ids["lic_manual"]]
    assert manual.id == ids["inv_manual"]
    assert manual.person_oid == OID_B
    conflict = by_lic[ids["lic_conflict"]]
    assert conflict.id != ids["inv_conflict"]
    assert conflict.number == "ST-005"
    text_row = by_lic[ids["lic_text"]]
    assert text_row.department_id == ids["dept_alias"]
    assert text_row.person_text == "Ina Beispiel"
    assert text_row.person_oid is None
    unknown = by_lic[ids["lic_unknown"]]
    assert unknown.department_id is None
    assert {row.number for row in stellen.values()} >= {"ST-005", "ST-006", "ST-007"}
    assert next_value == 8
    assert events == 5

    kinds = [row.kind for row in reviews]
    assert kinds.count("verknuepfung") == 1
    assert kinds.count("kostenstelle") == 1
    assert kinds.count("kontingente") == 1
    # Person A (widersprechende Verknüpfung), B (von Hand verknüpft) und D (zwei Stellen)
    assert kinds.count("gleiche_person") == 3
    link = next(row for row in reviews if row.kind == "verknuepfung")
    assert link.position_ids == [ids["inv_conflict"], conflict.id]
    cost = next(row for row in reviews if row.kind == "kostenstelle")
    assert cost.detail["kostenstelle"] == "Kasse Nord"
    assert cost.position_ids == [unknown.id]
    same_d = next(
        row for row in reviews if row.kind == "gleiche_person" and row.detail["oid"] == OID_D
    )
    assert same_d.position_ids == [ids["inv_d1"], ids["inv_d2"]]
    # Kontingente: „Verwaltung“ gibt es als Abteilung, „Firma A“ wird neu angelegt
    assert quotas["Praktikum"] == ids["dept_it"]
    assert quotas["Aushilfen"] == depts["Firma A"]
    quota_review = next(row for row in reviews if row.kind == "kontingente")
    assert quota_review.department_id == depts["Firma A"]
    assert quota_review.detail == {"organisation": "Firma A", "kontingente": 1}
