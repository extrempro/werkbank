"""Access Points: SSIDs und Betrieb laut FortiGate

Neue Tabelle `plan_ssids` mit den SSIDs je FortiGate, ohne Zugangsdaten, dazu die von Hand
hinterlegten VLANs, die RADIUS vergibt. `plan_devices.wlan` hält Betrieb und SSIDs je Gerät.
Zurück (downgrade) gehen die hinterlegten VLANs verloren, der Rest kommt mit dem nächsten Abruf.

Revision ID: 0199
Revises: 0198
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0199"
down_revision = "0198"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("plan_devices", sa.Column("wlan", JSONB, nullable=True))
    op.create_table(
        "plan_ssids",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column(
            "fortigate_id",
            sa.Integer,
            sa.ForeignKey("mon_fg_devices.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("ssid", sa.String(80), nullable=False),
        sa.Column("bridge", sa.Boolean, nullable=False),
        sa.Column("vlan", sa.Integer, nullable=False),
        sa.Column("pool", JSONB, nullable=False),
        sa.Column("radius", sa.Boolean, nullable=False),
        sa.Column("named", JSONB, nullable=False),
        sa.Column("schedule", sa.String(80), nullable=False, server_default=""),
        sa.Column("radius_vlans", JSONB, nullable=True),
        sa.Column("radius_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("radius_by", sa.String(200), nullable=False, server_default=""),
        sa.Column("radius_by_id", sa.Uuid, nullable=True),
        sa.ForeignKeyConstraint(["radius_by_id"], ["users.id"], ondelete="SET NULL"),
        sa.UniqueConstraint("fortigate_id", "name", name="uq_plan_ssids_name"),
    )


def downgrade() -> None:
    op.drop_table("plan_ssids")
    op.drop_column("plan_devices", "wlan")
