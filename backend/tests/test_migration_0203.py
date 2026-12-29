"""Migration 0203: zugeordnete Gegenseiten von VPN-Tunneln, herunter und wieder hoch."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db
NEW = {"rack_tunnel_peers"}


def test_down_and_up(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(cfg, "0202")
        assert not NEW & set(inspect(engine).get_table_names())
        command.upgrade(cfg, "0203")
        assert set(inspect(engine).get_table_names()) >= NEW
    finally:
        command.upgrade(cfg, "head")
        engine.dispose()
