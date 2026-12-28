import os
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import text
from sqlalchemy.orm import Session

from werkbank.db import get_sessionmaker

BACKEND_DIR = Path(__file__).resolve().parent.parent


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    """Datenbanktests überspringen, wenn keine Testdatenbank konfiguriert ist."""
    if os.environ.get("DATABASE_URL"):
        return
    skip = pytest.mark.skip(reason="DATABASE_URL nicht gesetzt")
    for item in items:
        if "db" in item.keywords:
            item.add_marker(skip)


@pytest.fixture(scope="session")
def migrated_db() -> Iterator[None]:
    """Migriert die Testdatenbank auf den neuesten Stand und räumt danach auf."""
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    command.upgrade(cfg, "head")
    yield
    command.downgrade(cfg, "base")


@pytest.fixture
def db_session(migrated_db: None) -> Iterator[Session]:
    with get_sessionmaker()() as session:
        yield session


def token_claims(tenant: str, client_id: str) -> dict[str, Any]:
    """Pflichtangaben eines gültigen ID-Tokens von Entra."""
    now = int(time.time())
    return {
        "aud": client_id,
        "iss": f"https://login.microsoftonline.com/{tenant}/v2.0",
        "exp": now + 3600,
        "nbf": now,
    }


def wait_until_blocked(db: Session) -> None:
    """Wartet, bis eine andere Verbindung auf eine Sperre dieser Transaktion wartet."""
    # pg_locks statt pg_stat_activity: Letztere bleibt in einer Transaktion auf dem ersten Stand
    waiting = text(
        "SELECT count(*) FROM pg_locks"
        " WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))"
    )
    deadline = time.monotonic() + 10
    while not db.scalar(waiting):
        if time.monotonic() > deadline:
            # Sperre lösen, sonst wartet der andere Thread für immer
            db.rollback()
            raise AssertionError("Niemand wartet auf die Sperre.")
        time.sleep(0.02)
