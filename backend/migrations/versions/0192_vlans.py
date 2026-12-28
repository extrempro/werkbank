"""Netz: VLANs als eigene Einträge

Bisher stand am Netz nur eine Nummer. Aus jeder wird ein Eintrag: je Standort einer, oder einer für
überall, wenn auch nur eins der Netze mit dieser Nummer keinen Standort hat. Der Name kommt vom
Netz, wenn es das einzige ist, sonst heißt das VLAN „VLAN 20“. Bereich und Abteilung stehen dort
nur, wenn alle seine Netze darin übereinstimmen.

Revision ID: 0192
Revises: 0190
"""

import sqlalchemy as sa
from alembic import op

revision = "0192"
down_revision = "0190"
branch_labels = None
depends_on = None


def _same(column: str) -> str:
    """Gemeinsamer Wert aller Netze, sonst leer; auch „leer“ zählt als Wert"""
    return (
        f"CASE WHEN count(DISTINCT {column}) = 1 AND count({column}) = count(*) "
        f"THEN min({column}) END"
    )


def upgrade() -> None:
    op.create_table(
        "net_vlans",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("note", sa.Text(), server_default="", nullable=False),
        sa.Column("site_id", sa.Integer(), nullable=True),
        sa.Column("area_id", sa.Integer(), nullable=True),
        sa.Column("department_id", sa.Integer(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("updated_by", sa.String(200), server_default="", nullable=False),
        sa.Column("updated_by_id", sa.Uuid(), nullable=True),
        sa.CheckConstraint("number BETWEEN 1 AND 4094", name=op.f("ck_net_vlans_number")),
        sa.ForeignKeyConstraint(["site_id"], ["inventory_sites.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["area_id"], ["net_areas.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(
            ["department_id"], ["inventory_departments.id"], ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(["updated_by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "number", "site_id", name="uq_net_vlans_number_site", postgresql_nulls_not_distinct=True
        ),
    )
    for column in ("site_id", "area_id", "department_id"):
        op.create_index(f"ix_net_vlans_{column}", "net_vlans", [column])
    op.add_column("net_subnets", sa.Column("vlan_id", sa.Integer(), nullable=True))
    op.create_foreign_key(
        "net_subnets_vlan_id_fkey",
        "net_subnets",
        "net_vlans",
        ["vlan_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_net_subnets_vlan_id", "net_subnets", ["vlan_id"])
    op.execute(
        f"""
        WITH nets AS (
            SELECT vlan, name, area_id, department_id,
                   CASE WHEN bool_or(site_id IS NULL) OVER (PARTITION BY vlan)
                        THEN NULL ELSE site_id END AS place
            FROM net_subnets WHERE vlan BETWEEN 1 AND 4094
        )
        INSERT INTO net_vlans (number, name, site_id, area_id, department_id)
        SELECT vlan,
               CASE WHEN count(*) = 1 THEN min(name) ELSE 'VLAN ' || vlan END,
               place,
               {_same("area_id")},
               {_same("department_id")}
        FROM nets GROUP BY vlan, place ORDER BY vlan, place
        """  # noqa: S608 (nur feste Spaltennamen)
    )
    op.execute(
        "UPDATE net_subnets n SET vlan_id = v.id FROM net_vlans v "
        "WHERE v.number = n.vlan AND (v.site_id IS NULL OR v.site_id = n.site_id)"
    )
    op.drop_column("net_subnets", "vlan")


def downgrade() -> None:
    op.add_column("net_subnets", sa.Column("vlan", sa.Integer(), nullable=True))
    op.execute("UPDATE net_subnets n SET vlan = v.number FROM net_vlans v WHERE v.id = n.vlan_id")
    op.drop_index("ix_net_subnets_vlan_id", table_name="net_subnets")
    op.drop_constraint("net_subnets_vlan_id_fkey", "net_subnets", type_="foreignkey")
    op.drop_column("net_subnets", "vlan_id")
    op.drop_table("net_vlans")
