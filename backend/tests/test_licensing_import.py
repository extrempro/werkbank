"""Lizenzverwaltung: Namen der Personalliste abgleichen, Vorgänge aus früheren Abgleichen."""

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
    HEADERS,
    PERSON,
    FakeDirectory,
)
from tests.test_licensing import db as licensing_db  # noqa: F401
from tests.test_licensing import manager as licensing_manager  # noqa: F401
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.licensing.entra import Member
from werkbank.modules.licensing.importer import (
    PeopleIndex,
    map_rows,
    name_key,
    normalize,
    suggest_roles,
)
from werkbank.modules.licensing.models import LicCase, LicPosition

MAX = "66666666-0000-0000-0000-000000000001"
KIM_1 = "66666666-0000-0000-0000-000000000002"
KIM_2 = "66666666-0000-0000-0000-000000000003"
JOERG = "66666666-0000-0000-0000-000000000004"
OLD = "66666666-0000-0000-0000-000000000005"
VON = "66666666-0000-0000-0000-000000000006"
ANNA = "66666666-0000-0000-0000-000000000007"
SANDRA = "66666666-0000-0000-0000-000000000008"
ALEX = "66666666-0000-0000-0000-000000000009"
LENA = "66666666-0000-0000-0000-000000000010"
TOM = "66666666-0000-0000-0000-000000000011"

USERS = [
    Member(PERSON, "Ina Beispiel (IT)", "ina@example.com", "Ina", "Beispiel", True),
    Member(MAX, "Max Muster", "max@example.com", "Max", "Muster", True),
    Member(KIM_1, "Kim Neu", "kim1@example.com", "Kim", "Neu", True),
    Member(KIM_2, "Kim Neu", "kim2@example.com", "Kim", "Neu", True),
    Member(JOERG, "Jörg Größe-Müller", "joerg@example.com", "Jörg", "Größe-Müller", True),
    Member(OLD, "Olga Alt", "olga@example.com", "Olga", "Alt", False),
    Member(VON, "Vera von Beispiel", "vera@example.com", "Vera", "von Beispiel", True),
    Member(ANNA, "Anna Probe", "anna@example.com", "Anna", "Probe", True),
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


HEADER = ["Bezeichnung d.KST", "Vorname", "Vorsatzwort", "Nachname", "Beschäftigungs-Gruppe"]
LIST: list[list[Any]] = [
    HEADER,
    ["Verwaltung", "Ina", None, "Beispiel", "Sachbearbeitung"],
    ["Verwaltung", "Max", None, "Muster", "Assistenz"],
    ["Technik", "Kim", None, "Neu", "Technik"],
    ["Technik", "Vera", "von", "Beispiel", None],
    ["Technik", "Anna Maria", None, "Probe", "Technik"],
    ["Technik", "Paula", None, "Unbekannt", "Aushilfe"],
    ["Technik", None, None, None, "Werkstatt"],
    ["Technik", "Ina", None, "Beispiel", "Doppelt"],
    [None, None, None, None, None],
]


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


def test_roles_and_rows() -> None:
    assert normalize(" Jörg  Größe-Müller ") == "joerg groesse mueller"
    assert suggest_roles([*HEADER, "Summe", "Nachname"]) == [
        "cost_center",
        "given_name",
        "name_prefix",
        "surname",
        "staff_group",
        "ignore",
        "ignore",
    ]
    rows = map_rows(
        "A",
        suggest_roles(HEADER),
        [[cell or "" for cell in row] for row in LIST[1:]],
    )
    # Leere Zeile fällt weg, unbesetzte Stelle bleibt
    assert len(rows) == 8
    assert rows[3].name == "Vera von Beispiel"
    assert rows[6].name == "" and rows[6].staff_group == "Werkstatt"


def test_match_by_given_and_surname() -> None:
    index = PeopleIndex(USERS)
    assert index.match("Max", "Muster").person.oid == MAX  # type: ignore[union-attr]
    # Umlaute und Bindestrich wie in der Liste geschrieben
    assert index.match("Joerg", "Groesse Mueller").category == "eindeutig"
    # Vorsatzwort: in Entra Teil des Nachnamens, in der Liste eigenes Feld (und umgekehrt)
    assert index.match("Vera", "Beispiel", "von").person.oid == VON  # type: ignore[union-attr]
    assert index.match("Vera", "von Beispiel").category == "eindeutig"
    assert index.match("Kim", "Neu").category == "mehrdeutig"
    assert index.match("Olga", "Alt").category == "deaktiviert"
    # Zwei Vornamen in der Liste, einer in Entra: nur ähnlich, nicht eindeutig
    similar = index.match("Anna Maria", "Probe")
    assert similar.category == "aehnlich" and similar.candidates[0].oid == ANNA
    # Tippfehler im Nachnamen
    assert index.match("Max", "Mustr").category == "aehnlich"
    assert index.match("Paula", "Unbekannt").category == "nicht_gefunden"
    assert index.match("", "").category == "ohne_namen"
    # Vor- und Nachname vertauscht: nur ein Vorschlag mit Grund, nie eindeutig
    swapped = index.match("Muster", "Max")
    assert swapped.category == "aehnlich"
    assert swapped.candidates[0].oid == MAX
    assert swapped.candidates[0].reason == "Vor- und Nachname vertauscht"


def test_match_more_features() -> None:
    """Mail, Anmeldename, Doppelname, Kurzform, Anzeigename: nur Vorschläge mit Grund."""
    people = [
        Member(SANDRA, "Sandra K.", "s.koch@example.com", "", "", True, "sandra.koch@example.com"),
        Member(ALEX, "Alexander Ost", "alex.ost@example.com", "Alexander", "Ost", True),
        Member(LENA, "Lena Berg", "lena@example.com", "Lena", "Berg-Tal", True),
        Member(TOM, "Tom Wiese (Technik)", "t42@example.com", "", "", True),
    ]
    index = PeopleIndex(people)

    def first(given: str, surname: str) -> tuple[str, str, str]:
        found = index.match(given, surname)
        assert found.candidates, (given, surname, found.category)
        return found.category, found.candidates[0].oid, found.candidates[0].reason

    # Vorname und Nachname fehlen in Entra: über die Mailadresse bzw. den Anmeldenamen
    assert first("Sandra", "Koch") == ("aehnlich", SANDRA, "über die Mailadresse")
    assert first("Steffi", "Koch") == ("aehnlich", SANDRA, "über den Anmeldenamen")
    # Kurzform des Vornamens
    assert first("Alex", "Ost") == ("aehnlich", ALEX, "Kurzform des Vornamens")
    # Doppelname in Entra, einfacher Name in der Liste (und umgekehrt)
    assert first("Lena", "Berg") == ("aehnlich", LENA, "Doppelname")
    assert first("Lena", "Tal") == ("aehnlich", LENA, "Doppelname")
    # Nur der Anzeigename passt
    assert first("Tom", "Wiese") == ("aehnlich", TOM, "über den Anzeigenamen")
    # Kurze Teile vor dem @ zählen nicht (Zufallstreffer)
    assert index.match("T", "W").category == "nicht_gefunden"


def test_match_remembered_link() -> None:
    """Eine gemerkte Zuordnung macht den Namen eindeutig, auch ohne gleichen Namen in Entra."""
    links = {name_key("Anna Maria Probe"): ANNA.upper(), name_key("Olga Altmann"): OLD}
    index = PeopleIndex(USERS, links)
    found = index.match("Anna-Maria", "Probe")
    assert found.category == "eindeutig"
    assert found.person is not None and found.person.oid == ANNA
    assert found.person.reason == "gemerkte Zuordnung"
    # Konto deaktiviert bleibt deaktiviert
    assert index.match("Olga", "Altmann").category == "deaktiviert"
    # Person nicht mehr in Entra: Zuordnung zählt nicht
    gone = PeopleIndex([u for u in USERS if u.oid != ANNA], links)
    assert gone.match("Anna Maria", "Probe").category == "nicht_gefunden"


@pytest.mark.db
def test_cases_rights(db: Session) -> None:
    from tests.test_m365_api import client_for

    for roles in (["Tenant.Reader"], ["Lizenzen.Leser"]):
        other = client_for(roles, "lz-fremd")
        assert other.get(f"{BASE}/cases").status_code == 403
        assert other.post(f"{BASE}/cases/1/lassen", headers=HEADERS).status_code == 403
    # Der frühere Abgleich der Lizenzverwaltung ist weg (es gibt nur noch den gemeinsamen)
    manager = client_for(["Lizenzen.Verwaltung"], "lz-verwalter")
    assert manager.post(f"{BASE}/import/apply", json={}, headers=HEADERS).status_code in (404, 405)


def _case(db: Session, kind: str, detail: dict[str, Any]) -> tuple[LicPosition, LicCase]:
    stelle = InventoryPosition(number="LZ-C1", name="Sachbearbeitung", person_text="Ina Beispiel")
    db.add(stelle)
    db.flush()
    position = db.scalar(select(LicPosition).where(LicPosition.inventory_position_id == stelle.id))
    assert position is not None
    case = LicCase(position_id=position.id, kind=kind, detail=detail)
    db.add(case)
    db.commit()
    return position, case


@pytest.mark.db
def test_keep_case_with_reason(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    client, _ = manager
    _, case = _case(db, "nicht_in_liste", {"name": "Ina Beispiel"})
    listing = client.get(f"{BASE}/cases").json()["cases"]
    assert listing[0]["number"] == "LZ-C1" and listing[0]["title"] == "Sachbearbeitung"
    too_long = client.post(
        f"{BASE}/cases/{case.id}/lassen", json={"reason": "x" * 301}, headers=HEADERS
    )
    assert too_long.status_code == 422
    kept = client.post(
        f"{BASE}/cases/{case.id}/lassen", json={"reason": "Elternzeit"}, headers=HEADERS
    )
    assert kept.status_code == 200
    assert kept.json()["resolution"] == "So gelassen: Elternzeit"
    # Schon entschieden
    again = client.post(f"{BASE}/cases/{case.id}/lassen", json={"reason": "x"}, headers=HEADERS)
    assert again.status_code == 409
    assert client.post(f"{BASE}/cases/999999/lassen", headers=HEADERS).status_code == 404


@pytest.mark.db
def test_remembered_link_from_case(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    """Person im Vorgang gewählt → Zuordnung gemerkt (gilt für den gemeinsamen Abgleich)."""
    client, _ = manager
    position, case = _case(
        db,
        "person",
        {
            "name": "Anna Maria Probe",
            "match": "aehnlich",
            "candidates": [
                {"oid": ANNA, "name": "Anna Probe", "upn": "anna@example.com", "reason": "x"}
            ],
        },
    )
    linked = client.post(
        f"{BASE}/cases/{case.id}/person",
        json={"oid": ANNA, "name": "Anna Probe", "upn": "anna@example.com"},
        headers=HEADERS,
    )
    assert linked.status_code == 200, linked.text
    db.expire_all()
    stelle = db.get(InventoryPosition, position.inventory_position_id)
    assert stelle is not None and stelle.person_oid == ANNA and stelle.person_text == ""
    links = client.get(f"{BASE}/name-links").json()
    assert [(item["list_name"], item["person_oid"]) for item in links] == [
        ("Anna Maria Probe", ANNA)
    ]
    # Löschen
    gone = client.delete(f"{BASE}/name-links/{links[0]['id']}", headers=HEADERS)
    assert gone.status_code == 200 and gone.json() == {"deleted": True}
    assert client.delete(f"{BASE}/name-links/{links[0]['id']}", headers=HEADERS).status_code == 404
    assert client.get(f"{BASE}/name-links").json() == []


@pytest.mark.db
def test_name_links_rights(db: Session) -> None:
    from tests.test_m365_api import client_for

    reader = client_for(["Lizenzen.Leser"], "lz-leser")
    assert reader.get(f"{BASE}/name-links").status_code == 403
    assert reader.delete(f"{BASE}/name-links/1", headers=HEADERS).status_code == 403
