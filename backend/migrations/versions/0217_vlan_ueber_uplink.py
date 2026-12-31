"""Merkt am Anschluss, dass sein VLAN über den Uplink kam

Revision ID: 0217
Revises: 0216
"""

import sqlalchemy as sa
from alembic import op

revision = "0217"
down_revision = "0216"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "rack_ports",
        sa.Column("vlan_uplink", sa.Boolean(), server_default=sa.false(), nullable=False),
    )


def downgrade() -> None:
    op.drop_column("rack_ports", "vlan_uplink")
