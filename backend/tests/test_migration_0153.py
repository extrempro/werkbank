"""Migration 0153: Teams in den Zuständigkeiten."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def test_teams_come_and_go(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(alembic_cfg, "0152")
        assert "responsibility_teams" not in inspect(engine).get_table_names()
        command.upgrade(alembic_cfg, "0153")
        with engine.begin() as conn:
            roles: dict[str, bool] = {
                row[0]: row[1]
                for row in conn.execute(
                    text("SELECT name, for_team FROM responsibility_roles")
                ).all()
            }
            assert roles["verantwortlich"] is True
            assert roles["gibt Zugriffe frei"] is False
            assert roles["Hersteller-Support"] is False
            team = conn.execute(
                text(
                    "INSERT INTO responsibility_teams (group_oid, name) VALUES "
                    "('10000000-0000-4000-8000-0000000000aa', 'Migration') RETURNING id"
                )
            ).scalar_one()
            conn.execute(
                text("INSERT INTO responsibility_subjects (kind, team_id) VALUES ('team', :t)"),
                {"t": team},
            )
            # Ein Team-Gegenstand ohne Team verletzt die Prüfregel
            with (
                pytest.raises(IntegrityError, match="ck_responsibility_subjects_target"),
                conn.begin_nested(),
            ):
                conn.execute(text("INSERT INTO responsibility_subjects (kind) VALUES ('team')"))
            role = conn.execute(
                text(
                    "INSERT INTO responsibility_roles (name) VALUES ('Migration 0153') RETURNING "
                    "for_team"
                )
            ).scalar_one()
            assert role is True
            conn.execute(text("DELETE FROM responsibility_roles WHERE name = 'Migration 0153'"))
        command.downgrade(alembic_cfg, "0152")
        with engine.begin() as conn:
            kinds = conn.execute(
                text("SELECT count(*) FROM responsibility_subjects WHERE kind = 'team'")
            ).scalar_one()
            assert kinds == 0
    finally:
        command.upgrade(alembic_cfg, "head")
    engine.dispose()
