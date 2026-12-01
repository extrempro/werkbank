"""Lizenzverwaltung: Kontingente und ihre Personen

Revision ID: 0111
Revises: 0110
Erstellt: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0111"
down_revision: str | None = "0110"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "lic_quotas",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column(
            "org_id",
            sa.Integer,
            sa.ForeignKey("lic_orgs.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("package_id", sa.Integer, sa.ForeignKey("lic_packages.id", ondelete="SET NULL")),
        sa.Column("amount", sa.Integer, nullable=False, server_default="0"),
        sa.Column("note", sa.String(300), nullable=False, server_default=""),
        sa.Column("sort", sa.Integer, nullable=False, server_default="0"),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index("ix_lic_quotas_org_id", "lic_quotas", ["org_id"])
    op.create_index("ix_lic_quotas_package_id", "lic_quotas", ["package_id"])
    op.create_table(
        "lic_quota_members",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column(
            "quota_id",
            sa.Integer,
            sa.ForeignKey("lic_quotas.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("person_oid", sa.String(36), nullable=False),
        sa.Column("person_name", sa.String(200), nullable=False, server_default=""),
        sa.Column("person_upn", sa.String(200), nullable=False, server_default=""),
        sa.Column(
            "added_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("added_by", sa.String(200), nullable=False, server_default=""),
        sa.UniqueConstraint("quota_id", "person_oid"),
    )
    op.create_index("ix_lic_quota_members_quota_id", "lic_quota_members", ["quota_id"])
    op.create_index("ix_lic_quota_members_person_oid", "lic_quota_members", ["person_oid"])


def downgrade() -> None:
    op.drop_index("ix_lic_quota_members_person_oid", table_name="lic_quota_members")
    op.drop_index("ix_lic_quota_members_quota_id", table_name="lic_quota_members")
    op.drop_table("lic_quota_members")
    op.drop_index("ix_lic_quotas_package_id", table_name="lic_quotas")
    op.drop_index("ix_lic_quotas_org_id", table_name="lic_quotas")
    op.drop_table("lic_quotas")
