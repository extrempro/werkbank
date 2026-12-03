"""Lizenzverwaltung: Abweichungen „bewusst so lassen“

Revision ID: 0119
Revises: 0118
Erstellt: 2026-12-03
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0119"
down_revision: str | None = "0118"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "lic_deviations_seen"


def upgrade() -> None:
    op.add_column(TABLE, sa.Column("accepted_at", sa.DateTime(timezone=True)))
    op.add_column(
        TABLE, sa.Column("accepted_by", sa.String(200), nullable=False, server_default="")
    )
    op.add_column(
        TABLE, sa.Column("accepted_reason", sa.String(300), nullable=False, server_default="")
    )
    op.add_column(
        TABLE, sa.Column("accepted_detail", sa.String(500), nullable=False, server_default="")
    )


def downgrade() -> None:
    for column in ("accepted_detail", "accepted_reason", "accepted_by", "accepted_at"):
        op.drop_column(TABLE, column)
