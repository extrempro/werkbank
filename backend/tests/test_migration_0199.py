"""Migration 0199: SSIDs und Betrieb der Access Points."""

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
    query = text("SELECT count(*) FROM plan_devices WHERE serial = 'M0199'")
    try:
        command.downgrade(cfg, "0199-1")
        assert "plan_ssids" not in inspect(engine).get_table_names()
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO plan_devices (serial, source) VALUES ('M0199', 'hand')"))
        command.upgrade(cfg, "0199")
        assert "plan_ssids" in inspect(engine).get_table_names()
        command.downgrade(cfg, "0199-1")
        with engine.connect() as conn:
            assert conn.scalar(query) == 1
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM plan_devices WHERE serial = 'M0199'"))
        engine.dispose()
