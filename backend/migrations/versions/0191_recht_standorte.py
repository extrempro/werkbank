"""Berechtigungen: eigenes Recht „Standorte“ (Lesen, Verwalten)

Bisher änderte Standorte und Räume, wer den IT-Bestand bearbeiten darf. Damit beim Update niemand
etwas verliert oder dazubekommt, erhalten genau diese Profile und Personen „Verwalten“. Weicht eine
Person beim IT-Bestand von ihren Profilen ab, gilt dieselbe Abweichung für die Standorte.

Revision ID: 0191
Revises: 0190
"""

import json
from typing import Any

import sqlalchemy as sa
from alembic import op

revision = "0191"
down_revision = "0190"
branch_labels = None
depends_on = None

AREA = "standorte"
EDITOR = "Bestand.Editor"
ROLES = ("Standorte.Admin", "Standorte.Reader")
# Stufen: IT-Bestand „Bearbeiten“, Standorte „Verwalten“
EDIT = MANAGE = 2
REASON = "Übernommen aus IT-Bestand: Bearbeiten"


def _with_roles(roles: list[Any] | None) -> list[Any]:
    found = list(roles or [])
    return sorted({*found, *ROLES}) if EDITOR in found else found


def upgrade() -> None:
    bind = op.get_bind()
    managing: set[int] = set()
    for row in bind.execute(sa.text("SELECT id, levels, known_areas FROM permission_profiles")):
        # Die übrigen Profile bleiben ohne den Bereich und erscheinen als Aufgabe wie jeder neue
        if (row.levels or {}).get("bestand") != EDIT:
            continue
        managing.add(row.id)
        bind.execute(
            sa.text(
                "UPDATE permission_profiles SET levels = CAST(:levels AS jsonb), "
                "known_areas = CAST(:known AS jsonb) WHERE id = :id"
            ),
            {
                "id": row.id,
                "levels": json.dumps({**row.levels, AREA: MANAGE}),
                "known": json.dumps([*(row.known_areas or []), AREA]),
            },
        )
    from_profile = {
        row.user_id
        for row in bind.execute(sa.text("SELECT user_id, profile_id FROM user_permission_profiles"))
        if row.profile_id in managing
    }
    people = sa.text("SELECT id, permissions, last_roles, permission_overrides FROM users")
    for user in bind.execute(people).all():
        level = MANAGE if EDITOR in (user.permissions or []) else 0
        overrides = user.permission_overrides
        # Ohne gespeicherte Abweichungen (NULL) ergeben sie sich aus den Rollen
        if overrides is not None and level != (MANAGE if user.id in from_profile else 0):
            overrides = {**overrides, AREA: {"level": level, "reason": REASON if level else ""}}
        bind.execute(
            sa.text(
                "UPDATE users SET permissions = CAST(:permissions AS jsonb), "
                "last_roles = CAST(:last_roles AS jsonb), "
                "permission_overrides = CAST(:overrides AS jsonb) WHERE id = :id"
            ),
            {
                "id": user.id,
                "permissions": json.dumps(_with_roles(user.permissions)),
                "last_roles": json.dumps(_with_roles(user.last_roles)),
                "overrides": None if overrides is None else json.dumps(overrides),
            },
        )


def downgrade() -> None:
    for role in ROLES:
        op.execute(
            sa.text(
                "UPDATE users SET permissions = permissions - :role, "
                "last_roles = last_roles - :role"
            ).bindparams(role=role)
        )
    # Ohne Abweichungen steht dort auch das JSON-„null“, daraus lässt sich nichts entfernen
    op.execute(
        "UPDATE users SET permission_overrides = permission_overrides - 'standorte' "
        "WHERE jsonb_typeof(permission_overrides) = 'object'"
    )
    op.execute(
        "UPDATE permission_profiles SET levels = levels - 'standorte', "
        "known_areas = known_areas - 'standorte'"
    )
