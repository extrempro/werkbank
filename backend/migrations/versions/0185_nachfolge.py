"""IT-Bestand: Nachfolge an einer besetzten Stelle mit Übergabezeit

Revision ID: 0185
Revises: 0184
"""

import sqlalchemy as sa
from alembic import op

revision = "0185"
down_revision = "0184"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "inventory_entries",
        sa.Column("succession", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "inventory_entries",
        sa.Column("replaces_name", sa.String(200), nullable=False, server_default=""),
    )
    op.add_column("inventory_entries", sa.Column("replaces_oid", sa.String(36)))
    op.add_column("inventory_entries", sa.Column("leave_on", sa.Date()))
    op.add_column("inventory_hardware", sa.Column("owner_oid", sa.String(36)))
    op.add_column(
        "inventory_hardware",
        sa.Column("owner_name", sa.String(200), nullable=False, server_default=""),
    )
    op.create_index("ix_inventory_hardware_owner_oid", "inventory_hardware", ["owner_oid"])


def downgrade() -> None:
    """Laufende Nachfolgen gehen verloren: Ohne die Aufgabe bleibt ein gewöhnlicher Eintritt."""
    op.execute("DELETE FROM inventory_entry_tasks WHERE kind = 'wechsel'")
    op.drop_index("ix_inventory_hardware_owner_oid", table_name="inventory_hardware")
    op.drop_column("inventory_hardware", "owner_name")
    op.drop_column("inventory_hardware", "owner_oid")
    op.drop_column("inventory_entries", "leave_on")
    op.drop_column("inventory_entries", "replaces_oid")
    op.drop_column("inventory_entries", "replaces_name")
    op.drop_column("inventory_entries", "succession")
