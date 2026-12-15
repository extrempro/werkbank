"""Rückmeldungen: Antworten auch von der Person, die gemeldet hat

``side`` hält fest, wer eine Antwort geschrieben hat: ``it`` (Werkbank-Admin, wie bisher) oder
``person`` (wer die Rückmeldung gegeben hat). Bestehende Antworten sind alle von der IT.

Revision ID: 0147
Revises: 0146
Erstellt: 2026-12-15
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0147"
down_revision: str | None = "0146"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "feedback_replies",
        sa.Column("side", sa.String(length=8), nullable=False, server_default="it"),
    )
    op.create_check_constraint(
        op.f("ck_feedback_replies_side"), "feedback_replies", "side IN ('it', 'person')"
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_feedback_replies_side"), "feedback_replies", type_="check")
    op.drop_column("feedback_replies", "side")
