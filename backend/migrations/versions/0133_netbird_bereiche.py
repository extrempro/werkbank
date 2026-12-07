"""NetBird: NetBird-Bereiche nach Gruppen mit Freigaben

Revision ID: 0133
Revises: 0132
Erstellt: 2026-12-07

Neue Stufen im Bereich NetBird: „Je Bereich“ (Rolle NetBird.Reader) und „System-Admin“
(zusätzlich NetBird.Approver und NetBird.Admin). Damit niemand beim Update etwas verliert,
entsteht ein Bereich „Alle Gruppen“ mit den bisherigen Rechten als Freigaben: „Lesen“ (bisher
Stufe Lesen) bzw. „Bestätigen“ (bisher Stufe Bestätigen), an Profile und an Personen, deren
Recht nicht schon aus einem Profil kommt. Gespeicherte Stufen von Profilen und Abweichungen
werden auf „Je Bereich“ umgestellt (die alte Stufe 2 „Bestätigen“ wäre sonst „System-Admin“),
die Rolle NetBird.Approver fällt dabei weg (Bestätigen kommt jetzt aus dem Bereich).
"""

import json
from collections.abc import Sequence
from typing import Any

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0133"
down_revision: str | None = "0132"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

READER = "NetBird.Reader"
APPROVER = "NetBird.Approver"
AREA_NAME = "Alle Gruppen"
KEY = "netbird"


def _old_level(roles: list[Any]) -> int:
    if APPROVER in roles:
        return 2
    if READER in roles:
        return 1
    return 0


def upgrade() -> None:
    op.create_table(
        "mon_nb_areas",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(80), nullable=False, unique=True),
        sa.Column("all_groups", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column(
            "groups", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_table(
        "mon_nb_area_grants",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "area_id",
            sa.Integer(),
            sa.ForeignKey("mon_nb_areas.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column(
            "profile_id",
            sa.Integer(),
            sa.ForeignKey("permission_profiles.id", ondelete="CASCADE"),
        ),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("others", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.CheckConstraint(
            "(user_id IS NULL) <> (profile_id IS NULL)", name="ck_mon_nb_area_grants_target"
        ),
        sa.UniqueConstraint("area_id", "user_id", name="uq_mon_nb_area_grants_user"),
        sa.UniqueConstraint("area_id", "profile_id", name="uq_mon_nb_area_grants_profile"),
    )
    op.create_index("ix_mon_nb_area_grants_area_id", "mon_nb_area_grants", ["area_id"])
    op.create_index("ix_mon_nb_area_grants_user_id", "mon_nb_area_grants", ["user_id"])
    op.create_index("ix_mon_nb_area_grants_profile_id", "mon_nb_area_grants", ["profile_id"])

    bind = op.get_bind()
    profiles = {
        row.id: dict(row.levels or {})
        for row in bind.execute(sa.text("SELECT id, levels FROM permission_profiles"))
    }
    members: dict[Any, list[int]] = {}
    for row in bind.execute(sa.text("SELECT user_id, profile_id FROM user_permission_profiles")):
        members.setdefault(row.user_id, []).append(row.profile_id)
    users = list(
        bind.execute(sa.text("SELECT id, permissions, last_roles, permission_overrides FROM users"))
    )
    profile_grants = {pid: lv[KEY] for pid, lv in profiles.items() if lv.get(KEY)}
    person_grants: dict[Any, int] = {}
    for user in users:
        level = _old_level(list(user.permissions or []))
        base = max(
            (profiles.get(pid, {}).get(KEY, 0) for pid in members.get(user.id, [])),
            default=0,
        )
        if level and level > base:
            person_grants[user.id] = level
    if not profile_grants and not person_grants:
        return

    area_id = bind.execute(
        sa.text(
            "INSERT INTO mon_nb_areas (name, all_groups, groups) "
            "VALUES (:name, true, '[]'::jsonb) RETURNING id"
        ),
        {"name": AREA_NAME},
    ).scalar_one()
    role = {2: "bestaetigen", 1: "lesen"}
    for pid, level in profile_grants.items():
        bind.execute(
            sa.text(
                "INSERT INTO mon_nb_area_grants (area_id, profile_id, role) VALUES (:a, :p, :r)"
            ),
            {"a": area_id, "p": pid, "r": role[min(int(level), 2)]},
        )
        levels = dict(profiles[pid])
        levels[KEY] = 1
        bind.execute(
            sa.text("UPDATE permission_profiles SET levels = CAST(:l AS jsonb) WHERE id = :id"),
            {"l": json.dumps(levels), "id": pid},
        )
    for user_id, level in person_grants.items():
        bind.execute(
            sa.text("INSERT INTO mon_nb_area_grants (area_id, user_id, role) VALUES (:a, :u, :r)"),
            {"a": area_id, "u": user_id, "r": role[level]},
        )
    # Rollen: „Bestätigen“ wird zu „Je Bereich“ (ohne NetBird.Approver); Abweichungen auf Stufe 1
    for user in users:
        permissions = list(user.permissions or [])
        last_roles = list(user.last_roles or [])
        changed = False
        if APPROVER in permissions or APPROVER in last_roles:
            permissions = [r for r in permissions if r != APPROVER]
            last_roles = [r for r in last_roles if r != APPROVER]
            changed = True
        overrides = user.permission_overrides
        if isinstance(overrides, dict) and isinstance(overrides.get(KEY), dict):
            entry = dict(overrides[KEY])
            if entry.get("level", 0) > 1:
                entry["level"] = 1
                overrides = {**overrides, KEY: entry}
                changed = True
        if changed:
            bind.execute(
                sa.text(
                    "UPDATE users SET permissions = CAST(:p AS jsonb), "
                    "last_roles = CAST(:l AS jsonb), "
                    "permission_overrides = CAST(:o AS jsonb) WHERE id = :id"
                ),
                {
                    "p": json.dumps(sorted(permissions)),
                    "l": json.dumps(sorted(last_roles)),
                    "o": json.dumps(overrides) if overrides is not None else None,
                    "id": user.id,
                },
            )


def downgrade() -> None:
    op.drop_table("mon_nb_area_grants")
    op.drop_table("mon_nb_areas")
