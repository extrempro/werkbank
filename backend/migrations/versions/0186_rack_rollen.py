"""Rolle eines Rack-Geräts (z. B. „Core-Switch“), gepflegt in den Stammdaten des IT-Bestands

Zurück (downgrade) gehen die Rollen und ihre Zuordnung verloren.

Revision ID: 0186
Revises: 0184
"""

import sqlalchemy as sa
from alembic import op

revision = "0186"
down_revision = "0184"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "inventory_rack_roles",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(80), nullable=False),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_inventory_rack_roles")),
        sa.UniqueConstraint("name", name=op.f("uq_inventory_rack_roles_name")),
    )
    op.add_column("rack_devices", sa.Column("role_id", sa.Integer(), nullable=True))
    op.create_index(op.f("ix_rack_devices_role_id"), "rack_devices", ["role_id"])
    op.create_foreign_key(
        op.f("fk_rack_devices_role_id_inventory_rack_roles"),
        "rack_devices",
        "inventory_rack_roles",
        ["role_id"],
        ["id"],
        ondelete="RESTRICT",
    )


def downgrade() -> None:
    op.drop_constraint(
        op.f("fk_rack_devices_role_id_inventory_rack_roles"), "rack_devices", type_="foreignkey"
    )
    op.drop_index(op.f("ix_rack_devices_role_id"), "rack_devices")
    op.drop_column("rack_devices", "role_id")
    op.drop_table("inventory_rack_roles")
