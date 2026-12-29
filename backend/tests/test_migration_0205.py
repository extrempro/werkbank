"""Migration 0205: Zuständige Abteilung am Pflegebereich."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db


def test_areas_survive_up_and_down(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])

    def columns() -> set[str]:
        return {column["name"] for column in inspect(engine).get_columns("net_areas")}

    try:
        command.downgrade(cfg, "0204")
        assert "department_id" not in columns()
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO net_areas (name) VALUES ('Test 0205')"))
        command.upgrade(cfg, "0205")
        assert "department_id" in columns()
        # Vorhandene Bereiche bekommen keine Abteilung
        query = text("SELECT count(*) FROM net_areas WHERE name = 'Test 0205'")
        empty = text(
            "SELECT count(*) FROM net_areas WHERE name = 'Test 0205' AND department_id IS NULL"
        )
        with engine.connect() as conn:
            assert conn.scalar(empty) == 1
        command.downgrade(cfg, "0204")
        with engine.connect() as conn:
            assert conn.scalar(query) == 1
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM net_areas WHERE name = 'Test 0205'"))
        engine.dispose()
