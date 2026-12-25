"""IT-Bestand, Netz: interne Netze mit Adressen, Bereichen und Verlauf

Nur neue Tabellen; vorhandene Daten bleiben unverändert.

Revision ID: 0169
Revises: 0168
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0169"
down_revision = "0168"
branch_labels = None
depends_on = None


def _stamps() -> list[sa.Column[object]]:
    return [
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    ]


def _author() -> list[sa.Column[object]]:
    return [
        sa.Column("updated_by", sa.String(200), server_default="", nullable=False),
        sa.Column("updated_by_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
    ]


def upgrade() -> None:
    op.create_table(
        "net_areas",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(80), nullable=False, unique=True),
        sa.Column("note", sa.String(300), server_default="", nullable=False),
        *_stamps(),
    )
    op.create_table(
        "net_area_grants",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "area_id",
            sa.Integer(),
            sa.ForeignKey("net_areas.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column(
            "profile_id", sa.Integer(), sa.ForeignKey("permission_profiles.id", ondelete="CASCADE")
        ),
        sa.CheckConstraint(
            "(user_id IS NULL) <> (profile_id IS NULL)", name="ck_net_area_grants_target"
        ),
        sa.UniqueConstraint("area_id", "user_id", name="uq_net_area_grants_user"),
        sa.UniqueConstraint("area_id", "profile_id", name="uq_net_area_grants_profile"),
    )
    for column in ("area_id", "user_id", "profile_id"):
        op.create_index(f"ix_net_area_grants_{column}", "net_area_grants", [column])
    op.create_table(
        "net_subnets",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("cidr", sa.String(50), nullable=False, unique=True),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("vlan", sa.Integer()),
        sa.Column("dhcp_from", sa.String(45), server_default="", nullable=False),
        sa.Column("dhcp_to", sa.String(45), server_default="", nullable=False),
        sa.Column("note", sa.Text(), server_default="", nullable=False),
        sa.Column("area_id", sa.Integer(), sa.ForeignKey("net_areas.id", ondelete="RESTRICT")),
        sa.Column(
            "site_id", sa.Integer(), sa.ForeignKey("inventory_sites.id", ondelete="RESTRICT")
        ),
        sa.Column(
            "position_id",
            sa.Integer(),
            sa.ForeignKey("inventory_positions.id", ondelete="RESTRICT"),
        ),
        *_stamps(),
        *_author(),
    )
    for column in ("area_id", "site_id", "position_id"):
        op.create_index(f"ix_net_subnets_{column}", "net_subnets", [column])
    op.create_table(
        "net_hosts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "subnet_id",
            sa.Integer(),
            sa.ForeignKey("net_subnets.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("address", sa.String(45), nullable=False, unique=True),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("kind", sa.String(20), server_default="vergeben", nullable=False),
        sa.Column(
            "hardware_id", sa.Integer(), sa.ForeignKey("inventory_hardware.id", ondelete="SET NULL")
        ),
        sa.Column("note", sa.String(1000), server_default="", nullable=False),
        *_stamps(),
        *_author(),
    )
    for column in ("subnet_id", "hardware_id"):
        op.create_index(f"ix_net_hosts_{column}", "net_hosts", [column])
    op.create_table(
        "net_subnet_history",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "subnet_id",
            sa.Integer(),
            sa.ForeignKey("net_subnets.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("action", sa.String(20), nullable=False),
        sa.Column("changes", postgresql.JSONB(), nullable=False),
        sa.Column("by", sa.String(200), server_default="", nullable=False),
        sa.Column("by_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
    )
    op.create_index("ix_net_subnet_history_subnet_id", "net_subnet_history", ["subnet_id"])


def downgrade() -> None:
    # Verlauf der internen Adressen gehört zu den Netzen; der Verlauf öffentlicher IPs bleibt
    op.execute(
        "DELETE FROM net_ip_history h USING net_subnets n "
        "WHERE CAST(h.address AS inet) <<= CAST(n.cidr AS inet) AND h.at >= n.created_at"
    )
    # Die Stufe „Verwalten“ kennt der alte Stand nicht: zurück auf „Pflegen“
    op.execute("UPDATE users SET permissions = permissions - 'Netz.Admin'")
    op.execute(
        "UPDATE permission_profiles SET levels = jsonb_set(levels, '{netz}', '2') "
        "WHERE levels ->> 'netz' = '3'"
    )
    for table in (
        "net_subnet_history",
        "net_hosts",
        "net_subnets",
        "net_area_grants",
        "net_areas",
    ):
        op.drop_table(table)
