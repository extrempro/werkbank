"""Dokumentation: Bilder der Seiten

Zurück (downgrade) gehen alle Bilder verloren; Seiten mit Bildern kennt die ältere Version nicht.

Revision ID: 0182
Revises: 0181
"""

import sqlalchemy as sa
from alembic import op

revision = "0182"
down_revision = "0181"
branch_labels = None
depends_on = None

TABLE = "doku_images"


def upgrade() -> None:
    op.create_table(
        TABLE,
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("page_id", sa.Uuid(), nullable=False),
        sa.Column("content_type", sa.String(length=32), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("created_by_oid", sa.String(length=64), server_default="", nullable=False),
        sa.Column("created_by_name", sa.String(length=256), server_default="", nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["page_id"],
            ["doku_pages.id"],
            name=op.f("fk_doku_images_page_id_doku_pages"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_doku_images")),
    )
    op.create_index(op.f("ix_doku_images_page_id"), TABLE, ["page_id"])


def downgrade() -> None:
    op.drop_table(TABLE)
