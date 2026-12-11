"""Stellenplan: zuletzt in der Personalliste und „nicht in der Personalliste erwartet“.

Revision ID: 0143
Revises: 0142
Erstellt: 2026-12-11
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0143"
down_revision: str | None = "0142"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("inventory_positions", sa.Column("listed_at", sa.DateTime(timezone=True)))
    op.add_column(
        "inventory_positions",
        sa.Column("outside_list", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("inventory_positions", "outside_list")
    op.drop_column("inventory_positions", "listed_at")
