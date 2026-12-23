"""Migration 0163: Kontingente, die der Gruppe folgen, und Verlauf der Nutzerliste."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def test_existing_quotas_stay_by_hand(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(alembic_cfg, "0162")
        inspector = inspect(engine)
        assert "software_person_changes" not in inspector.get_table_names()
        assert "leader" not in {c["name"] for c in inspector.get_columns("software_quotas")}
        with engine.begin() as connection:
            software_id = connection.scalar(
                text("INSERT INTO software (name) VALUES ('Migration 0163') RETURNING id")
            )
            connection.execute(
                text("INSERT INTO software_quotas (software_id, name) VALUES (:id, 'Alle')"),
                {"id": software_id},
            )
        command.upgrade(alembic_cfg, "head")
        with engine.begin() as connection:
            leader = connection.scalar(
                text("SELECT leader FROM software_quotas WHERE software_id = :id"),
                {"id": software_id},
            )
            assert leader == "hand"
            connection.execute(text("DELETE FROM software WHERE id = :id"), {"id": software_id})
        assert "software_person_changes" in inspect(engine).get_table_names()
    finally:
        command.upgrade(alembic_cfg, "head")
        engine.dispose()
