"""Migration 0188: Reihenfolge der Racks in einem Raum."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db


def test_up_and_down(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])

    def racks() -> set[str]:
        return {column["name"] for column in inspect(engine).get_columns("racks")}

    try:
        command.downgrade(cfg, "0187")
        assert "position" not in racks()
        command.upgrade(cfg, "head")
        assert "position" in racks()
    finally:
        command.upgrade(cfg, "head")
        engine.dispose()
