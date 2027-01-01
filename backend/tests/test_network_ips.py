"""IT-Bestand, Netz: öffentliche IP-Adressen (Blöcke, Adressen, DNS-Bezug, fremde Adressen)."""

import ipaddress
from pathlib import Path

import pytest
from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tests.test_admin_settings import HEADERS, settings_with_key
from tests.test_auth import client_for, login_as, make_app
from werkbank.core.app_settings import encrypt_secret
from werkbank.core.models import AuditLog
from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgRun, FgSnapshot
from werkbank.modules.network.ips import (
    DnsView,
    hints_for,
    parse_address,
    parse_block,
    reserved_text,
    usable,
)
from werkbank.modules.network.models import (
    NetIpAddress,
    NetIpBlock,
    NetIpExternal,
    NetRecord,
    NetZone,
)
from werkbank.modules.network.service import address_from_reverse

API = "/api/netz"


# --- ohne Datenbank -------------------------------------------------------------------------


def test_block_and_address_rules() -> None:
    assert str(parse_block(" 203.0.113.8/29 ")) == "203.0.113.8/29"
    assert str(parse_block("2001:DB8:100::/48")) == "2001:db8:100::/48"
    for bad in (
        "203.0.113.9/29",  # Adresse nicht am Anfang
        "203.0.113.8",  # ohne Präfix
        "127.0.0.0/8",
        "169.254.0.0/16",
        "224.0.0.0/8",
        "0.0.0.0/8",
        "10.0.0.0/7",  # zu groß
        "::ffff:0:0/96",
        "fe80::/64",
        "x/24",
        "1" * 60 + "/24",
    ):
        with pytest.raises(HTTPException):
            parse_block(bad)
    assert str(parse_address("2001:DB8::0001")) == "2001:db8::1"
    for bad in ("::ffff:203.0.113.10", "fe80::1%eth0", "host.example.com", ""):
        with pytest.raises(HTTPException):
            parse_address(bad)
    net = ipaddress.ip_network("203.0.113.8/29")
    assert usable(net) == 6 and usable(ipaddress.ip_network("198.51.100.16/31")) == 2
    assert reserved_text(net, ipaddress.ip_address("203.0.113.8")) == "Netz"
    assert reserved_text(net, ipaddress.ip_address("203.0.113.15")) == "Broadcast"
    assert reserved_text(net, ipaddress.ip_address("203.0.113.10")) is None
    assert address_from_reverse("10.113.0.203.in-addr.arpa") == "203.0.113.10"
    assert address_from_reverse("113.0.203.in-addr.arpa") is None
    six = ipaddress.ip_address("2001:db8::1").reverse_pointer
    assert address_from_reverse(six) == "2001:db8::1"


def test_hints() -> None:
    view = DnsView(
        names={"203.0.113.13": ["mail-gw.example.com"], "203.0.113.14": ["alt.example.com"]},
        ptr={"203.0.113.10": ["web.example.com"]},
        reverse_zones=["113.0.203.in-addr.arpa"],
    )
    mail = ipaddress.ip_address("203.0.113.13")
    assert any("PTR" in hint for hint in hints_for(mail, True, view))
    free = hints_for(ipaddress.ip_address("203.0.113.14"), False, view)
    assert any("als frei eingetragen" in hint for hint in free)
    # PTR ohne A: kein Hinweis (der Name kann auch woanders hinzeigen)
    assert hints_for(ipaddress.ip_address("203.0.113.10"), True, view) == []
    # PTR zeigt auf einen anderen Namen als die A-Einträge
    view.names["203.0.113.10"] = ["web2.example.com"]
    assert any(
        "Reverse-Eintrag zeigt" in h
        for h in hints_for(ipaddress.ip_address("203.0.113.10"), True, view)
    )
    # Ohne Reverse-Zone in der Werkbank kein Hinweis auf fehlenden PTR
    view.reverse_zones = []
    assert hints_for(mail, True, view) == []


# --- mit Datenbank --------------------------------------------------------------------------


@pytest.fixture
def db(migrated_db: None, db_session: Session) -> Session:
    from werkbank.modules.network.models import NetIpHistory

    for table in (
        NetIpHistory,
        NetIpExternal,
        NetIpAddress,
        NetIpBlock,
        NetRecord,
        NetZone,
        FgRun,
        FgSnapshot,
        FgDevice,
    ):
        db_session.execute(delete(table))
    db_session.commit()
    return db_session


def zones(db: Session) -> None:
    public = NetZone(name="example.com", kind="oeffentlich", check="oeffentlich")
    internal = NetZone(name="intern.example", kind="intern", check="keine")
    reverse = NetZone(name="113.0.203.in-addr.arpa", kind="oeffentlich", check="oeffentlich")
    db.add_all([public, internal, reverse])
    db.flush()
    db.add_all(
        [
            NetRecord(zone_id=public.id, name="web", type="A", value="203.0.113.10"),
            NetRecord(zone_id=public.id, name="www", type="CNAME", value="web"),
            NetRecord(zone_id=public.id, name="mail-gw", type="A", value="203.0.113.13"),
            NetRecord(zone_id=public.id, name="alt", type="A", value="203.0.113.14"),
            NetRecord(zone_id=public.id, name="shop", type="A", value="192.0.2.40"),
            NetRecord(zone_id=public.id, name="lan", type="A", value="10.0.0.5"),
            NetRecord(zone_id=public.id, name="weg", type="A", value="192.0.2.77", active=False),
            NetRecord(zone_id=internal.id, name="dc", type="A", value="203.0.113.11"),
            NetRecord(zone_id=reverse.id, name="10", type="PTR", value="web.example.com."),
        ]
    )
    db.commit()


@pytest.mark.db
def test_ips_rights_blocks_addresses_and_dns(db: Session, tmp_path: Path) -> None:
    zones(db)
    client = client_for(make_app(settings_with_key(tmp_path)))
    login_as(client, ["Bestand.Reader"], oid="bestand")
    assert client.get(f"{API}/ips").status_code == 403
    login_as(client, ["Netz.Reader"], oid="netz-leser")
    assert client.get(f"{API}/ips").json()["can_edit"] is False
    block = {"cidr": "203.0.113.8/29", "label": "Leitung A", "provider": "Provider C"}
    for method, path, payload in (
        ("post", "/ip-blocks", block),
        ("put", "/ip-blocks/1", block),
        ("delete", "/ip-blocks/1", None),
        ("post", "/ips", {"address": "203.0.113.10", "purpose": "nat"}),
        ("put", "/ips/1", {"address": "203.0.113.10", "purpose": "nat"}),
        ("delete", "/ips/1", None),
        ("post", "/ips/bulk/preview", {"ids": [1], "action": "loeschen"}),
        ("post", "/ips/bulk/apply", {"ids": [1], "action": "loeschen"}),
        ("post", "/ips/extern/accept", {"key": "a|b", "reason": "x"}),
        ("post", "/ips/extern/reopen", {"key": "a|b"}),
    ):
        response = client.request(method, f"{API}{path}", json=payload, headers=HEADERS)
        assert response.status_code == 403, (method, path)

    login_as(client, ["Netz.Reader", "Netz.Editor"], oid="netz-pflege")
    created = client.post(f"{API}/ip-blocks", json=block, headers=HEADERS)
    assert created.status_code == 200, created.text
    block_id = created.json()["id"]
    # Überschneidung und gleiche Blöcke: 409; Vertrag ohne Budget-Recht: 403
    for overlap in ("203.0.113.0/24", "203.0.113.8/30", "203.0.113.8/29"):
        again = client.post(f"{API}/ip-blocks", json={"cidr": overlap}, headers=HEADERS)
        assert again.status_code == 409, overlap
    with_contract = {"cidr": "198.51.100.16/30", "contract_id": 5}
    assert client.post(f"{API}/ip-blocks", json=with_contract, headers=HEADERS).status_code == 403

    def add(address: str, purpose: str = "nat") -> int:
        response = client.post(
            f"{API}/ips",
            json={"address": address, "purpose": purpose, "service": "Web\x00auftritt"},
            headers=HEADERS,
        )
        assert response.status_code == 200, response.text
        return int(response.json()["id"])

    web = add("203.0.113.10")
    mail = add("203.0.113.13", "mail")
    for bad, code in (
        ("203.0.113.10", 409),  # schon eingetragen
        ("203.0.113.8", 422),  # Netz-Adresse
        ("203.0.113.15", 422),  # Broadcast
        ("198.51.100.1", 422),  # in keinem Block
    ):
        response = client.post(
            f"{API}/ips", json={"address": bad, "purpose": "nat"}, headers=HEADERS
        )
        assert response.status_code == code, bad
    wrong_purpose = {"address": "203.0.113.12", "purpose": "irgendwas"}
    assert client.post(f"{API}/ips", json=wrong_purpose, headers=HEADERS).status_code == 422

    data = client.get(f"{API}/ips").json()
    assert data["can_edit"] is True
    (out_block,) = data["blocks"]
    assert out_block["usable"] == 6 and out_block["used"] == 2 and out_block["tiles"] is True
    items = {item["address"]: item for item in data["addresses"]}
    assert items["203.0.113.10"]["service"] == "Web auftritt"
    assert items["203.0.113.10"]["dns"] == {
        "names": ["web.example.com"],
        "via_cname": ["www.example.com"],
        "ptr": ["web.example.com"],
        "reverse_zone": True,
    }
    assert items["203.0.113.10"]["hints"] == []
    assert any("PTR" in hint for hint in items["203.0.113.13"]["hints"])
    assert out_block["updated_at"] >= out_block["created_at"]
    free = {use["address"]: use for use in out_block["free_used"]}
    # Die interne Zone zählt nicht, nur öffentliche Zonen
    assert set(free) == {"203.0.113.14"}
    assert out_block["hints"] == 3  # .13 ohne PTR; .14 frei und ohne PTR
    # Außerhalb der Blöcke: nur fremde öffentliche (bzw. Dokumentations-)Adressen, aktive
    assert [(row["name"], row["address"]) for row in data["external"]] == [
        ("shop.example.com", "192.0.2.40")
    ]

    # Block verkleinern, sodass Adressen herausfallen: 409
    small = client.put(
        f"{API}/ip-blocks/{block_id}", json={"cidr": "203.0.113.8/30"}, headers=HEADERS
    )
    assert small.status_code == 409
    # Adresse ändern
    moved = client.put(
        f"{API}/ips/{mail}",
        json={"address": "203.0.113.12", "purpose": "vpn", "note": "a\nb"},
        headers=HEADERS,
    )
    assert moved.status_code == 200, moved.text
    taken = client.put(
        f"{API}/ips/{mail}", json={"address": "203.0.113.10", "purpose": "vpn"}, headers=HEADERS
    )
    assert taken.status_code == 409

    # Mehrfach: Zweck, dann löschen
    preview = client.post(
        f"{API}/ips/bulk/preview",
        json={"ids": [web, mail, 999], "action": "zweck", "purpose": "vpn"},
        headers=HEADERS,
    ).json()
    assert preview["total"] == 3 and preview["affected"] == 1
    groups = {group["kind"]: group["count"] for group in preview["groups"]}
    assert groups == {"aendern": 1, "gleich": 1, "nicht_moeglich": 1}
    applied = client.post(
        f"{API}/ips/bulk/apply",
        json={"ids": [web, mail], "action": "zweck", "purpose": "vpn"},
        headers=HEADERS,
    )
    assert applied.status_code == 200, applied.text
    assert {item.purpose for item in db.scalars(select(NetIpAddress))} == {"vpn"}
    export = client.post(f"{API}/ips/export", json={"ids": None}, headers=HEADERS)
    assert export.status_code == 200
    assert export.headers["content-type"].startswith("application/vnd.openxmlformats")

    # Fremde Adresse bestätigen und wieder öffnen
    key = "shop.example.com|192.0.2.40"
    accept = {"key": key, "reason": "Hoster E"}
    assert client.post(f"{API}/ips/extern/accept", json=accept, headers=HEADERS).status_code == 200
    assert client.post(f"{API}/ips/extern/accept", json=accept, headers=HEADERS).status_code == 409
    empty = {"key": key, "reason": "   "}
    assert client.post(f"{API}/ips/extern/accept", json=empty, headers=HEADERS).status_code == 422
    unknown = {"key": "x.example.com|192.0.2.1", "reason": "x"}
    assert client.post(f"{API}/ips/extern/accept", json=unknown, headers=HEADERS).status_code == 404
    row = client.get(f"{API}/ips").json()["external"][0]
    assert row["accepted"] is True and row["reason"] == "Hoster E"
    assert (
        client.post(f"{API}/ips/extern/reopen", json={"key": key}, headers=HEADERS).status_code
        == 200
    )
    assert (
        client.post(f"{API}/ips/extern/reopen", json={"key": key}, headers=HEADERS).status_code
        == 404
    )

    # Block löschen nimmt die Adressen mit
    gone = client.delete(f"{API}/ip-blocks/{block_id}", headers=HEADERS)
    assert gone.json() == {"adressen": 2}
    assert list(db.scalars(select(NetIpAddress))) == []
    actions = set(db.scalars(select(AuditLog.action)))
    for action in (
        "ip_block.angelegt",
        "ip_block.geloescht",
        "ip.angelegt",
        "ip.geaendert",
        "ip.mehrfach_zweck",
        "ips.exportiert",
        "ip_extern.bestaetigt",
        "ip_extern.wieder_offen",
    ):
        assert action in actions, action


@pytest.mark.db
def test_ips_firewall_from_fortigate(db: Session, tmp_path: Path) -> None:
    settings = settings_with_key(tmp_path)
    device = FgDevice(
        name="fw-a",
        url="https://fw-a.example.com",
        token_encrypted=encrypt_secret(settings, "geheim"),
        position=0,
        runtime={},
    )
    off = FgDevice(
        name="fw-alt",
        url="https://fw-alt.example.com",
        token_encrypted=encrypt_secret(settings, "geheim"),
        position=1,
        runtime={},
        enabled=False,
    )
    db.add_all([device, off])
    db.flush()
    now = now_utc()
    data = {
        "vips": [
            {
                "name": "web-https",
                "extip": "203.0.113.10",
                "mapped": ["10.0.20.15"],
                "portforward": True,
                "extport": "443",
                "mappedport": "443",
            },
            {"name": "alt-web", "extip": "203.0.113.11", "mapped": ["10.0.20.16"]},
            {"name": "riesig", "extip": "198.51.100.0/16", "mapped": []},
        ],
        "ippools": [{"name": "snat", "start": "203.0.113.12", "end": "203.0.113.12"}],
        "interfaces": [{"name": "wan1", "ip": "203.0.113.9/29"}, {"name": "lan", "ip": ""}],
    }
    db.add(FgSnapshot(device_id=device.id, taken_at=now, seen_at=now, digest="a", data=data))
    db.add(
        FgSnapshot(
            device_id=off.id,
            taken_at=now,
            seen_at=now,
            digest="b",
            data={"vips": [{"name": "alt", "extip": "203.0.113.13", "mapped": []}]},
        )
    )
    db.add(NetIpBlock(cidr="203.0.113.8/29", version=4))
    db.commit()
    block_id = db.scalars(select(NetIpBlock.id)).one()
    db.add(NetIpAddress(block_id=block_id, address="203.0.113.10", purpose="nat"))
    db.commit()

    client = client_for(make_app(settings))
    # Mit „FortiGate lesen“: Einzelheiten
    login_as(client, ["Netz.Reader", "FortiGate.Reader"], oid="netz-fw")
    data_out = client.get(f"{API}/ips").json()
    assert data_out["firewall_details"] is True and data_out["firewall_at"] is not None
    web = data_out["addresses"][0]
    assert web["firewall"] == {
        "uses": [
            {"kind": "vip", "device": "fw-a", "name": "web-https", "detail": "→ 10.0.20.15:443"}
        ],
        "count": 1,
    }
    free = {use["address"]: use for use in data_out["blocks"][0]["free_used"]}
    # .11 (VIP), .12 (IP-Pool), .9 (Interface); das ausgeschaltete Gerät zählt nicht
    assert set(free) == {"203.0.113.9", "203.0.113.11", "203.0.113.12"}
    assert free["203.0.113.11"]["hints"] == [
        "Hier als frei eingetragen, aber genutzt: VIP „alt-web“ auf fw-a."
    ]
    assert free["203.0.113.12"]["firewall"]["uses"][0]["detail"] == "ausgehend (SNAT)"
    # Ohne „FortiGate lesen“: nur, dass die Firewall die Adresse nutzt
    login_as(client, ["Netz.Reader"], oid="netz-leser")
    data_out = client.get(f"{API}/ips").json()
    assert data_out["firewall_details"] is False
    assert data_out["addresses"][0]["firewall"] == {"uses": [], "count": 1}
    free = {use["address"]: use for use in data_out["blocks"][0]["free_used"]}
    assert free["203.0.113.11"]["hints"] == [
        "Hier als frei eingetragen, aber auf der Firewall genutzt."
    ]
    assert "fw-a" not in client.get(f"{API}/ips").text


@pytest.mark.db
def test_ips_software_responsible_and_history(db: Session, tmp_path: Path) -> None:
    from werkbank.modules.network.models import NetIpHistory
    from werkbank.modules.responsibilities.models import Subject
    from werkbank.modules.software.models import Software

    db.execute(delete(NetIpHistory))
    db.execute(delete(Subject).where(Subject.software_id.is_not(None)))
    db.execute(delete(Software))
    db.commit()
    settings = settings_with_key(tmp_path)
    client = client_for(make_app(settings))
    it = ["Netz.Reader", "Netz.Editor", "Bestand.Reader", "Bestand.Editor", "Software.Manager"]
    login_as(client, it, oid="netz-it")
    made = client.post(
        "/api/software", json={"name": "Webauftritt CMS", "kind": "cloud"}, headers=HEADERS
    )
    assert made.status_code == 201, made.text
    software_id = made.json()["id"]
    subject = next(
        item["id"]
        for item in client.get("/api/responsibilities").json()["items"]
        if item["link"] == f"/bestand/software/{software_id}"
    )
    roles = {r["name"]: r["id"] for r in client.get("/api/responsibilities/roles").json()}
    person = client.post(
        f"/api/responsibilities/subjects/{subject}/people",
        json={
            "role_id": roles["verantwortlich"],
            "kind": "intern",
            "oid": "test:tom-muster",
            "name": "Tom Muster",
        },
        headers=HEADERS,
    )
    assert person.status_code == 201, person.text
    client.post(f"{API}/ip-blocks", json={"cidr": "203.0.113.8/29"}, headers=HEADERS)
    bad = client.post(
        f"{API}/ips",
        json={"address": "203.0.113.10", "purpose": "nat", "software_id": 999999},
        headers=HEADERS,
    )
    assert bad.status_code == 422
    item = client.post(
        f"{API}/ips",
        json={"address": "203.0.113.10", "purpose": "nat", "software_id": software_id},
        headers=HEADERS,
    ).json()["id"]
    client.put(
        f"{API}/ips/{item}",
        json={"address": "203.0.113.10", "purpose": "dienst", "software_id": software_id},
        headers=HEADERS,
    )
    out = client.get(f"{API}/ips").json()["addresses"][0]
    assert out["software"]["name"] == "Webauftritt CMS"
    assert out["software"]["link"] == f"/bestand/software/{software_id}"
    assert [(r["role"], r["name"], r["oid"]) for r in out["responsible"]] == [
        ("verantwortlich", "Tom Muster", "test:tom-muster")
    ]
    assert out["responsible_link"] == f"/bestand/zustaendigkeiten?auswahl={subject}"
    choices = client.get(f"{API}/choices/software").json()
    assert {"id": software_id, "name": "Webauftritt CMS"} in choices

    # Nur Netz: Name der Software ja, Zuständige und Link nein
    login_as(client, ["Netz.Reader"], oid="netz-leser")
    out = client.get(f"{API}/ips").json()["addresses"][0]
    assert out["software"] == {"id": software_id, "name": "Webauftritt CMS", "link": None}
    assert out["responsible"] is None and out["responsible_link"] is None
    assert "Tom Muster" not in client.get(f"{API}/ips").text
    assert client.get(f"{API}/choices/software").status_code == 403

    # Verlauf: eintragen, ändern, freigeben, wieder eintragen
    login_as(client, it, oid="netz-it")
    client.delete(f"{API}/ips/{item}", headers=HEADERS)
    client.post(f"{API}/ips", json={"address": "203.0.113.10", "purpose": "vpn"}, headers=HEADERS)
    history = client.get(f"{API}/ip-verlauf", params={"adresse": "203.0.113.10"}).json()
    assert [entry["action"] for entry in history] == [
        "eingetragen",
        "freigegeben",
        "geaendert",
        "eingetragen",
    ]
    changed = history[2]["changes"]
    assert changed == [
        {"feld": "Zweck", "vorher": "NAT auf internen Dienst", "nachher": "Dienst direkt"}
    ]
    assert history[0]["by"] and history[0]["by_oid"] == "test:netz-it"
    assert client.get(f"{API}/ip-verlauf", params={"adresse": "kein"}).status_code == 422
    login_as(client, ["Bestand.Reader"], oid="bestand")
    assert client.get(f"{API}/ip-verlauf", params={"adresse": "203.0.113.10"}).status_code == 403
    # Block löschen nimmt den Verlauf mit
    login_as(client, it, oid="netz-it")
    block_id = client.get(f"{API}/ips").json()["blocks"][0]["id"]
    client.delete(f"{API}/ip-blocks/{block_id}", headers=HEADERS)
    assert client.get(f"{API}/ip-verlauf", params={"adresse": "203.0.113.10"}).json() == []
    db.execute(delete(Subject).where(Subject.software_id.is_not(None)))
    db.execute(delete(Software))
    db.commit()
