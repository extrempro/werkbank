"""Lizenzverwaltung: Personen im Kontingent, deren Konto in Entra jetzt Gast ist

Der Abgleich hielt sie bisher für gelöscht; der nächste Lauf setzt den Stand richtig.

Revision ID: 0168
Revises: 0167
"""

import sqlalchemy as sa
from alembic import op

revision = "0168"
down_revision = "0167"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "lic_quota_members",
        sa.Column("is_guest", sa.Boolean(), server_default=sa.false(), nullable=False),
    )


def downgrade() -> None:
    op.drop_column("lic_quota_members", "is_guest")
