"""IT-Monitoring, FortiGate: bestätigtes Zertifikat je Gerät (Fingerabdruck SHA-256)

Revision ID: 0107
Revises: 0106
Erstellt: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0107"
down_revision: str | None = "0106"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("mon_fg_devices", sa.Column("cert_pem", sa.Text))
    op.add_column("mon_fg_devices", sa.Column("cert_sha256", sa.String(64)))
    op.add_column("mon_fg_devices", sa.Column("cert_pinned_at", sa.DateTime(timezone=True)))


def downgrade() -> None:
    op.drop_column("mon_fg_devices", "cert_pinned_at")
    op.drop_column("mon_fg_devices", "cert_sha256")
    op.drop_column("mon_fg_devices", "cert_pem")
