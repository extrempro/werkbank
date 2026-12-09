"""Lizenzverwaltung: Konten ohne Stelle (Konten aus Entra, Arten und Einordnung).

Revision ID: 0140
Revises: 0139
Erstellt: 2026-12-09

Die Konten (Mitglieder des Tenants) liest der stündliche Abgleich; was beim ersten Lesen schon da
ist, gilt als Ausgangsstand und wird nicht in der Glocke gemeldet. Die Arten sind einstellbar und
bekommen Vorgaben mit Namensmustern für Vorschläge.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0140"
down_revision: str | None = "0139"
branch_labels = None
depends_on = None

# Vorgaben: Name, Namensmuster (Anmeldename vor dem @ oder Anzeigename, * und ? als Platzhalter)
DEFAULT_KINDS: list[tuple[str, list[str]]] = [
    ("Person ohne Stelle", []),
    ("Testkonto", ["test*", "*-test", "*.test", "*_test"]),
    ("Admin-Konto IT", ["adm-*", "adm.*", "admin-*", "admin.*", "*-adm", "*.adm", "*_adm"]),
    ("Dienstkonto", ["svc*", "sa-*", "sa.*", "service*", "dienst*"]),
    ("Raum-/Gerätepostfach", ["raum*", "room*", "geraet*", "gerät*", "device*"]),
    ("Freigegebenes Postfach", ["info*", "kontakt*", "noreply*", "no-reply*", "postfach*"]),
    ("Extern/Partner", ["ext-*", "ext.*", "*-ext", "*.ext", "*_ext", "extern*"]),
    ("Sonstiges", []),
]


def upgrade() -> None:
    kinds = op.create_table(
        "lic_account_kinds",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("name", sa.String(80), nullable=False, unique=True),
        sa.Column("patterns", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("sort", sa.Integer, nullable=False, server_default="0"),
    )
    op.bulk_insert(
        kinds,
        [
            {"name": name, "patterns": patterns, "sort": index * 10}
            for index, (name, patterns) in enumerate(DEFAULT_KINDS, start=1)
        ],
    )
    op.create_table(
        "lic_accounts",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("oid", sa.String(36), nullable=False, unique=True),
        sa.Column("name", sa.String(200), nullable=False, server_default=""),
        sa.Column("upn", sa.String(200), nullable=False, server_default=""),
        sa.Column("mail", sa.String(200), nullable=False, server_default=""),
        sa.Column("enabled", sa.Boolean, nullable=False, server_default=sa.text("true")),
        sa.Column(
            "first_seen", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "last_seen", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("baseline", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column(
            "kind_id",
            sa.Integer,
            sa.ForeignKey("lic_account_kinds.id", ondelete="RESTRICT"),
            index=True,
        ),
        sa.Column("reason", sa.String(300), nullable=False, server_default=""),
        sa.Column("responsible_oid", sa.String(36)),
        sa.Column("responsible_name", sa.String(200), nullable=False, server_default=""),
        sa.Column("recheck_on", sa.Date),
        sa.Column("license_wanted", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("classified_at", sa.DateTime(timezone=True)),
        sa.Column("classified_by", sa.String(200), nullable=False, server_default=""),
        sa.Column("classified_by_id", sa.Uuid),
    )
    op.create_table(
        "lic_account_events",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column(
            "account_id",
            sa.Integer,
            sa.ForeignKey("lic_accounts.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("user_name", sa.String(200), nullable=False, server_default=""),
        sa.Column("user_id", sa.Uuid),
        sa.Column("text", sa.String(300), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("lic_account_events")
    op.drop_table("lic_accounts")
    op.drop_table("lic_account_kinds")
