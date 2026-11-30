"""IT-Budget: Ansprechpartner je Partner, Ansprechpartner je Vertrag

Revision ID: 0108
Revises: 0107
Erstellt: 2026-11-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0108"
down_revision: str | None = "0107"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "budget_contacts",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column(
            "partner_id",
            sa.Integer,
            sa.ForeignKey("budget_partners.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("function", sa.String(120), nullable=False, server_default=""),
        sa.Column(
            "topics",
            postgresql.JSONB,
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("email", sa.String(254), nullable=False, server_default=""),
        sa.Column("phone", sa.String(40), nullable=False, server_default=""),
        sa.Column("mobile", sa.String(40), nullable=False, server_default=""),
        sa.Column("url", sa.String(300), nullable=False, server_default=""),
        sa.Column("note", sa.String(500), nullable=False, server_default=""),
        sa.Column("is_primary", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("active", sa.Boolean, nullable=False, server_default=sa.text("true")),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index("ix_budget_contacts_partner_id", "budget_contacts", ["partner_id"])
    # Höchstens ein Hauptkontakt je Partner
    op.create_index(
        "uq_budget_contacts_primary",
        "budget_contacts",
        ["partner_id"],
        unique=True,
        postgresql_where=sa.text("is_primary"),
    )
    op.add_column(
        "budget_contracts",
        sa.Column(
            "contact_id",
            sa.Integer,
            sa.ForeignKey("budget_contacts.id", ondelete="SET NULL"),
        ),
    )


def downgrade() -> None:
    op.drop_column("budget_contracts", "contact_id")
    op.drop_index("uq_budget_contacts_primary", table_name="budget_contacts")
    op.drop_index("ix_budget_contacts_partner_id", table_name="budget_contacts")
    op.drop_table("budget_contacts")
