"""Migration 0148: Bestehende Budgetposten bekommen eine Planart; Rahmen je Geschäftsjahr."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Connection, create_engine, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def _clean(conn: Connection) -> None:
    """Nur die eigenen Zeilen entfernen; andere Tests lassen eigene Budgetdaten liegen."""
    conn.execute(
        text(
            "DELETE FROM budget_contract_items WHERE contract_id IN"
            " (SELECT id FROM budget_contracts WHERE title = 'Vertrag 0148')"
        )
    )
    conn.execute(text("DELETE FROM budget_contracts WHERE title = 'Vertrag 0148'"))
    conn.execute(
        text(
            "DELETE FROM budget_items WHERE account_id IN"
            " (SELECT id FROM budget_accounts WHERE number = 'MIG0148')"
        )
    )
    conn.execute(text("DELETE FROM budget_partners WHERE name = 'Beispiel AG 0148'"))
    conn.execute(text("DELETE FROM budget_accounts WHERE number = 'MIG0148'"))


def _item(conn: Connection, account: int, seq: int, name: str, end: int | None) -> int:
    return int(
        conn.execute(
            text(
                "INSERT INTO budget_items (number_year, number_seq, account_id, name, start_year,"
                " end_year) VALUES (2099, :s, :a, :n, 2026, :e) RETURNING id"
            ),
            {"s": seq, "a": account, "n": name, "e": end},
        ).scalar_one()
    )


def test_existing_items_are_classified(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    command.downgrade(alembic_cfg, "0147")
    try:
        with engine.begin() as conn:
            _clean(conn)
            account = int(
                conn.execute(
                    text(
                        "INSERT INTO budget_accounts (number, name, kind)"
                        " VALUES ('MIG0148', 'Software', 'laufend') RETURNING id"
                    )
                ).scalar_one()
            )
            partner = int(
                conn.execute(
                    text(
                        "INSERT INTO budget_partners (name)"
                        " VALUES ('Beispiel AG 0148') RETURNING id"
                    )
                ).scalar_one()
            )
            once = _item(conn, account, 1, "Einmalig", 2026)
            open_end = _item(conn, account, 2, "Laufend", None)
            several = _item(conn, account, 3, "Mehrjährig", 2028)
            with_contract = _item(conn, account, 4, "Mit Vertrag", 2026)
            contract = int(
                conn.execute(
                    text(
                        "INSERT INTO budget_contracts (title, partner_id, starts_on, net_cents,"
                        " amount_cents, interval) VALUES ('Vertrag 0148', :p, '2026-01-01',"
                        " 100, 119, 'jaehrlich') RETURNING id"
                    ),
                    {"p": partner},
                ).scalar_one()
            )
            conn.execute(
                text("INSERT INTO budget_contract_items (contract_id, item_id) VALUES (:c, :i)"),
                {"c": contract, "i": with_contract},
            )
        command.upgrade(alembic_cfg, "0148")
        with engine.begin() as conn:
            types = {
                row.id: row.plan_type
                for row in conn.execute(
                    text(
                        "SELECT i.id, i.plan_type FROM budget_items i"
                        " JOIN budget_accounts a ON a.id = i.account_id WHERE a.number = 'MIG0148'"
                    )
                )
            }
        assert types == {
            once: "geplant",
            open_end: "fix",
            several: "fix",
            with_contract: "fix",
        }
    finally:
        with engine.begin() as conn:
            _clean(conn)
        command.upgrade(alembic_cfg, "head")
