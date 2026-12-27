"""IT-Bestand: Eintritte mit Aufgaben, Vorlagen und Verlauf

Vier neue Tabellen. Drei Vorlagen sind schon angelegt und lassen sich ändern oder löschen.
Rückweg: Die Tabellen entfallen samt Inhalt. Stellen und Personen daran bleiben unverändert.

Revision ID: 0181
Revises: 0180
Erstellt: 2026-12-27
"""

from typing import Any

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0181"
down_revision: str | None = "0180"
branch_labels = None
depends_on = None


def _step(
    kind: str, title: str, area: str, days: int, *, account: bool, key: str = ""
) -> dict[str, Any]:
    return {
        "id": key or kind,
        "kind": kind,
        "title": title,
        "area": area,
        "days": days,
        "needs_account": account,
    }


KONTO = _step("konto", "Konto in Entra anlegen", "lizenz", 10, account=False)
STELLE = _step("stelle", "Konto mit der Stelle verbinden", "bestand", 10, account=True)
LIZENZ = _step("lizenz", "In die Lizenzgruppe aufnehmen", "lizenz", 5, account=True)
PLATZ = _step("eigen", "Arbeitsplatz einrichten", "bestand", 2, account=False, key="platz")
GERAETE = _step("geraete", "Geräte ausgeben", "bestand", 0, account=True)
ZUGANG = _step(
    "eigen",
    "Zugangsdaten persönlich übergeben, MFA einrichten",
    "bestand",
    0,
    account=True,
    key="zugang",
)
SOFTWARE = _step(
    "eigen", "Software und Zugänge freischalten", "software", 2, account=True, key="software"
)
TEMPLATES = [
    ("Büroarbeitsplatz", [KONTO, STELLE, LIZENZ, PLATZ, SOFTWARE, GERAETE, ZUGANG]),
    ("Externe Person ohne Gerät", [KONTO, STELLE, LIZENZ, SOFTWARE, ZUGANG]),
    ("Ohne PC-Arbeitsplatz", [KONTO, STELLE, LIZENZ, SOFTWARE, ZUGANG]),
]


def _text(name: str, length: int) -> sa.Column[str]:
    return sa.Column(name, sa.String(length), nullable=False, server_default="")


def _user(name: str) -> sa.Column[Any]:
    return sa.Column(name, sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"))


def _entry_id() -> sa.Column[int]:
    return sa.Column(
        "entry_id",
        sa.Integer(),
        sa.ForeignKey("inventory_entries.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )


def _now(name: str) -> sa.Column[Any]:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now())


def _create_templates() -> None:
    templates = op.create_table(
        "inventory_entry_templates",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("steps", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'")),
    )
    op.create_index(
        "uq_inventory_entry_templates_name",
        "inventory_entry_templates",
        [sa.text("lower(name)")],
        unique=True,
    )
    op.bulk_insert(templates, [{"name": name, "steps": steps} for name, steps in TEMPLATES])


def upgrade() -> None:
    _create_templates()
    op.create_table(
        "inventory_entries",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("first_name", sa.String(80), nullable=False),
        sa.Column("last_name", sa.String(110), nullable=False),
        sa.Column("first_day", sa.Date(), nullable=False),
        sa.Column(
            "position_id",
            sa.Integer(),
            sa.ForeignKey("inventory_positions.id", ondelete="SET NULL"),
            index=True,
        ),
        sa.Column("lead_oid", sa.String(36)),
        _text("lead_name", 200),
        sa.Column("person_oid", sa.String(36), index=True),
        _text("person_upn", 200),
        _text("template_name", 80),
        sa.Column("state", sa.String(16), nullable=False, server_default="offen", index=True),
        _now("created_at"),
        _user("created_by_id"),
        sa.Column("closed_at", sa.DateTime(timezone=True)),
    )
    op.create_table(
        "inventory_entry_tasks",
        sa.Column("id", sa.Integer(), primary_key=True),
        _entry_id(),
        sa.Column("kind", sa.String(12), nullable=False),
        sa.Column("title", sa.String(120), nullable=False),
        sa.Column("area", sa.String(12), nullable=False),
        sa.Column("days", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("due_on", sa.Date()),
        sa.Column("needs_account", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("sort", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("done_at", sa.DateTime(timezone=True)),
        _text("done_by", 200),
        _user("done_by_id"),
    )
    op.create_table(
        "inventory_entry_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        _entry_id(),
        _now("occurred_at"),
        _user("user_id"),
        _text("user_name", 200),
        _text("area", 12),
        sa.Column("text", sa.String(400), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("inventory_entry_events")
    op.drop_table("inventory_entry_tasks")
    op.drop_table("inventory_entries")
    op.drop_table("inventory_entry_templates")
