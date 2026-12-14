"""Bestand: Produkt laut Lenovo und Grund, wenn kein Maschinentyp-Modell ermittelt wurde

Die Garantieabfrage liefert bei Monitoren nur den Katalogeintrag ohne Modell. Gespeichert wird
das gelieferte Produkt zur Kontrolle (``product``) und, falls auch die Produktabfrage kein
Maschinentyp-Modell ergibt, der Grund (``mtm_error``).

Revision ID: 0146
Revises: 0145
Erstellt: 2026-12-14
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0146"
down_revision: str | None = "0145"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "inventory_warranties",
        sa.Column("product", sa.String(length=200), nullable=False, server_default=""),
    )
    op.add_column(
        "inventory_warranties",
        sa.Column("mtm_error", sa.String(length=300), nullable=False, server_default=""),
    )


def downgrade() -> None:
    op.drop_column("inventory_warranties", "mtm_error")
    op.drop_column("inventory_warranties", "product")
