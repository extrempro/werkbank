"""IT-Bestand: Eintritte mit Software-Kontingenten verknüpft, Vorschläge aus der Personalliste

Revision ID: 0183
Revises: 0181
"""

import sqlalchemy as sa
from alembic import op

revision = "0183"
down_revision = "0181"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "inventory_entry_tasks",
        sa.Column(
            "quota_id",
            sa.Integer(),
            sa.ForeignKey("software_quotas.id", ondelete="SET NULL"),
        ),
    )
    op.add_column(
        "inventory_entry_tasks",
        sa.Column("reopened", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.create_index("ix_inventory_entry_tasks_quota_id", "inventory_entry_tasks", ["quota_id"])
    op.add_column(
        "inventory_positions",
        sa.Column("entry_declined", sa.String(64), nullable=False, server_default=""),
    )
    # Wer heute schon ohne Konto in der Liste steht, ist nicht neu: nur künftige Namen vorschlagen.
    # Gleiche Rechnung wie entry_links.name_mark; gespeichert wird nur die Prüfsumme
    op.execute(
        "UPDATE inventory_positions SET entry_declined = "
        "encode(sha256(convert_to(lower(btrim(person_text)), 'UTF8')), 'hex') "
        "WHERE person_oid IS NULL AND btrim(person_text) <> ''"
    )


def downgrade() -> None:
    op.drop_column("inventory_positions", "entry_declined")
    op.execute("DELETE FROM inventory_ticket_links WHERE kind = 'eintritt'")
    op.execute("UPDATE inventory_entry_tasks SET kind = 'eigen' WHERE kind = 'software'")
    # In den Vorlagen werden Software-Aufgaben zu eigenen, sonst kennt die alte Version sie nicht
    op.execute(
        "UPDATE inventory_entry_templates SET steps = (SELECT jsonb_agg("
        "CASE WHEN step->>'kind' = 'software' "
        "THEN (step - 'quota_id') || '{\"kind\": \"eigen\"}' ELSE step - 'quota_id' END "
        "ORDER BY pos) FROM jsonb_array_elements(steps) WITH ORDINALITY AS rows(step, pos)) "
        "WHERE jsonb_array_length(steps) > 0"
    )
    op.drop_index("ix_inventory_entry_tasks_quota_id", "inventory_entry_tasks")
    op.drop_column("inventory_entry_tasks", "reopened")
    op.drop_column("inventory_entry_tasks", "quota_id")
