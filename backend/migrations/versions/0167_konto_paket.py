"""Lizenzverwaltung: gewolltes Paket bei Konten ohne Stelle

Bisher gab es nur „Lizenz gewollt“ ja oder nein. Ist so ein Konto genau in einer Lizenzgruppe,
wird deren Paket übernommen; sonst wählt man es in der Werkbank nach.

Revision ID: 0167
Revises: 0166
"""

import sqlalchemy as sa
from alembic import op

revision = "0167"
down_revision = "0166"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "lic_accounts",
        sa.Column(
            "license_package_id",
            sa.Integer(),
            sa.ForeignKey("lic_packages.id", ondelete="SET NULL"),
        ),
    )
    op.create_index("ix_lic_accounts_license_package_id", "lic_accounts", ["license_package_id"])
    op.execute(
        """
        UPDATE lic_accounts AS account SET license_package_id = one.package_id
        FROM (
            SELECT lower(oid) AS oid, min(package_id) AS package_id
            FROM lic_group_members GROUP BY lower(oid) HAVING count(DISTINCT package_id) = 1
        ) AS one
        WHERE account.oid = one.oid AND account.license_wanted AND account.kind_id IS NOT NULL
        """
    )


def downgrade() -> None:
    op.drop_index("ix_lic_accounts_license_package_id", table_name="lic_accounts")
    op.drop_column("lic_accounts", "license_package_id")
