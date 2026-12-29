"""Migration 0201: aktive und passive Rack-Geräte, neue Arten."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db


def test_models_and_devices_survive_down_and_up(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    kind = text("SELECT kind FROM rack_models WHERE name = 'M0201'")
    try:
        command.downgrade(cfg, "0201")
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO rack_models (name, kind) VALUES ('M0201', 'fachboden')"))
        command.downgrade(cfg, "0200")
        columns = {column["name"] for column in inspect(engine).get_columns("rack_models")}
        assert "passive" not in columns
        # Die alte Version kennt die Art nicht: Das Modell bleibt, als „Sonstiges“
        with engine.connect() as conn:
            assert conn.scalar(kind) == "sonstiges"
        command.upgrade(cfg, "0201")
        with engine.connect() as conn:
            assert conn.scalar(kind) == "sonstiges"
            passive = text("SELECT passive FROM rack_models WHERE name = 'M0201'")
            assert conn.scalar(passive) is False
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM rack_models WHERE name = 'M0201'"))
        engine.dispose()
