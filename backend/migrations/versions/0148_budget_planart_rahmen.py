"""IT-Budget: Planart je Budgetposten und Rahmen je Geschäftsjahr

``plan_type`` ordnet einen Posten ein: ``fix`` (Fixkosten), ``geplant`` (geplant zusätzlich)
oder ``ungeplant``. Bestehende Posten mit Vertrag oder mehrjähriger Laufzeit werden Fixkosten,
alle anderen „geplant“; Ungeplantes ordnet der Budgetverwalter danach selbst zu.

``budget_frames`` hält den Rahmen (Gesamtsumme) je Geschäftsjahr.

Revision ID: 0148
Revises: 0147
Erstellt: 2026-12-16
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0148"
down_revision: str | None = "0147"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "budget_items",
        sa.Column("plan_type", sa.String(length=12), nullable=False, server_default="geplant"),
    )
    op.create_check_constraint(
        op.f("ck_budget_items_plan_type"),
        "budget_items",
        "plan_type IN ('fix', 'geplant', 'ungeplant')",
    )
    op.execute(
        "UPDATE budget_items SET plan_type = 'fix' "
        "WHERE end_year IS NULL OR end_year > start_year "
        "OR id IN (SELECT item_id FROM budget_contract_items)"
    )
    op.create_table(
        "budget_frames",
        sa.Column("year", sa.Integer(), primary_key=True, autoincrement=False),
        sa.Column("amount_cents", sa.BigInteger(), nullable=False),
        sa.Column("note", sa.String(length=500), nullable=False, server_default=""),
        sa.Column("updated_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.CheckConstraint("amount_cents >= 0", name=op.f("ck_budget_frames_amount")),
    )


def downgrade() -> None:
    op.drop_table("budget_frames")
    op.drop_constraint(op.f("ck_budget_items_plan_type"), "budget_items", type_="check")
    op.drop_column("budget_items", "plan_type")
