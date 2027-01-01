"""Migration 0222: Zuständige Personen werden zu ihrer Stelle, wenn es genau eine gibt."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Connection, create_engine, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

ONE = "22200000-0000-0000-0000-000000000001"
TWO = "22200000-0000-0000-0000-000000000002"
NONE = "22200000-0000-0000-0000-000000000003"


def _clean(conn: Connection) -> None:
    conn.execute(text("DELETE FROM lic_accounts WHERE name LIKE '0222 %' OR name = 'Kim Doppelt'"))
    conn.execute(text("DELETE FROM cfg_settings WHERE path LIKE '0222/%'"))
    conn.execute(text("DELETE FROM inventory_positions WHERE number LIKE '0222-%'"))


def _seed(conn: Connection) -> None:
    for number, oid, person, plain in (
        ("0222-1", ONE.upper(), "Ina Eins", ""),
        ("0222-2", TWO, "Zoe Zwei", ""),
        ("0222-3", TWO, "Zoe Zwei", ""),
        ("0222-4", None, "", "Uwe Ohnekonto"),
        ("0222-5", None, "", "Kim Doppelt"),
    ):
        conn.execute(
            text(
                "INSERT INTO inventory_positions (number, name, person_oid, person_name, "
                "person_text) VALUES (:number, 'Stelle', :oid, :person, :plain)"
            ),
            {"number": number, "oid": oid, "person": person, "plain": plain},
        )
    for index, oid in enumerate((ONE, TWO, NONE)):
        conn.execute(
            text(
                "INSERT INTO lic_accounts (oid, name, responsible_oid, responsible_name) "
                "VALUES (:own, :name, :oid, 'Name')"
            ),
            {
                "own": f"22211111-0000-0000-0000-00000000000{index}",
                "name": f"0222 {index}",
                "oid": oid,
            },
        )
    for index in (1, 2):
        conn.execute(
            text("INSERT INTO lic_accounts (oid, name) VALUES (:oid, 'Kim Doppelt')"),
            {"oid": f"22233333-0000-0000-0000-00000000000{index}"},
        )
    for index, owner in enumerate(
        (" ina eins ", "Zoe Zwei", "Uwe Ohnekonto", "Team IT", "Kim Doppelt")
    ):
        setting = conn.scalar(
            text(
                "INSERT INTO cfg_settings (path, workload, area, object_id, property, source) "
                "VALUES (:path, 'entra', 'a', 'o', :path, 's') RETURNING id"
            ),
            {"path": f"0222/{index}"},
        )
        conn.execute(
            text("INSERT INTO cfg_setting_meta (setting_id, owner) VALUES (:id, :owner)"),
            {"id": setting, "owner": owner},
        )


def _accounts(conn: Connection) -> list[tuple[object, ...]]:
    rows = conn.execute(
        text(
            "SELECT p.number, a.responsible_oid, a.responsible_name FROM lic_accounts a "
            "LEFT JOIN inventory_positions p ON p.id = a.responsible_position_id "
            "WHERE a.name LIKE '0222 %' ORDER BY a.name"
        )
    )
    return [tuple(row) for row in rows]


def _owners(conn: Connection) -> list[tuple[object, ...]]:
    rows = conn.execute(
        text(
            "SELECT p.number, m.owner FROM cfg_setting_meta m "
            "JOIN cfg_settings s ON s.id = m.setting_id "
            "LEFT JOIN inventory_positions p ON p.id = m.owner_position_id "
            "WHERE s.path LIKE '0222/%' ORDER BY s.path"
        )
    )
    return [tuple(row) for row in rows]


def test_unique_people_become_positions(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(cfg, "0221")
        with engine.begin() as conn:
            _clean(conn)
            _seed(conn)
        command.upgrade(cfg, "0222")
        with engine.connect() as conn:
            assert _accounts(conn) == [
                ("0222-1", None, ""),
                (None, TWO, "Name"),
                (None, NONE, "Name"),
            ]
            assert _owners(conn) == [
                ("0222-1", None),
                (None, "Zoe Zwei"),
                ("0222-4", None),
                (None, "Team IT"),
                # Zwei Konten mit diesem Namen: nicht eindeutig
                (None, "Kim Doppelt"),
            ]
            # Was vorher da stand, nennt der Verlauf
            assert conn.scalars(
                text(
                    "SELECT e.text FROM lic_account_events e JOIN lic_accounts a "
                    "ON a.id = e.account_id WHERE a.name LIKE '0222 %'"
                )
            ).all() == ["Zuständig 0222-1 Stelle (vorher Name)"]
            changed = conn.execute(
                text(
                    "SELECT h.old_value, h.new_value FROM cfg_setting_meta_history h "
                    "JOIN cfg_settings s ON s.id = h.setting_id WHERE s.path LIKE '0222/%' "
                    "ORDER BY s.path"
                )
            ).all()
            assert [tuple(row) for row in changed] == [
                (" ina eins ", "0222-1 Stelle"),
                ("Uwe Ohnekonto", "0222-4 Stelle"),
            ]
        command.downgrade(cfg, "0221")
        with engine.connect() as conn:
            kept = conn.execute(
                text(
                    "SELECT responsible_oid, responsible_name FROM lic_accounts "
                    "WHERE name LIKE '0222 %' ORDER BY name"
                )
            ).all()
            assert next(tuple(row) for row in kept) == (ONE, "Ina Eins")
            owners = conn.scalars(
                text(
                    "SELECT m.owner FROM cfg_setting_meta m JOIN cfg_settings s "
                    "ON s.id = m.setting_id WHERE s.path LIKE '0222/%' ORDER BY s.path"
                )
            ).all()
            assert list(owners) == [
                "Ina Eins",
                "Zoe Zwei",
                "Uwe Ohnekonto",
                "Team IT",
                "Kim Doppelt",
            ]
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            _clean(conn)
        engine.dispose()
