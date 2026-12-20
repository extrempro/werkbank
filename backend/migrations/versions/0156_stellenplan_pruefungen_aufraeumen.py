"""Stellenplan-Prüfungen: gelöschte Stellen aus den Vorgängen nehmen

Beim Löschen einer Stelle blieb ihre Kennung in den Vorgängen der Prüfung stehen. Vorgänge
ohne vorhandene Stelle ließen sich dann nur noch „bewusst so lassen“. Bereinigt: Kennungen
gelöschter Stellen fallen weg; offene Vorgänge, denen dadurch die Stellen ausgehen (beim
Zusammenführen: weniger als zwei), sind erledigt („Stelle gelöscht“). Kostenstellen und
Kontingente bleiben offen.

Rückweg: nichts zu tun (gelöschte Stellen lassen sich nicht wiederherstellen).

Revision ID: 0156
Revises: 0155
Erstellt: 2026-12-20
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0156"
down_revision: str | None = "0155"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    # Nur ganze Zahlen (als Zahl oder Ziffern-Text) bleiben, und nur, wenn die Stelle existiert;
    # alles andere (kein Array, andere Typen) wird zu einer leeren Liste
    conn.execute(
        sa.text(
            "UPDATE inventory_position_reviews r SET position_ids = CASE "
            "WHEN jsonb_typeof(r.position_ids) <> 'array' THEN '[]'::jsonb ELSE COALESCE(("
            "  SELECT jsonb_agg(to_jsonb((e.value #>> '{}')::bigint) ORDER BY e.ordinality) "
            "  FROM jsonb_array_elements(r.position_ids) WITH ORDINALITY AS e(value, ordinality) "
            "  WHERE jsonb_typeof(e.value) IN ('number', 'string') "
            "    AND (e.value #>> '{}') ~ '^[0-9]{1,18}$' "
            "    AND EXISTS (SELECT 1 FROM inventory_positions p "
            "                WHERE p.id = (e.value #>> '{}')::bigint)"
            "), '[]'::jsonb) END "
            "WHERE r.position_ids IS NOT NULL"
        )
    )
    conn.execute(
        sa.text(
            "UPDATE inventory_position_reviews SET status = 'erledigt', closed_at = now(), "
            "closed_by = 'Werkbank', resolution = 'Stelle gelöscht' "
            "WHERE status = 'offen' AND kind NOT IN ('kostenstelle', 'kontingente') "
            "AND jsonb_typeof(position_ids) = 'array' AND ("
            "  (kind IN ('gleiche_person', 'verknuepfung', 'doppelt') "
            "   AND jsonb_array_length(position_ids) < 2) "
            "  OR jsonb_array_length(position_ids) = 0"
            ")"
        )
    )


def downgrade() -> None:
    pass
