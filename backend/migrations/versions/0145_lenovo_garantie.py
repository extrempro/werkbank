"""Bestand: Garantie je Gerät aus der Lenovo Support-API

Neue Tabelle ``inventory_warranties`` (ein Eintrag je Gerät mit dem letzten Abruf) und am
Modell ``psref_mtm``: das Maschinentyp-Modell aus der Support-API, wenn der Modellname keins
ist (Monitore), damit PSREF auch für diese Modelle abgefragt werden kann.

Revision ID: 0145
Revises: 0144
Erstellt: 2026-12-14
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0145"
down_revision: str | None = "0144"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "inventory_models",
        sa.Column("psref_mtm", sa.String(length=16), nullable=False, server_default=""),
    )
    op.create_table(
        "inventory_warranties",
        sa.Column(
            "hardware_id",
            sa.Integer,
            sa.ForeignKey("inventory_hardware.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("in_warranty", sa.Boolean, nullable=True),
        sa.Column("ends_on", sa.Date, nullable=True),
        sa.Column("shipped_on", sa.Date, nullable=True),
        sa.Column("purchased_on", sa.Date, nullable=True),
        sa.Column("country", sa.String(80), nullable=False, server_default=""),
        sa.Column("mtm", sa.String(16), nullable=False, server_default=""),
        sa.Column("entries", JSONB(), nullable=True),
        sa.Column("error", sa.String(300), nullable=False, server_default=""),
        sa.Column("checked_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_inventory_warranties_ends_on", "inventory_warranties", ["ends_on"])


def downgrade() -> None:
    op.drop_index("ix_inventory_warranties_ends_on", table_name="inventory_warranties")
    op.drop_table("inventory_warranties")
    op.drop_column("inventory_models", "psref_mtm")
