"""Zuständigkeiten: Stellen statt Personen

Zuständig ist künftig in der Regel eine Stelle aus dem Stellenplan; die Person kommt beim Lesen
aus der Stelle. Neue Spalten ``responsibilities.inventory_position_id`` (Art „stelle“) und
``needs_position`` (Person direkt, die beim Umzug keiner Stelle eindeutig zuzuordnen war).

Umzug: Eine Person aus Entra, die auf genau einer Stelle steht, wird zu dieser Stelle (gibt es
dieselbe Stelle in derselben Rolle schon, fällt die doppelte Zeile weg). Steht sie auf keiner
oder mehreren Stellen, bleibt sie als Person und bekommt ``needs_position``.

Rückweg: Stellen werden wieder zur Person der Stelle (Konto aus Entra); unbesetzte Stellen und
Stellen ohne Konto fallen weg, ebenso Doppelte.

Revision ID: 0155
Revises: 0154
Erstellt: 2026-12-19
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0155"
down_revision: str | None = "0154"
branch_labels = None
depends_on = None

OLD_PERSON = (
    "(kind = 'intern' AND oid IS NOT NULL AND budget_contact_id IS NULL) OR "
    "(kind = 'extern' AND oid IS NULL AND budget_contact_id IS NOT NULL)"
)
NEW_PERSON = (
    "(kind = 'intern' AND oid IS NOT NULL AND budget_contact_id IS NULL "
    "AND inventory_position_id IS NULL) OR "
    "(kind = 'extern' AND oid IS NULL AND budget_contact_id IS NOT NULL "
    "AND inventory_position_id IS NULL) OR "
    "(kind = 'stelle' AND oid IS NULL AND budget_contact_id IS NULL "
    "AND inventory_position_id IS NOT NULL)"
)


def upgrade() -> None:
    op.add_column(
        "responsibilities", sa.Column("inventory_position_id", sa.Integer(), nullable=True)
    )
    op.add_column(
        "responsibilities",
        sa.Column("needs_position", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.create_foreign_key(
        op.f("fk_responsibilities_inventory_position_id_inventory_positions"),
        "responsibilities",
        "inventory_positions",
        ["inventory_position_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_index(
        op.f("ix_responsibilities_inventory_position_id"),
        "responsibilities",
        ["inventory_position_id"],
    )
    op.drop_constraint(op.f("ck_responsibilities_person"), "responsibilities", type_="check")
    op.drop_constraint(op.f("ck_responsibilities_kind"), "responsibilities", type_="check")
    op.create_check_constraint(
        op.f("ck_responsibilities_kind"),
        "responsibilities",
        "kind IN ('intern', 'extern', 'stelle')",
    )
    op.create_check_constraint(op.f("ck_responsibilities_person"), "responsibilities", NEW_PERSON)
    op.create_index(
        "uq_responsibilities_stelle",
        "responsibilities",
        ["subject_id", "role_id", "inventory_position_id"],
        unique=True,
    )

    # Umzug: Personen auf genau einer Stelle werden zur Stelle
    conn = op.get_bind()
    conn.execute(
        sa.text(
            "CREATE TEMP TABLE zk_umzug ON COMMIT DROP AS "
            "SELECT r.id AS row_id, min(p.id) AS position_id "
            "FROM responsibilities r JOIN inventory_positions p "
            "ON lower(p.person_oid) = lower(r.oid) "
            "WHERE r.kind = 'intern' GROUP BY r.id HAVING count(p.id) = 1"
        )
    )
    # Doppelte (dieselbe Stelle in derselben Rolle schon da oder zweimal im Umzug) zuerst weg
    conn.execute(
        sa.text(
            "DELETE FROM responsibilities r USING zk_umzug u "
            "WHERE r.id = u.row_id AND (EXISTS ("
            "  SELECT 1 FROM responsibilities s WHERE s.kind = 'stelle' "
            "  AND s.subject_id = r.subject_id AND s.role_id = r.role_id "
            "  AND s.inventory_position_id = u.position_id"
            ") OR EXISTS ("
            "  SELECT 1 FROM responsibilities s JOIN zk_umzug v ON v.row_id = s.id "
            "  WHERE s.id < r.id AND s.subject_id = r.subject_id AND s.role_id = r.role_id "
            "  AND v.position_id = u.position_id"
            "))"
        )
    )
    conn.execute(
        sa.text(
            "UPDATE responsibilities r SET kind = 'stelle', inventory_position_id = u.position_id, "
            "oid = NULL, name = '' FROM zk_umzug u WHERE r.id = u.row_id"
        )
    )
    conn.execute(sa.text("UPDATE responsibilities SET needs_position = true WHERE kind = 'intern'"))


def downgrade() -> None:
    conn = op.get_bind()
    # Stellen ohne Konto (unbesetzt oder nur Name) fallen weg
    conn.execute(
        sa.text(
            "DELETE FROM responsibilities r USING inventory_positions p "
            "WHERE r.kind = 'stelle' AND p.id = r.inventory_position_id "
            "AND (p.person_oid IS NULL OR p.person_oid = '')"
        )
    )
    # Doppelte zur selben Person in derselben Rolle fallen weg
    conn.execute(
        sa.text(
            "DELETE FROM responsibilities r USING inventory_positions p "
            "WHERE r.kind = 'stelle' AND p.id = r.inventory_position_id AND (EXISTS ("
            "  SELECT 1 FROM responsibilities s WHERE s.kind = 'intern' "
            "  AND s.subject_id = r.subject_id AND s.role_id = r.role_id "
            "  AND s.oid = lower(p.person_oid)"
            ") OR EXISTS ("
            "  SELECT 1 FROM responsibilities s JOIN inventory_positions q "
            "  ON q.id = s.inventory_position_id "
            "  WHERE s.kind = 'stelle' AND s.id < r.id AND s.subject_id = r.subject_id "
            "  AND s.role_id = r.role_id AND lower(q.person_oid) = lower(p.person_oid)"
            "))"
        )
    )
    conn.execute(
        sa.text(
            "UPDATE responsibilities r SET kind = 'intern', oid = lower(p.person_oid), "
            "name = left(p.person_name, 160), inventory_position_id = NULL "
            "FROM inventory_positions p WHERE r.kind = 'stelle' AND p.id = r.inventory_position_id"
        )
    )
    op.drop_index("uq_responsibilities_stelle", table_name="responsibilities")
    op.drop_constraint(op.f("ck_responsibilities_person"), "responsibilities", type_="check")
    op.drop_constraint(op.f("ck_responsibilities_kind"), "responsibilities", type_="check")
    op.create_check_constraint(
        op.f("ck_responsibilities_kind"), "responsibilities", "kind IN ('intern', 'extern')"
    )
    op.create_check_constraint(op.f("ck_responsibilities_person"), "responsibilities", OLD_PERSON)
    op.drop_index(op.f("ix_responsibilities_inventory_position_id"), table_name="responsibilities")
    op.drop_constraint(
        op.f("fk_responsibilities_inventory_position_id_inventory_positions"),
        "responsibilities",
        type_="foreignkey",
    )
    op.drop_column("responsibilities", "needs_position")
    op.drop_column("responsibilities", "inventory_position_id")
