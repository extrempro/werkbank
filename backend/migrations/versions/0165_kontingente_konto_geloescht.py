"""Lizenzverwaltung, Kontingente: seit wann ein Konto in Entra fehlt

Vorhandene Einträge beginnen leer; der nächste Abgleich setzt die Zeit. Rückweg: Die Spalte
entfällt, die Personen bleiben.

Revision ID: 0165
Revises: 0164
Erstellt: 2026-12-23
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0165"
down_revision: str | None = "0164"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "lic_quota_members",
        sa.Column("missing_since", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("lic_quota_members", "missing_since")
