"""Zuständige Abteilung an DNS-Zonen und öffentlichen IP-Blöcken

Vorhandene Einträge bleiben ohne Abteilung, bis jemand eine wählt. Zurück (downgrade) gehen die
Angaben verloren.

Revision ID: 0222
Revises: 0221
"""

import sqlalchemy as sa
from alembic import op

revision = "0222"
down_revision = "0221"
branch_labels = None
depends_on = None

TABLES = ("net_zones", "net_ip_blocks")


def upgrade() -> None:
    for table in TABLES:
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


def downgrade() -> None:
    for table in TABLES:
        op.drop_index(op.f(f"ix_{table}_department_id"), table_name=table)
        op.drop_constraint(
            op.f(f"fk_{table}_department_id_inventory_departments"), table, type_="foreignkey"
        )
        op.drop_column(table, "department_id")
