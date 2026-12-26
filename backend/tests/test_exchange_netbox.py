"""CSV-Dateien aus NetBox übernehmen: erkennen, Räume zuordnen, Anschlüsse, Kabel, Strecken."""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy.orm import Session

from tests.test_admin_settings import settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_exchange import ALL, Exchange, _clean_all
from tests.test_racks import PREFIX
from werkbank.modules.exchange.csvfile import CsvFile, read_csv
from werkbank.modules.exchange.netbox import (
    Pair,
    Port,
    _guess_kind,
    _port_kind,
    _ports,
    _runs,
    kind_of,
    source_of,
)

# Kopfzeilen wie in NetBox: 3.7 bis 4.2 mit „Site“ bzw. „Rear Port“, ab 4.5 mit „Mappings“
PREFIXES = (
    "ID,Prefix,Prefix (Flat),Status,Children,VRF,Site,VLAN,Role,Description,Comments\n"
    "1,10.0.0.0/8,10.0.0.0/8,Container,2,,,,,Alles,\n"
    "2,10.0.0.0/16,10.0.0.0/16,Active,1,,Standort A,,,Übergeordnet,\n"
    "3,10.0.1.0/24,10.0.1.0/24,Active,0,Global,Standort A,Server (10),Prod,,Notiz A\n"
    "4,10.0.2.0/24,10.0.2.0/24,Active,0,Labor,Unbekannt,,,Clients,\n"
    "5,8.8.8.0/29,8.8.8.0/29,Active,0,,,,,Anschluss A,\n"
)
ADDRESSES = (
    "ID,IP Address,VRF,Status,Role,Tenant,Assigned,DNS Name,Description,Parent\n"
    "1,10.0.1.10/24,Global,Active,,,True,srv-1.example.com,Erster,SRV-1\n"
    "2,10.0.1.11/24,Global,Reserved,,,False,,,\n"
    "3,8.8.8.2/29,Global,Active,,,False,www.example.com,,\n"
)
ZONES = (
    "ID,Name,View,SOA MName,Status,Tags,Default TTL,Description\n"
    "1,example.com,_default_,ns1,Active,,3600,Haupt\n"
)
RECORDS = (
    "ID,Zone,View,Type,Name,FQDN,Value,TTL,Active,Status,Tags\n"
    "1,example.com,_default_,SOA,@,example.com.,ns1 x,,True,Active,\n"
    "2,example.com,_default_,A,www,www.example.com.,192.0.2.10,,True,Active,\n"
    "3,example.com,_default_,TXT,@,example.com.,&quot;v=spf1 -all&quot;,300,False,Inactive,\n"
    "4,example.com,_default_,TXT,lang,lang.example.com.,abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstu…,,True,,\n"
)
RACKS = (
    "ID,Name,Site,Location,Status,Role,Height,Devices,Description\n"
    "1,R1,Standort A,Server,Active,,42U,4,Hinten links\n"
    "2,R2,Standort A,Etage 1,Active,,24U,1,\n"
)
TYPES = (
    "ID,Device Type,Manufacturer,U Height,Full Depth\n"
    f"1,S-24,{PREFIX},1.0,True\n"
    f"2,Feld 24,{PREFIX},1.0,False\n"
)
DEVICES = (
    "ID,Name,Status,Site,Location,Rack,Role,Manufacturer,Type,Position,"
    "Rack face,U Height,Serial number\n"
    f"1,sw-1,Active,Standort A,Server,R1,Access Switch,{PREFIX},S-24,40.0,Front,1.0,ABC1\n"
    f"2,sw-2,Active,Standort A,Server,R1,Access Switch,{PREFIX},S-24,39.0,Rear,1.0,\n"
    f"3,pf-1,Active,Standort A,Server,R1,Verkabelung,{PREFIX},Feld 24,38.0,Front,1.0,\n"
    f"4,pf-2,Active,Standort A,Etage 1,R2,Verkabelung,{PREFIX},Feld 24,20,Front,1.0,\n"
    f"5,lose,Active,Standort A,Server,R1,Server,{PREFIX},H 1,,,2.0,\n"
    f"6,,Active,Standort A,Server,,Server,{PREFIX},H 1,,,2.0,\n"
)
INTERFACES = "ID,Name,Device,Label,Enabled,Type,PoE mode,PoE type,Description\n" + "".join(
    [
        f"{number},GigabitEthernet1/0/{number},sw-1,,True,1000BASE-T (1GE),PSE,802.3at (Type 2),\n"
        for number in range(1, 5)
    ]
    + [
        "10,GigabitEthernet1/0/5,sw-1,,True,SFP (1GE),,,Uplink\n",
        "11,Vlan10,sw-1,,True,Virtual,,,\n",
        "12,eth0,sw-2,,True,1000BASE-T (1GE),PD,,\n",
        "13,eth1,sw-2,,True,1000BASE-T (1GE),,,\n",
        "14,Mgmt,sw-2,,True,1000BASE-T (1GE),,,\n",
    ]
)
FRONT = "ID,Name,Device,Label,Type,Color,Positions,Mappings,Cable\n" + "".join(
    f"{number},{number},{device},,8P8C,,1,{number}:1,"
    f"{'P-1' if device == 'pf-1' and number == 1 else ''}\n"
    for device in ("pf-1", "pf-2")
    for number in range(1, 5)
)
REAR = "ID,Name,Device,Label,Type,Color,Positions,Mappings,Cable\n" + "".join(
    f"{number},{number},{device},,8P8C,,1,{number}:1,{f'#{90 + number}' if number < 4 else ''}\n"
    for device in ("pf-1", "pf-2")
    for number in range(1, 5)
)
CABLES = (
    "ID,Label,Termination A,Termination B,Device A,Device B,Status,Type\n"
    "80,K-1,GigabitEthernet1/0/1,eth0,sw-1,sw-2,Connected,CAT6\n"
    "81,P-1,1,eth1,pf-1,sw-2,Connected,CAT6\n"
    "91,,1,1,pf-1,pf-2,Connected,CAT6\n"
    "92,,2,2,pf-2,pf-1,Connected,CAT6\n"
    "93,,3,3,pf-1,pf-2,Connected,CAT6\n"
    '94,,"1,2",1,"sw-1,sw-1",sw-2,Connected,CAT6\n'
)
FILES = {
    "netbox_prefixes": PREFIXES,
    "netbox_IP addresses": ADDRESSES,
    "netbox_zones": ZONES,
    "netbox_records": RECORDS,
    "netbox_racks": RACKS,
    "netbox_device types": TYPES,
    "netbox_devices": DEVICES,
    "netbox_interfaces": INTERFACES,
    "netbox_front ports": FRONT,
    "netbox_rear ports": REAR,
    "netbox_cables": CABLES,
}


def _header(text: str) -> list[str]:
    return text.split("\n", 1)[0].split(",")


@pytest.mark.parametrize(
    ("name", "header", "kind"),
    [
        ("x", _header(PREFIXES), "prefixes"),
        ("x", _header(ADDRESSES), "addresses"),
        ("x", _header(ZONES), "zones"),
        ("x", _header(RECORDS), "records"),
        ("x", _header(RACKS), "racks"),
        ("x", _header(TYPES), "device_types"),
        ("x", _header(DEVICES), "devices"),
        ("x", _header(INTERFACES), "interfaces"),
        ("netbox_front ports", _header(FRONT), "front"),
        ("netbox_rear ports", _header(REAR), "rear"),
        ("netbox_Rückanschlüsse", _header(REAR), "rear"),
        ("x", ["Name", "Device", "Label", "Type", "Rear Port", "Position"], "front"),
        ("x", ["Name", "Device", "Type", "Maximum draw (W)", "Description"], "power"),
        ("x", ["Name", "Device", "Type", "Power Port", "Feed leg"], "outlets"),
        ("x", ["Name", "Device", "Type", "Speed"], "console"),
        ("x", ["ID", "Label", "Termination A", "Termination B"], "cables"),
        # Auf Deutsch
        ("x", ["Name", "Status", "Standort", "Lokation", "Rack", "Rolle", "Typ"], "devices"),
        ("x", ["Name", "Standort", "Lokation", "Status", "Höhe"], "racks"),
        ("x", ["Name", "Gerät", "Label", "Aktiviert", "Typ"], "interfaces"),
        ("x", ["Abschlusspunkt A", "Abschlusspunkt B", "Gerät A", "Gerät B"], "cables"),
        # Eigene Listen bleiben eigene
        ("x", ["Kennung", "Zone", "Name", "Typ", "Wert", "TTL", "Aktiv"], None),
        ("x", ["Kennung", "Gerät", "Modell", "Art", "Rack", "Raum"], None),
        ("x", ["Kennung", "Gerät", "Anschluss", "Art", "Seite"], None),
        ("x", ["Name", "Slug"], None),
    ],
)
def test_kind_of(name: str, header: list[str], kind: str | None) -> None:
    assert kind_of(name, header) == kind


def test_kinds_guessed() -> None:
    assert [
        _guess_kind(text) for text in ("Access Switch", "PDU", "Access Point", "ESXi", "?")
    ] == [
        "Switch",
        "Steckdosenleiste",
        "Sonstiges",
        "Server",
        "Sonstiges",
    ]
    assert _port_kind("interfaces", "10GBASE-T (10GE)") == "Kupfer"
    assert _port_kind("interfaces", "SFP+ (10GE)") == "LWL"
    assert _port_kind("interfaces", "10GBASE-SR (10GE)") == "LWL"
    assert _port_kind("interfaces", "Link Aggregation Group (LAG)") == ""
    assert _port_kind("front", "8P8C") == "Kupfer"
    assert _port_kind("front", "LC/UPC") == "LWL"


def _names(*rows: tuple[str, str]) -> dict[str, str]:
    text = "Name,Device,Type,Enabled\n" + "".join(f"{name},sw,{kind},True\n" for name, kind in rows)
    source = source_of(read_csv("x", text.encode()))
    assert source is not None
    return {name: port.name for (_, _, name), port in _ports([source]).items()}


def test_port_names() -> None:
    copper, fibre = "1000BASE-T (1GE)", "SFP+ (10GE)"
    # 1 bis 2 Kupfer, 3 bis 4 SFP: getrennt gezählt
    assert _names(("1", copper), ("2", copper), ("3", fibre), ("4", fibre)) == {
        "1": "1",
        "2": "2",
        "3": "SFP 1",
        "4": "SFP 2",
    }
    # Ab 0 gezählt, mit Lücke, ohne Nummer, zu lang für die Bezeichnung
    assert _names(("eth0", copper), ("eth2", copper)) == {"eth0": "eth 1", "eth2": "eth 2"}
    assert _names(("Management", copper)) == {"Management": "Management 1"}
    assert _names(("TwentyFiveGigabitEthernet1/0/1", fibre)) == {
        "TwentyFiveGigabitEthernet1/0/1": "TwFiGiEt1/0/ 1"
    }
    # Zu viele Gruppen für ein Gerät: alle zusammen
    many = _names(*((f"slot{letter}/1", copper) for letter in "abcdefghijklmn"))
    assert sorted(many.values(), key=lambda name: int(name.split()[1]))[-1] == "Kupfer 14"


def test_runs_joined() -> None:
    def pair(line: int, a: int, b: int, label: str = "") -> Pair:
        return Pair(line, label, "pf-1", Port("", a), "pf-2", Port("", b))

    rows = _runs([pair(2, 1, 1), pair(4, 3, 3), pair(3, 2, 2), pair(5, 5, 9, "S-9")])
    assert rows == [
        (2, ["pf-1 \u2013 pf-2", "pf-1", "1", "pf-2", "1", "3"]),
        (5, ["S-9", "pf-1", "5", "pf-2", "9", "1"]),
    ]


# --- mit Datenbank --------------------------------------------------------------------------


class NetBox(Exchange):
    @staticmethod
    def files(*files: str | bytes) -> list[dict[str, str]]:
        out = Exchange.files(*files)
        names = {text: name for name, text in FILES.items()}
        for entry, text in zip(out, files, strict=True):
            entry["name"] = f"{names.get(str(text), 'datei')}.csv"
        return out


@pytest.fixture
def nb(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[NetBox]:
    _clean_all(db_session)
    yield NetBox(db_session, client_for(make_app(settings_with_key(tmp_path))))
    _clean_all(db_session)


def _failed(result: Any) -> dict[str, str]:
    return {row["title"]: row["reason"] for row in result["rows"] if row["status"] == "fehler"}


@pytest.mark.db
def test_takes_over_everything(nb: NetBox) -> None:
    nb.login(ALL)
    files = tuple(FILES.values())
    preview = nb.preview(*files)
    assert [file["error"] for file in preview["files"]] == [""] * len(preview["files"])
    assert {file["origin"] for file in preview["files"]} >= {"Prefixe", "Geräte", "Kabel"}
    # „Server“ heißt wie der Raum, „Etage 1“ muss die Person zuordnen
    places = {place["key"]: place["room_id"] for place in preview["places"]}
    assert places == {"Standort A / Server": nb.rooms["Server"], "Standort A / Etage 1": None}
    assert {room["id"] for room in preview["rooms"]} >= {nb.rooms["Server"], nb.rooms["Verteiler"]}
    assert "Etage 1" in _failed(preview)["R2"]

    rooms = {"Standort A / Etage 1": nb.rooms["Verteiler"]}
    result = nb.apply(*files, rooms=rooms)
    assert _failed(result).keys() == {"example.com", f"{PREFIX} H 1", "sw-1,sw-1"}

    nets = nb.lines("netze")[1:]
    assert len(nets) == 2
    assert f";10.0.1.0/24;Server;10;;;Standort A, {PREFIX};" in nets[0] + ";"
    assert ";10.0.2.0/24;Clients;;;;;" in nets[1]
    assert "VRF: Labor" in nets[1]
    assert ";8.8.8.0/29;Anschluss A;;" in nb.lines("oeffentliche-bloecke")[1]
    assert ";8.8.8.2;sonstiges;www.example.com;;" in nb.lines("oeffentliche-ips")[1]
    hosts = nb.lines("ip-adressen")[1:]
    assert ";10.0.1.10;10.0.1.0/24;srv-1.example.com;vergeben;Erster" in hosts[0]
    assert ";10.0.1.11;10.0.1.0/24;aus NetBox;reserviert;" in hosts[1]
    records = nb.lines("dns-eintraege")[1:]
    assert len(records) == 2 and any(";TXT;" in line and ";300;nein;" in line for line in records)

    devices = {line.split(";")[1]: line for line in nb.lines("geraete")[1:]}
    assert ";Switch;1;nein;R1;" in devices["sw-1"] and ";40;vorn;ABC1;" in devices["sw-1"]
    assert ";39;hinten;" in devices["sw-2"]
    assert ";Patchfeld;1;ja;R2;" in devices["pf-2"] and "> Verteiler;20;" in devices["pf-2"]
    assert ";Server;2;nein;;;;" in devices["lose"]

    ports = nb.lines("anschluesse")[1:]
    assert any(";sw-1;GigabitEthernet1/0/ 4;Kupfer;vorn;;liefert;at" in line for line in ports)
    assert any("GigabitEthernet1/0/5: Uplink" in line and ";LWL;" in line for line in ports)
    assert any(";sw-2;eth 1;Kupfer;vorn;eth0;braucht;" in line for line in ports)
    cables = "\n".join(nb.lines("kabel")[1:])
    assert ";sw-1;GigabitEthernet1/0/ 1;sw-2;eth 1;K-1" in cables
    assert ";pf-1;1;sw-2;eth 2;P-1" in cables
    assert nb.lines("strecken")[1].endswith(";pf-1 \u2013 pf-2;pf-1;1;pf-2;1;3")

    # Noch einmal: nichts Neues, nur die Zeilen, die nicht gehen
    again = nb.preview(*files, rooms=rooms)
    assert [row for row in again["rows"] if row["status"] != "fehler"] == []
    failed = " ".join(row["reason"] for row in again["rows"])
    assert "kürzt lange Werte" in failed and "keinen Namen" in failed
    assert "mehr als ein Gerät je Ende" in failed
    assert len(again["rows"]) == 3


@pytest.mark.db
def test_notes_and_missing_columns(nb: NetBox) -> None:
    nb.login(ALL)
    result = nb.preview(PREFIXES, "Termination A,Termination B,Label\n1,2,x\n", REAR)
    notes = " ".join(note for file in result["files"] for note in file["notes"])
    assert "2 übergeordnete Netze ausgelassen" in notes and "Bei 1 Netz fehlt der Standort" in notes
    assert "All Data" in next(f["error"] for f in result["files"] if f["origin"] == "Kabel")
    file = {**nb.files("Name,Slug\nx,y\n")[0], "name": "netbox_sites.csv"}
    other = nb.post("/import/preview", {"files": [file]})["files"][0]
    assert "Diese Liste aus NetBox" in other["error"]
    # Ein Kabel steckt hinten an einem Patchfeld: kein Kabel, sondern eine Strecke
    cable = "ID,Label,Termination A,Termination B,Device A,Device B\n91,,1,1,pf-1,sw-1\n"
    assert "Strecke" in nb.preview(cable, REAR)["rows"][0]["reason"]
    # Modelle behalten ihre Art, auch wenn NetBox auf eine andere schließen lässt
    nb.apply(TYPES, DEVICES)
    nb.apply(f"Modell;Art\n{PREFIX} S-24;Router\n")
    assert nb.preview(TYPES)["rows"] == []


@pytest.mark.db
def test_rooms_only_with_the_right(nb: NetBox) -> None:
    """Ohne Recht auf Racks nennt die Vorschau weder Räume noch Vorschläge dafür"""
    nb.login(["Netz.Reader", "Netz.Editor"])
    result = nb.preview(RACKS, PREFIXES, rooms={"Standort A / Server": nb.rooms["Server"]})
    assert result["places"] == [] and result["rooms"] == []
    assert "fehlt dir das Recht" in result["files"][0]["error"]
    nb.preview(RACKS, rooms={"x": -1}, code=422)


def test_not_from_netbox() -> None:
    assert source_of(CsvFile(name="racks.csv", header=["Kennung", "Rack", "Raum"])) is None
