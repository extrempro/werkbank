"""Migration 0217: Vorhandene VLANs gelten weiter als eingetragen, nicht als über den Uplink."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db
NAME = "Uplink-SW"


def test_existing_ports_keep_their_vlans(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(cfg, "0216")
        with engine.begin() as conn:
            names = {row["name"] for row in inspect(conn).get_columns("rack_ports")}
            assert "vlan_uplink" not in names
            device = conn.scalar(
                text("INSERT INTO rack_devices (name, kind) VALUES (:name, 'switch') RETURNING id"),
                {"name": NAME},
            )
            group = conn.scalar(
                text(
                    "INSERT INTO rack_port_groups (device_id, kind, prefix, side, sort) "
                    "VALUES (:id, 'kupfer', '', 'vorn', 0) RETURNING id"
                ),
                {"id": device},
            )
            port = conn.scalar(
                text("INSERT INTO rack_ports (group_id, number) VALUES (:id, 1) RETURNING id"),
                {"id": group},
            )
        command.upgrade(cfg, "head")
        with engine.connect() as conn:
            query = text("SELECT vlan_uplink FROM rack_ports WHERE id = :id")
            assert conn.scalar(query, {"id": port}) is False
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM rack_devices WHERE name = :name"), {"name": NAME})
        engine.dispose()
