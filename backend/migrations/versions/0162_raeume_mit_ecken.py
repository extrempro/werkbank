"""IT-Bestand, Standorte: Räume mit Ecken im Grundriss

Vorhandene Räume bleiben Rechtecke. Rückweg: Die Spalte entfällt, übrig bleibt das umschließende
Rechteck.

Revision ID: 0162
Revises: 0161
Erstellt: 2026-12-23
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0162"
down_revision: str | None = "0161"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # leer (NULL) = Rechteck, wie alle vorhandenen Räume
    op.add_column(
        "inventory_rooms",
        sa.Column("corners", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("inventory_rooms", "corners")
