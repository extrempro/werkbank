"""Migration 0174: Die zuständige Abteilung kommt aus der Stelle, gelöscht wird nichts."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

NAME = "Test 0174"


def test_departments_from_positions(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(cfg, "0173")
        with engine.begin() as conn:
            department = conn.scalar(
                text("INSERT INTO inventory_departments (name) VALUES (:name) RETURNING id"),
                {"name": NAME},
            )
            position = text(
                "INSERT INTO inventory_positions (number, name, department_id) "
                "VALUES (:number, 'Technik', :department) RETURNING id"
            )
            known = conn.scalar(position, {"number": "T174-1", "department": department})
            bare = conn.scalar(position, {"number": "T174-2", "department": None})
            for name, target in (("mit", known), ("ohne", bare), ("leer", None)):
                conn.execute(
                    text(
                        "INSERT INTO rack_devices (name, kind, units, fields, position_id) "
                        "VALUES (:name, 'server', 1, '{}', :position)"
                    ),
                    {"name": f"{NAME} {name}", "position": target},
                )
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            rows = conn.execute(
                text(
                    "SELECT department_id, position_id FROM rack_devices "
                    "WHERE name LIKE :name ORDER BY name"
                ),
                {"name": f"{NAME}%"},
            ).all()
            assert [tuple(row) for row in rows] == [
                (None, None),
                (department, known),
                (None, bare),
            ]
            changes = conn.scalars(
                text(
                    "SELECT h.changes FROM rack_history h JOIN rack_devices d "
                    "ON d.id = h.device_id WHERE d.name LIKE :name"
                ),
                {"name": f"{NAME}%"},
            ).all()
            change = {"feld": "Zuständig", "vorher": "T174-1 Technik", "nachher": NAME}
            assert changes == [[change]]
            # Eine abgelöste Stelle lässt sich löschen, die Abteilung bleibt eingetragen
            conn.execute(text("DELETE FROM inventory_positions WHERE id = :id"), {"id": known})
            left = conn.execute(
                text("SELECT department_id, position_id FROM rack_devices WHERE name = :name"),
                {"name": f"{NAME} mit"},
            ).one()
            assert tuple(left) == (department, None)
        command.downgrade(cfg, "0173")
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(
                text("DELETE FROM rack_devices WHERE name LIKE :name"), {"name": f"{NAME}%"}
            )
            conn.execute(text("DELETE FROM inventory_positions WHERE number LIKE 'T174-%'"))
            conn.execute(
                text("DELETE FROM inventory_departments WHERE name = :name"), {"name": NAME}
            )
        engine.dispose()
