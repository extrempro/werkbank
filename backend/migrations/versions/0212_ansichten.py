"""Gewählte Ansichten (Sortierung, Gruppierung, Schalter) je Person

Revision ID: 0212
Revises: 0211
"""

import sqlalchemy as sa
from alembic import op

revision = "0212"
down_revision = "0211"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_views",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("key", sa.String(80), nullable=False),
        sa.Column("value", sa.String(200), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_user_views_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("user_id", "key", name=op.f("pk_user_views")),
    )


def downgrade() -> None:
    op.drop_table("user_views")
