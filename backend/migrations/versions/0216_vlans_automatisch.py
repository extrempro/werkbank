"""Gelesene VLANs stehen von selbst am Anschluss

Revision ID: 0216
Revises: 0215
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0216"
down_revision = "0215"
branch_labels = None
depends_on = None

TIME = sa.DateTime(timezone=True)


def upgrade() -> None:
    # Vorhandene Switches bleiben von Hand gepflegt, bis jemand sie umstellt
    op.add_column(
        "rack_devices",
        sa.Column("vlans_auto", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.add_column(
        "rack_devices",
        sa.Column("vlans_source", sa.String(100), server_default="", nullable=False),
    )
    op.add_column("rack_devices", sa.Column("vlans_seen_at", TIME, nullable=True))
    op.add_column("rack_history", sa.Column("read_from", TIME, nullable=True))
    op.create_table(
        "rack_vlan_ports",
        sa.Column("port_id", sa.Integer(), nullable=False),
        sa.Column("mode", sa.String(10), server_default="", nullable=False),
        sa.Column("reason", sa.String(500), server_default="", nullable=False),
        sa.Column("at", TIME, nullable=True),
        sa.Column("by", sa.String(200), server_default="", nullable=False),
        sa.Column("by_id", sa.Uuid(), nullable=True),
        sa.Column("missing", postgresql.JSONB(), nullable=True),
        sa.Column(
            "moves", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False
        ),
        sa.Column("no_radius", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.CheckConstraint("mode IN ('', 'fest', 'radius')", name="mode"),
        sa.ForeignKeyConstraint(["port_id"], ["rack_ports.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("port_id"),
    )


def downgrade() -> None:
    op.drop_table("rack_vlan_ports")
    op.drop_column("rack_history", "read_from")
    op.drop_column("rack_devices", "vlans_seen_at")
    op.drop_column("rack_devices", "vlans_source")
    op.drop_column("rack_devices", "vlans_auto")
