"""Zuständigkeiten: Laufwerke und Teams an Tickets

Neue Tabellen ``responsibility_ticket_links`` (Ticket an einem Laufwerk oder Team, mit Name der
Person, die verknüpft hat) und ``responsibility_ticket_dismissals`` („Passt nicht“ zu einem
Vorschlag). Beide fallen mit dem Ticket bzw. dem Gegenstand weg. Der Rückweg entfernt sie.

Revision ID: 0154
Revises: 0153
Erstellt: 2026-12-19
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0154"
down_revision: str | None = "0153"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "responsibility_ticket_links",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("subject_id", sa.Integer(), nullable=False),
        sa.Column("ticket_id", sa.Uuid(), nullable=False),
        sa.Column("created_by_name", sa.String(length=256), server_default="", nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["subject_id"],
            ["responsibility_subjects.id"],
            name=op.f("fk_responsibility_ticket_links_subject_id_responsibility_subjects"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["ticket_id"],
            ["tickets.id"],
            name=op.f("fk_responsibility_ticket_links_ticket_id_tickets"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_responsibility_ticket_links")),
        sa.UniqueConstraint(
            "ticket_id", "subject_id", name=op.f("uq_responsibility_ticket_links_ticket_id")
        ),
    )
    op.create_index(
        op.f("ix_responsibility_ticket_links_subject_id"),
        "responsibility_ticket_links",
        ["subject_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_responsibility_ticket_links_ticket_id"),
        "responsibility_ticket_links",
        ["ticket_id"],
        unique=False,
    )
    op.create_table(
        "responsibility_ticket_dismissals",
        sa.Column("ticket_id", sa.Uuid(), nullable=False),
        sa.Column("subject_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["subject_id"],
            ["responsibility_subjects.id"],
            name=op.f("fk_responsibility_ticket_dismissals_subject_id_responsibility_subjects"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["ticket_id"],
            ["tickets.id"],
            name=op.f("fk_responsibility_ticket_dismissals_ticket_id_tickets"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint(
            "ticket_id", "subject_id", name=op.f("pk_responsibility_ticket_dismissals")
        ),
    )


def downgrade() -> None:
    op.drop_table("responsibility_ticket_dismissals")
    op.drop_index(
        op.f("ix_responsibility_ticket_links_ticket_id"), table_name="responsibility_ticket_links"
    )
    op.drop_index(
        op.f("ix_responsibility_ticket_links_subject_id"), table_name="responsibility_ticket_links"
    )
    op.drop_table("responsibility_ticket_links")
