"""Lizenzverwaltung: mehrere Pakete je Stelle, Pakete als Basis oder Zusatz

Revision ID: 0114
Revises: 0113
Erstellt: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0114"
down_revision: str | None = "0113"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "lic_packages",
        sa.Column("kind", sa.String(10), nullable=False, server_default="basis"),
    )
    op.create_table(
        "lic_position_packages",
        sa.Column(
            "position_id",
            sa.Integer,
            sa.ForeignKey("lic_positions.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "package_id",
            sa.Integer,
            sa.ForeignKey("lic_packages.id", ondelete="CASCADE"),
            primary_key=True,
            index=True,
        ),
    )
    op.execute(
        "INSERT INTO lic_position_packages (position_id, package_id) "
        "SELECT id, package_id FROM lic_positions WHERE package_id IS NOT NULL"
    )
    op.drop_index("ix_lic_positions_package_id", table_name="lic_positions")
    op.drop_column("lic_positions", "package_id")


def downgrade() -> None:
    op.add_column(
        "lic_positions",
        sa.Column(
            "package_id",
            sa.Integer,
            sa.ForeignKey("lic_packages.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index("ix_lic_positions_package_id", "lic_positions", ["package_id"])
    # Zurück auf ein Paket: das Basispaket, sonst das erste
    op.execute(
        "UPDATE lic_positions p SET package_id = ("
        "SELECT pp.package_id FROM lic_position_packages pp "
        "JOIN lic_packages k ON k.id = pp.package_id "
        "WHERE pp.position_id = p.id ORDER BY (k.kind = 'basis') DESC, pp.package_id LIMIT 1)"
    )
    op.drop_table("lic_position_packages")
    op.drop_column("lic_packages", "kind")
