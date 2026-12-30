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
MODEL_PORTS = """
    UPDATE rack_models SET ports = (
        SELECT jsonb_agg(
            CASE WHEN lower(item ->> 'kind') = 'stacking' THEN item || CAST(:change AS jsonb)
                 ELSE item END ORDER BY place
        )
        FROM jsonb_array_elements(ports) WITH ORDINALITY AS list(item, place)
    )
    WHERE EXISTS (
        SELECT 1 FROM jsonb_array_elements(ports) AS item
        WHERE lower(item ->> 'kind') = 'stacking'
    )
"""
PHOTO_LAYOUT = """
    UPDATE rack_model_photos SET layout = (
        SELECT jsonb_agg(
            CASE WHEN lower(item ->> 'kind') = 'stacking' THEN item || CAST(:change AS jsonb)
                 ELSE item END ORDER BY place
        )
        FROM jsonb_array_elements(layout) WITH ORDINALITY AS list(item, place)
    )
    WHERE EXISTS (
        SELECT 1 FROM jsonb_array_elements(layout) AS item
        WHERE lower(item ->> 'kind') = 'stacking'
    )
"""


def _set_kind(kind: str) -> None:
    for groups in (
        "UPDATE rack_port_groups SET kind = :kind WHERE lower(kind) = 'stacking'",
        "UPDATE rack_runs SET kind = :kind WHERE lower(kind) = 'stacking'",
    ):
        op.execute(sa.text(groups).bindparams(kind=kind))
    ports = f'{{"kind": "{kind}", "poe": null}}'
    op.execute(sa.text(MODEL_PORTS).bindparams(change=ports))
    op.execute(sa.text(PHOTO_LAYOUT).bindparams(change=f'{{"kind": "{kind}"}}'))


def upgrade() -> None:
    op.execute(PORTS)
    _set_kind("stacking")


def downgrade() -> None:
    _set_kind("Stacking")
