"""Tickets: Anhänge an Antworten und Notizen hochladen

Hochgeladene Dateien liegen bis zum Senden ohne Eintrag (`entry_id` leer) beim Ticket; wer sie
hochgeladen hat, steht in `uploaded_by_oid`.

Revision ID: 0115
Revises: 0114
Erstellt: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0115"
down_revision: str | None = "0114"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("ticket_attachments", sa.Column("uploaded_by_oid", sa.String(64), nullable=True))


def downgrade() -> None:
    op.drop_column("ticket_attachments", "uploaded_by_oid")
