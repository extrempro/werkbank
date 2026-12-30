"""Aktive und passive Rack-Geräte: Regel je Art, Folgen und Wechsel der Art."""

from typing import Any

import pytest
from sqlalchemy import delete, text

from tests.test_exchange import ALL, Exchange, ex
from tests.test_racks import ADMIN, EDITOR, PREFIX, World, world
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.modules.exchange.netbox import _guess_kind
from werkbank.modules.network.models import NetHost, NetSubnet
from werkbank.modules.racks.activity import PASSIVE, is_active, kind_label, rule_of
from werkbank.modules.racks.models import KINDS, RackDevice, RackModel

__all__ = ["ex", "world"]
NETZ = ["Netz.Reader"]
POWER = {"kind": "strom", "prefix": "", "count": 1, "side": "vorn", "rows": 1}
LAN = {"kind": "kupfer", "prefix": "LAN", "count": 1, "side": "vorn", "rows": 1}


# --- ohne Datenbank -------------------------------------------------------------------------


def test_rule() -> None:
    fixed = {kind for kind in KINDS if rule_of(kind) == "passiv"}
    assert (
        fixed == PASSIVE == {"patchfeld", "kassettenrahmen", "kabelfuehrung", "fachboden", "blende"}
    )
    assert rule_of("leiste") == "anschluss" and rule_of("sonstiges") == "wahl"
    for passive in (True, False):
        for network in (True, False):
            assert is_active("switch", passive=passive, network=network)
            assert not is_active("blende", passive=passive, network=network)
            assert is_active("leiste", passive=passive, network=network) is network
            assert is_active("sonstiges", passive=passive, network=network) is not passive
    assert kind_label("sonstiges", True) == "Sonstiges (passiv)"
    assert kind_label("server", True) == "Server"


@pytest.mark.parametrize(
    ("name", "kind"),
    [
        ("Blanking Panel 1U", "Blende"),
        ("Blindplatte", "Blende"),
        ("Patch Panel", "Patchfeld"),
        ("Rangierfeld", "Patchfeld"),
        ("Rangierpanel 1 HE", "Kabelführung"),
        ("Cable Management", "Kabelführung"),
        ("Fachboden", "Fachboden"),
        ("Rack Shelf", "Fachboden"),
        ("Shelf", "Fachboden"),
        ("Disk Shelf Storage", "NAS oder Speicher"),
        ("NetApp Rack Shelf", "NAS oder Speicher"),
        # Hier ist die Blende oder Kabelführung nur Beiwerk
        ("Server mit Blende", "Server"),
        ("PowerEdge (blank bezel)", "Server"),
        ("Patch Panel 24-Port with Cable Management", "Patchfeld"),
    ],
)
def test_netbox_guess(name: str, kind: str) -> None:
    assert _guess_kind(name) == kind


def test_netbox_guess_with_interfaces() -> None:
    """Ein Gerät mit Schnittstellen ist keine Blende, auch wenn es so heißt"""
    assert _guess_kind("Blende") == "Blende" and _guess_kind("Blende", bare=False) == "Sonstiges"


# --- mit Datenbank --------------------------------------------------------------------------


def model(world: World, name: str, kind: str, ports: list[Any] | None = None, **more: Any) -> int:
    body = {"name": f"{PREFIX} {name}", "kind": kind, "units": 1, "ports": ports or [], **more}
    return int(world.send("post", "/modelle", body)["id"])


def device(world: World, name: str, model_id: int, **more: Any) -> int:
    return int(world.send("post", "/geraete", {"name": name, "model_id": model_id, **more})["id"])


def host(world: World) -> int:
    subnet = NetSubnet(cidr="10.0.0.0/24", version=4, name="Verwaltung")
    world.db.add(subnet)
    world.db.flush()
    row = NetHost(subnet_id=subnet.id, address="10.0.0.5", name="srv-1")
    world.db.add(row)
    world.db.commit()
    return row.id


def edit(world: World, device_id: int, code: int = 200, **more: Any) -> Any:
    """Das Gerät mit seinen bisherigen Angaben speichern, dazu die Änderungen"""
    now = world.send("get", f"/geraete/{device_id}")["device"]
    keys = ("name", "kind", "model", "units", "half_depth")
    body = {**{key: now[key] for key in keys}, **more}
    return world.send("put", f"/geraete/{device_id}", body, code)


def listed(world: World) -> dict[str, bool]:
    return {row["name"]: row["active"] for row in world.send("get", "/geraete")["devices"]}


def bulk(world: World, ids: list[int], step: str, code: int = 200, **more: Any) -> Any:
    body = {"ids": ids, "action": "art", **more}
    return world.send("post", f"/geraete/bulk/{step}", body, code)


@pytest.mark.db
def test_shown_everywhere(world: World) -> None:
    world.login(ADMIN)
    rack = world.rack()
    place = {"rack_id": rack, "side": "vorn"}
    shelf, plain = model(world, "Boden", "fachboden"), model(world, "PDU", "leiste", [POWER])
    smart = model(world, "PDU LAN", "leiste", [POWER, LAN])
    other = model(world, "Tablett", "sonstiges", passive=True)
    device(world, "Boden", shelf, place={**place, "unit": 1})
    device(world, "PDU", plain, place={**place, "edge": "links"})
    device(world, "PDU LAN", smart, place={**place, "edge": "rechts"})
    tray = device(world, "Tablett", other, place={**place, "unit": 2})
    device(world, "Kiste", model(world, "Kiste", "sonstiges"), place={**place, "unit": 3})
    wanted = {"Boden": False, "PDU": False, "PDU LAN": True, "Tablett": False, "Kiste": True}
    assert listed(world) == wanted
    view = world.send("get", f"/raum/{world.rooms['Server']}")["racks"][0]
    shown = {row["name"]: row["active"] for row in [*view["devices"], *view["upright"]]}
    assert shown == wanted
    rows = sheet_rows(world.send("post", "/geraete/export", {}))
    column = rows[0].index("Aktiv oder passiv")
    assert {row[0]: row[column] == "aktiv" for row in rows[1:]} == wanted
    # Die Vorlage gibt ihre Wahl nur mit; am Gerät lässt sie sich ändern
    edit(world, tray, passive=False)
    assert listed(world)["Tablett"]
    history = world.send("get", f"/geraete/{tray}/verlauf")[0]["changes"]
    assert history == [{"feld": "Art", "vorher": "Sonstiges (passiv)", "nachher": "Sonstiges"}]
    kinds = {row["key"]: row["rule"] for row in world.send("get", "/modelle")["kinds"]}
    assert kinds["leiste"] == "anschluss" and kinds["blende"] == "passiv"


@pytest.mark.db
def test_choice_only_for_other(world: World) -> None:
    world.login(ADMIN)
    model_id = model(world, "Server", "server", passive=True)
    row = world.db.get_one(RackModel, model_id)
    assert not row.passive
    # Ältere geöffnete Seite schickt `passive` nicht: Die Wahl bleibt
    base = {"name": row.name, "kind": "sonstiges", "units": 1}
    path = f"/modelle/{model_id}"
    world.send("put", path, {**base, "passive": True})
    world.send("put", path, base)
    world.db.expire_all()
    assert row.passive
    tray = device(world, "Tablett", model_id)
    edit(world, tray, model="neu")
    assert not listed(world)["Tablett"]
    # Eine andere Art vergisst sie
    edit(world, tray, kind="server", passive=True)
    edit(world, tray, kind="sonstiges")
    assert listed(world)["Tablett"]


@pytest.mark.db
def test_firmware_stays_but_hides(world: World) -> None:
    world.login(ADMIN)
    server = world.device("SRV-1")
    path = f"/geraete/{server}/infos"
    world.send("put", path, {"firmware": "1.2", "maintenance_until": "2027-02-15"})
    edit(world, server, kind="fachboden")
    seen = world.send("get", f"/geraete/{server}")
    assert not seen["active"] and not seen["device"]["active"] and not seen["has_addresses"]
    assert (seen["firmware"], seen["firmware_on"]) == ("", None)
    assert seen["device"]["maintenance_until"] is None
    # Notiz ändern geht weiter, neu eintragen nicht
    world.send("put", path, {"note": "ok"})
    world.send("put", path, {"firmware": "1.2", "maintenance_until": "2027-02-15", "note": "x"})
    world.send("put", path, {"firmware": "1.3"}, 422)
    world.send("put", path, {"maintenance_until": "2028-01-01"}, 422)
    body = {"ids": [server], "action": "wartung", "until": "2028-01-01"}
    groups = world.send("post", "/geraete/bulk/preview", body)["groups"]
    assert groups[1]["reason"] == "ist passiv, hat keine Wartung"
    edit(world, server, kind="server")
    seen = world.send("get", f"/geraete/{server}")
    assert seen["firmware"] == "1.2" and seen["device"]["maintenance_until"] == "2027-02-15"


@pytest.mark.db
def test_addresses_first(world: World) -> None:
    world.login([*ADMIN, *NETZ])
    address = host(world)
    server = world.device("SRV-1")
    link = f"/geraete/{server}/adressen/intern/{address}"
    world.send("put", link, {"management": True})
    for change in ({"kind": "blende"}, {"kind": "sonstiges", "passive": True}):
        assert "Löse sie zuerst" in edit(world, server, 409, **change)["detail"]
    preview = bulk(world, [server], "preview", kind="blende")
    assert preview["affected"] == 0 and "löse sie zuerst" in preview["groups"][1]["reason"]
    assert bulk(world, [server], "apply", kind="blende")["skipped"] == 1
    edit(world, server, kind="sonstiges", passive=False)
    edit(world, server, 409, passive=True)
    world.send("delete", link)
    edit(world, server, passive=True)
    assert "Passive Geräte" in world.send("put", link, {}, 422)["detail"]
    names = [row["label"] for row in world.send("get", "/auswahl/geraete?q=SRV")]
    assert names == []


@pytest.mark.db
def test_power_strip_by_port(world: World) -> None:
    world.login([*ADMIN, *NETZ])
    address = host(world)
    strip = device(world, "PDU", model(world, "PDU", "leiste", [POWER]))
    ports = f"/geraete/{strip}/anschluesse"
    link = f"/geraete/{strip}/adressen/intern/{address}"
    world.send("put", link, {}, 422)
    # Eigene Anschlussarten sind kein Netzwerkanschluss
    world.send("put", ports, {"groups": [POWER, {**LAN, "kind": "C13", "prefix": "Dose"}]})
    assert not listed(world)["PDU"]
    world.send("put", ports, {"groups": [POWER, LAN]})
    assert listed(world)["PDU"]
    world.send("put", f"/geraete/{strip}/infos", {"firmware": "1"})
    world.send("put", link, {})
    # Der letzte Netzwerkanschluss geht erst, wenn keine Adresse mehr daran hängt
    assert "Netzwerkanschluss" in world.send("put", ports, {"groups": [POWER]}, 409)["detail"]
    world.send("delete", link)
    world.send("put", ports, {"groups": [POWER]})
    assert not listed(world)["PDU"]


@pytest.mark.db
def test_addresses_from_before(world: World) -> None:
    """Leiste ohne Netzwerkanschluss, an der schon vor dem Update eine Adresse hing"""
    world.login([*ADMIN, *NETZ])
    address = host(world)
    strip = device(world, "PDU", model(world, "PDU", "leiste", [POWER]))
    world.db.get_one(NetHost, address).rack_device_id = strip
    world.db.commit()
    link = f"/geraete/{strip}/adressen/intern/{address}"
    seen = world.send("get", f"/geraete/{strip}")
    assert len(seen["addresses"]) == 1 and not seen["has_addresses"]
    world.send("put", link, {"purpose": "Verwaltung"})
    edit(world, strip, name="PDU-1")
    groups = [POWER, {**POWER, "prefix": "B"}]
    world.send("put", f"/geraete/{strip}/anschluesse", {"groups": groups})
    edit(world, strip, 409, kind="blende")
    world.send("delete", link)
    world.send("put", link, {}, 422)


@pytest.mark.db
def test_bulk_kind(world: World) -> None:
    world.login(ADMIN)
    rack = world.rack()
    other = model(world, "Tablett", "sonstiges")
    first, second = device(world, "Boden 1", other), device(world, "Boden 2", other)
    done = device(world, "Boden 3", model(world, "Boden", "fachboden"))
    side = {"rack_id": rack, "side": "vorn", "edge": "links"}
    strip = device(world, "PDU", model(world, "PDU", "leiste", [POWER]), place=side)
    stacked = [world.device(name, "switch") for name in ("SW-1", "SW-2")]
    members = [
        {"device_id": item, "number": n, "master": n == 1} for n, item in enumerate(stacked, 1)
    ]
    world.send("post", "/stack", {"name": "S1", "members": members})
    world.send("put", f"/geraete/{first}/infos", {"firmware": "1"})
    ids = [first, second, done, strip, stacked[0]]
    preview = bulk(world, ids, "preview", kind="fachboden")
    counts = [(group["kind"], group["count"], group["reason"]) for group in preview["groups"]]
    assert counts == [
        ("aendern", 2, ""),
        ("gleich", 1, ""),
        ("nicht_moeglich", 1, "sitzt seitlich im Rack, dort gehen nur Steckdosenleisten"),
        ("nicht_moeglich", 1, "gehört zu einem Stack"),
    ]
    assert preview["samples"][0]["before"] == "Sonstiges"
    assert "bleibt gespeichert" in preview["warning"]
    result = bulk(world, ids, "apply", kind="fachboden")
    assert (result["affected"], result["unchanged"], result["skipped"]) == (2, 1, 2)
    assert not listed(world)["Boden 1"] and listed(world)["SW-1"]
    change = world.send("get", f"/geraete/{second}/verlauf")[0]["changes"]
    assert change == [{"feld": "Art", "vorher": "Sonstiges", "nachher": "Fachboden"}]
    query = world.db.query(AuditLog).filter(AuditLog.action == "rack_geraet.mehrfach_art")
    entry = query.order_by(AuditLog.id.desc()).first()
    assert entry is not None and (entry.details or {})["art"] == "Fachboden"
    assert all("(vorher Sonstiges)" in line for line in (entry.details or {})["liste"])
    # „Sonstiges“ mit Wahl, und ohne Angabe der Art geht nichts
    bulk(world, [first], "apply", kind="sonstiges", passive=True)
    assert not listed(world)["Boden 1"]
    bulk(world, [first], "preview", 422)
    bulk(world, [first], "preview", 422, kind="gibt-es-nicht")
    wrong = {"ids": [first], "action": "rolle", "value": None, "kind": "server"}
    world.send("post", "/geraete/bulk/preview", wrong, 422)


@pytest.mark.db
def test_bulk_switch_loses_vlans(world: World) -> None:
    world.login(ADMIN)
    switch = world.device("SW-1", "switch")
    # Ob VLANs eingetragen sind, verrät der Hinweis nicht: Er steht bei jedem Switch
    before = bulk(world, [switch], "preview", kind="router")["warning"]
    world.db.execute(text("UPDATE rack_ports SET vlan_all = true"))
    world.db.commit()
    assert "VLANs" in before
    assert bulk(world, [switch], "preview", kind="router")["warning"] == before
    bulk(world, [switch], "apply", kind="router")
    assert not world.db.scalar(text("SELECT count(*) FROM rack_ports WHERE vlan_all"))
    assert "VLANs an" in str(
        [row.changes for row in world.db.execute(text("SELECT changes FROM rack_history")).all()]
    )
    server = world.device("SRV-1", "server")
    assert bulk(world, [server], "preview", kind="router")["warning"] == ""


@pytest.mark.db
def test_bulk_warnings(world: World) -> None:
    """PoE fällt am Patchfeld weg; mit Netzwerkanschluss bleibt eine Leiste aktiv"""
    world.login(ADMIN)
    lan = device(world, "Mit LAN", model(world, "LAN", "server", [POWER, LAN]))
    plain = device(world, "Ohne LAN", model(world, "Strom", "server", [POWER]))
    for row in (lan, plain):
        world.send("put", f"/geraete/{row}/infos", {"firmware": "3"})
    assert bulk(world, [lan], "preview", kind="leiste")["warning"] == ""
    assert "Firmware" in bulk(world, [lan, plain], "preview", kind="leiste")["warning"]
    assert "PoE" not in bulk(world, [lan], "preview", kind="patchfeld")["warning"]
    world.db.execute(text("UPDATE rack_ports SET poe = 'liefert'"))
    world.db.commit()
    assert "PoE" in bulk(world, [lan], "preview", kind="patchfeld")["warning"]


@pytest.mark.db
def test_bulk_only_own_area(world: World) -> None:
    """Fremde Bereiche bleiben, auch ohne Umweg über die Seite; Leser dürfen gar nichts"""
    own, foreign = world.areas()
    world.login(ADMIN)
    other = model(world, "Tablett", "sonstiges")
    mine = device(world, "A", other, area_id=own)
    theirs = device(world, "B", other, area_id=foreign)
    world.login(["Racks.Reader"], "rack-a")
    assert bulk(world, [mine, theirs], "apply", kind="blende")["affected"] == 1
    world.db.expire_all()
    assert world.db.get_one(RackDevice, theirs).kind == "sonstiges"
    edit(world, theirs, 403, passive=True, area_id=own)
    world.login(["Racks.Reader"], "rack-fremd")
    bulk(world, [mine], "apply", 403, kind="server")


@pytest.mark.db
def test_csv(ex: Exchange) -> None:
    ex.login([*EDITOR, "Racks.Admin"])
    models = (
        "Modell;Art;Passiv;Höhe (HE)\n"
        f"{PREFIX} Tablett;Sonstiges;ja;1\n"
        f"{PREFIX} Kiste;Sonstiges;;1\n{PREFIX} Boden;Fachboden;;1\n"
    )
    rows = f"Gerät;Modell\nTablett;{PREFIX} Tablett\nKiste;{PREFIX} Kiste\nBoden;{PREFIX} Boden\n"
    result = ex.apply(models, rows)
    assert {row["status"] for row in result["rows"]} == {"neu"}, result["rows"]
    lines = {line.split(";")[1]: line for line in ex.lines("geraete")[1:]}
    assert ";Sonstiges;ja;1;" in lines["Tablett"] and ";Sonstiges;nein;1;" in lines["Kiste"]
    assert ";Fachboden;;1;" in lines["Boden"]
    # Rundlauf ändert nichts
    again = ex.preview(ex.export("geraete"), ex.export("modelle"))
    assert again["rows"] == [], again
    # Andere Spalten lassen die Wahl stehen, eine andere Art nimmt sie weg
    ex.apply("Gerät;Notiz\nTablett;x\n")
    assert ";Sonstiges;ja;" in next(line for line in ex.lines("geraete") if ";Tablett;" in line)
    wrong = ex.preview("Gerät;Passiv\nBoden;ja\n")["rows"][0]
    assert wrong["status"] == "fehler" and "Sonstiges" in wrong["reason"]
    ex.apply("Gerät;Art\nTablett;Blende\n")
    assert ";Blende;;1;" in next(line for line in ex.lines("geraete") if ";Tablett;" in line)
    ex.apply("Gerät;Passiv\nKiste;ja\n")
    assert ";Sonstiges;ja;" in next(line for line in ex.lines("geraete") if ";Kiste;" in line)


@pytest.mark.db
def test_export_brings_back_deleted(ex: Exchange) -> None:
    """Gelöscht und wieder eingelesen: Firmware bleibt, auch verborgene an passiven Geräten und an
    einer Leiste, deren Netzwerkanschluss erst nach dem Gerät kommt"""
    ex.login([*EDITOR, "Racks.Admin"])
    ex.apply(
        f"Modell;Art;Höhe (HE)\n{PREFIX} PDU;Steckdosenleiste;1\n{PREFIX} Server;Server;1\n",
        f"Gerät;Modell;Firmware;Wartung bis\nLeiste;{PREFIX} PDU;7.1;01.01.2031\n"
        f"Boden;{PREFIX} Server;3;01.01.2031\n",
        "Gerät;Anschluss;Art\nLeiste;LAN 1;Kupfer\n",
    )
    ex.apply("Gerät;Art\nBoden;Fachboden\n")
    # Ohne Kennung heißt: neu anlegen
    files = [
        "\n".join(
            [lines[0], *(";" + line.split(";", 1)[1] for line in lines[1:])],
        )
        for lines in (ex.lines("geraete"), ex.lines("anschluesse"))
    ]
    before = [line.split(";")[1:] for line in ex.lines("geraete")[1:]]
    ex.db.execute(delete(RackDevice).where(RackDevice.name.in_(("Leiste", "Boden"))))
    ex.db.commit()
    result = ex.apply(*files)
    assert {row["status"] for row in result["rows"]} == {"neu"}, result["rows"]
    assert [line.split(";")[1:] for line in ex.lines("geraete")[1:]] == before


@pytest.mark.db
def test_netbox_address_of_passive_device(ex: Exchange) -> None:
    """Die Adresse geht nicht verloren: Sie kommt ohne Gerät, mit Hinweis"""
    ex.login(ALL)
    files = (
        "Netz;Name\n10.0.1.0/24;Server\n",
        "ID,Device Type,Manufacturer,U Height,Full Depth\n1,PDU 8,Muster,1.0,True\n",
        "ID,Name,Status,Site,Location,Rack,Role,Manufacturer,Type,Position,Rack face,U Height,"
        "Serial number\n1,pdu-1,Active,Standort A,Server,,PDU,Muster,PDU 8,,,1.0,\n",
        "ID,Name,Device,Label,Enabled,Type,PoE mode,PoE type,Description\n"
        "1,mgmt,pdu-1,,True,Virtual,,,\n",
        "ID,IP Address,Status,Role,DNS Name,Description,Parent,Interface\n"
        "1,10.0.1.10/24,Active,,,,pdu-1,mgmt\n",
    )
    preview = ex.preview(*files)
    assert not [row for row in preview["rows"] if row["status"] == "fehler"], preview["rows"]
    assert "kommen ohne Gerät: pdu-1" in str([file["notes"] for file in preview["files"]])
    # Mit echtem Netzwerkanschluss gehört sie zum Gerät
    wired = [text.replace("Virtual", "1000BASE-T (1GE)") for text in files]
    assert "kommen ohne Gerät" not in str(ex.preview(*wired)["files"])
