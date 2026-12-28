"""Migration 0193: Farbe je Rolle der Rack-Geräte."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from tests.conftest import BACKEND_DIR
from werkbank.core.palette import PALETTE

pytestmark = pytest.mark.db


def test_existing_roles_get_colors_in_turn(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    names = [f"Rolle {number}" for number in range(len(PALETTE) + 1)]
    try:
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM inventory_rack_roles"))
        command.downgrade(cfg, "0193-1")
        with engine.begin() as conn:
            for name in names:
                conn.execute(
                    text("INSERT INTO inventory_rack_roles (name) VALUES (:name)"), {"name": name}
                )
        command.upgrade(cfg, "head")
        with engine.connect() as conn:
            colors = conn.scalars(text("SELECT color FROM inventory_rack_roles ORDER BY id")).all()
        assert colors == [*PALETTE, PALETTE[0]]
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM inventory_rack_roles"))
        engine.dispose()
