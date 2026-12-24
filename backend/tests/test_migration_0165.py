"""Migration 0165: Personen in Kontingenten bleiben, die neue Spalte beginnt leer."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

OID = "a1650000-0000-0000-0000-000000000000"


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def test_members_stay_and_start_without_deadline(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(alembic_cfg, "0165")
        command.downgrade(alembic_cfg, "-1")
        columns = {c["name"] for c in inspect(engine).get_columns("lic_quota_members")}
        assert "missing_since" not in columns
        with engine.begin() as connection:
            department = connection.scalar(
                text(
                    "INSERT INTO inventory_departments (name) VALUES ('Migration 0165') "
                    "RETURNING id"
                )
            )
            quota = connection.scalar(
                text(
                    "INSERT INTO lic_quotas (department_id, name, amount) "
                    "VALUES (:id, 'Alle', 1) RETURNING id"
                ),
                {"id": department},
            )
            connection.execute(
                text("INSERT INTO lic_quota_members (quota_id, person_oid) VALUES (:id, :oid)"),
                {"id": quota, "oid": OID},
            )
        command.upgrade(alembic_cfg, "head")
        with engine.begin() as connection:
            rows = connection.execute(
                text("SELECT missing_since FROM lic_quota_members WHERE quota_id = :id"),
                {"id": quota},
            ).all()
            assert [row[0] for row in rows] == [None]
            connection.execute(text("DELETE FROM lic_quotas WHERE id = :id"), {"id": quota})
            connection.execute(
                text("DELETE FROM inventory_departments WHERE id = :id"), {"id": department}
            )
    finally:
        command.upgrade(alembic_cfg, "head")
        engine.dispose()
