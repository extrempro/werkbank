"""IT-Budget: Jahresplanung mit Planwerten je Posten und Festschreiben

``budget_plan_values`` hält je Geschäftsjahr und Budgetposten einen abweichend geplanten Betrag
mit Grund und nach dem Festschreiben den festen Plan. ``budget_frames`` bekommt, wann und von wem
der Rahmen bewilligt und der Plan festgeschrieben wurde.

Revision ID: 0150
Revises: 0149
Erstellt: 2026-12-16
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0150"
down_revision: str | None = "0149"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "budget_frames", sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column(
        "budget_frames",
        sa.Column("approved_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=True),
    )
    op.create_table(
        "budget_plan_values",
        sa.Column("year", sa.Integer(), primary_key=True, autoincrement=False),
        sa.Column(
            "item_id",
            sa.Integer(),
            sa.ForeignKey("budget_items.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("hand_cents", sa.BigInteger(), nullable=True),
        sa.Column("reason", sa.String(length=300), nullable=False, server_default=""),
        sa.Column("frozen_cents", sa.BigInteger(), nullable=True),
        sa.Column("frozen_kind", sa.String(length=10), nullable=True),
        sa.Column("updated_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.CheckConstraint(
            "hand_cents IS NULL OR hand_cents >= 0", name=op.f("ck_budget_plan_values_hand")
        ),
        sa.CheckConstraint(
            "frozen_cents IS NULL OR frozen_cents >= 0", name=op.f("ck_budget_plan_values_frozen")
        ),
        sa.CheckConstraint(
            "frozen_kind IS NULL OR frozen_kind IN ('fix', 'geplant')",
            name=op.f("ck_budget_plan_values_frozen_kind"),
        ),
    )


def downgrade() -> None:
    op.drop_table("budget_plan_values")
    op.drop_column("budget_frames", "approved_by")
    op.drop_column("budget_frames", "approved_at")
