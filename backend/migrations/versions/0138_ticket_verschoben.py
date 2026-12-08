"""Tickets: Zeitpunkt und Person des letzten Verschiebens (für die Benachrichtigung im Ziel).

Revision ID: 0138
Revises: 0137
Erstellt: 2026-12-08

Bestehende Tickets bekommen keinen Wert; für sie gibt es keine nachträgliche Benachrichtigung.
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0138"
down_revision: str | None = "0137"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("tickets", sa.Column("moved_at", sa.DateTime(timezone=True)))
    op.add_column("tickets", sa.Column("moved_by_oid", sa.String(64)))


def downgrade() -> None:
    op.drop_column("tickets", "moved_by_oid")
    op.drop_column("tickets", "moved_at")
