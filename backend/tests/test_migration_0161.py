"""Migration 0161: Software an öffentlichen Adressen und eigener Verlauf."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def test_column_and_table_up_and_down(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(alembic_cfg, "0160")
        inspector = inspect(engine)
        assert "net_ip_history" not in inspector.get_table_names()
        assert "software_id" not in {c["name"] for c in inspector.get_columns("net_ip_addresses")}
        command.upgrade(alembic_cfg, "head")
        inspector = inspect(engine)
        assert "net_ip_history" in inspector.get_table_names()
        assert "software_id" in {c["name"] for c in inspector.get_columns("net_ip_addresses")}
    finally:
        command.upgrade(alembic_cfg, "head")
        engine.dispose()
