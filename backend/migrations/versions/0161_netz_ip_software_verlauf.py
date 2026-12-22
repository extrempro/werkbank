"""IT-Bestand, Netz: öffentliche Adressen mit Software (Zuständigkeit) und eigenem Verlauf

Rückweg: Spalte und Tabelle entfallen.

Revision ID: 0161
Revises: 0160
Erstellt: 2026-12-22
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0161"
down_revision: str | None = "0160"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("net_ip_addresses", sa.Column("software_id", sa.Integer(), nullable=True))
    op.create_foreign_key(
        op.f("fk_net_ip_addresses_software_id_software"),
        "net_ip_addresses",
        "software",
        ["software_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        op.f("ix_net_ip_addresses_software_id"), "net_ip_addresses", ["software_id"], unique=False
    )
    op.create_table(
        "net_ip_history",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("address", sa.String(length=45), nullable=False),
        sa.Column(
            "at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column("action", sa.String(length=20), nullable=False),
        sa.Column("changes", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("by", sa.String(length=200), server_default="", nullable=False),
        sa.Column("by_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(
            ["by_id"], ["users.id"], name=op.f("fk_net_ip_history_by_id_users"), ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_net_ip_history")),
    )
    op.create_index(op.f("ix_net_ip_history_address"), "net_ip_history", ["address"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_net_ip_history_address"), table_name="net_ip_history")
    op.drop_table("net_ip_history")
    op.drop_index(op.f("ix_net_ip_addresses_software_id"), table_name="net_ip_addresses")
    op.drop_constraint(
        op.f("fk_net_ip_addresses_software_id_software"), "net_ip_addresses", type_="foreignkey"
    )
    op.drop_column("net_ip_addresses", "software_id")
