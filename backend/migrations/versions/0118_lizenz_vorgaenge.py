"""Lizenzverwaltung: Vorgänge aus dem Abgleich mit der Personalliste

Revision ID: 0118
Revises: 0117
Erstellt: 2026-12-03
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0118"
down_revision: str | None = "0117"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "lic_cases",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "position_id",
            sa.Integer(),
            sa.ForeignKey("lic_positions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("status", sa.String(10), nullable=False, server_default="offen"),
        sa.Column(
            "detail", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("closed_at", sa.DateTime(timezone=True)),
        sa.Column("closed_by", sa.String(200), nullable=False, server_default=""),
        sa.Column("resolution", sa.String(300), nullable=False, server_default=""),
    )
    op.create_index("ix_lic_cases_position_id", "lic_cases", ["position_id"])
    op.create_index(
        "uq_lic_cases_open",
        "lic_cases",
        ["position_id", "kind"],
        unique=True,
        postgresql_where=sa.text("status = 'offen'"),
    )


def downgrade() -> None:
    op.drop_table("lic_cases")
