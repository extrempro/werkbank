"""Lizenzverwaltung: gemerkte Zuordnungen von Namen aus der Personalliste zu Personen in Entra

Revision ID: 0122
Revises: 0121
Erstellt: 2026-12-04
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0122"
down_revision: str | None = "0121"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "lic_name_links",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("key", sa.String(200), nullable=False, unique=True),
        sa.Column("list_name", sa.String(200), nullable=False),
        sa.Column("person_oid", sa.String(36), nullable=False),
        sa.Column("person_name", sa.String(200), nullable=False, server_default=""),
        sa.Column("person_upn", sa.String(200), nullable=False, server_default=""),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("created_by", sa.String(200), nullable=False, server_default=""),
    )


def downgrade() -> None:
    op.drop_table("lic_name_links")
