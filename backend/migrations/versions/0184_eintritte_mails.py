"""IT-Bestand: Mail am ersten Tag und Info an die Führungskraft bei Eintritten

Revision ID: 0184
Revises: 0183
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0184"
down_revision = "0183"
branch_labels = None
depends_on = None

EMPTY = sa.text("'{}'::jsonb")


def upgrade() -> None:
    op.create_table(
        "inventory_mail_pages",
        sa.Column(
            "page_id",
            sa.Uuid(),
            sa.ForeignKey("doku_pages.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "version_id",
            sa.Integer(),
            sa.ForeignKey("doku_versions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("approved_by_oid", sa.String(64), nullable=False, server_default=""),
        sa.Column("approved_by_name", sa.String(256), nullable=False, server_default=""),
        sa.Column(
            "approved_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index("ix_inventory_mail_pages_version_id", "inventory_mail_pages", ["version_id"])
    for table in ("inventory_entry_templates", "inventory_entries"):
        op.add_column(
            table,
            sa.Column("mail", postgresql.JSONB(), nullable=False, server_default=EMPTY),
        )
    op.add_column(
        "inventory_entry_tasks",
        sa.Column("step", sa.String(40), nullable=False, server_default=""),
    )
    # Feste Aufgaben heißen in jeder Vorlage wie ihre Art; laufende Eintritte haben keine Mail
    op.execute(
        "UPDATE inventory_entry_tasks SET step = kind "
        "WHERE kind IN ('konto', 'stelle', 'lizenz', 'geraete')"
    )
    op.add_column(
        "inventory_entries",
        sa.Column("mail_state", sa.String(12), nullable=False, server_default=""),
    )
    op.add_column("inventory_entries", sa.Column("mail_at", sa.DateTime(timezone=True)))
    op.add_column(
        "inventory_entries",
        sa.Column("mail_tries", sa.Integer(), nullable=False, server_default=sa.text("0")),
    )
    for name, length in (
        ("mail_to", 320),
        ("mail_error", 300),
        ("mail_message_id", 300),
        ("lead_message_id", 300),
    ):
        op.add_column(
            "inventory_entries",
            sa.Column(name, sa.String(length), nullable=False, server_default=""),
        )
    op.add_column(
        "inventory_entries", sa.Column("mail_text", sa.Text(), nullable=False, server_default="")
    )
    op.add_column(
        "inventory_entries",
        sa.Column("lead_state", sa.String(12), nullable=False, server_default=""),
    )
    op.add_column("inventory_entries", sa.Column("lead_mail_at", sa.DateTime(timezone=True)))


def downgrade() -> None:
    for name in (
        "lead_mail_at",
        "lead_state",
        "mail_text",
        "lead_message_id",
        "mail_message_id",
        "mail_error",
        "mail_to",
        "mail_tries",
        "mail_at",
        "mail_state",
        "mail",
    ):
        op.drop_column("inventory_entries", name)
    op.drop_column("inventory_entry_tasks", "step")
    op.drop_column("inventory_entry_templates", "mail")
    op.drop_index("ix_inventory_mail_pages_version_id", "inventory_mail_pages")
    op.drop_table("inventory_mail_pages")
    op.execute("DELETE FROM app_settings WHERE key = 'eintritte.mail'")
