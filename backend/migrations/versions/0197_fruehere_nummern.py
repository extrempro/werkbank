"""Frühere Nummern von Stellen und Arbeitsplätzen

Bekommen vorhandene Einträge ein neues Präfix, bleibt die bisherige Nummer hier stehen, damit die
Suche sie findet. Zurück (downgrade) gehen nur die früheren Nummern verloren, die geltenden
bleiben.

Revision ID: 0197
Revises: 0196
"""

import sqlalchemy as sa
from alembic import op

revision = "0197"
down_revision = "0196"
branch_labels = None
depends_on = None

TABLES = ("inventory_positions", "inventory_workplaces")


def upgrade() -> None:
    for table in TABLES:
        op.add_column(
            table, sa.Column("former_numbers", sa.Text(), nullable=False, server_default="")
        )


def downgrade() -> None:
    for table in reversed(TABLES):
        op.drop_column(table, "former_numbers")
