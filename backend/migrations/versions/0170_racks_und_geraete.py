"""Racks & Kabel: Racks, Geräte mit Anschlüssen, Modelle und eigene Felder; Art eines Raums

Neue Tabellen und eine neue Spalte; vorhandene Daten bleiben unverändert. Dazu einige allgemeine
Modelle als Anfang.

Revision ID: 0170
Revises: 0169
"""

import json

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0170"
down_revision = "0169"
branch_labels = None
depends_on = None


Group = dict[str, str | int]


def _group(kind: str, count: int, prefix: str = "", side: str = "vorn", rows: int = 1) -> Group:
    return {"kind": kind, "prefix": prefix, "count": count, "side": side, "rows": rows}


def _power(count: int) -> Group:
    return _group("strom", count, "Netzteil", "hinten")


# Name, Art, Höheneinheiten, halbe Tiefe, Anschlüsse
MODELS = (
    (
        "Switch, 48 Ports",
        "switch",
        1,
        False,
        [_group("kupfer", 48, rows=2), _group("lwl", 4, "SFP"), _power(2)],
    ),
    (
        "Switch, 24 Ports",
        "switch",
        1,
        False,
        [_group("kupfer", 24, rows=2), _group("lwl", 4, "SFP"), _power(1)],
    ),
    ("Server, 1 HE", "server", 1, False, [_group("kupfer", 4, "NIC", "hinten"), _power(2)]),
    ("Server, 2 HE", "server", 2, False, [_group("kupfer", 4, "NIC", "hinten"), _power(2)]),
    ("NAS, 2 HE", "speicher", 2, False, [_group("kupfer", 4, "LAN", "hinten"), _power(2)]),
    ("Patchfeld, 24 Kupfer", "patchfeld", 1, True, [_group("kupfer", 24)]),
    ("Patchfeld, 24 LWL", "patchfeld", 1, True, [_group("lwl", 24)]),
    ("Steckdosenleiste, 12 Dosen", "leiste", 1, True, [_group("strom", 12, "Dose")]),
)


def upgrade() -> None:
    op.create_table(
        "rack_fields",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("type", sa.String(length=10), server_default="text", nullable=False),
        sa.Column(
            "kinds",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rack_fields")),
        sa.UniqueConstraint("name", name=op.f("uq_rack_fields_name")),
    )
    op.create_table(
        "rack_models",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("units", sa.Integer(), server_default="1", nullable=False),
        sa.Column("half_depth", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column(
            "ports",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column("inventory_model_id", sa.Integer(), nullable=True),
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
        sa.ForeignKeyConstraint(
            ["inventory_model_id"],
            ["inventory_models.id"],
            name=op.f("fk_rack_models_inventory_model_id_inventory_models"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rack_models")),
        sa.UniqueConstraint("name", name=op.f("uq_rack_models_name")),
    )
    op.create_index(
        op.f("ix_rack_models_inventory_model_id"),
        "rack_models",
        ["inventory_model_id"],
        unique=False,
    )
    op.create_table(
        "racks",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("room_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.Column("units", sa.Integer(), nullable=False),
        sa.Column("note", sa.String(length=1000), server_default="", nullable=False),
        sa.Column("area_id", sa.Integer(), nullable=True),
        sa.Column("position_id", sa.Integer(), nullable=True),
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
        sa.CheckConstraint("units BETWEEN 1 AND 60", name=op.f("ck_racks_units_range")),
        sa.ForeignKeyConstraint(
            ["area_id"],
            ["net_areas.id"],
            name=op.f("fk_racks_area_id_net_areas"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["position_id"],
            ["inventory_positions.id"],
            name=op.f("fk_racks_position_id_inventory_positions"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["room_id"],
            ["inventory_rooms.id"],
            name=op.f("fk_racks_room_id_inventory_rooms"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by_id"],
            ["users.id"],
            name=op.f("fk_racks_updated_by_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_racks")),
    )
    op.create_index(op.f("ix_racks_area_id"), "racks", ["area_id"], unique=False)
    op.create_index(op.f("ix_racks_position_id"), "racks", ["position_id"], unique=False)
    op.create_index(op.f("ix_racks_room_id"), "racks", ["room_id"], unique=False)
    op.create_index(
        "uq_racks_room_name", "racks", ["room_id", sa.literal_column("lower(name)")], unique=True
    )
    op.create_table(
        "rack_devices",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("model", sa.String(length=120), server_default="", nullable=False),
        sa.Column("units", sa.Integer(), server_default="1", nullable=False),
        sa.Column("half_depth", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("rack_id", sa.Integer(), nullable=True),
        sa.Column("unit", sa.Integer(), nullable=True),
        sa.Column("side", sa.String(length=6), server_default="vorn", nullable=False),
        sa.Column("area_id", sa.Integer(), nullable=True),
        sa.Column("position_id", sa.Integer(), nullable=True),
        sa.Column("hardware_id", sa.Integer(), nullable=True),
        sa.Column("serial", sa.String(length=80), server_default="", nullable=False),
        sa.Column("host_id", sa.Integer(), nullable=True),
        sa.Column("firmware", sa.String(length=80), server_default="", nullable=False),
        sa.Column("firmware_on", sa.Date(), nullable=True),
        sa.Column("maintenance_until", sa.Date(), nullable=True),
        sa.Column("note", sa.Text(), server_default="", nullable=False),
        sa.Column(
            "fields",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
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
        sa.CheckConstraint("side IN ('vorn', 'hinten')", name=op.f("ck_rack_devices_side_known")),
        sa.CheckConstraint(
            "(rack_id IS NULL) = (unit IS NULL)", name=op.f("ck_rack_devices_place_complete")
        ),
        sa.CheckConstraint("units BETWEEN 1 AND 60", name=op.f("ck_rack_devices_units_range")),
        sa.ForeignKeyConstraint(
            ["area_id"],
            ["net_areas.id"],
            name=op.f("fk_rack_devices_area_id_net_areas"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["hardware_id"],
            ["inventory_hardware.id"],
            name=op.f("fk_rack_devices_hardware_id_inventory_hardware"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["host_id"],
            ["net_hosts.id"],
            name=op.f("fk_rack_devices_host_id_net_hosts"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["position_id"],
            ["inventory_positions.id"],
            name=op.f("fk_rack_devices_position_id_inventory_positions"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["rack_id"],
            ["racks.id"],
            name=op.f("fk_rack_devices_rack_id_racks"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by_id"],
            ["users.id"],
            name=op.f("fk_rack_devices_updated_by_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rack_devices")),
        sa.UniqueConstraint("hardware_id", name=op.f("uq_rack_devices_hardware_id")),
    )
    op.create_index(op.f("ix_rack_devices_area_id"), "rack_devices", ["area_id"], unique=False)
    op.create_index(op.f("ix_rack_devices_host_id"), "rack_devices", ["host_id"], unique=False)
    op.create_index(op.f("ix_rack_devices_kind"), "rack_devices", ["kind"], unique=False)
    op.create_index(
        op.f("ix_rack_devices_position_id"), "rack_devices", ["position_id"], unique=False
    )
    op.create_index(op.f("ix_rack_devices_rack_id"), "rack_devices", ["rack_id"], unique=False)
    op.create_index(
        "uq_rack_devices_name", "rack_devices", [sa.literal_column("lower(name)")], unique=True
    )
    op.create_table(
        "rack_history",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("rack_id", sa.Integer(), nullable=True),
        sa.Column("device_id", sa.Integer(), nullable=True),
        sa.Column(
            "at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column("action", sa.String(length=20), nullable=False),
        sa.Column("changes", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("by", sa.String(length=200), server_default="", nullable=False),
        sa.Column("by_id", sa.Uuid(), nullable=True),
        sa.CheckConstraint(
            "(rack_id IS NULL) <> (device_id IS NULL)", name=op.f("ck_rack_history_one_target")
        ),
        sa.ForeignKeyConstraint(
            ["by_id"], ["users.id"], name=op.f("fk_rack_history_by_id_users"), ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["device_id"],
            ["rack_devices.id"],
            name=op.f("fk_rack_history_device_id_rack_devices"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["rack_id"],
            ["racks.id"],
            name=op.f("fk_rack_history_rack_id_racks"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rack_history")),
    )
    op.create_index(op.f("ix_rack_history_device_id"), "rack_history", ["device_id"], unique=False)
    op.create_index(op.f("ix_rack_history_rack_id"), "rack_history", ["rack_id"], unique=False)
    op.create_table(
        "rack_port_groups",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("device_id", sa.Integer(), nullable=False),
        sa.Column("sort", sa.Integer(), server_default="0", nullable=False),
        sa.Column("kind", sa.String(length=30), nullable=False),
        sa.Column("prefix", sa.String(length=20), server_default="", nullable=False),
        sa.Column("side", sa.String(length=6), server_default="vorn", nullable=False),
        sa.Column("rows", sa.Integer(), server_default="1", nullable=False),
        sa.ForeignKeyConstraint(
            ["device_id"],
            ["rack_devices.id"],
            name=op.f("fk_rack_port_groups_device_id_rack_devices"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rack_port_groups")),
    )
    op.create_index(
        op.f("ix_rack_port_groups_device_id"), "rack_port_groups", ["device_id"], unique=False
    )
    op.create_table(
        "rack_ports",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("group_id", sa.Integer(), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("label", sa.String(length=80), server_default="", nullable=False),
        sa.ForeignKeyConstraint(
            ["group_id"],
            ["rack_port_groups.id"],
            name=op.f("fk_rack_ports_group_id_rack_port_groups"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rack_ports")),
        sa.UniqueConstraint("group_id", "number", name="uq_rack_ports_group_number"),
    )
    op.create_index(op.f("ix_rack_ports_group_id"), "rack_ports", ["group_id"], unique=False)
    op.add_column(
        "inventory_rooms",
        sa.Column("kind", sa.String(length=12), server_default="", nullable=False),
    )
    for name, kind, units, half, ports in MODELS:
        op.execute(
            sa.text(
                "INSERT INTO rack_models (name, kind, units, half_depth, ports) "
                "VALUES (:name, :kind, :units, :half, CAST(:ports AS jsonb))"
            ).bindparams(name=name, kind=kind, units=units, half=half, ports=json.dumps(ports))
        )


def downgrade() -> None:
    # Das Recht „Racks & Kabel“ kennt der alte Stand nicht
    op.execute(
        "UPDATE users SET permissions = "
        "permissions - 'Racks.Reader' - 'Racks.Editor' - 'Racks.Admin'"
    )
    op.execute("UPDATE permission_profiles SET levels = levels - 'racks'")
    op.drop_column("inventory_rooms", "kind")
    op.drop_table("rack_ports")
    op.drop_table("rack_port_groups")
    op.drop_table("rack_history")
    op.drop_table("rack_devices")
    op.drop_table("racks")
    op.drop_table("rack_models")
    op.drop_table("rack_fields")
