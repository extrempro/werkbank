"""Migration 0207: Steckerform an Stromanschlüssen und Lage der Anschlüsse auf Fotos."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

NAME = "Test 0207"


def test_ports_and_photos_survive_up_and_down(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])

    def columns(table: str) -> set[str]:
        return {column["name"] for column in inspect(engine).get_columns(table)}

    def run(query: str) -> None:
        with engine.begin() as conn:
            conn.execute(text(query), {"name": NAME})

    own = "(SELECT id FROM rack_devices WHERE name = :name)"
    try:
        command.downgrade(cfg, "0206")
        assert "plug" not in columns("rack_port_groups")
        assert "layout" not in columns("rack_model_photos")
        run("INSERT INTO rack_devices (name, kind, units, area_id) VALUES (:name, 'usv', 2, NULL)")
        run(
            "INSERT INTO rack_port_groups (device_id, kind, prefix, side, rows, sort, flow)"
            f" VALUES ({own}, 'strom', 'Dose', 'hinten', 1, 0, 'ausgang')"
        )
        command.upgrade(cfg, "0207")
        # Vorhandenes bleibt ohne Steckerform, auch wenn die Richtung bekannt ist
        with engine.connect() as conn:
            query = f"SELECT plug FROM rack_port_groups WHERE device_id = {own}"
            assert conn.scalar(text(query), {"name": NAME}) == ""
        change = f"UPDATE rack_port_groups SET plug = '%s' WHERE device_id = {own}"
        run(change % "C13")
        # Eine Kaltgerätekupplung gibt Strom ab, C14 nimmt ihn auf
        with pytest.raises(IntegrityError):
            run(change % "C14")
        command.downgrade(cfg, "0206")
        with engine.connect() as conn:
            query = f"SELECT flow FROM rack_port_groups WHERE device_id = {own}"
            assert conn.scalar(text(query), {"name": NAME}) == "ausgang"
    finally:
        command.upgrade(cfg, "head")
        run("DELETE FROM rack_devices WHERE name = :name")
        engine.dispose()
