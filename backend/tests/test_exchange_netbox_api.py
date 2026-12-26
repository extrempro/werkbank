"""„Aus NetBox holen“: Auswahl, Kabel, fehlende Rechte, Vorschau und Übernehmen."""

from base64 import b64decode
from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path
from typing import Any

import httpx
import pytest
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from tests.test_admin_settings import settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_exchange import ALL, NETZ, RACKS, Exchange, _audit, _clean_all
from tests.test_network import netbox_settings
from tests.test_racks import PREFIX
from werkbank.core.app_settings import NETBOX_KEY, NETZ_DNS_KEY
from werkbank.core.models import AppSetting, User
from werkbank.modules.exchange import netbox_api, netbox_fetch
from werkbank.modules.exchange.csvfile import read_csv
from werkbank.modules.exchange.netbox import kind_of, source_of
from werkbank.modules.exchange.netbox_fetch import LISTS, fetch, missing_rights, search
from werkbank.modules.monitoring.admin import get_netbox_getter
from werkbank.modules.monitoring.netbox import (
    NetboxConfig,
    NetboxDeniedError,
    NetboxError,
    http_get,
)
from werkbank.modules.network.models import NetArea, NetAreaGrant, NetSubnet
from werkbank.modules.racks.models import RackCable, RackDevice, RackRun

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
        self.calls: list[tuple[str, list[tuple[str, str]]]] = []
        self.page = 1000
        site, other = ref(1, "Standort A"), ref(2, "Standort B")
        rooms = {1: ref(1, "Server"), 2: ref(2, "Verteiler")}
        maker = ref(1, PREFIX)
        types = {
            1: {"id": 1, "model": "S-24", "manufacturer": maker},
            2: {"id": 2, "model": "Feld 24", "manufacturer": maker},
        }
        self.data: dict[str, list[dict[str, Any]]] = {kind: [] for kind in LISTS}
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
            {"id": 3, "address": "10.0.0.13/24", "status": {"value": "active", "label": "Active"}},
            {
                "id": 4,
                "address": "10.0.0.14/24",
                "assigned_object_type": "virtualization.vminterface",
                "assigned_object": {**ref(100, "eth0"), "virtual_machine": ref(1, "sw-1")},
            },
        ]
        for at in (1, 2, 3):
            self.cable(90 + at, "", ("rear", 3000 + at), ("rear", 4000 + at))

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
        )

    def _place(self, row: dict[str, Any], name: str) -> set[object]:
        """Werte eines Eintrags, die der Filter `name` vergleicht"""
        if name == "name":
            return {str(row["name"]).lower()}
        if name == "id":
            return {str(row["id"])}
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
        return {str(device[name.removesuffix("_id")]["id"]) for device in devices}

    def __call__(self, _: NetboxConfig, path: str, params: list[tuple[str, str]]) -> Any:
        self.calls.append((path, params))
        kind = next(kind for kind, entry in LISTS.items() if entry[0] == path)
        if kind in self.denied:
            raise NetboxDeniedError("nein")
        rows = self.data[kind]
        options = {"limit", "offset", "fields", "exclude"}
        wanted: dict[str, set[str]] = {}
        for name, value in params:
            if name not in options:
                wanted.setdefault(name, set()).add(value.lower())
        if query := wanted.pop("q", None):
            rows = [row for row in rows if next(iter(query)) in str(row["name"]).lower()]
        for name, values in wanted.items():
            rows = [row for row in rows if self._place(row, name) & values]
        given = dict(params)
        start, limit = int(given.get("offset", 0)), min(int(given["limit"]), self.page)
        more = start + limit < len(rows)
        return {
            "count": len(rows),
            "next": "https://netbox.example.com/next" if more else None,
            "results": rows[start : start + limit],
        }


def nobody(_: set[str]) -> set[str]:
    return set()


def text(data: bytes) -> str:
    return data.decode("utf-8-sig")


# --- ohne Datenbank -------------------------------------------------------------------------


def test_devices_bring_only_their_own() -> None:
    netbox = FakeNetbox()
    netbox.page = 2
    found = fetch(netbox, CONFIG, "geraete", [1, 3], nobody)
    assert list(found.counts) == [
        "Racks",
        "Gerätetypen",
        "Geräte",
        "Schnittstellen",
        "Frontanschlüsse",
        "Rückanschlüsse",
        "Kabel",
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
    assert {path for path, _ in netbox.calls} == {path for path, _, _ in LISTS.values()}


def test_neighbours_in_the_werkbank_come_along() -> None:
    found = fetch(FakeNetbox(), CONFIG, "geraete", [1], lambda names: names & {"pf-1"})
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
    monkeypatch.setattr(netbox_fetch, "ROWS_MAX", 5)
    with pytest.raises(NetboxError, match="mehr als 5 Einträge"):
        fetch(FakeNetbox(), CONFIG, "alles", [], nobody)
    monkeypatch.setattr(netbox_fetch, "ROWS_MAX", 15)
    with pytest.raises(NetboxError, match="zu viele auf einmal"):
        fetch(FakeNetbox(), CONFIG, "alles", [], nobody)
    monkeypatch.setattr(netbox_fetch, "SECONDS_MAX", -1)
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
    assert text(found.files["netbox_frontanschluesse.csv"]).split("\r\n")[1].endswith(";:")
    netbox.data["devices"] = [{"id": True}, {"name": "x"}]
    assert "Geräte" not in fetch(netbox, CONFIG, "alles", [], nobody).counts


def test_search() -> None:
    hits, total = search(FakeNetbox(), CONFIG, "geraete", "sw")
    assert total == 2 and hits[0].label == "sw-1"
    assert hits[0].detail == "Standort A \u00b7 R1"
    assert [hit.label for hit in search(FakeNetbox(), CONFIG, "standorte", "")[0]] == [
        "Standort A",
        "Standort B",
    ]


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


# --- mit Datenbank --------------------------------------------------------------------------


class Live(Exchange):
    netbox: FakeNetbox

    def fetch(self, art: str, *ids: int, code: int = 200) -> Any:
        return self.post("/netbox/holen", {"art": art, "ids": list(ids)}, code)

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
    live.login([*NETZ, "Racks.Reader"])
    page = live.send("get", "/api/austausch")
    assert page["netbox"] is False and page["netbox_missing"] == "recht"
    live.fetch("alles", code=403)
    live.send("get", "/api/austausch/netbox/suche?art=racks", code=403)
    live.login(NETZ)
    live.fetch("alles", code=403)
    live.login(RACKS)
    page = live.send("get", "/api/austausch")
    assert page["netbox"] is True and page["netbox_missing"] == ""
    found = live.send("get", "/api/austausch/netbox/suche?art=racks&q=r2")
    assert found == {
        "items": [{"id": 2, "label": "R2", "detail": "Standort A \u00b7 Verteiler"}],
        "total": 1,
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
    live.login(NETZ)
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
    assert not any("IP-Adressen" in note for note in fetched["notes"])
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
