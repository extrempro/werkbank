"""FortiGate-Regelwerk: Stand je Policy (neu oder Altbestand, Zuständige, Frist, Ausnahme)

Zurück (downgrade) gehen Zuständige, Fristen und Ausnahmen des Regelwerks verloren.

Revision ID: 0180
Revises: 0179
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0180"
down_revision = "0179"
branch_labels = None
depends_on = None

TABLE = "mon_fg_rule_states"


def upgrade() -> None:
    op.create_table(
        TABLE,
        sa.Column("device_id", sa.Integer(), nullable=False),
        sa.Column("policy_id", sa.BigInteger(), autoincrement=False, nullable=False),
        sa.Column("digest", sa.String(length=64), nullable=False),
        sa.Column("legacy", sa.Boolean(), nullable=False),
        sa.Column("changed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("codes", postgresql.JSONB(), nullable=False),
        sa.Column("open_since", sa.DateTime(timezone=True), nullable=True),
        sa.Column("owner_id", sa.Uuid(), nullable=True),
        sa.Column("due_on", sa.Date(), nullable=True),
        sa.Column("kept_reason", sa.String(length=300), nullable=True),
        sa.Column("kept_digest", sa.String(length=64), nullable=True),
        sa.Column("kept_codes", postgresql.JSONB(), nullable=True),
        sa.Column("kept_until", sa.Date(), nullable=True),
        sa.Column("kept_by", sa.Uuid(), nullable=True),
        sa.Column("kept_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("history", postgresql.JSONB(), nullable=False),
        sa.ForeignKeyConstraint(
            ["device_id"],
            ["mon_fg_devices.id"],
            name=op.f("fk_mon_fg_rule_states_device_id_mon_fg_devices"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["owner_id"],
            ["users.id"],
            name=op.f("fk_mon_fg_rule_states_owner_id_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["kept_by"],
            ["users.id"],
            name=op.f("fk_mon_fg_rule_states_kept_by_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("device_id", "policy_id", name=op.f("pk_mon_fg_rule_states")),
    )
    op.create_index(op.f("ix_mon_fg_rule_states_owner_id"), TABLE, ["owner_id"])


def downgrade() -> None:
    op.drop_table(TABLE)
