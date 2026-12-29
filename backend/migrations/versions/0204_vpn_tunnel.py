"""Netzplan: Gegenseite von VPN-Tunneln, von Hand zugeordnet

Revision ID: 0204
Revises: 0202
"""

import sqlalchemy as sa
from alembic import op

revision = "0204"
down_revision = "0202"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "rack_tunnel_peers",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("fortigate_id", sa.Integer(), nullable=False),
        sa.Column("tunnel", sa.String(200), nullable=False),
        sa.Column("peer_id", sa.Integer(), nullable=True),
        sa.Column("at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("by", sa.String(200), server_default="", nullable=False),
        sa.Column("by_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(["fortigate_id"], ["mon_fg_devices.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["peer_id"], ["rack_devices.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("fortigate_id", "tunnel", name="uq_rack_tunnel_peers_tunnel"),
    )
    op.create_index("ix_rack_tunnel_peers_peer_id", "rack_tunnel_peers", ["peer_id"])


def downgrade() -> None:
    op.drop_table("rack_tunnel_peers")
