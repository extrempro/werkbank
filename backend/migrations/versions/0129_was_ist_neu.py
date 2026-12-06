"""„Was ist neu“: Release Notes je Person ein/aus, gesehene Highlights, „Später“

Revision ID: 0129
Revises: 0128
Erstellt: 2026-12-06
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0129"
down_revision: str | None = "0128"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("release_notes", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )
    op.add_column("users", sa.Column("whats_new_seen", sa.String(20), nullable=True))
    op.add_column(
        "users",
        sa.Column("whats_new_later", sa.Integer(), nullable=False, server_default=sa.text("0")),
    )
    op.add_column(
        "users", sa.Column("whats_new_later_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    for column in ("whats_new_later_at", "whats_new_later", "whats_new_seen", "release_notes"):
        op.drop_column("users", column)
