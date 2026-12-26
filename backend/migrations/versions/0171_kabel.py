"""Racks & Kabel: Kabel zwischen Anschlüssen und Strecken zwischen Patchfeldern

Zwei neue Tabellen und drei neue Spalten an den Anschlüssen; vorhandene Daten bleiben unverändert.
Zurück auf 0170 gehen Kabel und Strecken verloren, Geräte und Anschlüsse bleiben.

Revision ID: 0171
Revises: 0170
"""

from datetime import datetime

import sqlalchemy as sa
from alembic import op

revision = "0171"
down_revision = "0170"
branch_labels = None
depends_on = None


def _when(name: str) -> sa.Column[datetime]:
    return sa.Column(
        name, sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
    )


def upgrade() -> None:
    op.create_table(
        "rack_cables",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("label", sa.String(length=40), server_default="", nullable=False),
        _when("created_at"),
        sa.Column("created_by", sa.String(length=200), server_default="", nullable=False),
        sa.Column("created_by_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(
            ["created_by_id"],
            ["users.id"],
            name=op.f("fk_rack_cables_created_by_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rack_cables")),
    )
    op.create_table(
        "rack_runs",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False),
        sa.Column("kind", sa.String(length=30), nullable=False),
        sa.Column("count", sa.Integer(), nullable=False),
        sa.Column("a_device_id", sa.Integer(), nullable=False),
        sa.Column("b_device_id", sa.Integer(), nullable=False),
        _when("created_at"),
        _when("updated_at"),
        sa.Column("updated_by", sa.String(length=200), server_default="", nullable=False),
        sa.Column("updated_by_id", sa.Uuid(), nullable=True),
        sa.CheckConstraint("a_device_id <> b_device_id", name=op.f("ck_rack_runs_two_devices")),
        sa.ForeignKeyConstraint(
            ["a_device_id"],
            ["rack_devices.id"],
            name=op.f("fk_rack_runs_a_device_id_rack_devices"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["b_device_id"],
            ["rack_devices.id"],
            name=op.f("fk_rack_runs_b_device_id_rack_devices"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by_id"],
            ["users.id"],
            name=op.f("fk_rack_runs_updated_by_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rack_runs")),
    )
    op.create_index("uq_rack_runs_name", "rack_runs", [sa.text("lower(name)")], unique=True)
    op.create_index(op.f("ix_rack_runs_a_device_id"), "rack_runs", ["a_device_id"], unique=False)
    op.create_index(op.f("ix_rack_runs_b_device_id"), "rack_runs", ["b_device_id"], unique=False)
    op.add_column("rack_ports", sa.Column("cable_id", sa.Integer(), nullable=True))
    op.add_column("rack_ports", sa.Column("run_id", sa.Integer(), nullable=True))
    op.add_column("rack_ports", sa.Column("run_no", sa.Integer(), nullable=True))
    op.create_foreign_key(
        op.f("fk_rack_ports_cable_id_rack_cables"),
        "rack_ports",
        "rack_cables",
        ["cable_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_foreign_key(
        op.f("fk_rack_ports_run_id_rack_runs"),
        "rack_ports",
        "rack_runs",
        ["run_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_check_constraint(
        op.f("ck_rack_ports_run_complete"), "rack_ports", "(run_id IS NULL) = (run_no IS NULL)"
    )
    op.create_index(op.f("ix_rack_ports_cable_id"), "rack_ports", ["cable_id"], unique=False)
    op.create_index("ix_rack_ports_run", "rack_ports", ["run_id", "run_no"], unique=False)


def downgrade() -> None:
    # Bedingung, Indizes und Verweise der Spalten gehen mit ihnen
    op.drop_column("rack_ports", "run_no")
    op.drop_column("rack_ports", "run_id")
    op.drop_column("rack_ports", "cable_id")
    op.drop_table("rack_runs")
    op.drop_table("rack_cables")
