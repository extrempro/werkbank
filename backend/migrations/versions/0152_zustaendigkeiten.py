"""Zuständigkeiten im IT-Bestand: Rollen, Laufwerke, Gegenstände, Zuständigkeiten

Neue Tabellen ``responsibility_roles``, ``responsibility_drives``, ``responsibility_subjects``
und ``responsibilities``. Jede Software bekommt einen Gegenstand. Die bisherigen
Ansprechpartner der Software (``software_contacts``) werden übernommen: Aus jedem freien Text
der Rolle wird eine Rolle (gleiche Namen wie die Vorgaben werden zusammengeführt), ohne Text
die Rolle „Ansprechpartner“. ``software_contacts`` bleibt mit ihren Daten stehen und wird nicht
mehr geschrieben; sie fällt in einem späteren Release weg. Damit sie das Löschen von
Ansprechpartnern im IT-Budget nicht mehr sperrt, fällt ihr Fremdschlüssel auf
``budget_contacts`` weg. Der Rückweg entfernt die neuen Tabellen und setzt den Fremdschlüssel
wieder (Zeilen ohne Ansprechpartner im IT-Budget fallen dabei weg).

Revision ID: 0152
Revises: 0151
Erstellt: 2026-12-19
"""

import unicodedata

import sqlalchemy as sa
from alembic import op

revision: str = "0152"
down_revision: str | None = "0151"
branch_labels = None
depends_on = None

# Vorgaben: Name, Erklärung, Software, Laufwerk, Pflicht Software, Pflicht Laufwerk, Externe
DEFAULT_ROLES: tuple[tuple[str, str, bool, bool, bool, bool, bool], ...] = (
    ("verantwortlich", "Entscheidet fachlich über den Gegenstand.", True, True, True, False, False),
    (
        "gibt Zugriffe frei",
        "Bestätigt, wer Zugriff bekommt.",
        False,
        True,
        False,
        True,
        False,
    ),
    ("Vertretung", "Springt ein, wenn die anderen fehlen.", True, True, False, False, False),
    ("IT-Betreuung", "Kümmert sich in der IT um den Gegenstand.", True, True, False, False, False),
    (
        "Hersteller-Support",
        "Ansprechpartner beim Hersteller oder Dienstleister.",
        True,
        False,
        False,
        False,
        True,
    ),
)
FALLBACK_ROLE = "Ansprechpartner"
NAME_MAX = 80


def _label(text: str | None) -> str:
    """Rollenname aus dem alten Freitext: ohne Steuer- und Formatzeichen, gekürzt, getrimmt."""
    visible = "".join(
        " " if unicodedata.category(char) in {"Cc", "Cf", "Cs", "Zl", "Zp"} else char
        for char in text or ""
    )
    return " ".join(visible.split())[:NAME_MAX].strip() or FALLBACK_ROLE


def _timestamps() -> list[sa.Column[object]]:
    return [
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    ]


def upgrade() -> None:
    op.create_table(
        "responsibility_roles",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("description", sa.String(length=200), server_default="", nullable=False),
        sa.Column("for_software", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("for_drive", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column(
            "required_software", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
        sa.Column("required_drive", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("allow_external", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("offered", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("position", sa.Integer(), server_default="0", nullable=False),
        *_timestamps(),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_responsibility_roles")),
    )
    op.create_index(
        "uq_responsibility_roles_name",
        "responsibility_roles",
        [sa.text("lower(name)")],
        unique=True,
    )
    op.create_table(
        "responsibility_drives",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("path", sa.String(length=260), server_default="", nullable=False),
        sa.Column("note", sa.String(length=500), server_default="", nullable=False),
        *_timestamps(),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_responsibility_drives")),
    )
    op.create_index(
        "uq_responsibility_drives_name",
        "responsibility_drives",
        [sa.text("lower(name)")],
        unique=True,
    )
    op.create_table(
        "responsibility_subjects",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("software_id", sa.Integer(), nullable=True),
        sa.Column("drive_id", sa.Integer(), nullable=True),
        *_timestamps(),
        sa.CheckConstraint(
            "kind IN ('software', 'laufwerk')", name=op.f("ck_responsibility_subjects_kind")
        ),
        sa.CheckConstraint(
            "(kind = 'software') = (software_id IS NOT NULL) "
            "AND (kind = 'laufwerk') = (drive_id IS NOT NULL)",
            name=op.f("ck_responsibility_subjects_target"),
        ),
        sa.ForeignKeyConstraint(
            ["software_id"],
            ["software.id"],
            name=op.f("fk_responsibility_subjects_software_id_software"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["drive_id"],
            ["responsibility_drives.id"],
            name=op.f("fk_responsibility_subjects_drive_id_responsibility_drives"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_responsibility_subjects")),
        sa.UniqueConstraint("software_id", name=op.f("uq_responsibility_subjects_software_id")),
        sa.UniqueConstraint("drive_id", name=op.f("uq_responsibility_subjects_drive_id")),
    )
    op.create_table(
        "responsibilities",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("subject_id", sa.Integer(), nullable=False),
        sa.Column("role_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=8), nullable=False),
        sa.Column("oid", sa.String(length=64), nullable=True),
        sa.Column("name", sa.String(length=160), server_default="", nullable=False),
        sa.Column("budget_contact_id", sa.Integer(), nullable=True),
        sa.Column("position", sa.Integer(), server_default="0", nullable=False),
        *_timestamps(),
        sa.CheckConstraint("kind IN ('intern', 'extern')", name=op.f("ck_responsibilities_kind")),
        sa.CheckConstraint(
            "(kind = 'intern' AND oid IS NOT NULL AND budget_contact_id IS NULL) OR "
            "(kind = 'extern' AND oid IS NULL AND budget_contact_id IS NOT NULL)",
            name=op.f("ck_responsibilities_person"),
        ),
        sa.ForeignKeyConstraint(
            ["subject_id"],
            ["responsibility_subjects.id"],
            name=op.f("fk_responsibilities_subject_id_responsibility_subjects"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["role_id"],
            ["responsibility_roles.id"],
            name=op.f("fk_responsibilities_role_id_responsibility_roles"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["budget_contact_id"],
            ["budget_contacts.id"],
            name=op.f("fk_responsibilities_budget_contact_id_budget_contacts"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_responsibilities")),
    )
    for column in ("subject_id", "role_id", "oid", "budget_contact_id"):
        op.create_index(
            op.f(f"ix_responsibilities_{column}"), "responsibilities", [column], unique=False
        )
    op.create_index(
        "uq_responsibilities_intern",
        "responsibilities",
        ["subject_id", "role_id", "oid"],
        unique=True,
    )
    op.create_index(
        "uq_responsibilities_extern",
        "responsibilities",
        ["subject_id", "role_id", "budget_contact_id"],
        unique=True,
    )
    _carry_over()
    op.drop_constraint(
        op.f("fk_software_contacts_budget_contact_id_budget_contacts"),
        "software_contacts",
        type_="foreignkey",
    )


def _carry_over() -> None:
    """Vorgaben anlegen, jede Software als Gegenstand, die bisherigen Ansprechpartner."""
    bind = op.get_bind()
    roles: dict[str, int] = {}
    external: set[str] = set()
    position = 0
    for name, text, software, drive, req_software, req_drive, ext in DEFAULT_ROLES:
        role_id = bind.execute(
            sa.text(
                "INSERT INTO responsibility_roles (name, description, for_software, for_drive, "
                "required_software, required_drive, allow_external, position) VALUES "
                "(:name, :text, :software, :drive, :req_software, :req_drive, :ext, :position) "
                "RETURNING id"
            ),
            {
                "name": name,
                "text": text,
                "software": software,
                "drive": drive,
                "req_software": req_software,
                "req_drive": req_drive,
                "ext": ext,
                "position": position,
            },
        ).scalar_one()
        roles[name.casefold()] = role_id
        if ext:
            external.add(name.casefold())
        position += 1

    bind.execute(
        sa.text(
            "INSERT INTO responsibility_subjects (kind, software_id) "
            "SELECT 'software', id FROM software"
        )
    )
    contacts = bind.execute(
        sa.text(
            "SELECT c.software_id, c.position, c.kind, c.oid, c.name, c.role, "
            "c.budget_contact_id, s.id FROM software_contacts c "
            "JOIN responsibility_subjects s ON s.software_id = c.software_id "
            "ORDER BY c.software_id, c.position, c.id"
        )
    ).all()
    for (
        _software_id,
        contact_position,
        kind,
        oid,
        name,
        role_text,
        budget_contact_id,
        subject_id,
    ) in contacts:
        # Zeilen ohne Person (alte Daten) fallen weg, ohne eine Rolle anzulegen
        if (kind == "extern" and budget_contact_id is None) or (kind != "extern" and not oid):
            continue
        label = _label(role_text)
        key = label.casefold()
        if key not in roles:
            roles[key] = bind.execute(
                sa.text(
                    "INSERT INTO responsibility_roles (name, description, for_software, "
                    "for_drive, position) VALUES (:name, :text, true, false, :position) "
                    "RETURNING id"
                ),
                {
                    "name": label,
                    "text": "Aus den bisherigen Ansprechpartnern der Software übernommen.",
                    "position": position,
                },
            ).scalar_one()
            position += 1
        role_id = roles[key]
        if kind == "extern":
            if key not in external:
                bind.execute(
                    sa.text(
                        "UPDATE responsibility_roles SET allow_external = true, "
                        "for_software = true WHERE id = :id"
                    ),
                    {"id": role_id},
                )
                external.add(key)
            bind.execute(
                sa.text(
                    "INSERT INTO responsibilities (subject_id, role_id, kind, budget_contact_id, "
                    "position) VALUES (:subject, :role, 'extern', :contact, :position) "
                    "ON CONFLICT DO NOTHING"
                ),
                {
                    "subject": subject_id,
                    "role": role_id,
                    "contact": budget_contact_id,
                    "position": contact_position,
                },
            )
        else:
            bind.execute(
                sa.text("UPDATE responsibility_roles SET for_software = true WHERE id = :id"),
                {"id": role_id},
            )
            bind.execute(
                sa.text(
                    "INSERT INTO responsibilities (subject_id, role_id, kind, oid, name, "
                    "position) VALUES (:subject, :role, 'intern', :oid, :name, :position) "
                    "ON CONFLICT DO NOTHING"
                ),
                {
                    "subject": subject_id,
                    "role": role_id,
                    "oid": oid.lower(),
                    "name": name or "",
                    "position": contact_position,
                },
            )


def downgrade() -> None:
    op.execute(
        "DELETE FROM software_contacts c WHERE c.budget_contact_id IS NOT NULL AND NOT EXISTS "
        "(SELECT 1 FROM budget_contacts b WHERE b.id = c.budget_contact_id)"
    )
    op.create_foreign_key(
        op.f("fk_software_contacts_budget_contact_id_budget_contacts"),
        "software_contacts",
        "budget_contacts",
        ["budget_contact_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.drop_table("responsibilities")
    op.drop_table("responsibility_subjects")
    op.drop_index("uq_responsibility_drives_name", table_name="responsibility_drives")
    op.drop_table("responsibility_drives")
    op.drop_index("uq_responsibility_roles_name", table_name="responsibility_roles")
    op.drop_table("responsibility_roles")
