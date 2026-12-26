"""Migration 0172: halbe Höheneinheiten; zurück gerundet, vorhandene Werte bleiben."""

import os
from collections.abc import Iterator

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Connection, Engine, create_engine, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

NAME = "Test 0172"


@pytest.fixture
def engine(migrated_db: None) -> Iterator[Engine]:
    engine = create_engine(os.environ["DATABASE_URL"])
    yield engine
    with engine.begin() as db:
        db.execute(text("DELETE FROM rack_models WHERE name = :name"), {"name": NAME})
    engine.dispose()


def _height(db: Connection) -> float:
    return float(
        db.execute(text("SELECT units FROM rack_models WHERE name = :n"), {"n": NAME}).scalar_one()
    )


def test_up_and_down(engine: Engine) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    try:
        command.downgrade(cfg, "0171")
        with engine.begin() as db:
            db.execute(
                text("INSERT INTO rack_models (name, kind, units) VALUES (:n, 'server', 2)"),
                {"n": NAME},
            )
        command.upgrade(cfg, "head")
        with engine.begin() as db:
            assert _height(db) == 2
            db.execute(text("UPDATE rack_models SET units = 1.5 WHERE name = :n"), {"n": NAME})
        command.downgrade(cfg, "0171")
        with engine.connect() as db:
            assert _height(db) == 2
    finally:
        command.upgrade(cfg, "head")
