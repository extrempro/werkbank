"""Migration 0183: Vorhandene Namen gelten als bekannt, zurück bleiben die Vorlagen lesbar."""

import json
import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from tests.conftest import BACKEND_DIR
from werkbank.modules.inventory.entry_links import name_mark

pytestmark = pytest.mark.db

NAME = "Test 0183"


def test_known_names_and_way_back(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    position = text(
        "INSERT INTO inventory_positions (number, name, person_text) VALUES (:number, :name, :who)"
    )
    try:
        command.downgrade(cfg, "0182")
        with engine.begin() as conn:
            conn.execute(position, {"number": "T183-1", "name": NAME, "who": "Änne Beispiel"})
            conn.execute(position, {"number": "T183-2", "name": NAME, "who": ""})
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            marks = conn.scalars(
                text(
                    "SELECT entry_declined FROM inventory_positions WHERE name = :name "
                    "ORDER BY number"
                ),
                {"name": NAME},
            ).all()
            assert marks == [name_mark("Änne Beispiel"), ""]
            steps = [
                {"id": "a", "kind": "konto", "title": "Konto"},
                {"id": "b", "kind": "software", "title": "CAD", "quota_id": 7},
            ]
            conn.execute(
                text(
                    "INSERT INTO inventory_entry_templates (name, steps) "
                    "VALUES (:name, CAST(:steps AS jsonb))"
                ),
                {"name": NAME, "steps": json.dumps(steps)},
            )
        command.downgrade(cfg, "0182")
        with engine.begin() as conn:
            back = conn.scalar(
                text("SELECT steps FROM inventory_entry_templates WHERE name = :name"),
                {"name": NAME},
            )
        # Die alte Version kennt keine Software-Aufgaben: Sie werden zu eigenen
        assert [(step["id"], step["kind"]) for step in back] == [("a", "konto"), ("b", "eigen")]
        assert not any("quota_id" in step for step in back)
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            for statement in (
                "DELETE FROM inventory_positions WHERE name = :name",
                "DELETE FROM inventory_entry_templates WHERE name = :name",
            ):
                conn.execute(text(statement), {"name": NAME})
        engine.dispose()
