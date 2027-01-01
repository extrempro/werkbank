"""„Aus NetBox holen“: Auswahl, Kabel, fehlende Rechte, Vorschau und Übernehmen."""

from base64 import b64decode, b64encode
from collections.abc import Iterator
from dataclasses import replace
from ipaddress import ip_interface, ip_network
from pathlib import Path
from typing import Any

import httpx
import pytest
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from tests.test_admin_settings import settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_exchange import ALL, NETZ, RACKS, Exchange, _audit, _clean_all
from tests.test_network import netbox_settings
from tests.test_racks import PREFIX
from werkbank.core.app_settings import NETBOX_KEY, NETZ_DNS_KEY
from werkbank.core.models import AppSetting, AuditLog, User
from werkbank.modules.exchange import netbox_api, netbox_client, netbox_fetch, netbox_nets
from werkbank.modules.exchange.csvfile import read_csv
from werkbank.modules.exchange.netbox import kind_of, source_of
from werkbank.modules.exchange.netbox_client import (
    ALL_LISTS,
    EVERYONE,
    LISTS,
    Tenants,
    missing_rights,
)
from werkbank.modules.exchange.netbox_dns import ZonesHere, fetch_zones
from werkbank.modules.exchange.netbox_fetch import fetch, search, search_missing
from werkbank.modules.exchange.netbox_nets import Here, fetch_nets
from werkbank.modules.exchange.numbers import Known, alike, look
from werkbank.modules.exchange.racks import parse_groups
from werkbank.modules.inventory.models import InventoryDepartment
from werkbank.modules.monitoring.admin import get_netbox_getter
from werkbank.modules.monitoring.netbox import (
    NetboxConfig,
    NetboxDeniedError,
    NetboxError,
    http_get,
)
from werkbank.modules.network.models import (
    NetArea,
    NetAreaGrant,
    NetHost,
    NetParent,
    NetRecord,
    NetSubnet,
    NetVlan,
    NetZone,
)
from werkbank.modules.racks.models import Rack, RackCable, RackDevice, RackModel, RackRun

CONFIG = NetboxConfig(url="https://netbox.example.com", token="t")  # noqa: S106
COPPER = {"value": "1000base-t", "label": "1000BASE-T (1GE)"}
JACK = {"value": "8p8c", "label": "8P8C"}
KINDS = {"interfaces": "dcim.interface", "front": "dcim.frontport", "rear": "dcim.rearport"}


def ref(number: int, name: str, **more: Any) -> dict[str, Any]:
    return {"id": number, "url": "https://netbox.example.com/x", "name": name, **more}


class FakeNetbox:
    """Antwortet wie die Schnittstelle von NetBox 4.2 bzw. mit `mappings` wie ab 4.5"""

    def __init__(self, *, mappings: bool = False) -> None:
        self.mappings = mappings
        self.denied: set[str] = set()
        # Listen, die diese NetBox nicht kennt
        self.gone: set[str] = set()
        self.calls: list[tuple[str, list[tuple[str, str]]]] = []
        self.page = 1000
        site, other = ref(1, "Standort A"), ref(2, "Standort B")
        rooms = {1: ref(1, "Server"), 2: ref(2, "Verteiler")}
        maker = ref(1, PREFIX)
        types = {
            1: {"id": 1, "model": "S-24", "manufacturer": maker},
            2: {"id": 2, "model": "Feld 24", "manufacturer": maker},
        }
        self.data: dict[str, list[dict[str, Any]]] = {kind: [] for kind in ALL_LISTS}
        self.data["sites"] = [site, other]
        self.data["racks"] = [
            {**ref(1, "R1"), "site": site, "location": rooms[1], "u_height": 42},
            {**ref(2, "R2"), "site": site, "location": rooms[2], "u_height": 24},
        ]
        self.data["types"] = [
            {**types[1], "u_height": 1.0, "is_full_depth": True},
            {**types[2], "u_height": 1.0, "is_full_depth": False},
            {"id": 3, "model": "Unbenutzt", "manufacturer": maker, "u_height": 4.0},
        ]

        def device(number: int, name: str | None, rack: int, unit: float, kind: int) -> None:
            self.data["devices"].append(
                {
                    **ref(number, name or ""),
                    "name": name,
                    "display": name or "S-24 (ohne)",
                    "device_type": types[kind],
                    "role": ref(1, "Access Switch" if kind == 1 else "Verkabelung"),
                    "site": site,
                    # Am Gerät steht der Ort oft nicht, nur am Rack
                    "location": None,
                    "rack": ref(rack, f"R{rack}"),
                    "position": unit,
                    "face": {"value": "front", "label": "Front"},
                    "serial": f"SN{number}",
                    "description": "",
                    "comments": "",
                }
            )

        device(1, "sw-1", 1, 40.0, 1)
        device(2, "sw-2", 2, 22.0, 1)
        device(3, "pf-1", 1, 38.0, 2)
        device(4, "pf-2", 2, 20.0, 2)
        for number in (1, 2):
            for at in range(3):
                self.port("interfaces", number * 100 + at, number, f"eth{at}", COPPER)
            self.port(
                "interfaces",
                number * 100 + 9,
                number,
                "vlan1",
                {"value": "virtual", "label": "Virtual"},
            )
        for number in (3, 4):
            for at in range(1, 4):
                self.port("rear", number * 1000 + at, number, f"R{at}", JACK)
                self.port("front", number * 100 + at, number, str(at), JACK, rear=at)
        self.cable(80, "K-1", ("interfaces", 100), ("front", 301))
        self.cable(81, "K-2", ("interfaces", 200), ("front", 401))
        self.address(1, "10.0.0.11/24", 109, primary=True)
        self.address(2, "10.0.0.12/24", 100, role="VIP")
        # Virtuelle Maschine und frei: gehören zu keinem Gerät
        self.data["addresses"] += [
            {
                "id": 3,
                "address": "10.0.0.13/24",
                "dns_name": "frei.example.com",
                "status": {"value": "active", "label": "Active"},
            },
            {
                "id": 4,
                "address": "10.0.0.14/24",
                "assigned_object_type": "virtualization.vminterface",
                "assigned_object": {**ref(100, "eth0"), "virtual_machine": ref(1, "sw-1")},
            },
        ]
        self.data["tenants"] = [ref(1, "IT"), ref(2, "Technik")]
        self.prefix(1, "10.0.0.0/16", status="container")
        self.prefix(2, "10.0.0.0/24", vlan=20, tenant=1)
        self.prefix(3, "10.0.1.0/24", tenant=2)
        # Vorlage des Switches: zwei Schnittstellen, eine virtuelle, ein Netzteil
        self.template("interfaces", 1, "eth0", COPPER)
        self.template("interfaces", 1, "eth1", COPPER, poe=True)
        self.template("interfaces", 1, "vlan1", {"value": "virtual", "label": "Virtual"})
        self.template("power", 1, "PSU1", {"value": "iec-60320-c14", "label": "C14"})
        for at in (1, 2, 3):
            self.cable(90 + at, "", ("rear", 3000 + at), ("rear", 4000 + at))

    def prefix(
        self,
        number: int,
        cidr: str,
        *,
        vlan: int = 0,
        tenant: int = 0,
        vrf: int = 0,
        status: str = "active",
    ) -> None:
        self.data["prefixes"].append(
            {
                "id": number,
                "display": cidr,
                "prefix": cidr,
                "vrf": ref(vrf, f"VRF-{vrf}") if vrf else None,
                "tenant": ref(tenant, f"T{tenant}") if tenant else None,
                "scope": ref(1, "Standort A"),
                "vlan": {**ref(vlan, "Server"), "vid": vlan} if vlan else None,
                "status": {"value": status, "label": status.title()},
                "description": f"Netz {number}",
                "comments": "",
            }
        )

    def zone(self, number: int, name: str, *, tenant: int = 0, **more: Any) -> None:
        self.data["dns_zones"].append(
            {
                **ref(number, name),
                "view": ref(1, "_default_"),
                "status": "active",
                "default_ttl": 3600,
                "tenant": ref(tenant, f"T{tenant}") if tenant else None,
                "description": "",
                "comments": "",
                **more,
            }
        )

    def record(self, number: int, zone: int, name: str, kind: str, value: str, **more: Any) -> None:
        row = {"id": number, "zone": {"id": zone}, "type": kind, "name": name, "value": value}
        self.data["dns_records"].append({**row, "ttl": None, "status": "active", **more})

    def vlan(
        self, number: int, vid: int, name: str, *, site: str = "", group: int = 0, tenant: int = 0
    ) -> None:
        self.data["vlans"].append(
            {
                "id": number,
                "vid": vid,
                "name": name,
                "site": ref(1, site) if site else None,
                "group": ref(group, f"Gruppe {group}") if group else None,
                "tenant": ref(tenant, f"T{tenant}") if tenant else None,
                "status": {"value": "active", "label": "Active"},
                "description": "",
                "comments": "",
            }
        )

    def free(self, number: int, address: str, *, tenant: int = 0, vrf: int = 0) -> None:
        """Adresse ohne Gerät"""
        self.data["addresses"].append(
            {
                "id": number,
                "address": address,
                "vrf": ref(vrf, f"VRF-{vrf}") if vrf else None,
                "tenant": ref(tenant, f"T{tenant}") if tenant else None,
                "status": {"value": "active", "label": "Active"},
            }
        )

    def tenant(self, kind: str, number: int, tenant: int) -> None:
        row = next(row for row in self.data[kind] if row["id"] == number)
        row["tenant"] = ref(tenant, f"T{tenant}")

    def template(
        self, kind: str, device_type: int, name: str, port_type: Any, *, poe: bool = False
    ) -> None:
        rows = self.data[f"{kind}_template"]
        rows.append(
            {
                **ref(len(rows) + 1, name),
                "device_type": {"id": device_type, "model": "x"},
                "type": port_type,
                "poe_mode": {"value": "pse", "label": "PSE"} if poe else None,
                "poe_type": {"value": "type2-ieee802.3at", "label": "802.3at (Type 2)"}
                if poe
                else None,
            }
        )

    def port(
        self, kind: str, number: int, device: int, name: str, port_type: Any, rear: int = 0
    ) -> None:
        owner = next(row for row in self.data["devices"] if row["id"] == device)
        row = {
            **ref(number, name),
            "label": "",
            "device": ref(device, owner["name"], display=owner["display"]),
            "type": port_type,
            "enabled": True,
            "poe_mode": {"value": "pse", "label": "PSE"} if name == "eth1" else None,
            "poe_type": {"value": "type2-ieee802.3at", "label": "802.3at (Type 2)"}
            if name == "eth1"
            else None,
            "description": "",
            "positions": 1,
            "cable": None,
        }
        if rear:
            target = device * 1000 + rear
            if self.mappings:
                row["rear_ports"] = [{"position": 1, "rear_port": target, "rear_port_position": 1}]
            else:
                row |= {"rear_port": ref(target, f"R{rear}"), "rear_port_position": 1}
        self.data[kind].append(row)

    def address(
        self, number: int, address: str, port: int, *, primary: bool = False, role: str = ""
    ) -> None:
        row = next(row for row in self.data["interfaces"] if row["id"] == port)
        self.data["addresses"].append(
            {
                "id": number,
                "address": address,
                "status": {"value": "active", "label": "Active"},
                "role": {"value": role.lower(), "label": role} if role else None,
                "dns_name": f"a{number}.example.com",
                "description": "",
                "comments": "",
                "assigned_object_type": "dcim.interface",
                "assigned_object": {key: row[key] for key in ("id", "name", "device")},
            }
        )
        if primary:
            owner = next(d for d in self.data["devices"] if d["id"] == row["device"]["id"])
            owner["primary_ip"] = {"id": number, "address": address}

    def cable(self, number: int, label: str, *ends: tuple[str, int]) -> None:
        sides = []
        for kind, port in ends:
            row = next(row for row in self.data[kind] if row["id"] == port)
            row["cable"] = {"id": number, "label": label}
            sides.append(
                [
                    {
                        "object_type": KINDS[kind],
                        "object_id": port,
                        "object": {key: row[key] for key in ("id", "name", "device")},
                    }
                ]
            )
        self.data["cables"].append(
            {"id": number, "label": label, "a_terminations": sides[0], "b_terminations": sides[1]}
            | {"type": {"value": "smf-os2", "label": "Singlemode Fiber (OS2)"}}
        )

    def _place(self, row: dict[str, Any], name: str) -> set[object]:
        """Werte eines Eintrags, die der Filter `name` vergleicht"""
        if name == "name":
            return {str(row["name"]).lower()}
        if name == "id":
            return {str(row["id"])}
        if name in ("zone_id", "view_id"):
            return {str(row[name.removesuffix("_id")]["id"])}
        if name == "tenant_id":
            return {str((row.get("tenant") or {"id": "null"})["id"])}
        if name == "device_type_id":
            return {str(row["device_type"]["id"])}
        owners = [row]
        if "a_terminations" in row:
            owners = [
                end["object"]["device"] for end in row["a_terminations"] + row["b_terminations"]
            ]
        elif "device" in row:
            owners = [row["device"]]
        elif "address" in row:
            owners = [(row.get("assigned_object") or {}).get("device") or {"id": 0}]
        if name == "device_id":
            return {str(owner["id"]) for owner in owners}
        ids = {owner["id"] for owner in owners}
        devices = owners if "rack" in row else [d for d in self.data["devices"] if d["id"] in ids]
        if "a_terminations" in row:
            # NetBox merkt sich Rack und Standort am Kabel und erneuert sie bei Umzügen nicht
            return {"veraltet"}
        if "u_height" in row:
            devices = [row]
        return {
            str(found["id"])
            for device in devices
            if (found := device.get(name.removesuffix("_id")))
        }

    def __call__(self, _: NetboxConfig, path: str, params: list[tuple[str, str]]) -> Any:
        self.calls.append((path, params))
        kind = next(kind for kind, entry in ALL_LISTS.items() if entry[0] == path)
        if kind in self.gone:
            raise NetboxError("Ist das Plugin netbox-dns installiert?")
        if kind in self.denied:
            raise NetboxDeniedError("nein")
        rows = self.data[kind]
        # Den Filter von früher kennt sie nicht mehr und übergeht ihn, wie NetBox
        options = {"limit", "offset", "fields", "exclude", "devicetype_id"}
        wanted: dict[str, set[str]] = {}
        for name, value in params:
            if name not in options:
                wanted.setdefault(name, set()).add(value.lower())
        if query := wanted.pop("q", None):
            text = next(iter(query))
            rows = [
                row for row in rows if text in str(row.get("name") or row.get("prefix")).lower()
            ]
        for name, values in wanted.items():
            if name == "parent":
                nets = [ip_network(value) for value in values]
                rows = [
                    row
                    for row in rows
                    if any(ip_interface(row["address"]).ip in net for net in nets)
                ]
                continue
            rows = [row for row in rows if self._place(row, name) & values]
        given = dict(params)
        start, limit = int(given.get("offset", 0)), min(int(given["limit"]), self.page)
        more = start + limit < len(rows)
        return {
            "count": len(rows),
            "next": "https://netbox.example.com/next" if more else None,
            "results": rows[start : start + limit],
        }


nobody = Known()
# Wer Netze lesen darf, hier ohne ein einziges
empty = Here()


def text(data: bytes) -> str:
    return data.decode("utf-8-sig")


# --- ohne Datenbank -------------------------------------------------------------------------


def test_devices_bring_only_their_own() -> None:
    netbox = FakeNetbox()
    netbox.page = 2
    found = fetch(netbox, CONFIG, "geraete", [1, 3], nobody, here=empty)
    assert list(found.counts) == [
        "Racks",
        "Gerätetypen",
        "Geräte",
        "Schnittstellen",
        "Frontanschlüsse",
        "Rückanschlüsse",
        "Kabel",
        "Prefixe",
        "IP-Adressen",
    ]
    assert found.counts["Geräte"] == 2 and found.counts["Racks"] == 1
    assert found.counts["Schnittstellen"] == 3 and found.counts["Kabel"] == 1
    assert "sw-2" not in text(found.files["netbox_schnittstellen.csv"])
    # Der Ort kommt vom Rack
    assert ";Standort A;Server;R1;" in text(found.files["netbox_geraete.csv"])
    assert "Unbenutzt" not in text(found.files["netbox_geraetetypen.csv"])
    notes = " ".join(found.notes)
    assert "3 Kabel fehlen" in notes and "nicht dabei ist: pf-2." in notes
    assert "1 virtuelle Schnittstelle" in notes
    # Kein Zugriff auf etwas anderes als die genannten Listen
    assert {path for path, _ in netbox.calls} == {
        path
        for kind, (path, _, _) in LISTS.items()
        # VLANs liest nur, wer Netze holt
        if kind not in ("tenants", "vlans", "vlan_groups")
    }


def test_neighbours_in_the_werkbank_come_along() -> None:
    found = fetch(FakeNetbox(), CONFIG, "geraete", [1], Known(unnumbered={"pf-1"}))
    assert found.counts["Geräte"] == 1 and found.counts["Kabel"] == 1
    assert found.counts["Frontanschlüsse"] == 3
    assert any("Ihre Anschlüsse sind dabei: pf-1." in note for note in found.notes)


def test_same_name_twice_is_left_out() -> None:
    netbox = FakeNetbox()
    twin = {**netbox.data["devices"][0], "id": 9, "name": "SW-1", "site": ref(2, "Standort B")}
    netbox.data["devices"].append(twin)
    for choice, ids in (("geraete", [1, 2]), ("alles", [])):
        found = fetch(netbox, CONFIG, choice, ids, nobody)  # type: ignore[arg-type]
        assert "sw-1" not in text(found.files["netbox_geraete.csv"]).lower()
        assert any("gibt es in NetBox mehrmals" in note for note in found.notes)
        assert "K-1" not in text(found.files.get("netbox_kabel.csv", b""))


def test_missing_rights_are_named_together() -> None:
    netbox = FakeNetbox()
    netbox.denied = {"racks", "cables"}
    assert missing_rights(netbox, CONFIG) == ["Racks", "Kabel"]
    with pytest.raises(NetboxError, match=r"nicht lesen: Racks, Kabel\. Gib"):
        fetch(netbox, CONFIG, "alles", [], nobody)
    with pytest.raises(NetboxError, match="nicht lesen: Racks"):
        search(netbox, CONFIG, "racks", "")
    netbox.denied = set(LISTS)
    with pytest.raises(NetboxError, match="lehnt den Token ab"):
        fetch(netbox, CONFIG, "alles", [], nobody)


def test_limits(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(netbox_client, "ROWS_MAX", 5)
    with pytest.raises(NetboxError, match="mehr als 5 Einträge"):
        fetch(FakeNetbox(), CONFIG, "alles", [], nobody)
    monkeypatch.setattr(netbox_client, "ROWS_MAX", 15)
    with pytest.raises(NetboxError, match="zu viele auf einmal"):
        fetch(FakeNetbox(), CONFIG, "alles", [], nobody)
    monkeypatch.setattr(netbox_client, "SECONDS_MAX", -1)
    with pytest.raises(NetboxError, match="braucht zu lange"):
        fetch(FakeNetbox(), CONFIG, "alles", [], nobody)


def test_odd_answers_do_not_break() -> None:
    netbox = FakeNetbox()
    netbox.data["devices"].append({"id": 7, "name": None, "display": "Ohne Namen"})
    netbox.data["cables"] += [
        {"id": 95, "label": None, "a_terminations": None, "b_terminations": ["x", {"object": 1}]},
        {
            "id": 96,
            "label": "Leitung",
            "a_terminations": netbox.data["cables"][0]["a_terminations"] * 2,
            "b_terminations": [{"object_type": "circuits.circuittermination", "object": {"id": 1}}],
        },
    ]
    netbox.data["front"][0]["rear_port"] = None
    found = fetch(netbox, CONFIG, "alles", [], nobody)
    cables = text(found.files["netbox_kabel.csv"])
    # Zwei Anschlüsse an einem Ende: Die Vorschau nennt das als Fehler
    assert "96;Leitung;sw-1, sw-1;eth0, eth0;;" in cables
    assert cables.split("\r\n")[0].endswith(";Type") and ";smf-os2" in cables
    assert text(found.files["netbox_frontanschluesse.csv"]).split("\r\n")[1].endswith(";:")
    netbox.data["devices"] = [{"id": True}, {"name": "x"}]
    assert "Geräte" not in fetch(netbox, CONFIG, "alles", [], nobody).counts


def test_search() -> None:
    found = search(FakeNetbox(), CONFIG, "geraete", "sw")
    hits = found.hits
    assert found.total == 2 and hits[0].label == "sw-1"
    assert hits[0].detail == "Standort A \u00b7 R1"
    assert [hit.label for hit in search(FakeNetbox(), CONFIG, "standorte", "").hits] == [
        "Standort A",
        "Standort B",
    ]


def _many(count: int) -> FakeNetbox:
    netbox = FakeNetbox()
    first = netbox.data["devices"][0]
    netbox.data["devices"] = [
        {**first, "id": number, "name": f"sw-{number}", "display": f"sw-{number}"}
        for number in range(1, count + 1)
    ]
    return netbox


def _offsets(netbox: FakeNetbox) -> list[str]:
    return [dict(params)["offset"] for _, params in netbox.calls]


def test_search_reads_on_past_known_devices() -> None:
    netbox = _many(450)
    known = Known(devices={number: f"hier-{number}" for number in range(1, 431)})
    found = search_missing(netbox, CONFIG, "", EVERYONE, known)
    assert [hit.id for hit in found.hits] == list(range(431, 451))
    assert (found.total, found.hidden, found.complete) == (20, 430, True)
    assert _offsets(netbox) == ["0", "200", "400"]
    # Eine NetBox, die weniger auf einmal liefert, lässt nichts aus
    netbox.calls.clear()
    netbox.page = 150
    assert search_missing(netbox, CONFIG, "", EVERYONE, known) == found
    assert _offsets(netbox) == ["0", "150", "300"]


def test_search_stops_when_there_is_enough() -> None:
    netbox = _many(450)
    found = search_missing(netbox, CONFIG, "", EVERYONE, Known(devices={1: "sw-1"}))
    assert len(found.hits) == 20 and found.hits[0].id == 2
    assert (found.total, found.hidden, found.complete) == (199, 1, False)
    assert len(netbox.calls) == 1


def test_search_has_a_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    known = Known(devices={number: f"sw-{number}" for number in range(1, 5000)})
    netbox = _many(2500)
    found = search_missing(netbox, CONFIG, "", EVERYONE, known)
    assert found.hits == [] and found.hidden == 2000 and not found.complete
    assert len(netbox.calls) == 10
    # Die Frist gilt für alle Seiten zusammen
    netbox.calls.clear()
    times = iter([0.0, 5.0, 9.0])
    monkeypatch.setattr(netbox_fetch, "monotonic", lambda: next(times))
    found = search_missing(netbox, replace(CONFIG, timeout=8), "", EVERYONE, known)
    assert len(netbox.calls) == 1 and found.hidden == 200 and not found.complete


def test_search_counts_like_netbox_when_nothing_is_hidden() -> None:
    found = search_missing(_many(450), CONFIG, "", EVERYONE, Known())
    assert (len(found.hits), found.total, found.hidden) == (20, 450, 0)


def test_search_stops_when_nobody_waits() -> None:
    netbox = _many(2500)
    known = Known(devices={number: f"sw-{number}" for number in range(1, 5000)})
    asked = iter([False, True])
    found = search_missing(netbox, CONFIG, "", EVERYONE, known, lambda: next(asked))
    assert len(netbox.calls) == 2 and not found.complete


def test_search_with_odd_pages() -> None:
    netbox = _many(450)
    known = Known(devices={number: f"sw-{number}" for number in range(1, 431)})
    calls: list[str] = []

    def odd(config: NetboxConfig, path: str, params: list[tuple[str, str]]) -> Any:
        calls.append(dict(params)["offset"])
        page = netbox(config, path, params)
        return {**page, "next": None}

    # Ohne „next“ zählt die Zahl aus NetBox
    found = search_missing(odd, CONFIG, "", EVERYONE, known)
    assert found.total == 20 and found.complete and calls == ["0", "200", "400"]

    def everything(config: NetboxConfig, path: str, params: list[tuple[str, str]]) -> Any:
        calls.append(dict(params)["offset"])
        return {"count": 450, "next": "x", "results": netbox.data["devices"]}

    # Übergeht sie „limit“ und „offset“, ist nach der ersten Wiederholung Schluss
    calls.clear()
    found = search_missing(everything, CONFIG, "", EVERYONE, known)
    assert calls == ["0", "200"] and found.hidden == 200 and not found.complete


def test_search_keeps_what_it_has() -> None:
    """Scheitert eine spätere Seite, bleiben die Treffer davor; die erste muss gelingen"""
    netbox = _many(450)
    known = Known(devices={number: f"sw-{number}" for number in range(2, 451)})

    def broken(config: NetboxConfig, path: str, params: list[tuple[str, str]]) -> Any:
        if dict(params)["offset"] != "0":
            raise NetboxError("zu langsam")
        return netbox(config, path, params)

    found = search_missing(broken, CONFIG, "", EVERYONE, known)
    assert [hit.id for hit in found.hits] == [1] and not found.complete
    netbox.denied = {"devices"}
    with pytest.raises(NetboxError, match="nicht lesen: Geräte"):
        search_missing(netbox, CONFIG, "", EVERYONE, known)


def serve(monkeypatch: pytest.MonkeyPatch, status: int, body: bytes) -> None:
    transport = httpx.MockTransport(lambda _: httpx.Response(status, content=body))
    client = httpx.Client(transport=transport)
    monkeypatch.setattr(
        "werkbank.modules.monitoring.netbox.httpx.stream",
        lambda method, url, **more: client.stream(method, url, params=more["params"]),
    )


def test_answers_of_the_server(monkeypatch: pytest.MonkeyPatch) -> None:
    serve(monkeypatch, 200, b'{"results": []}')
    assert http_get(CONFIG, "dcim/racks/", []) == {"results": []}
    monkeypatch.setattr("werkbank.modules.monitoring.netbox.PAGE_MAX_BYTES", 5)
    with pytest.raises(NetboxError, match="zu groß"):
        http_get(CONFIG, "dcim/racks/", [])
    monkeypatch.undo()
    serve(monkeypatch, 200, b"{}")
    with pytest.raises(NetboxError, match="nicht rechtzeitig"):
        http_get(replace(CONFIG, timeout=-1), "dcim/racks/", [])
    for body in (b"kein JSON", b"[" * 200_000, b"\xff"):
        serve(monkeypatch, 200, body)
        with pytest.raises(NetboxError, match="kein JSON"):
            http_get(CONFIG, "dcim/racks/", [])
    serve(monkeypatch, 403, b"")
    with pytest.raises(NetboxDeniedError):
        http_get(CONFIG, "dcim/racks/", [])
    serve(monkeypatch, 404, b"")
    with pytest.raises(NetboxError, match="Stimmt die Adresse"):
        http_get(CONFIG, "dcim/racks/", [])


def test_names_arrive_as_they_are() -> None:
    netbox = FakeNetbox()
    netbox.data["devices"][0]["name"] = "a&amp;b\x00\ud800<c>"
    found = fetch(netbox, CONFIG, "geraete", [1], nobody)
    source = source_of(read_csv("x", found.files["netbox_geraete.csv"]))
    assert source is not None and source.rows[0][1]["name"] == "a&amp;b<c>"
    # Ein Gerät ohne Namen fragt nicht nach allen
    netbox.data["devices"][0]["name"] = None
    netbox.calls.clear()
    fetch(netbox, CONFIG, "geraete", [1], nobody)
    assert ("name", "") not in [param for _, params in netbox.calls for param in params]


def test_names_that_look_the_same() -> None:
    for name in (
        "R-1",
        "r-1 ",
        "R\u20111",
        "R\u20131",
        "R\u200b-1",
        "R-\u00ad1",
        "\ufeffR-1",
        "\uff32-1",
    ):
        assert look(name) == "r-1", ascii(name)
    assert look("R 1") == look("R\u00a01") != look("R-1")
    assert alike("R-01") == alike("R 01") == alike("RO1") != alike("R-1")


def test_only_new() -> None:
    netbox = FakeNetbox()
    known = Known(devices={1: "anders", 3: "pf-1"}, racks={1: ("R1", 7), 2: ("R2", 7)})
    found = fetch(netbox, CONFIG, "alles", [], known, only_new=True)
    assert found.counts["Geräte"] == 2 and found.counts["Racks"] == 1
    # Kabel zum übernommenen Patchfeld ja, zwischen zwei übernommenen nein
    assert "K-1" not in text(found.files["netbox_kabel.csv"]) and found.counts["Kabel"] == 4
    assert any("2 Geräte sind schon übernommen" in note for note in found.notes)
    known = Known(devices={1: "a", 2: "b", 3: "c", 4: "d"}, racks={1: ("R1", 7), 2: ("R2", 7)})
    for choice, ids in (("alles", []), ("standorte", [1])):
        assert not fetch(netbox, CONFIG, choice, ids, known, only_new=True).files  # type: ignore[arg-type]


# --- mit Datenbank --------------------------------------------------------------------------


class Live(Exchange):
    netbox: FakeNetbox

    def fetch(self, art: str, *ids: int, code: int = 200, **more: Any) -> Any:
        return self.post("/netbox/holen", {"art": art, "ids": list(ids), **more}, code)

    def take(self, fetched: Any, *, rooms: dict[str, int] | None = None) -> Any:
        """Vorschau mit den geholten Dateien, alles ohne Fehler übernehmen"""
        files = [{"name": file["name"], "data": file["data"]} for file in fetched["files"]]
        body = {"files": files, "rooms": rooms or {}}
        preview = self.post("/import/preview", body)
        failed = {
            row["title"]: row["reason"] for row in preview["rows"] if row["status"] == "fehler"
        }
        assert not failed, failed
        rows = {row["key"]: row["digest"] for row in preview["rows"]}
        return self.post("/import/apply", {**body, "rows": rows}) if rows else preview


def _forget(db: Session) -> None:
    for key in (NETBOX_KEY, NETZ_DNS_KEY):
        if row := db.get(AppSetting, key):
            db.delete(row)
    db.commit()


@pytest.fixture
def live(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Live]:
    _clean_all(db_session)
    settings = settings_with_key(tmp_path)
    netbox_settings(db_session, settings)
    client = client_for(make_app(settings))
    out = Live(db_session, client)
    out.netbox = FakeNetbox(mappings=True)
    # Netz für die Adressen aus der NetBox; es kommt nicht von dort mit
    db_session.add(NetSubnet(cidr="10.0.0.0/24", version=4, name="Server"))
    db_session.commit()
    client.app.dependency_overrides[get_netbox_getter] = lambda: out.netbox  # type: ignore[attr-defined]
    yield out
    _clean_all(db_session)
    _forget(db_session)


@pytest.mark.db
@pytest.mark.parametrize("mappings", [True, False])
def test_takes_over_a_site(live: Live, mappings: bool) -> None:
    live.netbox = FakeNetbox(mappings=mappings)
    live.login(ALL)
    assert live.send("get", "/api/austausch")["netbox"] is True
    fetched = live.fetch("standorte", 1)
    result = live.take(fetched)
    assert {row["status"] for row in result["rows"]} == {"neu"}
    assert live.count(RackDevice) == 4 and live.count(RackCable) == 2 and live.count(RackRun) == 1
    cables = "\n".join(live.lines("kabel"))
    assert ";pf-1;1;sw-1;eth 1;K-1" in cables or ";sw-1;eth 1;pf-1;1;K-1" in cables
    assert ";pf-1;1;pf-2;1;3" in live.lines("strecken")[1]
    assert any("liefert;at" in line for line in live.lines("anschluesse"))
    device = live.db.scalars(select(RackDevice).where(RackDevice.name == "sw-1")).one()
    assert device.unit == 40 and device.serial == "SN1"
    # Noch einmal: nichts mehr zu tun
    assert live.take(live.fetch("alles"))["rows"] == []


@pytest.mark.db
def test_one_after_the_other(live: Live) -> None:
    """Fehlt ein Kabel, weil das andere Gerät noch nicht da ist, kommt es mit diesem"""
    live.login(ALL)
    first = live.fetch("geraete", 3)
    assert any("4 Kabel fehlen" in note for note in first["notes"])
    live.take(first)
    assert live.count(RackCable) == 0
    live.take(live.fetch("racks", 2))
    assert live.count(RackRun) == 1 and live.count(RackCable) == 1
    live.take(live.fetch("geraete", 1))
    assert live.count(RackCable) == 2


@pytest.mark.db
def test_who_may_fetch(live: Live) -> None:
    live.login(["Netz.Reader", "Racks.Reader"])
    page = live.send("get", "/api/austausch")
    assert page["netbox"] is False and page["netbox_missing"] == "recht"
    for art in ("alles", "alle_netze"):
        live.fetch(art, code=403)
    live.send("get", "/api/austausch/netbox/suche?art=tenants", code=403)
    # Wer nur Netze pflegt, holt nur Netze; umgekehrt genauso
    live.login([*NETZ, "Racks.Reader"])
    page = live.send("get", "/api/austausch")
    assert (page["netbox"], page["netbox_racks"], page["netbox_nets"]) == (True, False, True)
    live.fetch("alles", code=403)
    live.send("get", "/api/austausch/netbox/suche?art=racks", code=403)
    live.login(NETZ)
    live.fetch("alles", code=403)
    live.login(RACKS)
    page = live.send("get", "/api/austausch")
    assert page["netbox"] is True and page["netbox_missing"] == ""
    assert page["netbox_nets"] is False
    live.fetch("alle_netze", code=403)
    live.fetch("netze", 2, code=403)
    live.send("get", "/api/austausch/netbox/suche?art=netze", code=403)
    assert live.send("get", "/api/austausch/netbox/suche?art=tenants")["total"] == 2
    found = live.send("get", "/api/austausch/netbox/suche?art=racks&q=r2")
    assert found == {
        "items": [
            {
                "id": 2,
                "label": "R2",
                "detail": "Standort A \u00b7 Verteiler",
                "taken": False,
                "by_name": False,
                "unplaced": False,
                "stack": None,
            }
        ],
        "total": 1,
        "hidden": 0,
        "complete": True,
    }
    live.send("get", "/api/austausch/netbox/suche?art=alles", code=422)
    live.fetch("alles", 1, code=422)
    live.fetch("geraete", code=422)
    live.fetch("geraete", *range(1, 52), code=422)


@pytest.mark.db
def test_errors_and_audit(live: Live) -> None:
    live.login(ALL)
    live.fetch("racks", 1)
    live.netbox.denied = {"cables"}
    answer = live.fetch("alles", code=502)
    assert "nicht lesen: Kabel" in answer["detail"]
    entries = [row.details or {} for row in _audit(live, "austausch.netbox_geholt")]
    # Das Audit-Log behält auch die Einträge der anderen Tests
    entries = entries[-2:]
    assert entries[0]["art"] == "racks" and entries[0]["gewaehlt"] == 1
    assert entries[0]["listen"]["Geräte"] == 2
    assert "sw-1" not in str(entries)
    assert netbox_api.RUNNING.acquire(blocking=False)
    try:
        live.fetch("alles", code=409)
    finally:
        netbox_api.RUNNING.release()
    _forget(live.db)
    page = live.send("get", "/api/austausch")
    assert page["netbox"] is False and page["netbox_missing"] == "verbindung"
    # Wer ohnehin nicht darf, erfährt nichts über die Verbindung
    live.login(["Netz.Reader"])
    assert live.send("get", "/api/austausch")["netbox_missing"] == "recht"
    live.login(ALL)
    assert "keine Verbindung" in live.fetch("alles", code=409)["detail"]


def _failed(live: Live, art: str, *ids: int, rooms: dict[str, int] | None = None) -> dict[str, str]:
    files = [{"name": f["name"], "data": f["data"]} for f in live.fetch(art, *ids)["files"]]
    result = live.post("/import/preview", {"files": files, "rooms": rooms or {}})
    # Anschlüsse heißen dort wie ihr Gerät; das steht zuerst
    failed = [row for row in result["rows"] if row["status"] == "fehler"]
    return {row["title"]: row["reason"] for row in reversed(failed)}


@pytest.mark.db
def test_port_gone_in_netbox_moves_no_cable(live: Live) -> None:
    """Fällt in NetBox ein Anschluss weg, zählt der Rest neu. Kabel dürfen nicht mitrutschen"""
    live.login(ALL)
    live.netbox.data["cables"] = []
    live.take(live.fetch("standorte", 1))
    interfaces = live.netbox.data["interfaces"]
    live.netbox.data["interfaces"] = [row for row in interfaces if row["id"] != 100]
    live.netbox.cable(99, "Neu", ("interfaces", 101), ("front", 302))
    reasons = " ".join(_failed(live, "standorte", 1).values())
    assert "„sw-1“ sind in der Werkbank anders nummeriert" in reasons
    assert "„sw-2“" not in reasons


@pytest.mark.db
def test_racks_with_the_same_name(live: Live) -> None:
    live.login(ALL)
    live.netbox.data["racks"][1]["name"] = "R1"
    for row in live.netbox.data["devices"]:
        row["rack"]["name"] = "R1"
    server = live.rooms["Server"]
    same = {"Standort A / Server": server, "Standort A / Verteiler": server}
    failed = _failed(live, "alles", rooms=same)
    assert all("Rack „R1“ gibt es in NetBox mehrmals" in failed[name] for name in ("R1", "sw-1"))
    # In verschiedenen Räumen sind es zwei Racks
    live.take(live.fetch("alles"))
    places = {row.name: row.rack_id for row in live.db.scalars(select(RackDevice))}
    assert places["sw-1"] == places["pf-1"] != places["sw-2"] == places["pf-2"]


@pytest.mark.db
def test_console_and_console_server(live: Live) -> None:
    """Zwei Tabellen in NetBox: gleicher Name und gleiche Kennung sind dort möglich"""
    assert kind_of("netbox_konsolenserver-anschluesse.csv", ["Name", "Device", "Type", "Speed"])
    live.login(ALL)
    jack = {"value": "rj-45", "label": "RJ-45"}
    for kind in ("console", "consoleserver"):
        live.netbox.port(kind, 7, 1, "Console", jack)
    live.netbox.data["racks"][0]["comments"] = "x" * 3000
    live.take(live.fetch("racks", 1))
    lines = [line for line in live.lines("anschluesse") if ";Konsole;" in line]
    assert len(lines) == 2
    # Die lange Notiz hält das Rack nicht auf
    assert any("xxx\u2026" in line for line in live.lines("racks"))


@pytest.mark.db
def test_slow_netbox_blocks_nobody(live: Live) -> None:
    live.login(ALL)
    for _ in range(4):
        assert netbox_api.SEARCHES.acquire(blocking=False)
    try:
        live.send("get", "/api/austausch/netbox/suche?art=racks", code=503)
    finally:
        for _ in range(4):
            netbox_api.SEARCHES.release()
    live.send("get", "/api/austausch/netbox/suche?art=racks")
    # Lange Suchen haben eigene Plätze: Sie halten die kurzen nicht auf
    for _ in range(4):
        assert netbox_api.SCANS.acquire(blocking=False)
    try:
        live.send("get", "/api/austausch/netbox/suche?art=geraete&nur_neue=true", code=503)
        live.send("get", "/api/austausch/netbox/suche?art=geraete")
    finally:
        for _ in range(4):
            netbox_api.SCANS.release()


@pytest.mark.db
def test_newer_search_ends_the_older(live: Live) -> None:
    """Wer weitertippt, wartet nicht auf die Suche davor"""
    live.login(ALL)
    live.netbox.data["devices"] = _many(900).data["devices"]
    for number in range(1, 901):
        live.db.add(RackDevice(name=f"sw-{number}", kind="switch", netbox_id=number))
    live.db.commit()
    url = "/api/austausch/netbox/suche?art=geraete&nur_neue=true"
    live.netbox.calls.clear()
    # In NetBox haben alle einen Platz, hier keins: Sie gelten nicht als übernommen
    for row in live.netbox.data["devices"]:
        row["position"] = None
    assert live.send("get", url)["hidden"] == 900 and len(live.netbox.calls) == 5
    assert netbox_api.NEWEST == {}

    class Newer(dict[Any, Any]):
        """Als käme nach der ersten Seite schon die nächste Suche derselben Person"""

        def get(self, key: Any, default: Any = None) -> Any:
            return default

    live.netbox.calls.clear()
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(netbox_api, "NEWEST", Newer())
        found = live.send("get", url)
    assert len(live.netbox.calls) == 1 and found["complete"] is False


@pytest.mark.db
def test_connection_without_the_dns_plugin(live: Live, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        "werkbank.modules.monitoring.admin.netbox_status", lambda get, config: ("4.2.9", None)
    )
    live.netbox.denied = {"cables"}
    live.login(["Werkbank.Admin"])
    tested = live.send("post", "/api/admin/settings/netbox/test")
    assert tested["dns_plugin"] is None and tested["missing"] == ["Kabel"]


@pytest.mark.db
def test_addresses_come_along(live: Live) -> None:
    live.login(ALL)
    result = live.take(live.fetch("alles"))
    hosts = {line.split(";")[1]: line for line in live.lines("ip-adressen")[1:]}
    # Virtuelle Schnittstelle: Gerät ja, Anschluss nein; was zu keinem Gerät gehört, bleibt weg
    assert set(hosts) == {"10.0.0.11", "10.0.0.12"}, result
    assert ";a1.example.com;;sw-1;;ja;" in hosts["10.0.0.11"]
    assert ";a2.example.com;VIP;sw-1;eth 1;nein;" in hosts["10.0.0.12"]
    assert live.take(live.fetch("alles"))["rows"] == []
    # Eigener Zweck bleibt, wenn die Adresse noch einmal kommt
    live.apply("Adresse;Name;Zweck\n10.0.0.12;a2.example.com;Dienst\n")
    assert live.take(live.fetch("geraete", 1))["rows"] == []


@pytest.mark.db
def test_addresses_are_optional(live: Live) -> None:
    """Ohne Leserecht des Tokens oder ohne „Netz“ kommt alles andere trotzdem"""
    live.login(ALL)
    live.netbox.denied = {"addresses"}
    fetched = live.fetch("alles")
    assert any("Die IP-Adressen fehlen." in note for note in fetched["notes"])
    assert not any("ip-adressen" in file["name"] for file in fetched["files"])
    live.netbox.denied = {"addresses", "racks"}
    assert "IP-Adressen" in live.fetch("alles", code=502)["detail"]
    live.netbox.denied = set()
    live.login(RACKS)
    fetched = live.fetch("alles")
    assert not any("ip-adressen" in file["name"] for file in fetched["files"])
    assert [note for note in fetched["notes"] if "IP-Adressen" in note] == [
        "IP-Adressen fehlen: Dafür brauchst du das Recht „Netz“."
    ]
    # Auch an den Geräten steht dann keine Adresse
    assert not any(b"10.0.0." in b64decode(file["data"]) for file in fetched["files"])


@pytest.mark.db
def test_addresses_within_the_own_area(live: Live) -> None:
    """Wer nur einen Bereich pflegt, übernimmt auch dessen Adressen"""
    live.login(["Netz.Reader", "Racks.Reader"], "bereich-a")
    person = live.db.scalars(select(User.id).order_by(User.last_login_at.desc())).first()
    area = NetArea(name="Bereich A")
    live.db.add(area)
    live.db.flush()
    live.db.add(NetAreaGrant(area_id=area.id, user_id=person))
    live.db.execute(update(NetSubnet).values(area_id=area.id))
    live.db.commit()
    files = [
        {"name": file["name"], "data": file["data"]}
        for file in live.fetch("geraete", 1)["files"]
        if "ip-adressen" in file["name"]
    ]
    preview = live.post("/import/preview", {"files": files, "rooms": {}})
    assert {row["status"] for row in preview["rows"]} == {"neu"}, preview


# --- Nummer aus NetBox und gleiche Namen ------------------------------------------------------


def _preview(
    live: Live, art: str, *ids: int, choice: dict[str, Any] | None = None, **more: Any
) -> tuple[dict[str, Any], dict[str, Any]]:
    """`choice`: was beim Holen gewählt ist; `more`: was bei der Vorschau"""
    fetched = live.fetch(art, *ids, **(choice or {}))
    files = [{"name": file["name"], "data": file["data"]} for file in fetched["files"]]
    body = {"files": files, "rooms": {}, **more}
    return body, live.post("/import/preview", body)


def _apply(live: Live, body: dict[str, Any], preview: dict[str, Any]) -> Any:
    """Übernimmt, was die Oberfläche vorauswählt"""
    rows = {
        row["key"]: row["digest"]
        for row in preview["rows"]
        if row["status"] != "fehler" and not row["held"] and not row["hints"]
    }
    return live.post("/import/apply", {**body, "rows": rows})


def _device(live: Live, name: str) -> RackDevice:
    live.db.expire_all()
    return live.db.scalars(select(RackDevice).where(RackDevice.name == name)).one()


@pytest.mark.db
def test_renamed_here_and_there(live: Live) -> None:
    """Nach dem Umbenennen auf beiden Seiten kein Doppel, der Name der Werkbank bleibt"""
    live.login(ALL)
    live.take(live.fetch("racks", 1))
    device, rack = _device(live, "sw-1"), live.db.scalars(select(Rack)).one()
    assert device.netbox_id == 1 and rack.netbox_id == 1
    device.name, rack.name = "Switch A", "Rack A"
    live.db.commit()
    for row in live.netbox.data["devices"]:
        if row["id"] == 3:
            row["name"] = "pf-neu"
    for kind in ("front", "rear", "interfaces"):
        for row in live.netbox.data[kind]:
            if row["device"]["id"] == 3:
                row["device"]["name"] = "pf-neu"
    body, preview = _preview(live, "racks", 1)
    assert preview["rows"] == [] and preview["places"] == [] and preview["links"] == 0
    notes = " ".join(note for file in preview["files"] for note in file["notes"])
    assert "„sw-1“ ist hier „Switch A“" in notes and "„R1“ ist hier „Rack A“" in notes
    assert live.post("/import/apply", {**body, "rows": {}}, 422)["detail"].startswith("Es ist")
    # Das Kabel eines neuen Geräts findet die umbenannten
    body, preview = _preview(live, "geraete", 2, 4)
    assert not [row for row in preview["rows"] if row["status"] == "fehler"]
    _apply(live, body, preview)
    assert live.count(RackDevice) == 4 and live.count(Rack) == 2
    assert live.count(RackCable) == 2 and live.count(RackRun) == 1


@pytest.mark.db
def test_changes_here_are_held(live: Live) -> None:
    """Was hier geändert ist, setzt NetBox nur auf Wunsch zurück; Neues am Gerät kommt trotzdem"""
    live.login(ALL)
    cables, live.netbox.data["cables"] = live.netbox.data["cables"], []
    live.take(live.fetch("standorte", 1))
    device = _device(live, "sw-1")
    device.unit = 10
    live.db.commit()
    live.netbox.data["cables"] = cables
    body, preview = _preview(live, "standorte", 1)
    held = [row for row in preview["rows"] if row["held"]]
    assert [(row["title"], row["status"]) for row in held] == [("sw-1", "geaendert")]
    assert held[0]["changes"] == [{"field": "Unterste HE", "before": "10", "after": "40"}]
    _apply(live, body, preview)
    assert _device(live, "sw-1").unit == 10 and live.count(RackCable) == 2
    # Auf Wunsch doch
    body, preview = _preview(live, "standorte", 1)
    rows = {row["key"]: row["digest"] for row in preview["rows"]}
    live.post("/import/apply", {**body, "rows": rows})
    assert _device(live, "sw-1").unit == 40


def _take_out(live: Live, name: str, **more: Any) -> None:
    device = _device(live, name)
    device.rack_id = device.unit = None
    for key, value in more.items():
        setattr(device, key, value)
    live.db.commit()


@pytest.mark.db
@pytest.mark.parametrize("only_new", [True, False])
@pytest.mark.parametrize("numbered", [True, False])
def test_known_device_gets_its_place(live: Live, only_new: bool, numbered: bool) -> None:
    """Steht das Gerät hier in keinem Rack, kommt der Platz vorausgewählt; der Rest wartet"""
    live.login(ALL)
    live.take(live.fetch("racks", 1))
    _take_out(live, "sw-1", serial="HIER", **({} if numbered else {"netbox_id": None}))
    body, preview = _preview(live, "racks", 1, choice={"only_new": only_new})
    rows = [row for row in preview["rows"] if row["table"] == "geraete"]
    assert [(row["title"], row["status"], row["held"]) for row in rows] == [
        ("sw-1", "geaendert", False)
    ]
    assert {change["field"] for change in rows[0]["changes"]} == {"Rack", "Raum", "Unterste HE"}
    notes = [note for file in preview["files"] for note in file["notes"]]
    assert any("erst nur der Platz im Rack: sw-1" in note for note in notes)
    _apply(live, body, preview)
    device = _device(live, "sw-1")
    assert device.unit == 40 and device.rack_id and device.serial == "HIER"
    # Danach ist die Abweichung wieder eine Frage, und mit dem Haken kommt nichts mehr
    _, preview = _preview(live, "racks", 1)
    assert [row["held"] for row in preview["rows"]] == [True]
    assert not live.fetch("racks", 1, only_new=True)["files"]


@pytest.mark.db
def test_only_the_place_comes_along(live: Live) -> None:
    """Mit dem Haken kommen hier entfernte Kabel und neue Anschlüsse bekannter Geräte nicht"""
    live.login(ALL)
    live.take(live.fetch("racks", 1))
    live.db.execute(delete(RackCable))
    _take_out(live, "sw-1")
    live.netbox.port("interfaces", 150, 1, "eth7", COPPER)
    _, preview = _preview(live, "racks", 1, choice={"only_new": True})
    assert [(row["table"], row["title"]) for row in preview["rows"]] == [("geraete", "sw-1")]
    # Sonst schon, und das Kabel hängt am Platz: Ohne Rack gibt es keins
    body, preview = _preview(live, "racks", 1)
    seat = next(row for row in preview["rows"] if row["table"] == "geraete")
    cables = [row for row in preview["rows"] if row["table"] == "kabel"]
    assert cables and all(seat["key"] in row["needs"] for row in cables)
    _apply(live, body, preview)
    assert _device(live, "sw-1").unit == 40 and live.count(RackCable) == 1


@pytest.mark.db
def test_place_brings_the_chosen_area(live: Live) -> None:
    """Der gewählte Bereich gilt auch hier, sonst bliebe das Gerät ohne"""
    live.login(ALL)
    live.take(live.fetch("racks", 1))
    _take_out(live, "sw-1")
    area = NetArea(name="Bereich A")
    live.db.add(area)
    live.db.commit()
    body, preview = _preview(live, "racks", 1, choice={"only_new": True}, area_id=area.id)
    row = next(row for row in preview["rows"] if row["table"] == "geraete")
    assert "Bereich" in {change["field"] for change in row["changes"]}
    assert not any("erst nur" in note for file in preview["files"] for note in file["notes"])
    _apply(live, body, preview)
    assert _device(live, "sw-1").area_id == area.id


@pytest.mark.db
def test_place_without_a_unit_is_named(live: Live) -> None:
    """Ohne Höheneinheit in NetBox gibt es keinen Platz; das steht dabei, mit dem Namen"""
    live.login(ALL)
    live.take(live.fetch("racks", 1))
    _take_out(live, "sw-1")
    live.netbox.data["devices"][0]["position"] = None
    # Steht hier schon im Rack: Da fehlt nichts
    live.netbox.data["devices"][2]["position"] = None
    fetched = live.fetch("racks", 1, only_new=True)
    assert not fetched["files"]
    assert any("ohne Höheneinheit („Position“): sw-1." in note for note in fetched["notes"])
    _, preview = _preview(live, "racks", 1)
    assert preview["rows"] == []
    notes = [note for file in preview["files"] for note in file["notes"]]
    assert any("ohne Höheneinheit („Position“): sw-1." in note for note in notes)


@pytest.mark.db
def test_taken_place_is_refused(live: Live) -> None:
    """Auf dem Platz steht hier schon etwas: ein Fehler mit Grund, nichts wird verdrängt"""
    live.login(ALL)
    live.take(live.fetch("racks", 1))
    _take_out(live, "sw-1")
    device = _device(live, "pf-1")
    device.unit = 40
    live.db.commit()
    _, preview = _preview(live, "geraete", 1)
    row = next(row for row in preview["rows"] if row["title"] == "sw-1")
    assert row["status"] == "fehler" and "pf-1" in row["reason"]


@pytest.mark.db
def test_place_only_in_the_own_area(live: Live) -> None:
    """Ein Gerät eines anderen Bereichs bekommt auch keinen fehlenden Platz"""
    live.login(ALL)
    live.take(live.fetch("racks", 1))
    _take_out(live, "sw-1")
    areas = [NetArea(name="Bereich A"), NetArea(name="Bereich B")]
    live.db.add_all(areas)
    live.db.flush()
    live.db.execute(update(RackDevice).values(area_id=areas[0].id))
    live.db.commit()
    live.login(["Racks.Reader"], "bereich-b")
    person = live.db.scalars(select(User.id).order_by(User.last_login_at.desc())).first()
    live.db.add(NetAreaGrant(area_id=areas[1].id, user_id=person))
    live.db.commit()
    _, preview = _preview(live, "geraete", 1)
    row = next(
        row for row in preview["rows"] if row["title"] == "sw-1" and row["table"] == "geraete"
    )
    assert row["status"] == "fehler" and "nicht zu deinen Bereichen" in row["reason"]


@pytest.mark.db
def test_numbers_for_earlier_imports(live: Live) -> None:
    """Vor dieser Version Geholtes erkennt der Import einmal am Namen und merkt sich die Nummer"""
    live.login(ALL)
    live.take(live.fetch("standorte", 1))
    live.db.execute(update(RackDevice).values(netbox_id=None))
    live.db.execute(update(Rack).values(netbox_id=None))
    live.db.commit()
    before = _device(live, "sw-1").updated_at
    found = live.send("get", "/api/austausch/netbox/suche?art=geraete&q=sw-1")
    assert found["items"][0]["taken"] is True
    body, preview = _preview(live, "standorte", 1)
    assert preview["rows"] == [] and preview["links"] == 6
    assert _device(live, "sw-1").netbox_id is None
    live.post("/import/apply", {**body, "rows": {}})
    device = _device(live, "sw-1")
    assert device.netbox_id == 1 and device.updated_at == before
    assert (_audit(live, "austausch.importiert")[-1].details or {})["nummern"] == 6
    found = live.send("get", "/api/austausch/netbox/suche?art=racks")
    assert [hit["taken"] for hit in found["items"]] == [True, True]
    answer = live.post("/netbox/holen", {"art": "alles", "ids": [], "only_new": True})
    assert answer["files"] == [] and "4 Geräte sind schon übernommen" in answer["notes"][0]


@pytest.mark.db
def test_search_hides_known_devices(live: Live) -> None:
    """Übernommenes fehlt, außer der Platz im Rack fehlt hier noch"""
    live.login(ALL)
    url = "/api/austausch/netbox/suche?art=geraete"
    found = live.send("get", f"{url}&nur_neue=true")
    assert (found["total"], found["hidden"], found["complete"]) == (4, 0, True)
    live.take(live.fetch("racks", 1))
    found = live.send("get", f"{url}&nur_neue=true")
    assert [hit["label"] for hit in found["items"]] == ["sw-2", "pf-2"]
    assert (found["total"], found["hidden"]) == (2, 2)
    # Ohne Nummer aus NetBox zählt der Name
    _take_out(live, "sw-1")
    _take_out(live, "pf-1", netbox_id=None)
    found = live.send("get", f"{url}&nur_neue=true&q=-1")
    assert [(hit["label"], hit["taken"], hit["unplaced"]) for hit in found["items"]] == [
        ("sw-1", True, True),
        ("pf-1", True, True),
    ]
    assert [hit["by_name"] for hit in found["items"]] == [False, True]
    # Ohne Höheneinheit in NetBox brächte das Holen nichts
    live.netbox.data["devices"][0]["position"] = None
    found = live.send("get", f"{url}&nur_neue=true&q=sw-1")
    assert found["items"] == [] and found["hidden"] == 1
    # Selbst angelegt mit demselben Namen: Erst das Holen verknüpft es
    live.db.execute(update(RackDevice).where(RackDevice.name == "sw-1").values(netbox_id=None))
    live.db.commit()
    found = live.send("get", f"{url}&nur_neue=true&q=sw-1")
    assert [hit["by_name"] for hit in found["items"]] == [True] and found["hidden"] == 0
    # Mit Haken kommt alles
    found = live.send("get", url)
    assert found["total"] == 4 and found["hidden"] == 0
    assert [hit["taken"] for hit in found["items"]] == [True, False, True, False]
    # In übernommenen Racks können neue Geräte stecken: Sie bleiben in der Liste
    found = live.send("get", "/api/austausch/netbox/suche?art=racks&nur_neue=true")
    assert [hit["taken"] for hit in found["items"]] == [True, False]


@pytest.mark.db
def test_numbers_only_in_the_own_area(live: Live) -> None:
    """Fremde Einträge bekommen keine Nummer"""
    live.login(ALL)
    live.take(live.fetch("racks", 1))
    areas = [NetArea(name="Bereich A"), NetArea(name="Bereich B")]
    live.db.add_all(areas)
    live.db.flush()
    live.db.execute(update(RackDevice).values(netbox_id=None, area_id=areas[0].id))
    live.db.execute(update(Rack).values(netbox_id=None, area_id=areas[0].id))
    live.db.commit()
    live.login(["Racks.Reader"], "bereich-b")
    person = live.db.scalars(select(User.id).order_by(User.last_login_at.desc())).first()
    live.db.add(NetAreaGrant(area_id=areas[1].id, user_id=person))
    live.db.commit()
    # Für die Vorauswahl: Mitglied nur im eigenen
    assert live.client.get("/api/austausch").json()["own_areas"] == [
        {"id": areas[1].id, "name": "Bereich B", "member": True, "department_id": None}
    ]
    body, preview = _preview(live, "racks", 1)
    assert preview["links"] == 0
    live.post("/import/apply", {**body, "rows": {}}, 422)
    # Auch eine andere Nummer lässt sich fremden Geräten nicht geben
    live.db.execute(update(RackDevice).where(RackDevice.name == "sw-1").values(netbox_id=77))
    live.db.commit()
    _, preview = _preview(live, "racks", 1)
    row = next(
        row for row in preview["rows"] if row["title"] == "sw-1" and row["table"] == "geraete"
    )
    assert row["status"] == "fehler" and "anderer Bereich" in row["reason"]


@pytest.mark.db
def test_same_name_other_number(live: Live) -> None:
    """In NetBox gelöscht und neu angelegt oder ein anderes Gerät: Das entscheidet die Person"""
    live.login(ALL)
    live.take(live.fetch("racks", 1))
    _device(live, "sw-1").netbox_id = 77
    live.db.commit()
    body, preview = _preview(live, "racks", 1)
    row = next(row for row in preview["rows"] if row["table"] == "geraete")
    assert row["held"] and "anderen Nummer" in row["hints"][0]
    assert row["changes"] == [{"field": "NetBox-Nummer", "before": "77", "after": "1"}]
    live.post("/import/apply", {**body, "rows": {row["key"]: row["digest"]}})
    assert _device(live, "sw-1").netbox_id == 1


@pytest.mark.db
def test_name_taken_by_another_device(live: Live) -> None:
    """Hier heißt eins so wie in NetBox ein anderes: Beide bleiben weg, geraten wird nicht"""
    live.login(ALL)
    live.take(live.fetch("geraete", 1))
    _device(live, "sw-1").name = "pf-1"
    live.db.commit()
    failed = _failed(live, "geraete", 1, 3)
    assert "schon ein anderes Gerät aus NetBox" in failed["pf-1"]


@pytest.mark.db
@pytest.mark.parametrize("name", ["R\u200b1", "R\u00ad1", "\u2060R1", "\uff321"])
def test_name_only_looks_the_same(live: Live, name: str) -> None:
    """Von Hand angelegt und in NetBox mit einem unsichtbaren Zeichen: kein zweites Rack"""
    live.login(ALL)
    kind = {"kind": "Switch", "units": 1.0}
    live.db.add(Rack(room_id=live.rooms["Server"], name="R1", units=42))
    live.db.add(RackDevice(name="sw-1", **kind))
    live.db.commit()
    live.netbox.data["racks"][0]["name"] = name
    odd = "sw\u200b-1"
    for row in live.netbox.data["devices"]:
        if row["rack"]["id"] == 1:
            row["rack"]["name"] = name
    live.netbox.data["devices"][0]["name"] = odd
    for row in live.netbox.data["interfaces"]:
        if row["device"]["id"] == 1:
            row["device"]["name"] = odd
    live.take(live.fetch("geraete", 1))
    assert live.count(Rack) == 1 and live.count(RackDevice) == 1
    assert live.db.scalars(select(Rack)).one().netbox_id == 1


@pytest.mark.db
def test_similar_or_elsewhere_asks_first(live: Live) -> None:
    """Gleicher Name in einem anderen Raum oder nur ähnlich: Hinweis statt stillem Doppel"""
    live.login(ALL)
    for room, name in (("Verteiler", "R1"), ("Verteiler", "R-2")):
        live.db.add(Rack(room_id=live.rooms[room], name=name, units=42))
    live.db.add(RackDevice(name="SW 1", kind="Switch", units=1.0))
    live.db.commit()
    _, preview = _preview(live, "geraete", 1, 2)
    hints = {row["title"]: row["hints"] for row in preview["rows"] if row["hints"]}
    assert any("steht schon ein Rack „R1“" in text for text in hints["R1 (Server)"])
    assert any("steht schon ein Rack „R-2“" in text for text in hints["R2 (Verteiler)"])
    assert "schon ein Gerät „SW 1“" in hints["sw-1"][0] and "sw-2" not in hints


@pytest.mark.db
def test_new_rack_goes_where_the_others_are(live: Live) -> None:
    """Wo schon Racks aus NetBox stehen, ist der Raum für weitere gewählt"""
    live.login(ALL)
    live.netbox.data["racks"][0]["location"] = ref(9, "Anders")
    live.netbox.data["racks"][1]["location"] = ref(9, "Anders")
    place = {"Standort A / Anders": live.rooms["Verteiler"]}
    live.take(live.fetch("racks", 1), rooms=place)
    _, preview = _preview(live, "racks", 2)
    assert preview["places"][0]["room_id"] is None
    _, preview = _preview(live, "racks", 1, 2)
    assert preview["places"] == [
        {"key": "Standort A / Anders", "racks": 1, "room_id": place["Standort A / Anders"]}
    ]


@pytest.mark.db
def test_renamed_before_the_numbers(live: Live) -> None:
    """Vor dieser Version geholt und umbenannt: Geräte und Seriennummer verraten das Doppel"""
    live.login(ALL)
    live.take(live.fetch("standorte", 1))
    live.db.execute(update(RackDevice).values(netbox_id=None))
    live.db.execute(update(Rack).values(netbox_id=None))
    live.db.execute(update(Rack).where(Rack.name == "R2").values(name="Schrank 2"))
    _device(live, "sw-1").name = "Kern"
    live.db.commit()
    body, preview = _preview(live, "alles")
    hints = {row["title"]: row["hints"] for row in preview["rows"] if row["hints"]}
    assert "stehen hier schon im Rack „Schrank 2“" in hints["R2 (Verteiler)"][0]
    # Sein Platz ist belegt, der Grund nennt trotzdem das Gerät, das es wohl ist
    reasons = {row["title"]: row["reason"] for row in reversed(preview["rows"]) if row["reason"]}
    assert "Kein Platz" in reasons["sw-1"] and "Gerät „Kern“" in reasons["sw-1"]
    # Umgesetzte Geräte und Adressen, die ein anderes Gerät haben, sind nicht vorausgewählt
    changed = [row for row in preview["rows"] if row["status"] == "geaendert"]
    assert {row["title"] for row in changed} >= {"sw-2", "pf-2"}
    assert all(row["held"] for row in changed)
    _apply(live, body, preview)
    assert live.count(Rack) == 2 and live.count(RackDevice) == 4


@pytest.mark.db
def test_new_rack_does_not_carry_changes(live: Live) -> None:
    """Auch wenn das neue Rack gebraucht wird: Umsetzen und Seriennummer bleiben eine Frage"""
    live.login(ALL)
    live.take(live.fetch("geraete", 1))
    device = _device(live, "sw-1")
    device.unit, device.serial = 5, "HIER"
    live.db.commit()
    row = live.netbox.data["devices"][0]
    row["rack"], row["position"] = ref(2, "R2"), 10.0
    body, preview = _preview(live, "geraete", 1, 2)
    assert [row["title"] for row in preview["rows"] if row["held"]] == ["sw-1"]
    _apply(live, body, preview)
    assert _device(live, "sw-1").serial == "HIER" and _device(live, "sw-2").unit == 22


@pytest.mark.db
def test_place_freed_by_a_held_change(live: Live) -> None:
    """Ein neues Gerät auf dem Platz eines umgezogenen kommt nur mit dessen Umzug"""
    live.login(ALL)
    live.take(live.fetch("geraete", 1))
    live.netbox.data["devices"][0]["position"] = 10.0
    second = live.netbox.data["devices"][1]
    second["rack"], second["position"] = ref(1, "R1"), 40.0
    _, preview = _preview(live, "geraete", 1, 2)
    rows = {row["title"]: row for row in preview["rows"] if row["table"] == "geraete"}
    assert rows["sw-1"]["held"] and rows["sw-2"]["status"] == "neu"
    assert rows["sw-1"]["key"] in rows["sw-2"]["needs"]


@pytest.mark.db
def test_model_keeps_its_size(live: Live) -> None:
    """Ein neues Gerät setzt das berichtigte Modell nicht zurück und bekommt dessen Maße"""
    live.login(ALL)
    live.take(live.fetch("geraete", 1))
    live.db.execute(
        update(RackModel).where(RackModel.name.ilike("%S-24")).values(units=2, half_depth=True)
    )
    live.db.commit()
    body, preview = _preview(live, "geraete", 2)
    assert not [row for row in preview["rows"] if row["table"] == "modelle"]
    assert any("andere Maße" in note for file in preview["files"] for note in file["notes"])
    _apply(live, body, preview)
    assert _device(live, "sw-2").units == 2
    # Ohne neues Gerät steht die Abweichung da, aber nicht vorausgewählt
    _, preview = _preview(live, "geraete", 1)
    assert [row["held"] for row in preview["rows"] if row["table"] == "modelle"] == [True]


@pytest.mark.db
def test_virtual_machine_with_the_name_of_a_device(live: Live) -> None:
    """Adressen einer virtuellen Maschine bleiben bei ihr, gleich wie Geräte hier heißen"""
    live.login(ALL)
    live.take(live.fetch("geraete", 1))
    _device(live, "sw-1").name = "Switch A"
    live.db.commit()
    fetched = {file["name"]: file["data"] for file in live.fetch("geraete", 1)["files"]}
    addresses = (
        "IP Address;Status;Role;DNS Name;Description;Comments;Parent;Interface\r\n"
        "10.0.0.30/24;Active;;;;;sw-1;ens3\r\n"
        "10.0.0.31/24;Active;;;;;Switch A;eth0\r\n"
        "10.0.0.32/24;Active;;;;;sw-1;eth0\r\n"
    )
    fetched["netbox_ip-adressen.csv"] = b64encode(addresses.encode()).decode()
    files = [{"name": name, "data": data} for name, data in fetched.items()]
    preview = live.post("/import/preview", {"files": files, "rooms": {}})
    found = {
        row["title"].split(" ")[0]: {entry["field"]: entry["after"] for entry in row["changes"]}
        for row in preview["rows"]
        if row["table"] == "ip-adressen"
    }
    assert found["10.0.0.30"]["Name"] == "sw-1" and not found["10.0.0.30"].get("Gerät")
    assert not found["10.0.0.31"].get("Gerät")
    assert found["10.0.0.32"]["Gerät"] == "Switch A"


@pytest.mark.db
def test_site_of_nets_from_known_racks(live: Live) -> None:
    """Heißt der Standort in NetBox anders, verraten ihn auch schon übernommene Racks"""
    live.login(ALL)
    for row in (*live.netbox.data["racks"], *live.netbox.data["devices"]):
        row["site"] = ref(1, "Anderswo")
    live.take(live.fetch("racks", 1), rooms={"Anderswo / Server": live.rooms["Server"]})
    racks = next(f for f in live.fetch("racks", 1)["files"] if f["name"] == "netbox_racks.csv")
    nets = b64encode(b"Prefix;Status;Site\r\n10.9.0.0/24;Active;Anderswo\r\n").decode()
    files = [
        {"name": racks["name"], "data": racks["data"]},
        {"name": "netbox_prefixes.csv", "data": nets},
    ]
    preview = live.post("/import/preview", {"files": files, "rooms": {}})
    [row] = preview["rows"]
    changes = {entry["field"]: entry["after"] for entry in row["changes"]}
    assert changes["Standort"].startswith("Standort A")


@pytest.mark.db
def test_same_number_twice(live: Live) -> None:
    live.login(ALL)
    data = b"ID;Name;Site;Location;Height\r\n7;X1;Standort A;Server;42\r\n7;X2;Standort A;Server;42"
    files = [{"name": "netbox_racks.csv", "data": b64encode(data).decode()}]
    preview = live.post("/import/preview", {"files": files, "rooms": {}})
    assert "Nummer 7 aus NetBox steht schon in Zeile 2" in preview["rows"][1]["reason"]


# --- Anschlüsse der Modelle -------------------------------------------------------------------

S24 = f"{PREFIX} S-24"
S24_PORTS = "2 Kupfer (eth) [liefert at an 2]; 1 Strom (PSU) [hinten / C14]"


def _model_line(live: Live) -> str:
    return next(line for line in live.lines("modelle") if f";{S24};" in line)


def _port_names(live: Live, device: str) -> list[str]:
    lines = [line.split(";") for line in live.lines("anschluesse")]
    return [cells[2] for cells in lines if cells[1] == device]


@pytest.mark.db
def test_models_bring_their_ports(live: Live) -> None:
    live.login(ALL)
    live.take(live.fetch("geraete", 1))
    assert S24_PORTS in _model_line(live).replace('"', "")
    # Das geholte Gerät hat genau die Anschlüsse, die es in NetBox hat, nicht die der Vorlage dazu
    assert _port_names(live, "sw-1") == ["eth 1", "eth 2", "eth 3"]
    assert live.take(live.fetch("geraete", 1))["rows"] == []


@pytest.mark.db
def test_device_named_differently_than_its_model(live: Live) -> None:
    """Das zweite Gerät eines Stacks heißt an den Anschlüssen anders als die Vorlage"""
    live.login(ALL)
    live.take(live.fetch("geraete", 1))
    for row in live.netbox.data["interfaces"]:
        if row["device"]["id"] == 2:
            row["name"] = row["name"].replace("eth", "Gi2/0/")
    _apply(live, *_preview(live, "geraete", 2))
    names = _port_names(live, "sw-2")
    assert names and all(name.startswith("Gi2/0/") for name in names)


@pytest.mark.db
def test_fills_models_without_ports(live: Live) -> None:
    """Schon geholte Modelle bekommen ihre Anschlüsse beim nächsten Holen, ohne Extra-Häkchen"""
    live.login(ALL)
    live.take(live.fetch("geraete", 1))
    ours = update(RackModel).where(RackModel.name == S24)
    live.db.execute(ours.values(ports=[], units=2))
    live.db.commit()
    body, preview = _preview(live, "geraete", 1)
    row = next(row for row in preview["rows"] if row["table"] == "modelle")
    assert row["held"] is False
    assert [change["field"] for change in row["changes"]] == ["Anschlüsse"]
    # Wer nicht verwaltet, bekommt einen Hinweis statt eines Fehlers
    live.login([role for role in ALL if role != "Racks.Admin"], "rack-pflege")
    _, other = _preview(live, "geraete", 1)
    assert not [row for row in other["rows"] if row["table"] == "modelle"]
    assert any(f"noch keine Anschlüsse: {S24}." in n for f in other["files"] for n in f["notes"])
    live.login(ALL)
    _apply(live, body, preview)
    line = _model_line(live).replace('"', "")
    assert S24_PORTS in line and ";2;" in line
    # Eigene Anschlüsse am Modell bleiben
    own = [{"kind": "lwl", "prefix": "X", "count": 1, "side": "vorn", "rows": 1}]
    live.db.execute(ours.values(ports=own, units=1))
    live.db.commit()
    assert _preview(live, "geraete", 1)[1]["rows"] == []


@pytest.mark.db
def test_templates_are_optional(live: Live) -> None:
    live.login(ALL)
    live.netbox.denied = {"interfaces_template"}
    fetched = live.fetch("geraete", 1)
    assert any(
        "Neue Modelle kommen ohne Anschlüsse" in note and "Schnittstellen-Vorlagen" in note
        for note in fetched["notes"]
    )
    # Die Adressen hängen daran nicht
    assert any("ip-adressen" in file["name"] for file in fetched["files"])
    live.take(fetched)
    assert _port_names(live, "sw-1") == ["eth 1", "eth 2", "eth 3"]


def test_template_that_does_not_fit() -> None:
    netbox = FakeNetbox()
    for at in range(97):
        netbox.template("outlets", 1, f"Out {at}", {"value": "iec", "label": "C13"})
    found = fetch(netbox, CONFIG, "geraete", [1], nobody)
    assert any("Zu viele Anschlüsse für eine Vorlage" in note for note in found.notes)
    assert "Kupfer" not in text(found.files["netbox_geraetetypen.csv"])


def test_template_names_with_separators() -> None:
    netbox = FakeNetbox()
    netbox.data["interfaces_template"] = []
    for name in ("Port (a); [1", "Gi1/0/1", "Gi1/0/2"):
        netbox.template("interfaces", 1, name, COPPER)
    types = text(fetch(netbox, CONFIG, "geraete", [1], nobody).files["netbox_geraetetypen.csv"])
    groups = parse_groups(types.split('"')[1])
    assert {(group.prefix, group.count) for group in groups} == {
        ("Port a", 1),
        ("Gi1/0/", 2),
        ("PSU", 1),
    }


def test_huge_lists_do_not_block_single_devices() -> None:
    """Die Probe der Rechte liest je Liste einen Eintrag; wie viele es gibt, ist dort egal"""
    netbox = FakeNetbox()

    def many(config: NetboxConfig, path: str, params: list[tuple[str, str]]) -> Any:
        page = netbox(config, path, params)
        filtered = {name for name, _ in params} - {"limit", "offset", "fields", "exclude"}
        return page if filtered else {**page, "count": 99_999}

    assert fetch(many, CONFIG, "geraete", [1], nobody).counts["Geräte"] == 1


def test_failing_templates_do_not_stop_the_rest() -> None:
    netbox = FakeNetbox()

    def broken(config: NetboxConfig, path: str, params: list[tuple[str, str]]) -> Any:
        if "power-outlet-templates" in path and dict(params)["limit"] != "1":
            raise NetboxError("NetBox antwortet nicht.")
        return netbox(config, path, params)

    found = fetch(broken, CONFIG, "geraete", [1], nobody, here=empty)
    assert found.counts["Geräte"] == 1 and found.counts["IP-Adressen"] == 2
    assert any("ohne Anschlüsse, die Geräte mit. NetBox antwortet" in n for n in found.notes)
    # Derselbe Name zweimal: gibt es dort nicht, darf aber nichts abbrechen
    netbox.template("interfaces", 1, "eth1", {"value": "10gbase-x-sfpp", "label": "SFP+ (10GE)"})
    types = text(fetch(netbox, CONFIG, "geraete", [1], nobody).files["netbox_geraetetypen.csv"])
    assert "2 Kupfer (eth)" in types


@pytest.mark.db
@pytest.mark.parametrize("name", ["sw-2", "sw\u200b-2"])
def test_ports_of_the_device_or_of_its_model(live: Live, name: str) -> None:
    live.login(ALL)
    live.take(live.fetch("geraete", 1))
    live.netbox.data["devices"][1]["name"] = name
    # Ein unsichtbares Zeichen wird beim Speichern zum Leerzeichen
    here = name.replace("\u200b", " ")
    for row in live.netbox.data["interfaces"]:
        if row["device"]["id"] == 2:
            row["name"] = row["name"].replace("eth", "Gi2/0/")
            row["device"]["name"] = name
    body, preview = _preview(live, "geraete", 2)
    # Ohne die Zeilen der Anschlüsse: die des Modells statt gar keine
    some = [row for row in preview["rows"] if row["table"] in ("racks", "modelle", "geraete")]
    _apply(live, body, {"rows": some})
    assert _port_names(live, here) == ["eth 1", "eth 2", "PSU 1"]
    device = _device(live, here)
    live.send("delete", f"/api/racks/geraete/{device.id}")
    _apply(live, *_preview(live, "geraete", 2))
    names = _port_names(live, here)
    assert names and all(port.startswith("Gi2/0/") for port in names)


def test_poe_at_every_second_port() -> None:
    netbox = FakeNetbox()
    netbox.data["interfaces_template"] = []
    for at in range(1, 97):
        netbox.template("interfaces", 1, f"p{at}", COPPER, poe=at % 2 == 0)
    types = text(fetch(netbox, CONFIG, "geraete", [1], nobody).files["netbox_geraetetypen.csv"])
    group = parse_groups(types.split('"')[1])[0]
    assert group.count == 96 and group.poe_at(96) == ("liefert", "at") and group.poe_at(95)[0] == ""


# --- Netze, Adressen ohne Gerät und Tenants ---------------------------------------------------


def _nets(netbox: Any, *ids: int, **more: Any) -> tuple[set[str], set[str], str]:
    """Netze, Adressen und Hinweise; übergeordnete Netze: `_parents`"""
    found = fetch_nets(netbox, CONFIG, list(ids), nobody, more.pop("here", empty), **more)

    def column(title: str) -> set[str]:
        data = found.files.get(f"netbox_{title}.csv")
        rows = read_csv(title, data).rows if data else []
        return {cells[1] for _, cells in rows if cells[2] != "Container"}

    return column("prefixe"), column("ip-adressen"), " ".join(found.notes)


def _parents(netbox: Any, *ids: int, **more: Any) -> list[str]:
    found = fetch_nets(netbox, CONFIG, list(ids), nobody, more.pop("here", empty), **more)
    data = found.files.get("netbox_prefixe.csv")
    rows = read_csv("prefixe", data).rows if data else []
    return [cells[1] for _, cells in rows if cells[2] == "Container"]


def test_all_nets_with_their_addresses() -> None:
    netbox = FakeNetbox()
    netbox.free(20, "10.0.1.5/24")
    nets, addresses, notes = _nets(netbox)
    assert nets == {"10.0.0.0/24", "10.0.1.0/24"}
    assert addresses == {f"10.0.0.{at}/24" for at in (11, 12, 13, 14)} | {"10.0.1.5/24"}
    assert _parents(netbox) == ["10.0.0.0/16"] and "eigenes Netz" not in notes


def test_parents_follow_the_choice() -> None:
    netbox = FakeNetbox()
    netbox.prefix(4, "10.0.0.0/20", tenant=1)
    netbox.prefix(5, "10.0.0.0/20", vrf=7)
    netbox.prefix(6, "10.0.0.0/25", vrf=7)
    # Einzeln gewählt: nur, was darin liegt, nicht, was darum herum ist
    assert _parents(netbox, 3) == []
    assert _parents(netbox, 4) == ["10.0.0.0/20"]
    # Von der anderen VRF bleibt nur die Gliederung, ihr Netz überschneidet sich
    assert _parents(netbox) == ["10.0.0.0/16", "10.0.0.0/20", "10.0.0.0/20"]
    here = Here(parents={ip_network("10.0.0.0/16")})
    here.nets.add(ip_network("10.0.0.0/20"), True)
    assert _parents(netbox, here=here, only_new=True) == []
    notes = _nets(netbox, here=here, only_new=True)[2]
    assert "3 übergeordnete Netze stehen schon in der Werkbank" in notes


def test_parents_of_another_tenant_come_with_their_nets() -> None:
    netbox = FakeNetbox()
    netbox.data["prefixes"].clear()
    netbox.prefix(1, "10.0.0.0/16")
    netbox.prefix(2, "10.0.1.0/24", tenant=1)
    netbox.prefix(3, "10.8.0.0/16", tenant=2)
    netbox.prefix(4, "10.8.1.0/24", tenant=2)
    netbox.prefix(5, "10.9.0.0/16", tenant=1)
    netbox.prefix(6, "10.9.1.0/24", tenant=2)
    netbox.free(20, "10.0.7.7/16", tenant=1)
    one = Tenants(frozenset({1}))
    assert _parents(netbox, tenants=one) == ["10.0.0.0/16", "10.9.0.0/16"]
    notes = _nets(netbox, tenants=one)[2]
    assert "weil gewählte Netze darin liegen: 10.0.0.0/16." in notes
    assert "1 IP-Adresse fehlt ein eigenes Netz" in notes and "direkt in 10.0.0.0/16" in notes


@pytest.mark.db
def test_parents_arrive(live: Live) -> None:
    """Gliederung samt Netzen; eine Adresse direkt darin nennt ihren Grund"""
    live.login(ALL)
    live.netbox.free(20, "10.0.7.7/16")

    def look() -> tuple[dict[str, Any], dict[str, Any]]:
        files = [{key: file[key] for key in ("name", "data")} for file in fetched["files"]]
        body = {"files": files, "rooms": {}}
        rows = live.post("/import/preview", body)["rows"]
        return body, {row["title"]: row for row in rows}

    fetched = live.fetch("alle_netze")
    body, made = look()
    row = next(row for title, row in made.items() if title.startswith("10.0.0.0/16"))
    assert (row["table"], row["status"]) == ("uebergeordnete-netze", "neu")
    bare = next(row for title, row in made.items() if title.startswith("10.0.7.7"))
    assert "direkt im übergeordneten Netz 10.0.0.0/16" in bare["reason"]
    chosen = {row["key"]: row["digest"] for row in made.values() if row["status"] != "fehler"}
    live.post("/import/apply", {**body, "rows": chosen})
    assert live.db.scalars(select(NetParent.cidr)).all() == ["10.0.0.0/16"]
    # Noch einmal: nur die Adresse fehlt weiter
    fetched = live.fetch("alle_netze")
    assert set(look()[1]) == {bare["title"]}


def test_chosen_net_brings_what_is_inside() -> None:
    netbox = FakeNetbox()
    netbox.free(20, "10.0.1.5/24")
    assert _nets(netbox, 3)[:2] == ({"10.0.1.0/24"}, {"10.0.1.5/24"})
    # Ein übergeordnetes steht für alles darin
    assert _nets(netbox, 1)[0] == {"10.0.0.0/24", "10.0.1.0/24"}
    with pytest.raises(NetboxError, match="nicht mehr"):
        _nets(netbox, 99)


def test_same_addresses_in_another_vrf_stay_out() -> None:
    netbox = FakeNetbox()
    netbox.prefix(4, "10.0.1.0/24", vrf=7)
    netbox.prefix(5, "10.0.1.0/25", vrf=7)
    netbox.free(20, "10.0.1.5/24")
    netbox.free(21, "10.0.1.6/24", vrf=7)
    # Das kleinere Netz der anderen VRF macht dieses nicht zum übergeordneten
    assert _nets(netbox, 3)[:2] == ({"10.0.1.0/24"}, {"10.0.1.5/24"})
    assert _nets(netbox, 4)[:2] == ({"10.0.1.0/25"}, {"10.0.1.6/24"})


def test_overlapping_vrfs_leave_one_net() -> None:
    """Sonst lägen die Adressen der einen VRF danach im Netz der anderen"""
    netbox = FakeNetbox()
    netbox.prefix(4, "10.0.1.0/24", vrf=7)
    netbox.prefix(5, "10.0.0.0/23", vrf=8)
    netbox.free(20, "10.0.1.5/24")
    netbox.free(21, "10.0.1.6/24", vrf=7)
    netbox.free(22, "10.0.1.7/24", vrf=8)
    nets, addresses, notes = _nets(netbox)
    assert nets == {"10.0.0.0/24", "10.0.1.0/24"}
    assert "10.0.1.5/24" in addresses and not addresses & {"10.0.1.6/24", "10.0.1.7/24"}
    assert "2 Netze bleiben mit 2 Adressen weg" in notes
    assert "10.0.0.0/23 (VRF-8), 10.0.1.0/24 (VRF-7)" in notes
    # Einzeln gewählt geht es
    assert _nets(netbox, 5)[:2] == ({"10.0.0.0/23"}, {"10.0.1.7/24"})


@pytest.mark.parametrize("single_max", [400, 0])
def test_tenant_of_a_parent_net(single_max: int, monkeypatch: pytest.MonkeyPatch) -> None:
    """Eine Adresse kann direkt in einem übergeordneten Netz liegen und hat dann dessen Tenant"""
    monkeypatch.setattr(netbox_nets, "SINGLE_MAX", single_max)
    netbox = FakeNetbox()
    netbox.data["prefixes"].clear()
    netbox.prefix(1, "10.0.0.0/16", tenant=1)
    netbox.prefix(2, "10.0.1.0/24", tenant=2)
    netbox.free(20, "10.0.5.5/16")
    netbox.free(21, "10.0.1.5/24")
    addresses = _nets(netbox, tenants=Tenants(frozenset({1})))[1]
    assert "10.0.5.5/16" in addresses and "10.0.1.5/24" not in addresses


def test_too_much_new_comes_in_parts(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(netbox_nets, "NEW_MAX", 4)
    netbox = FakeNetbox()
    netbox.free(20, "10.0.1.5/24")
    nets, addresses, notes = _nets(netbox)
    # Das übergeordnete Netz zählt mit und kommt zuerst
    assert nets == {"10.0.0.0/24"} and len(addresses) == 2
    assert "mehr als 4 neue Einträge, 4 fehlen hier noch" in notes
    # Was schon da ist, zählt nicht mit
    here = Here(
        addresses={address.split("/")[0] for address in addresses},
        parents={ip_network("10.0.0.0/16")},
    )
    here.nets.add(ip_network("10.0.0.0/24"), True)
    nets, rest, notes = _nets(netbox, here=here, only_new=True)
    assert nets == {"10.0.1.0/24"} and "10.0.1.5/24" in rest and "fehlen" not in notes


@pytest.mark.db
def test_primary_address_does_not_replace_another(live: Live) -> None:
    """Wer hier eine andere Verwaltungsadresse gewählt hat, behält sie ohne ausdrückliche Wahl"""
    live.login(ALL)
    live.take(live.fetch("geraete", 1))
    live.db.expire_all()
    device = _device(live, "sw-1")
    old = live.db.get_one(NetHost, device.host_id)
    old.address = "10.0.0.99"
    live.db.commit()
    files = [
        {"name": file["name"], "data": file["data"]} for file in live.fetch("alle_netze")["files"]
    ]
    rows = live.post("/import/preview", {"files": files, "rooms": {}})["rows"]
    row = next(row for row in rows if row["title"].startswith("10.0.0.11"))
    assert row["status"] == "neu" and row["held"]
    assert row["hints"] == [
        "Das Gerät hat schon die Verwaltungsadresse 10.0.0.99, diese ersetzt sie."
    ]
    # Alles andere Neue bleibt vorausgewählt
    assert [row["title"] for row in rows if row["status"] == "neu" and row["held"]] == [
        row["title"]
    ]


@pytest.mark.parametrize("ids", [(), (1,)])
def test_tenant_of_an_address(ids: tuple[int, ...]) -> None:
    """Eigener Tenant vor dem des Geräts vor dem des Netzes, gleich ob alles oder ein Netz"""
    netbox = FakeNetbox()
    netbox.tenant("devices", 1, 2)
    netbox.free(20, "10.0.1.5/24")
    netbox.free(21, "10.0.1.6/24", tenant=1)
    netbox.free(22, "10.0.0.20/24", tenant=2)
    netbox.free(23, "10.0.9.1/24")
    nets, addresses, notes = _nets(netbox, *ids, tenants=Tenants(frozenset({1})))
    # .11 und .12 hängen am Gerät von Tenant 2; .13 und .14 haben nur ihr Netz
    assert addresses == {"10.0.0.13/24", "10.0.0.14/24", "10.0.1.6/24"}
    # Das Netz von Tenant 2 kommt mit, weil eine Adresse darin liegt
    assert nets == {"10.0.0.0/24", "10.0.1.0/24"}
    assert "1 Netz mit anderem oder ohne Tenant kommt mit" in notes and "10.0.1.0/24" in notes
    assert "5 Adressen passen nicht zum gewählten Tenant" in notes
    addresses = _nets(netbox, *ids, tenants=Tenants(frozenset({2})))[1]
    assert addresses == {f"10.0.{at}/24" for at in ("0.11", "0.12", "0.20", "1.5")}
    assert _nets(netbox, *ids, tenants=Tenants(none=True))[1] == {"10.0.9.1/24"}
    both = _nets(netbox, *ids, tenants=Tenants(frozenset({1, 2}), none=True))
    assert len(both[1]) == 8


def test_tenant_of_devices_and_racks() -> None:
    netbox = FakeNetbox()
    netbox.tenant("devices", 1, 1)
    netbox.tenant("racks", 2, 1)
    chosen = Tenants(frozenset({1}))
    for choice, ids in (("alles", []), ("standorte", [1])):
        found = fetch(netbox, CONFIG, choice, ids, nobody, here=empty, tenants=chosen)  # type: ignore[arg-type]
        # Rack 1 kommt mit seinem Gerät, Rack 2 gehört selbst zum Tenant
        assert found.counts["Geräte"] == 1 and found.counts["Racks"] == 2
        assert "3 Geräte passen nicht zum gewählten Tenant" in " ".join(found.notes)
        # Seine Adressen kommen immer mit, auch ohne eigenen Tenant
        assert found.counts["IP-Adressen"] == 2
    found = fetch(netbox, CONFIG, "racks", [2], nobody, tenants=chosen)
    assert found.counts == {"Racks": 1}
    # Einzeln gewählte Geräte sind ausdrücklich gewählt
    assert fetch(netbox, CONFIG, "geraete", [2], nobody, tenants=chosen).counts["Geräte"] == 1
    hits = search(netbox, CONFIG, "geraete", "", chosen)
    assert hits.total == 1 and hits.hits[0].label == "sw-1"
    assert search_missing(netbox, CONFIG, "", chosen, nobody).total == 1
    assert search(netbox, CONFIG, "racks", "", chosen).total == 2


def test_search_nets_and_tenants() -> None:
    netbox = FakeNetbox()
    hits = search(netbox, CONFIG, "netze", "10.0.0.0/24").hits
    assert [(hit.label, hit.detail) for hit in hits] == [
        ("10.0.0.0/24", "Netz 2 \u00b7 Server (20) \u00b7 T1")
    ]
    assert [hit.label for hit in search(netbox, CONFIG, "tenants", "").hits] == ["IT", "Technik"]


def test_nets_need_only_their_rights() -> None:
    netbox = FakeNetbox()
    netbox.denied = {"racks", "cables", "tenants"}
    assert _nets(netbox)[0]
    netbox.denied = {"prefixes", "addresses"}
    with pytest.raises(NetboxError, match="nicht lesen: Prefixe, IP-Adressen"):
        _nets(netbox)
    # Bei Geräten sind Netze eine Zugabe
    netbox.denied = {"prefixes"}
    found = fetch(netbox, CONFIG, "geraete", [1], nobody, here=empty)
    assert found.counts["IP-Adressen"] == 2 and "Prefixe" not in found.counts
    assert any("Fehlende Netze kommen nicht mit." in note for note in found.notes)


def _names_of(live: Live) -> dict[str, list[str]]:
    return {cells[1]: cells for line in live.lines("ip-adressen")[1:] if (cells := line.split(";"))}


@pytest.mark.db
def test_addresses_do_not_wait_for_changes_of_their_net(live: Live) -> None:
    """Das Netz steht schon da, heißt aber anders: Seine Adressen kommen ohne diese Änderung"""
    live.login(ALL)
    files = [
        {"name": file["name"], "data": file["data"]} for file in live.fetch("netze", 2)["files"]
    ]
    body = {"files": files, "rooms": {}}
    rows = live.post("/import/preview", body)["rows"]
    net, *addresses = rows
    assert net["status"] == "geaendert" and net["held"]
    assert addresses and all(row["needs"] == [] for row in addresses)
    chosen = {row["key"]: row["digest"] for row in addresses if row["status"] == "neu"}
    done = live.post("/import/apply", {**body, "rows": chosen})
    assert {row["status"] for row in done["rows"]} == {"neu"}
    assert live.db.scalars(select(NetSubnet.name)).all() == ["Server"]
    # Dazu das VLAN des Netzes, das es hier noch nicht gibt
    assert live.count(NetHost) == len(chosen) - live.count(NetVlan)


@pytest.mark.db
def test_takes_over_nets_and_addresses(live: Live) -> None:
    live.login(ALL)
    live.db.query(NetSubnet).delete()
    live.db.commit()
    live.netbox.data["addresses"][3]["dns_name"] = "vm.example.com"
    live.netbox.free(20, "10.0.1.5/24")
    live.take(live.fetch("alle_netze"))
    nets = live.lines("netze")
    assert any("10.0.0.0/24;Netz 2;20;" in line and "Standort A" in line for line in nets)
    rows = _names_of(live)
    assert set(rows) == {"10.0.0.11", "10.0.0.12", "10.0.0.13", "10.0.0.14", "10.0.1.5"}
    assert rows["10.0.0.13"].count("frei.example.com") == 1
    assert rows["10.0.1.5"].count("aus NetBox") == 1
    # Eine virtuelle Maschine heißt wie ein Gerät und bleibt trotzdem nur eine Notiz
    assert "Virtuelle Maschine: sw-1" in ";".join(rows["10.0.0.14"])
    assert "sw-1" not in rows["10.0.0.14"]
    assert live.take(live.fetch("alle_netze"))["rows"] == []
    fetched = live.fetch("alle_netze", only_new=True)
    assert fetched["files"] == []
    assert any("2 Netze stehen schon in der Werkbank" in note for note in fetched["notes"])


@pytest.mark.db
def test_missing_nets_come_with_devices(live: Live) -> None:
    live.login(ALL)
    live.db.query(NetSubnet).delete()
    live.db.commit()
    fetched = live.fetch("geraete", 1)
    assert any(
        "1 Netz fehlt in der Werkbank und kommt mit: 10.0.0.0/24." in n for n in fetched["notes"]
    )
    live.take(fetched)
    assert set(_names_of(live)) == {"10.0.0.11", "10.0.0.12"}
    # Steht es schon da, kommt es nicht noch einmal
    assert not any("prefixe" in file["name"] for file in live.fetch("geraete", 2)["files"])


@pytest.mark.db
def test_only_new_brings_missing_addresses(live: Live) -> None:
    """Ein schon übernommenes Gerät bleibt weg, seine fehlenden Adressen nicht"""
    live.login(ALL)
    live.netbox.denied = {"addresses"}
    live.take(live.fetch("alles"))
    _device(live, "sw-1").name = "Switch A"
    # Steht schon da, aber ohne Gerät
    net = live.db.scalars(select(NetSubnet)).one()
    live.db.add(NetHost(subnet_id=net.id, address="10.0.0.12", name="VIP", note=""))
    live.db.commit()
    live.netbox.denied = set()
    fetched = live.fetch("racks", 1, 2, only_new=True)
    assert any("2 IP-Adressen von schon übernommenen Geräten fehlen" in n for n in fetched["notes"])
    assert [file["name"] for file in fetched["files"]] == ["netbox_ip-adressen.csv"]
    live.take(fetched)
    rows = _names_of(live)
    assert "Switch A" in rows["10.0.0.11"] and "ja" in rows["10.0.0.11"]
    assert "Switch A" in rows["10.0.0.12"]
    again = live.fetch("racks", 1, 2, only_new=True)
    assert again["files"] == [] and "fehlt hier keine" in again["notes"][-1]


@pytest.mark.db
def test_says_why_addresses_are_missing(live: Live) -> None:
    live.login(ALL)
    live.netbox.data["addresses"].clear()
    notes = live.fetch("geraete", 1)["notes"]
    assert any("an keiner Schnittstelle dieser Geräte eine IP-Adresse: sw-1." in n for n in notes)
    # Patchfelder haben keine Schnittstellen und nie eine Adresse
    assert not any("an keiner Schnittstelle" in n for n in live.fetch("geraete", 3)["notes"])
    live.login([role for role in ALL if not role.startswith("Netz")])
    assert any("Recht „Netz“" in note for note in live.fetch("geraete", 1)["notes"])


@pytest.mark.db
def test_nets_link_known_devices(live: Live) -> None:
    """Geräte, die schon hier sind, bekommen ihre Adressen auch über die Netze"""
    live.login(ALL)
    live.netbox.denied = {"addresses"}
    live.take(live.fetch("geraete", 1))
    _device(live, "sw-1").name = "Switch A"
    live.db.commit()
    live.netbox.denied = set()
    live.take(live.fetch("netze", 2))
    rows = _names_of(live)
    assert "Switch A" in rows["10.0.0.11"] and "ja" in rows["10.0.0.11"]
    assert "Switch A" in rows["10.0.0.12"]
    # Wer keine Racks lesen darf, erfährt nichts von Geräten
    live.login(NETZ)
    fetched = live.fetch("netze", 2)
    assert not any("Geräte" in note for note in fetched["notes"])
    assert not any(b"Switch A" in b64decode(file["data"]) for file in fetched["files"])


@pytest.mark.db
def test_names_that_do_not_fit_the_zones(live: Live) -> None:
    live.login(ALL)
    zones = "Zone;Art\nexample.com;intern\n"
    records = "Zone;Name;Typ;Wert\nexample.com;a1;A;10.0.0.11\nexample.com;anders;A;10.0.0.12\n"
    live.apply(zones)
    live.apply(records)
    fetched = live.fetch("alle_netze")
    files = [{"name": file["name"], "data": file["data"]} for file in fetched["files"]]
    preview = live.post("/import/preview", {"files": files, "rooms": {}})
    notes = " ".join(note for file in preview["files"] for note in file["notes"])
    assert "Bei 2 Adressen passt der DNS-Name" in notes
    assert "10.0.0.12 (a2.example.com, dort anders.example.com)" in notes
    assert "10.0.0.13 (frei.example.com, dort kein Eintrag)" in notes
    assert "10.0.0.11 (" not in notes


# --- VLANs ------------------------------------------------------------------------------------


@pytest.mark.db
def test_vlans_come_with_their_nets(live: Live) -> None:
    live.login(ALL)
    live.db.query(NetSubnet).delete()
    live.db.commit()
    box = live.netbox
    box.vlan(20, 20, "Server", site="Standort A", tenant=1)
    box.vlan(21, 21, "Telefone", tenant=2)
    box.data["vlan_groups"] = [
        {**ref(5, "Haus"), "scope_type": "dcim.site", "scope": ref(1, "Standort A")},
        {**ref(6, "Region"), "scope_type": "dcim.region", "scope": ref(1, "Nord")},
    ]
    box.vlan(22, 22, "Drucker", group=5, tenant=1)
    box.vlan(23, 23, "Gäste", group=6, tenant=1)
    # Einzelne Netze bringen nur ihr eigenes VLAN mit
    one = live.fetch("netze", 2)
    assert [file["rows"] for file in one["files"] if "vlan" in file["name"]] == [1]
    # Mit Filter: die VLANs des Tenants
    some = live.fetch("alle_netze", tenants=[1])
    assert [file["rows"] for file in some["files"] if "vlan" in file["name"]] == [3]
    fetched = live.fetch("alle_netze")
    assert any("Region oder Lokation" in note for note in fetched["notes"])
    live.take(fetched)
    vlans = {
        (row.number, row.name): row.site_id is not None for row in live.db.scalars(select(NetVlan))
    }
    assert vlans == {
        (20, "Server"): True,
        (21, "Telefone"): False,
        (22, "Drucker"): True,
        (23, "Gäste"): False,
    }
    linked = select(NetSubnet.cidr).join(NetVlan, NetVlan.id == NetSubnet.vlan_id)
    assert live.db.scalars(linked).all() == ["10.0.0.0/24"]
    # Noch einmal: nichts Neues, auch nicht mit dem Filter dafür
    assert live.take(live.fetch("alle_netze"))["rows"] == []
    assert live.fetch("alle_netze", only_new=True)["files"] == []


@pytest.mark.db
def test_vlans_without_the_right(live: Live) -> None:
    """Ohne Leserecht auf VLANs in NetBox kommen Nummer und Name vom Netz."""
    live.login(ALL)
    live.db.query(NetSubnet).delete()
    live.db.commit()
    live.netbox.denied = {"vlans", "vlan_groups"}
    fetched = live.fetch("alle_netze")
    assert any("VLANs kommen nur mit Nummer und Namen vom Netz" in n for n in fetched["notes"])
    live.take(fetched)
    made = live.db.scalars(select(NetVlan)).one()
    assert (made.number, made.name, made.site_id is not None) == (20, "Server", True)


@pytest.mark.db
def test_clashing_vlans_do_not_stop_the_rest(live: Live) -> None:
    live.login(ALL)
    live.db.query(NetSubnet).delete()
    live.db.commit()
    box = live.netbox
    box.vlan(20, 20, "Server", site="Standort A")
    box.vlan(30, 20, "Alt")
    box.vlan(31, 40, "Lager", site="Unbekannt")
    box.vlan(32, 50, "Lager", site="Unbekannt")
    box.vlan(33, 50, "Lager", site="Anderswo")
    box.vlan(34, 60, "Etage", site="Standort A")

    def net(number: int, cidr: str, vid: int, name: str, scope: str) -> None:
        box.prefix(number, cidr)
        vlan = {**ref(vid, name), "vid": vid}
        box.data["prefixes"][-1].update(vlan=vlan, scope=ref(9, scope) if scope else None)

    # Welches VLAN gemeint ist, steht nur bei den beiden letzten fest
    net(10, "10.0.10.0/24", 20, "Alt", "")
    net(11, "10.0.11.0/24", 20, "Server", "Unbekannt")
    net(12, "10.0.12.0/24", 50, "Lager", "Unbekannt")
    net(13, "10.0.13.0/24", 60, "Anderes", "")
    net(14, "10.0.14.0/24", 60, "Etage", "")
    net(15, "10.0.15.0/24", 40, "Lager", "Unbekannt")
    files = [
        {"name": file["name"], "data": file["data"]} for file in live.fetch("alle_netze")["files"]
    ]
    preview = live.post("/import/preview", {"files": files, "rooms": {}})
    reasons = [row["reason"] for row in preview["rows"] if row["status"] == "fehler"]
    assert len(reasons) == 3
    assert any("auch mit Standort" in reason for reason in reasons)
    assert any("„Unbekannt“" in reason and "mehrmals" in reason for reason in reasons)
    notes = " ".join(note for file in preview["files"] for note in file["notes"])
    assert "1 VLAN gilt erst einmal überall" in notes
    assert "Bei 4 Netzen fehlt das VLAN" in notes
    chosen = {row["key"]: row["digest"] for row in preview["rows"] if row["status"] == "neu"}
    live.post("/import/apply", {"files": files, "rooms": {}, "rows": chosen})
    assert set(live.db.execute(select(NetVlan.number, NetVlan.name)).tuples()) == {
        (20, "Server"),
        (40, "Lager"),
        (60, "Etage"),
    }
    linked = select(NetSubnet.cidr, NetVlan.name).outerjoin(NetVlan)
    assert dict(live.db.execute(linked).tuples().all()) == {
        "10.0.0.0/24": "Server",
        "10.0.1.0/24": None,
        "10.0.10.0/24": None,
        "10.0.11.0/24": None,
        "10.0.12.0/24": None,
        "10.0.13.0/24": None,
        "10.0.14.0/24": "Etage",
        "10.0.15.0/24": "Lager",
    }


@pytest.mark.db
def test_nets_need_their_vlan(live: Live) -> None:
    """Ohne die Zeile des VLANs kommt auch sein Netz nicht: Sonst entstünde das VLAN trotzdem"""
    live.login(ALL)
    live.db.query(NetSubnet).delete()
    live.db.commit()
    live.netbox.vlan(20, 20, "Server", site="Standort A")
    files = [
        {"name": file["name"], "data": file["data"]} for file in live.fetch("alle_netze")["files"]
    ]
    preview = live.post("/import/preview", {"files": files, "rooms": {}})
    rows = {row["title"]: row for row in preview["rows"]}
    vlan = next(row for title, row in rows.items() if title.startswith("VLAN 20"))
    net = next(row for title, row in rows.items() if title.startswith("10.0.0.0/24"))
    other = next(row for title, row in rows.items() if title.startswith("10.0.1.0/24"))
    assert vlan["key"] in net["needs"] and vlan["key"] not in other["needs"]


def _mode(
    live: Live, port: int, mode: str, untagged: Any = None, *tagged: Any, lag: Any = None
) -> None:
    row = next(row for row in live.netbox.data["interfaces"] if row["id"] == port)
    row |= {
        "mode": {"value": mode, "label": mode.title()} if mode else None,
        "untagged_vlan": untagged,
        "tagged_vlans": list(tagged),
        "lag": lag,
    }


def _vid(number: int, name: str) -> dict[str, Any]:
    return ref(number + 1000, name, vid=number)


@pytest.mark.db
def test_vlans_of_ports(live: Live) -> None:
    live.login(ALL)
    work, phones = _vid(20, "Arbeitsplätze"), _vid(30, "Telefone, alt")
    _mode(live, 100, "access", work, phones)
    _mode(live, 101, "tagged", work, phones)
    # Im Bündel: Die VLANs stehen am Bündel
    live.netbox.port("interfaces", 150, 1, "lag1", {"value": "lag", "label": "LAG"})
    _mode(live, 150, "tagged-all", work)
    _mode(live, 102, "", lag=ref(150, "lag1"))
    result = live.take(live.fetch("standorte", 1))
    assert {row["title"] for row in result["rows"] if row["table"] == "vlans"} == {
        "VLAN 20 Arbeitsplätze",
        "VLAN 30 Telefone alt",
    }
    lines = [line for line in live.lines("anschluesse") if ";sw-1;" in line]
    assert [line.split(";")[-2:] for line in lines[:3]] == [
        ["20", ""],
        ["20", "30"],
        ["20", "alle"],
    ]
    assert live.take(live.fetch("alles"))["rows"] == []
    # In der Werkbank geändert: Das ändert NetBox nur auf Wunsch
    live.apply("Gerät;Anschluss;VLAN untagged\nsw-1;eth 1;30\n")
    _, preview = _preview(live, "geraete", 1)
    [row] = preview["rows"]
    assert row["held"] and row["changes"][0]["field"] == "VLAN untagged"
    # „Access“ heißt auch: keine tagged mehr
    live.apply("Gerät;Anschluss;VLAN untagged;VLANs tagged\nsw-1;eth 1;20;alle\n")
    _, preview = _preview(live, "geraete", 1)
    [row] = preview["rows"]
    [change] = row["changes"]
    assert (change["field"], change["before"], change["after"]) == ("VLANs tagged", "alle", "")


@pytest.mark.db
def test_vlans_of_ports_need_the_right(live: Live) -> None:
    _mode(live, 100, "access", _vid(20, "Arbeitsplätze"))
    live.login(ALL)
    with_vlans, _ = _preview(live, "standorte", 1)
    live.login([*RACKS, "Racks.Admin"], oid="austausch-racks")
    # Kommt die Datei von jemand anderem, sagt die Vorschau, dass VLANs fehlen
    preview = live.post("/import/preview", with_vlans)
    assert any("Netze pflegen" in note for file in preview["files"] for note in file["notes"])
    assert not [row for row in preview["rows"] if row["table"] == "vlans"]
    live.take(live.fetch("standorte", 1))
    assert live.count(NetVlan) == 0


def _titles(live: Live, fetched: Any) -> dict[str, tuple[str, str]]:
    files = [{key: file[key] for key in ("name", "data")} for file in fetched["files"]]
    rows = live.post("/import/preview", {"files": files, "rooms": {}})["rows"] if files else []
    return {row["title"]: (row["table"], row["status"]) for row in rows}


@pytest.mark.db
def test_nets_vlans_and_addresses_one_by_one(live: Live) -> None:
    live.login(ALL)
    live.db.query(NetSubnet).delete()
    live.db.commit()
    box = live.netbox
    box.vlan(20, 20, "Server", site="Standort A")
    box.vlan(21, 21, "Telefone")
    box.free(20, "10.0.0.77/24")

    def lists(*parts: str, art: str = "alle_netze", ids: tuple[int, ...] = ()) -> set[str]:
        fetched = live.fetch(art, *ids, parts=list(parts))
        notes[:] = fetched["notes"]
        return {file["name"] for file in fetched["files"]}

    notes: list[str] = []
    nets, vlans, ips = "netbox_prefixe.csv", "netbox_vlans.csv", "netbox_ip-adressen.csv"
    live.fetch("alle_netze", parts=[], code=422)
    live.fetch("alle_netze", parts=["kabel"], code=422)
    live.fetch("netze", 2, parts=["ip_adressen"], code=422)
    # IP-Adressen ohne Netze: ein Hinweis statt eines Fehlers je Zeile, je nachdem, was hilft
    box.free(21, "192.0.2.9/32")
    box.prefix(30, "10.9.0.0/16", status="container")
    box.free(22, "10.9.0.9/16")
    assert lists("ip_adressen") == set()
    assert any("in der Werkbank das Netz fehlt: 10.0.0.0/24" in note for note in notes)
    assert any("weil sie auch in NetBox in keinem Netz liegt" in note for note in notes)
    assert any("direkt in 10.9.0.0/16" in note for note in notes)
    box.denied = {"vlans"}
    lists("vlans", "ip_adressen")
    assert any(note.startswith("VLANs fehlen.") for note in notes)
    box.denied = set()
    assert lists("vlans") == {vlans}
    # Das VLAN eines Netzes kommt mit, solange es hier fehlt; das ohne Netz nicht
    fetched = live.fetch("alle_netze", parts=["netze"])
    assert {row[0] for row in _titles(live, fetched).values()} == {
        "vlans",
        "netze",
        "uebergeordnete-netze",
    }
    assert not any("Telefone" in title for title in _titles(live, fetched))
    live.take(fetched)
    assert lists("netze") == {nets}
    assert lists("netze", "vlans") == {nets, vlans}
    linked = select(NetSubnet.cidr).join(NetVlan, NetVlan.id == NetSubnet.vlan_id)
    assert live.db.scalars(linked).all() == ["10.0.0.0/24"]
    # Jetzt gibt es die Netze: Die Adressen kommen allein
    assert lists("ip_adressen") == {ips}
    found = _titles(live, live.fetch("alle_netze", parts=["ip_adressen"]))
    assert any(title.startswith("10.0.0.77") for title in found)
    assert {status for _, status in found.values()} == {"neu"}
    assert lists("netze", "vlans", art="netze", ids=(2,)) == {nets, vlans}
    entry = live.db.scalars(
        select(AuditLog)
        .where(AuditLog.action == "austausch.netbox_geholt")
        .order_by(AuditLog.id.desc())
    ).first()
    assert entry is not None and (entry.details or {})["teile"] == ["netze", "vlans"]


@pytest.mark.db
def test_only_the_needed_rights(live: Live) -> None:
    """Fehlt dem Token ein Recht, das die Wahl nicht braucht, stört das nicht"""
    live.login(ALL)
    live.netbox.vlan(20, 20, "Server")
    live.netbox.denied = {"addresses", "devices"}
    assert live.fetch("alle_netze", parts=["netze"])["files"]
    live.fetch("alle_netze", parts=["ip_adressen"], code=502)
    live.netbox.denied = {"prefixes", "addresses", "devices"}
    assert live.fetch("alle_netze", parts=["vlans"])["files"]
    live.netbox.denied = {"vlans"}
    live.fetch("alle_netze", parts=["vlans"], code=502)


# --- DNS-Zonen --------------------------------------------------------------------------------


@pytest.fixture
def zones(live: Live) -> Live:
    box = live.netbox
    box.zone(1, "Example.com", tenant=1, description="Hauptzone")
    box.zone(2, "example.org", status="parked")
    box.zone(3, "example.com", view=ref(2, "intern"))
    box.zone(4, "2.0.192.in-addr.arpa")
    box.record(1, 1, "www", "A", "192.0.2.10", ttl=300, description="Webseite")
    box.record(2, 1, "mail.example.com.", "A", "192.0.2.11")
    box.record(3, 1, "@", "TXT", '"v=spf1  -all" "a & b"')
    box.record(4, 1, "@", "SOA", "ns1 hostmaster 1 2 3 4 5", managed=True)
    box.record(5, 1, "alt", "A", "192.0.2.12", status="inactive")
    box.record(6, 1, "alt", "A", "192.0.2.12", status="active")
    box.record(7, 2, "", "A", "192.0.2.20", status="inactive")
    box.record(8, 3, "www", "A", "10.0.0.10")
    box.record(9, 4, "10", "PTR", "www.example.com.")
    return live


def _records(live: Live, zone: str = "example.com") -> dict[tuple[str, str], list[str]]:
    live.db.rollback()
    found: dict[tuple[str, str], list[str]] = {}
    query = select(NetRecord).join(NetZone, NetZone.id == NetRecord.zone_id)
    for row in live.db.scalars(query.where(NetZone.name == zone).order_by(NetRecord.id)):
        found.setdefault((row.name, row.type), []).append(row.value)
    return found


@pytest.mark.db
def test_takes_over_dns_zones(zones: Live) -> None:
    """Alle Zonen, zweimal: Beim zweiten Mal ändert sich nichts"""
    zones.login(["Netz.Editor"])
    fetched = zones.fetch("alle_netze", parts=["dns_zonen"])
    assert {file["name"] for file in fetched["files"]} == {
        "netbox_dns-zonen.csv",
        "netbox_dns-eintraege.csv",
    }
    twice = "Mehrmals in NetBox, etwa in verschiedenen Views: example.com. "
    assert any(note.startswith(twice) for note in fetched["notes"])
    zones.take(fetched)
    assert _records(zones) == {
        ("www", "A"): ["192.0.2.10"],
        ("mail", "A"): ["192.0.2.11"],
        ("@", "TXT"): ['"v=spf1  -all" "a & b"'],
        ("alt", "A"): ["192.0.2.12"],
    }
    rows = {row.name: row for row in zones.db.scalars(select(NetZone))}
    assert (rows["example.com"].check, rows["example.com"].default_ttl) == ("oeffentlich", 3600)
    assert rows["example.com"].note == "Hauptzone" and rows["example.org"].check == "keine"
    records = {row.name: row for row in zones.db.scalars(select(NetRecord))}
    assert records["www"].ttl == 300 and records["www"].note == "Webseite"
    assert (
        records["alt"].active
        and not next(
            row for row in zones.db.scalars(select(NetRecord)) if row.value == "192.0.2.20"
        ).active
    )
    assert _preview(zones, "alle_netze", choice={"parts": ["dns_zonen"]})[1]["rows"] == []
    again = zones.fetch("alle_netze", parts=["dns_zonen"], only_new=True)
    assert again["files"] == [] and any("schon vollständig" in note for note in again["notes"])


@pytest.mark.db
@pytest.mark.parametrize("only_new", [False, True])
def test_existing_zones_get_what_is_missing(zones: Live, only_new: bool) -> None:
    """Fehlendes ist gewählt, Abweichendes nicht, und nichts verschwindet"""
    zones.login(["Netz.Editor"])
    zones.take(zones.fetch("dns_zonen", 1))
    box = zones.netbox
    www = next(row for row in box.data["dns_records"] if row["id"] == 1)
    www["value"], www["ttl"] = "192.0.2.99", 60
    mail = next(row for row in box.data["dns_records"] if row["id"] == 2)
    mail["ttl"] = 77
    text = next(row for row in box.data["dns_records"] if row["id"] == 3)
    text["value"] = '"neu"'
    box.data["dns_records"] = [row for row in box.data["dns_records"] if row["id"] not in (5, 6)]
    box.record(20, 1, "neu", "A", "192.0.2.30")
    box.record(21, 1, "mail", "A", "192.0.2.31")
    body, preview = _preview(zones, "dns_zonen", 1, choice={"only_new": only_new})
    rows = {(row["title"].split(" (")[0], row["status"]): row for row in preview["rows"]}
    fresh = {key for key, row in rows.items() if not row["held"] and not row["hints"]}
    # Der zweite Wert für „mail“ fehlt nur: Der vorhandene steht auch in NetBox
    assert fresh == {("A neu", "neu"), ("A mail", "neu")}
    changed = rows[("A www", "geaendert")]
    assert changed["held"] and changed["changes"][0] == {
        "field": "Wert",
        "before": "192.0.2.10",
        "after": "192.0.2.99",
    }
    assert "vorhandene bleiben" in rows[("TXT @", "neu")]["hints"][0]
    # Eine andere TTL ist nichts Neues
    assert (("A mail", "geaendert") in rows) is not only_new
    chosen = {row["key"]: row["digest"] for row in preview["rows"] if not row["hints"]}
    zones.post("/import/apply", {**body, "rows": chosen})
    found = _records(zones)
    assert found[("www", "A")] == ["192.0.2.99"] and found[("alt", "A")] == ["192.0.2.12"]
    assert found[("mail", "A")] == ["192.0.2.11", "192.0.2.31"]
    assert found[("@", "TXT")] == ['"v=spf1  -all" "a & b"']


@pytest.mark.db
def test_dns_zones_need_only_their_rights(zones: Live) -> None:
    db = zones.db
    db.add(NetArea(name=PREFIX))
    db.commit()
    # Bereiche gibt es, freigegeben ist keiner: DNS-Zonen gehören zu keinem
    zones.login(["Netz.Editor"])
    shown = zones.send("get", "/api/austausch")
    assert (shown["netbox"], shown["netbox_nets"], shown["netbox_dns"]) == (True, False, True)
    zones.fetch("alle_netze", parts=["dns_zonen", "netze"], code=403)
    zones.fetch("alle_netze", code=403)
    assert zones.fetch("alle_netze", parts=["dns_zonen"])["files"]
    for roles in (["Netz.Reader"], RACKS):
        zones.login(roles)
        zones.fetch("dns_zonen", 1, code=403)
        zones.fetch("alle_netze", parts=["dns_zonen"], code=403)
        zones.send("get", "/api/austausch/netbox/suche?art=dns_zonen", None, 403)
        assert zones.send("get", "/api/austausch")["netbox_dns"] is False


@pytest.mark.db
def test_nets_come_without_the_plugin(zones: Live) -> None:
    zones.login(ALL)
    everything = ["netze", "vlans", "ip_adressen", "dns_zonen"]
    zones.fetch("netze", 2, parts=everything, code=422)
    names = {file["name"] for file in zones.fetch("alle_netze", parts=everything)["files"]}
    assert {"netbox_prefixe.csv", "netbox_dns-zonen.csv"} <= names
    zones.netbox.gone = {"dns_zones", "dns_records"}
    fetched = zones.fetch("alle_netze", parts=everything)
    assert fetched["files"] and any("Plugin netbox-dns" in note for note in fetched["notes"])
    assert "Plugin" in zones.fetch("alle_netze", parts=["dns_zonen"], code=502)["detail"]
    zones.netbox.gone, zones.netbox.denied = set(), {"dns_records"}
    assert "DNS-Einträge" in zones.fetch("dns_zonen", 1, code=502)["detail"]
    zones.netbox.denied = set()
    zones.fetch("dns_zonen", 1, 999, code=502)


@pytest.mark.db
def test_search_and_view_of_dns_zones(zones: Live) -> None:
    zones.login(["Netz.Editor"])

    def found(more: str = "") -> list[tuple[str, str, bool]]:
        hits = zones.send("get", f"/api/austausch/netbox/suche?art=dns_zonen{more}")["items"]
        return [(hit["label"], hit["detail"], hit["taken"]) for hit in hits]

    assert found("&q=example.org") == [("example.org", "View _default_ · nicht aktiv", False)]
    assert [label for label, _, _ in found("&tenant=1")] == ["Example.com"]
    zones.take(zones.fetch("dns_zonen", 1))
    assert found("&q=example.com")[0][2] is True
    row = zones.db.get_one(AppSetting, NETBOX_KEY)
    row.value = {**row.value, "view_id": 2}
    zones.db.commit()
    assert [detail for _, detail, _ in found()] == ["View intern"]
    fetched = zones.fetch("alle_netze", parts=["dns_zonen"])
    assert [file["rows"] for file in fetched["files"]] == [1, 1]


@pytest.mark.db
def test_too_many_records_come_in_parts(zones: Live, monkeypatch: pytest.MonkeyPatch) -> None:
    zones.login(["Netz.Editor"])
    monkeypatch.setattr(netbox_api, "NEW_MAX", 4)
    done = 0
    for _ in range(4):
        fetched = zones.fetch("alle_netze", parts=["dns_zonen"], only_new=True)
        if not fetched["files"]:
            break
        zones.take(fetched)
        done += 1
    assert done == 3 and len(_records(zones)) == 4
    assert _records(zones, "2.0.192.in-addr.arpa") and _records(zones, "example.org")


@pytest.mark.db
def test_values_too_long_stay_out(zones: Live) -> None:
    zones.login(["Netz.Editor"])
    zones.netbox.record(30, 1, "lang", "TXT", "&" * 1100)
    fetched = zones.fetch("dns_zonen", 1)
    assert any("Zu lang" in note and "lang (TXT" in note for note in fetched["notes"])
    zones.take(fetched)
    assert ("lang", "TXT") not in _records(zones)


def _zone_here(live: Live, *records: tuple[str, str, str]) -> NetZone:
    zone = NetZone(name="example.com", check="oeffentlich", default_ttl=300, note="")
    live.db.add(zone)
    live.db.flush()
    for name, kind, value in records:
        live.db.add(NetRecord(zone_id=zone.id, name=name, type=kind, value=value, note=""))
    live.db.commit()
    return zone


@pytest.mark.db
def test_same_value_written_differently(live: Live) -> None:
    """Andere Schreibweisen sind keine Abweichung und kommen nicht noch einmal"""
    live.login(["Netz.Editor"])
    pairs = [
        ("a", "AAAA", "2001:db8::1", "2001:DB8:0:0::1"),
        ("b", "CNAME", "ziel.example.net.", "Ziel.Example.net."),
        ("c", "CNAME", "web.example.com.", "web"),
        ("@", "MX", "10 mail.example.com.", "10 mail"),
        ("@", "TXT", '"v=spf1 -all"', "v=spf1 -all"),
    ]
    _zone_here(live, *((name, kind, value) for name, kind, value, _ in pairs))
    live.netbox.zone(1, "example.com")
    for number, (name, kind, _, value) in enumerate(pairs, 1):
        live.netbox.record(number, 1, name, kind, value)
    rows = _preview(live, "dns_zonen", 1)[1]["rows"]
    assert [row["title"] for row in rows] == ["example.com"]
    assert live.fetch("dns_zonen", 1, only_new=True)["files"] == []


@pytest.mark.db
def test_new_records_do_not_depend_on_changes_to_the_zone(live: Live) -> None:
    live.login(["Netz.Editor"])
    _zone_here(live)
    live.netbox.zone(1, "example.com", description="Andere Notiz")
    live.netbox.record(1, 1, "neu", "A", "192.0.2.1")
    live.netbox.record(2, 1, "@", "MX", "10 mail")
    body, preview = _preview(live, "dns_zonen", 1)
    zone, *records = sorted(preview["rows"], key=lambda row: row["status"])
    assert zone["held"] and [(row["needs"], row["hints"]) for row in records] == [([], [])] * 2
    chosen = {row["key"]: row["digest"] for row in records}
    live.post("/import/apply", {**body, "rows": chosen})
    assert _records(live) == {("neu", "A"): ["192.0.2.1"], ("@", "MX"): ["10 mail"]}
    assert live.db.scalars(select(NetZone)).one().default_ttl == 300


@pytest.mark.db
def test_nothing_beside_an_alias(live: Live) -> None:
    live.login(["Netz.Editor"])
    _zone_here(live, ("www", "A", "192.0.2.1"), ("alt", "CNAME", "x.example.net."))
    live.netbox.zone(1, "example.com")
    live.netbox.record(1, 1, "www", "CNAME", "neu.example.net.")
    live.netbox.record(2, 1, "alt", "A", "192.0.2.2")
    live.netbox.record(3, 1, "alt", "TXT", "x", status="inactive")
    rows = {row["title"].split(" (")[0]: row for row in _preview(live, "dns_zonen", 1)[1]["rows"]}
    assert "schon A." in rows["CNAME www"]["hints"][0]
    assert "schon CNAME." in rows["A alt"]["hints"][0]
    assert rows["TXT alt"]["hints"] == []


@pytest.mark.db
def test_odd_zones_come_anyway(live: Live) -> None:
    """Zu lange Notiz, ungültige TTL, fremder Typ: Der Rest kommt, mit Hinweis"""
    live.login(["Netz.Editor"])
    live.netbox.zone(1, "example.com", comments="n" * 2100, default_ttl=99999999999)
    live.netbox.zone(2, "example.org", status="dynamic")
    live.netbox.zone(3, "\u202eevil..example")
    live.netbox.record(1, 1, "www", "A", "192.0.2.1")
    live.netbox.record(2, 1, "x", "NAPTR", "1 1 u sip . .")
    live.netbox.record(3, 1, "y", "CAA", "\\# zz")
    fetched = live.fetch("alle_netze", parts=["dns_zonen"])
    assert any("kennt die Werkbank nicht: NAPTR" in note for note in fetched["notes"])
    assert not any("\u202e" in note for note in fetched["notes"])
    _, preview = _preview(live, "alle_netze", choice={"parts": ["dns_zonen"]})
    notes = " ".join(note for file in preview["files"] for note in file["notes"])
    assert "2000 Zeichen gekürzt" in notes and "Standard-TTL von „example.com“" in notes
    good = [row for row in preview["rows"] if row["status"] == "neu"]
    assert {row["title"].split(" (")[0] for row in good} >= {"example.com", "example.org", "A www"}
    live.take(fetched)
    checks = {row.name: row.check for row in live.db.scalars(select(NetZone))}
    assert checks == {"example.com": "oeffentlich", "example.org": "oeffentlich"}


def test_limit_counts_empty_zones_and_skips_large_groups() -> None:
    box = FakeNetbox()
    for number in range(1, 9):
        box.zone(number, f"z{number}.example.com")
    client = netbox_client.Client(box, CONFIG)
    found = fetch_zones(client, [], ZonesHere(), limit=5)
    assert found.fresh == 5 and len(text(found.files["netbox_dns-zonen.csv"]).splitlines()) == 6
    assert any("3 DNS-Zonen und Einträge fehlen noch" in note for note in found.notes)
    for number in range(9):
        box.record(100 + number, 1, "viele", "TXT", f"wert {number}")
    box.record(200, 2, "www", "A", "192.0.2.1")
    found = fetch_zones(client, [1, 2], ZonesHere(), limit=5)
    assert found.fresh == 2 and "192.0.2.1" in text(found.files["netbox_dns-eintraege.csv"])


def test_zones_share_the_deadline() -> None:
    box = FakeNetbox()
    client = netbox_client.Client(box, CONFIG)
    client.until = 0
    with pytest.raises(NetboxError, match="braucht zu lange"):
        fetch_zones(client, [], ZonesHere(), limit=5)


@pytest.mark.db
def test_department_belongs_to_the_preview(live: Live) -> None:
    """Auch das VLAN, das an einem vorhandenen Netz entsteht, braucht eine Abteilung"""
    live.login(ALL)
    first, second = (InventoryDepartment(name=f"{PREFIX} {name}") for name in ("Netze", "Server"))
    live.db.add_all([first, second])
    net = live.db.scalars(select(NetSubnet)).one()
    live.db.commit()
    data = f"Netz;Name;VLAN\n{net.cidr};{net.name};77\n".encode()
    body: dict[str, Any] = {
        "files": [{"name": "netze.csv", "data": b64encode(data).decode()}],
    }
    preview = live.post("/import/preview", body)
    assert preview["department_missing"] == 1 and preview["rows"][0]["status"] == "fehler"
    body["department_id"] = first.id
    preview = live.post("/import/preview", body)
    rows = {row["key"]: row["digest"] for row in preview["rows"]}
    other = live.post("/import/apply", {**body, "department_id": second.id, "rows": rows})
    assert other["rows"][0]["status"] == "fehler"
    assert live.db.scalars(select(NetVlan)).all() == []
    live.post("/import/apply", {**body, "rows": rows})
    live.db.rollback()
    assert live.db.scalars(select(NetVlan.department_id)).one() == first.id
    assert live.db.scalars(select(NetSubnet.department_id)).one() is None


@pytest.mark.db
def test_new_entries_need_a_department(live: Live) -> None:
    """Einmal für alles gewählt; wer schon hier steht, behält seine"""
    live.login(ALL)
    db = live.db
    first, second = (InventoryDepartment(name=f"{PREFIX} {name}") for name in ("Netze", "Server"))
    db.add_all([first, second])
    old = db.scalars(select(NetSubnet)).one()
    db.commit()
    shown = live.send("get", "/api/austausch")
    assert {"id": first.id, "name": first.name} in shown["departments"]
    fetched = live.fetch("alle_netze", parts=["netze", "vlans", "ip_adressen"])
    live.netbox.zone(1, "example.com")
    body: dict[str, Any] = {
        "files": [{"name": f["name"], "data": f["data"]} for f in fetched["files"]],
        "rooms": {},
    }
    preview = live.post("/import/preview", body)
    assert preview["department_missing"] > 0 and preview["area_missing"] == 0
    assert live.post("/import/preview", {**body, "department_id": 999_999})["department_missing"]
    body["department_id"] = second.id
    preview = live.post("/import/preview", body)
    assert preview["department_missing"] == 0
    rows = {row["key"]: row["digest"] for row in preview["rows"]}
    live.post("/import/apply", {**body, "rows": rows})
    db.expire_all()
    assert {row.department_id for row in db.scalars(select(NetVlan))} == {second.id}
    assert {row.department_id for row in db.scalars(select(NetParent))} == {second.id}
    nets = {row.cidr: row.department_id for row in db.scalars(select(NetSubnet))}
    assert nets.pop(old.cidr) is None and set(nets.values()) == {second.id}
    # Racks und Geräte ebenso
    files = live.fetch("racks", 1)["files"]
    racks = {
        "files": [{"name": f["name"], "data": f["data"]} for f in files],
        "rooms": {"Standort A / Server": live.rooms["Server"]},
        "department_id": first.id,
    }
    preview = live.post("/import/preview", racks)
    rows = {row["key"]: row["digest"] for row in preview["rows"] if row["status"] != "fehler"}
    live.post("/import/apply", {**racks, "rows": rows})
    db.expire_all()
    assert {row.department_id for row in db.scalars(select(Rack))} == {first.id}
    assert {row.department_id for row in db.scalars(select(RackDevice))} == {first.id}


def test_text_of_removes_only_control_characters() -> None:
    # Tabulator und Zeilenumbrüche bleiben, alle anderen Steuerzeichen fallen weg
    kept = {code for code in range(0x100) if netbox_client.text_of(chr(code))}
    assert kept == {0x09, 0x0A, 0x0D, *range(0x20, 0x7F), *range(0x80, 0x100)}


@pytest.mark.db
def test_merged_models_do_not_come_back(live: Live) -> None:
    """Aus NetBox kommt der alte Name; hier gilt das Modell, in dem er aufgegangen ist"""
    live.login(ALL)
    live.take(live.fetch("geraete", 1))
    old = live.db.scalars(select(RackModel).where(RackModel.name == S24)).one()
    keep = RackModel(name=f"{PREFIX} Neutral", kind=old.kind, units=old.units, ports=old.ports)
    live.db.add(keep)
    live.db.commit()
    body = {"keep": keep.id, "ids": [old.id], "name": keep.name}
    live.send("post", "/modelle/zusammenlegen", body)
    assert _preview(live, "geraete", 1)[1]["rows"] == []
    fetched, preview = _preview(live, "geraete", 2)
    assert not [row for row in preview["rows"] if row["table"] == "modelle"]
    notes = [note for file in preview["files"] for note in file["notes"]]
    assert any("zusammengelegt" in note and S24 in note for note in notes)
    _apply(live, fetched, preview)
    live.db.expire_all()
    assert _device(live, "sw-1").model == _device(live, "sw-2").model == keep.name
