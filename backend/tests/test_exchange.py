"""Import und Export als CSV: Lesen der Dateien, Rundlauf, Vorschau, Übernehmen, Rechte."""

import base64
import io
import zipfile
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_racks import PREFIX, World, _clean
from werkbank.core.models import AuditLog
from werkbank.modules.exchange import csvfile, importer
from werkbank.modules.exchange.csvfile import CsvError, read_csv, unpack, write_csv
from werkbank.modules.exchange.importer import excel_hint, table_for
from werkbank.modules.exchange.racks import groups_text, parse_groups
from werkbank.modules.exchange.tables import RowError, day, units
from werkbank.modules.inventory.models import InventoryDepartment, InventorySite
from werkbank.modules.network.ips import lock_nets
from werkbank.modules.network.models import (
    NetHost,
    NetIpAddress,
    NetIpBlock,
    NetParent,
    NetRecord,
    NetSubnet,
    NetSubnetHistory,
    NetVlan,
    NetZone,
)
from werkbank.modules.racks.models import (
    Rack,
    RackCable,
    RackDevice,
    RackHistory,
    RackModel,
    RackPort,
    RackPortGroup,
    RackRun,
)

NETZ = ["Netz.Reader", "Netz.Editor"]
RACKS = ["Racks.Reader", "Racks.Editor"]
ALL = [*NETZ, *RACKS, "Netz.Admin", "Racks.Admin"]


# --- ohne Datenbank -------------------------------------------------------------------------


@pytest.mark.parametrize(
    "value", ["=1+1", "+49", "-x", "@SUM(A1)", "'=x", "''=x", "\tx", "@", "-", "a=b", "'a", ""]
)
def test_formula_round_trip(value: str) -> None:
    data = write_csv([["A"], [value], ["Ende"]])
    text = data.decode("utf-8-sig").split("\r\n")[1]
    assert text.strip('"')[:1] not in "=+-@\t" or len(value) < 2
    rows = read_csv("x.csv", data).rows
    assert [cells[0] for _, cells in rows] == ([value.strip()] if value.strip() else []) + ["Ende"]


def test_read_csv_from_excel() -> None:
    ansi = read_csv("x.csv", "Name;Größe\r\nä;1\r\n".encode("cp1252"))
    assert ansi.header == ["Name", "Größe"] and ansi.rows == [(2, ["ä", "1"])]
    wide = read_csv("x.csv", "Name\tWert\nä\t1\n".encode("utf-16"))
    assert wide.rows == [(2, ["ä", "1"])]
    named = read_csv("x.csv", b'sep=,\nA,B\n"zwei\nZeilen",1\n\n,,\n3,4\n')
    assert named.header == ["A", "B"]
    assert named.rows == [(3, ["zwei\nZeilen", "1"]), (7, ["3", "4"])]
    # Zeichen, die die Schreibrichtung ändern, kommen nicht an
    assert read_csv("x.csv", "A\na\u202eb\n".encode()).rows == [(2, ["ab"])]


def test_bad_files() -> None:
    for data in (b"", b"\n\n", b"A\n\x00\n", ("A" + ";A" * 200).encode(), b"A\n" + b"x" * 6000):
        with pytest.raises(CsvError):
            read_csv("x.csv", data)
    with pytest.raises(CsvError):
        read_csv("x.csv", b"A\n" + b"1\n" * (csvfile.ROWS_MAX + 1))
    with pytest.raises(CsvError, match="Excel-Datei"):
        unpack("x.xlsx", b"PK\x03\x04")
    with pytest.raises(CsvError):
        unpack("x.zip", b"PK\x03\x04kaputt")


def _zip(files: dict[str, bytes], kind: int = zipfile.ZIP_DEFLATED) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", kind) as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    return out.getvalue()


def test_zip_limits() -> None:
    good = _zip({"a/netze.csv": b"A", "__MACOSX/netze.csv": b"B", "bild.png": b"C"})
    assert unpack("x.zip", good) == [("netze.csv", b"A")]
    bomb = _zip({"a.csv": b"0" * (csvfile.FILE_MAX_BYTES + 1)})
    many = _zip({f"{n}.csv": b"A" for n in range(csvfile.FILES_MAX + 1)})
    for data in (bomb, many, _zip({"a.txt": b""}), _zip({"a.csv": b"A"}, zipfile.ZIP_LZMA)):
        with pytest.raises(CsvError):
            unpack("x.zip", data)


def test_table_for() -> None:
    def key(header: str) -> str | None:
        found = table_for(header.split(";"))
        return found.key if found else None

    for table in importer.TABLES:
        assert key(";".join(["Kennung", *(column.name for column in table.columns)])) == table.key
    assert key("zone;notiz") == "zonen"
    assert key("Adresse;Netz;Name") == "ip-adressen"
    assert key("Gerät;Modell;Art") == "geraete"
    assert key("Irgendwas;Name") is None


def test_groups_text() -> None:
    text = "24 Kupfer [2 Reihen / liefert at an 1-4, 8]; 4 LWL (SFP); 2 Strom (PSU) [hinten]"
    groups = parse_groups(text)
    assert [(g.kind, g.prefix, g.count, g.side, g.rows) for g in groups] == [
        ("kupfer", "", 24, "vorn", 2),
        ("lwl", "SFP", 4, "vorn", 1),
        ("strom", "PSU", 2, "hinten", 1),
    ]
    assert groups_text([group.model_dump() for group in groups]) == text
    assert groups_text([g.model_dump() for g in parse_groups("8x kupfer")]) == "8 Kupfer"
    for wrong in ("Kupfer", "24", "4 LWL [oben]", "4 " + "x" * 300):
        with pytest.raises(RowError):
            parse_groups(wrong)


def test_values() -> None:
    assert units("1.5", "Höhe") == "1,5" and units("2,0", "Höhe") == "2"
    assert day("2026-12-01", "Bis") == "01.12.2026" == day("1.12.2026", "Bis")
    for wrong in ("0", "1,3", "61", "x"):
        with pytest.raises(RowError):
            units(wrong, "Höhe")
    with pytest.raises(RowError):
        day("31.02.2026", "Bis")


def test_excel_hint() -> None:
    for value in ("24. Jan", "Jan 24", "01.02.2026", "1,23E+11", "4-Mrz"):
        assert excel_hint("Bezeichnung", "", value), value
    assert excel_hint("Seriennummer", "007", "7")
    assert not excel_hint("Wartung bis", "", "01.02.2026")
    assert not excel_hint("Bezeichnung", "Jan 24", "Jan 25")
    assert not excel_hint("Name", "", "SW-1")


# --- mit Datenbank --------------------------------------------------------------------------


def _clean_all(db: Session) -> None:
    # Vor den Standorten: Öffentliche Blöcke können an einem hängen
    db.rollback()
    for table in (NetIpAddress, NetIpBlock, NetRecord, NetZone):
        db.execute(delete(table))
    db.commit()
    _clean(db)
    db.commit()


def _audit(ex: Exchange, action: str) -> list[AuditLog]:
    """Einträge der Reihe nach: Ohne Sortierung ist sie in der Datenbank nicht fest"""
    query = select(AuditLog).where(AuditLog.action == action).order_by(AuditLog.id)
    return list(ex.db.scalars(query))


class Exchange(World):
    def post(self, path: str, body: Any, code: int = 200) -> Any:
        return self.send("post", f"/api/austausch{path}", body, code)

    def export(self, *tables: str, **more: Any) -> bytes:
        return bytes(self.post("/export", {"tables": list(tables), **more}))

    def lines(self, table: str, **more: Any) -> list[str]:
        return self.export(table, **more).decode("utf-8-sig").split("\r\n")[:-1]

    @staticmethod
    def files(*files: str | bytes) -> list[dict[str, str]]:
        return [
            {
                "name": f"{number}.csv",
                "data": base64.b64encode(file.encode() if isinstance(file, str) else file).decode(),
            }
            for number, file in enumerate(files)
        ]

    def preview(self, *files: str | bytes, code: int = 200, **more: Any) -> Any:
        return self.post("/import/preview", {"files": self.files(*files), **more}, code)

    def apply(self, *files: str | bytes, skip: tuple[str, ...] = (), **more: Any) -> Any:
        """Vorschau ansehen und alles ohne Fehler übernehmen"""
        rows = {
            row["key"]: row["digest"]
            for row in self.preview(*files, **more)["rows"]
            if row["status"] != "fehler" and row["key"] not in skip
        }
        return self.post("/import/apply", {"files": self.files(*files), "rows": rows, **more})

    def status(self, result: Any) -> list[tuple[str, str]]:
        return [(row["status"], row["title"]) for row in result["rows"]]

    def count(self, table: Any) -> int:
        self.db.rollback()
        return int(self.db.scalar(select(func.count()).select_from(table)) or 0)


@pytest.fixture
def ex(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Exchange]:
    _clean_all(db_session)
    client: TestClient = client_for(make_app(settings_with_key(tmp_path)))
    yield Exchange(db_session, client)
    _clean_all(db_session)


ZONES = (
    "Zone;Art;Prüfung;Anbieter;Standard-TTL;Notiz\n"
    "example.com;;;Anbieter A;3600;=x\n"
    "intern.example;intern;;;;\n"
)
RECORDS = (
    "Zone;Name;Typ;Wert;TTL\nexample.com;@;A;192.0.2.10;\nexample.com;www;cname;example.com.;300\n"
)
VLANS = "Nummer;Name;Standort\n10;Server;Standort A\n30;Telefone;überall\n"
PARENTS = "Übergeordnetes Netz;Name;Standort\n10.0.0.0/16;Haus A;Standort A\n"
SUBNETS = (
    "Netz;Name;VLAN;DHCP von;DHCP bis;Standort\n"
    "10.0.0.0/24;Server;10;10.0.0.100;10.0.0.200;Standort A\n"
)
HOSTS = "Adresse;Name;Art\n10.0.0.1;Router;gateway\n10.0.0.10;SRV-1;\n"
BLOCKS = "Block;Bezeichnung;Standort\n192.0.2.0/28;Haupt;Standort A\n"
PUBLIC = "Adresse;Zweck;Dienst\n192.0.2.10;nat;Web\n"
MODELS = (
    f"Modell;Art;Höhe (HE);Anschlüsse\n{PREFIX} Switch;Switch;1;24 Kupfer; 4 LWL (SFP)\n".replace(
        "24 Kupfer; 4 LWL (SFP)", '"24 Kupfer; 4 LWL (SFP)"'
    )
    + f'{PREFIX} Feld;Patchfeld;1;"24 LWL"\n'
)
RACK_ROWS = "Rack;Raum;Höhe (HE)\nA1;Server;42\nB1;Verteiler;24\n"
DEVICES = (
    "Gerät;Modell;Rack;Raum;Unterste HE;Wartung bis;Notiz\n"
    f"SW-1;{PREFIX} Switch;A1;;40;31.12.2030;Hallo\n"
    f"SW-2;{PREFIX} Switch;A1;;39;;\n"
    f"PF-1;{PREFIX} Feld;A1;;38;;\n"
    f"PF-2;{PREFIX} Feld;B1;;20;;\n"
    f"SW-3;{PREFIX} Switch;;Server;;;\n"
)
PORTS = (
    "Gerät;Anschluss;Art;Beschriftung;PoE\n"
    "SW-1;5;;Uplink;liefert\n"
    "SW-1;25;Kupfer;Neu;\n"
    "SW-1;Mgmt 1;Kupfer;;\n"
)
CABLES = (
    "Von Gerät;Von Anschluss;Nach Gerät;Nach Anschluss;Bezeichnung\n"
    "SW-1;SFP 1;SW-2;sfp 1;L-1\n"
    "SW-1;25;SW-2;1;\n"
)
LINES = "Gerät ohne Rack;Anschluss;Patchfeld;Anschluss am Patchfeld\nSW-3;SFP 1;PF-2;20\n"
RUNS = (
    "Feste Leitung;Von Patchfeld;Von Anschluss;Nach Patchfeld;Nach Anschluss;Anzahl\n"
    "S-1;PF-1;1;PF-2;1;12\n"
)
EVERYTHING = (
    ZONES,
    RECORDS,
    VLANS,
    PARENTS,
    SUBNETS,
    HOSTS,
    BLOCKS,
    PUBLIC,
    MODELS,
    RACK_ROWS,
    DEVICES,
    PORTS,
    LINES,
    CABLES,
    RUNS,
)
LISTS = [table.key for table in importer.TABLES]
COUNTED = (
    NetZone,
    NetRecord,
    NetVlan,
    NetParent,
    NetSubnet,
    NetHost,
    NetIpBlock,
    NetIpAddress,
    Rack,
    RackDevice,
    RackCable,
    RackRun,
)


@pytest.mark.db
def test_everything_at_once(ex: Exchange) -> None:
    ex.login(ALL)
    before = [ex.count(table) for table in COUNTED]
    # Reihenfolge der Dateien egal: Racks vor Geräten vor Kabeln stellt der Import her
    preview = ex.preview(*reversed(EVERYTHING))
    assert [file["error"] for file in preview["files"]] == [""] * len(EVERYTHING)
    assert {row["status"] for row in preview["rows"]} == {"neu", "geaendert"}, preview["rows"]
    # Die Vorschau ändert nichts
    assert [ex.count(table) for table in COUNTED] == before
    assert ex.count(RackHistory) == 0

    result = ex.apply(*EVERYTHING)
    assert [row for row in result["rows"] if row["status"] == "fehler"] == []
    assert [ex.count(table) for table in COUNTED] == [2, 2, 2, 1, 1, 2, 1, 1, 2, 5, 2, 1]

    # Dieselben Dateien noch einmal: alles unverändert, ohne Kennung erkannt
    again = ex.preview(*EVERYTHING)
    assert again["rows"] == []
    # Der Export lässt sich wieder einlesen, auch als ZIP
    data = ex.export(*LISTS)
    assert ex.preview(data)["rows"] == []
    assert len(ex.preview(data)["files"]) == len(LISTS)

    zones = ex.lines("zonen")
    assert zones[1].endswith(";example.com;öffentlich;öffentlich;Anbieter A;3600;'=x")
    assert zones[2].endswith(";intern.example;intern;keine;;;")
    device = next(line for line in ex.lines("geraete") if ";SW-1;" in line)
    assert (
        ";A1;Standort A, RACKTEST > Gebäude A > UG > Server;40;vorn;;;;31.12.2030;;;;nein;;Hallo"
        in device
    )
    ports = ex.lines("anschluesse")
    assert any(line.endswith(";SW-1;5;Kupfer;vorn;Uplink;liefert;;;;;") for line in ports)
    assert any(line.endswith(";SW-1;Mgmt 1;Kupfer;vorn;;;;;;;") for line in ports)
    # Verlauf sagt, woher es kommt; ein Eintrag je Gerät für alle Anschlüsse
    ex.db.rollback()
    names = set(ex.db.scalars(select(NetSubnetHistory.by)))
    assert all(name.endswith("(Import)") for name in names) and names
    log = _audit(ex, "austausch.importiert")
    assert log[-1].details is not None
    assert log[-1].details["listen"]["geraete"] == {"neu": 5, "geaendert": 0, "fehler": 0}


@pytest.mark.db
def test_change_by_ident(ex: Exchange) -> None:
    ex.login(ALL)
    ex.apply(*EVERYTHING)
    racks = ex.lines("racks")
    ident = racks[1].split(";")[0]
    # Umbenennen über die Kennung; Geräte dürfen noch den alten Namen nennen
    renamed = f"Kennung;Rack;Raum\n{ident};A9;\n"
    move = "Gerät;Rack;Unterste HE\nSW-2;A1;10\n"
    result = ex.apply(renamed, move)
    assert [row["status"] for row in result["rows"]] == ["geaendert", "geaendert"]
    assert result["rows"][0]["changes"] == [{"field": "Rack", "before": "A1", "after": "A9"}]
    assert result["rows"][1]["needs"] == [result["rows"][0]["key"]]
    cells = next(line for line in ex.lines("geraete") if ";SW-2;" in line).split(";")
    assert cells[8] == "A9" and cells[10] == "10"
    # Leere Zelle leert, fehlende Spalte lässt stehen; ausbauen über das leere Rack
    ex.apply("Gerät;Wartung bis\nSW-1;\n")
    row = next(line for line in ex.lines("geraete") if ";SW-1;" in line)
    assert row.endswith(";40;vorn;;;;;;;;nein;;Hallo;")


@pytest.mark.db
def test_old_devices_change_without_department(ex: Exchange) -> None:
    """Ohne Spalte für die Abteilung behalten vorhandene Geräte ihre, auch keine"""
    ex.login(ALL)
    ex.apply(MODELS, RACK_ROWS, DEVICES)
    ex.db.add(InventoryDepartment(name=f"{PREFIX} Technik"))
    ex.db.commit()
    result = ex.apply("Gerät;Höhe (HE)\nSW-1;1,5\n")
    assert [row["status"] for row in result["rows"]] == ["geaendert"], result["rows"]
    ex.db.rollback()
    row = ex.db.scalars(select(RackDevice).where(RackDevice.name == "SW-1")).one()
    assert (row.units, row.department_id) == (1.5, None)


@pytest.mark.db
def test_swap_and_grow(ex: Exchange) -> None:
    """Eine Zeile, der eine spätere Platz macht, und größer werden am neuen Platz"""
    ex.login(ALL)
    ex.apply(MODELS, RACK_ROWS, DEVICES)
    # SW-1 will auf den Platz von SW-2, das erst danach weggeht
    result = ex.apply("Gerät;Unterste HE;Höhe (HE)\nSW-1;39;\nSW-2;10;3\n")
    assert [row["status"] for row in result["rows"]] == ["geaendert", "geaendert"], result["rows"]
    wrong = ex.preview("Gerät;Unterste HE\nSW-1;10\n")["rows"][0]
    assert wrong["status"] == "fehler" and "Kein Platz" in wrong["reason"]


@pytest.mark.db
def test_errors_and_rest(ex: Exchange) -> None:
    ex.login(ALL)
    text = (
        "Kennung;Rack;Raum;Höhe (HE);Bereich\n"
        ";A1;Server;42;\n"
        ";a1;Server;42;\n"
        ";A2;Büro;42;\n"
        ";A3;Server;;\n"
        ";A4;Server;99;\n"
        "R-99999;A5;Server;10;\n"
        "G-1;A6;Server;10;\n"
        ";;Server;10;\n"
        ";A7;Server;10;Gibt es nicht\n"
        f";{'x' * 41};Server;10;\n"
        ";A8;Server;10;;;zu viel\n"
    )
    result = ex.apply(text)
    assert result["rows"][0]["status"] == "neu"
    assert ex.count(Rack) == 1
    preview = ex.preview(text)["rows"]
    # Die erste Zeile gibt es jetzt; die zweite meint denselben Eintrag
    assert [row["line"] for row in preview] == [3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
    assert all(row["status"] == "fehler" and row["reason"] for row in preview)
    assert "schon in Zeile 2" in preview[0]["reason"]
    assert preview[1]["cells"] == ["", "A2", "Büro", "42", ""]


@pytest.mark.db
def test_skip_and_stale(ex: Exchange) -> None:
    ex.login(ALL)
    preview = ex.preview(RACK_ROWS)["rows"]
    # Abgewählt bleibt weg; was darauf aufbaut, nennt den Grund
    files = (MODELS, RACK_ROWS, DEVICES)
    rows = ex.preview(*files)["rows"]
    a1 = next(row for row in rows if row["title"].startswith("A1"))
    result = ex.apply(*files, skip=(a1["key"],))
    failed = [row for row in result["rows"] if row["status"] == "fehler"]
    assert len(failed) == 3 and all("A1" in row["reason"] for row in failed)
    assert ex.count(Rack) == 1 and ex.count(RackDevice) == 2
    # Inzwischen geändert: Die Zeile bleibt weg
    old = {row["key"]: row["digest"] for row in preview}
    result = ex.post(
        "/import/apply", {"files": ex.files(RACK_ROWS.replace("42", "40")), "rows": old}
    )
    assert [row["reason"][:20] for row in result["rows"]] == ["Hier hat sich seit d"]
    assert ex.count(Rack) == 1


@pytest.mark.db
def test_never_moves_connections(ex: Exchange) -> None:
    ex.login(ALL)
    ex.apply(*EVERYTHING)
    cable = ex.lines("kabel")[1].split(";")
    cable[2] = "SFP 3"
    run = ex.lines("strecken")[1].replace(";12", ";6")
    port = ex.lines("anschluesse")[1].replace(";LWL;", ";Kupfer;")
    texts = (
        ex.lines("kabel")[0] + "\n" + ";".join(cable),
        ex.lines("strecken")[0] + "\n" + run,
        ex.lines("anschluesse")[0] + "\n" + port,
        "Gerät;Anschluss;Art\nSW-2;30;Kupfer\n",
        "Gerät;Anschluss\nSW-2;Neu 1\n",
    )
    rows = ex.preview(*texts)["rows"]
    assert [row["status"] for row in rows] == ["fehler"] * 5
    # Umgekehrte Richtung ist dasselbe Kabel; nur die Bezeichnung ändert sich
    turned = (
        "Von Gerät;Von Anschluss;Nach Gerät;Nach Anschluss;Bezeichnung\nSW-2;SFP 1;SW-1;SFP 1;L-9\n"
    )
    row = ex.apply(turned)["rows"][0]
    assert row["changes"] == [{"field": "Bezeichnung", "before": "L-1", "after": "L-9"}]
    assert ex.count(RackCable) == 2
    # Was auf dem Kabel steht, zählt auch dann, wenn die Kabelnummer schon vorkommt
    known = ex.db.scalar(select(RackCable).where(RackCable.label != "L-9"))
    assert known is not None
    known.label = "LWL-0001"
    ex.db.commit()
    assert ex.apply(turned.replace("L-9", "LWL-0001"))["rows"][0]["status"] == "geaendert"


@pytest.mark.db
def test_files_from_before_the_new_name(ex: Exchange) -> None:
    """Bis 0.413 hieß die Spalte „Strecke“ und die Datei strecken.csv; beides geht weiter."""
    ex.login(ALL)
    ex.apply(*[text for text in EVERYTHING if text != RUNS])
    old = RUNS.replace("Feste Leitung;", "Strecke;")
    assert old != RUNS
    result = ex.apply(old)
    assert [row["status"] for row in result["rows"]] == ["neu"] and ex.count(RackRun) == 1
    head, line = ex.lines("strecken")[:2]
    assert head.startswith("Kennung;Feste Leitung;")
    # Umbenennen über die Kennung, mit dem alten Spaltennamen
    renamed = line.replace(";S-1;", ";S-9;")
    row = ex.apply(head.replace("Feste Leitung", "strecke") + "\n" + renamed)["rows"][0]
    assert row["changes"] == [{"field": "Feste Leitung", "before": "S-1", "after": "S-9"}]
    # Beide Namen in einer Datei: Welcher gilt, wäre geraten
    both = ex.preview(RUNS.replace("Anzahl\n", "Anzahl;Strecke\n").replace(";12\n", ";12;S-2\n"))
    assert "doppelt" in both["files"][0]["error"]


@pytest.mark.db
def test_rights(ex: Exchange) -> None:
    ex.login(ALL)
    ex.apply(*EVERYTHING)
    ex.login(["Racks.Reader"], "rack-nur-lesen")
    keys = {
        table["key"]: table["can_import"] for table in ex.send("get", "/api/austausch")["tables"]
    }
    own = {"modelle", "racks", "geraete", "anschluesse", "raumleitungen", "kabel", "strecken"}
    assert set(keys) == own
    assert not any(keys.values())
    ex.post("/export", {"tables": ["netze"]}, 403)
    ex.post("/export", {"tables": ["gibt-es-nicht"]}, 403)
    files = ex.preview(SUBNETS, RACK_ROWS)["files"]
    assert all("fehlt dir das Recht" in file["error"] for file in files)

    ex.login(["Netz.Reader"], "netz-nur-lesen")
    files = ex.preview(ZONES, RECORDS, SUBNETS, BLOCKS, PUBLIC, HOSTS)["files"]
    assert all("fehlt dir das Recht" in file["error"] for file in files)

    ex.login(RACKS, "rack-ohne-admin")
    row = ex.preview(f"Modell;Art\n{PREFIX} Switch;Server\n")["rows"][0]
    assert "verwaltet" in row["reason"]

    ex.login(["Bestand.Reader", "Bestand.Editor"], "nur-bestand")
    ex.send("get", "/api/austausch", code=403)
    ex.post("/import/preview", {"files": ex.files(RACK_ROWS)}, 403)
    ex.post("/import/apply", {"files": ex.files(RACK_ROWS), "rows": {"0:2": "x"}}, 403)


@pytest.mark.db
def test_areas(ex: Exchange) -> None:
    """Freigabe für Bereich A: Eigenes geht, Fremdes nicht, auch nicht über die Vorschau"""
    a, b = ex.areas()
    ex.login(ALL)
    ex.apply("Rack;Raum;Höhe (HE);Bereich\nA1;Server;42;A\nB1;Server;42;B\n")
    ex.login(["Racks.Reader", "Netz.Reader"], "rack-a")
    overview = ex.send("get", "/api/austausch")
    assert [area["name"] for area in overview["own_areas"]] == ["A"]
    assert {t["key"]: t["can_import"] for t in overview["tables"]}["zonen"] is False
    text = (
        "Rack;Raum;Höhe (HE);Bereich\n"
        "A1;Server;30;A\n"
        "B1;Server;30;B\n"
        "C1;Server;30;\n"
        "D1;Server;30;B\n"
        "A1;Verteiler;9;A\n"
    )
    rows = ex.preview(text)["rows"]
    assert [row["status"] for row in rows] == ["geaendert", "fehler", "fehler", "fehler", "neu"]
    # Bereich für neue Einträge ohne Angabe; ein fremder hilft nicht
    assert ex.preview(text, area_id=a)["rows"][2]["status"] == "neu"
    assert ex.preview(text, area_id=b)["rows"][2]["status"] == "fehler"
    # Fremdes in den eigenen Bereich ziehen geht nicht
    steal = ex.preview("Rack;Raum;Bereich\nB1;Server;A\n")["rows"][0]
    assert "nicht zu deinen Bereichen" in steal["reason"]
    # Auch wer die Vorschau überspringt und Fingerabdrücke erfindet, schreibt nichts
    ex.post("/import/apply", {"files": ex.files(text), "rows": {"0:3": "x", "0:5": "x"}})
    ex.db.rollback()
    assert ex.db.scalar(select(Rack.units).where(Rack.name == "B1")) == 42
    assert ex.lines("racks", area_id=a)[1:] and len(ex.lines("racks", area_id=a)) == 2


@pytest.mark.db
def test_area_is_required(ex: Exchange) -> None:
    """Der gewählte Bereich füllt nur, was keinen hat; vorhandene Bereiche bleiben"""
    ex.login(ALL)
    ex.apply(MODELS, "Rack;Raum;Höhe (HE)\nALT;Server;42\nRUHT;Server;42\n")
    a, b = ex.areas()
    ex.login(ALL)
    ex.apply("Rack;Raum;Höhe (HE);Bereich\nB1;Server;42;B\n")
    text = (
        "Rack;Raum;Höhe (HE);Bereich;Notiz\n"
        "ALT;Server;42;;neu\n"
        "RUHT;Server;42;;\n"
        "B1;Server;42;;neu\n"
        "NEU;Server;42;;\n"
        "NEU-B;Server;42;B;\n"
    )
    nets = "Netz;Name\n10.0.0.0/24;Clients\n"
    result = ex.preview(text, nets)
    assert result["area_missing"] == 3
    rows = {row["title"].split(" ")[0]: row for row in result["rows"]}
    assert "RUHT" not in rows
    for title in ("ALT", "NEU", "10.0.0.0/24"):
        assert "Der Bereich fehlt" in rows[title]["reason"]
    assert rows["B1"]["status"] == "geaendert" and rows["NEU-B"]["status"] == "neu"
    result = ex.apply(text, nets, area_id=a)
    assert result["area_missing"] == 0
    ex.db.rollback()
    assert {row.name: row.area_id for row in ex.db.scalars(select(Rack))} == {
        "ALT": a,
        "RUHT": None,
        "B1": b,
        "NEU": a,
        "NEU-B": b,
    }
    assert ex.db.scalars(select(NetSubnet.area_id)).all() == [a]


@pytest.mark.db
def test_scope(ex: Exchange) -> None:
    ex.login(ALL)
    ex.apply(*EVERYTHING)
    site = next(s["id"] for s in ex.send("get", "/api/austausch")["sites"] if PREFIX in s["name"])
    for key in LISTS:
        assert len(ex.lines(key, site_id=site)) > 1, key
        only_dns = len(ex.lines(key, site_id=2_000_000_000)) > 1
        assert only_dns == (
            key in {"zonen", "dns-eintraege", "oeffentliche-bloecke", "oeffentliche-ips", "modelle"}
        )
        assert len(ex.lines(key, template=True)) == 1


@pytest.mark.db
def test_site_of_public_blocks(ex: Exchange) -> None:
    ex.login(ALL)
    ex.apply(*EVERYTHING)
    header, row = (line.split(";") for line in ex.lines("oeffentliche-bloecke"))
    assert row[header.index("Standort")].startswith("Standort A")
    # Ohne die Spalte bleibt der Standort, ein leeres Feld nimmt ihn heraus
    ex.apply("Block;Anbieter\n192.0.2.0/28;Anbieter A\n")
    ex.db.rollback()
    block = ex.db.scalars(select(NetIpBlock)).one()
    assert block.provider == "Anbieter A" and block.site_id is not None
    wrong = ex.preview("Block;Standort\n192.0.2.0/28;Gibt es nicht\n")
    assert [item["status"] for item in wrong["rows"]] == ["fehler"]
    ex.apply("Block;Standort\n192.0.2.0/28;\n")
    ex.db.rollback()
    assert ex.db.scalars(select(NetIpBlock.site_id)).all() == [None]


@pytest.mark.db
def test_keeps_what_the_file_does_not_know(ex: Exchange) -> None:
    ex.login([*ALL, "Bestand.Reader", "Bestand.Editor"])
    ex.apply(MODELS, RACK_ROWS, DEVICES, SUBNETS, HOSTS)
    position = ex.position("1")
    hardware = ex.hardware("SW-1").id
    device = ex.db.scalars(select(RackDevice).where(RackDevice.name == "SW-1")).one()
    device.position_id, device.hardware_id = position, hardware
    device.host_id = ex.db.scalar(select(NetHost.id).where(NetHost.name == "SRV-1"))
    host = ex.db.scalars(select(NetHost).where(NetHost.name == "Router")).one()
    host.hardware_id = hardware
    net = ex.db.scalars(select(NetSubnet)).one()
    net.position_id = position
    ex.db.commit()
    host_id = device.host_id
    ex.login(ALL)
    result = ex.apply(
        "Gerät;Notiz;Modell\nSW-1;neu;Anders\n",
        "Netz;Name\n10.0.0.0/24;Neu\n",
        "Adresse;Name\n10.0.0.1;Neu\n",
    )
    assert {row["status"] for row in result["rows"]} == {"geaendert"}, result["rows"]
    ex.db.expire_all()
    ex.db.rollback()
    assert (device.position_id, device.hardware_id, device.host_id) == (position, hardware, host_id)
    assert (device.model, device.note) == ("Anders", "neu")
    assert host.hardware_id == hardware and net.position_id == position
    row = ex.preview("Gerät;Seriennummer\nSW-1;123\n")["rows"][0]
    assert "IT-Bestand" in row["reason"]


@pytest.mark.db
def test_requests(ex: Exchange, monkeypatch: pytest.MonkeyPatch) -> None:
    ex.login(ALL)
    ex.post("/import/preview", {"files": []}, 422)
    ex.post("/import/preview", {"files": [{"name": "x", "data": "%%"}]}, 422)
    ex.post("/import/apply", {"files": ex.files(ZONES), "rows": {}}, 422)
    unknown = ex.preview("Foo;Bar\n1;2\n", "Zone;zone\na;b\n")
    assert [bool(file["error"]) for file in unknown["files"]] == [True, True]
    extra = ex.preview("Zone;Farbe\nexample.com;rot\n")["files"][0]
    assert extra["ignored"] == ["Farbe"]
    big = b'{"files": "' + b"x" * (16 * 1024 * 1024) + b'"}'
    response = ex.client.post("/api/austausch/import/preview", content=big, headers=HEADERS)
    assert response.status_code == 413
    # Zu lange dauern darf es nicht: Die Sperren hielten andere auf
    monkeypatch.setattr(importer, "SECONDS_MAX", -1)
    assert "Teil die Dateien auf" in ex.preview(ZONES, code=422)["detail"]
    assert ex.count(NetZone) == 0


@pytest.mark.db
def test_lock_is_released(ex: Exchange) -> None:
    ex.login(ALL)
    for _ in range(3):
        ex.preview(*EVERYTHING)
    ex.rack("X1")
    assert ex.count(RackModel) > 0 and ex.count(RackPort) == 0


@pytest.mark.db
def test_dns_does_not_wait_for_nets(ex: Exchange, monkeypatch: pytest.MonkeyPatch) -> None:
    """DNS braucht die Sperre der Netze nicht; auf eine gesperrte Zeile wartet er nur kurz"""
    ex.login(ALL)
    ex.apply(ZONES)
    monkeypatch.setattr(importer, "WAIT_SECONDS", 1)
    ex.db.rollback()
    lock_nets(ex.db)
    assert ex.preview("Zone;Notiz\nexample.com;frei\n")["rows"][0]["status"] == "geaendert"
    ex.db.execute(select(NetZone.id).with_for_update())
    busy = ex.preview("Zone;Notiz\nexample.com;belegt\n", code=503)
    assert "Gerade wird dort viel geändert" in busy["detail"]
    ex.db.rollback()
    # Jede Vorschau steht mit Dauer im Audit-Log, auch die abgebrochene
    log = _audit(ex, "austausch.geprueft")
    details = [entry.details or {} for entry in log]
    assert details[-1]["listen"] == {} and details[-1]["sekunden"] >= 1
    assert details[-2]["listen"] == {"zonen": {"neu": 0, "geaendert": 1, "fehler": 0}}


LINKED = (
    "Adresse;Name;Zweck;Gerät;Anschluss;Verwaltungsadresse\n"
    "10.0.0.10;SRV-1;iLO;sw-1;5;ja\n"
    "10.0.0.11;SRV-1b;;SW-1;;\n"
)


@pytest.mark.db
def test_addresses_with_device(ex: Exchange) -> None:
    """Adressen nennen Geräte aus demselben Import und lassen sich wieder einlesen"""
    ex.login(ALL)
    public = "Adresse;Zweck;Gerät\n192.0.2.10;nat;SW-2\n"
    ex.apply(LINKED, public, SUBNETS, BLOCKS, MODELS, RACK_ROWS, DEVICES, PORTS)
    lines = [line.split(";", 1)[1] for line in ex.lines("ip-adressen")[1:]]
    assert lines == [
        "10.0.0.10;10.0.0.0/24;SRV-1;iLO;SW-1;5;ja;vergeben;",
        "10.0.0.11;10.0.0.0/24;SRV-1b;;SW-1;;nein;vergeben;",
    ]
    assert ";SW-2;" in ex.lines("oeffentliche-ips")[1]
    assert ex.preview(ex.export("ip-adressen", "oeffentliche-ips"))["rows"] == []
    # Verwaltungsadresse wechseln und Gerät wechseln: Der Anschluss gilt dort nicht mehr
    head = "Adresse;Name;Gerät;Verwaltungsadresse\n"
    ex.apply(head + "10.0.0.11;SRV-1b;SW-1;ja\n")
    assert [line.split(";")[7] for line in ex.lines("ip-adressen")[1:]] == ["nein", "ja"]
    ex.apply("Adresse;Name;Gerät\n10.0.0.10;SRV-1;SW-2\n")
    assert ";iLO;SW-2;;nein;" in ex.lines("ip-adressen")[1]
    bad = ex.preview(
        head + "10.0.0.10;SRV-1;SW-2;ja\n10.0.0.11;SRV-1b;SW-2;ja\n",
        "Adresse;Name;Gerät;Anschluss\n10.0.0.10;SRV-1;PF-1;\n",
        "Adresse;Name;Gerät;Anschluss\n10.0.0.12;Neu;SW-1;99\n10.0.0.13;Neu;;1\n"
        "10.0.0.14;Neu;SW-9;\n",
    )["rows"]
    reasons = " | ".join(row["reason"] for row in bad)
    for part in (
        "schon eine Verwaltungsadresse",
        "steht schon in Zeile",
        "„99“ ist kein Anschluss",
        "fehlt das Gerät",
        "„SW-9“ gibt es nicht",
    ):
        assert part in reasons, (part, reasons)
    # Leere Zelle löst die Adresse vom Gerät
    ex.apply("Adresse;Name;Gerät\n10.0.0.11;SRV-1b;\n")
    ex.db.expire_all()
    ex.db.rollback()
    assert ex.db.scalar(select(RackDevice.host_id).where(RackDevice.name == "SW-1")) is None


@pytest.mark.db
def test_addresses_without_racks(ex: Exchange) -> None:
    """Ohne „Racks & Kabel“ steht kein Gerät in der Datei, und das Einlesen löst nichts"""
    ex.login(ALL)
    ex.apply(LINKED, SUBNETS, MODELS, RACK_ROWS, DEVICES, PORTS)
    ex.login(NETZ, "nur-netz")
    assert ";SRV-1;iLO;;;;vergeben;" in ex.lines("ip-adressen")[1]
    row = ex.preview("Adresse;Name;Gerät\n10.0.0.10;SRV-1;SW-1\n")["rows"][0]
    assert "Racks & Kabel" in row["reason"]
    ex.apply(ex.export("ip-adressen").replace(b";iLO;", b";Fernwartung;"))
    ex.login(ALL)
    assert ";SRV-1;Fernwartung;SW-1;5;ja;" in ex.lines("ip-adressen")[1]


@pytest.mark.db
def test_vlans_after_a_move(ex: Exchange) -> None:
    """Zog der Switch um, meint dieselbe Nummer das VLAN am neuen Standort"""
    ex.login(ALL)
    home = ex.db.scalars(select(InventorySite).where(InventorySite.name == "Standort A")).first()
    assert home is not None
    ex.db.add(InventorySite(city_id=home.city_id, name="Standort Fern"))
    ex.db.commit()
    ex.apply(MODELS, RACK_ROWS, DEVICES)
    ex.apply("Nummer;Name;Standort\n20;Fern;Standort Fern\n")
    device = ex.db.scalars(select(RackDevice).where(RackDevice.name == "SW-1")).one()
    ports = select(RackPort).join(RackPortGroup).where(RackPortGroup.device_id == device.id)
    first = ex.db.scalars(ports.order_by(RackPort.id)).all()[0]
    first.vlan_id = ex.db.scalars(select(NetVlan.id).where(NetVlan.name == "Fern")).one()
    ex.db.commit()
    text = "Gerät;Anschluss;VLAN untagged\nSW-1;1;20\n"
    # Dort gibt es die Nummer noch nicht: nichts zu tun
    assert ex.preview(text)["rows"] == []
    ex.apply(f"Nummer;Name;Standort\n20;Hier;{home.name}\n")
    [change] = ex.preview(text)["rows"][0]["changes"]
    assert (change["before"], change["after"]) == ("20 (anderer Standort)", "20")
    ex.apply(text)
    ex.db.expire_all()
    assert ex.db.scalars(select(NetVlan.name).where(NetVlan.id == first.vlan_id)).one() == "Hier"
    assert ex.preview(text)["rows"] == []


@pytest.mark.db
def test_vlans_at_ports(ex: Exchange) -> None:
    ex.login(ALL)
    ex.apply(MODELS, RACK_ROWS, DEVICES)
    vlans = "Nummer;Name\n20;Arbeitsplätze\n30;Telefone\n31;Gäste\n"
    ports = (
        "Gerät;Anschluss;VLAN untagged;VLANs tagged\n"
        "SW-1;1;20;20, 30-31\nSW-1;2;;alle\nSW-1;3;20;\n"
    )
    result = ex.apply(vlans, ports)
    assert {row["status"] for row in result["rows"]} == {"neu", "geaendert"}
    lines = ex.lines("anschluesse")
    assert any(";SW-1;1;" in line and line.endswith(";20;30-31") for line in lines)
    assert any(";SW-1;2;" in line and line.endswith(";;alle") for line in lines)
    assert ex.preview(ex.export("anschluesse"))["rows"] == []

    # Nur, was in der Datei steht, ändert sich; leer leert
    ex.apply("Gerät;Anschluss;VLAN untagged\nSW-1;1;30\nSW-1;3;\n")
    lines = ex.lines("anschluesse")
    assert any(";SW-1;1;" in line and line.endswith(";30;31") for line in lines)
    assert any(";SW-1;3;" in line and line.endswith(";;") for line in lines)

    def reason(row: str) -> str:
        head = "Gerät;Anschluss;VLAN untagged;VLANs tagged\n"
        found = ex.preview(head + row + "\n")["rows"][0]
        assert found["status"] == "fehler", found
        return str(found["reason"])

    assert "gibt es am Standort" in reason("SW-1;1;99;")
    assert "nur bei Switches" in reason("PF-1;1;20;")
    assert "So geht es" in reason("SW-1;1;;30-20")
    assert "1 bis 4094" in reason("SW-1;1;4095;")

    # Ohne „Netz“ fehlen die Spalten im Export: Leer löschten sie, wenn jemand mit „Netz“ einliest
    ex.login([*RACKS, "Racks.Admin"], oid="austausch-racks")
    data = ex.export("anschluesse")
    assert b"VLAN" not in data and b";30;31" not in data and b"alle" not in data
    assert ex.preview(data)["rows"] == []
    ex.apply("Gerät;Anschluss;Beschriftung;VLAN untagged\nSW-1;1;Drucker;\n")
    ex.login(ALL)
    assert any(line.endswith(";30;31") for line in ex.lines("anschluesse"))
    [row] = ex.preview(data)["rows"]
    assert [change["field"] for change in row["changes"]] == ["Beschriftung"]
    ex.apply("Gerät;Anschluss;VLAN untagged;VLANs tagged\nSW-1;1;keine;keine\n")
    assert any(";SW-1;1;" in line and line.endswith(";;") for line in ex.lines("anschluesse"))


@pytest.mark.db
def test_old_entries_change_without_department(ex: Exchange) -> None:
    """Racks, Netze, übergeordnete Netze und VLANs: vorhandene behalten ihre, auch keine"""
    ex.login(ALL)
    nets = "Netz;Name;VLAN\n10.0.0.0/24;{0};20\n"
    parents = "Übergeordnetes Netz;Name\n10.0.0.0/16;{0}\n"
    vlans = "Nummer;Name\n20;{0}\n"
    racks = "Rack;Raum;Höhe (HE);Notiz\nALT;Server;42;{0}\n"
    files = (vlans, parents, nets, racks)
    ex.apply(*(text.format("Alt") for text in files))
    ex.db.add(InventoryDepartment(name=f"{PREFIX} Technik"))
    ex.db.commit()
    result = ex.apply(*(text.format("Neu") for text in files))
    assert [row["status"] for row in result["rows"]] == ["geaendert"] * 4, result["rows"]
    ex.db.rollback()
    for table in (NetVlan, NetParent, NetSubnet):
        assert ex.db.execute(select(table.name, table.department_id)).one() == ("Neu", None)
    assert ex.db.execute(select(Rack.note, Rack.department_id)).one() == ("Neu", None)


@pytest.mark.db
def test_department_is_required(ex: Exchange) -> None:
    """Auch bei eigenen Dateien, zusammen mit dem Bereich und nur für Neues"""
    ex.login(ALL)
    ex.apply(MODELS, "Rack;Raum;Höhe (HE)\nALT;Server;42\n")
    a, _ = ex.areas()
    ex.login(ALL)
    department = InventoryDepartment(name=f"{PREFIX} Technik")
    ex.db.add(department)
    ex.db.commit()
    text = "Rack;Raum;Höhe (HE);Notiz\nALT;Server;42;neu\nNEU;Server;42;\n"
    result = ex.preview(text)
    assert (result["area_missing"], result["department_missing"]) == (2, 1)
    result = ex.preview(text, area_id=a)
    assert (result["area_missing"], result["department_missing"]) == (0, 1)
    reasons = {row["title"].split(" ")[0]: row["reason"] for row in result["rows"]}
    assert reasons["ALT"] == "" and "zuständige Abteilung fehlt" in reasons["NEU"]
    ex.apply(text, area_id=a, department_id=department.id)
    found = {name: number for name, number in ex.db.execute(select(Rack.name, Rack.department_id))}
    assert found == {"ALT": None, "NEU": department.id}


@pytest.mark.db
def test_zones_and_blocks_need_a_department(ex: Exchange) -> None:
    """Ohne Bereich, aber mit Abteilung: Neue brauchen eine, vorhandene behalten ihre"""
    ex.login(ALL)
    zones, blocks = "Zone;Anbieter\n{0};{1}\n", "Block;Bezeichnung\n{0};{1}\n"
    ex.apply(zones.format("example.com", "Alt"), blocks.format("192.0.2.0/28", "Alt"))
    department = InventoryDepartment(name=f"{PREFIX} Technik")
    ex.db.add(department)
    ex.db.commit()
    files = (
        "Zone;Anbieter\nexample.com;Neu\nexample.org;\n",
        "Block;Bezeichnung\n192.0.2.0/28;Neu\n198.51.100.0/28;\n",
    )
    result = ex.preview(*files)
    assert (result["area_missing"], result["department_missing"]) == (0, 2), result["rows"]
    assert sorted(row["status"] for row in result["rows"]) == ["fehler"] * 2 + ["geaendert"] * 2
    ex.apply(*files, department_id=department.id)
    ex.db.rollback()
    found = ex.db.execute(select(NetZone.name, NetZone.provider, NetZone.department_id)).all()
    assert {tuple(row) for row in found} == {
        ("example.com", "Neu", None),
        ("example.org", "", department.id),
    }
    found = ex.db.execute(select(NetIpBlock.cidr, NetIpBlock.label, NetIpBlock.department_id)).all()
    assert {tuple(row) for row in found} == {
        ("192.0.2.0/28", "Neu", None),
        ("198.51.100.0/28", "", department.id),
    }
    # Wer schon eine hat, behält sie, auch wenn für den Import eine andere gewählt ist
    other = InventoryDepartment(name=f"{PREFIX} Büro")
    ex.db.add(other)
    ex.db.commit()
    ex.apply("Zone;Anbieter\nexample.org;B\n", department_id=other.id)
    ex.db.rollback()
    zone = ex.db.scalars(select(NetZone).where(NetZone.name == "example.org")).one()
    assert (zone.provider, zone.department_id) == ("B", department.id)


def test_fiber_columns(ex: Exchange) -> None:
    """Fasertyp an Kabeln und festen Leitungen: lesen, ändern, leeren; bei Kupfer ein Fehler."""
    ex.login(ALL)
    ex.apply(*EVERYTHING)
    run = "Feste Leitung;Von Patchfeld;Von Anschluss;Nach Patchfeld;Nach Anschluss;Anzahl;Fasertyp"
    cable = "Von Gerät;Von Anschluss;Nach Gerät;Nach Anschluss;Bezeichnung;Fasertyp"
    ends = "S-1;PF-1;1;PF-2;1;12"
    glass = "SW-1;SFP 1;SW-2;SFP 1;L-1"
    result = ex.apply(f"{run}\n{ends};singlemode os2\n", f"{cable}\n{glass};Multimode OM4\n")
    assert [row["status"] for row in result["rows"]] == ["geaendert"] * 2
    assert ex.lines("strecken")[1].endswith("Singlemode OS2")
    assert any(line.endswith("Multimode OM4") for line in ex.lines("kabel"))
    # Ohne die Spalte bleibt der Typ, ein leeres Feld nimmt ihn weg
    assert ex.preview(RUNS)["files"][0]["unchanged"] == 1
    wrong = ex.preview(f"{cable}\nSW-1;25;SW-2;1;;Glas\n")["rows"]
    assert [row["status"] for row in wrong] == ["fehler"]
    copper = ex.preview(f"{cable}\nSW-1;25;SW-2;1;;Multimode OM4\n")["rows"]
    assert copper[0]["status"] == "fehler"
    ex.apply(f"{run}\n{ends};\n")
    assert not ex.lines("strecken")[1].endswith("OS2")


@pytest.mark.db
def test_shared_devices(ex: Exchange) -> None:
    """Gemeinsam genutzt geht hin und zurück; zurück in einen Bereich nur mit „Verwalten“"""
    a, _ = ex.areas()
    ex.login(ALL)
    ex.apply(MODELS, "Rack;Raum;Höhe (HE);Bereich\nA1;Server;42;A\n")
    ex.login(["Racks.Reader", "Netz.Reader"], "rack-a")
    head = "Gerät;Modell;Rack;Unterste HE;Gemeinsam genutzt;Bereich\n"
    feld, switch = f"{PREFIX} Feld", f"{PREFIX} Switch"
    text = (
        f"PF-1;{feld};A1;5;ja;\n"
        f"PF-2;{feld};A1;6;ja;A\n"
        f"PF-3;{feld};A1;7;nein;\n"
        f"SW-1;{switch};A1;8;ja;\n"
        f"PF-4;{feld};A1;9;nein;A\n"
    )
    rows = ex.preview(head + text)["rows"]
    assert [row["status"] for row in rows] == ["neu", "fehler", "fehler", "fehler", "neu"]
    assert "nicht zugleich" in rows[1]["reason"] and "nur passive" in rows[3]["reason"]
    ex.apply(head + text)
    # Was der Export schreibt, ändert beim Einlesen nichts
    assert ex.preview(ex.export("geraete"))["rows"] == []
    # Andere Spalten ändern, ohne dass ein Bereich fehlt
    ex.apply("Gerät;Notiz;Unterste HE\nPF-1;neu;15\n")
    ex.apply("Gerät;Gemeinsam genutzt\nPF-4;ja\n")
    ex.db.rollback()
    found = {row.name: row for row in ex.db.scalars(select(RackDevice))}
    assert {name: (row.shared, row.area_id, row.unit) for name, row in found.items()} == {
        "PF-1": (True, None, 15),
        "PF-4": (True, None, 9),
    }
    take = "Gerät;Bereich\nPF-1;A\n"
    assert ex.preview(take)["rows"][0]["status"] == "fehler"
    ex.login(ALL)
    ex.apply(take)
    ex.db.rollback()
    row = ex.db.scalars(select(RackDevice).where(RackDevice.name == "PF-1")).one()
    assert (row.shared, row.area_id) == (False, a)
