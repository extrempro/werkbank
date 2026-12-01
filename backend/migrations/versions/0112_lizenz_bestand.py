"""Lizenzverwaltung: Stelle von Hand mit einer Stelle im IT-Bestand verknüpfen

Revision ID: 0112
Revises: 0111
Erstellt: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0112"
down_revision: str | None = "0111"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "lic_positions",
        sa.Column(
            "inventory_position_id",
            sa.Integer,
            sa.ForeignKey(
                "inventory_positions.id",
                ondelete="SET NULL",
                name="fk_lic_positions_inventory_position",
            ),
            nullable=True,
        ),
    )
    op.create_index(
        "ix_lic_positions_inventory_position_id", "lic_positions", ["inventory_position_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_lic_positions_inventory_position_id", table_name="lic_positions")
    op.drop_constraint("fk_lic_positions_inventory_position", "lic_positions", type_="foreignkey")
    op.drop_column("lic_positions", "inventory_position_id")
