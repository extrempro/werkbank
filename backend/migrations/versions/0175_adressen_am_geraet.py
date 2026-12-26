"""IP-Adressen am Rack-Gerät: beliebig viele, auf Wunsch mit Anschluss, dazu ein freier Zweck

Bisher kannte ein Gerät nur seine Verwaltungsadresse. Sie gehört jetzt auch als Adresse zum
Gerät; nutzen mehrere Geräte dieselbe, bleibt sie bei allen nur Verwaltungsadresse.

Zurück (downgrade) gehen die Zuordnungen und Zwecke verloren, die Verwaltungsadressen bleiben.

Revision ID: 0175
Revises: 0174
"""

import sqlalchemy as sa
from alembic import op

revision = "0175"
down_revision = "0174"
branch_labels = None
depends_on = None

TABLES = ("net_hosts", "net_ip_addresses")
LINKS = {"rack_device_id": "rack_devices", "rack_port_id": "rack_ports"}


def upgrade() -> None:
    op.add_column(
        "net_hosts", sa.Column("purpose", sa.String(60), nullable=False, server_default="")
    )
    for table in TABLES:
        for column, target in LINKS.items():
            op.add_column(table, sa.Column(column, sa.Integer(), nullable=True))
            op.create_foreign_key(
                op.f(f"fk_{table}_{column}_{target}"),
                table,
                target,
                [column],
                ["id"],
                ondelete="SET NULL",
            )
            op.create_index(op.f(f"ix_{table}_{column}"), table, [column])
    op.execute(
        "UPDATE net_hosts SET rack_device_id = d.id FROM ("
        "SELECT host_id, min(id) AS id FROM rack_devices "
        "WHERE host_id IS NOT NULL GROUP BY host_id HAVING count(*) = 1"
        ") d WHERE d.host_id = net_hosts.id"
    )


def downgrade() -> None:
    for table in TABLES:
        for column in LINKS:
            op.drop_column(table, column)
    op.drop_column("net_hosts", "purpose")
