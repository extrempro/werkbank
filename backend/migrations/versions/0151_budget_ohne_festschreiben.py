"""IT-Budget: Spalten für Bewilligen und Festschreiben entfernen

Seit 0.294.0 ist der Rahmen ein fester Betrag; es gibt kein Bewilligen und kein Festschreiben
mehr. ``budget_frames.approved_at``/``approved_by`` und ``budget_plan_values.frozen_cents``/
``frozen_kind`` werden nicht mehr gelesen oder geschrieben und fallen weg. Der Rückweg legt die
Spalten leer wieder an.

Revision ID: 0151
Revises: 0150
Erstellt: 2026-12-17
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0151"
down_revision: str | None = "0150"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint(op.f("ck_budget_plan_values_frozen_kind"), "budget_plan_values")
    op.drop_constraint(op.f("ck_budget_plan_values_frozen"), "budget_plan_values")
    op.drop_column("budget_plan_values", "frozen_kind")
    op.drop_column("budget_plan_values", "frozen_cents")
    op.drop_column("budget_frames", "approved_by")
    op.drop_column("budget_frames", "approved_at")


def downgrade() -> None:
    op.add_column(
        "budget_frames", sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column(
        "budget_frames",
        sa.Column("approved_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=True),
    )
    op.add_column("budget_plan_values", sa.Column("frozen_cents", sa.BigInteger(), nullable=True))
    op.add_column(
        "budget_plan_values", sa.Column("frozen_kind", sa.String(length=10), nullable=True)
    )
    op.create_check_constraint(
        op.f("ck_budget_plan_values_frozen"),
        "budget_plan_values",
        "frozen_cents IS NULL OR frozen_cents >= 0",
    )
    op.create_check_constraint(
        op.f("ck_budget_plan_values_frozen_kind"),
        "budget_plan_values",
        "frozen_kind IS NULL OR frozen_kind IN ('fix', 'geplant')",
    )
