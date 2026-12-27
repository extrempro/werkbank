"""Access Points auf dem Grundriss: Plätze, Geräte darauf und ihr Verlauf

Zurück (downgrade) gehen Plätze, Geräte und Verlauf verloren; Grundrisse, Räume und Patchfelder
bleiben.

Revision ID: 0185
Revises: 0184
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0185"
down_revision = "0184"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "plan_devices",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=20), server_default="access_point", nullable=False),
        sa.Column("name", sa.String(length=80), server_default="", nullable=False),
        sa.Column("model", sa.String(length=80), server_default="", nullable=False),
        sa.Column("serial", sa.String(length=80), server_default="", nullable=False),
        sa.Column("firmware", sa.String(length=80), server_default="", nullable=False),
        sa.Column("source", sa.String(length=10), nullable=False),
        sa.Column("fortigate_id", sa.Integer(), nullable=True),
        sa.Column("state", sa.String(length=10), server_default="", nullable=False),
        sa.Column("seen_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "source IN ('fortigate', 'hand')", name=op.f("ck_plan_devices_source_known")
        ),
        sa.CheckConstraint(
            "state IN ('', 'online', 'offline', 'fehlt', 'unbekannt')",
            name=op.f("ck_plan_devices_state_known"),
        ),
        sa.ForeignKeyConstraint(
            ["fortigate_id"],
            ["mon_fg_devices.id"],
            name=op.f("fk_plan_devices_fortigate_id_mon_fg_devices"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_devices")),
    )
    op.create_index(
        op.f("ix_plan_devices_fortigate_id"), "plan_devices", ["fortigate_id"], unique=False
    )
    op.create_index(
        "uq_plan_devices_serial",
        "plan_devices",
        [sa.text("lower(serial)")],
        unique=True,
        postgresql_where=sa.text("serial <> ''"),
    )
    op.create_table(
        "plan_places",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=20), server_default="access_point", nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.Column("floor_id", sa.Integer(), nullable=False),
        sa.Column("x", sa.Float(), nullable=True),
        sa.Column("y", sa.Float(), nullable=True),
        sa.Column("area_id", sa.Integer(), nullable=True),
        sa.Column("port_id", sa.Integer(), nullable=True),
        sa.Column("needs_poe", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("note", sa.String(length=1000), server_default="", nullable=False),
        sa.Column("device_id", sa.Integer(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("updated_by", sa.String(length=200), server_default="", nullable=False),
        sa.Column("updated_by_id", sa.Uuid(), nullable=True),
        sa.CheckConstraint(
            "(x IS NULL) = (y IS NULL)", name=op.f("ck_plan_places_position_complete")
        ),
        sa.CheckConstraint(
            "x BETWEEN 0 AND 100 AND y BETWEEN 0 AND 100",
            name=op.f("ck_plan_places_position_range"),
        ),
        sa.ForeignKeyConstraint(
            ["area_id"],
            ["net_areas.id"],
            name=op.f("fk_plan_places_area_id_net_areas"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["device_id"],
            ["plan_devices.id"],
            name=op.f("fk_plan_places_device_id_plan_devices"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["floor_id"],
            ["inventory_floors.id"],
            name=op.f("fk_plan_places_floor_id_inventory_floors"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["port_id"],
            ["rack_ports.id"],
            name=op.f("fk_plan_places_port_id_rack_ports"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by_id"],
            ["users.id"],
            name=op.f("fk_plan_places_updated_by_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_places")),
        sa.UniqueConstraint("device_id", name=op.f("uq_plan_places_device_id")),
        sa.UniqueConstraint("port_id", name=op.f("uq_plan_places_port_id")),
    )
    op.create_index(op.f("ix_plan_places_area_id"), "plan_places", ["area_id"], unique=False)
    op.create_index(op.f("ix_plan_places_floor_id"), "plan_places", ["floor_id"], unique=False)
    op.create_index("uq_plan_places_name", "plan_places", [sa.text("lower(name)")], unique=True)
    op.create_table(
        "plan_place_history",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("place_id", sa.Integer(), nullable=False),
        sa.Column(
            "at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column("action", sa.String(length=20), nullable=False),
        sa.Column("changes", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("by", sa.String(length=200), server_default="", nullable=False),
        sa.Column("by_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(
            ["by_id"],
            ["users.id"],
            name=op.f("fk_plan_place_history_by_id_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["place_id"],
            ["plan_places.id"],
            name=op.f("fk_plan_place_history_place_id_plan_places"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_plan_place_history")),
    )
    op.create_index(
        op.f("ix_plan_place_history_place_id"), "plan_place_history", ["place_id"], unique=False
    )


def downgrade() -> None:
    op.drop_table("plan_place_history")
    op.drop_table("plan_places")
    op.drop_table("plan_devices")
