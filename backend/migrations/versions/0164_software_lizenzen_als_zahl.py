"""IT-Bestand, Software: Lizenzen, die nicht an Personen hängen, als Zahl „In Benutzung“

Rückweg: Die eingetragenen Zahlen gehen verloren; Nutzerlisten sind nicht betroffen.

Revision ID: 0164
Revises: 0163
Erstellt: 2026-12-23
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0164"
down_revision: str | None = "0163"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("software_quotas", sa.Column("used", sa.Integer(), nullable=True))
    op.add_column(
        "software_quotas",
        sa.Column("used_note", sa.String(length=300), server_default="", nullable=False),
    )
    op.add_column(
        "software_quotas", sa.Column("used_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("software_quotas", "used_at")
    op.drop_column("software_quotas", "used_note")
    op.drop_column("software_quotas", "used")
