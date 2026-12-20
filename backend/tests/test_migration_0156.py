"""Migration 0156: gelöschte Stellen fallen aus den Vorgängen der Prüfung."""

import json
import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def test_dangling_positions_removed(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(alembic_cfg, "0155")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM inventory_positions WHERE number LIKE 'M156-%'"))
            alive = conn.execute(
                text(
                    "INSERT INTO inventory_positions (number, name) "
                    "VALUES ('M156-1', 'Stelle') RETURNING id"
                )
            ).scalar_one()
            ids = {}
            for name, kind, positions in (
                ("paar", "gleiche_person", [alive, 999_991]),
                ("leer", "verknuepfung", [999_992]),
                ("kosten", "kostenstelle", [999_993]),
                ("gut", "gleiche_person", [alive, alive]),
                ("krumm", "kostenstelle", [f"{alive}", 1.5, "abc", {"x": 1}, [alive]]),
            ):
                ids[name] = conn.execute(
                    text(
                        "INSERT INTO inventory_position_reviews (kind, position_ids, detail) "
                        "VALUES (:k, CAST(:p AS jsonb), '{}'::jsonb) RETURNING id"
                    ),
                    {"k": kind, "p": json.dumps(positions)},
                ).scalar_one()
        command.upgrade(alembic_cfg, "0156")
        with engine.begin() as conn:
            rows = {
                row.id: (row.status, row.position_ids)
                for row in conn.execute(
                    text(
                        "SELECT id, status, position_ids FROM inventory_position_reviews "
                        "WHERE id = ANY(:ids)"
                    ),
                    {"ids": list(ids.values())},
                )
            }
            assert rows[ids["paar"]] == ("erledigt", [alive])
            assert rows[ids["leer"]] == ("erledigt", [])
            assert rows[ids["kosten"]] == ("offen", [])
            assert rows[ids["gut"]] == ("offen", [alive, alive])
            # Ziffern-Text wird zur Zahl, alles andere fällt weg
            assert rows[ids["krumm"]] == ("offen", [alive])
            conn.execute(
                text("DELETE FROM inventory_position_reviews WHERE id = ANY(:ids)"),
                {"ids": list(ids.values())},
            )
            conn.execute(text("DELETE FROM inventory_positions WHERE number LIKE 'M156-%'"))
    finally:
        command.upgrade(alembic_cfg, "head")
    engine.dispose()
