"""Reihenfolge der Racks in einem Raum

Leer heißt „noch nicht geordnet“: Bis jemand ordnet, stehen die Racks weiter nach Namen. Zurück
(downgrade) geht die Reihenfolge verloren.

Revision ID: 0188
Revises: 0187
"""

import sqlalchemy as sa
from alembic import op

revision = "0188"
down_revision = "0187"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("racks", sa.Column("position", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("racks", "position")
