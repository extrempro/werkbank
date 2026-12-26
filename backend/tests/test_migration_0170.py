"""Migration 0170: Racks & Kabel."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

TABLES = {
    "racks",
    "rack_devices",
    "rack_fields",
    "rack_history",
    "rack_models",
    "rack_port_groups",
    "rack_ports",
}


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def test_tables_up_and_down(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(alembic_cfg, "0169")
        assert not TABLES & set(inspect(engine).get_table_names())
        command.upgrade(alembic_cfg, "head")
        assert set(inspect(engine).get_table_names()) >= TABLES
    finally:
        command.upgrade(alembic_cfg, "head")
        engine.dispose()


def test_way_back_drops_the_right(migrated_db: None, alembic_cfg: Config) -> None:
    """Zurück auf 0169: ohne das Recht „Racks & Kabel“, das der alte Stand nicht kennt."""
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO permission_profiles (name, levels) "
                    """VALUES ('M0170', '{"racks": 3, "budget": 1}')"""
                )
            )
        command.downgrade(alembic_cfg, "0169")
        with engine.begin() as connection:
            levels = connection.scalar(
                text("SELECT levels FROM permission_profiles WHERE name = 'M0170'")
            )
            assert levels == {"budget": 1}
    finally:
        command.upgrade(alembic_cfg, "head")
        with engine.begin() as connection:
            connection.execute(text("DELETE FROM permission_profiles WHERE name = 'M0170'"))
        engine.dispose()
