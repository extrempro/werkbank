"""Gelesene Nachbarn der Switches

Revision ID: 0199
Revises: 0198
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0199"
down_revision = "0198"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "rack_neighbor_readings",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("key", sa.String(80), nullable=False),
        sa.Column("fortigate_id", sa.Integer(), nullable=True),
        sa.Column(
            "data",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column("complete", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("note", sa.String(200), server_default="", nullable=False),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["fortigate_id"], ["mon_fg_devices.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("kind", "key", name="uq_rack_neighbor_readings_key"),
    )
    op.create_index(
        "ix_rack_neighbor_readings_fortigate_id", "rack_neighbor_readings", ["fortigate_id"]
    )


def downgrade() -> None:
    op.drop_table("rack_neighbor_readings")
