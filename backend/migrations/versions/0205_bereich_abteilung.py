"""Zuständige Abteilung am Pflegebereich, als Vorauswahl für neue Einträge

Revision ID: 0205
Revises: 0204
"""

import sqlalchemy as sa
from alembic import op

revision = "0205"
down_revision = "0204"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("net_areas", sa.Column("department_id", sa.Integer(), nullable=True))
    op.create_foreign_key(
        op.f("fk_net_areas_department_id_inventory_departments"),
        "net_areas",
        "inventory_departments",
        ["department_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_index(op.f("ix_net_areas_department_id"), "net_areas", ["department_id"])


def downgrade() -> None:
    op.drop_column("net_areas", "department_id")
