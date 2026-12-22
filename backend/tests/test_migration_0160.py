"""Migration 0160: Tabellen für öffentliche IP-Adressen."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

TABLES = {"net_ip_blocks", "net_ip_addresses", "net_ip_external"}


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def test_tables_up_and_down(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(alembic_cfg, "0159")
        assert not TABLES & set(inspect(engine).get_table_names())
        command.upgrade(alembic_cfg, "head")
        assert set(inspect(engine).get_table_names()) >= TABLES
    finally:
        command.upgrade(alembic_cfg, "head")
        engine.dispose()
