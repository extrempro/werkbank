"""Gelesene VLANs der Switches und der Abgleich mit dem Eingetragenen

Revision ID: 0196
Revises: 0195
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0196"
down_revision = "0195"
branch_labels = None
depends_on = None

TIME = sa.DateTime(timezone=True)


def _readings() -> None:
    op.create_table(
        "rack_vlan_readings",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("key", sa.String(80), nullable=False),
        sa.Column("name", sa.String(255), server_default="", nullable=False),
        sa.Column("serial", sa.String(80), server_default="", nullable=False),
        sa.Column("fortigate_id", sa.Integer(), nullable=True),
        sa.Column(
            "data",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column("complete", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("note", sa.String(200), server_default="", nullable=False),
        sa.Column("read_at", TIME, nullable=True),
        sa.ForeignKeyConstraint(["fortigate_id"], ["mon_fg_devices.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("kind", "key", name="uq_rack_vlan_readings_key"),
    )
    op.create_index("ix_rack_vlan_readings_fortigate_id", "rack_vlan_readings", ["fortigate_id"])


def _sources() -> None:
    op.create_table(
        "rack_vlan_sources",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("device_id", sa.Integer(), nullable=True),
        sa.Column("stack_id", sa.Integer(), nullable=True),
        sa.Column("reading_id", sa.Integer(), nullable=True),
        sa.Column("auto", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("at", TIME, server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("(device_id IS NULL) <> (stack_id IS NULL)", name="one_target"),
        sa.CheckConstraint("reading_id IS NOT NULL OR NOT auto", name="auto_has_reading"),
        sa.ForeignKeyConstraint(["device_id"], ["rack_devices.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["stack_id"], ["rack_stacks.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["reading_id"], ["rack_vlan_readings.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("device_id"),
        sa.UniqueConstraint("stack_id"),
        sa.UniqueConstraint("reading_id"),
    )
    op.create_table(
        "rack_vlan_port_links",
        sa.Column("source_id", sa.Integer(), nullable=False),
        sa.Column("read_port", sa.String(80), nullable=False),
        sa.Column("port_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["source_id"], ["rack_vlan_sources.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["port_id"], ["rack_ports.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("source_id", "read_port"),
        sa.UniqueConstraint("port_id"),
    )


def _findings() -> None:
    op.create_table(
        "rack_vlan_findings",
        sa.Column("port_id", sa.Integer(), nullable=False),
        sa.Column("value", sa.String(64), nullable=False),
        sa.Column("since", TIME, nullable=False),
        sa.Column("quiet", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.ForeignKeyConstraint(["port_id"], ["rack_ports.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("port_id"),
    )
    op.create_table(
        "rack_vlan_decisions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("port_id", sa.Integer(), nullable=False),
        sa.Column("action", sa.String(12), nullable=False),
        sa.Column("value", sa.String(64), nullable=False),
        sa.Column("entered", sa.String(300), server_default="", nullable=False),
        sa.Column("found", sa.String(300), server_default="", nullable=False),
        sa.Column("reason", sa.String(500), server_default="", nullable=False),
        sa.Column("active", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("at", TIME, server_default=sa.func.now(), nullable=False),
        sa.Column("by", sa.String(200), server_default="", nullable=False),
        sa.Column("by_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(["port_id"], ["rack_ports.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_rack_vlan_decisions_port_id", "rack_vlan_decisions", ["port_id"])
    op.create_index(
        "uq_rack_vlan_decisions_active",
        "rack_vlan_decisions",
        ["port_id"],
        unique=True,
        postgresql_where=sa.text("active"),
    )


def upgrade() -> None:
    _readings()
    _sources()
    _findings()


def downgrade() -> None:
    op.drop_table("rack_vlan_decisions")
    op.drop_table("rack_vlan_findings")
    op.drop_table("rack_vlan_port_links")
    op.drop_table("rack_vlan_sources")
    op.drop_table("rack_vlan_readings")
