"""Ansprechpartner im IT-Budget: wann er erreichbar ist (freier Text)

Zurück (downgrade) gehen diese Angaben verloren.

Revision ID: 0179
Revises: 0178
"""

import sqlalchemy as sa
from alembic import op

revision = "0179"
down_revision = "0178"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "budget_contacts",
        sa.Column("hours", sa.String(length=80), server_default="", nullable=False),
    )


def downgrade() -> None:
    op.drop_column("budget_contacts", "hours")
