"""IT-Bestand: gemerkte Zuordnung von Kostenstellen der Personalliste zu Abteilungen

Revision ID: 0123
Revises: 0122
Erstellt: 2026-12-04
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0123"
down_revision: str | None = "0122"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "inventory_department_aliases",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("key", sa.String(200), nullable=False, unique=True),
        sa.Column("list_name", sa.String(200), nullable=False),
        sa.Column(
            "department_id",
            sa.Integer(),
            sa.ForeignKey("inventory_departments.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("created_by", sa.String(200), nullable=False, server_default=""),
    )
    op.create_index(
        "ix_inventory_department_aliases_department_id",
        "inventory_department_aliases",
        ["department_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_inventory_department_aliases_department_id", table_name="inventory_department_aliases"
    )
    op.drop_table("inventory_department_aliases")
