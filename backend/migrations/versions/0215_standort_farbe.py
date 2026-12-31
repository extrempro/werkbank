"""Farbe je Standort, Standort am öffentlichen IP-Block

Jeder Standort bekommt eine Farbe aus der festen Auswahl von acht Farben. Vorhandene erhalten sie
der Reihe nach (nach Name). Öffentliche Blöcke können einem Standort zugeordnet werden; vorhandene
bleiben ohne. Zurück (downgrade) gehen die Farben und die Zuordnung der Blöcke verloren.

Revision ID: 0215
Revises: 0214
"""

import sqlalchemy as sa
from alembic import op

revision = "0215"
down_revision = "0214"
branch_labels = None
depends_on = None

# Reihenfolge wie PALETTE in werkbank/core/palette.py
COLORS = ("blau", "petrol", "violett", "orange", "gruen", "rot", "pink", "grau")


def upgrade() -> None:
    op.add_column(
        "inventory_sites",
        sa.Column("color", sa.String(12), nullable=False, server_default="blau"),
    )
    op.get_bind().execute(
        sa.text(
            """
            UPDATE inventory_sites AS a
            SET color = (CAST(:palette AS text[]))[((r.n - 1) % :count) + 1]
            FROM (
                SELECT id, row_number() OVER (ORDER BY lower(name), id) AS n FROM inventory_sites
            ) AS r
            WHERE a.id = r.id
            """
        ),
        {"palette": list(COLORS), "count": len(COLORS)},
    )
    op.add_column("net_ip_blocks", sa.Column("site_id", sa.Integer(), nullable=True))
    op.create_foreign_key(
        "fk_net_ip_blocks_site_id",
        "net_ip_blocks",
        "inventory_sites",
        ["site_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_index("ix_net_ip_blocks_site_id", "net_ip_blocks", ["site_id"])


def downgrade() -> None:
    op.drop_index("ix_net_ip_blocks_site_id", table_name="net_ip_blocks")
    op.drop_constraint("fk_net_ip_blocks_site_id", "net_ip_blocks", type_="foreignkey")
    op.drop_column("net_ip_blocks", "site_id")
    op.drop_column("inventory_sites", "color")
