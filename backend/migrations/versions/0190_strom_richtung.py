"""Racks & Kabel: Eingang oder Ausgang bei Stromanschlüssen

Damit der Weg vom Gerät über die Steckdosenleiste bis zur USV führt, sagt eine Gruppe von
Stromanschlüssen, in welche Richtung der Strom fließt. Leer heißt: nicht angegeben.

Revision ID: 0190
Revises: 0189
"""

import sqlalchemy as sa
from alembic import op

revision = "0190"
down_revision = "0189"
branch_labels = None
depends_on = None

KNOWN = "ck_rack_port_groups_flow_known"


def upgrade() -> None:
    op.add_column(
        "rack_port_groups", sa.Column("flow", sa.String(8), server_default="", nullable=False)
    )
    op.create_check_constraint(
        op.f(KNOWN),
        "rack_port_groups",
        "flow = '' OR (flow IN ('eingang', 'ausgang') AND kind = 'strom')",
    )


def downgrade() -> None:
    op.drop_constraint(op.f(KNOWN), "rack_port_groups", type_="check")
    op.drop_column("rack_port_groups", "flow")
