"""Prüfprotokolle an festen Leitungen, Fasertyp an festen Leitungen und Patchkabeln

Der Weg zurück entfernt Prüfprotokolle und Fasertypen; die Dateien bleiben im Volume liegen.

Revision ID: 0219
Revises: 0218
"""

import sqlalchemy as sa
from alembic import op

revision = "0219"
down_revision = "0218"
branch_labels = None
depends_on = None

FIBERS = "fiber IN ('', 'os2', 'os1', 'om5', 'om4', 'om3', 'om2', 'om1')"


def upgrade() -> None:
    for table in ("rack_runs", "rack_cables"):
        op.add_column(table, sa.Column("fiber", sa.String(4), server_default="", nullable=False))
        op.create_check_constraint(op.f(f"ck_{table}_fiber_known"), table, FIBERS)
    op.create_table(
        "rack_run_tests",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("run_id", sa.Integer(), nullable=False),
        sa.Column("measured_on", sa.Date(), nullable=False),
        sa.Column("measured_by", sa.String(200), server_default="", nullable=False),
        sa.Column("passed", sa.Boolean(), nullable=False),
        sa.Column("numbers", sa.ARRAY(sa.Integer()), server_default="{}", nullable=False),
        sa.Column("note", sa.String(500), server_default="", nullable=False),
        sa.Column("filename", sa.String(200), nullable=False),
        sa.Column("key", sa.String(32), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("content_type", sa.String(100), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("created_by", sa.String(200), server_default="", nullable=False),
        sa.Column("created_by_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(
            ["run_id"],
            ["rack_runs.id"],
            name=op.f("fk_rack_run_tests_run_id_rack_runs"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["created_by_id"],
            ["users.id"],
            name=op.f("fk_rack_run_tests_created_by_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rack_run_tests")),
    )
    op.create_index(op.f("ix_rack_run_tests_run_id"), "rack_run_tests", ["run_id"])


def downgrade() -> None:
    op.drop_table("rack_run_tests")
    for table in ("rack_cables", "rack_runs"):
        op.drop_column(table, "fiber")
