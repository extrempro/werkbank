"""Tickets: Eingangsweg „persönlich“ (jemand kommt vorbei)

Revision ID: 0117
Revises: 0116
Erstellt: 2026-12-02
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0117"
down_revision: str | None = "0116"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

NAME = "ck_ticket_channel"


def upgrade() -> None:
    op.drop_constraint(NAME, "tickets", type_="check")
    op.create_check_constraint(NAME, "tickets", "channel IN ('mail', 'manual', 'phone', 'person')")


def downgrade() -> None:
    op.execute("UPDATE tickets SET channel = 'manual' WHERE channel = 'person'")
    op.drop_constraint(NAME, "tickets", type_="check")
    op.create_check_constraint(NAME, "tickets", "channel IN ('mail', 'manual', 'phone')")
