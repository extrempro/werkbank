"""Lizenzverwaltung: Mitglieder der Paketgruppen und gesehene Abweichungen

Revision ID: 0110
Revises: 0109
Erstellt: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0110"
down_revision: str | None = "0109"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "lic_group_members",
        sa.Column(
            "package_id",
            sa.Integer,
            sa.ForeignKey("lic_packages.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("oid", sa.String(36), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False, server_default=""),
        sa.Column("upn", sa.String(200), nullable=False, server_default=""),
        sa.Column("given_name", sa.String(100), nullable=False, server_default=""),
        sa.Column("surname", sa.String(100), nullable=False, server_default=""),
        sa.Column("enabled", sa.Boolean, nullable=False, server_default=sa.text("true")),
    )
    op.create_index("ix_lic_group_members_oid", "lic_group_members", ["oid"])
    op.create_table(
        "lic_deviations_seen",
        sa.Column("key", sa.String(200), primary_key=True),
        sa.Column(
            "first_seen", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "last_seen", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("baseline", sa.Boolean, nullable=False, server_default=sa.text("false")),
    )


def downgrade() -> None:
    op.drop_table("lic_deviations_seen")
    op.drop_index("ix_lic_group_members_oid", table_name="lic_group_members")
    op.drop_table("lic_group_members")
