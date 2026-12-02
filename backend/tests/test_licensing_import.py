"""Lizenzverwaltung: Excel-Import (lesen, prüfen, übernehmen)."""

import io
import zipfile
from collections.abc import Iterator
from typing import Any
from xml.sax.saxutils import escape

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_licensing import (
    BASE,
    GROUP_F3,
    GROUP_FULL,
    GROUP_LIMITED,
    HEADERS,
    PERSON,
    FakeDirectory,
    post,
)
from tests.test_licensing import db as licensing_db  # noqa: F401
from tests.test_licensing import manager as licensing_manager  # noqa: F401
from werkbank.modules.licensing.entra import Member
from werkbank.modules.licensing.importer import (
    PeopleIndex,
    map_rows,
    normalize,
    suggest_role,
    suggest_roles,
)
from werkbank.modules.licensing.models import LicOrg, LicPosition, LicPositionEvent

MAX = "66666666-0000-0000-0000-000000000001"
KIM_1 = "66666666-0000-0000-0000-000000000002"
KIM_2 = "66666666-0000-0000-0000-000000000003"
JOERG = "66666666-0000-0000-0000-000000000004"
OLD = "66666666-0000-0000-0000-000000000005"

USERS = [
    Member(PERSON, "Ina Beispiel (IT)", "ina@example.com", "Ina", "Beispiel", True),
    Member(MAX, "Max Muster", "max@example.com", "Max", "Muster", True),
    Member(KIM_1, "Kim Neu", "kim1@example.com", "Kim", "Neu", True),
    Member(KIM_2, "Kim Neu", "kim2@example.com", "Kim", "Neu", True),
    Member(JOERG, "Jörg Größe-Müller", "joerg@example.com", "Jörg", "Größe-Müller", True),
    Member(OLD, "Olga Alt", "olga@example.com", "Olga", "Alt", False),
]


def col_name(col: int) -> str:
    return chr(64 + col)


def make_workbook(sheets: list[tuple[str, list[list[Any]]]]) -> bytes:
    """Excel-Datei mit mehreren Blättern; Zeilen ab 1, leere Werte None."""
    files: dict[str, str] = {}
    sheet_tags = []
    rels = []
    for index, (name, rows) in enumerate(sheets, start=1):
        body = []
        for r, values in enumerate(rows, start=1):
            cells = []
            for c, value in enumerate(values, start=1):
                if value is None:
                    continue
                ref = f"{col_name(c)}{r}"
                if isinstance(value, (int, float)):
                    cells.append(f'<c r="{ref}"><v>{value}</v></c>')
                else:
                    cells.append(f'<c r="{ref}" t="inlineStr"><is><t>{escape(value)}</t></is></c>')
            body.append(f'<row r="{r}">{"".join(cells)}</row>')
        files[f"xl/worksheets/sheet{index}.xml"] = (
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            f"<sheetData>{''.join(body)}</sheetData></worksheet>"
        )
        sheet_tags.append(f'<sheet name="{escape(name)}" sheetId="{index}" r:id="rId{index}"/>')
        rels.append(
            f'<Relationship Id="rId{index}" Type="worksheet" Target="worksheets/sheet{index}.xml"/>'
        )
    files["xl/workbook.xml"] = (
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        f"<sheets>{''.join(sheet_tags)}</sheets></workbook>"
    )
    files["xl/_rels/workbook.xml.rels"] = (
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        f"{''.join(rels)}</Relationships>"
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, content in files.items():
            archive.writestr(name, content)
    return buffer.getvalue()


SHEET_A: list[list[Any]] = [
    ["Lizenzliste"],
    [
        "Kostenstelle",
        "Beschäftigungsgruppe/Position",
        "Abteilung",
        "Gruppe 1",
        "Gruppe 2",
        "Name",
        "Lizenz",
        "Summe KST",
    ],
    ["KST 100", "Sachbearbeitung", "Fachgruppe A", "x", None, "Beispiel, Ina", "E3 full", 3],
    ["KST 100", "Assistenz", "Fachgruppe A", None, "x", "Max Muster", "E3 limited", None],
    ["KST 100", "Leitung", "Fachgruppe A", "x", None, "Kim Neu", "E3 full", None],
    ["KST 200", "Technik", "Fachgruppe B", "x", None, "Jörg Grösse Müller", "F3", None],
    ["KST 200", "Technik", "Fachgruppe B", "x", None, "Jörg Grösse Müller", "F3", None],
    ["KST 200", "Hilfe", "Fachgruppe B", None, "x", "Ina Beispiel", "E3 full", None],
    ["KST 200", "Aushilfe", "Fachgruppe B", None, "x", "Olga Alt", None, None],
    ["KST 200", "Neu", "Fachgruppe B", None, "x", "Paula Unbekannt", None, None],
    ["KST 200", "Frei", "Fachgruppe B", None, "x", None, "E3 full", None],
    ["Summe", None, None, 3, 4, None, None, 9],
]
SHEET_B: list[list[Any]] = [["Position", "Name", "E3"], ["Werkstatt", "Max Muster", "x"]]


@pytest.fixture
def db(licensing_db: Session) -> Iterator[Session]:  # noqa: F811
    yield licensing_db


@pytest.fixture
def manager(
    licensing_manager: tuple[TestClient, FakeDirectory],  # noqa: F811
) -> tuple[TestClient, FakeDirectory]:
    client, directory = licensing_manager
    directory.users = lambda: USERS  # type: ignore[method-assign]
    return client, directory


def test_normalize_and_roles() -> None:
    assert normalize("  Jörg Größe-Müller ") == "joerg groesse mueller"
    assert normalize("José") == "jose"
    assert suggest_role("Beschäftigungsgruppe/Position", []) == "title"
    assert suggest_role("Kostenstelle", []) == "cost_center"
    assert suggest_role("Gruppe 3", []) == "group_mark"
    assert suggest_role("Summe KST", []) == "ignore"
    assert suggest_role("E3", []) == "license_mark"
    assert suggest_role("Lizenz E3/F3", []) == "license"
    # Lücke, doppelte Überschriften und zwei Spalten für die Stelle
    assert suggest_roles(
        [
            "Bezeichnung der Position",
            "Beschäftigungs-Gruppe / Position",
            "Name, Vorname",
            "Lizenz",
            "",
            "Abteilungen",
            "E3",
            "E3",
        ],
        [],
    ) == ["title", "staff_group", "name", "license", "ignore", "ignore", "ignore", "ignore"]
    assert suggest_roles(["E3", "F3", "E3"], []) == ["license_mark", "license_mark", "ignore"]
    rows = map_rows("A", ["title", "group_label"], [["Stelle", "2"]], ["Stelle", "Gruppe"])
    assert rows[0].group_label == "Gruppe 2"
    index = PeopleIndex(USERS)
    assert index.match("Beispiel, Ina").category == "eindeutig"
    assert index.match("Kim Neu").category == "mehrdeutig"
    assert index.match("Jörg Grösse Müller").category == "eindeutig"
    assert index.match("Joerg Groesse-Mueler").category == "aehnlich"
    assert index.match("Olga Alt").category == "deaktiviert"
    assert index.match("Paula Unbekannt").category == "nicht_gefunden"
    assert index.match("").category == "ohne_namen"


@pytest.mark.db
def test_import_read_check_apply(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    client, _ = manager
    full = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    limited = post(client, "/packages", {"name": "E3 limited", "group_oid": GROUP_LIMITED})
    existing_org = post(client, "/orgs", {"name": "Organisation B"})[0]
    data = make_workbook([("Organisation A", SHEET_A), ("Organisation B", SHEET_B)])

    # Nur Excel; Anfrage ohne passenden Typ wird abgelehnt
    assert (
        client.post(
            f"{BASE}/import/read", content=b"x", headers={**HEADERS, "Content-Type": "text/plain"}
        ).status_code
        == 415
    )
    bad = client.post(
        f"{BASE}/import/read",
        content=b"kein zip",
        headers={**HEADERS, "Content-Type": "application/octet-stream"},
    )
    assert bad.status_code == 422

    read = client.post(
        f"{BASE}/import/read",
        content=data,
        headers={**HEADERS, "Content-Type": "application/octet-stream"},
    )
    assert read.status_code == 200, read.text
    sheets = read.json()["sheets"]
    assert [sheet["name"] for sheet in sheets] == ["Organisation A", "Organisation B"]
    a, b = sheets
    assert [col["role"] for col in a["columns"]] == [
        "cost_center",
        "title",
        "department",
        "group_mark",
        "group_mark",
        "name",
        "license",
        "ignore",
    ]
    assert a["org_id"] is None and b["org_id"] == existing_org["id"]
    assert [col["role"] for col in b["columns"]] == ["title", "name", "license_mark"]

    def sheets_in() -> list[dict[str, Any]]:
        return [
            {
                "name": sheet["name"],
                "org_id": sheet["org_id"],
                "roles": [col["role"] for col in sheet["columns"]],
                "headers": [col["header"] for col in sheet["columns"]],
                "rows": sheet["rows"],
            }
            for sheet in sheets
        ]

    # Ohne Organisation geht es nicht: angelegt wird sie unter „Stellen“, nicht im Import
    without = client.post(f"{BASE}/import/check", json={"sheets": sheets_in()}, headers=HEADERS)
    assert without.status_code == 422
    org_a = post(client, "/orgs", {"name": "Organisation A"})
    sheets[0]["org_id"] = next(org["id"] for org in org_a if org["name"] == "Organisation A")

    checked = client.post(
        f"{BASE}/import/check", json={"sheets": sheets_in()}, headers=HEADERS
    ).json()
    # Je Organisation: E3 full eindeutig, E3 limited eindeutig, F3 gibt es nicht,
    # „E3“ passt auf zwei Pakete
    assert checked["packages"] == {
        "Organisation A": {"E3 full": full["id"], "E3 limited": limited["id"], "F3": None},
        "Organisation B": {"E3": None},
    }
    rows = {row["id"]: row for row in checked["rows"]}
    # Die Summenzeile fällt weg
    assert len(rows) == 10
    ina = rows["Organisation A:1"]
    assert ina["match"] == "eindeutig" and ina["person"]["oid"] == PERSON
    assert ina["group_label"] == "Gruppe 1" and ina["cost_center"] == "KST 100"
    assert "doppelt" in ina["flags"] and "doppelt" in rows["Organisation A:6"]["flags"]
    assert rows["Organisation A:3"]["match"] == "mehrdeutig"
    assert len(rows["Organisation A:3"]["candidates"]) == 2
    assert rows["Organisation A:4"]["match"] == "eindeutig"
    assert "gleich" in rows["Organisation A:5"]["flags"]
    assert rows["Organisation A:5"]["action"] == "weglassen"
    assert rows["Organisation A:7"]["match"] == "deaktiviert"
    assert rows["Organisation A:8"]["match"] == "nicht_gefunden"
    assert rows["Organisation A:9"]["match"] == "ohne_namen"
    assert checked["counts"]["eindeutig"] == 6

    # Lizenzwerte von Hand zuordnen
    checked = client.post(
        f"{BASE}/import/check",
        json={
            "sheets": sheets_in(),
            "packages": {"Organisation A": {"F3": None}, "Organisation B": {"E3": limited["id"]}},
        },
        headers=HEADERS,
    ).json()
    assert checked["packages"]["Organisation B"]["E3"] == limited["id"]
    rows = {row["id"]: row for row in checked["rows"]}
    assert rows["Organisation B:1"]["package_ids"] == [limited["id"]]

    # Derselbe Wert gilt nur in seiner Organisation: „E3 full“ in A umgestellt, B bleibt
    other = client.post(
        f"{BASE}/import/check",
        json={
            "sheets": sheets_in(),
            "packages": {
                "Organisation A": {"E3 full": limited["id"]},
                "Organisation B": {"E3 full": None},
            },
        },
        headers=HEADERS,
    ).json()
    other_rows = {row["id"]: row for row in other["rows"]}
    assert other_rows["Organisation A:1"]["package_ids"] == [limited["id"]]
    assert other_rows["Organisation B:1"]["package_ids"] == []
    assert "E3 full" not in other["packages"]["Organisation B"]
    bad_package = client.post(
        f"{BASE}/import/check",
        json={"sheets": sheets_in(), "packages": {"Organisation A": {"F3": 999999}}},
        headers=HEADERS,
    )
    assert bad_package.status_code == 422

    # Paket für Zeilen ohne Lizenz je Organisation: gilt nur für Zeilen ohne Lizenzwert
    with_default = sheets_in()
    with_default[0]["default_package_id"] = full["id"]
    defaulted = client.post(
        f"{BASE}/import/check",
        json={
            "sheets": with_default,
            "packages": {"Organisation A": {"F3": None}, "Organisation B": {"E3": limited["id"]}},
        },
        headers=HEADERS,
    ).json()
    by_id = {row["id"]: row for row in defaulted["rows"]}
    assert by_id["Organisation A:7"]["package_ids"] == [full["id"]]
    assert by_id["Organisation A:8"]["package_ids"] == [full["id"]]
    # „F3“ ist von Hand auf keine Lizenz gesetzt und bleibt so
    assert by_id["Organisation A:4"]["package_ids"] == []
    assert by_id["Organisation A:2"]["package_ids"] == [limited["id"]]
    with_default[0]["default_package_id"] = 999999
    assert (
        client.post(
            f"{BASE}/import/check", json={"sheets": with_default}, headers=HEADERS
        ).status_code
        == 422
    )

    def apply_row(row: dict[str, Any], **extra: Any) -> dict[str, Any]:
        person = row["person"] if row["match"] == "eindeutig" else None
        return {
            "sheet": row["sheet"],
            "action": row["action"],
            "existing_id": row["existing_id"],
            "title": row["title"],
            "staff_group": row["staff_group"],
            "cost_center": row["cost_center"],
            "department": row["department"],
            "group_label": row["group_label"],
            "person": {"oid": person["oid"], "name": person["name"], "upn": person["upn"]}
            if person
            else None,
            "person_text": "" if person else row["name"],
            "package_ids": row["package_ids"],
            **extra,
        }

    body = {
        "sheets": [
            {"name": "Organisation A", "org_id": sheets[0]["org_id"]},
            {"name": "Organisation B", "org_id": existing_org["id"]},
        ],
        # Max steht auch auf Blatt B: vorgeschlagen ist „weglassen“, hier von Hand „anlegen“
        "rows": [
            apply_row(row, action="anlegen") if row["id"] == "Organisation B:1" else apply_row(row)
            for row in checked["rows"]
        ],
    }
    by_row = {row["id"]: row for row in checked["rows"]}
    # Gleiche Zeile und dieselbe Person noch einmal: nicht doppelt anlegen
    assert by_row["Organisation A:5"]["action"] == "weglassen"
    assert by_row["Organisation A:6"]["action"] == "weglassen"
    assert by_row["Organisation B:1"]["action"] == "weglassen"
    applied = client.post(f"{BASE}/import/apply", json=body, headers=HEADERS)
    assert applied.status_code == 200, applied.text
    assert applied.json() == {"created": 8, "updated": 0, "skipped": 2}
    kim = db.scalar(select(LicPosition).where(LicPosition.title == "Leitung"))
    assert kim is not None and kim.person_oid is None and kim.person_text == "Kim Neu"
    assert db.scalar(
        select(LicPositionEvent.imported).where(LicPositionEvent.position_id == kim.id)
    )

    # Erneut einlesen: alles schon da, „nur Neues“ lässt es weg; „aktualisieren“ nennt Änderungen
    sheets[0]["rows"][1][2] = "Fachgruppe C"
    sheets[0]["org_id"] = db.scalar(select(LicOrg.id).where(LicOrg.name == "Organisation A"))
    again = client.post(
        f"{BASE}/import/check", json={"sheets": sheets_in(), "mode": "neu"}, headers=HEADERS
    ).json()
    actions = {row["id"]: row["action"] for row in again["rows"]}
    assert actions["Organisation A:1"] == "weglassen"
    # Assistenz in neuer Abteilung: über die Person (Max) gefunden, als Änderung
    update = client.post(
        f"{BASE}/import/check",
        json={
            "sheets": sheets_in(),
            "mode": "aktualisieren",
            "packages": {"Organisation B": {"E3": limited["id"]}},
        },
        headers=HEADERS,
    ).json()
    assistenz = next(row for row in update["rows"] if row["id"] == "Organisation A:2")
    assert assistenz["action"] == "aktualisieren"
    assert assistenz["changes"] == ["Abteilung: Fachgruppe A → Fachgruppe C"]
    result = client.post(
        f"{BASE}/import/apply",
        json={
            "sheets": [{"name": "Organisation A", "org_id": sheets[0]["org_id"]}],
            "rows": [apply_row(assistenz)],
        },
        headers=HEADERS,
    ).json()
    assert result["updated"] == 1
    assert (
        db.scalar(select(LicPosition.department).where(LicPosition.id == assistenz["existing_id"]))
        == "Fachgruppe C"
    )
    # Max steht in Organisation B schon auf einer Stelle
    assert "schon_auf_stelle" in assistenz["flags"]


@pytest.mark.db
def test_import_rights(db: Session) -> None:
    from tests.test_m365_api import client_for

    other = client_for(["Tenant.Reader"], "lz-fremd")
    assert (
        other.post(
            f"{BASE}/import/read",
            content=b"x",
            headers={**HEADERS, "Content-Type": "application/octet-stream"},
        ).status_code
        == 403
    )
    assert other.post(f"{BASE}/import/apply", json={}, headers=HEADERS).status_code == 403


@pytest.mark.db
def test_update_import_never_doubles_or_overwrites_people(
    db: Session, manager: tuple[TestClient, FakeDirectory]
) -> None:
    """Gleicher Platz, verschiedene Personen: jede Stelle passt zu höchstens einer Zeile."""
    client, _ = manager
    org = LicOrg(name="Organisation C", mode="stellen")
    db.add(org)
    db.flush()
    max_oid = MAX
    held = LicPosition(org_id=org.id, title="Verwaltung", person_oid=max_oid, person_name="Max")
    free = LicPosition(org_id=org.id, title="Verwaltung", person_text="Olga Alt")
    db.add_all([held, free])
    db.commit()
    sheets = [
        {
            "name": "Organisation C",
            "org_id": org.id,
            "roles": ["title", "name"],
            "headers": ["Stelle", "Name"],
            "rows": [
                ["Verwaltung", "Ina Beispiel"],
                ["Verwaltung", "Olga Alt"],
                ["Verwaltung", "Max Muster"],
                ["Verwaltung", "Kim Neu"],
            ],
        }
    ]
    checked = client.post(
        f"{BASE}/import/check",
        json={"sheets": sheets, "mode": "aktualisieren", "persons": {"Organisation C:4": max_oid}},
        headers=HEADERS,
    )
    assert checked.status_code == 200, checked.text
    rows = {row["id"]: row for row in checked.json()["rows"]}
    # Ina bekommt nicht Max' Stelle, sondern eine neue
    assert rows["Organisation C:1"]["existing_id"] is None
    assert rows["Organisation C:1"]["action"] == "anlegen"
    # Olga findet ihre Stelle mit dem Namen als Text
    assert rows["Organisation C:2"]["existing_id"] == free.id
    # Max bleibt auf seiner Stelle
    assert rows["Organisation C:3"]["existing_id"] == held.id
    # Kim ist von Hand Max zugeordnet: der sitzt schon, also weglassen
    assert rows["Organisation C:4"]["person"]["oid"] == max_oid
    assert rows["Organisation C:4"]["action"] == "weglassen"
    assert "doppelt" in rows["Organisation C:4"]["flags"]
    bad = client.post(
        f"{BASE}/import/check",
        json={"sheets": sheets, "persons": {"Organisation C:4": "0" * 36}},
        headers=HEADERS,
    )
    assert bad.status_code == 422


@pytest.mark.db
def test_several_licenses_in_one_cell(
    db: Session, manager: tuple[TestClient, FakeDirectory]
) -> None:
    """„E3 full + Zusatz A“ in einer Zelle: zwei Pakete; zwei Basispakete: nur das erste."""
    client, _ = manager
    full = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    limited = post(client, "/packages", {"name": "E3 limited", "group_oid": GROUP_LIMITED})
    extra = post(client, "/packages", {"name": "Zusatz A", "group_oid": GROUP_F3, "kind": "zusatz"})
    org = LicOrg(name="Organisation D", mode="stellen")
    db.add(org)
    db.commit()
    sheets = [
        {
            "name": "Organisation D",
            "org_id": org.id,
            "roles": ["title", "name", "license"],
            "headers": ["Stelle", "Name", "Lizenz"],
            "rows": [
                ["Verwaltung", "Ina Beispiel", "E3 full + Zusatz A"],
                ["Technik", "Max Muster", "E3 full, E3 limited"],
            ],
        }
    ]
    checked = client.post(f"{BASE}/import/check", json={"sheets": sheets}, headers=HEADERS)
    assert checked.status_code == 200, checked.text
    body = checked.json()
    assert body["packages"]["Organisation D"] == {
        "E3 full": full["id"],
        "Zusatz A": extra["id"],
        "E3 limited": limited["id"],
    }
    rows = {row["id"]: row for row in body["rows"]}
    assert rows["Organisation D:1"]["package_ids"] == sorted([full["id"], extra["id"]])
    assert rows["Organisation D:1"]["license"] == "E3 full, Zusatz A"
    assert rows["Organisation D:2"]["package_ids"] == [full["id"]]
    assert "mehrere_basis" in rows["Organisation D:2"]["flags"]

    applied = client.post(
        f"{BASE}/import/apply",
        json={
            "sheets": [{"name": "Organisation D", "org_id": org.id}],
            "rows": [
                {
                    "sheet": "Organisation D",
                    "action": "anlegen",
                    "title": "Verwaltung",
                    "person_text": "Ina Beispiel",
                    "package_ids": rows["Organisation D:1"]["package_ids"],
                }
            ],
        },
        headers=HEADERS,
    )
    assert applied.status_code == 200, applied.text
    position = db.scalar(select(LicPosition).where(LicPosition.title == "Verwaltung"))
    assert position is not None
    assert position.package_ids == sorted([full["id"], extra["id"]])
    two_basis = client.post(
        f"{BASE}/import/apply",
        json={
            "sheets": [{"name": "Organisation D", "org_id": org.id}],
            "rows": [
                {
                    "sheet": "Organisation D",
                    "action": "anlegen",
                    "title": "Technik",
                    "package_ids": [full["id"], limited["id"]],
                }
            ],
        },
        headers=HEADERS,
    )
    assert two_basis.status_code == 422
