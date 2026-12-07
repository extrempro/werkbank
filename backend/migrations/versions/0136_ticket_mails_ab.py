"""Tickets: „Mails ab“ je Bereich (ältere Mails im Postfach bleiben unberührt).

Revision ID: 0136
Revises: 0135
Erstellt: 2026-12-07

Bestehende Bereiche bekommen keinen Zeitpunkt (NULL = alle Mails wie bisher); ihr Posteingang
ist bereits abgearbeitet. Neue oder gewechselte Postfächer setzen ihn auf den Zeitpunkt der
Änderung.
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0136"
down_revision: str | None = "0135"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("ticket_areas", sa.Column("mail_since", sa.DateTime(timezone=True)))


def downgrade() -> None:
    op.drop_column("ticket_areas", "mail_since")
