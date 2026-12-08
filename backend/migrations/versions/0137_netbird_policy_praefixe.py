"""NetBird: Präfixe für Policies je Bereich; die Policy-Überwachung kommt aus den Bereichen

Revision ID: 0137
Revises: 0136
Erstellt: 2026-12-08

Neue Spalte ``policy_prefixes`` in ``mon_nb_areas``. Überwacht wird jede Policy, deren Name auf
ein Präfix eines Bereichs passt oder die eine Gruppe eines Bereichs nutzt (beides immer). Die
bisherigen Policy-Präfixe der Verwaltung (``monitoring.netbird``, Feld ``watch.policy_prefixes``)
kommen in den Bereich „Überwachte Gruppen“ (entschieden); gibt es ihn nicht, wird er ohne
Freigaben angelegt. Die Schalter ``by_prefix`` und ``by_group`` entfallen.
"""

import json
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0137"
down_revision: str | None = "0136"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

KEY = "monitoring.netbird"
AREA_NAME = "Überwachte Gruppen"


def upgrade() -> None:
    op.add_column(
        "mon_nb_areas",
        sa.Column(
            "policy_prefixes",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    bind = op.get_bind()
    row = bind.execute(sa.text("SELECT value FROM app_settings WHERE key = :k"), {"k": KEY}).first()
    if row is None or not isinstance(row.value, dict):
        return
    value = dict(row.value)
    watch = value.get("watch")
    if not isinstance(watch, dict):
        return
    prefixes: list[str] = []
    for item in watch.get("policy_prefixes") or []:
        if isinstance(item, str) and item.strip():
            prefix = item.strip()[:100]
            if prefix.casefold() not in {p.casefold() for p in prefixes}:
                prefixes.append(prefix)
    if prefixes:
        target = bind.execute(
            sa.text("SELECT id FROM mon_nb_areas WHERE lower(name) = lower(:n) ORDER BY id"),
            {"n": AREA_NAME},
        ).first()
        if target is not None:
            bind.execute(
                sa.text(
                    "UPDATE mon_nb_areas SET policy_prefixes = CAST(:p AS jsonb) WHERE id = :i"
                ),
                {"p": json.dumps(prefixes[:20]), "i": target.id},
            )
        else:
            bind.execute(
                sa.text(
                    "INSERT INTO mon_nb_areas (name, all_groups, groups, prefixes, policy_prefixes)"
                    " VALUES (:n, false, '[]'::jsonb, '[]'::jsonb, CAST(:p AS jsonb))"
                ),
                {"n": AREA_NAME, "p": json.dumps(prefixes[:20])},
            )
    drop = {"policy_prefixes", "by_prefix", "by_group"}
    value["watch"] = {k: v for k, v in watch.items() if k not in drop}
    bind.execute(
        sa.text("UPDATE app_settings SET value = CAST(:v AS jsonb) WHERE key = :k"),
        {"v": json.dumps(value), "k": KEY},
    )


def downgrade() -> None:
    op.drop_column("mon_nb_areas", "policy_prefixes")
