"""Migration 0219: Vorhandene Geräte und Anschlüsse bleiben, wie sie sind; zurück geht es auch, wenn
schon Geräte ohne Rack in einem Raum stehen."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db
NAME = "Raum-SW"


def test_up_and_down(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(cfg, "0219")
        command.downgrade(cfg, "-1")
        with engine.begin() as conn:
            columns = {row["name"] for row in inspect(conn).get_columns("rack_devices")}
            assert not columns & {"room_id", "spot"}
            conn.execute(
                text("INSERT INTO rack_devices (name, kind) VALUES (:name, 'switch')"),
                {"name": NAME},
            )
        command.upgrade(cfg, "head")
        with engine.connect() as conn:
            query = text("SELECT rack_id, room_id, spot FROM rack_devices WHERE name = :name")
            assert tuple(conn.execute(query, {"name": NAME}).one()) == (None, None, "")
            # Eine Stelle im Raum gibt es nur mit Raum
            with pytest.raises(IntegrityError):
                conn.execute(
                    text("UPDATE rack_devices SET spot = 'x' WHERE name = :name"), {"name": NAME}
                )
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM rack_devices WHERE name = :name"), {"name": NAME})
        engine.dispose()
