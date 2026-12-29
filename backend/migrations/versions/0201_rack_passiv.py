"""Aktive und passive Rack-Geräte

Bei der Art „Sonstiges“ lässt sich am Modell und am Gerät festhalten, dass es passiv ist, also
weder Firmware noch Wartung noch IP-Adressen hat. Vorhandene bleiben aktiv wie bisher. Bei allen
anderen Arten ergibt es sich von selbst. Zurück (downgrade) geht nur diese Angabe verloren; Geräte
und Modelle der neuen Arten heißen dann „Sonstiges“, und eigene Felder verlieren diese Arten.

Revision ID: 0201
Revises: 0199
"""

import sqlalchemy as sa
from alembic import op

revision = "0201"
down_revision = "0199"
branch_labels = None
depends_on = None

TABLES = ("rack_models", "rack_devices")
NEW_KINDS = ("kabelfuehrung", "fachboden", "blende")


def upgrade() -> None:
    for table in TABLES:
        op.add_column(
            table,
            sa.Column("passive", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        )


def downgrade() -> None:
    for table in TABLES:
        kind = sa.column("kind", sa.String)
        rows = sa.table(table, kind)
        op.execute(rows.update().where(kind.in_(NEW_KINDS)).values(kind="sonstiges"))
        op.drop_column(table, "passive")
    # Ein Feld ohne jede Art ließe sich in der älteren Version nicht mehr speichern
    op.execute(
        "UPDATE rack_fields SET kinds = CASE"
        " WHEN kinds - 'kabelfuehrung' - 'fachboden' - 'blende' = '[]'::jsonb"
        " THEN '[\"sonstiges\"]'::jsonb"
        " ELSE kinds - 'kabelfuehrung' - 'fachboden' - 'blende' END"
    )
