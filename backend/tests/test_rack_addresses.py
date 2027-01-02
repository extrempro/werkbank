"""IP-Adressen am Rack-Gerät: zuordnen, Zweck, Anschluss, DNS-Namen, Rechte und Verlauf."""

import os
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, delete, func, select, text
from sqlalchemy.orm import Session

from tests.conftest import BACKEND_DIR
from tests.test_admin_settings import settings_with_key
from tests.test_auth import client_for, make_app
from tests.test_racks import ADMIN, EDITOR, READER, World, _clean
from tests.xlsx_util import sheet_rows
from werkbank.core.models import AuditLog
from werkbank.modules.network.models import (
    NetHost,
    NetIpAddress,
    NetIpBlock,
    NetIpHistory,
    NetRecord,
    NetSubnet,
    NetZone,
)
from werkbank.modules.racks.models import RackDevice

pytestmark = pytest.mark.db

NETZ = ["Netz.Reader", "Netz.Editor", "Netz.Admin"]
ZONE = "adressen.example.com"


def _wipe(db: Session) -> None:
    _clean(db)
    for table in (NetIpAddress, NetIpBlock, NetIpHistory):
        db.execute(delete(table))
    db.execute(delete(NetZone).where(NetZone.name == ZONE))
    db.commit()


class Nets(World):
    """Dazu ein Netz mit drei Adressen, eine öffentliche und eine DNS-Zone"""

    def __init__(self, *args: Any) -> None:
        super().__init__(*args)
        subnet = NetSubnet(cidr="10.0.0.0/24", version=4, name="Server")
        block = NetIpBlock(cidr="192.0.2.0/28", version=4)
        zone = NetZone(name=ZONE, kind="intern")
        self.db.add_all([subnet, block, zone])
        self.db.flush()
        self.subnet = subnet.id
        self.hosts = {}
        for last in (5, 6, 7):
            host = NetHost(subnet_id=subnet.id, address=f"10.0.0.{last}", name=f"srv-{last}")
            self.db.add(host)
            self.db.flush()
            self.hosts[last] = host.id
        public = NetIpAddress(block_id=block.id, address="192.0.2.5", purpose="vpn", service="VPN")
        self.db.add(public)
        for name, kind, value in (
            ("srv", "A", "10.0.0.5"),
            ("alias", "CNAME", "srv"),
            ("vpn", "A", "192.0.2.5"),
        ):
            self.db.add(NetRecord(zone_id=zone.id, name=name, type=kind, value=value))
        self.db.flush()
        self.public = public.id
        self.db.commit()

    def link(self, device: int, last: int, code: int = 200, **body: Any) -> Any:
        path = f"/geraete/{device}/adressen/intern/{self.hosts[last]}"
        return self.send("put", path, body, code)

    def shown(self, device: int) -> dict[str, Any]:
        entries = self.send("get", f"/geraete/{device}")["addresses"]
        return {entry["address"]: entry for entry in entries}

    def port(self, device: int, kind: str = "kupfer") -> int:
        groups = self.send("get", f"/geraete/{device}")["ports"]
        return next(int(g["ports"][0]["id"]) for g in groups if g["kind"] == kind)

    def host(self, last: int, code: int = 200, **body: Any) -> Any:
        """Adresse über ihre eigene Seite speichern"""
        full = {"address": f"10.0.0.{last}", "name": f"srv-{last}", **body}
        return self.send("put", f"/api/netz/netze/adressen/{self.hosts[last]}", full, code)

    def history(self, address: str) -> str:
        return str(self.send("get", f"/api/netz/ip-verlauf?adresse={address}"))


@pytest.fixture
def nets(migrated_db: None, db_session: Session, tmp_path: Path) -> Iterator[Nets]:
    _wipe(db_session)
    yield Nets(db_session, client_for(make_app(settings_with_key(tmp_path))))
    _wipe(db_session)


def test_link_from_the_device(nets: Nets) -> None:
    nets.login([*ADMIN, "Netz.Reader"])
    device, other = nets.device("SRV-1"), nets.device("SRV-2")
    port = nets.port(device)
    nets.link(device, 5, port_id=port, purpose="  iLO ", management=True)
    nets.link(device, 6, purpose="Backup")
    nets.send("put", f"/geraete/{device}/adressen/oeffentlich/{nets.public}", {})
    shown = nets.shown(device)
    assert list(shown) == ["10.0.0.5", "10.0.0.6", "192.0.2.5"]
    first = shown["10.0.0.5"]
    assert (first["purpose"], first["port_id"], first["management"]) == ("iLO", port, True)
    # Namen kommen aus den Zonen, auch über CNAME
    assert first["names"] == [f"srv.{ZONE}", f"alias.{ZONE}"]
    assert shown["192.0.2.5"]["names"] == [f"vpn.{ZONE}"]
    assert shown["192.0.2.5"]["purpose"] == "VPN"
    # Nicht wegnehmen, kein fremder Anschluss, kein Strom, kein Zweck bei öffentlichen
    assert "gehört schon zu SRV-1" in nets.link(other, 5, 409)["detail"]
    nets.link(device, 6, 422, port_id=nets.port(other))
    nets.link(device, 6, 422, port_id=nets.port(device, "strom"))
    path = f"/geraete/{device}/adressen/oeffentlich/{nets.public}"
    nets.send("put", path, {"purpose": "x"}, 422)
    nets.send("put", path, {"management": True}, 422)
    nets.send("put", f"/geraete/{device}/adressen/intern/999999", {}, 404)
    taken = nets.send("get", "/auswahl/adressen?q=10.0.0.5")
    assert [(item["label"], item["taken"]) for item in taken] == [("10.0.0.5", "SRV-1")]
    # Höchstens eine Verwaltungsadresse; die bisherige bleibt am Gerät
    nets.link(device, 6, management=True)
    shown = nets.shown(device)
    assert list(shown) == ["10.0.0.6", "10.0.0.5", "192.0.2.5"]
    assert not shown["10.0.0.5"]["management"] and shown["10.0.0.6"]["purpose"] == "Backup"
    # Verlauf am Gerät und an der Adresse
    changes = str(nets.send("get", f"/geraete/{device}/verlauf"))
    assert "10.0.0.6 (Verwaltungsadresse)" in changes
    assert f"Infrastruktur-Gerät Nr. {device}" in nets.history("10.0.0.5")
    # Dasselbe noch einmal schreibt nichts
    count = len(nets.send("get", f"/geraete/{device}/verlauf"))
    nets.link(device, 6, management=True)
    assert len(nets.send("get", f"/geraete/{device}/verlauf")) == count
    # Lösen lässt die Adresse samt Zweck stehen
    nets.send("delete", f"/geraete/{device}/adressen/intern/{nets.hosts[6]}")
    nets.send("delete", f"/geraete/{device}/adressen/intern/{nets.hosts[6]}", None, 404)
    nets.db.expire_all()
    host = nets.db.get_one(NetHost, nets.hosts[6])
    assert (host.rack_device_id, host.purpose) == (None, "Backup")
    assert nets.db.get_one(RackDevice, device).host_id is None


def test_patch_panel_has_none(nets: Nets) -> None:
    nets.login([*ADMIN, *NETZ])
    panel, power = nets.device("PF-1", "patchfeld"), nets.device("PDU-1", "leiste")
    assert "Patchfeld" in nets.link(panel, 5, 422)["detail"]
    nets.host(5, 422, rack_device_id=panel)
    assert nets.send("get", f"/geraete/{panel}")["has_addresses"] is False
    # Eine Steckdosenleiste erst, wenn sie einen Netzwerkanschluss hat
    assert nets.send("get", "/auswahl/geraete?q=-1") == []
    nets.link(power, 5, 422)
    network = {"kind": "kupfer", "prefix": "LAN", "count": 1}
    nets.send("put", f"/geraete/{power}/anschluesse", {"groups": [network]})
    names = {item["label"] for item in nets.send("get", "/auswahl/geraete?q=-1")}
    assert names == {"PDU-1"}
    nets.link(power, 5, management=True)


def test_link_from_the_address(nets: Nets) -> None:
    nets.login([*ADMIN, *NETZ])
    device, other = nets.device("SRV-1"), nets.device("SRV-2")
    port = nets.port(device)
    nets.link(device, 5, management=True)
    nets.host(5, purpose="Verwaltung", rack_device_id=device, rack_port_id=port)
    assert nets.shown(device)["10.0.0.5"]["management"]
    detail = nets.send("get", f"/api/netz/netze/{nets.subnet}")
    first = detail["hosts"][0]
    assert first["device"] == {
        "id": device,
        "name": "SRV-1",
        "port_id": port,
        "port": nets.shown(device)["10.0.0.5"]["port"],
        "management": True,
    }
    # Zu einem anderen Gerät: ist dort nicht von selbst Verwaltungsadresse, beide Verläufe wissen es
    nets.host(5, 422, rack_device_id=other, rack_port_id=port)
    nets.host(5, 422, rack_port_id=port)
    nets.host(5, 422, rack_device_id=999999)
    nets.host(5, rack_device_id=other)
    assert nets.shown(device) == {} and not nets.shown(other)["10.0.0.5"]["management"]
    nets.db.expire_all()
    assert nets.db.get_one(RackDevice, device).host_id is None
    for row in (device, other):
        change = nets.send("get", f"/geraete/{row}/verlauf")[0]["changes"][0]
        assert change["feld"] == "IP-Adressen" and "10.0.0.5" in str(change)
    # Neu vergeben gleich mit Gerät; öffentliche genauso
    body = {"address": "10.0.0.9", "name": "neu", "purpose": "backup", "rack_device_id": device}
    nets.send("post", f"/api/netz/netze/{nets.subnet}/adressen", body)
    path = f"/api/netz/ips/{nets.public}"
    public = {"address": "192.0.2.5", "purpose": "vpn", "service": "VPN"}
    nets.send("put", path, {**public, "rack_device_id": device})
    assert set(nets.shown(device)) == {"10.0.0.9", "192.0.2.5"}
    entry = nets.send("get", "/api/netz/ips")["addresses"][0]
    assert entry["device"]["name"] == "SRV-1" and not entry["device_hidden"]
    # Freigeben steht im Verlauf des Geräts
    nets.send("delete", path)
    assert "192.0.2.5" in str(nets.send("get", f"/geraete/{device}/verlauf")[0])


def test_who_sees_and_links(nets: Nets) -> None:
    nets.login([*ADMIN, *NETZ])
    device = nets.device("SRV-1")
    nets.link(device, 5, purpose="iLO", management=True)
    # Ohne „Racks & Kabel“: Es gibt ein Gerät, aber nicht welches; Speichern lässt es stehen
    nets.login(NETZ, "nur-netz")
    detail = nets.send("get", f"/api/netz/netze/{nets.subnet}")
    assert detail["hosts"][0]["device"] is None and detail["hosts"][0]["device_hidden"]
    assert not detail["can_pick_device"]
    assert "SRV-1" not in str(detail) and "SRV-1" not in nets.history("10.0.0.5")
    nets.host(5, purpose="iLO")
    nets.host(6, 403, rack_device_id=device)
    nets.db.expire_all()
    assert nets.db.get_one(NetHost, nets.hosts[5]).rack_device_id == device
    assert nets.db.get_one(RackDevice, device).host_id == nets.hosts[5]
    excel = nets.send("post", "/api/netz/netze/export", {"ids": None})
    assert "SRV-1" not in str(sheet_rows(excel, 2))
    # Ohne „Netz“: weder am Gerät noch im Verlauf
    nets.login(ADMIN, "nur-racks")
    assert "10.0.0.5" not in str(nets.send("get", f"/geraete/{device}"))
    assert "10.0.0.5" not in str(nets.send("get", f"/geraete/{device}/verlauf"))
    # Nur lesen
    nets.login([*READER, "Netz.Reader"], "liest")
    nets.link(device, 6, 403)
    nets.send("get", "/auswahl/adressen?q=10.0", None, 403)
    nets.host(6, 403, rack_device_id=device)


def test_numbers_need_the_right(nets: Nets) -> None:
    """Ohne „Racks & Kabel“ nimmt der Server kein Gerät und keinen Anschluss an; die Zuordnung
    bleibt stehen"""
    nets.login([*ADMIN, *NETZ])
    device, other = nets.device("SRV-1"), nets.device("SRV-2")
    port = nets.port(device)
    nets.link(device, 5, port_id=port)
    nets.send("put", f"/geraete/{device}/adressen/oeffentlich/{nets.public}", {})
    nets.login(NETZ, "nur-netz")
    tries = [
        {"rack_device_id": number, "rack_port_id": plug}
        for number in (device, other, 999999, None)
        for plug in (port, None)
        if (number, plug) != (None, None)
    ]
    path = f"/api/netz/ips/{nets.public}"
    public = {"address": "192.0.2.5", "purpose": "vpn", "service": "VPN"}
    answers = {str(nets.host(5, 403, **numbers)) for numbers in tries}
    answers |= {str(nets.send("put", path, {**public, **numbers}, 403)) for numbers in tries}
    assert len(answers) == 1
    # Ohne Angabe speichern lässt beide Zuordnungen stehen, auch mit veraltetem Vergleichswert
    nets.host(5, rack_device_before=other)
    nets.send("put", path, {**public, "rack_device_before": other})
    nets.db.expire_all()
    host = nets.db.get_one(NetHost, nets.hosts[5])
    assert (host.rack_device_id, host.rack_port_id) == (device, port)
    assert nets.db.get_one(NetIpAddress, nets.public).rack_device_id == device


def test_areas_on_both_sides(nets: Nets) -> None:
    """Bereich A pflegt sein Gerät, darf Adressen aus Bereich B daran hängen, aber an ihnen nur
    den Zweck ändern, und nichts an fremden Geräten."""
    nets.login([*ADMIN, *NETZ])
    a, b = nets.areas()
    nets.login([*ADMIN, *NETZ])
    mine, foreign = nets.device("SRV-1", area_id=a), nets.device("SRV-2", area_id=b)
    nets.link(foreign, 6)
    nets.login([*READER, "Netz.Reader"], "rack-a")
    nets.link(mine, 5, purpose="Backup")
    nets.link(foreign, 7, 403)
    nets.link(mine, 6, 409)
    nets.send("delete", f"/geraete/{foreign}/adressen/intern/{nets.hosts[6]}", None, 403)
    nets.host(5, 403, name="x")
    nets.send("delete", f"/api/netz/netze/adressen/{nets.hosts[5]}", None, 403)


def test_purposes_and_bulk(nets: Nets) -> None:
    nets.login([*EDITOR, *NETZ])
    ids = list(nets.hosts.values())
    nets.host(5, purpose="iLO")
    body = {"ids": ids[1:], "action": "zweck", "purpose": "Backup"}
    preview = nets.send("post", "/api/netz/netze/adressen/bulk/preview", body)
    assert preview["affected"] == 2
    assert nets.send("post", "/api/netz/netze/adressen/bulk/apply", body)["affected"] == 2
    assert nets.send("get", "/api/netz/netze/auswahl/zwecke") == ["Backup", "iLO"]
    hits = nets.send("get", "/api/netz/netze/suche?q=backup")
    assert [hit["address"] for hit in hits] == ["10.0.0.6", "10.0.0.7"]
    # Mehrfach freigeben steht auch am Gerät
    device = nets.device("SRV-1")
    nets.link(device, 5)
    nets.send("post", "/api/netz/netze/adressen/bulk/apply", {"ids": ids, "action": "freigeben"})
    assert nets.shown(device) == {}
    change = nets.send("get", f"/geraete/{device}/verlauf")[0]["changes"][0]
    assert (change["vorher"], change["nachher"]) == ("10.0.0.5", "")


def test_what_happens_on_delete(nets: Nets) -> None:
    nets.login([*ADMIN, *NETZ])
    device = nets.device("SRV-1")
    nets.link(device, 5, port_id=nets.port(device), management=True)
    nets.send("put", f"/geraete/{device}/anschluesse", {"groups": []})
    assert nets.shown(device)["10.0.0.5"]["port_id"] is None
    nets.send("delete", f"/geraete/{device}")
    nets.db.expire_all()
    assert nets.db.get_one(NetHost, nets.hosts[5]).rack_device_id is None
    device = nets.device("SRV-1")
    nets.link(device, 5, management=True)
    nets.send("delete", f"/api/netz/netze/{nets.subnet}")
    assert nets.shown(device) == {}
    assert "10.0.0.5" in str(nets.send("get", f"/geraete/{device}/verlauf")[0])
    assert nets.db.scalar(select(func.count()).select_from(NetHost)) == 0


def test_history_when_the_device_goes(nets: Nets) -> None:
    """Fällt das Gerät oder sein Anschluss weg, weiß das auch der Verlauf der Adresse"""
    nets.login([*ADMIN, *NETZ])
    device = nets.device("SRV-1")
    nets.link(device, 5, port_id=nets.port(device))
    path = f"/geraete/{device}/adressen/oeffentlich/{nets.public}"
    nets.send("put", path, {})

    def newest(address: str) -> dict[str, str]:
        entry = nets.send("get", f"/api/netz/ip-verlauf?adresse={address}")[0]
        return dict(entry["changes"][0])

    nets.send("put", f"/geraete/{device}/anschluesse", {"groups": []})
    assert newest("10.0.0.5")["nachher"] == f"Infrastruktur-Gerät Nr. {device}"
    nets.send("delete", f"/geraete/{device}")
    for address in ("10.0.0.5", "192.0.2.5"):
        gone = {
            "feld": "Infrastruktur-Gerät",
            "vorher": f"Infrastruktur-Gerät Nr. {device}",
            "nachher": "",
        }
        assert newest(address) == gone
    device = nets.device("SRV-2")
    nets.link(device, 6, management=True)
    nets.send("post", "/geraete/bulk/apply", {"ids": [device], "action": "loeschen"})
    assert newest("10.0.0.6")["nachher"] == ""
    assert "gelöst: 10.0.0.6 (Verwaltungsadresse)" in str(
        nets.db.scalars(select(AuditLog.details).order_by(AuditLog.id.desc())).first()
    )


def test_history_hides_the_device(nets: Nets) -> None:
    nets.login([*ADMIN, *NETZ])
    device = nets.device("SRV-1")
    nets.link(device, 5)
    nets.link(device, 5, port_id=nets.port(device))
    nets.login(NETZ, "nur-netz")
    entries = nets.send("get", "/api/netz/ip-verlauf?adresse=10.0.0.5")
    # Der Anschluss allein ergibt keinen Eintrag
    assert [entry["changes"] for entry in entries] == [
        [{"feld": "Infrastruktur-Gerät", "vorher": "", "nachher": "Infrastruktur-Gerät"}]
    ]


def test_public_address_changes(nets: Nets) -> None:
    nets.login([*ADMIN, *NETZ])
    device = nets.device("SRV-1")
    body = {"address": "192.0.2.5", "purpose": "vpn", "service": "VPN", "rack_device_id": device}
    nets.send("put", f"/api/netz/ips/{nets.public}", body)
    nets.send("put", f"/api/netz/ips/{nets.public}", {**body, "address": "192.0.2.6"})
    change = nets.send("get", f"/geraete/{device}/verlauf")[0]["changes"][0]
    assert (change["vorher"], change["nachher"]) == ("192.0.2.5", "192.0.2.6")


def test_no_patch_panel_with_addresses(nets: Nets) -> None:
    nets.login([*ADMIN, *NETZ])
    device = nets.device("SRV-1")
    nets.link(device, 5)
    body = {"name": "SRV-1", "kind": "patchfeld", "units": 1}
    assert "Löse sie zuerst" in nets.send("put", f"/geraete/{device}", body, 409)["detail"]
    nets.send("delete", f"/geraete/{device}/adressen/intern/{nets.hosts[5]}")
    nets.send("put", f"/geraete/{device}", body)


def test_nobody_loses_a_link(nets: Nets) -> None:
    """Zwei Seiten pflegen dieselbe Adresse: Wer mit altem Stand speichert, löst nichts"""
    nets.login([*ADMIN, *NETZ])
    device = nets.device("SRV-1")
    nets.link(device, 5)
    nets.host(5, 409, rack_device_id=None, rack_device_before=None)
    assert "10.0.0.5" in nets.shown(device)
    nets.host(5, rack_device_id=None, rack_device_before=device)
    assert nets.shown(device) == {}


def test_shared_management_address(nets: Nets) -> None:
    """Bis 0.338 konnten zwei Geräte dieselbe Verwaltungsadresse nennen"""
    nets.login([*ADMIN, *NETZ])
    first, second = nets.device("SRV-1"), nets.device("SRV-2")
    for row in (first, second):
        nets.db.get_one(RackDevice, row).host_id = nets.hosts[5]
    nets.db.commit()
    assert "SRV-2" in nets.link(first, 5, 409, management=True)["detail"]
    nets.send("delete", f"/geraete/{second}/adressen/intern/{nets.hosts[5]}")
    nets.link(first, 5, management=True)
    # An der Adresse gewählt, gehört sie danach nur noch dorthin
    nets.db.expire_all()
    nets.db.get_one(RackDevice, second).host_id = nets.hosts[6]
    nets.db.commit()
    nets.host(6, rack_device_id=first)
    assert nets.shown(second) == {} and set(nets.shown(first)) == {"10.0.0.5", "10.0.0.6"}


def test_inventory_link_is_shown(nets: Nets) -> None:
    """Adresse am selben Gerät im IT-Bestand: sichtbar, bis sie woanders zugeordnet ist"""
    hardware = nets.hardware("SRV-1").id
    nets.login([*ADMIN, *NETZ, "Bestand.Reader"])
    device, other = nets.device("SRV-1", hardware_id=hardware), nets.device("SRV-2")
    nets.host(5, hardware_id=hardware)
    assert nets.shown(device)["10.0.0.5"]["linked"] is False
    nets.link(other, 5)
    assert nets.shown(device) == {} and nets.shown(other)["10.0.0.5"]["linked"]


def test_migration_keeps_management_addresses(migrated_db: None) -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        command.downgrade(cfg, "0174")
        with engine.begin() as conn:
            net = conn.scalar(
                text(
                    "INSERT INTO net_subnets (cidr, version, name) "
                    "VALUES ('10.175.0.0/24', 4, 'T175') RETURNING id"
                )
            )
            hosts = [
                conn.scalar(
                    text(
                        "INSERT INTO net_hosts (subnet_id, address, name) "
                        "VALUES (:net, :address, 'T175') RETURNING id"
                    ),
                    {"net": net, "address": f"10.175.0.{last}"},
                )
                for last in (1, 2, 3)
            ]
            # Die zweite Adresse nutzen zwei Geräte: Welchem sie gehört, bliebe geraten
            for name, host in (("a", hosts[0]), ("b", hosts[1]), ("c", hosts[1])):
                conn.execute(
                    text(
                        "INSERT INTO rack_devices (name, kind, units, fields, host_id) "
                        "VALUES (:name, 'server', 1, '{}', :host)"
                    ),
                    {"name": f"T175 {name}", "host": host},
                )
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            rows = conn.execute(
                text(
                    "SELECT d.name FROM net_hosts h LEFT JOIN rack_devices d "
                    "ON d.id = h.rack_device_id WHERE h.name = 'T175' ORDER BY h.address"
                )
            ).all()
            assert [row[0] for row in rows] == ["T175 a", None, None]
        command.downgrade(cfg, "0174")
        with engine.begin() as conn:
            kept = text(
                "SELECT count(*) FROM rack_devices WHERE name LIKE 'T175%' AND host_id IS NOT NULL"
            )
            assert conn.scalar(kept) == 3
    finally:
        command.upgrade(cfg, "head")
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM rack_devices WHERE name LIKE 'T175%'"))
            conn.execute(text("DELETE FROM net_subnets WHERE name = 'T175'"))
        engine.dispose()


def test_give_a_new_address(nets: Nets) -> None:
    """Vergeben und zuordnen in einem Schritt, mit den Rechten für Gerät und Netz"""
    nets.login([*ADMIN, *NETZ])
    device = nets.device("SRV-1")
    path, port = f"/geraete/{device}/adressen", nets.port(device)
    body = {"subnet_id": nets.subnet, "address": "10.0.0.1"}
    given = {**body, "port_id": port, "purpose": " Verwaltung ", "management": True}
    nets.send("post", path, given)
    row = nets.shown(device)["10.0.0.1"]
    assert (row["name"], row["purpose"], row["port_id"]) == ("SRV-1", "Verwaltung", port)
    assert row["management"]
    # Schon vergeben, falsches Netz, fremder Anschluss: Es entsteht nichts
    nets.send("post", path, body, 409)
    nets.send("post", path, {**body, "address": "10.0.1.1"}, 422)
    other = nets.port(nets.device("SRV-2"))
    nets.send("post", path, {**body, "address": "10.0.0.2", "port_id": other}, 422)
    assert list(nets.shown(device)) == ["10.0.0.1"]
    assert "eingetragen" in nets.history("10.0.0.1")
    assert "Verwaltungsadresse" in str(nets.send("get", f"/geraete/{device}/verlauf"))
    free = {**body, "address": "10.0.0.2"}
    # Das Gerät pflegen reicht nicht, das Netz auch nicht
    for roles in ([*ADMIN, "Netz.Reader"], [READER[0], *NETZ], ADMIN):
        nets.login(roles, "-".join(roles)[:30])
        nets.send("post", path, free, 403)
