"""Stellenplan-Prüfungen: Kostenstellen ohne Stelle erledigen

Offene Vorgänge „Kostenstelle ohne Abteilung“, an denen keine vorhandene Stelle mehr hängt,
betreffen niemanden mehr. Die Kostenstelle fragt der nächste Abgleich mit der Personalliste
selbst ab. Sie werden erledigt.

Rückweg: nichts zu tun (die Vorgänge bleiben unter „erledigt“ sichtbar).

Revision ID: 0157
Revises: 0156
Erstellt: 2026-12-20
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0157"
down_revision: str | None = "0156"
branch_labels = None
depends_on = None

RESOLUTION = "Keine Stelle mehr; die Kostenstelle fragt der nächste Abgleich ab"


def upgrade() -> None:
    # 0156 hat nur ganze Zahlen vorhandener Stellen übrig gelassen; die Prüfung auf vorhandene
    # Stellen steht trotzdem hier, damit nichts Offenes mit Stelle geschlossen wird
    op.get_bind().execute(
        sa.text(
            "UPDATE inventory_position_reviews r SET status = 'erledigt', closed_at = now(), "
            "closed_by = 'Werkbank', resolution = :resolution "
            "WHERE r.status = 'offen' AND r.kind = 'kostenstelle' AND NOT (CASE "
            "  WHEN jsonb_typeof(r.position_ids) = 'array' THEN EXISTS ("
            "    SELECT 1 FROM jsonb_array_elements(r.position_ids) AS e(value) "
            "    JOIN inventory_positions p ON jsonb_typeof(e.value) IN ('number', 'string') "
            "      AND (e.value #>> '{}') ~ '^[0-9]{1,18}$' "
            "      AND p.id = (e.value #>> '{}')::bigint"
            "  ) ELSE false END)"
        ),
        {"resolution": RESOLUTION},
    )


def downgrade() -> None:
    pass
