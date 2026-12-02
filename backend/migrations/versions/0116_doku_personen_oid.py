"""Doku: Objekt-IDs zu den Namen (Avatar und Profil, design.md „Personen anzeigen“)

Neue Einträge speichern neben dem Namen die Objekt-ID aus Entra. Ältere Einträge bleiben ohne
Objekt-ID und zeigen nur die Initialen ohne Verweis aufs Profil.

Revision ID: 0116
Revises: 0115
Erstellt: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0116"
down_revision: str | None = "0115"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

COLUMNS = (
    ("doku_pages", "locked_by_oid"),
    ("doku_pages", "created_by_oid"),
    ("doku_pages", "updated_by_oid"),
    ("doku_pages", "deleted_by_oid"),
    ("doku_page_rights", "changed_by_oid"),
    ("doku_threads", "resolved_by_oid"),
)


def upgrade() -> None:
    for table, column in COLUMNS:
        op.add_column(table, sa.Column(column, sa.String(64), nullable=False, server_default=""))


def downgrade() -> None:
    for table, column in COLUMNS:
        op.drop_column(table, column)
