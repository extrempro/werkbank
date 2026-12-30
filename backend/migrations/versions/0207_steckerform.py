"""Steckerform an Stromanschlüssen und Lage der Anschlüsse auf den Fotos der Modelle

Zurück (downgrade) gehen beide Angaben verloren; Fotos und Anschlüsse bleiben.

Revision ID: 0207
Revises: 0206
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0207"
down_revision = "0206"
branch_labels = None
depends_on = None

KNOWN = "ck_rack_port_groups_plug_known"


def upgrade() -> None:
    op.add_column(
        "rack_port_groups", sa.Column("plug", sa.String(10), server_default="", nullable=False)
    )
    op.create_check_constraint(
        op.f(KNOWN),
        "rack_port_groups",
        "plug = '' OR (kind = 'strom' AND ("
        "(plug IN ('C13', 'C19', 'Schuko') AND flow = 'ausgang')"
        " OR (plug IN ('C14', 'C20') AND flow = 'eingang')))",
    )
    op.add_column(
        "rack_model_photos",
        sa.Column(
            "layout",
            postgresql.JSONB(),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
    )


def downgrade() -> None:
    op.drop_column("rack_model_photos", "layout")
    op.drop_constraint(op.f(KNOWN), "rack_port_groups")
    op.drop_column("rack_port_groups", "plug")
