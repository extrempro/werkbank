"""Migration 0152: Zuständigkeiten, Übernahme der Ansprechpartner der Software."""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from tests.conftest import BACKEND_DIR

pytestmark = pytest.mark.db

INA = "00000000-0000-0000-0000-0000000000B1"
TOM = "00000000-0000-0000-0000-0000000000b2"


@pytest.fixture
def alembic_cfg() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    return cfg


def test_contacts_become_responsibilities(migrated_db: None, alembic_cfg: Config) -> None:
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(alembic_cfg, "0151")
        assert "responsibilities" not in inspect(engine).get_table_names()
        with engine.begin() as conn:
            partner = conn.execute(
                text("INSERT INTO budget_partners (name) VALUES ('Firma M GmbH') RETURNING id")
            ).scalar_one()
            contact = conn.execute(
                text(
                    "INSERT INTO budget_contacts (partner_id, name) VALUES (:p, 'Support M') "
                    "RETURNING id"
                ),
                {"p": partner},
            ).scalar_one()
            first = conn.execute(
                text("INSERT INTO software (name) VALUES ('Migration A') RETURNING id")
            ).scalar_one()
            second = conn.execute(
                text("INSERT INTO software (name) VALUES ('Migration B') RETURNING id")
            ).scalar_one()
            conn.execute(
                text(
                    "INSERT INTO software_contacts (software_id, position, kind, oid, name, role) "
                    "VALUES (:a, 0, 'intern', :ina, 'Ina Beispiel', 'Verantwortlich'), "
                    "(:a, 1, 'intern', :tom, 'Tom Muster', '  fachlich   zuständig '), "
                    "(:b, 0, 'intern', :tom, 'Tom Muster', 'Fachlich zuständig')"
                ),
                {"a": first, "b": second, "ina": INA, "tom": TOM},
            )
            conn.execute(
                text(
                    "INSERT INTO software_contacts (software_id, position, kind, role, "
                    "budget_contact_id) VALUES (:b, 1, 'extern', '', :c)"
                ),
                {"b": second, "c": contact},
            )
        command.upgrade(alembic_cfg, "0152")
        with engine.begin() as conn:
            roles: dict[str, bool] = {
                row[0]: row[1]
                for row in conn.execute(
                    text("SELECT name, allow_external FROM responsibility_roles")
                ).all()
            }
            # Gleicher Name wie eine Vorgabe: zusammengeführt; Leerzeichen bereinigt
            assert "Verantwortlich" not in roles and "verantwortlich" in roles
            assert "fachlich zuständig" in roles and "Fachlich zuständig" not in roles
            assert roles["Ansprechpartner"] is True
            rows = conn.execute(
                text(
                    "SELECT sw.name, r.name, x.kind, x.oid, x.budget_contact_id "
                    "FROM responsibilities x "
                    "JOIN responsibility_subjects s ON s.id = x.subject_id "
                    "JOIN software sw ON sw.id = s.software_id "
                    "JOIN responsibility_roles r ON r.id = x.role_id "
                    "WHERE sw.id IN (:a, :b) ORDER BY sw.name, x.position"
                ),
                {"a": first, "b": second},
            ).all()
            assert [tuple(row) for row in rows] == [
                ("Migration A", "verantwortlich", "intern", INA.lower(), None),
                ("Migration A", "fachlich zuständig", "intern", TOM, None),
                ("Migration B", "fachlich zuständig", "intern", TOM, None),
                ("Migration B", "Ansprechpartner", "extern", None, contact),
            ]
            subjects = conn.execute(
                text("SELECT count(*) FROM responsibility_subjects WHERE software_id IN (:a, :b)"),
                {"a": first, "b": second},
            ).scalar_one()
            assert subjects == 2
            # Die alte Tabelle sperrt das Löschen im IT-Budget nicht mehr
            conn.execute(
                text("DELETE FROM responsibilities WHERE budget_contact_id = :c"), {"c": contact}
            )
            conn.execute(text("DELETE FROM budget_contacts WHERE id = :c"), {"c": contact})
        command.downgrade(alembic_cfg, "0151")
        with engine.begin() as conn:
            left = conn.execute(
                text("SELECT count(*) FROM software_contacts WHERE software_id IN (:a, :b)"),
                {"a": first, "b": second},
            ).scalar_one()
            # Die Zeile ohne Ansprechpartner im IT-Budget fällt beim Rückweg weg
            assert left == 3
            conn.execute(
                text("DELETE FROM software WHERE id IN (:a, :b)"), {"a": first, "b": second}
            )
            conn.execute(text("DELETE FROM budget_partners WHERE id = :p"), {"p": partner})
    finally:
        command.upgrade(alembic_cfg, "head")
    engine.dispose()
