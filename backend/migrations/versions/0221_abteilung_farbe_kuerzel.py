"""Farbe und Kürzel je Abteilung

Jede Abteilung bekommt eine Farbe aus der festen Auswahl von acht Farben und ein Kürzel aus ein bis
drei Zeichen. Vorhandene erhalten beides der Reihe nach (nach Name). Zurück (downgrade) gehen
Farben und Kürzel verloren.

Revision ID: 0221
Revises: 0220
"""

import re
import unicodedata
from collections.abc import Collection, Iterator

import sqlalchemy as sa
from alembic import op

revision = "0221"
down_revision = "0220"
branch_labels = None
depends_on = None

# Reihenfolge wie PALETTE in werkbank/core/palette.py
COLORS = ("blau", "petrol", "violett", "orange", "gruen", "rot", "pink", "grau")


def _candidates(name: str) -> Iterator[str]:
    """Stand von werkbank/modules/inventory/departments.py bei dieser Migration"""
    words = [
        unicodedata.normalize("NFKC", word.upper())
        for word in re.split(r"[\W_]+", unicodedata.normalize("NFKC", name))
        if word and word.casefold() not in {"und", "für", "der", "die", "das"}
    ]
    letters = "".join(words) or "A"
    if len(words) > 1:
        yield "".join(word[0] for word in words)[:3]
    yield letters[:2]
    for letter in letters[1:]:
        yield letters[0] + letter
    yield letters[:3]
    for number in range(2, 100):
        yield f"{letters[0]}{number}"
    for number in range(100, 1000):
        yield str(number)


def _short(name: str, taken: Collection[str]) -> str:
    return next(
        (short for short in _candidates(name) if short.isalnum() and short not in taken), ""
    )


def upgrade() -> None:
    op.add_column(
        "inventory_departments",
        sa.Column("color", sa.String(12), nullable=False, server_default="blau"),
    )
    op.add_column(
        "inventory_departments",
        sa.Column("short", sa.String(3), nullable=False, server_default=""),
    )
    db = op.get_bind()
    rows = db.execute(
        sa.text("SELECT id, name FROM inventory_departments ORDER BY lower(name), id")
    ).all()
    taken: set[str] = set()
    for number, (department_id, name) in enumerate(rows):
        short = _short(name, taken)
        taken.add(short)
        db.execute(
            sa.text(
                "UPDATE inventory_departments SET color = :color, short = :short WHERE id = :id"
            ),
            {"color": COLORS[number % len(COLORS)], "short": short, "id": department_id},
        )
    op.create_index(
        "uq_inventory_departments_short",
        "inventory_departments",
        ["short"],
        unique=True,
        postgresql_where=sa.text("short <> ''"),
    )


def downgrade() -> None:
    op.drop_index("uq_inventory_departments_short", table_name="inventory_departments")
    op.drop_column("inventory_departments", "short")
    op.drop_column("inventory_departments", "color")
