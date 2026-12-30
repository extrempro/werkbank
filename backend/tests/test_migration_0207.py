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

    def run(query: str, **values: object) -> None:
        with engine.begin() as conn:
            conn.execute(text(query), {"name": NAME, **values})

    def read(query: str) -> object:
        with engine.connect() as conn:
            return conn.scalar(text(query), {"name": NAME})

    device = "SELECT id FROM rack_devices WHERE name = :name"
    change = "UPDATE rack_port_groups SET plug = :plug WHERE device_id = :id"
    try:
        command.downgrade(cfg, "0206")
        assert "plug" not in columns("rack_port_groups")
        assert "layout" not in columns("rack_model_photos")
        run("INSERT INTO rack_devices (name, kind, units, area_id) VALUES (:name, 'usv', 2, NULL)")
        own = read(device)
        run(
            "INSERT INTO rack_port_groups (device_id, kind, prefix, side, rows, sort, flow)"
            " VALUES (:id, 'strom', :name, 'hinten', 1, 0, 'ausgang')",
            id=own,
        )
        command.upgrade(cfg, "0207")
        # Vorhandenes bleibt ohne Steckerform, auch wenn die Richtung bekannt ist
        assert read("SELECT plug FROM rack_port_groups WHERE prefix = :name") == ""
        run(change, id=own, plug="C13")
        # C13 gibt Strom ab, C14 nimmt ihn auf
        with pytest.raises(IntegrityError):
            run(change, id=own, plug="C14")
        command.downgrade(cfg, "0206")
        assert read("SELECT flow FROM rack_port_groups WHERE prefix = :name") == "ausgang"
    finally:
        command.upgrade(cfg, "head")
        run("DELETE FROM rack_devices WHERE name = :name")
        engine.dispose()
