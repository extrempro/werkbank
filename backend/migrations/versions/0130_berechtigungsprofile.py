"""Berechtigungen mit Profilen: Profile, Profile je Person, Abweichungen je Person

Revision ID: 0130
Revises: 0129
Erstellt: 2026-12-06
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0130"
down_revision: str | None = "0129"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "permission_profiles",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(80), nullable=False, unique=True),
        sa.Column("description", sa.String(300), nullable=False, server_default=""),
        sa.Column(
            "levels",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "known_areas",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_table(
        "user_permission_profiles",
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "profile_id",
            sa.Integer(),
            sa.ForeignKey("permission_profiles.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index(
        "ix_user_permission_profiles_profile_id", "user_permission_profiles", ["profile_id"]
    )
    # NULL: bisherige Rechte gelten als Abweichungen ohne Profil (core/profiles.py)
    op.add_column("users", sa.Column("permission_overrides", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "permission_overrides")
    op.drop_index("ix_user_permission_profiles_profile_id", "user_permission_profiles")
    op.drop_table("user_permission_profiles")
    op.drop_table("permission_profiles")
