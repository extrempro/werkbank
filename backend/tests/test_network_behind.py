"""Gerät hinter Adresse und DNS-Eintrag: Wege, Vorschläge, Rechte, Verknüpfen und Export."""

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from tests.test_admin_settings import settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_rack_addresses import NETZ, ZONE, Nets, _wipe
from tests.test_racks import ADMIN, PREFIX
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.modules.network.behind import target_address
from werkbank.modules.network.models import NetHost, NetIpAddress, NetRecord, NetZone

STOCK = ["Bestand.Reader"]
pytestmark = pytest.mark.db


class Chain(Nets):
    """Dazu Einträge, die auf verschiedenen Wegen zu den Adressen führen"""

    def add(self, name: str, kind: str, value: str, **more: Any) -> int:
        zone = self.db.scalars(select(NetZone.id).where(NetZone.name == ZONE)).one()
        record = NetRecord(zone_id=zone, name=name, type=kind, value=value, **more)
        self.db.add(record)
        self.db.commit()
        return record.id

    def zone(self) -> dict[str, Any]:
        zone = self.db.scalars(select(NetZone.id).where(NetZone.name == ZONE)).one()
        rows = self.send("get", f"/api/netz/zones/{zone}")["records"]
        return {f"{row['name']} {row['type']}": row["behind"] for row in rows}

    def net(self) -> dict[str, Any]:
        rows = self.send("get", f"/api/netz/netze/{self.subnet}")["hosts"]
        return {row["address"]: row["behind"] for row in rows}

    def ip(self) -> dict[str, Any]:
        rows = self.send("get", "/api/netz/ips")["addresses"]
        return next(dict(row["behind"]) for row in rows if row["id"] == self.public)

    def target(self, text: str) -> None:
        row = self.db.get_one(NetIpAddress, self.public)
        row.target = text
        self.db.commit()

    def rename(self, last: int, name: str) -> None:
        row = self.db.get_one(NetHost, self.hosts[last], populate_existing=True)
        row.name = name
        self.db.commit()

    def bulk(self, step: str, lasts: tuple[int, ...]) -> Any:
        body = {"ids": [self.hosts[last] for last in lasts], "action": "verknuepfen"}
        return self.send("post", f"/api/netz/netze/adressen/bulk/{step}", body)


@pytest.fixture
def chain(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Chain]:
    _wipe(db_session)
    yield Chain(db_session, client_for(make_app(settings_with_key(tmp_path))))
    db_session.rollback()
    _wipe(db_session)


def test_target_address() -> None:
    assert target_address("10.0.0.5") == "10.0.0.5"
    assert target_address("Webserver (10.0.0.5:443)") == "10.0.0.5"
    assert target_address("2001:DB8::1") == "2001:db8::1"
    # Ein Netz, zwei Adressen, keine oder eine ungültige: nichts raten
    for text in ("10.0.0.0/24", "10.0.0.5 und 10.0.0.6", "Webserver", "10.0.0.500", ""):
        assert target_address(text) is None


def test_ways_to_the_device(chain: Chain) -> None:
    chain.login([*ADMIN, *NETZ])
    device = chain.device("SRV-1", place={"rack_id": chain.rack(), "unit": 3})
    chain.link(device, 5, port_id=chain.port(device), management=True)
    chain.add("@", "MX", "10 alias")
    chain.add("fern", "CNAME", "www.example.net.")
    chain.add("text", "TXT", "10.0.0.5")
    chain.add("frei", "A", "10.0.0.99")
    chain.add("fremd", "A", "198.51.100.1")
    chain.add("a", "CNAME", "b")
    chain.add("b", "CNAME", "a")
    zone = chain.zone()
    srv = zone["srv A"]
    assert (srv["state"], srv["address"], srv["entry"]) == ("geraet", "10.0.0.5", "srv-5")
    found = srv["device"]
    assert (found["source"], found["id"], found["name"]) == ("rack", device, "SRV-1")
    assert found["kind_text"] and "Rack" in found["place"] and found["management"]
    assert found["port"] and found["link"] == f"/bestand/racks/geraete/{device}"
    assert srv["way"][0]["link"].endswith("?auswahl=10.0.0.5")
    # Über Namen: jede Station steht auf dem Weg
    assert [step["text"] for step in zone["alias CNAME"]["way"]] == [f"srv.{ZONE}", "10.0.0.5"]
    mail = zone["@ MX"]
    assert [step["text"] for step in mail["way"]] == [f"alias.{ZONE}", f"srv.{ZONE}", "10.0.0.5"]
    assert mail["way"][0]["label"] == "Mailserver" and mail["device"]["id"] == device
    assert zone["frei A"]["state"] == "frei" and zone["fremd A"]["state"] == "fremd"
    # Fremder Name, Text und ein Kreis führen nirgends hin
    for key in ("fern CNAME", "text TXT", "a CNAME", "b CNAME"):
        assert zone[key] is None
    assert zone["vpn A"]["state"] == "ohne"


def test_public_address_and_target(chain: Chain) -> None:
    chain.login([*ADMIN, *NETZ])
    server, firewall = chain.device("SRV-1"), chain.device("FW-1")
    chain.send("put", f"/geraete/{firewall}/adressen/oeffentlich/{chain.public}", {})
    assert chain.ip()["device"]["id"] == firewall
    # Ein Ziel ohne Gerät verdrängt das Gerät an der öffentlichen Adresse nicht
    chain.target("10.0.0.5")
    assert chain.ip()["device"]["id"] == firewall
    chain.link(server, 5)
    behind = chain.ip()
    assert behind["device"]["id"] == server
    assert [step["text"] for step in behind["way"]] == ["10.0.0.5"]
    way = chain.zone()["vpn A"]["way"]
    assert [step["text"] for step in way] == ["192.0.2.5", "10.0.0.5"]


def test_reverse_and_several_addresses(chain: Chain) -> None:
    chain.login([*ADMIN, *NETZ])
    first, second = chain.device("SRV-1"), chain.device("SRV-2")
    chain.link(first, 5)
    chain.add("srv", "A", "10.0.0.6")
    # Zweite Adresse ohne Gerät: kein Hinweis auf weitere
    assert chain.zone()["alias CNAME"]["more"] == 0
    chain.link(second, 6)
    alias = chain.zone()["alias CNAME"]
    assert (alias["device"]["id"], alias["more"]) == (first, 1)
    reverse = NetZone(name="0.0.10.in-addr.arpa", kind="intern")
    chain.db.add(reverse)
    chain.db.flush()
    chain.db.add(NetRecord(zone_id=reverse.id, name="5", type="PTR", value=f"srv.{ZONE}."))
    chain.db.commit()
    try:
        rows = chain.send("get", f"/api/netz/zones/{reverse.id}")["records"]
        assert rows[0]["behind"]["device"]["id"] == first
    finally:
        chain.db.delete(reverse)
        chain.db.commit()


def test_rights(chain: Chain) -> None:
    chain.login([*ADMIN, *NETZ, *STOCK])
    device = chain.device("GEHEIM-1")
    chain.link(device, 5)
    hardware = chain.hardware("pc-geheim").id
    chain.host(6, hardware_id=hardware)
    chain.rename(7, "GEHEIM-1")
    full = chain.net()
    assert full["10.0.0.5"]["device"]["source"] == "rack"
    stock = full["10.0.0.6"]["device"]
    assert (stock["name"], stock["model"]) == ("pc-geheim", f"{PREFIX} pc-geheim")
    assert full["10.0.0.7"]["hint"]["id"] == device
    # Nur „Netz“: dass eins verknüpft ist, aber weder Name noch Vorschlag
    chain.login(NETZ)
    rows = chain.net()
    assert [rows[f"10.0.0.{last}"]["state"] for last in (5, 6, 7)] == [
        "verdeckt",
        "verdeckt",
        "ohne",
    ]
    assert all(row["device"] is None and row["hint"] is None for row in rows.values())
    assert "GEHEIM-1" not in str(chain.zone()) + str(chain.ip())
    assert "pc-geheim" not in str(rows)
    # Verknüpfen ohne Leserecht für die Geräte geht nicht
    path = f"/api/netz/netze/adressen/{chain.hosts[7]}/geraet"
    chain.send("post", path, {"source": "rack", "id": device}, 403)
    chain.send("post", path, {"source": "bestand", "id": hardware}, 403)
    assert chain.bulk("preview", (7,))["affected"] == 0
    # Lesen zeigt den Vorschlag, verknüpfen darf nur, wer das Netz pflegt
    chain.login(["Netz.Reader", "Racks.Reader"])
    hint = chain.net()["10.0.0.7"]
    assert hint["hint"]["name"] == "GEHEIM-1" and not hint["can_link"]
    chain.send("post", path, {"source": "rack", "id": device}, 403)


def test_hints_are_never_ambiguous(chain: Chain) -> None:
    chain.login([*ADMIN, *NETZ, *STOCK])
    device = chain.device("SRV-5")
    assert chain.net()["10.0.0.5"]["hint"]["id"] == device
    hardware = chain.hardware("srv-5")
    # Zwei verschiedene Geräte heißen so
    assert chain.net()["10.0.0.5"]["hint"] is None
    assert chain.net()["10.0.0.6"]["hint"] is None
    hardware.status = "ausgemustert"
    chain.db.commit()
    assert chain.net()["10.0.0.5"]["hint"]["id"] == device
    # Reservierte Adressen bekommen keinen Vorschlag
    chain.host(5, kind="reserviert")
    assert chain.net()["10.0.0.5"]["hint"] is None


def test_link_suggestion(chain: Chain) -> None:
    chain.login([*ADMIN, *NETZ, *STOCK])
    device = chain.device("SRV-5")
    hardware = chain.hardware("srv-6").id
    path = f"/api/netz/netze/adressen/{chain.hosts[5]}/geraet"
    assert chain.net()["10.0.0.5"]["can_link"]
    chain.send("post", path, {"source": "rack", "id": 999999}, 422)
    chain.send("post", path, {"source": "rack", "id": device})
    chain.send("post", path, {"source": "rack", "id": device}, 409)
    assert chain.net()["10.0.0.5"]["device"]["id"] == device
    assert f"Infrastruktur-Gerät Nr. {device}" in chain.history("10.0.0.5")
    assert "10.0.0.5" in str(chain.send("get", f"/geraete/{device}/verlauf"))
    chain.db.expire_all()
    audit = chain.db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).limit(1)).one()
    assert audit.action == "netz_adresse.geaendert"
    # Mehrere auf einmal: nur wo es eindeutig ist
    preview = chain.bulk("preview", (5, 6, 7))
    assert preview["affected"] == 1
    assert {group["reason"] for group in preview["groups"] if group["reason"]} == {
        "hat schon ein Gerät",
        "kein Gerät heißt eindeutig genauso",
    }
    assert chain.bulk("apply", (5, 6, 7))["affected"] == 1
    linked = chain.net()["10.0.0.6"]["device"]
    assert (linked["source"], linked["id"]) == ("bestand", hardware)
    # Rack-Gerät über die Mehrfachaktion steht auch im Verlauf des Geräts
    other = chain.device("SRV-7")
    assert chain.bulk("apply", (7,))["affected"] == 1
    assert "10.0.0.7" in str(chain.send("get", f"/geraete/{other}/verlauf"))


def test_exports_name_the_device(chain: Chain) -> None:
    chain.login([*ADMIN, *NETZ])
    device = chain.device("SRV-1")
    chain.link(device, 5)
    chain.target("10.0.0.5")
    zone = chain.db.scalars(select(NetZone.id).where(NetZone.name == ZONE)).one()

    def rows(path: str, sheet: int = 1) -> str:
        return str(sheet_rows(chain.send("post", path, {"ids": None}), sheet))

    for path, sheet in (
        (f"/api/netz/zones/{zone}/export", 1),
        ("/api/netz/ips/export", 1),
        ("/api/netz/netze/export", 2),
    ):
        text = rows(path, sheet)
        assert "Geräteart" in text and "SRV-1" in text
        chain.login(NETZ)
        text = rows(path, sheet)
        assert "SRV-1" not in text and "(kein Zugriff)" in text
        chain.login([*ADMIN, *NETZ])
