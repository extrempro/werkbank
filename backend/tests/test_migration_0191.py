"""Migration 0191: „Standorte: Verwalten“ genau für alle, die den IT-Bestand bearbeiten."""

import json
import os
from typing import Any
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from tests.conftest import BACKEND_DIR
from werkbank.core.models import PermissionProfile, User
from werkbank.core.profiles import refresh

pytestmark = pytest.mark.db

MARK = "Test 0191"
EDIT = ["Bestand.Editor", "Bestand.Reader"]
READ = ["Bestand.Reader"]
PLACES = {"Standorte.Admin", "Standorte.Reader"}


def test_editors_keep_their_places(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    # Rollen, gespeicherte Abweichungen und Profil je Fall
    cases: dict[str, tuple[list[str], dict[str, Any] | None, str | None]] = {
        "profil": (EDIT, {}, "it"),
        "eigen": (EDIT, {"bestand": {"level": 2, "reason": ""}}, None),
        "weniger": (READ, {"bestand": {"level": 1, "reason": "nur lesen"}}, "it"),
        "mehr": (EDIT, {"bestand": {"level": 2, "reason": ""}}, "lesen"),
        "alt": (EDIT, None, None),
        "leser": (READ, {}, "lesen"),
        "ohne": (["Racks.Reader"], {"racks": {"level": 1, "reason": ""}}, None),
    }
    ids = {name: uuid4() for name in cases}
    try:
        command.downgrade(cfg, "0190")
        with engine.begin() as conn:
            profiles = {
                key: conn.scalar(
                    text(
                        "INSERT INTO permission_profiles (name, levels, known_areas) VALUES "
                        "(:name, CAST(:levels AS jsonb), '[\"bestand\"]') RETURNING id"
                    ),
                    {"name": f"{MARK} {key}", "levels": json.dumps({"bestand": level})},
                )
                for key, level in (("it", 2), ("lesen", 1))
            }
            for name, (roles, overrides, profile) in cases.items():
                conn.execute(
                    text(
                        "INSERT INTO users (id, entra_oid, display_name, permissions, last_roles, "
                        "permission_overrides) VALUES (:id, :oid, :name, CAST(:roles AS jsonb), "
                        "CAST(:roles AS jsonb), CAST(:overrides AS jsonb))"
                    ),
                    {
                        "id": ids[name],
                        "oid": str(ids[name]),
                        "name": MARK,
                        "roles": json.dumps(roles),
                        "overrides": json.dumps(overrides),
                    },
                )
                if profile:
                    conn.execute(
                        text("INSERT INTO user_permission_profiles VALUES (:user, :profile)"),
                        {"user": ids[name], "profile": profiles[profile]},
                    )
        command.upgrade(cfg, "head")
        with Session(engine) as db:
            it, lesen = (db.get_one(PermissionProfile, profiles[key]) for key in ("it", "lesen"))
            assert it.levels == {"bestand": 2, "standorte": 2}
            assert it.known_areas == ["bestand", "standorte"]
            # Der neue Bereich erscheint dort als Aufgabe
            assert (lesen.levels, lesen.known_areas) == ({"bestand": 1}, ["bestand"])
            for name, (roles, _, _) in cases.items():
                user = db.get_one(User, ids[name])
                expected = {*roles, *(PLACES if "Bestand.Editor" in roles else set())}
                assert set(user.permissions) == set(user.last_roles) == expected, name
                # Neu berechnet aus Profilen und Abweichungen kommt dasselbe heraus
                refresh(db, user)
                assert set(user.permissions) == expected, name
            assert "standorte" not in (db.get_one(User, ids["profil"]).permission_overrides or {})
            db.commit()
        command.downgrade(cfg, "0190")
        with engine.begin() as conn:
            for name, (roles, _, _) in cases.items():
                row = conn.execute(
                    text(
                        "SELECT permissions, last_roles, permission_overrides FROM users "
                        "WHERE id = :id"
                    ),
                    {"id": ids[name]},
                ).one()
                assert set(row.permissions) == set(row.last_roles) == set(roles), name
                assert "standorte" not in (row.permission_overrides or {}), name
            assert conn.scalar(
                text("SELECT levels FROM permission_profiles WHERE id = :id"),
                {"id": profiles["it"]},
            ) == {"bestand": 2}
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM users WHERE display_name = :mark"), {"mark": MARK})
            conn.execute(
                text("DELETE FROM permission_profiles WHERE name LIKE :mark"), {"mark": f"{MARK}%"}
            )
        engine.dispose()
