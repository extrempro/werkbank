"""IT-Monitoring: Monitoring-Bereiche nach Hostgruppen mit Freigaben

Revision ID: 0132
Revises: 0131
Erstellt: 2026-12-07

Neue Stufen im Bereich IT-Monitoring: „Je Bereich“ (Rolle Monitoring.Reader) und
„System-Admin“ (zusätzlich Monitoring.Admin). Damit niemand beim Update etwas verliert, entsteht
ein Bereich „Alle Hostgruppen“ mit den bisherigen Rechten als Freigaben: „Lesen“ (bisher Stufe
Lesen) bzw. „Nur Berichte“ (bisher Stufe Nur Berichte), an Profile und an Personen, deren Recht
nicht schon aus einem Profil kommt. Gespeicherte Stufen von Profilen und Abweichungen werden auf
„Je Bereich“ umgestellt (die alte Stufe 2 „Lesen“ wäre sonst „System-Admin“).
"""

import json
from collections.abc import Sequence
from typing import Any

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0132"
down_revision: str | None = "0131"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

READER = "Monitoring.Reader"
REPORTS = "Monitoring.Berichte"
AREA_NAME = "Alle Hostgruppen"


def _old_level(roles: list[Any]) -> int:
    if READER in roles:
        return 2
    if REPORTS in roles:
        return 1
    return 0


def upgrade() -> None:
    op.create_table(
        "mon_zbx_areas",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(80), nullable=False, unique=True),
        sa.Column("all_groups", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column(
            "groups", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")
        ),
        sa.Column("notify", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("min_severity", sa.Integer(), nullable=False, server_default="4"),
        sa.Column("notify_since", sa.DateTime(timezone=True)),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_table(
        "mon_zbx_area_grants",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "area_id",
            sa.Integer(),
            sa.ForeignKey("mon_zbx_areas.id", ondelete="CASCADE"),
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
            "(user_id IS NULL) <> (profile_id IS NULL)", name="ck_mon_zbx_area_grants_target"
        ),
        sa.UniqueConstraint("area_id", "user_id", name="uq_mon_zbx_area_grants_user"),
        sa.UniqueConstraint("area_id", "profile_id", name="uq_mon_zbx_area_grants_profile"),
    )
    op.create_index("ix_mon_zbx_area_grants_area_id", "mon_zbx_area_grants", ["area_id"])
    op.create_index("ix_mon_zbx_area_grants_user_id", "mon_zbx_area_grants", ["user_id"])
    op.create_index("ix_mon_zbx_area_grants_profile_id", "mon_zbx_area_grants", ["profile_id"])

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
    profile_grants = {pid: lv["monitoring"] for pid, lv in profiles.items() if lv.get("monitoring")}
    person_grants: dict[Any, int] = {}
    for user in users:
        level = _old_level(list(user.permissions or []))
        base = max(
            (profiles.get(pid, {}).get("monitoring", 0) for pid in members.get(user.id, [])),
            default=0,
        )
        if level and level > base:
            person_grants[user.id] = level
    if not profile_grants and not person_grants:
        return

    area_id = bind.execute(
        sa.text(
            "INSERT INTO mon_zbx_areas (name, all_groups, groups) "
            "VALUES (:name, true, '[]'::jsonb) RETURNING id"
        ),
        {"name": AREA_NAME},
    ).scalar_one()
    role = {2: "lesen", 1: "berichte"}
    for pid, level in profile_grants.items():
        bind.execute(
            sa.text(
                "INSERT INTO mon_zbx_area_grants (area_id, profile_id, role) VALUES (:a, :p, :r)"
            ),
            {"a": area_id, "p": pid, "r": role[min(int(level), 2)]},
        )
        levels = dict(profiles[pid])
        levels["monitoring"] = 1
        bind.execute(
            sa.text("UPDATE permission_profiles SET levels = CAST(:l AS jsonb) WHERE id = :id"),
            {"l": json.dumps(levels), "id": pid},
        )
    for user_id, level in person_grants.items():
        bind.execute(
            sa.text("INSERT INTO mon_zbx_area_grants (area_id, user_id, role) VALUES (:a, :u, :r)"),
            {"a": area_id, "u": user_id, "r": role[level]},
        )
    # Rollen: „Nur Berichte“ wird zu „Je Bereich“ (Monitoring.Reader); Abweichungen auf Stufe 1
    for user in users:
        permissions = list(user.permissions or [])
        last_roles = list(user.last_roles or [])
        changed = False
        if REPORTS in permissions:
            permissions = [r for r in permissions if r != REPORTS]
            if READER not in permissions:
                permissions.append(READER)
            last_roles = [r for r in last_roles if r != REPORTS]
            if READER not in last_roles:
                last_roles.append(READER)
            changed = True
        overrides = user.permission_overrides
        if isinstance(overrides, dict) and isinstance(overrides.get("monitoring"), dict):
            entry = dict(overrides["monitoring"])
            if entry.get("level", 0) > 1:
                entry["level"] = 1
                overrides = {**overrides, "monitoring": entry}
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
    op.drop_table("mon_zbx_area_grants")
    op.drop_table("mon_zbx_areas")
