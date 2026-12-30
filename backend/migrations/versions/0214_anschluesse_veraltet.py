"""Racks: Geräte merken, deren Modell seither andere Anschlüsse bekommen hat

Revision ID: 0214
Revises: 0213
"""

import sqlalchemy as sa
from alembic import op

revision = "0214"
down_revision = "0213"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "rack_devices",
        sa.Column("ports_outdated", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )


def downgrade() -> None:
    op.drop_column("rack_devices", "ports_outdated")
