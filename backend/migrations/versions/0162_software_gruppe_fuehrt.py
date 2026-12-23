"""IT-Bestand, Software: Kontingente, die der Gruppe folgen, und Verlauf der Nutzerliste

Bestehende Kontingente bleiben „von Hand“. Rückweg: Spalten und Tabelle entfallen; die
Nutzerlisten bleiben auf dem letzten Stand.

Revision ID: 0162
Revises: 0161
Erstellt: 2026-12-23
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0162"
down_revision: str | None = "0161"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "software_quotas",
        sa.Column("leader", sa.String(length=8), server_default="hand", nullable=False),
    )
    op.add_column(
        "software_quotas", sa.Column("empty_since", sa.DateTime(timezone=True), nullable=True)
    )
    op.create_table(
        "software_person_changes",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("quota_id", sa.Integer(), nullable=False),
        sa.Column("oid", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=256), server_default="", nullable=False),
        sa.Column("upn", sa.String(length=256), server_default="", nullable=False),
        sa.Column(
            "at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("source", sa.String(length=12), nullable=False),
        sa.Column("detail", sa.String(length=300), server_default="", nullable=False),
        sa.Column("by_oid", sa.String(length=64), server_default="", nullable=False),
        sa.Column("by_name", sa.String(length=256), server_default="", nullable=False),
        sa.Column("since", sa.Date(), nullable=True),
        sa.Column("note", sa.String(length=300), server_default="", nullable=False),
        sa.Column("pending", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("confirmed_by_oid", sa.String(length=64), server_default="", nullable=False),
        sa.Column("confirmed_by_name", sa.String(length=256), server_default="", nullable=False),
        sa.ForeignKeyConstraint(
            ["quota_id"],
            ["software_quotas.id"],
            name=op.f("fk_software_person_changes_quota_id_software_quotas"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_software_person_changes")),
    )
    op.create_index(
        "ix_software_person_changes_quota_at", "software_person_changes", ["quota_id", "at"]
    )


def downgrade() -> None:
    op.drop_index("ix_software_person_changes_quota_at", table_name="software_person_changes")
    op.drop_table("software_person_changes")
    op.drop_column("software_quotas", "empty_since")
    op.drop_column("software_quotas", "leader")
