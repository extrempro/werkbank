"""Gemeinsamer Stellenplan: IT-Bestand und Lizenzverwaltung teilen sich die Stellen.

Revision ID: 0139
Revises: 0138
Erstellt: 2026-12-09

Die Stellen des IT-Bestands (`inventory_positions`) werden der gemeinsame Stellenplan. Die
Stellen der Lizenzverwaltung werden zum Lizenz-Teil einer Stelle (geplante Pakete und Gruppe);
Bezeichnung, Abteilung, Beschäftigungsgruppe, Person und Notiz stehen an der gemeinsamen Stelle.
Organisationen entfallen, Kontingente hängen an einer Abteilung.

Zusammengeführt wird nur, was sicher zusammengehört:
- eine von Hand verknüpfte Stelle im IT-Bestand (ohne widersprechende Person),
- sonst eine Stelle im IT-Bestand mit derselben Person aus Entra.
Alle übrigen Stellen der Lizenzverwaltung werden neue Stellen mit einer Nummer aus dem
Nummernkreis „Stellen“. Was eine Entscheidung braucht, wird ein Vorgang „Zusammenführung
prüfen“ (`inventory_position_reviews`): dieselbe Person auf mehreren Stellen, Kostenstelle ohne
passende Abteilung, Kontingente einer früheren Organisation, Verknüpfung widerspricht der Person.
Gelöscht wird keine Stelle.

Der Downgrade stellt nur die Tabellen wieder her (eine Organisation „Stellenplan“, Stellen der
Lizenzverwaltung aus allen gemeinsamen Stellen); den Stand von vorher bringt nur eine
Datensicherung zurück. Vor dem Update also eine Datensicherung anlegen.
"""

import json
import re
import unicodedata
from collections import defaultdict
from collections.abc import Sequence
from typing import Any

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0139"
down_revision: str | None = "0138"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

NAME_MAX = 120
DEPARTMENT_MAX = 80
NOTE_MAX = 500


def _normalize(value: str) -> str:
    """Wie `licensing.importer.normalize` (hier kopiert, damit die Migration fest bleibt)."""
    text = value.strip().lower()
    for source, target in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        text = text.replace(source, target)
    text = "".join(
        char for char in unicodedata.normalize("NFKD", text) if not unicodedata.combining(char)
    )
    text = re.sub(r"[-_.,;/()]+", " ", text)
    return " ".join(text.split())


class _Plan:
    """Zustand der Datenübernahme."""

    def __init__(self, bind: sa.Connection) -> None:
        self.bind = bind
        self.departments: dict[str, int] = {}
        for dept_id, name in bind.execute(sa.text("SELECT id, name FROM inventory_departments")):
            self.departments[_normalize(name)] = dept_id
        self.aliases: dict[str, int] = {
            key: dept_id
            for key, dept_id in bind.execute(
                sa.text("SELECT key, department_id FROM inventory_department_aliases")
            )
        }
        row = bind.execute(
            sa.text("SELECT prefix, next_value FROM inventory_number_ranges WHERE key = 'stelle'")
        ).first()
        self.range_exists = row is not None
        self.prefix = row[0] if row else ""
        self.next_value = row[1] if row else 1
        self.numbers = {
            number for (number,) in bind.execute(sa.text("SELECT number FROM inventory_positions"))
        }

    def number(self) -> str:
        while True:
            number = f"{self.prefix}{self.next_value:03d}"
            self.next_value += 1
            if number not in self.numbers:
                self.numbers.add(number)
                return number

    def department(self, *texts: str) -> int | None:
        for text in texts:
            key = _normalize(text)
            if not key:
                continue
            if key in self.aliases:
                return self.aliases[key]
            if key in self.departments:
                return self.departments[key]
        return None

    def review(
        self, kind: str, position_ids: list[int], detail: dict[str, Any], dept: int | None = None
    ) -> None:
        self.bind.execute(
            sa.text(
                "INSERT INTO inventory_position_reviews (kind, position_ids, department_id, detail)"
                " VALUES (:kind, CAST(:ids AS jsonb), :dept, CAST(:detail AS jsonb))"
            ),
            {
                "kind": kind,
                "ids": json.dumps(position_ids),
                "dept": dept,
                "detail": json.dumps(detail, ensure_ascii=False),
            },
        )

    def inventory_event(self, position_id: int, text: str) -> None:
        self.bind.execute(
            sa.text("INSERT INTO inventory_events (position_id, text) VALUES (:id, :text)"),
            {"id": position_id, "text": text[:400]},
        )

    def license_event(self, lic_id: int, text: str) -> None:
        self.bind.execute(
            sa.text(
                "INSERT INTO lic_position_events (position_id, user_name, text)"
                " VALUES (:id, 'Werkbank', :text)"
            ),
            {"id": lic_id, "text": text[:300]},
        )


def _merge_note(first: str, second: str) -> str:
    first, second = first.strip(), second.strip()
    if not second or second == first:
        return first
    if not first:
        return second[:NOTE_MAX]
    return f"{first} · {second}"[:NOTE_MAX]


def _migrate(bind: sa.Connection) -> None:
    plan = _Plan(bind)
    inv: dict[int, dict[str, Any]] = {
        row.id: dict(row._mapping)
        for row in bind.execute(
            sa.text(
                "SELECT id, number, name, department_id, person_oid, person_name, person_upn,"
                " note FROM inventory_positions ORDER BY number, id"
            )
        )
    }
    by_oid: dict[str, list[int]] = defaultdict(list)
    for item in inv.values():
        if item["person_oid"]:
            by_oid[item["person_oid"].lower()].append(item["id"])
    orgs = {org_id: name for org_id, name in bind.execute(sa.text("SELECT id, name FROM lic_orgs"))}
    lic = [
        dict(row._mapping)
        for row in bind.execute(
            sa.text(
                "SELECT id, org_id, title, staff_group, cost_center, department, person_oid,"
                " person_name, person_upn, person_text, note, inventory_position_id"
                " FROM lic_positions ORDER BY id"
            )
        )
    ]
    claimed: dict[int, int] = {}  # Stelle im IT-Bestand → Lizenz-Stelle

    def link(item: dict[str, Any], target: int) -> None:
        stelle = inv[target]
        claimed[target] = item["id"]
        updates: dict[str, Any] = {
            "id": target,
            "staff_group": item["staff_group"][:NAME_MAX],
            "note": _merge_note(stelle["note"], item["note"]),
            "oid": stelle["person_oid"],
            "pname": stelle["person_name"],
            "upn": stelle["person_upn"],
            "ptext": "",
            "dept": stelle["department_id"],
        }
        if not stelle["person_oid"]:
            if item["person_oid"]:
                updates.update(
                    oid=item["person_oid"].lower(),
                    pname=item["person_name"],
                    upn=item["person_upn"],
                )
            else:
                updates["ptext"] = item["person_text"]
        if stelle["department_id"] is None:
            updates["dept"] = _resolve(item, target)
        bind.execute(
            sa.text(
                "UPDATE inventory_positions SET staff_group = :staff_group, note = :note,"
                " person_oid = :oid, person_name = :pname, person_upn = :upn,"
                " person_text = :ptext, department_id = :dept WHERE id = :id"
            ),
            updates,
        )
        if updates["oid"] and not stelle["person_oid"]:
            stelle["person_oid"] = updates["oid"]
            by_oid[updates["oid"]].append(target)
        bind.execute(
            sa.text("UPDATE lic_positions SET inventory_position_id = :inv WHERE id = :id"),
            {"inv": target, "id": item["id"]},
        )
        plan.license_event(
            item["id"], f"Mit Stelle {stelle['number']} im IT-Bestand zusammengeführt"
        )
        plan.inventory_event(target, "Mit der Stelle aus der Lizenzverwaltung zusammengeführt")

    def _resolve(item: dict[str, Any], target: int) -> int | None:
        dept = plan.department(item["cost_center"], item["department"])
        if dept is None and (item["cost_center"].strip() or item["department"].strip()):
            plan.review(
                "kostenstelle",
                [target],
                {
                    "kostenstelle": item["cost_center"],
                    "abteilung": item["department"],
                    "organisation": orgs.get(item["org_id"], ""),
                },
            )
        return dept

    def create(item: dict[str, Any]) -> int:
        number = plan.number()
        oid = item["person_oid"].lower() if item["person_oid"] else None
        new_id: int = bind.execute(
            sa.text(
                "INSERT INTO inventory_positions (number, name, person_oid, person_name,"
                " person_upn, person_text, staff_group, note)"
                " VALUES (:number, :name, :oid, :pname, :upn, :ptext, :staff_group, :note)"
                " RETURNING id"
            ),
            {
                "number": number,
                "name": (item["title"].strip() or "Stelle")[:NAME_MAX],
                "oid": oid,
                "pname": item["person_name"] if oid else "",
                "upn": item["person_upn"] if oid else "",
                "ptext": "" if oid else item["person_text"],
                "staff_group": item["staff_group"][:NAME_MAX],
                "note": item["note"][:NOTE_MAX],
            },
        ).scalar_one()
        new_id = int(new_id)
        dept = _resolve(item, new_id)
        if dept is not None:
            bind.execute(
                sa.text("UPDATE inventory_positions SET department_id = :dept WHERE id = :id"),
                {"dept": dept, "id": new_id},
            )
        inv[new_id] = {
            "id": new_id,
            "number": number,
            "name": item["title"],
            "department_id": dept,
            "person_oid": oid,
            "person_name": item["person_name"],
            "person_upn": item["person_upn"],
            "note": item["note"],
        }
        claimed[new_id] = item["id"]
        if oid:
            by_oid[oid].append(new_id)
        bind.execute(
            sa.text("UPDATE lic_positions SET inventory_position_id = :inv WHERE id = :id"),
            {"inv": new_id, "id": item["id"]},
        )
        plan.license_event(
            item["id"], f"Als Stelle {number} in den gemeinsamen Stellenplan übernommen"
        )
        plan.inventory_event(new_id, "Aus der Lizenzverwaltung übernommen")
        return new_id

    rest: list[dict[str, Any]] = []
    # 1. Von Hand verknüpft
    for item in lic:
        target = item["inventory_position_id"]
        if target is None or target not in inv:
            rest.append(item)
            continue
        stelle = inv[target]
        lic_oid = (item["person_oid"] or "").lower()
        inv_oid = (stelle["person_oid"] or "").lower()
        if target in claimed or (lic_oid and inv_oid and lic_oid != inv_oid):
            new_id = create(item)
            plan.review(
                "verknuepfung",
                [target, new_id],
                {
                    "person_bestand": stelle["person_name"],
                    "person_lizenz": item["person_name"] or item["person_text"],
                    "grund": "mehrfach" if target in claimed else "person",
                },
            )
            continue
        link(item, target)
    # 2. Über dieselbe Person, 3. sonst neu
    for item in rest:
        oid = (item["person_oid"] or "").lower()
        candidates = [pid for pid in by_oid.get(oid, []) if pid not in claimed] if oid else []
        if candidates:
            link(item, candidates[0])
        else:
            create(item)
    # Stellen im IT-Bestand ohne Gegenstück bekommen einen leeren Lizenz-Teil
    bind.execute(
        sa.text(
            "INSERT INTO lic_positions (inventory_position_id)"
            " SELECT id FROM inventory_positions p WHERE NOT EXISTS"
            " (SELECT 1 FROM lic_positions l WHERE l.inventory_position_id = p.id)"
        )
    )
    # Dieselbe Person auf mehreren Stellen
    for oid, ids in by_oid.items():
        unique_ids = sorted(set(ids), key=lambda pid: inv[pid]["number"])
        if len(unique_ids) > 1:
            plan.review(
                "gleiche_person",
                unique_ids,
                {"person": inv[unique_ids[0]]["person_name"], "oid": oid},
            )
    # Kontingente: an die Abteilung mit dem Namen der Organisation, sonst eine neue
    quota_orgs = [
        (org_id, count)
        for org_id, count in bind.execute(
            sa.text("SELECT org_id, count(*) FROM lic_quotas GROUP BY org_id ORDER BY org_id")
        )
    ]
    for org_id, count in quota_orgs:
        name = orgs.get(org_id, "Organisation")
        dept = plan.departments.get(_normalize(name))
        created = False
        if dept is None:
            dept = bind.execute(
                sa.text("INSERT INTO inventory_departments (name) VALUES (:name) RETURNING id"),
                {"name": name[:DEPARTMENT_MAX]},
            ).scalar_one()
            plan.departments[_normalize(name)] = dept
            created = True
        bind.execute(
            sa.text("UPDATE lic_quotas SET department_id = :dept WHERE org_id = :org"),
            {"dept": dept, "org": org_id},
        )
        if created:
            plan.review("kontingente", [], {"organisation": name, "kontingente": count}, dept=dept)
    # Nummernkreis fortschreiben
    if plan.range_exists:
        bind.execute(
            sa.text("UPDATE inventory_number_ranges SET next_value = :v WHERE key = 'stelle'"),
            {"v": plan.next_value},
        )
    else:
        bind.execute(
            sa.text(
                "INSERT INTO inventory_number_ranges (key, prefix, next_value)"
                " VALUES ('stelle', '', :v)"
            ),
            {"v": plan.next_value},
        )


def upgrade() -> None:
    op.add_column(
        "inventory_positions",
        sa.Column("person_text", sa.String(200), nullable=False, server_default=""),
    )
    op.add_column(
        "inventory_positions",
        sa.Column("staff_group", sa.String(120), nullable=False, server_default=""),
    )
    op.create_table(
        "inventory_position_reviews",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("status", sa.String(10), nullable=False, server_default="offen"),
        sa.Column(
            "position_ids",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column(
            "department_id",
            sa.Integer(),
            sa.ForeignKey("inventory_departments.id", ondelete="SET NULL"),
        ),
        sa.Column("detail", postgresql.JSONB(), nullable=False, server_default="{}"),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("closed_at", sa.DateTime(timezone=True)),
        sa.Column("closed_by", sa.String(200), nullable=False, server_default=""),
        sa.Column("resolution", sa.String(300), nullable=False, server_default=""),
    )
    op.create_index(
        "ix_inventory_position_reviews_department_id",
        "inventory_position_reviews",
        ["department_id"],
    )
    op.add_column(
        "lic_quotas",
        sa.Column(
            "department_id",
            sa.Integer(),
            sa.ForeignKey(
                "inventory_departments.id",
                ondelete="RESTRICT",
                name="fk_lic_quotas_department",
            ),
        ),
    )

    # Leere Lizenz-Teile brauchen weder Organisation noch Bezeichnung (Spalten fallen gleich weg)
    op.alter_column("lic_positions", "org_id", nullable=True)
    op.alter_column("lic_positions", "title", nullable=True)
    _migrate(op.get_bind())

    # Lizenz-Teil: genau einer je Stelle
    op.drop_index("ix_lic_positions_inventory_position_id", table_name="lic_positions")
    op.drop_constraint("fk_lic_positions_inventory_position", "lic_positions", type_="foreignkey")
    op.alter_column("lic_positions", "inventory_position_id", nullable=False)
    op.create_foreign_key(
        "fk_lic_positions_inventory_position",
        "lic_positions",
        "inventory_positions",
        ["inventory_position_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.create_unique_constraint(
        "uq_lic_positions_inventory_position_id", "lic_positions", ["inventory_position_id"]
    )
    for column in (
        "org_id",
        "title",
        "staff_group",
        "cost_center",
        "department",
        "person_oid",
        "person_name",
        "person_upn",
        "person_text",
        "note",
    ):
        op.drop_column("lic_positions", column)
    # Kontingente an der Abteilung
    op.alter_column("lic_quotas", "department_id", nullable=False)
    op.create_index("ix_lic_quotas_department_id", "lic_quotas", ["department_id"])
    op.drop_column("lic_quotas", "org_id")
    op.drop_table("lic_orgs")


def downgrade() -> None:
    bind = op.get_bind()
    op.create_table(
        "lic_orgs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(120), nullable=False, unique=True),
        sa.Column("mode", sa.String(20), nullable=False, server_default="stellen"),
        sa.Column("sort", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    org_id = bind.execute(
        sa.text(
            "INSERT INTO lic_orgs (name, mode) VALUES ('Stellenplan', 'kontingente') RETURNING id"
        )
    ).scalar_one()
    op.add_column("lic_quotas", sa.Column("org_id", sa.Integer()))
    bind.execute(sa.text("UPDATE lic_quotas SET org_id = :org"), {"org": org_id})
    op.alter_column("lic_quotas", "org_id", nullable=False)
    op.create_foreign_key(None, "lic_quotas", "lic_orgs", ["org_id"], ["id"], ondelete="RESTRICT")
    op.create_index("ix_lic_quotas_org_id", "lic_quotas", ["org_id"])
    op.drop_index("ix_lic_quotas_department_id", table_name="lic_quotas")
    op.drop_constraint("fk_lic_quotas_department", "lic_quotas", type_="foreignkey")
    op.drop_column("lic_quotas", "department_id")
    op.add_column("lic_positions", sa.Column("org_id", sa.Integer()))
    op.add_column("lic_positions", sa.Column("title", sa.String(160), server_default=""))
    for column, size in (
        ("staff_group", 120),
        ("cost_center", 120),
        ("department", 120),
        ("person_name", 200),
        ("person_upn", 200),
        ("person_text", 200),
        ("note", 500),
    ):
        op.add_column(
            "lic_positions",
            sa.Column(column, sa.String(size), nullable=False, server_default=""),
        )
    op.add_column("lic_positions", sa.Column("person_oid", sa.String(36)))
    bind.execute(
        sa.text(
            "UPDATE lic_positions l SET org_id = :org, title = p.name,"
            " staff_group = p.staff_group, department = coalesce(d.name, ''),"
            " person_oid = p.person_oid, person_name = p.person_name, person_upn = p.person_upn,"
            " person_text = p.person_text, note = p.note"
            " FROM inventory_positions p LEFT JOIN inventory_departments d"
            " ON d.id = p.department_id WHERE p.id = l.inventory_position_id"
        ),
        {"org": org_id},
    )
    op.alter_column("lic_positions", "org_id", nullable=False)
    op.alter_column("lic_positions", "title", nullable=False, server_default=None)
    op.create_foreign_key(
        None, "lic_positions", "lic_orgs", ["org_id"], ["id"], ondelete="RESTRICT"
    )
    op.create_index("ix_lic_positions_org_id", "lic_positions", ["org_id"])
    op.create_index("ix_lic_positions_person_oid", "lic_positions", ["person_oid"])
    op.drop_constraint("uq_lic_positions_inventory_position_id", "lic_positions", type_="unique")
    op.drop_constraint("fk_lic_positions_inventory_position", "lic_positions", type_="foreignkey")
    op.alter_column("lic_positions", "inventory_position_id", nullable=True)
    op.create_foreign_key(
        "fk_lic_positions_inventory_position",
        "lic_positions",
        "inventory_positions",
        ["inventory_position_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_lic_positions_inventory_position_id", "lic_positions", ["inventory_position_id"]
    )
    op.drop_index(
        "ix_inventory_position_reviews_department_id", table_name="inventory_position_reviews"
    )
    op.drop_table("inventory_position_reviews")
    op.drop_column("inventory_positions", "staff_group")
    op.drop_column("inventory_positions", "person_text")
