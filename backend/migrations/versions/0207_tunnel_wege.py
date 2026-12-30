"""Netzplan: worüber ein VPN-Tunnel läuft, von Hand festgelegt

Revision ID: 0207
Revises: 0205
"""

import sqlalchemy as sa
from alembic import op

revision = "0207"
down_revision = "0205"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "rack_tunnel_ways",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("fortigate_id", sa.Integer(), nullable=False),
        sa.Column("tunnel", sa.String(255), nullable=False),
        sa.Column("way", sa.String(10), nullable=False),
        sa.Column("at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("by", sa.String(200), server_default="", nullable=False),
        sa.Column("by_id", sa.Uuid(), nullable=True),
        sa.CheckConstraint("way IN ('internet', 'eigen')", name="known_way"),
        sa.ForeignKeyConstraint(["fortigate_id"], ["mon_fg_devices.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("fortigate_id", "tunnel", name="uq_rack_tunnel_ways_tunnel"),
    )


def downgrade() -> None:
    op.drop_table("rack_tunnel_ways")
