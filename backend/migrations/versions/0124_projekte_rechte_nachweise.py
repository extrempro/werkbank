"""IT-Projekte: Module und Rechte je Projekt, Ansprechpartner aus dem IT-Budget, Nachweise

Bestehende Projekte bleiben für alle mit Recht auf IT-Projekte offen (members_only = false),
damit sich für niemanden etwas ändert. Die bisherigen Ansprechpartner (Freitext) werden
übernommen: Interne bekommen, wo der Name eindeutig zu einem Konto passt, dessen Objekt-ID.
Externe mit Organisation werden Ansprechpartner eines Partners im IT-Budget (der Partner wird
bei Bedarf angelegt); Externe ohne Organisation bleiben als Freitext stehen.

Revision ID: 0124
Revises: 0123
Erstellt: 2026-12-05
"""

import re
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0124"
down_revision: str | None = "0123"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

EMAIL = re.compile(r"[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s.]{2,}")
PHONE = re.compile(r"[0-9+()/ .-]{3,40}")
ALL_MODULES = '\'["budget", "jour_fixe", "aufgaben", "nachweise", "links"]\'::jsonb'


def upgrade() -> None:
    op.add_column(
        "projects",
        sa.Column("modules", JSONB(), nullable=False, server_default=sa.text(ALL_MODULES)),
    )
    op.add_column(
        "projects",
        sa.Column("members_only", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    # Neue Projekte sind nur für Mitglieder sichtbar.
    op.alter_column("projects", "members_only", server_default=sa.true())

    op.create_table(
        "project_members",
        sa.Column(
            "project_id",
            sa.Integer(),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("oid", sa.String(64), primary_key=True),
        sa.Column("name", sa.String(256), nullable=False, server_default=""),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("rights", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")),
    )
    op.create_index("ix_project_members_oid", "project_members", ["oid"])

    op.create_table(
        "project_contacts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "project_id",
            sa.Integer(),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("oid", sa.String(64)),
        sa.Column("name", sa.String(160), nullable=False, server_default=""),
        sa.Column("role", sa.String(120), nullable=False, server_default=""),
        sa.Column(
            "budget_contact_id",
            sa.Integer(),
            sa.ForeignKey("budget_contacts.id", ondelete="RESTRICT"),
        ),
        sa.Column("contact", sa.String(200), nullable=False, server_default=""),
    )
    op.create_index("ix_project_contacts_project_id", "project_contacts", ["project_id"])
    op.create_index(
        "ix_project_contacts_budget_contact_id", "project_contacts", ["budget_contact_id"]
    )

    op.create_table(
        "project_evidence",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "project_id",
            sa.Integer(),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("happened_on", sa.Date(), nullable=False),
        sa.Column(
            "partner_id",
            sa.Integer(),
            sa.ForeignKey("budget_partners.id", ondelete="RESTRICT"),
        ),
        sa.Column("note", sa.String(500), nullable=False, server_default=""),
        sa.Column("filename", sa.String(200), nullable=False),
        sa.Column("key", sa.String(64), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("content_type", sa.String(80), nullable=False),
        sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_index("ix_project_evidence_project_id", "project_evidence", ["project_id"])
    op.create_index("ix_project_evidence_partner_id", "project_evidence", ["partner_id"])

    _move_people()
    op.drop_table("project_people")


def _move_people() -> None:
    conn = op.get_bind()
    users: dict[str, list[str]] = {}
    for oid, name in conn.execute(sa.text("SELECT entra_oid, display_name FROM users")):
        users.setdefault(name.strip().lower(), []).append(oid)
    partners: dict[str, int] = {
        name.lower(): pid
        for pid, name in conn.execute(sa.text("SELECT id, name FROM budget_partners"))
    }
    people = conn.execute(
        sa.text(
            "SELECT project_id, position, name, role, kind, organisation, contact "
            "FROM project_people ORDER BY project_id, position"
        )
    ).all()
    for project_id, position, name, role, kind, organisation, contact in people:
        values = {
            "project_id": project_id,
            "position": position,
            "kind": kind,
            "oid": None,
            "name": name,
            "role": role,
            "budget_contact_id": None,
            "contact": contact,
        }
        org = organisation.strip()
        if kind == "intern":
            matches = users.get(name.strip().lower(), [])
            if len(matches) == 1:
                values["oid"] = matches[0].lower()
        elif org:
            partner_id = partners.get(org.lower())
            if partner_id is None:
                partner_id = conn.execute(
                    sa.text(
                        "INSERT INTO budget_partners "
                        "(name, is_contract_partner, is_invoicer, customer_number, note, active) "
                        "VALUES (:name, false, false, '', 'Aus IT-Projekten übernommen', true) "
                        "RETURNING id"
                    ),
                    {"name": org[:160]},
                ).scalar_one()
                partners[org.lower()] = partner_id
            email = contact if EMAIL.fullmatch(contact) else ""
            phone = contact if not email and PHONE.fullmatch(contact) else ""
            note = contact if not email and not phone else ""
            contact_id = conn.execute(
                sa.text(
                    "INSERT INTO budget_contacts "
                    "(partner_id, name, function, topics, email, phone, mobile, url, note, "
                    "is_primary, active) "
                    "VALUES (:partner_id, :name, '', '[]'::jsonb, :email, :phone, '', '', "
                    ":note, false, true) RETURNING id"
                ),
                {
                    "partner_id": partner_id,
                    "name": name,
                    "email": email,
                    "phone": phone,
                    "note": note[:500],
                },
            ).scalar_one()
            values["budget_contact_id"] = contact_id
            values["name"] = ""
            values["contact"] = ""
        conn.execute(
            sa.text(
                "INSERT INTO project_contacts "
                "(project_id, position, kind, oid, name, role, budget_contact_id, contact) "
                "VALUES (:project_id, :position, :kind, :oid, :name, :role, "
                ":budget_contact_id, :contact)"
            ),
            values,
        )


def downgrade() -> None:
    op.create_table(
        "project_people",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "project_id",
            sa.Integer(),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("role", sa.String(120), nullable=False, server_default=""),
        sa.Column("kind", sa.String(8), nullable=False),
        sa.Column("organisation", sa.String(160), nullable=False, server_default=""),
        sa.Column("contact", sa.String(200), nullable=False, server_default=""),
    )
    op.create_index("ix_project_people_project_id", "project_people", ["project_id"])
    op.execute(
        "INSERT INTO project_people (project_id, position, name, role, kind, organisation, "
        "contact) SELECT c.project_id, c.position, COALESCE(NULLIF(c.name, ''), bc.name, '?'), "
        "c.role, c.kind, COALESCE(bp.name, ''), COALESCE(NULLIF(c.contact, ''), bc.email, '') "
        "FROM project_contacts c "
        "LEFT JOIN budget_contacts bc ON bc.id = c.budget_contact_id "
        "LEFT JOIN budget_partners bp ON bp.id = bc.partner_id"
    )
    op.drop_table("project_evidence")
    op.drop_table("project_contacts")
    op.drop_index("ix_project_members_oid", table_name="project_members")
    op.drop_table("project_members")
    op.drop_column("projects", "members_only")
    op.drop_column("projects", "modules")
