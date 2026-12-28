"""Migration 0198: Farbe je VLAN."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from tests.conftest import BACKEND_DIR
from werkbank.core.palette import PALETTE

pytestmark = pytest.mark.db


def test_existing_vlans_get_colors_by_number(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    # Absteigend angelegt: Es zählt die Nummer, nicht die Reihenfolge der Anlage
    numbers = [10 * (step + 1) for step in range(len(PALETTE) + 1)]
    try:
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM net_vlans"))
        command.downgrade(cfg, "0198-1")
        with engine.begin() as conn:
            for number in reversed(numbers):
                conn.execute(
                    text("INSERT INTO net_vlans (number, name) VALUES (:number, :name)"),
                    {"number": number, "name": f"VLAN {number}"},
                )
        command.upgrade(cfg, "head")
        with engine.connect() as conn:
            colors = conn.scalars(text("SELECT color FROM net_vlans ORDER BY number")).all()
        assert colors == [*PALETTE, PALETTE[0]]
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM net_vlans"))
        engine.dispose()
