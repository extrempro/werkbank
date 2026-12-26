"""Racks & Kabel: halbe Höheneinheiten für Geräte und Modelle

Höhe und Platz werden Zahlen mit einer Nachkommastelle; vorhandene Werte bleiben gleich. Zurück auf
0171 werden halbe Höhen aufgerundet und halbe Plätze abgerundet; Geräte können sich dann
überschneiden und müssen von Hand umgesetzt werden.

Revision ID: 0172
Revises: 0171
"""

import sqlalchemy as sa
from alembic import op

revision = "0172"
down_revision = "0171"
branch_labels = None
depends_on = None

HALF = sa.Numeric(3, 1)
COLUMNS = (("rack_models", "units"), ("rack_devices", "units"), ("rack_devices", "unit"))


def upgrade() -> None:
    for table, column in COLUMNS:
        op.alter_column(table, column, type_=HALF, existing_type=sa.Integer())
    op.drop_constraint(op.f("ck_rack_devices_units_range"), "rack_devices", type_="check")
    op.create_check_constraint(
        op.f("ck_rack_devices_units_range"), "rack_devices", "units BETWEEN 0.5 AND 60"
    )
    op.create_check_constraint(
        op.f("ck_rack_models_units_range"), "rack_models", "units BETWEEN 0.5 AND 60"
    )
    for table in ("rack_devices", "rack_models"):
        op.create_check_constraint(
            op.f(f"ck_{table}_units_half"), table, "units * 2 = trunc(units * 2)"
        )
    op.create_check_constraint(
        op.f("ck_rack_devices_unit_half"), "rack_devices", "unit * 2 = trunc(unit * 2)"
    )


def downgrade() -> None:
    for name in ("units_half", "units_range"):
        op.drop_constraint(op.f(f"ck_rack_models_{name}"), "rack_models", type_="check")
    for name in ("unit_half", "units_half", "units_range"):
        op.drop_constraint(op.f(f"ck_rack_devices_{name}"), "rack_devices", type_="check")
    for table, column in COLUMNS:
        rounded = "ceil(units)" if column == "units" else "floor(unit)"
        op.alter_column(
            table,
            column,
            type_=sa.Integer(),
            existing_type=HALF,
            postgresql_using=f"{rounded}::integer",
        )
    op.create_check_constraint(
        op.f("ck_rack_devices_units_range"), "rack_devices", "units BETWEEN 1 AND 60"
    )
