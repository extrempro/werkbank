"""Migration 0169: Tabellen für interne Netze."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

TABLES = {"net_areas", "net_area_grants", "net_subnets", "net_hosts", "net_subnet_history"}


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def test_tables_up_and_down(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(alembic_cfg, "0168")
        assert not TABLES & set(inspect(engine).get_table_names())
        command.upgrade(alembic_cfg, "head")
        assert set(inspect(engine).get_table_names()) >= TABLES
    finally:
        command.upgrade(alembic_cfg, "head")
        engine.dispose()


def test_way_back_leaves_nothing(migrated_db: None, alembic_cfg: Config) -> None:
    """Zurück auf 0168: ohne Stufe „Verwalten“ und Verlauf interner Adressen."""
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO permission_profiles (name, levels) "
                    """VALUES ('M0169', '{"netz": 3, "budget": 1}')"""
                )
            )
            connection.execute(
                text(
                    "INSERT INTO net_subnets (cidr, version, name) VALUES ('10.77.0.0/24', 4, 'x')"
                )
            )
            for address in ("10.77.0.5", "203.0.113.77"):
                connection.execute(
                    text(
                        "INSERT INTO net_ip_history (address, action, changes) "
                        "VALUES (:address, 'eingetragen', '[]')"
                    ),
                    {"address": address},
                )
        command.downgrade(alembic_cfg, "0168")
        with engine.begin() as connection:
            levels = connection.scalar(
                text("SELECT levels FROM permission_profiles WHERE name = 'M0169'")
            )
            assert levels == {"netz": 2, "budget": 1}
            left = connection.scalars(text("SELECT address FROM net_ip_history")).all()
            assert "203.0.113.77" in left and "10.77.0.5" not in left
    finally:
        command.upgrade(alembic_cfg, "head")
        with engine.begin() as connection:
            connection.execute(text("DELETE FROM permission_profiles WHERE name = 'M0169'"))
            connection.execute(text("DELETE FROM net_ip_history WHERE address = '203.0.113.77'"))
        engine.dispose()
