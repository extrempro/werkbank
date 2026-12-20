"""Migration 0157: offene Kostenstellen ohne vorhandene Stelle werden erledigt."""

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


def test_cost_centers_without_position_closed(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(alembic_cfg, "0156")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM inventory_positions WHERE number LIKE 'M157-%'"))
            alive = conn.execute(
                text(
                    "INSERT INTO inventory_positions (number, name) "
                    "VALUES ('M157-1', 'Stelle') RETURNING id"
                )
            ).scalar_one()
            ids = {}
            for name, kind, status, positions in (
                ("leer", "kostenstelle", "offen", []),
                ("weg", "kostenstelle", "offen", [999_994]),
                ("mit", "kostenstelle", "offen", [alive]),
                ("text", "kostenstelle", "offen", [str(alive)]),
                ("kaputt", "kostenstelle", "offen", {"x": 1}),
                ("gelassen", "kostenstelle", "gelassen", []),
                ("kontingent", "kontingente", "offen", []),
            ):
                ids[name] = conn.execute(
                    text(
                        "INSERT INTO inventory_position_reviews "
                        "(kind, status, position_ids, detail) "
                        "VALUES (:k, :s, CAST(:p AS jsonb), '{}'::jsonb) RETURNING id"
                    ),
                    {"k": kind, "s": status, "p": json.dumps(positions)},
                ).scalar_one()
        command.upgrade(alembic_cfg, "0157")
        with engine.begin() as conn:
            rows = {
                row.id: (row.status, row.resolution)
                for row in conn.execute(
                    text(
                        "SELECT id, status, resolution FROM inventory_position_reviews "
                        "WHERE id = ANY(:ids)"
                    ),
                    {"ids": list(ids.values())},
                )
            }
            gone = "Keine Stelle mehr; die Kostenstelle fragt der nächste Abgleich ab"
            for name in ("leer", "weg", "kaputt"):
                assert rows[ids[name]] == ("erledigt", gone), name
            for name in ("mit", "text", "kontingent"):
                assert rows[ids[name]][0] == "offen", name
            assert rows[ids["gelassen"]][0] == "gelassen"
            conn.execute(
                text("DELETE FROM inventory_position_reviews WHERE id = ANY(:ids)"),
                {"ids": list(ids.values())},
            )
            conn.execute(text("DELETE FROM inventory_positions WHERE number LIKE 'M157-%'"))
    finally:
        command.upgrade(alembic_cfg, "head")
    engine.dispose()
