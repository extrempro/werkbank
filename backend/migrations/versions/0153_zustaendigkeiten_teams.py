"""Zuständigkeiten: Teams aus Microsoft Teams mit Besitzern aus Entra

Neue Tabellen ``responsibility_teams`` (eingetragene Teams) und ``responsibility_team_owners``
(Besitzer, Stand des letzten Abgleichs). Gegenstände bekommen ``team_id`` und die Art „team“,
Rollen ``for_team`` und ``required_team``. Vorgaben für Teams: „verantwortlich“, „Vertretung“
und „IT-Betreuung“ gelten auch für Teams; „gibt Zugriffe frei“ (das tun bei Teams die Besitzer)
und „Hersteller-Support“ nicht; übernommene Rollen aus den Ansprechpartnern der Software auch
nicht. Der Rückweg entfernt Teams samt ihren Zuständigkeiten.

Revision ID: 0153
Revises: 0152
Erstellt: 2026-12-19
"""

import sqlalchemy as sa
from alembic import op

revision: str = "0153"
down_revision: str | None = "0152"
branch_labels = None
depends_on = None

TEAM_ROLES = ("verantwortlich", "Vertretung", "IT-Betreuung")


def upgrade() -> None:
    op.create_table(
        "responsibility_teams",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("group_oid", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=256), server_default="", nullable=False),
        sa.Column("description", sa.String(length=500), server_default="", nullable=False),
        sa.Column("synced_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("sync_error", sa.String(length=300), server_default="", nullable=False),
        sa.Column("gone", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_responsibility_teams")),
        sa.UniqueConstraint("group_oid", name=op.f("uq_responsibility_teams_group_oid")),
    )
    op.create_table(
        "responsibility_team_owners",
        sa.Column("team_id", sa.Integer(), nullable=False),
        sa.Column("oid", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=256), server_default="", nullable=False),
        sa.Column("upn", sa.String(length=256), server_default="", nullable=False),
        sa.Column("enabled", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.ForeignKeyConstraint(
            ["team_id"],
            ["responsibility_teams.id"],
            name=op.f("fk_responsibility_team_owners_team_id_responsibility_teams"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("team_id", "oid", name=op.f("pk_responsibility_team_owners")),
    )
    op.add_column("responsibility_subjects", sa.Column("team_id", sa.Integer(), nullable=True))
    op.create_foreign_key(
        op.f("fk_responsibility_subjects_team_id_responsibility_teams"),
        "responsibility_subjects",
        "responsibility_teams",
        ["team_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.create_unique_constraint(
        op.f("uq_responsibility_subjects_team_id"), "responsibility_subjects", ["team_id"]
    )
    op.drop_constraint(op.f("ck_responsibility_subjects_kind"), "responsibility_subjects")
    op.drop_constraint(op.f("ck_responsibility_subjects_target"), "responsibility_subjects")
    op.create_check_constraint(
        op.f("ck_responsibility_subjects_kind"),
        "responsibility_subjects",
        "kind IN ('software', 'laufwerk', 'team')",
    )
    op.create_check_constraint(
        op.f("ck_responsibility_subjects_target"),
        "responsibility_subjects",
        "(kind = 'software') = (software_id IS NOT NULL) "
        "AND (kind = 'laufwerk') = (drive_id IS NOT NULL) "
        "AND (kind = 'team') = (team_id IS NOT NULL)",
    )
    op.add_column(
        "responsibility_roles",
        sa.Column("for_team", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.add_column(
        "responsibility_roles",
        sa.Column("required_team", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.execute(
        sa.text("UPDATE responsibility_roles SET for_team = true WHERE name IN :names").bindparams(
            sa.bindparam("names", value=TEAM_ROLES, expanding=True)
        )
    )
    # Neue Rollen gelten wie bei Software und Laufwerken von Haus aus auch für Teams
    op.alter_column("responsibility_roles", "for_team", server_default=sa.text("true"))


def downgrade() -> None:
    op.execute(
        "DELETE FROM responsibilities WHERE subject_id IN "
        "(SELECT id FROM responsibility_subjects WHERE kind = 'team')"
    )
    op.execute("DELETE FROM responsibility_subjects WHERE kind = 'team'")
    op.drop_column("responsibility_roles", "required_team")
    op.drop_column("responsibility_roles", "for_team")
    op.drop_constraint(op.f("ck_responsibility_subjects_target"), "responsibility_subjects")
    op.drop_constraint(op.f("ck_responsibility_subjects_kind"), "responsibility_subjects")
    op.create_check_constraint(
        op.f("ck_responsibility_subjects_kind"),
        "responsibility_subjects",
        "kind IN ('software', 'laufwerk')",
    )
    op.create_check_constraint(
        op.f("ck_responsibility_subjects_target"),
        "responsibility_subjects",
        "(kind = 'software') = (software_id IS NOT NULL) "
        "AND (kind = 'laufwerk') = (drive_id IS NOT NULL)",
    )
    op.drop_constraint(
        op.f("uq_responsibility_subjects_team_id"), "responsibility_subjects", type_="unique"
    )
    op.drop_constraint(
        op.f("fk_responsibility_subjects_team_id_responsibility_teams"),
        "responsibility_subjects",
        type_="foreignkey",
    )
    op.drop_column("responsibility_subjects", "team_id")
    op.drop_table("responsibility_team_owners")
    op.drop_table("responsibility_teams")
