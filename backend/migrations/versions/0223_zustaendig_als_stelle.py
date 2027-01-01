"""Zuständig als Stelle: Konten ohne Stelle und M365-Einstellungen

Zuständig ist auch hier künftig eine Stelle; die Person kommt beim Lesen aus dem Stellenplan. Neue
Spalten ``lic_accounts.responsible_position_id`` und ``cfg_setting_meta.owner_position_id``.

Umzug: Steht die eingetragene Person (Konto: Objekt-ID, Einstellung: genau gleicher Name) auf genau
einer Stelle, wird sie zu dieser Stelle. Bei Einstellungen darf der Name außerdem nur zu höchstens
einem Konto gehören. Alles andere bleibt, wie es war, bis jemand eine Stelle wählt. Jede Umstellung
steht im Verlauf des Kontos bzw. der Einstellung, mit dem bisherigen Eintrag.

Rückweg: Stellen werden wieder zur Person der Stelle; ohne Person bleibt bei Einstellungen die
Nummer und Bezeichnung als Text, bei Konten nichts. Hat die Person kein Konto, bleibt ihr Name.

Revision ID: 0223
Revises: 0222
"""

import sqlalchemy as sa
from alembic import op

revision = "0223"
down_revision = "0222"
branch_labels = None
depends_on = None

COLUMNS = (
    ("lic_accounts", "responsible_position_id"),
    ("cfg_setting_meta", "owner_position_id"),
)


def upgrade() -> None:
    for table, column in COLUMNS:
        op.add_column(table, sa.Column(column, sa.Integer(), nullable=True))
        op.create_foreign_key(
            op.f(f"fk_{table}_{column}_inventory_positions"),
            table,
            "inventory_positions",
            [column],
            ["id"],
            ondelete="RESTRICT",
        )
        op.create_index(op.f(f"ix_{table}_{column}"), table, [column])
    op.execute(
        "UPDATE lic_accounts a SET responsible_position_id = p.id FROM ("
        "SELECT lower(person_oid) AS oid, min(id) AS id FROM inventory_positions "
        "WHERE person_oid <> '' GROUP BY lower(person_oid) HAVING count(*) = 1) p "
        "WHERE lower(a.responsible_oid) = p.oid"
    )
    # Nur der Name steht da: Er muss auf genau einer Stelle vorkommen, mit oder ohne Konto, und
    # darf nicht zu mehreren Konten gehören
    op.execute(
        "UPDATE cfg_setting_meta m SET owner_position_id = p.id "
        "FROM (SELECT lower(name) AS name, min(id) AS id FROM (SELECT id, "
        "trim(coalesce(nullif(person_name, ''), person_text)) AS name FROM inventory_positions) s "
        "WHERE name <> '' GROUP BY lower(name) HAVING count(*) = 1) p "
        "WHERE lower(trim(m.owner)) = p.name AND (SELECT count(*) FROM lic_accounts a "
        "WHERE lower(trim(a.name)) = p.name) <= 1"
    )
    # Den bisherigen Eintrag im Verlauf festhalten, dann leeren
    op.execute(
        "INSERT INTO lic_account_events (account_id, user_name, text) SELECT a.id, 'Werkbank', "
        "left('Zuständig ' || p.number || ' ' || p.name, 180) || ' (vorher ' || "
        "left(a.responsible_name, 100) || ')' FROM lic_accounts a "
        "JOIN inventory_positions p ON p.id = a.responsible_position_id"
    )
    op.execute(
        "INSERT INTO cfg_setting_meta_history (setting_id, field, old_value, new_value) "
        "SELECT m.setting_id, 'verantwortlich', to_jsonb(m.owner), "
        "to_jsonb(p.number || ' ' || p.name) FROM cfg_setting_meta m "
        "JOIN inventory_positions p ON p.id = m.owner_position_id"
    )
    op.execute(
        "UPDATE lic_accounts SET responsible_oid = NULL, responsible_name = '' "
        "WHERE responsible_position_id IS NOT NULL"
    )
    op.execute("UPDATE cfg_setting_meta SET owner = NULL WHERE owner_position_id IS NOT NULL")
    op.create_check_constraint(
        op.f("ck_lic_accounts_zustaendig"),
        "lic_accounts",
        "responsible_position_id IS NULL OR responsible_oid IS NULL",
    )
    op.create_check_constraint(
        op.f("ck_cfg_setting_meta_verantwortlich"),
        "cfg_setting_meta",
        "owner_position_id IS NULL OR owner IS NULL",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_lic_accounts_zustaendig"), "lic_accounts", type_="check")
    op.drop_constraint(
        op.f("ck_cfg_setting_meta_verantwortlich"), "cfg_setting_meta", type_="check"
    )
    op.execute(
        "UPDATE lic_accounts a SET responsible_oid = nullif(lower(p.person_oid), ''), "
        "responsible_name = left(coalesce(nullif(p.person_name, ''), p.person_text), 200) "
        "FROM inventory_positions p WHERE p.id = a.responsible_position_id"
    )
    op.execute(
        "UPDATE cfg_setting_meta m SET owner = left(coalesce(nullif(p.person_name, ''), "
        "nullif(p.person_text, ''), p.number || ' ' || p.name), 256) "
        "FROM inventory_positions p WHERE p.id = m.owner_position_id"
    )
    for table, column in reversed(COLUMNS):
        op.drop_index(op.f(f"ix_{table}_{column}"), table_name=table)
        op.drop_constraint(
            op.f(f"fk_{table}_{column}_inventory_positions"), table, type_="foreignkey"
        )
        op.drop_column(table, column)
