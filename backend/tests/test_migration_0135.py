"""Migration 0135: Präfixe für Bereiche; die Gruppen-Präfixe der NetBird-Verwaltung werden zum
Bereich „Überwachte Gruppen“ ohne Freigaben."""

import json
import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

KEY = "monitoring.netbird"


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def test_group_prefixes_become_area(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    with engine.begin() as conn:
        before = conn.execute(text("SELECT value FROM app_settings WHERE key = :k"), {"k": KEY})
        saved = before.scalar_one_or_none()
        conn.execute(text("DELETE FROM mon_nb_areas"))
    command.downgrade(alembic_cfg, "0134")
    try:
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO mon_nb_areas (name, all_groups, groups) "
                    "VALUES ('Überwachte Gruppen', false, '[]'::jsonb)"
                )
            )
            conn.execute(text("DELETE FROM app_settings WHERE key = :k"), {"k": KEY})
            conn.execute(
                text("INSERT INTO app_settings (key, value) VALUES (:k, CAST(:v AS jsonb))"),
                {
                    "k": KEY,
                    "v": json.dumps(
                        {
                            "url": "https://netbird.example.com",
                            "watch": {
                                "group_prefixes": ["grp-a-", "GRP-A-", " ", "grp-b-"],
                                "policy_prefixes": ["pol-"],
                            },
                        }
                    ),
                },
            )
        command.upgrade(alembic_cfg, "0135")
        with engine.begin() as conn:
            rows = conn.execute(
                text("SELECT name, all_groups, prefixes FROM mon_nb_areas ORDER BY id")
            ).all()
            # Der Name war vergeben: der neue Bereich bekommt eine Nummer
            assert [(r.name, r.all_groups, r.prefixes) for r in rows] == [
                ("Überwachte Gruppen", False, []),
                ("Überwachte Gruppen 2", False, ["grp-a-", "grp-b-"]),
            ]
            grants = conn.execute(text("SELECT count(*) FROM mon_nb_area_grants")).scalar_one()
            assert grants == 0
            value = conn.execute(
                text("SELECT value FROM app_settings WHERE key = :k"), {"k": KEY}
            ).scalar_one()
            assert value["watch"] == {"policy_prefixes": ["pol-"]}
            assert value["url"] == "https://netbird.example.com"
            zbx = conn.execute(
                text(
                    "SELECT column_default FROM information_schema.columns "
                    "WHERE table_name = 'mon_zbx_areas' AND column_name = 'prefixes'"
                )
            ).scalar_one()
            assert "[]" in zbx
    finally:
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM mon_nb_areas"))
            conn.execute(text("DELETE FROM app_settings WHERE key = :k"), {"k": KEY})
            if saved is not None:
                conn.execute(
                    text("INSERT INTO app_settings (key, value) VALUES (:k, CAST(:v AS jsonb))"),
                    {"k": KEY, "v": json.dumps(saved)},
                )
        command.upgrade(alembic_cfg, "head")
