"""Migration 0158: die alte Tabelle der Ansprechpartner fällt weg, der Rückweg legt sie leer an."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def test_old_contacts_table_dropped(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        assert "software_contacts" not in inspect(engine).get_table_names()
        command.downgrade(alembic_cfg, "0157")
        assert "software_contacts" in inspect(engine).get_table_names()
        command.upgrade(alembic_cfg, "0158")
        assert "software_contacts" not in inspect(engine).get_table_names()
    finally:
        command.upgrade(alembic_cfg, "head")
    engine.dispose()
