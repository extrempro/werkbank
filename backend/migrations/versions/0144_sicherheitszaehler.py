"""Zähler für abgewiesene Anfragen (Sicherheitsereignisse, Messwerte und Alarm).

Revision ID: 0144
Revises: 0143
Erstellt: 2026-12-13
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0144"
down_revision: str | None = "0143"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "security_counters",
        sa.Column("bucket", sa.DateTime(timezone=True), primary_key=True),
        sa.Column("kind", sa.String(32), primary_key=True),
        sa.Column("count", sa.Integer, nullable=False, server_default="0"),
    )


def downgrade() -> None:
    op.drop_table("security_counters")
