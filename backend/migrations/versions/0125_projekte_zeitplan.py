"""IT-Projekte: Zeitplan mit Phasen, Vorgängen, Meilensteinen und ursprünglichem Plan

Das neue Modul „zeitplan“ wird bei allen bestehenden Projekten eingeschaltet.

Revision ID: 0125
Revises: 0124
Erstellt: 2026-12-05
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0125"
down_revision: str | None = "0124"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ALL_MODULES = '\'["budget", "zeitplan", "jour_fixe", "aufgaben", "nachweise", "links"]\'::jsonb'
OLD_MODULES = '\'["budget", "jour_fixe", "aufgaben", "nachweise", "links"]\'::jsonb'


def upgrade() -> None:
    op.add_column("projects", sa.Column("baseline_at", sa.DateTime(timezone=True)))
    op.add_column(
        "projects",
        sa.Column("baseline_by", sa.String(256), nullable=False, server_default=""),
    )
    op.alter_column("projects", "modules", server_default=sa.text(ALL_MODULES))
    op.execute(
        "UPDATE projects SET modules = modules || '[\"zeitplan\"]'::jsonb "
        "WHERE NOT modules ? 'zeitplan'"
    )
    op.create_table(
        "project_schedule_items",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "project_id",
            sa.Integer(),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column(
            "phase_id",
            sa.Integer(),
            sa.ForeignKey("project_schedule_items.id", ondelete="SET NULL"),
        ),
        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("starts_on", sa.Date(), nullable=False),
        sa.Column("ends_on", sa.Date(), nullable=False),
        sa.Column("progress", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("owner_oid", sa.String(64)),
        sa.Column("owner_name", sa.String(256), nullable=False, server_default=""),
        sa.Column(
            "depends_on_id",
            sa.Integer(),
            sa.ForeignKey("project_schedule_items.id", ondelete="SET NULL"),
        ),
        sa.Column(
            "task_id",
            sa.Integer(),
            sa.ForeignKey("project_tasks.id", ondelete="SET NULL"),
        ),
        sa.Column("base_starts_on", sa.Date()),
        sa.Column("base_ends_on", sa.Date()),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index(
        "ix_project_schedule_items_project_id", "project_schedule_items", ["project_id"]
    )
    op.create_index("ix_project_schedule_items_phase_id", "project_schedule_items", ["phase_id"])
    op.create_index("ix_project_schedule_items_task_id", "project_schedule_items", ["task_id"])


def downgrade() -> None:
    op.drop_table("project_schedule_items")
    op.execute("UPDATE projects SET modules = modules - 'zeitplan'")
    op.alter_column("projects", "modules", server_default=sa.text(OLD_MODULES))
    op.drop_column("projects", "baseline_by")
    op.drop_column("projects", "baseline_at")
