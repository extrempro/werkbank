"""IT-Bestand: Software mit Paketen, Kontingenten, Nutzerlisten, Entra-Gruppen und Verknüpfungen

Revision ID: 0127
Revises: 0126
Erstellt: 2026-12-06
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0127"
down_revision: str | None = "0126"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "software",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("description", sa.String(length=500), server_default="", nullable=False),
        sa.Column("kind", sa.String(length=16), server_default="cloud", nullable=False),
        sa.Column("version", sa.String(length=60), server_default="", nullable=False),
        sa.Column("status", sa.String(length=16), server_default="betrieb", nullable=False),
        sa.Column("is_package", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("partner_id", sa.Integer(), nullable=True),
        sa.Column(
            "keywords",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column("budget_link", sa.String(length=10), nullable=True),
        sa.Column("contract_id", sa.Integer(), nullable=True),
        sa.Column("budget_item_id", sa.Integer(), nullable=True),
        sa.Column("vault_url", sa.String(length=300), server_default="", nullable=False),
        sa.Column("customer_number", sa.String(length=60), server_default="", nullable=False),
        sa.Column("note", sa.String(length=1000), server_default="", nullable=False),
        sa.Column("entra_app_id", sa.String(length=64), server_default="", nullable=False),
        sa.Column("retired_on", sa.Date(), nullable=True),
        sa.Column("retired_by_oid", sa.String(length=64), server_default="", nullable=False),
        sa.Column("retired_by_name", sa.String(length=256), server_default="", nullable=False),
        sa.Column("replaced_by_id", sa.Integer(), nullable=True),
        sa.Column("users_cleared_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("users_cleared_count", sa.Integer(), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["budget_item_id"],
            ["budget_items.id"],
            name=op.f("fk_software_budget_item_id_budget_items"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["contract_id"],
            ["budget_contracts.id"],
            name=op.f("fk_software_contract_id_budget_contracts"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["created_by"], ["users.id"], name=op.f("fk_software_created_by_users")
        ),
        sa.ForeignKeyConstraint(
            ["partner_id"],
            ["budget_partners.id"],
            name=op.f("fk_software_partner_id_budget_partners"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["replaced_by_id"],
            ["software.id"],
            name=op.f("fk_software_replaced_by_id_software"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_software")),
        sa.UniqueConstraint("name", name=op.f("uq_software_name")),
    )
    op.create_index(
        op.f("ix_software_budget_item_id"), "software", ["budget_item_id"], unique=False
    )
    op.create_index(op.f("ix_software_contract_id"), "software", ["contract_id"], unique=False)
    op.create_index(op.f("ix_software_partner_id"), "software", ["partner_id"], unique=False)
    op.create_table(
        "software_components",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("software_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column(
            "keywords",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "quota_ids",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column("active", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("position", sa.Integer(), server_default="0", nullable=False),
        sa.ForeignKeyConstraint(
            ["software_id"],
            ["software.id"],
            name=op.f("fk_software_components_software_id_software"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_software_components")),
        sa.UniqueConstraint("software_id", "name", name=op.f("uq_software_components_software_id")),
    )
    op.create_index(
        op.f("ix_software_components_software_id"),
        "software_components",
        ["software_id"],
        unique=False,
    )
    op.create_table(
        "software_contacts",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("software_id", sa.Integer(), nullable=False),
        sa.Column("position", sa.Integer(), server_default="0", nullable=False),
        sa.Column("kind", sa.String(length=8), nullable=False),
        sa.Column("oid", sa.String(length=64), nullable=True),
        sa.Column("name", sa.String(length=160), server_default="", nullable=False),
        sa.Column("role", sa.String(length=120), server_default="", nullable=False),
        sa.Column("budget_contact_id", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(
            ["budget_contact_id"],
            ["budget_contacts.id"],
            name=op.f("fk_software_contacts_budget_contact_id_budget_contacts"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["software_id"],
            ["software.id"],
            name=op.f("fk_software_contacts_software_id_software"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_software_contacts")),
    )
    op.create_index(
        op.f("ix_software_contacts_budget_contact_id"),
        "software_contacts",
        ["budget_contact_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_software_contacts_software_id"), "software_contacts", ["software_id"], unique=False
    )
    op.create_table(
        "software_evidence",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("software_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("title", sa.String(length=160), nullable=False),
        sa.Column("happened_on", sa.Date(), nullable=False),
        sa.Column("partner_id", sa.Integer(), nullable=True),
        sa.Column("note", sa.String(length=500), server_default="", nullable=False),
        sa.Column("filename", sa.String(length=200), nullable=False),
        sa.Column("key", sa.String(length=64), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("content_type", sa.String(length=80), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column("created_by_name", sa.String(length=256), server_default="", nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["created_by"], ["users.id"], name=op.f("fk_software_evidence_created_by_users")
        ),
        sa.ForeignKeyConstraint(
            ["partner_id"],
            ["budget_partners.id"],
            name=op.f("fk_software_evidence_partner_id_budget_partners"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["software_id"],
            ["software.id"],
            name=op.f("fk_software_evidence_software_id_software"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_software_evidence")),
    )
    op.create_index(
        op.f("ix_software_evidence_partner_id"), "software_evidence", ["partner_id"], unique=False
    )
    op.create_index(
        op.f("ix_software_evidence_software_id"), "software_evidence", ["software_id"], unique=False
    )
    op.create_table(
        "software_project_links",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("software_id", sa.Integer(), nullable=False),
        sa.Column("project_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=12), nullable=False),
        sa.Column("replaced_by_id", sa.Integer(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["project_id"],
            ["projects.id"],
            name=op.f("fk_software_project_links_project_id_projects"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["replaced_by_id"],
            ["software.id"],
            name=op.f("fk_software_project_links_replaced_by_id_software"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["software_id"],
            ["software.id"],
            name=op.f("fk_software_project_links_software_id_software"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_software_project_links")),
        sa.UniqueConstraint(
            "project_id", "software_id", name=op.f("uq_software_project_links_project_id")
        ),
    )
    op.create_index(
        op.f("ix_software_project_links_project_id"),
        "software_project_links",
        ["project_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_software_project_links_software_id"),
        "software_project_links",
        ["software_id"],
        unique=False,
    )
    op.create_table(
        "software_quotas",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("software_id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("model", sa.String(length=16), server_default="person", nullable=False),
        sa.Column("acquisition", sa.String(length=8), server_default="abo", nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=True),
        sa.Column("price_cents", sa.BigInteger(), nullable=True),
        sa.Column("valid_until", sa.Date(), nullable=True),
        sa.Column("note", sa.String(length=500), server_default="", nullable=False),
        sa.Column("position", sa.Integer(), server_default="0", nullable=False),
        sa.ForeignKeyConstraint(
            ["software_id"],
            ["software.id"],
            name=op.f("fk_software_quotas_software_id_software"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_software_quotas")),
        sa.UniqueConstraint("software_id", "name", name=op.f("uq_software_quotas_software_id")),
    )
    op.create_index(
        op.f("ix_software_quotas_software_id"), "software_quotas", ["software_id"], unique=False
    )
    op.create_table(
        "software_ticket_dismissals",
        sa.Column("ticket_id", sa.Uuid(), nullable=False),
        sa.Column("software_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["software_id"],
            ["software.id"],
            name=op.f("fk_software_ticket_dismissals_software_id_software"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["ticket_id"],
            ["tickets.id"],
            name=op.f("fk_software_ticket_dismissals_ticket_id_tickets"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint(
            "ticket_id", "software_id", name=op.f("pk_software_ticket_dismissals")
        ),
    )
    op.create_table(
        "software_decisions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("quota_id", sa.Integer(), nullable=False),
        sa.Column("oid", sa.String(length=36), nullable=False),
        sa.Column("kind", sa.String(length=12), nullable=False),
        sa.Column("reason", sa.String(length=300), nullable=False),
        sa.Column("decided_by_oid", sa.String(length=64), server_default="", nullable=False),
        sa.Column("decided_by_name", sa.String(length=256), server_default="", nullable=False),
        sa.Column(
            "decided_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["quota_id"],
            ["software_quotas.id"],
            name=op.f("fk_software_decisions_quota_id_software_quotas"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_software_decisions")),
        sa.UniqueConstraint("quota_id", "oid", "kind", name=op.f("uq_software_decisions_quota_id")),
    )
    op.create_index(
        op.f("ix_software_decisions_quota_id"), "software_decisions", ["quota_id"], unique=False
    )
    op.create_table(
        "software_groups",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("software_id", sa.Integer(), nullable=False),
        sa.Column("quota_id", sa.Integer(), nullable=True),
        sa.Column("group_oid", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=256), server_default="", nullable=False),
        sa.Column("purpose", sa.String(length=8), server_default="lizenz", nullable=False),
        sa.Column("member_count", sa.Integer(), nullable=True),
        sa.Column("synced_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("sync_error", sa.String(length=300), server_default="", nullable=False),
        sa.ForeignKeyConstraint(
            ["quota_id"],
            ["software_quotas.id"],
            name=op.f("fk_software_groups_quota_id_software_quotas"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["software_id"],
            ["software.id"],
            name=op.f("fk_software_groups_software_id_software"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_software_groups")),
        sa.UniqueConstraint(
            "software_id", "group_oid", name=op.f("uq_software_groups_software_id")
        ),
    )
    op.create_index(
        op.f("ix_software_groups_quota_id"), "software_groups", ["quota_id"], unique=False
    )
    op.create_index(
        op.f("ix_software_groups_software_id"), "software_groups", ["software_id"], unique=False
    )
    op.create_table(
        "software_ticket_links",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("software_id", sa.Integer(), nullable=False),
        sa.Column("component_id", sa.Integer(), nullable=True),
        sa.Column("ticket_id", sa.Uuid(), nullable=False),
        sa.Column("created_by_name", sa.String(length=256), server_default="", nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["component_id"],
            ["software_components.id"],
            name=op.f("fk_software_ticket_links_component_id_software_components"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["software_id"],
            ["software.id"],
            name=op.f("fk_software_ticket_links_software_id_software"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["ticket_id"],
            ["tickets.id"],
            name=op.f("fk_software_ticket_links_ticket_id_tickets"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_software_ticket_links")),
        sa.UniqueConstraint(
            "ticket_id", "software_id", name=op.f("uq_software_ticket_links_ticket_id")
        ),
    )
    op.create_index(
        op.f("ix_software_ticket_links_component_id"),
        "software_ticket_links",
        ["component_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_software_ticket_links_software_id"),
        "software_ticket_links",
        ["software_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_software_ticket_links_ticket_id"),
        "software_ticket_links",
        ["ticket_id"],
        unique=False,
    )
    op.create_table(
        "software_users",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("quota_id", sa.Integer(), nullable=False),
        sa.Column("oid", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=256), server_default="", nullable=False),
        sa.Column("upn", sa.String(length=256), server_default="", nullable=False),
        sa.Column("since", sa.Date(), nullable=True),
        sa.Column("note", sa.String(length=300), server_default="", nullable=False),
        sa.Column("entra_state", sa.String(length=12), server_default="aktiv", nullable=False),
        sa.Column("missing_since", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["quota_id"],
            ["software_quotas.id"],
            name=op.f("fk_software_users_quota_id_software_quotas"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_software_users")),
        sa.UniqueConstraint("quota_id", "oid", name=op.f("uq_software_users_quota_id")),
    )
    op.create_index(op.f("ix_software_users_oid"), "software_users", ["oid"], unique=False)
    op.create_index(
        op.f("ix_software_users_quota_id"), "software_users", ["quota_id"], unique=False
    )
    op.create_table(
        "software_group_members",
        sa.Column("group_id", sa.Integer(), nullable=False),
        sa.Column("oid", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=256), server_default="", nullable=False),
        sa.Column("upn", sa.String(length=256), server_default="", nullable=False),
        sa.Column("enabled", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.ForeignKeyConstraint(
            ["group_id"],
            ["software_groups.id"],
            name=op.f("fk_software_group_members_group_id_software_groups"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("group_id", "oid", name=op.f("pk_software_group_members")),
    )


def downgrade() -> None:
    op.drop_table("software_group_members")
    op.drop_index(op.f("ix_software_users_quota_id"), table_name="software_users")
    op.drop_index(op.f("ix_software_users_oid"), table_name="software_users")
    op.drop_table("software_users")
    op.drop_index(op.f("ix_software_ticket_links_ticket_id"), table_name="software_ticket_links")
    op.drop_index(op.f("ix_software_ticket_links_software_id"), table_name="software_ticket_links")
    op.drop_index(op.f("ix_software_ticket_links_component_id"), table_name="software_ticket_links")
    op.drop_table("software_ticket_links")
    op.drop_index(op.f("ix_software_groups_software_id"), table_name="software_groups")
    op.drop_index(op.f("ix_software_groups_quota_id"), table_name="software_groups")
    op.drop_table("software_groups")
    op.drop_index(op.f("ix_software_decisions_quota_id"), table_name="software_decisions")
    op.drop_table("software_decisions")
    op.drop_table("software_ticket_dismissals")
    op.drop_index(op.f("ix_software_quotas_software_id"), table_name="software_quotas")
    op.drop_table("software_quotas")
    op.drop_index(
        op.f("ix_software_project_links_software_id"), table_name="software_project_links"
    )
    op.drop_index(op.f("ix_software_project_links_project_id"), table_name="software_project_links")
    op.drop_table("software_project_links")
    op.drop_index(op.f("ix_software_evidence_software_id"), table_name="software_evidence")
    op.drop_index(op.f("ix_software_evidence_partner_id"), table_name="software_evidence")
    op.drop_table("software_evidence")
    op.drop_index(op.f("ix_software_contacts_software_id"), table_name="software_contacts")
    op.drop_index(op.f("ix_software_contacts_budget_contact_id"), table_name="software_contacts")
    op.drop_table("software_contacts")
    op.drop_index(op.f("ix_software_components_software_id"), table_name="software_components")
    op.drop_table("software_components")
    op.drop_index(op.f("ix_software_partner_id"), table_name="software")
    op.drop_index(op.f("ix_software_contract_id"), table_name="software")
    op.drop_index(op.f("ix_software_budget_item_id"), table_name="software")
    op.drop_table("software")
