"""Startseite: „Was ist passiert?“: letzter Besuch und gewählter Zeitraum je Person

Revision ID: 0106
Revises: 0105
Erstellt: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0106"
down_revision: str | None = "0105"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("users", sa.Column("catchup_visit_at", sa.DateTime(timezone=True)))
    op.add_column("users", sa.Column("catchup_since", sa.DateTime(timezone=True)))
    op.add_column(
        "users",
        sa.Column("catchup_period", sa.String(8), nullable=False, server_default="besuch"),
    )


def downgrade() -> None:
    op.drop_column("users", "catchup_period")
    op.drop_column("users", "catchup_since")
    op.drop_column("users", "catchup_visit_at")
