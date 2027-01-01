"""Migration 0222: Zonen und Blöcke bekommen das Feld, vorhandene bleiben ohne Abteilung."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db


def test_existing_entries_stay_without_department(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(cfg, "0221")
        with engine.begin() as conn:
            conn.execute(
                text("INSERT INTO inventory_departments (name, short) VALUES ('0222 Alpha', '22A')")
            )
            conn.execute(
                text(
                    'INSERT INTO net_zones (name, kind, "check")'
                    " VALUES ('0222.example.com', 'oeffentlich', 'oeffentlich')"
                )
            )
        command.upgrade(cfg, "0222")
        for table in ("net_zones", "net_ip_blocks"):
            with engine.connect() as conn:
                # Freiwillig in der Datenbank: Die Pflicht prüft der Server beim Bearbeiten
                nullable = conn.execute(
                    text(
                        "SELECT is_nullable FROM information_schema.columns"
                        " WHERE table_name = :name AND column_name = 'department_id'"
                    ),
                    {"name": table},
                ).scalar_one()
                assert nullable == "YES"
        with engine.begin() as conn:
            old = text("SELECT department_id FROM net_zones WHERE name = '0222.example.com'")
            assert conn.execute(old).scalar_one() is None
            conn.execute(
                text(
                    "UPDATE net_zones SET department_id ="
                    " (SELECT id FROM inventory_departments WHERE name = '0222 Alpha')"
                    " WHERE name = '0222.example.com'"
                )
            )
        # Eine zuständige Abteilung lässt sich auch an der Anwendung vorbei nicht löschen
        with engine.connect() as conn, pytest.raises(IntegrityError):
            conn.execute(text("DELETE FROM inventory_departments WHERE name = '0222 Alpha'"))
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM net_zones WHERE name = '0222.example.com'"))
            conn.execute(text("DELETE FROM inventory_departments WHERE name = '0222 Alpha'"))
        engine.dispose()
