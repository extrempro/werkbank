"""Farbe je VLAN

Jedes VLAN bekommt eine Farbe aus der festen Auswahl von acht Farben. Vorhandene erhalten sie der
Reihe nach (nach Nummer), damit sich benachbarte gleich unterscheiden. Zurück (downgrade) gehen nur
die Farben verloren.

Revision ID: 0198
Revises: 0197
"""

import sqlalchemy as sa
from alembic import op

revision = "0198"
down_revision = "0197"
branch_labels = None
depends_on = None

# Reihenfolge wie PALETTE in werkbank/core/palette.py
COLORS = ("blau", "petrol", "violett", "orange", "gruen", "rot", "pink", "grau")


def upgrade() -> None:
    op.add_column(
        "net_vlans",
        sa.Column("color", sa.String(12), nullable=False, server_default="blau"),
    )
    op.get_bind().execute(
        sa.text(
            """
            UPDATE net_vlans AS a
            SET color = (CAST(:palette AS text[]))[((r.n - 1) % :count) + 1]
            FROM (SELECT id, row_number() OVER (ORDER BY number, id) AS n FROM net_vlans) AS r
            WHERE a.id = r.id
            """
        ),
        {"palette": list(COLORS), "count": len(COLORS)},
    )


def downgrade() -> None:
    op.drop_column("net_vlans", "color")
