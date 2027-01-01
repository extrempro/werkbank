"""Migration 0221: Jede vorhandene Abteilung bekommt eine Farbe und ein eigenes Kürzel."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

NAMES = ("0221 Alpha", "0221 Beta", "0221 Betrieb", "0221 Übungs-Werkstatt")


def test_existing_departments_get_color_and_short(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(cfg, "0220")
        with engine.begin() as conn:
            for name in NAMES:
                conn.execute(
                    text("INSERT INTO inventory_departments (name) VALUES (:name)"), {"name": name}
                )
        command.upgrade(cfg, "head")
        with engine.connect() as conn:
            rows = conn.execute(
                text("SELECT color, short FROM inventory_departments WHERE name LIKE '0221 %'")
            ).all()
            assert len({color for color, _ in rows}) == len(NAMES)
            assert len({short for _, short in rows}) == len(NAMES)
            assert all(1 <= len(short) <= 3 for _, short in rows)
        with engine.connect() as conn, pytest.raises(IntegrityError):
            conn.execute(
                text("INSERT INTO inventory_departments (name, short) VALUES ('0221 X', :short)"),
                {"short": rows[0].short},
            )
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM inventory_departments WHERE name LIKE '0221 %'"))
        engine.dispose()
