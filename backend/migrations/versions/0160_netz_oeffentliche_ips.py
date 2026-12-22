"""IT-Bestand, Netz: öffentliche IP-Adressen (Blöcke, vergebene Adressen, bestätigte fremde
Adressen in den Zonen)

Rückweg: die drei Tabellen entfallen.

Revision ID: 0160
Revises: 0159
Erstellt: 2026-12-22
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0160"
down_revision: str | None = "0159"
branch_labels = None
depends_on = None


def _stamps() -> list[sa.Column]:  # type: ignore[type-arg]
    return [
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
    ]


def upgrade() -> None:
    op.create_table(
        "net_ip_blocks",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("cidr", sa.String(length=50), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("label", sa.String(length=120), server_default="", nullable=False),
        sa.Column("provider", sa.String(length=120), server_default="", nullable=False),
        sa.Column("contract_id", sa.Integer(), nullable=True),
        sa.Column("note", sa.Text(), server_default="", nullable=False),
        *_stamps(),
        sa.Column("updated_by_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(
            ["contract_id"],
            ["budget_contracts.id"],
            name=op.f("fk_net_ip_blocks_contract_id_budget_contracts"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by_id"],
            ["users.id"],
            name=op.f("fk_net_ip_blocks_updated_by_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_net_ip_blocks")),
        sa.UniqueConstraint("cidr", name=op.f("uq_net_ip_blocks_cidr")),
    )
    op.create_index(
        op.f("ix_net_ip_blocks_contract_id"), "net_ip_blocks", ["contract_id"], unique=False
    )
    op.create_table(
        "net_ip_addresses",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("block_id", sa.Integer(), nullable=False),
        sa.Column("address", sa.String(length=45), nullable=False),
        sa.Column("purpose", sa.String(length=20), nullable=False),
        sa.Column("service", sa.String(length=120), server_default="", nullable=False),
        sa.Column("target", sa.String(length=200), server_default="", nullable=False),
        sa.Column("note", sa.String(length=1000), server_default="", nullable=False),
        *_stamps(),
        sa.Column("updated_by_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(
            ["block_id"],
            ["net_ip_blocks.id"],
            name=op.f("fk_net_ip_addresses_block_id_net_ip_blocks"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["updated_by_id"],
            ["users.id"],
            name=op.f("fk_net_ip_addresses_updated_by_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_net_ip_addresses")),
        sa.UniqueConstraint("address", name=op.f("uq_net_ip_addresses_address")),
    )
    op.create_index(
        op.f("ix_net_ip_addresses_block_id"), "net_ip_addresses", ["block_id"], unique=False
    )
    op.create_table(
        "net_ip_external",
        sa.Column("key", sa.String(length=320), nullable=False),
        sa.Column("reason", sa.String(length=500), nullable=False),
        sa.Column(
            "accepted_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("accepted_by", sa.String(length=200), server_default="", nullable=False),
        sa.Column("accepted_by_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(
            ["accepted_by_id"],
            ["users.id"],
            name=op.f("fk_net_ip_external_accepted_by_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("key", name=op.f("pk_net_ip_external")),
    )


def downgrade() -> None:
    op.drop_table("net_ip_external")
    op.drop_index(op.f("ix_net_ip_addresses_block_id"), table_name="net_ip_addresses")
    op.drop_table("net_ip_addresses")
    op.drop_index(op.f("ix_net_ip_blocks_contract_id"), table_name="net_ip_blocks")
    op.drop_table("net_ip_blocks")
