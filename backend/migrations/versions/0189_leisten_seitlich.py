"""Racks & Kabel: seitlicher Platz für senkrechte Steckdosenleisten

Ein Gerät im Rack hat entweder eine Höheneinheit oder einen seitlichen Platz (links, rechts).
Zurück (downgrade) sind seitlich eingebaute Leisten nicht mehr eingebaut; ihre Kabel bleiben.

Revision ID: 0189
Revises: 0188
"""

import sqlalchemy as sa
from alembic import op

revision = "0189"
down_revision = "0188"
branch_labels = None
depends_on = None

PLACE = "ck_rack_devices_place_complete"
EDGE = "ck_rack_devices_edge_known"


def upgrade() -> None:
    op.add_column(
        "rack_devices", sa.Column("edge", sa.String(6), server_default="", nullable=False)
    )
    op.create_check_constraint(op.f(EDGE), "rack_devices", "edge IN ('', 'links', 'rechts')")
    op.drop_constraint(op.f(PLACE), "rack_devices", type_="check")
    op.create_check_constraint(
        op.f(PLACE),
        "rack_devices",
        "CASE WHEN rack_id IS NULL THEN unit IS NULL AND edge = ''"
        " ELSE (unit IS NULL) = (edge <> '') END",
    )


def downgrade() -> None:
    op.drop_constraint(op.f(PLACE), "rack_devices", type_="check")
    op.execute("UPDATE rack_devices SET rack_id = NULL WHERE edge <> ''")
    op.create_check_constraint(op.f(PLACE), "rack_devices", "(rack_id IS NULL) = (unit IS NULL)")
    op.drop_constraint(op.f(EDGE), "rack_devices", type_="check")
    op.drop_column("rack_devices", "edge")
