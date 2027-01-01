"""Messwerte aus Prüfprotokollen fester Leitungen

Der Weg zurück entfernt die gelesenen Messwerte; die Prüfprotokolle bleiben. „Mit Mängeln“ gilt
danach wieder für alle Nummern des Protokolls, nicht nur für die durchgefallenen.

Revision ID: 0220
Revises: 0219
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0220"
down_revision = "0219"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "rack_run_tests",
        sa.Column("faults", sa.ARRAY(sa.Integer()), server_default="{}", nullable=False),
    )
    op.add_column("rack_run_tests", sa.Column("readings", JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("rack_run_tests", "readings")
    op.drop_column("rack_run_tests", "faults")
