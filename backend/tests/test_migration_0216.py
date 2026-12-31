"""Migration 0216: Vorhandene Switches bleiben von Hand gepflegt, ihre VLANs unverändert."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db
NAME = "Umstellung-SW"


def test_existing_switches_stay_by_hand(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    add = text("INSERT INTO rack_devices (name, kind) VALUES (:name, 'switch') RETURNING id")
    try:
        command.downgrade(cfg, "0215")
        with engine.begin() as conn:
            assert not inspect(conn).has_table("rack_vlan_ports")
            device = conn.scalar(add, {"name": NAME})
            conn.execute(
                text(
                    "INSERT INTO rack_history (device_id, action, changes) "
                    "VALUES (:id, 'angelegt', '[]')"
                ),
                {"id": device},
            )
        command.upgrade(cfg, "head")
        with engine.connect() as conn:
            row = conn.execute(
                text(
                    "SELECT vlans_auto, vlans_seen_at, read_from FROM rack_devices "
                    "JOIN rack_history ON device_id = rack_devices.id WHERE name = :name"
                ),
                {"name": NAME},
            ).one()
            assert tuple(row) == (False, None, None)
            assert conn.scalar(text("SELECT count(*) FROM rack_vlan_ports")) == 0
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM rack_devices WHERE name = :name"), {"name": NAME})
        engine.dispose()
