"""IT-Bestand: ein Austritt je Person

Zwei neue Tabellen, beide leer; der nächste Abgleich mit Entra legt die Austritte an. Rückweg:
Beide Tabellen entfallen. Stellen, Geräte und Listen bleiben unverändert.

Revision ID: 0166
Revises: 0165
Erstellt: 2026-12-23
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0166"
down_revision: str | None = "0165"
branch_labels = None
depends_on = None


def _text(name: str, length: int) -> sa.Column[str]:
    return sa.Column(name, sa.String(length), nullable=False, server_default="")


def upgrade() -> None:
    op.create_table(
        "inventory_exits",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("person_oid", sa.String(36), nullable=False),
        _text("person_name", 200),
        _text("person_upn", 200),
        sa.Column("reason", sa.String(12), nullable=False),
        sa.Column("since", sa.DateTime(timezone=True), nullable=False),
        sa.Column("state", sa.String(16), nullable=False, server_default="offen"),
        sa.Column("over", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        _text("note", 300),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("closed_at", sa.DateTime(timezone=True)),
        _text("closed_by", 200),
    )
    op.create_index("ix_inventory_exits_person_oid", "inventory_exits", ["person_oid"])
    op.create_index("ix_inventory_exits_state", "inventory_exits", ["state"])
    op.create_index(
        "uq_inventory_exits_running",
        "inventory_exits",
        ["person_oid"],
        unique=True,
        postgresql_where=sa.text("NOT over"),
    )
    op.create_table(
        "inventory_exit_parts",
        sa.Column(
            "exit_id",
            sa.Integer(),
            sa.ForeignKey("inventory_exits.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("kind", sa.String(12), primary_key=True),
        sa.Column("done_at", sa.DateTime(timezone=True)),
        _text("done_by", 200),
        sa.Column("kept", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'")),
    )


def downgrade() -> None:
    # Den Stand „entfallen“ kennt die Version davor nicht
    op.execute("UPDATE inventory_returns SET state = 'abgeschlossen' WHERE state = 'entfallen'")
    op.drop_table("inventory_exit_parts")
    op.drop_table("inventory_exits")
