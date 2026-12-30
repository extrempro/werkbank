"""Racks: Steckerform auch an LWL-Anschlüssen

Zurück (downgrade) geht nur die Form bei LWL verloren; die Anschlüsse und ihre Lage auf den Fotos
bleiben.

Revision ID: 0211
Revises: 0210
"""

from alembic import op

revision = "0211"
down_revision = "0210"
branch_labels = None
depends_on = None

KNOWN = "ck_rack_port_groups_plug_known"
POWER = (
    "plug = '' OR (kind = 'strom' AND ("
    "(plug IN ('C13', 'C19', 'Schuko') AND flow = 'ausgang')"
    " OR (plug IN ('C14', 'C20') AND flow = 'eingang')))"
)
FIBER = (
    " OR (kind = 'lwl' AND flow = '' AND plug IN ('SFP', 'QSFP', 'LC', 'SC', 'ST', 'E2000', 'MPO'))"
)
# Anschlüsse der Modelle und ihre Lage auf den Fotos liegen als Listen von Objekten
MODEL_PORTS = """
    UPDATE rack_models SET ports = (
        SELECT jsonb_agg(
            CASE WHEN item ->> 'kind' = 'lwl' THEN jsonb_set(item, '{plug}', '""') ELSE item END
            ORDER BY place
        )
        FROM jsonb_array_elements(ports) WITH ORDINALITY AS list(item, place)
    )
    WHERE jsonb_path_exists(ports, '$[*] ? (@.kind == "lwl" && @.plug != "")')
"""
PHOTO_LAYOUT = """
    UPDATE rack_model_photos SET layout = (
        SELECT jsonb_agg(
            CASE WHEN item ->> 'kind' = 'lwl' THEN jsonb_set(item, '{plug}', '""') ELSE item END
            ORDER BY place
        )
        FROM jsonb_array_elements(layout) WITH ORDINALITY AS list(item, place)
    )
    WHERE jsonb_path_exists(layout, '$[*] ? (@.kind == "lwl" && @.plug != "")')
"""
# Was sich zusammengelegte Modelle zum Trennen merken
FORMER_PORTS = """
    UPDATE rack_model_names SET ports = (
        SELECT jsonb_agg(
            CASE WHEN item ->> 'kind' = 'lwl' THEN jsonb_set(item, '{plug}', '""') ELSE item END
            ORDER BY place
        )
        FROM jsonb_array_elements(ports) WITH ORDINALITY AS list(item, place)
    )
    WHERE jsonb_path_exists(ports, '$[*] ? (@.kind == "lwl" && @.plug != "")')
"""
FORMER_LAYOUT = """
    UPDATE rack_model_name_photos SET layout = (
        SELECT jsonb_agg(
            CASE WHEN item ->> 'kind' = 'lwl' THEN jsonb_set(item, '{plug}', '""') ELSE item END
            ORDER BY place
        )
        FROM jsonb_array_elements(layout) WITH ORDINALITY AS list(item, place)
    )
    WHERE jsonb_path_exists(layout, '$[*] ? (@.kind == "lwl" && @.plug != "")')
"""


def _allow(rule: str) -> None:
    op.drop_constraint(op.f(KNOWN), "rack_port_groups")
    op.create_check_constraint(op.f(KNOWN), "rack_port_groups", rule)


def upgrade() -> None:
    _allow(POWER + FIBER)


def downgrade() -> None:
    op.execute("UPDATE rack_port_groups SET plug = '' WHERE kind = 'lwl'")
    op.execute(MODEL_PORTS)
    op.execute(PHOTO_LAYOUT)
    op.execute(FORMER_PORTS)
    op.execute(FORMER_LAYOUT)
    _allow(POWER)
