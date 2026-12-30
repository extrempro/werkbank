"""Racks: Kassettenrahmen, jede Kassette ein Patchkabel mit eigener Nummer

Revision ID: 0208
Revises: 0207
"""

import sqlalchemy as sa
from alembic import op

revision = "0208"
down_revision = "0207"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "rack_cassettes",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("device_id", sa.Integer(), nullable=False),
        sa.Column("slot", sa.Integer(), nullable=False),
        sa.Column("cable", sa.String(12), nullable=False),
        sa.Column("length", sa.Integer(), nullable=False),
        sa.Column("color", sa.String(10), nullable=False),
        sa.Column("label", sa.String(40), server_default="", nullable=False),
        sa.Column("defect", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("cable_id", sa.Integer(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("slot BETWEEN 1 AND 24", name="slot_range"),
        sa.CheckConstraint("NOT defect OR cable_id IS NULL", name="defect_free"),
        sa.ForeignKeyConstraint(["device_id"], ["rack_devices.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["cable_id"], ["rack_cables.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("device_id", "slot", name="uq_rack_cassettes_slot"),
        sa.UniqueConstraint("cable_id"),
    )
    op.execute(
        "INSERT INTO rack_models (name, kind, units, half_depth, ports)"
        " VALUES ('Kassettenrahmen, 24 Plätze', 'kassettenrahmen', 1, false, '[]'::jsonb)"
        " ON CONFLICT (name) DO NOTHING"
    )


def downgrade() -> None:
    # Die Kabel bleiben mit ihrer Bezeichnung; Geräte und Modelle werden zur Kabelführung
    op.drop_table("rack_cassettes")
    op.execute("DELETE FROM rack_models WHERE name = 'Kassettenrahmen, 24 Plätze'")
    for table in ("rack_devices", "rack_models"):
        op.execute(f"UPDATE {table} SET kind = 'kabelfuehrung' WHERE kind = 'kassettenrahmen'")  # noqa: S608
    op.execute(
        "UPDATE rack_fields SET kinds = (kinds - 'kassettenrahmen' - 'kabelfuehrung')"
        " || '[\"kabelfuehrung\"]'::jsonb"
        " WHERE kinds ? 'kassettenrahmen'"
    )
