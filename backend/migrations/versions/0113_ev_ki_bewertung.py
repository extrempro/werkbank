"""Nachrichtencenter: Vorschlag der KI für die Bewertung (getrennt von den Feldern)

Revision ID: 0113
Revises: 0112
Erstellt: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0113"
down_revision: str | None = "0112"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("ev_entries", sa.Column("ai_assessment", JSONB, nullable=True))


def downgrade() -> None:
    op.drop_column("ev_entries", "ai_assessment")
