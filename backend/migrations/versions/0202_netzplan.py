"""Netzplan: Entscheidungen zu gemeldeten Nachbarn und gemeinsame Anordnung

Revision ID: 0202
Revises: 0201
"""

from typing import Any

import sqlalchemy as sa
from alembic import op

revision = "0202"
down_revision = "0201"
branch_labels = None
depends_on = None


def _who() -> list[sa.Column[Any]]:
    return [
        sa.Column("at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("by", sa.String(200), server_default="", nullable=False),
        sa.Column("by_id", sa.Uuid(), nullable=True),
    ]


def upgrade() -> None:
    op.create_table(
        "rack_neighbor_decisions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("device_id", sa.Integer(), nullable=False),
        sa.Column("port", sa.String(80), nullable=False),
        sa.Column("action", sa.String(12), nullable=False),
        sa.Column("value", sa.String(64), nullable=False),
        sa.Column("entered", sa.String(300), server_default="", nullable=False),
        sa.Column("found", sa.String(300), server_default="", nullable=False),
        sa.Column("source", sa.String(10), nullable=False),
        sa.Column("source_key", sa.String(80), nullable=False),
        sa.Column("reason", sa.String(500), server_default="", nullable=False),
        sa.Column("active", sa.Boolean(), server_default=sa.false(), nullable=False),
        *_who(),
        sa.ForeignKeyConstraint(["device_id"], ["rack_devices.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "uq_rack_neighbor_decisions_active",
        "rack_neighbor_decisions",
        ["device_id", "port", "value"],
        unique=True,
        postgresql_where=sa.text("active"),
    )
    op.create_index(
        "ix_rack_neighbor_decisions_device_id", "rack_neighbor_decisions", ["device_id"]
    )
    op.create_table(
        "rack_plan_offsets",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("device_id", sa.Integer(), nullable=True),
        sa.Column("stack_id", sa.Integer(), nullable=True),
        sa.Column("x", sa.Integer(), nullable=False),
        sa.Column("y", sa.Integer(), nullable=False),
        *_who(),
        sa.CheckConstraint("(device_id IS NULL) <> (stack_id IS NULL)", name="one_target"),
        sa.ForeignKeyConstraint(["device_id"], ["rack_devices.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["stack_id"], ["rack_stacks.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("device_id"),
        sa.UniqueConstraint("stack_id"),
    )


def downgrade() -> None:
    op.drop_table("rack_plan_offsets")
    op.drop_table("rack_neighbor_decisions")
