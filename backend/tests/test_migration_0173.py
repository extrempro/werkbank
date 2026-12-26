"""Migration 0171: PoE an Anschlüssen."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

COLUMNS = {"poe", "poe_standard"}


def test_up_and_down(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])

    def ports() -> set[str]:
        return {column["name"] for column in inspect(engine).get_columns("rack_ports")}

    try:
        command.downgrade(cfg, "0172")
        assert not COLUMNS & ports()
        assert {"id", "group_id", "number", "label"} <= ports()
        command.upgrade(cfg, "head")
        assert ports() >= COLUMNS
    finally:
        command.upgrade(cfg, "head")
        engine.dispose()
