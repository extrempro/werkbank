"""Bereiche: Präfixe für Gruppen (NetBird) und Hostgruppen (Zabbix); NetBird überwacht die
Gruppen der Bereiche

Revision ID: 0135
Revises: 0134
Erstellt: 2026-12-07

Neue Spalte ``prefixes`` in ``mon_nb_areas`` und ``mon_zbx_areas``. Die überwachten Gruppen von
NetBird kommen jetzt aus den Bereichen; die bisherigen Gruppen-Präfixe der Verwaltung
(``monitoring.netbird``, Feld ``watch.group_prefixes``) werden zu einem Bereich „Überwachte Gruppen“
ohne Freigaben (entschieden), damit beim Update nichts aus der Überwachung fällt.
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0135"
down_revision: str | None = "0134"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

KEY = "monitoring.netbird"
AREA_NAME = "Überwachte Gruppen"


def _column() -> sa.Column[list[str]]:
    return sa.Column(
        "prefixes", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")
    )


def upgrade() -> None:
    op.add_column("mon_nb_areas", _column())
    op.add_column("mon_zbx_areas", _column())

    bind = op.get_bind()
    row = bind.execute(sa.text("SELECT value FROM app_settings WHERE key = :k"), {"k": KEY}).first()
    if row is None or not isinstance(row.value, dict):
        return
    value = dict(row.value)
    watch = value.get("watch")
    if not isinstance(watch, dict) or "group_prefixes" not in watch:
        return
    prefixes: list[str] = []
    for item in watch.get("group_prefixes") or []:
        if isinstance(item, str) and item.strip():
            prefix = item.strip()[:100]
            if prefix.casefold() not in {p.casefold() for p in prefixes}:
                prefixes.append(prefix)
    if prefixes:
        names = {
            str(name).lower() for (name,) in bind.execute(sa.text("SELECT name FROM mon_nb_areas"))
        }
        name, number = AREA_NAME, 2
        while name.lower() in names:
            name = f"{AREA_NAME} {number}"
            number += 1
        bind.execute(
            sa.text(
                "INSERT INTO mon_nb_areas (name, all_groups, groups, prefixes) "
                "VALUES (:name, false, '[]'::jsonb, CAST(:p AS jsonb))"
            ),
            {"name": name, "p": json.dumps(prefixes[:20])},
        )
    value["watch"] = {k: v for k, v in watch.items() if k != "group_prefixes"}
    bind.execute(
        sa.text("UPDATE app_settings SET value = CAST(:v AS jsonb) WHERE key = :k"),
        {"v": json.dumps(value), "k": KEY},
    )


def downgrade() -> None:
    op.drop_column("mon_zbx_areas", "prefixes")
    op.drop_column("mon_nb_areas", "prefixes")
