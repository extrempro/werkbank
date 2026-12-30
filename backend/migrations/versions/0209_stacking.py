"""Racks: „Stacking“ ist eine feste Art; was als eigene Art so hieß, zählt dazu

Revision ID: 0209
Revises: 0208
"""

import sqlalchemy as sa
from alembic import op

revision = "0209"
down_revision = "0208"
branch_labels = None
depends_on = None

# PoE gibt es an Stacking-Anschlüssen nicht; als eigene Art war es noch wählbar
PORTS = """
    UPDATE rack_ports SET poe = '', poe_standard = ''
    FROM rack_port_groups g
    WHERE g.id = rack_ports.group_id AND lower(g.kind) = 'stacking' AND rack_ports.poe <> ''
"""
# Anschlüsse der Modelle und ihre Lage auf den Fotos liegen als Listen von Objekten
LISTS = """
    UPDATE {table} SET {column} = (
        SELECT jsonb_agg(
            CASE WHEN lower(item ->> 'kind') = 'stacking' THEN item || CAST(:change AS jsonb)
                 ELSE item END ORDER BY place
        )
        FROM jsonb_array_elements({column}) WITH ORDINALITY AS list(item, place)
    )
    WHERE EXISTS (
        SELECT 1 FROM jsonb_array_elements({column}) AS item
        WHERE lower(item ->> 'kind') = 'stacking'
    )
"""


def _set_kind(kind: str) -> None:
    for groups in (
        "UPDATE rack_port_groups SET kind = :kind WHERE lower(kind) = 'stacking'",
        "UPDATE rack_runs SET kind = :kind WHERE lower(kind) = 'stacking'",
    ):
        op.execute(sa.text(groups).bindparams(kind=kind))
    for table, column, change in (
        ("rack_models", "ports", f'{{"kind": "{kind}", "poe": null}}'),
        ("rack_model_photos", "layout", f'{{"kind": "{kind}"}}'),
    ):
        op.execute(sa.text(LISTS.format(table=table, column=column)).bindparams(change=change))


def upgrade() -> None:
    op.execute(PORTS)
    _set_kind("stacking")


def downgrade() -> None:
    _set_kind("Stacking")
