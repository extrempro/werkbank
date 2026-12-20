"""IT-Budget: Anteil je Budgetposten an den Kosten eines Vertrags

``share_bp`` in Hundertstel Prozent (10000 = 100 %); NULL heißt automatisch nach den Beträgen der
Posten. Bestehende Zuordnungen bleiben automatisch.

Revision ID: 0149
Revises: 0148
Erstellt: 2026-12-16
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0149"
down_revision: str | None = "0148"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("budget_contract_items", sa.Column("share_bp", sa.Integer(), nullable=True))
    op.create_check_constraint(
        op.f("ck_budget_contract_items_share_bp"),
        "budget_contract_items",
        "share_bp IS NULL OR share_bp BETWEEN 0 AND 10000",
    )


def downgrade() -> None:
    op.drop_constraint(
        op.f("ck_budget_contract_items_share_bp"), "budget_contract_items", type_="check"
    )
    op.drop_column("budget_contract_items", "share_bp")
