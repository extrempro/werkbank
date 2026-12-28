"""VLANs an den Anschlüssen von Switches

Revision ID: 0195
Revises: 0194
"""

import sqlalchemy as sa
from alembic import op

revision = "0195"
down_revision = "0194"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("rack_ports", sa.Column("vlan_id", sa.Integer(), nullable=True))
    op.add_column(
        "rack_ports",
        sa.Column("vlan_all", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.create_foreign_key(
        "rack_ports_vlan_id_fkey",
        "rack_ports",
        "net_vlans",
        ["vlan_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_index("ix_rack_ports_vlan_id", "rack_ports", ["vlan_id"])
    op.create_table(
        "rack_port_vlans",
        sa.Column("port_id", sa.Integer(), nullable=False),
        sa.Column("vlan_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["port_id"], ["rack_ports.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["vlan_id"], ["net_vlans.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("port_id", "vlan_id"),
    )
    op.create_index("ix_rack_port_vlans_vlan_id", "rack_port_vlans", ["vlan_id"])


def downgrade() -> None:
    op.drop_table("rack_port_vlans")
    op.drop_column("rack_ports", "vlan_all")
    op.drop_column("rack_ports", "vlan_id")
