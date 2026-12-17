"""Migration 0151: Spalten für Bewilligen und Festschreiben fallen weg, Rahmen und Planwerte
bleiben."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, create_engine, inspect, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

KIND = "laufend"


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def _columns(engine: Engine, table: str) -> set[str]:
    return {col["name"] for col in inspect(engine).get_columns(table)}


def test_frozen_and_approved_columns_go_data_stays(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    year = 2091
    try:
        command.downgrade(alembic_cfg, "0150")
        assert {"approved_at", "approved_by"} <= _columns(engine, "budget_frames")
        assert {"frozen_cents", "frozen_kind"} <= _columns(engine, "budget_plan_values")
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO budget_frames (year, amount_cents, note, approved_at) "
                    "VALUES (:y, 480000, 'Beispiel', now())"
                ),
                {"y": year},
            )
            account = conn.execute(
                text(
                    "INSERT INTO budget_accounts (number, name, kind) "
                    "VALUES ('M0151', 'Konto 0151', :kind) RETURNING id"
                ),
                {"kind": KIND},
            ).scalar_one()
            item = conn.execute(
                text(
                    "INSERT INTO budget_items "
                    "(account_id, name, start_year, number_year, number_seq) "
                    "VALUES (:a, 'Posten 0151', :y, :y, 1) RETURNING id"
                ),
                {"a": account, "y": year},
            ).scalar_one()
            conn.execute(
                text(
                    "INSERT INTO budget_plan_values "
                    "(year, item_id, hand_cents, reason, frozen_cents, frozen_kind) "
                    "VALUES (:y, :i, 1200, 'Mehr Lizenzen', 1500, 'fix')"
                ),
                {"y": year, "i": item},
            )
        command.upgrade(alembic_cfg, "0151")
        assert not {"approved_at", "approved_by"} & _columns(engine, "budget_frames")
        assert not {"frozen_cents", "frozen_kind"} & _columns(engine, "budget_plan_values")
        assert {"hand_cents", "reason"} <= _columns(engine, "budget_plan_values")
        with engine.connect() as conn:
            row = conn.execute(
                text("SELECT amount_cents, note FROM budget_frames WHERE year = :y"), {"y": year}
            ).one()
        assert tuple(row) == (480000, "Beispiel")
        with engine.connect() as conn:
            plan = conn.execute(
                text(
                    "SELECT hand_cents, reason FROM budget_plan_values "
                    "WHERE year = :y AND item_id = :i"
                ),
                {"y": year, "i": item},
            ).one()
        assert tuple(plan) == (1200, "Mehr Lizenzen")
        # Rückweg legt die Spalten leer wieder an
        command.downgrade(alembic_cfg, "0150")
        assert {"approved_at", "approved_by"} <= _columns(engine, "budget_frames")
        assert {"frozen_cents", "frozen_kind"} <= _columns(engine, "budget_plan_values")
    finally:
        command.upgrade(alembic_cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM budget_frames WHERE year = :y"), {"y": year})
            conn.execute(
                text(
                    "DELETE FROM budget_items WHERE account_id IN "
                    "(SELECT id FROM budget_accounts WHERE number = 'M0151')"
                )
            )
            conn.execute(text("DELETE FROM budget_accounts WHERE number = 'M0151'"))
        engine.dispose()
