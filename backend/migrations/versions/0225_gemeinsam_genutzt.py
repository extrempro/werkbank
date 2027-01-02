"""Infrastruktur: gemeinsam genutzte Geräte

Neue Spalte ``shared`` an ``rack_devices``. Ein gemeinsam genutztes Gerät hat weder Bereich noch
Zuständige, das hält die Datenbank fest. Vorhandene Geräte bleiben, wie sie sind.

Rückweg: Die Angabe fällt weg. Gemeinsam genutzte Geräte haben dann keinen Bereich und gehören
damit zu denen, die nur „Verwalten“ pflegt.

Revision ID: 0225
Revises: 0224
"""

import sqlalchemy as sa
from alembic import op

revision = "0225"
down_revision = "0224"
branch_labels = None
depends_on = None

NAME = "ck_rack_devices_shared_unowned"


def upgrade() -> None:
    op.add_column(
        "rack_devices",
        sa.Column("shared", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.create_check_constraint(
        op.f(NAME),
        "rack_devices",
        "NOT shared OR (area_id IS NULL AND department_id IS NULL AND position_id IS NULL)",
    )


def downgrade() -> None:
    op.drop_constraint(op.f(NAME), "rack_devices", type_="check")
    op.drop_column("rack_devices", "shared")
