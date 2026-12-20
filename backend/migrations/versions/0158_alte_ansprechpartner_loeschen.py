"""Software: alte Tabelle der Ansprechpartner löschen

Seit 0152 stehen die Ansprechpartner einer Software in den Zuständigkeiten; ``software_contacts``
wurde nicht mehr geschrieben und blieb ein Release lang für den Rückweg stehen. Sie fällt jetzt
weg.

Rückweg: legt die Tabelle leer wieder an (Stand nach 0152, ohne Fremdschlüssel auf
``budget_contacts``); die Daten sind weg.

Revision ID: 0158
Revises: 0157
Erstellt: 2026-12-20
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0158"
down_revision: str | None = "0157"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_table("software_contacts")


def downgrade() -> None:
    op.create_table(
        "software_contacts",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("software_id", sa.Integer(), nullable=False),
        sa.Column("position", sa.Integer(), server_default="0", nullable=False),
        sa.Column("kind", sa.String(length=8), nullable=False),
        sa.Column("oid", sa.String(length=64), nullable=True),
        sa.Column("name", sa.String(length=160), server_default="", nullable=False),
        sa.Column("role", sa.String(length=120), server_default="", nullable=False),
        sa.Column("budget_contact_id", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(
            ["software_id"],
            ["software.id"],
            name=op.f("fk_software_contacts_software_id_software"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_software_contacts")),
    )
    op.create_index(
        op.f("ix_software_contacts_budget_contact_id"),
        "software_contacts",
        ["budget_contact_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_software_contacts_software_id"), "software_contacts", ["software_id"], unique=False
    )
