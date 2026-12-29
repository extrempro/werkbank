"""Migration 0204: Standorte der FortiGates."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db


def test_devices_survive_up_and_down(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    query = text("SELECT count(*) FROM plan_devices WHERE serial = 'M0204'")
    try:
        command.downgrade(cfg, "0204-1")
        assert "plan_gate_sites" not in inspect(engine).get_table_names()
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO plan_devices (serial, source) VALUES ('M0204', 'hand')"))
        command.upgrade(cfg, "0204")
        assert "plan_gate_sites" in inspect(engine).get_table_names()
        command.downgrade(cfg, "0204-1")
        with engine.connect() as conn:
            assert conn.scalar(query) == 1
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM plan_devices WHERE serial = 'M0204'"))
        engine.dispose()
