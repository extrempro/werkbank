"""Nummer aus NetBox an Racks und Rack-Geräten, damit Umbenennen beim erneuten Holen nicht schadet

Zurück (downgrade) gehen die Nummern verloren.

Revision ID: 0177
Revises: 0176
"""

import sqlalchemy as sa
from alembic import op

revision = "0177"
down_revision = "0176"
branch_labels = None
depends_on = None

TABLES = ("racks", "rack_devices")


def upgrade() -> None:
    for table in TABLES:
        op.add_column(table, sa.Column("netbox_id", sa.Integer(), nullable=True))
        op.create_unique_constraint(op.f(f"uq_{table}_netbox_id"), table, ["netbox_id"])


def downgrade() -> None:
    for table in TABLES:
        op.drop_constraint(op.f(f"uq_{table}_netbox_id"), table, type_="unique")
        op.drop_column(table, "netbox_id")
