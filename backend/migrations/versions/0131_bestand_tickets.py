"""IT-Bestand: Tickets an Verleih, Ausgabe und Rückgabe

Revision ID: 0131
Revises: 0130
Erstellt: 2026-12-07
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0131"
down_revision: str | None = "0130"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "inventory_ticket_links",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("object_id", sa.Integer(), nullable=False),
        sa.Column(
            "ticket_id",
            sa.Uuid(),
            sa.ForeignKey("tickets.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("created_by_name", sa.String(256), nullable=False, server_default=""),
        sa.Column("created_by_oid", sa.String(64), nullable=False, server_default=""),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint("kind", "object_id", "ticket_id", name="uq_inventory_ticket_links"),
    )
    op.create_index(
        "ix_inventory_ticket_links_object", "inventory_ticket_links", ["kind", "object_id"]
    )
    op.create_index("ix_inventory_ticket_links_ticket_id", "inventory_ticket_links", ["ticket_id"])


def downgrade() -> None:
    op.drop_table("inventory_ticket_links")
