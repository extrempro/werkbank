"""Migration 0137: Policy-Präfixe der NetBird-Verwaltung wandern in den Bereich „Überwachte
Gruppen“; die Schalter für Policies entfallen."""

import json
import os
from typing import Any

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


def _run(alembic_cfg: Config, existing: bool) -> tuple[list[tuple[str, list[str]]], dict[str, Any]]:
    engine = create_engine(os.environ["DATABASE_URL"])
    command.downgrade(alembic_cfg, "0136")
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM mon_nb_areas"))
        if existing:
            conn.execute(
                text(
                    "INSERT INTO mon_nb_areas (name, all_groups, groups, prefixes) "
                    "VALUES ('Überwachte Gruppen', false, '[]'::jsonb, '[\"grp-a-\"]'::jsonb)"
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
                            "policy_prefixes": ["pol-a-", "POL-A-", "pol-b-"],
                            "by_prefix": True,
                            "by_group": False,
                            "retention": "1j",
                        },
                    }
                ),
            },
        )
    command.upgrade(alembic_cfg, "0137")
    with engine.begin() as conn:
        rows = conn.execute(
            text("SELECT name, policy_prefixes FROM mon_nb_areas ORDER BY id")
        ).all()
        value = conn.execute(
            text("SELECT value FROM app_settings WHERE key = :k"), {"k": KEY}
        ).scalar_one()
    return [(r.name, r.policy_prefixes) for r in rows], value


def test_policy_prefixes_move_to_area(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    with engine.begin() as conn:
        saved = conn.execute(
            text("SELECT value FROM app_settings WHERE key = :k"), {"k": KEY}
        ).scalar_one_or_none()
    try:
        rows, value = _run(alembic_cfg, existing=True)
        assert rows == [("Überwachte Gruppen", ["pol-a-", "pol-b-"])]
        assert value["watch"] == {"retention": "1j"}
        assert value["url"] == "https://netbird.example.com"
        rows, _ = _run(alembic_cfg, existing=False)
        assert rows == [("Überwachte Gruppen", ["pol-a-", "pol-b-"])]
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
