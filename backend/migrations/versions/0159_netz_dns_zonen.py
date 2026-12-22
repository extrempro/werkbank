"""IT-Bestand, Netz: DNS-Zonen und ihre Einträge

Die Zonen, die der DNS-Abgleich prüft, stehen jetzt in der Werkbank statt in NetBox. Die
Einstellungen des Abgleichs (an/aus, Resolver, TTL vergleichen) ziehen aus der
NetBox-Einstellung in eine eigene; die NetBox-Anbindung selbst bleibt bis zur Übernahme stehen.

Rückweg: Tabellen und die neue Einstellung entfallen.

Revision ID: 0159
Revises: 0158
Erstellt: 2026-12-22
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0159"
down_revision: str | None = "0158"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "net_zones",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=253), nullable=False),
        sa.Column("kind", sa.String(length=12), nullable=False),
        sa.Column("check", sa.String(length=12), nullable=False),
        sa.Column("provider", sa.String(length=120), server_default="", nullable=False),
        sa.Column("contract_id", sa.Integer(), nullable=True),
        sa.Column("default_ttl", sa.Integer(), nullable=True),
        sa.Column("note", sa.Text(), server_default="", nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("updated_by", sa.String(length=200), server_default="", nullable=False),
        sa.Column(
            "updated_by_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.ForeignKeyConstraint(
            ["contract_id"],
            ["budget_contracts.id"],
            name=op.f("fk_net_zones_contract_id_budget_contracts"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_net_zones")),
        sa.UniqueConstraint("name", name=op.f("uq_net_zones_name")),
    )
    op.create_index(op.f("ix_net_zones_contract_id"), "net_zones", ["contract_id"], unique=False)
    op.create_table(
        "net_records",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("zone_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=253), nullable=False),
        sa.Column("type", sa.String(length=12), nullable=False),
        sa.Column("value", sa.Text(), nullable=False),
        sa.Column("ttl", sa.Integer(), nullable=True),
        sa.Column("active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("checked", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("note", sa.String(length=300), server_default="", nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("updated_by", sa.String(length=200), server_default="", nullable=False),
        sa.Column(
            "updated_by_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.ForeignKeyConstraint(
            ["zone_id"],
            ["net_zones.id"],
            name=op.f("fk_net_records_zone_id_net_zones"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_net_records")),
    )
    op.create_index(op.f("ix_net_records_zone_id"), "net_records", ["zone_id"], unique=False)
    # Einstellungen des Abgleichs aus der NetBox-Anbindung übernehmen (ohne Adresse und Token)
    op.get_bind().execute(
        sa.text(
            "INSERT INTO app_settings (key, value, updated_at) "
            "SELECT 'netz.dns', jsonb_build_object("
            "  'enabled', COALESCE(value -> 'enabled', 'false'::jsonb),"
            "  'resolver', COALESCE(value -> 'resolver', '\"cloudflare\"'::jsonb),"
            "  'compare_ttl', COALESCE(value -> 'compare_ttl', 'true'::jsonb)"
            "), now() FROM app_settings "
            "WHERE key = 'netbox' AND jsonb_typeof(value) = 'object' "
            "ON CONFLICT (key) DO NOTHING"
        )
    )


def downgrade() -> None:
    op.get_bind().execute(sa.text("DELETE FROM app_settings WHERE key = 'netz.dns'"))
    op.drop_index(op.f("ix_net_records_zone_id"), table_name="net_records")
    op.drop_table("net_records")
    op.drop_index(op.f("ix_net_zones_contract_id"), table_name="net_zones")
    op.drop_table("net_zones")
