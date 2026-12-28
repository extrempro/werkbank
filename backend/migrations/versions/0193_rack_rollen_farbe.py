"""Farbe je Rolle der Rack-Geräte

Jede Rolle bekommt eine Farbe aus der festen Auswahl von acht Farben. Vorhandene erhalten sie der
Reihe nach (nach Anlage), damit sie sich gleich unterscheiden. Zurück (downgrade) gehen nur die
Farben verloren.

Revision ID: 0193
Revises: 0192
"""

import sqlalchemy as sa
from alembic import op

revision = "0193"
down_revision = "0192"
branch_labels = None
depends_on = None

# Reihenfolge wie PALETTE in werkbank/core/palette.py
COLORS = ("blau", "petrol", "violett", "orange", "gruen", "rot", "pink", "grau")


def upgrade() -> None:
    op.add_column(
        "inventory_rack_roles",
        sa.Column("color", sa.String(12), nullable=False, server_default="blau"),
    )
    op.get_bind().execute(
        sa.text(
            """
            UPDATE inventory_rack_roles AS a
            SET color = (CAST(:palette AS text[]))[((r.n - 1) % :count) + 1]
            FROM (SELECT id, row_number() OVER (ORDER BY id) AS n FROM inventory_rack_roles) AS r
            WHERE a.id = r.id
            """
        ),
        {"palette": list(COLORS), "count": len(COLORS)},
    )


def downgrade() -> None:
    op.drop_column("inventory_rack_roles", "color")
