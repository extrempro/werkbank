"""Racks: frühere Namen zusammengelegter Modelle, samt Angaben zum Trennen

Zurück (downgrade) lassen sich zusammengelegte Modelle nicht mehr trennen; Modelle und Geräte
bleiben, wie sie sind.

Revision ID: 0210
Revises: 0209
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0210"
down_revision = "0209"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "rack_model_names",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("model_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("merged_as", sa.String(80), nullable=False),
        sa.Column("part_of_id", sa.Integer(), nullable=True),
        sa.Column("kind", sa.String(20), nullable=True),
        sa.Column("passive", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("units", sa.Numeric(3, 1), server_default="1", nullable=False),
        sa.Column("half_depth", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column(
            "ports", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False
        ),
        sa.Column("inventory_model_id", sa.Integer(), nullable=True),
        sa.Column(
            "devices", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(["model_id"], ["rack_models.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["part_of_id"], ["rack_model_names.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["inventory_model_id"], ["inventory_models.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    for column in ("model_id", "part_of_id", "inventory_model_id"):
        op.create_index(op.f(f"ix_rack_model_names_{column}"), "rack_model_names", [column])
    op.create_table(
        "rack_model_name_photos",
        sa.Column("name_id", sa.Integer(), nullable=False),
        sa.Column("side", sa.String(6), nullable=False),
        sa.Column("content_type", sa.String(32), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("etag", sa.String(32), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column(
            "layout", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False
        ),
        sa.CheckConstraint("side IN ('vorn', 'hinten')", name="side_known"),
        sa.ForeignKeyConstraint(["name_id"], ["rack_model_names.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("name_id", "side"),
    )


def downgrade() -> None:
    op.drop_table("rack_model_name_photos")
    op.drop_table("rack_model_names")
