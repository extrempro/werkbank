"""Migration 0155: Zuständigkeiten ziehen von Personen auf Stellen um."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

ONE = "00000000-0000-0000-0000-00000000e155"
TWO = "00000000-0000-0000-0000-00000000e255"
NONE = "00000000-0000-0000-0000-00000000e355"


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def test_people_move_to_positions(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(alembic_cfg, "0154")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM inventory_positions WHERE number LIKE 'M155-%'"))
            # ONE auf genau einer Stelle (Groß/Klein egal), TWO auf zweien, NONE auf keiner
            positions = {
                number: conn.execute(
                    text(
                        "INSERT INTO inventory_positions (number, name, person_oid, person_name) "
                        "VALUES (:n, 'Stelle', :o, 'Person') RETURNING id"
                    ),
                    {"n": number, "o": oid},
                ).scalar_one()
                for number, oid in (
                    ("M155-1", ONE.upper()),
                    ("M155-2", TWO),
                    ("M155-3", TWO),
                )
            }
            drive = conn.execute(
                text("INSERT INTO responsibility_drives (name) VALUES ('M155') RETURNING id")
            ).scalar_one()
            subject = conn.execute(
                text(
                    "INSERT INTO responsibility_subjects (kind, drive_id) "
                    "VALUES ('laufwerk', :d) RETURNING id"
                ),
                {"d": drive},
            ).scalar_one()
            roles: dict[str, int] = dict(
                conn.execute(text("SELECT name, id FROM responsibility_roles")).all()
            )
            for role, oid in (
                ("verantwortlich", ONE),
                ("Vertretung", ONE),
                ("IT-Betreuung", TWO),
                ("gibt Zugriffe frei", NONE),
            ):
                conn.execute(
                    text(
                        "INSERT INTO responsibilities (subject_id, role_id, kind, oid, name) "
                        "VALUES (:s, :r, 'intern', :o, 'Person')"
                    ),
                    {"s": subject, "r": roles[role], "o": oid},
                )
        command.upgrade(alembic_cfg, "0155")
        with engine.begin() as conn:
            rows = conn.execute(
                text(
                    "SELECT ro.name, r.kind, r.inventory_position_id, r.oid, r.needs_position "
                    "FROM responsibilities r JOIN responsibility_roles ro ON ro.id = r.role_id "
                    "WHERE r.subject_id = :s ORDER BY ro.name"
                ),
                {"s": subject},
            ).all()
            assert [tuple(row) for row in rows] == [
                ("IT-Betreuung", "intern", None, TWO, True),
                ("Vertretung", "stelle", positions["M155-1"], None, False),
                ("gibt Zugriffe frei", "intern", None, NONE, True),
                ("verantwortlich", "stelle", positions["M155-1"], None, False),
            ]
        command.downgrade(alembic_cfg, "0154")
        with engine.begin() as conn:
            back = conn.execute(
                text("SELECT kind, oid FROM responsibilities WHERE subject_id = :s"),
                {"s": subject},
            ).all()
            assert {tuple(row) for row in back} == {
                ("intern", ONE),
                ("intern", TWO),
                ("intern", NONE),
            }
            assert len(back) == 4
            conn.execute(text("DELETE FROM responsibility_drives WHERE id = :d"), {"d": drive})
            conn.execute(text("DELETE FROM inventory_positions WHERE number LIKE 'M155-%'"))
    finally:
        command.upgrade(alembic_cfg, "head")
    engine.dispose()
