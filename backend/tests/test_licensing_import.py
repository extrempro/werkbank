"""Lizenzverwaltung: Excel-Import (lesen, prüfen, übernehmen)."""

import io
import zipfile
from collections.abc import Iterator
from typing import Any
from xml.sax.saxutils import escape

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from tests.test_licensing import (
    BASE,
    GROUP_FULL,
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
    name_key,
    normalize,
    suggest_roles,
)
from werkbank.modules.licensing.models import LicCase, LicPosition, LicPositionEvent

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


def _read(client: TestClient, data: bytes) -> list[dict[str, Any]]:
    response = client.post(
        f"{BASE}/import/read",
        content=data,
        headers={**HEADERS, "Content-Type": "application/octet-stream"},
    )
    assert response.status_code == 200, response.text
    return list(response.json()["sheets"])


def _body(sheet: dict[str, Any], org_id: int, package_id: int | None) -> dict[str, Any]:
    return {
        "sheets": [
            {
                "name": sheet["name"],
                "org_id": org_id,
                "default_package_id": package_id,
                "roles": [col["role"] for col in sheet["columns"]],
                "headers": [col["header"] for col in sheet["columns"]],
                "rows": sheet["rows"],
            }
        ]
    }


@pytest.mark.db
def test_reconcile_preview_apply_and_cases(
    manager: tuple[TestClient, FakeDirectory], db: Session
) -> None:
    client, _ = manager
    full = post(client, "/packages", {"name": "E3 full", "group_oid": GROUP_FULL})
    org = post(client, "/orgs", {"name": "Organisation A"})[0]
    other = next(
        item
        for item in post(client, "/orgs", {"name": "Organisation B"})
        if item["name"] == "Organisation B"
    )
    base = {"org_id": org["id"]}
    # Max hat schon eine Stelle (andere Kostenstelle), Olga steht nicht mehr in der Liste,
    # eine freie Werkstatt-Stelle, ein Name als Text aus einem früheren Import
    max_pos = post(
        client,
        "/positions",
        {**base, "title": "Alt", "cost_center": "Alt", "person": {"oid": MAX, "name": "Max"}},
    )
    olga = post(
        client, "/positions", {**base, "title": "Hilfe", "person": {"oid": OLD, "name": "Olga"}}
    )
    werkstatt = post(client, "/positions", {**base, "title": "Werkstatt", "cost_center": "Technik"})
    paula = post(
        client, "/positions", {**base, "title": "Aushilfe", "person_text": "Paula Unbekannt"}
    )
    post(client, "/positions", {**base, "title": "Leer"})
    # Jörg steht in einer anderen Organisation
    post(
        client,
        "/positions",
        {"org_id": other["id"], "title": "X", "person": {"oid": JOERG, "name": "Jörg"}},
    )
    rows = [*LIST[:9], ["Technik", "Jörg", None, "Größe-Müller", "Technik"]]
    sheet = _read(client, make_workbook([("Personalliste", rows)]))[0]
    body = _body(sheet, org["id"], full["id"])

    preview = client.post(f"{BASE}/import/preview", json=body, headers=HEADERS)
    assert preview.status_code == 200, preview.text
    data = preview.json()
    by_name: dict[str, dict[str, Any]] = {}
    for row in data["rows"]:
        by_name.setdefault(row["name"] or row["staff_group"], row)
    assert by_name["Ina Beispiel"]["action"] == "anlegen" and by_name["Ina Beispiel"]["cases"] == []
    assert by_name["Max Muster"]["action"] == "aktualisieren"
    assert by_name["Max Muster"]["existing_id"] == max_pos["id"]
    assert by_name["Kim Neu"]["cases"] == ["person"]
    vera = by_name["Vera von Beispiel"]
    assert vera["title"] == "Technik" and vera["title_open"] and vera["cases"] == ["bezeichnung"]
    assert by_name["Anna Maria Probe"]["match"] == "aehnlich"
    assert by_name["Paula Unbekannt"]["existing_id"] == paula["id"]
    assert by_name["Paula Unbekannt"]["cases"] == ["person"]
    assert by_name["Werkstatt"]["existing_id"] == werkstatt["id"]
    # Freie Stelle: nur die Beschäftigungsgruppe kommt dazu
    assert by_name["Werkstatt"]["changes"] == ["Beschäftigungsgruppe: - → Werkstatt"]
    assert by_name["Jörg Größe-Müller"]["action"] == "weglassen"
    assert "Organisation B" in by_name["Jörg Größe-Müller"]["note"]
    doubled = [row for row in data["rows"] if row["name"] == "Ina Beispiel"]
    assert [row["action"] for row in doubled] == ["anlegen", "weglassen"]
    assert [item["position_id"] for item in data["missing"]] == [olga["id"]]
    assert data["untouched_free"] == 1
    assert data["counts"]["vorgang_nicht_in_liste"] == 1
    # Vorschau ändert nichts
    assert db.scalar(select(LicCase.id)) is None

    done = client.post(f"{BASE}/import/apply", json=body, headers=HEADERS)
    assert done.status_code == 200, done.text
    result = done.json()
    assert result["created"] == 4  # Ina, Kim, Vera, Anna
    assert result["updated"] == 3 and result["unchanged"] == 0 and result["skipped"] == 2
    # Kim, Vera (Bezeichnung), Anna, Paula (Person), Olga (nicht in der Liste)
    assert result["cases_new"] == 5
    db.expire_all()
    ina = db.scalar(select(LicPosition).where(LicPosition.person_oid == PERSON))
    assert ina is not None and ina.title == "Sachbearbeitung" and ina.package_ids == [full["id"]]
    updated = db.get(LicPosition, max_pos["id"])
    assert updated is not None and (updated.cost_center, updated.title) == (
        "Verwaltung",
        "Assistenz",
    )
    # Pakete bestehender Stellen bleiben
    assert updated.package_ids == []
    events = db.scalars(
        select(LicPositionEvent.text).where(LicPositionEvent.position_id == max_pos["id"])
    ).all()
    assert any("Personalliste aktualisiert" in text for text in events)

    # Noch einmal: keine doppelten Vorgänge, nichts neu angelegt
    again = client.post(f"{BASE}/import/apply", json=body, headers=HEADERS).json()
    assert again["created"] == 0 and again["cases_new"] == 0
    assert db.scalar(select(func.count()).select_from(LicCase)) == 5

    listed = client.get(f"{BASE}/cases").json()
    assert listed["open_counts"] == {"person": 3, "bezeichnung": 1, "nicht_in_liste": 1}
    cases = {
        (case["kind"], case["list_name"] or case["person_name"]): case for case in listed["cases"]
    }
    kim = cases[("person", "Kim Neu")]
    assert {item["oid"] for item in kim["candidates"]} == {KIM_1, KIM_2}
    assert kim["person_text"] == "Kim Neu"

    # Person verknüpfen; schon auf einer anderen Stelle → 409
    taken = client.post(
        f"{BASE}/cases/{kim['id']}/person", json={"oid": MAX, "name": "Max"}, headers=HEADERS
    )
    assert taken.status_code == 409
    linked = client.post(
        f"{BASE}/cases/{kim['id']}/person",
        json={"oid": KIM_2, "name": "Kim Neu", "upn": "kim2@example.com"},
        headers=HEADERS,
    )
    assert linked.status_code == 200 and linked.json()["status"] == "erledigt"
    # Falsche Entscheidung für die Art und erledigte Vorgänge
    assert client.post(f"{BASE}/cases/{kim['id']}/ohne-konto", headers=HEADERS).status_code == 409
    vera_case = cases[("bezeichnung", "Vera von Beispiel")]
    assert client.post(f"{BASE}/cases/{vera_case['id']}/lassen", headers=HEADERS).status_code == 422
    titled = client.post(
        f"{BASE}/cases/{vera_case['id']}/bezeichnung",
        json={"title": "Referentin"},
        headers=HEADERS,
    )
    assert titled.json()["resolution"] == "Bezeichnung von Hand eingetragen"

    # Mehrfach: „Person austragen“ trifft nur „nicht in der Liste“
    ids = [case["id"] for case in client.get(f"{BASE}/cases").json()["cases"]]
    preview_bulk = client.post(
        f"{BASE}/cases/bulk/preview", json={"ids": ids, "action": "austragen"}, headers=HEADERS
    ).json()
    assert preview_bulk["affected"] == 1
    assert any(group["kind"] == "nicht_moeglich" for group in preview_bulk["groups"])
    applied = client.post(
        f"{BASE}/cases/bulk/apply", json={"ids": ids, "action": "austragen"}, headers=HEADERS
    ).json()
    assert applied["affected"] == 1
    db.expire_all()
    freed = db.get(LicPosition, olga["id"])
    assert freed is not None and freed.person_oid is None

    # Stelle von Hand verknüpft: Vorgang schließt sich beim nächsten Abruf selbst
    anna_case = next(
        case
        for case in client.get(f"{BASE}/cases").json()["cases"]
        if case["list_name"] == "Anna Maria Probe"
    )
    position = db.get(LicPosition, anna_case["position_id"])
    assert position is not None
    position.person_oid = ANNA
    db.commit()
    remaining = client.get(f"{BASE}/cases").json()
    assert remaining["open_counts"] == {"person": 1}
    closed = client.get(f"{BASE}/cases", params={"status": "erledigt"}).json()["cases"]
    assert any(case["resolution"] == "Person verknüpft" for case in closed)

    # „Ohne Konto lassen“ gilt auch beim nächsten Abgleich
    paula_case = next(
        case
        for case in client.get(f"{BASE}/cases").json()["cases"]
        if case["list_name"] == "Paula Unbekannt"
    )
    assert (
        client.post(f"{BASE}/cases/{paula_case['id']}/ohne-konto", headers=HEADERS).status_code
        == 200
    )
    third = client.post(f"{BASE}/import/apply", json=body, headers=HEADERS).json()
    assert third["cases_new"] == 0
    assert client.get(f"{BASE}/cases").json()["open_counts"] == {}

    export = client.post(f"{BASE}/cases/export", json={"status": "alle"}, headers=HEADERS)
    assert export.status_code == 200
    assert export.headers["content-type"].startswith("application/vnd.openxmlformats")


@pytest.mark.db
def test_reconcile_needs_entra_and_one_org_per_sheet(
    manager: tuple[TestClient, FakeDirectory], db: Session
) -> None:
    client, directory = manager
    org = post(client, "/orgs", {"name": "Organisation A"})[0]
    sheet = _read(client, make_workbook([("Liste", LIST)]))[0]
    body = _body(sheet, org["id"], None)
    twice = {"sheets": body["sheets"] * 2}
    assert client.post(f"{BASE}/import/preview", json=twice, headers=HEADERS).status_code == 422

    def broken() -> list[Member]:
        from werkbank.modules.licensing.entra import DirectoryError

        raise DirectoryError("nicht eingerichtet")

    directory.users = broken  # type: ignore[method-assign]
    preview = client.post(f"{BASE}/import/preview", json=body, headers=HEADERS).json()
    assert "nicht eingerichtet" in preview["people_error"]
    assert client.post(f"{BASE}/import/apply", json=body, headers=HEADERS).status_code == 503
    assert db.scalar(select(LicPosition.id)) is None


@pytest.mark.db
def test_import_and_cases_rights(db: Session) -> None:
    from tests.test_m365_api import client_for

    for roles in (["Tenant.Reader"], ["Lizenzen.Leser"]):
        other = client_for(roles, "lz-fremd")
        assert (
            other.post(
                f"{BASE}/import/read",
                content=b"x",
                headers={**HEADERS, "Content-Type": "application/octet-stream"},
            ).status_code
            == 403
        )
        assert other.post(f"{BASE}/import/apply", json={}, headers=HEADERS).status_code == 403
        assert other.get(f"{BASE}/cases").status_code == 403
        assert other.post(f"{BASE}/cases/1/lassen", headers=HEADERS).status_code == 403


@pytest.mark.db
def test_keep_case_with_reason(manager: tuple[TestClient, FakeDirectory], db: Session) -> None:
    client, _ = manager
    orgs = post(client, "/orgs", {"name": "Organisation B"})
    org = next(item for item in orgs if item["name"] == "Organisation B")
    position = LicPosition(org_id=org["id"], title="Sachbearbeitung", person_text="Ina Beispiel")
    db.add(position)
    db.flush()
    case = LicCase(position_id=position.id, kind="nicht_in_liste", detail={"name": "Ina Beispiel"})
    db.add(case)
    db.commit()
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
    """Person im Vorgang gewählt → beim nächsten Abgleich eindeutig; ansehen und löschen."""
    client, _ = manager
    org = post(client, "/orgs", {"name": "Organisation A"})[0]
    rows = [LIST[0], ["Verwaltung", "Anna Maria", None, "Probe", "Assistenz"]]
    sheet = _read(client, make_workbook([("Personalliste", rows)]))[0]
    body = _body(sheet, org["id"], None)
    assert client.post(f"{BASE}/import/apply", json=body, headers=HEADERS).status_code == 200
    case = next(
        item
        for item in client.get(f"{BASE}/cases").json()["cases"]
        if item["list_name"] == "Anna Maria Probe"
    )
    # Grund des Vorschlags kommt mit
    assert case["candidates"][0]["reason"] == "Vorname ähnlich"
    linked = client.post(
        f"{BASE}/cases/{case['id']}/person",
        json={"oid": ANNA, "name": "Anna Probe", "upn": "anna@example.com"},
        headers=HEADERS,
    )
    assert linked.status_code == 200, linked.text
    links = client.get(f"{BASE}/name-links").json()
    assert [(item["list_name"], item["person_oid"]) for item in links] == [
        ("Anna Maria Probe", ANNA)
    ]
    # Nächster Abgleich: eindeutig über die gemerkte Zuordnung
    rows_again = client.post(f"{BASE}/import/preview", json=body, headers=HEADERS).json()["rows"]
    anna = next(row for row in rows_again if row["name"] == "Anna Maria Probe")
    assert anna["match"] == "eindeutig"
    assert anna["person"]["reason"] == "gemerkte Zuordnung"
    assert anna["cases"] == []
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
