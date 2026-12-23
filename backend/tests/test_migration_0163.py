"""Migration 0163: Zahl „In Benutzung“ an Kontingenten, die nicht je Person zählen."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db


def test_existing_quotas_have_no_number(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(cfg, "0162")
        columns = {c["name"] for c in inspect(engine).get_columns("software_quotas")}
        assert not {"used", "used_note", "used_at"} & columns
        with engine.begin() as connection:
            software_id = connection.scalar(
                text("INSERT INTO software (name) VALUES ('Migration 0163') RETURNING id")
            )
            connection.execute(
                text(
                    "INSERT INTO software_quotas (software_id, name, model)"
                    " VALUES (:id, 'Alle', 'geraet')"
                ),
                {"id": software_id},
            )
        command.upgrade(cfg, "head")
        with engine.begin() as connection:
            row = connection.execute(
                text("SELECT used, used_note, used_at FROM software_quotas WHERE software_id = :i"),
                {"i": software_id},
            ).one()
            connection.execute(text("DELETE FROM software WHERE id = :i"), {"i": software_id})
        assert tuple(row) == (None, "", None)
    finally:
        command.upgrade(cfg, "head")
        engine.dispose()
