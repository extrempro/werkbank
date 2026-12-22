"""Migration 0159: Tabellen für DNS-Zonen; Einstellungen des Abgleichs ziehen aus NetBox um."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def test_settings_move_and_tables(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(alembic_cfg, "0158")
        assert "net_zones" not in inspect(engine).get_table_names()
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM app_settings WHERE key IN ('netbox', 'netz.dns')"))
            conn.execute(
                text(
                    "INSERT INTO app_settings (key, value, updated_at) VALUES ('netbox', "
                    "CAST(:v AS jsonb), now())"
                ),
                {
                    "v": '{"enabled": true, "url": "https://netbox.example.com", '
                    '"token_encrypted": "x", "resolver": "quad9", "compare_ttl": false}'
                },
            )
        command.upgrade(alembic_cfg, "0159")
        tables = inspect(engine).get_table_names()
        assert "net_zones" in tables and "net_records" in tables
        with engine.begin() as conn:
            moved = conn.execute(
                text("SELECT value FROM app_settings WHERE key = 'netz.dns'")
            ).scalar_one()
            assert moved == {"enabled": True, "resolver": "quad9", "compare_ttl": False}
            conn.execute(text("DELETE FROM app_settings WHERE key IN ('netbox', 'netz.dns')"))
        command.downgrade(alembic_cfg, "0158")
        assert "net_records" not in inspect(engine).get_table_names()
    finally:
        command.upgrade(alembic_cfg, "head")
    engine.dispose()
