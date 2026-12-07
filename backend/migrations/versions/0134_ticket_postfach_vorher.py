"""Tickets: bisheriges Postfach eines Bereichs (für die Befehle des Assistenten).

Revision ID: 0134
Revises: 0133
Erstellt: 2026-12-07
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0134"
down_revision: str | None = "0133"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "ticket_areas",
        sa.Column("mailbox_previous", sa.String(320), nullable=False, server_default=""),
    )


def downgrade() -> None:
    op.drop_column("ticket_areas", "mailbox_previous")
