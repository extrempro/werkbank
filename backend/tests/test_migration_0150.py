"""Migration 0150: Jahresplanung (Planwerte je Posten, Festschreiben am Rahmen)."""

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


def test_annual_planning_tables_come_and_go(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(alembic_cfg, "0149")
        found = inspect(engine)
        assert "budget_plan_values" not in found.get_table_names()
        assert "approved_at" not in {col["name"] for col in found.get_columns("budget_frames")}
        command.upgrade(alembic_cfg, "0150")
        found = inspect(engine)
        assert {"hand_cents", "reason", "frozen_cents"} <= {
            col["name"] for col in found.get_columns("budget_plan_values")
        }
        assert {"approved_at", "approved_by"} <= {
            col["name"] for col in found.get_columns("budget_frames")
        }
    finally:
        command.upgrade(alembic_cfg, "head")
    engine.dispose()
