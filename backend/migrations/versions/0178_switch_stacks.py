"""Switch-Stacks: Switches, die zusammen wie einer arbeiten, mit Nummer und Master

Zurück (downgrade) gehen die Stacks verloren, die Geräte bleiben.

Revision ID: 0178
Revises: 0177
"""

import sqlalchemy as sa
from alembic import op

revision = "0178"
down_revision = "0177"
branch_labels = None
depends_on = None

TABLE = "rack_devices"


def upgrade() -> None:
    op.create_table(
        "rack_stacks",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_rack_stacks")),
    )
    op.create_index("uq_rack_stacks_name", "rack_stacks", [sa.text("lower(name)")], unique=True)
    op.add_column(TABLE, sa.Column("stack_id", sa.Integer(), nullable=True))
    op.add_column(TABLE, sa.Column("stack_no", sa.Integer(), nullable=True))
    op.add_column(
        TABLE,
        sa.Column("stack_master", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.create_foreign_key(
        op.f("fk_rack_devices_stack_id_rack_stacks"),
        TABLE,
        "rack_stacks",
        ["stack_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_unique_constraint("uq_rack_devices_stack_no", TABLE, ["stack_id", "stack_no"])
    op.create_index(
        "uq_rack_devices_stack_master",
        TABLE,
        ["stack_id"],
        unique=True,
        postgresql_where=sa.text("stack_master"),
    )
    op.create_check_constraint(
        op.f("ck_rack_devices_stack_complete"),
        TABLE,
        "(stack_id IS NULL) = (stack_no IS NULL) AND (stack_id IS NOT NULL OR NOT stack_master)",
    )
    op.create_check_constraint(
        op.f("ck_rack_devices_stack_no_range"), TABLE, "stack_no BETWEEN 0 AND 255"
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_rack_devices_stack_no_range"), TABLE, type_="check")
    op.drop_constraint(op.f("ck_rack_devices_stack_complete"), TABLE, type_="check")
    op.drop_index("uq_rack_devices_stack_master", table_name=TABLE)
    op.drop_constraint("uq_rack_devices_stack_no", TABLE, type_="unique")
    op.drop_constraint(op.f("fk_rack_devices_stack_id_rack_stacks"), TABLE, type_="foreignkey")
    for column in ("stack_master", "stack_no", "stack_id"):
        op.drop_column(TABLE, column)
    op.drop_index("uq_rack_stacks_name", table_name="rack_stacks")
    op.drop_table("rack_stacks")
