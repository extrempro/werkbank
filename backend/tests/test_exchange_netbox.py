"""CSV-Dateien aus NetBox übernehmen: erkennen, Räume zuordnen, Anschlüsse, Kabel, Strecken."""

from collections.abc import Iterator
from pathlib import Path
from time import monotonic
from typing import Any

import pytest
from sqlalchemy import update
from sqlalchemy.orm import Session

from tests.test_admin_settings import settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_exchange import ALL, Exchange, _audit, _clean_all
from tests.test_racks import PREFIX
from werkbank.modules.exchange.csvfile import CsvFile, read_csv
from werkbank.modules.exchange.netbox import (
    Pair,
    Port,
    _guess_kind,
    _port_kind,
    _ports,
    _runs,
    fiber_of,
    kind_of,
    source_of,
)
from werkbank.modules.racks.models import RackDevice, RackPortGroup

# Kopfzeilen wie in NetBox: 3.7 bis 4.2 mit „Site“ bzw. „Rear Port“, ab 4.5 mit „Mappings“
PREFIXES = (
    "ID,Prefix,Prefix (Flat),Status,Children,VRF,Site,VLAN,Role,Description,Comments\n"
    "1,10.0.0.0/8,10.0.0.0/8,Container,2,,,,,Alles,\n"
    "2,10.0.0.0/16,10.0.0.0/16,Active,1,,Standort A,,,Übergeordnet,\n"
    "3,10.0.1.0/24,10.0.1.0/24,Active,0,Global,Standort A,Server (10),Prod,,Notiz A\n"
    "4,10.0.2.0/24,10.0.2.0/24,Active,0,Labor,Unbekannt,,,Clients,\n"
    "5,8.8.8.0/29,8.8.8.0/29,Active,0,,Standort A,,,Anschluss A,\n"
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
    assert _port_kind("interfaces", "25GBASE-CR (DAC)") == "Kupfer"
    assert _port_kind("interfaces", "5GBASE-T (5GE)") == "Kupfer"
    assert _port_kind("interfaces", "Cisco StackWise-480") == "Stacking"
    assert _port_kind("interfaces", "Juniper VCP") == "Stacking"
    assert _port_kind("interfaces", "LTE") == _port_kind("interfaces", "5G") == ""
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
        (2, ["pf-1 \u2013 pf-2", "pf-1", "1", "pf-2", "1", "3", ""]),
        (5, ["S-9", "pf-1", "5", "pf-2", "9", "1", ""]),
    ]


# --- mit Datenbank --------------------------------------------------------------------------


class NetBox(Exchange):
    @staticmethod
    def files(*files: str | bytes) -> list[dict[str, str]]:
        out = Exchange.files(*files)
        names = {text: name for name, text in FILES.items()}
        for entry, text in zip(out, files, strict=True):
            guess = "netbox_front ports" if "Mappings" in str(text) else "netbox_rear ports"
            entry["name"] = f"{names.get(str(text), guess)}.csv"
        return out


@pytest.fixture
def nb(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[NetBox]:
    _clean_all(db_session)
    yield NetBox(db_session, client_for(make_app(settings_with_key(tmp_path))))
    _clean_all(db_session)


@pytest.mark.parametrize(
    ("text", "fiber"),
    [
        ("smf-os2", "Singlemode OS2"),
        ("mmf-om4", "Multimode OM4"),
        ("Multimode Fiber (OM3)", "Multimode OM3"),
        # Ohne Klasse wird nicht geraten
        ("smf", ""),
        ("Singlemode Fiber", ""),
        ("cat6a", ""),
        ("aoc", ""),
        ("", ""),
    ],
)
def test_fiber_of(text: str, fiber: str) -> None:
    assert fiber_of(text) == fiber


@pytest.mark.db
def test_takes_over_fiber_types(nb: NetBox) -> None:
    """Typ des Kabels in NetBox wird der Fasertyp, aber nur zwischen LWL-Anschlüssen"""
    nb.login(ALL)
    glass = FRONT.replace("8P8C", "LC")
    cables = (
        "ID,Label,Termination A,Termination B,Device A,Device B,Status,Type\n"
        # Ein Ende ist Kupfer
        "80,K-1,GigabitEthernet1/0/1,eth0,sw-1,sw-2,Connected,Multimode Fiber (OM4)\n"
        "81,P-1,GigabitEthernet1/0/5,1,sw-1,pf-1,Connected,Multimode Fiber (OM4)\n"
        "91,,1,1,pf-1,pf-2,Connected,Singlemode Fiber (OS2)\n"
        "92,,2,2,pf-2,pf-1,Connected,\n"
        "93,,3,3,pf-1,pf-2,Connected,Multimode Fiber (OM3)\n"
    )
    files = tuple({**FILES, "netbox_front ports": glass, "netbox_cables": cables}.values())
    rooms = {"Standort A / Etage 1": nb.rooms["Verteiler"]}
    nb.apply(*files, rooms=rooms)
    lines = nb.lines("kabel")[1:]
    assert len(lines) == 2
    assert any("K-1;" in line and line.endswith(";") for line in lines)
    assert any("P-1;Multimode OM4" in line for line in lines)
    # Verschiedene oder fehlende Typen: eine feste Leitung ohne Fasertyp, und der Import sagt es
    assert nb.lines("strecken")[1].endswith(";pf-1;1;pf-2;1;3;")
    notes = [note for file in nb.preview(*files, rooms=rooms)["files"] for note in file["notes"]]
    assert any("nicht an allen Kabeln" in note and "pf-1 \u2013 pf-2" in note for note in notes)
    # Später überall gleich: derselbe Eintrag, nur der Typ kommt dazu
    same = cables.replace("Multimode Fiber (OM3)", "Singlemode Fiber (OS2)").replace(
        "pf-2,pf-1,Connected,", "pf-2,pf-1,Connected,smf-os2"
    )
    later = tuple({**FILES, "netbox_front ports": glass, "netbox_cables": same}.values())
    rows = [r for r in nb.preview(*later, rooms=rooms)["rows"] if r["table"] == "strecken"]
    assert [(r["status"], [c["field"] for c in r["changes"]]) for r in rows] == [
        ("geaendert", ["Fasertyp"])
    ]
    # Hier geändert und in NetBox leer: Das Eingetragene bleibt
    plain = cables.replace("Multimode Fiber (OM4)", "")
    files = tuple({**FILES, "netbox_front ports": glass, "netbox_cables": plain}.values())
    again = nb.preview(*files, rooms=rooms)
    assert not [row for row in again["rows"] if row["table"] == "kabel"]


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
    assert ";8.8.8.2;sonstiges;www.example.com;;;;" in nb.lines("oeffentliche-ips")[1]
    hosts = nb.lines("ip-adressen")[1:]
    assert ";10.0.1.10;10.0.1.0/24;srv-1.example.com;;;;;vergeben;Erster" in hosts[0]
    assert ";10.0.1.11;10.0.1.0/24;aus NetBox;;;;;reserviert;" in hosts[1]
    records = nb.lines("dns-eintraege")[1:]
    assert len(records) == 2 and any(";TXT;" in line and ";300;nein;" in line for line in records)

    devices = {line.split(";")[1]: line for line in nb.lines("geraete")[1:]}
    assert ";Switch;;1;nein;R1;" in devices["sw-1"] and ";40;vorn;;ABC1;" in devices["sw-1"]
    assert ";39;hinten;" in devices["sw-2"]
    assert ";Patchfeld;;1;ja;R2;" in devices["pf-2"] and "> Verteiler;20;" in devices["pf-2"]
    assert ";Server;;2;nein;;;;" in devices["lose"]

    ports = nb.lines("anschluesse")[1:]
    assert any(";sw-1;GigabitEthernet1/0/ 4;Kupfer;vorn;;liefert;at" in line for line in ports)
    assert any("GigabitEthernet1/0/5: Uplink" in line and ";LWL;" in line for line in ports)
    assert any(";sw-2;eth 1;Kupfer;vorn;eth0;braucht;" in line for line in ports)
    cables = "\n".join(nb.lines("kabel")[1:])
    assert ";sw-1;GigabitEthernet1/0/ 1;sw-2;eth 1;K-1" in cables
    assert ";pf-1;1;sw-2;eth 2;P-1" in cables
    assert nb.lines("strecken")[1].endswith(";pf-1 \u2013 pf-2;pf-1;1;pf-2;1;3;")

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
    assert "Bei 1 Netz fehlt der Standort" in notes
    assert "1 Block kommt ohne Standort." in notes
    above = [row for row in result["rows"] if row["table"] == "uebergeordnete-netze"]
    assert [(row["title"], row["status"]) for row in above] == [
        ("10.0.0.0/8 Alles", "neu"),
        ("10.0.0.0/16 Übergeordnet", "neu"),
    ]
    assert "All Data" in next(f["error"] for f in result["files"] if f["origin"] == "Kabel")
    file = {**nb.files("Name,Slug\nx,y\n")[0], "name": "netbox_sites.csv"}
    other = nb.post("/import/preview", {"files": [file]})["files"][0]
    assert "Diese Liste aus NetBox" in other["error"]
    # Ein Kabel steckt hinten an einem Patchfeld: kein Kabel, sondern eine Strecke
    cable = "ID,Label,Termination A,Termination B,Device A,Device B\n91,,1,eth0,pf-1,sw-2\n"
    assert "feste Leitung" in nb.preview(cable, REAR, INTERFACES)["rows"][0]["reason"]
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


@pytest.mark.db
def test_ports_never_guessed(nb: NetBox) -> None:
    """Kabel stecken am richtigen Anschluss oder gar nicht"""
    nb.login(ALL)
    head = "ID,Name,Device,Label,Enabled,Type,Cable\n"
    copper = "1000BASE-T (1GE)"
    ports = head + "".join(
        f"{number}{(device[-1] == 'b' and 5) or 1},eth{number},{device},,True,{copper},"
        f"{'#9' if (device, number) in (('dev-a', 1), ('dev-b', 2)) else ''}\n"
        for device in ("dev-a", "dev-b")
        for number in range(4)
    )
    devices = "ID,Name,Site,Rack,Role,Manufacturer,Type\n" + "".join(
        f"{number},{name},Standort A,,Server,{PREFIX},H 1\n"
        for number, name in enumerate(("dev-a", "dev-b"))
    )
    cables = "ID,Label,Termination A,Termination B,Device A,Device B\n9,,eth1,eth2,dev-a,dev-b\n"
    nb.apply(devices, ports)
    # Allein sagt die Liste der Kabel nicht, dass „eth1“ hier „eth 2“ heißt
    assert "steht in keiner Datei" in nb.preview(cables)["rows"][0]["reason"]
    row = nb.preview(ports, cables)["rows"][0]
    # Die Geräte stecken in keinem Rack; gemeint sind die richtigen Anschlüsse
    assert "eingebaut" in row["reason"] or "Rack" in row["reason"], row["reason"]
    assert row["cells"][:4] == ["dev-a", "eth 2", "dev-b", "eth 3"]
    assert nb.preview(ports)["rows"] == []
    # Nur ein Teil der Anschlüsse: Die Nummern passten nicht mehr
    part = nb.preview("\n".join([ports.split("\n")[0], *ports.split("\n")[3:5], ""]), cables)
    assert {row["status"] for row in part["rows"]} == {"fehler"}
    assert "anders nummeriert" in part["rows"][0]["reason"]

    # Schnittstelle und Konsole heißen gleich: Die Spalte „Kabel“ entscheidet
    both = "ID,Name,Device,Label,Enabled,Type\n1,1,x,,True,1000BASE-T (1GE)\n"
    both += "2,1,y,,True,1000BASE-T (1GE)\n"
    console = "ID,Name,Device,Type,Speed,Cable\n1,1,x,RJ-45,,{0}\n2,1,y,RJ-45,,{0}\n"
    cable = "ID,Label,Termination A,Termination B,Device A,Device B\n7,,1,1,x,y\n"
    unsure = nb.preview(both, console.format(""), cable)["rows"]
    assert "geht aus den Dateien nicht" in unsure[-1]["reason"]
    sure = nb.preview(both, console.format("#7"), cable)["rows"][-1]
    assert sure["cells"][1] == "Konsole 1"

    # Zwei Geräte mit demselben Namen
    twice = devices + f"7,dev-a,Standort B,,Server,{PREFIX},H 1\n"
    reasons = [row["reason"] for row in nb.preview(twice, ports, cables)["rows"]]
    assert sum("mehrmals" in reason for reason in reasons) == 2 + 4 + 1


@pytest.mark.db
def test_new_port_joins_a_form_set_by_hand(nb: NetBox) -> None:
    nb.login(ALL)
    devices = f"ID,Name,Site,Rack,Role,Manufacturer,Type\n1,sw,Standort A,,Switch,{PREFIX},H 1\n"
    head = "ID,Name,Device,Label,Enabled,Type\n"

    def ports(count: int) -> str:
        return head + "".join(f"{no},Te{no},sw,,True,SFP+ (10GE)\n" for no in range(1, count + 1))

    def forms() -> list[str]:
        return [line.split(";")[9] for line in nb.lines("anschluesse")[1:]]

    nb.apply(devices, ports(2))
    assert forms() == ["SFP", "SFP"]
    nb.db.execute(update(RackPortGroup).values(plug="LC"))
    nb.db.commit()
    assert nb.preview(ports(2))["rows"] == []
    assert _failed(nb.apply(ports(3))) == {}
    assert forms() == ["LC"] * 3
    # Wo noch keine steht, füllt NetBox sie auf
    nb.db.execute(update(RackPortGroup).values(plug=""))
    nb.db.commit()
    nb.apply(ports(3))
    assert forms() == ["SFP"] * 3


@pytest.mark.db
def test_empty_changes_nothing(nb: NetBox) -> None:
    """Fehlende Spalten und leere Zellen leeren nichts; Genaueres bleibt"""
    nb.login(ALL)
    nb.apply(*FILES.values(), rooms={"Standort A / Etage 1": nb.rooms["Verteiler"]})
    nb.apply("Adresse;Zweck\n8.8.8.2;mail\n", "Adresse;Art\n10.0.1.10;gateway\n")
    nb.apply("Zone;Notiz;Standard-TTL\nexample.com;Eigene;60\n", "Netz;Name\n10.0.1.0/24;Eigen\n")
    bare = (
        f"Name,Site,Rack,Role,Manufacturer,Type\nsw-1,Standort A,R1,Switch,{PREFIX},S-24\n",
        "Prefix,Status\n10.0.1.0/24,Active\n",
        "IP Address,Status,DNS Name\n8.8.8.2/29,Active,\n10.0.1.10/24,Active,\n",
        "Name,View,SOA MName,Status\nexample.com,_default_,ns1,Active\n",
    )
    result = nb.preview(*bare)
    assert result["rows"] == [] and not any(file["error"] for file in result["files"])
    # Ohne die Liste der Racks ist offen, welches „R1“ gemeint ist
    placed = (
        f"Name,Site,Rack,Role,Manufacturer,Type,Position\nneu,Standort A,R1,X,{PREFIX},S-24,3\n"
    )
    assert "Lies auch die Racks" in nb.preview(placed)["rows"][0]["reason"]


@pytest.mark.db
def test_upright_strip_stays(nb: NetBox) -> None:
    """NetBox kennt links und rechts nicht: Erneutes Einlesen baut die Leiste nicht aus"""
    nb.login(ALL)
    nb.apply(*FILES.values(), rooms={"Standort A / Etage 1": nb.rooms["Verteiler"]})
    nb.apply(
        "Modell;Art;Höhe (HE)\nRACKTEST Leiste;Steckdosenleiste;1\n",
        "Gerät;Modell;Rack;Raum;Seite;Seitlich\npdu-1;RACKTEST Leiste;R1;Server;hinten;links\n",
    )
    row = f"7,pdu-1,Active,Standort A,Server,R1,Strom,{PREFIX},Leiste,,,0,\n"
    result = nb.preview(RACKS, DEVICES + row)
    assert not [entry for entry in result["rows"] if "pdu-1" in entry["title"]]
    assert any("seitlich ein" in note for file in result["files"] for note in file["notes"])
    nb.apply(RACKS, DEVICES + row, rooms={"Standort A / Etage 1": nb.rooms["Verteiler"]})
    nb.db.expire_all()
    strip = nb.db.query(RackDevice).filter_by(name="pdu-1").one()
    assert (strip.unit, strip.side, strip.edge) == (None, "hinten", "links")


@pytest.mark.db
def test_audit_counts_all_files(nb: NetBox) -> None:
    nb.login(ALL)
    nb.apply(TYPES, INTERFACES, FRONT, REAR, DEVICES.replace(",R1,", ",,").replace(",R2,", ",,"))
    counts = _audit(nb, "austausch.importiert")[-1].details or {}
    assert counts["listen"]["anschluesse"] == {"neu": 16, "geaendert": 0, "fehler": 0}


@pytest.mark.db
def test_hostile_files(nb: NetBox) -> None:
    nb.login(ALL)
    digits = "9" * 4500
    head = "Name,Device,Type,Enabled\n"
    spaces = "".join(f"a{' ' * 4900}b{n},x,1000BASE-T,True\n" for n in range(300))
    started = monotonic()
    nb.preview(head + spaces, head + f"{'1' * 4900},x,1000BASE-T,True\n")
    front = "Name,Device,Type,Positions,Mappings\n"
    cable = "Termination A,Termination B,Device A,Device B\n"
    nb.preview(front + f'1,a,8P8C,1,"1:{digits}"\n', cable + "1,1,a,b\n")
    nb.preview("Name,Device,Type,Rear Port,Position\n1,a,LC,1," + digits + "\n")
    nb.preview(f"Name,Site,Location,Height\n&#{digits};,Standort A,,{digits}U\n")
    # Viele Kabel am selben Rückanschluss: eines zählt
    joined = '"' + ",".join(f"r:{n}" for n in range(1, 600)) + '"'
    fronts = front + "".join(f"1,{name},LC,999,{joined}\n" for name in "ab")
    rears = "Name,Device,Type,Positions\nr,a,LC,999\nr,b,LC,999\n"
    many = nb.preview(fronts, rears, cable + "r,r,a,b\n" * 500)
    assert sum("schon ein anderes Kabel" in row["reason"] for row in many["rows"]) == 499
    # Richtungszeichen kommen auch als HTML-Zeichen nicht herein
    racks = nb.preview("Name,Site,Location,Height\nR&#8238;9,Ort&#8238;,&#7;L,42U\n")
    assert racks["places"][0]["key"] == "Ort / L" and racks["rows"][0]["title"] == "R9"
    places = "".join(f"R,S{n},,42U\n" for n in range(1001))
    nb.preview("Name,Site,Location,Height\n" + places, code=422)
    assert monotonic() - started < 20


@pytest.mark.db
def test_digest_names_the_entry(nb: NetBox) -> None:
    """Mit anderem Raum übernommen, träfe die Zeile ein anderes Rack"""
    nb.login(ALL)
    nb.rack("R1")
    nb.rack("R1", "Verteiler")
    rows, bodies = [], []
    for room in ("Server", "Verteiler"):
        bodies.append({"Standort A / Server": nb.rooms[room]})
        found = nb.preview(RACKS, rooms=bodies[-1])["rows"]
        rows.append(next(row for row in found if row["title"].startswith("R1")))
    assert rows[0]["changes"] == rows[1]["changes"] and rows[0]["digest"] != rows[1]["digest"]


def test_not_from_netbox() -> None:
    assert source_of(CsvFile(name="racks.csv", header=["Kennung", "Rack", "Raum"])) is None


@pytest.mark.db
def test_addresses_find_their_device(nb: NetBox) -> None:
    nb.login(ALL)
    nets = "Netz;Name\n10.0.1.0/24;Server\n"
    addresses = (
        "ID,IP Address,Status,Role,DNS Name,Description,Parent,Interface\n"
        "1,10.0.1.10/24,Active,,,,sw-1,Vlan10\n"
        "2,10.0.1.11/24,Active,,,,sw-1,GigabitEthernet1/0/5\n"
        "3,10.0.1.12/24,Active,,vm.example.com,,sw-2,ens18\n"
        "4,10.0.1.13/24,Active,,,,unbekannt,eth0\n"
    )
    devices = DEVICES.replace(",R1,", ",,").replace(",R2,", ",,")
    head, first, rest = devices.split("\n", 2)
    devices = f"{head},IP Address\n{first},10.0.1.10/24\n{rest}"
    preview = nb.preview(nets, TYPES, INTERFACES, devices, addresses)
    # „ens18“ hat sw-2 nicht: Das ist wohl eine virtuelle Maschine mit demselben Namen
    notes = str([file["notes"] for file in preview["files"]])
    assert "1 Adresse kommt ohne Gerät" in notes
    nb.apply(nets, TYPES, INTERFACES, devices, addresses)
    hosts = [line.split(";", 1)[1] for line in nb.lines("ip-adressen")[1:]]
    assert hosts[0].startswith("10.0.1.10;10.0.1.0/24;sw-1;;sw-1;;ja;")
    assert hosts[1].startswith("10.0.1.11;10.0.1.0/24;sw-1;;sw-1;SFP B 1;nein;")
    assert hosts[2].startswith("10.0.1.12;10.0.1.0/24;vm.example.com;;;;;")
    assert hosts[3].startswith("10.0.1.13;10.0.1.0/24;unbekannt;;;;;")
