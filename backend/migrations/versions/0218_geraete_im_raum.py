"""Rack-Geräte können ohne Rack in einem Raum stehen, mit Leitung zum Patchfeld

Der Weg zurück entfernt Räume, Stellen und Leitungen der Geräte ohne Rack. Kabel in andere Räume
bleiben gespeichert, obwohl die ältere Version solche Kabel nicht kennt.

Revision ID: 0218
Revises: 0217
"""

import sqlalchemy as sa
from alembic import op

revision = "0218"
down_revision = "0217"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("rack_devices", sa.Column("room_id", sa.Integer(), nullable=True))
    op.add_column(
        "rack_devices", sa.Column("spot", sa.String(80), server_default="", nullable=False)
    )
    op.create_foreign_key(
        op.f("fk_rack_devices_room_id_inventory_rooms"),
        "rack_devices",
        "inventory_rooms",
        ["room_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_index(op.f("ix_rack_devices_room_id"), "rack_devices", ["room_id"])
    op.create_check_constraint(
        op.f("ck_rack_devices_room_alone"),
        "rack_devices",
        "CASE WHEN room_id IS NULL THEN spot = '' ELSE rack_id IS NULL END",
    )
    op.add_column("rack_ports", sa.Column("panel_port_id", sa.Integer(), nullable=True))
    op.create_foreign_key(
        op.f("fk_rack_ports_panel_port_id_rack_ports"),
        "rack_ports",
        "rack_ports",
        ["panel_port_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_unique_constraint(
        op.f("uq_rack_ports_panel_port_id"), "rack_ports", ["panel_port_id"]
    )
    op.create_check_constraint(
        op.f("ck_rack_ports_panel_alone"),
        "rack_ports",
        "panel_port_id IS NULL OR (cable_id IS NULL AND run_id IS NULL)",
    )


def downgrade() -> None:
    op.drop_column("rack_ports", "panel_port_id")
    op.drop_column("rack_devices", "spot")
    op.drop_column("rack_devices", "room_id")
