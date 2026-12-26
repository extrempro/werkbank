"""Racks & Kabel: PoE an Anschlüssen

Neue Spalten, zuerst überall leer. Portvorlagen der Modelle stehen im JSON und brauchen keine
Änderung.

Revision ID: 0173
Revises: 0172
"""

import sqlalchemy as sa
from alembic import op

revision = "0173"
down_revision = "0172"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for name, length in (("poe", 10), ("poe_standard", 4)):
        op.add_column(
            "rack_ports", sa.Column(name, sa.String(length), server_default="", nullable=False)
        )
    op.create_check_constraint(
        op.f("ck_rack_ports_poe_role"), "rack_ports", "poe IN ('', 'liefert', 'braucht')"
    )
    op.create_check_constraint(
        op.f("ck_rack_ports_poe_standard"),
        "rack_ports",
        "poe_standard IN ('', 'af', 'at', 'bt') AND (poe <> '' OR poe_standard = '')",
    )


def downgrade() -> None:
    for name in ("poe_standard", "poe_role"):
        op.drop_constraint(op.f(f"ck_rack_ports_{name}"), "rack_ports", type_="check")
    op.drop_column("rack_ports", "poe_standard")
    op.drop_column("rack_ports", "poe")
