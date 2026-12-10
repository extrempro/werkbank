"""NetBird-Änderungen: Zeitraum und betroffene Peers für „Ereignisse im Zeitraum“.

Revision ID: 0142
Revises: 0141
Erstellt: 2026-12-10
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0142"
down_revision: str | None = "0141"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("mon_nb_changes", sa.Column("window_from", sa.DateTime(timezone=True)))
    op.add_column(
        "mon_nb_changes",
        sa.Column("member_ids", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
    )


def downgrade() -> None:
    op.drop_column("mon_nb_changes", "member_ids")
    op.drop_column("mon_nb_changes", "window_from")
