"""Netze, Racks und Geräte: zuständig ist eine Abteilung statt einer Stelle

Die Abteilung kommt aus der bisher eingetragenen Stelle; der Wechsel steht im Verlauf des
Eintrags. Hat die Stelle keine Abteilung, bleibt sie stehen, bis jemand eine wählt. Die Spalte
mit der Stelle bleibt überall erhalten, gelöscht wird nichts.

Zurück (downgrade) gehen die Abteilungen verloren, ebenso Stellen, die jemand seither abgelöst
hat; dafür ist die Datensicherung da.

Revision ID: 0174
Revises: 0173
"""

import sqlalchemy as sa
from alembic import op

revision = "0174"
down_revision = "0173"
branch_labels = None
depends_on = None

# Tabelle → (Tabelle des Verlaufs, Spalte dort)
TABLES = {
    "net_subnets": ("net_subnet_history", "subnet_id"),
    "racks": ("rack_history", "rack_id"),
    "rack_devices": ("rack_history", "device_id"),
}


def _position_key(table: str, ondelete: str) -> None:
    """Fremdschlüssel zur Stelle neu anlegen, mit anderem Verhalten beim Löschen der Stelle."""
    name = op.f(f"fk_{table}_position_id_inventory_positions")
    op.drop_constraint(name, table, type_="foreignkey")
    op.create_foreign_key(
        name, table, "inventory_positions", ["position_id"], ["id"], ondelete=ondelete
    )


def upgrade() -> None:
    for table, (history, column) in TABLES.items():
        op.add_column(table, sa.Column("department_id", sa.Integer(), nullable=True))
        op.create_foreign_key(
            op.f(f"fk_{table}_department_id_inventory_departments"),
            table,
            "inventory_departments",
            ["department_id"],
            ["id"],
            ondelete="RESTRICT",
        )
        op.create_index(op.f(f"ix_{table}_department_id"), table, ["department_id"])
        # Tabellen- und Spaltennamen stehen oben fest im Code
        op.execute(
            f"UPDATE {table} SET department_id = p.department_id FROM inventory_positions p "  # noqa: S608
            f"WHERE p.id = {table}.position_id AND p.department_id IS NOT NULL"
        )
        op.execute(
            f"INSERT INTO {history} ({column}, action, changes, by) "  # noqa: S608
            "SELECT t.id, 'geaendert', jsonb_build_array(jsonb_build_object("
            "'feld', 'Zuständig', 'vorher', p.number || ' ' || p.name, 'nachher', d.name)), "
            f"'Werkbank' FROM {table} t "
            "JOIN inventory_positions p ON p.id = t.position_id "
            "JOIN inventory_departments d ON d.id = t.department_id"
        )
        # Eine abgelöste Stelle hält das Löschen der Stelle nicht mehr auf
        _position_key(table, "SET NULL")


def downgrade() -> None:
    for table in TABLES:
        _position_key(table, "RESTRICT")
        op.drop_column(table, "department_id")
