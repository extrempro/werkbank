"""Migration 0132: bisherige Monitoring-Rechte werden zu Freigaben im Bereich „Alle Hostgruppen“."""

import json
import os
import uuid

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


def test_rights_become_grants(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM mon_zbx_areas"))
    reader, reports, member = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    command.downgrade(alembic_cfg, "0131")
    try:
        with engine.begin() as conn:
            profile = conn.execute(
                text(
                    "INSERT INTO permission_profiles (name, description, levels, known_areas) "
                    "VALUES ('Mig-Profil', '', CAST(:l AS jsonb), '[]'::jsonb) RETURNING id"
                ),
                {"l": json.dumps({"monitoring": 2, "doku": 1})},
            ).scalar_one()
            for uid, oid, roles in (
                (reader, "mig-reader", ["Monitoring.Reader"]),
                (reports, "mig-reports", ["Monitoring.Berichte"]),
                (member, "mig-member", ["Monitoring.Reader"]),
            ):
                conn.execute(
                    text(
                        "INSERT INTO users (id, entra_oid, display_name, permissions, last_roles) "
                        "VALUES (:id, :oid, 'Mig', CAST(:r AS jsonb), CAST(:r AS jsonb))"
                    ),
                    {"id": uid, "oid": oid, "r": json.dumps(roles)},
                )
            conn.execute(
                text("INSERT INTO user_permission_profiles (user_id, profile_id) VALUES (:u, :p)"),
                {"u": member, "p": profile},
            )
        command.upgrade(alembic_cfg, "0132")
        with engine.begin() as conn:
            area = conn.execute(
                text(
                    "SELECT id, all_groups, notify FROM mon_zbx_areas "
                    "WHERE name = 'Alle Hostgruppen'"
                )
            ).one()
            assert area.all_groups is True and area.notify is False
            grants = {
                (str(row.user_id) if row.user_id else f"p{row.profile_id}", row.role)
                for row in conn.execute(
                    text("SELECT user_id, profile_id, role FROM mon_zbx_area_grants")
                )
            }
            # Nur die eigenen Testdaten zählen (andere Tests hinterlassen Konten)
            ours = {str(reader), str(reports), str(member), f"p{profile}"}
            grants = {entry for entry in grants if entry[0] in ours}
            # Wer das Recht über das Profil hat, bekommt keine eigene Freigabe
            assert grants == {
                (str(reader), "lesen"),
                (str(reports), "berichte"),
                (f"p{profile}", "lesen"),
            }
            levels = conn.execute(
                text("SELECT levels FROM permission_profiles WHERE id = :p"), {"p": profile}
            ).scalar_one()
            assert levels["monitoring"] == 1 and levels["doku"] == 1
            roles = conn.execute(
                text("SELECT permissions FROM users WHERE id = :u"), {"u": reports}
            ).scalar_one()
            assert roles == ["Monitoring.Reader"]
    finally:
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM mon_zbx_areas"))
            conn.execute(text("DELETE FROM users WHERE entra_oid LIKE 'mig-%'"))
            conn.execute(text("DELETE FROM permission_profiles WHERE name = 'Mig-Profil'"))
        command.upgrade(alembic_cfg, "head")
