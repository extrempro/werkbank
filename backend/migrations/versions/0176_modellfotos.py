"""Freiwillige Fotos je Rack-Modell: eins von vorn, eins von hinten

Zurück (downgrade) gehen die Fotos verloren.

Revision ID: 0176
Revises: 0175
"""

import sqlalchemy as sa
from alembic import op

revision = "0176"
down_revision = "0175"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "rack_model_photos",
        sa.Column("model_id", sa.Integer(), nullable=False),
        sa.Column("side", sa.String(6), nullable=False),
        sa.Column("content_type", sa.String(32), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("etag", sa.String(32), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "side IN ('vorn', 'hinten')", name=op.f("ck_rack_model_photos_side_known")
        ),
        sa.ForeignKeyConstraint(
            ["model_id"],
            ["rack_models.id"],
            name=op.f("fk_rack_model_photos_model_id_rack_models"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("model_id", "side", name=op.f("pk_rack_model_photos")),
    )


def downgrade() -> None:
    op.drop_table("rack_model_photos")
