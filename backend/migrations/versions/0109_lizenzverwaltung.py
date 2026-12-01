"""Lizenzverwaltung: Pakete, Organisationen, Stellen und ihr Verlauf

Revision ID: 0109
Revises: 0108
Erstellt: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0109"
down_revision: str | None = "0108"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "lic_packages",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("name", sa.String(80), nullable=False, unique=True),
        sa.Column("note", sa.String(300), nullable=False, server_default=""),
        sa.Column("group_oid", sa.String(36), nullable=False, unique=True),
        sa.Column("group_name", sa.String(256), nullable=False, server_default=""),
        sa.Column("sku_id", sa.String(64), nullable=False, server_default=""),
        sa.Column(
            "services", postgresql.JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")
        ),
        sa.Column("members", sa.Integer),
        sa.Column("sort", sa.Integer, nullable=False, server_default="0"),
        sa.Column("fetched_at", sa.DateTime(timezone=True)),
        sa.Column("fetch_error", sa.String(300), nullable=False, server_default=""),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_table(
        "lic_orgs",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("name", sa.String(120), nullable=False, unique=True),
        sa.Column("mode", sa.String(20), nullable=False, server_default="stellen"),
        sa.Column("sort", sa.Integer, nullable=False, server_default="0"),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_table(
        "lic_positions",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column(
            "org_id",
            sa.Integer,
            sa.ForeignKey("lic_orgs.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("staff_group", sa.String(120), nullable=False, server_default=""),
        sa.Column("cost_center", sa.String(120), nullable=False, server_default=""),
        sa.Column("department", sa.String(120), nullable=False, server_default=""),
        sa.Column("group_label", sa.String(40), nullable=False, server_default=""),
        sa.Column("person_oid", sa.String(36)),
        sa.Column("person_name", sa.String(200), nullable=False, server_default=""),
        sa.Column("person_upn", sa.String(200), nullable=False, server_default=""),
        sa.Column("person_text", sa.String(200), nullable=False, server_default=""),
        sa.Column(
            "package_id", sa.Integer, sa.ForeignKey("lic_packages.id", ondelete="SET NULL")
        ),
        sa.Column("note", sa.String(500), nullable=False, server_default=""),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index("ix_lic_positions_org_id", "lic_positions", ["org_id"])
    op.create_index("ix_lic_positions_person_oid", "lic_positions", ["person_oid"])
    op.create_index("ix_lic_positions_package_id", "lic_positions", ["package_id"])
    op.create_table(
        "lic_position_events",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column(
            "position_id",
            sa.Integer,
            sa.ForeignKey("lic_positions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("user_name", sa.String(200), nullable=False, server_default=""),
        sa.Column("text", sa.String(300), nullable=False),
        sa.Column("imported", sa.Boolean, nullable=False, server_default=sa.text("false")),
    )
    op.create_index("ix_lic_position_events_position_id", "lic_position_events", ["position_id"])


def downgrade() -> None:
    op.drop_table("lic_position_events")
    op.drop_table("lic_positions")
    op.drop_table("lic_orgs")
    op.drop_table("lic_packages")
