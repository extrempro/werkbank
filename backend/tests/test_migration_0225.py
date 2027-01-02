"""Migration 0225: Gemeinsam genutzte Geräte haben weder Bereich noch Zuständige."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db


def test_existing_devices_stay_as_they_are(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    shared = text("SELECT shared FROM rack_devices WHERE name = 'Test 0225'")
    try:
        command.downgrade(cfg, "0224")
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO rack_devices (name, kind, units) VALUES ('Test 0225', 'blende', 1)"
                )
            )
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            assert conn.scalar(shared) is False
            conn.execute(text("UPDATE rack_devices SET shared = true WHERE name = 'Test 0225'"))
        # Der Rückweg behält das Gerät
        command.downgrade(cfg, "0224")
        command.upgrade(cfg, "head")
        with engine.connect() as conn:
            assert conn.scalar(shared) is False
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM rack_devices WHERE name = 'Test 0225'"))
        engine.dispose()
