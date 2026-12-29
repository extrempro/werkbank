"""Standorte, die eine FortiGate mit Access Points versorgt, von Hand gewählt

Revision ID: 0204
Revises: 0203
"""

import sqlalchemy as sa
from alembic import op

revision = "0204"
down_revision = "0203"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "plan_gate_sites",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("fortigate_id", sa.Integer(), nullable=False),
        sa.Column("site_id", sa.Integer(), nullable=False),
        sa.Column("at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("by", sa.String(200), server_default="", nullable=False),
        sa.Column("by_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(["fortigate_id"], ["mon_fg_devices.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["site_id"], ["inventory_sites.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("fortigate_id", "site_id", name="uq_plan_gate_sites_site"),
    )
    op.create_index("ix_plan_gate_sites_site_id", "plan_gate_sites", ["site_id"])


def downgrade() -> None:
    op.drop_table("plan_gate_sites")
