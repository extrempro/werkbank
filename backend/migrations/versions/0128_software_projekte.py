"""Software: entfernte Bestandteile (Doku-Verweise) und erledigte Vorschläge aus Projekten

Revision ID: 0128
Revises: 0127
Erstellt: 2026-12-06
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0128"
down_revision: str | None = "0127"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "software_components",
        sa.Column("removed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "software_project_links",
        sa.Column("proposal_done", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )


def downgrade() -> None:
    op.drop_column("software_project_links", "proposal_done")
    op.drop_column("software_components", "removed_at")
