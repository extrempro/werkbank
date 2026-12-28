"""Netz: übergeordnete Netze

Eigene Tabelle: Sie gliedern nur und nehmen keine Adressen auf. Vorhandene Netze bleiben, wie sie
sind; was worin liegt, ergibt sich aus den Adressen.

Revision ID: 0194
Revises: 0192
"""

import sqlalchemy as sa
from alembic import op

revision = "0194"
down_revision = "0192"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "net_parents",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("cidr", sa.String(50), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("note", sa.Text(), server_default="", nullable=False),
        sa.Column("area_id", sa.Integer(), nullable=True),
        sa.Column("site_id", sa.Integer(), nullable=True),
        sa.Column("department_id", sa.Integer(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("updated_by", sa.String(200), server_default="", nullable=False),
        sa.Column("updated_by_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(["area_id"], ["net_areas.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["site_id"], ["inventory_sites.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(
            ["department_id"], ["inventory_departments.id"], ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(["updated_by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("cidr"),
    )
    for column in ("area_id", "site_id", "department_id"):
        op.create_index(f"ix_net_parents_{column}", "net_parents", [column])


def downgrade() -> None:
    op.drop_table("net_parents")
