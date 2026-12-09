"""Farbthemes: gewähltes Theme je Person.

Revision ID: 0141
Revises: 0140
Erstellt: 2026-12-09

Leer heißt: es gilt der Standard aus der Verwaltung (Einstellung „farbthemes“).
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0141"
down_revision: str | None = "0140"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("color_theme", sa.String(20)))


def downgrade() -> None:
    op.drop_column("users", "color_theme")
