"""Geräte auf dem Grundriss: Punkt im Raum

Neue leere Spalten ``point_x`` und ``point_y`` an ``inventory_hardware`` und ``rack_devices``, in
Prozent des Raums wie bei den Arbeitsplätzen. Vorhandene Geräte bleiben ohne Punkt.

Rückweg: Die Punkte fallen weg, sonst ändert sich nichts.

Revision ID: 0224
Revises: 0223
"""

import sqlalchemy as sa
from alembic import op

revision = "0224"
down_revision = "0223"
branch_labels = None
depends_on = None

TABLES = ("inventory_hardware", "rack_devices")


def upgrade() -> None:
    for table in TABLES:
        op.add_column(table, sa.Column("point_x", sa.Float(), nullable=True))
        op.add_column(table, sa.Column("point_y", sa.Float(), nullable=True))
        op.create_check_constraint(
            op.f(f"ck_{table}_point_in_room"),
            table,
            "(point_x IS NULL) = (point_y IS NULL) AND (point_x IS NULL OR room_id IS NOT NULL)",
        )


def downgrade() -> None:
    for table in TABLES:
        op.drop_constraint(op.f(f"ck_{table}_point_in_room"), table, type_="check")
        op.drop_column(table, "point_y")
        op.drop_column(table, "point_x")
