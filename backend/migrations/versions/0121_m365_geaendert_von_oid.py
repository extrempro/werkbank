"""M365-Konfiguration: Objekt-ID zu „Geändert von“ (Avatar und Profil)

Revision ID: 0121
Revises: 0120
Erstellt: 2026-12-04
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0121"
down_revision: str | None = "0120"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("cfg_changes", sa.Column("changed_by_oid", sa.String(64)))


def downgrade() -> None:
    op.drop_column("cfg_changes", "changed_by_oid")
