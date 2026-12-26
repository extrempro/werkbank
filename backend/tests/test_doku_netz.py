# ruff: noqa: F811  (Fixtures aus test_doku)
"""Dokumentation und Netz: Verweise auf DNS-Zonen, DNS-Einträge und öffentliche IP-Adressen,
Live-Baustein „DNS-Zone“ und Rückverweise, alles mit den Rechten der lesenden Person."""

from collections.abc import Iterator

import pytest
from sqlalchemy import delete
from sqlalchemy.orm import Session

from tests.test_doku import BASE, client_for, db, space  # noqa: F401
from tests.test_doku_d3 import page_with, ref
from werkbank.modules.network.models import (
    NetIpAddress,
    NetIpBlock,
    NetIpExternal,
    NetRecord,
    NetZone,
)

NETZ = ["Doku.Nutzer", "Netz.Reader"]


@pytest.fixture
def netz(db: Session) -> Iterator[dict[str, int]]:
    for table in (NetIpExternal, NetIpAddress, NetIpBlock, NetRecord, NetZone):
        db.execute(delete(table))
    zone = NetZone(name="example.com", kind="oeffentlich", check="oeffentlich")
    db.add(zone)
    db.flush()
    mail = NetRecord(zone_id=zone.id, name="mail-gw", type="A", value="203.0.113.13")
    spf = NetRecord(zone_id=zone.id, name="@", type="TXT", value='"v=spf1 -all"')
    mx = NetRecord(zone_id=zone.id, name="@", type="MX", value="10 mail")
    block = NetIpBlock(cidr="203.0.113.8/29", version=4)
    db.add_all([mail, spf, mx, block])
    db.flush()
    address = NetIpAddress(
        block_id=block.id, address="203.0.113.13", purpose="mail", service="Mail-Gateway"
    )
    db.add(address)
    db.commit()
    yield {"zone": zone.id, "mail": mail.id, "ip": address.id}
    db.rollback()
    for table in (NetIpAddress, NetIpBlock, NetRecord, NetZone):
        db.execute(delete(table))
    db.commit()


def test_netz_refs_live_block_and_backlinks(db: Session, space: int, netz: dict[str, int]) -> None:
    ina = client_for("Ina Beispiel", NETZ)
    lea = client_for("Lea Leser", ["Doku.Nutzer"])
    zone, mail, ip = str(netz["zone"]), str(netz["mail"]), str(netz["ip"])
    refs = [
        {"kind": "zone", "id": zone},
        {"kind": "dnseintrag", "id": mail},
        {"kind": "ip", "id": ip},
    ]
    seen = ina.post(f"{BASE}/refs/resolve", json={"refs": refs}).json()
    assert [(r["title"], r["status"]) for r in seen] == [
        ("example.com", "stimmt"),
        ("mail-gw.example.com · A", "noch nicht geprüft"),
        ("203.0.113.13", "Mail-Gateway"),
    ]
    assert seen[1]["href"] == f"/bestand/netz/dns/{zone}?auswahl={mail}"
    assert seen[2]["href"] == f"/bestand/netz/ips?auswahl=ip-{ip}"
    # Ohne Recht „Netz“: nichts über die Objekte, auch nicht, ob es sie gibt
    hidden = lea.post(f"{BASE}/refs/resolve", json={"refs": refs}).json()
    assert all(not r["allowed"] and not r["found"] and not r["title"] for r in hidden)

    # Suche beim Einfügen
    found = ina.get(f"{BASE}/refs/search", params={"kind": "dnseintrag", "q": "mail-gw.example"})
    assert [h["id"] for h in found.json()] == [mail]
    by_ip = ina.get(f"{BASE}/refs/search", params={"kind": "ip", "q": "Gateway"}).json()
    assert [h["id"] for h in by_ip] == [ip]
    assert (
        ina.get(f"{BASE}/refs/search", params={"kind": "zone", "q": "exam"}).json()[0]["id"] == zone
    )
    assert lea.get(f"{BASE}/refs/search", params={"kind": "ip", "q": "203"}).json() == []

    # Live-Baustein „DNS-Zone“ mit Filter nach Typ und Name
    block = ina.post(
        f"{BASE}/live-bausteine/daten", json={"kind": "dns", "zone": netz["zone"], "rtype": "TXT"}
    ).json()
    assert block["title"] == "example.com · Typ TXT"
    assert [(r["number"], r["who"], r["title"]) for r in block["rows"]] == [
        ("@", "TXT", '"v=spf1 -all"')
    ]
    named = ina.post(
        f"{BASE}/live-bausteine/daten", json={"kind": "dns", "zone": netz["zone"], "q": "mail"}
    ).json()
    assert [r["number"] for r in named["rows"]] == ["mail-gw"]
    # Fester Wert für das Aussehen, Gesamtzahl und Link zur Zone
    assert (named["rows"][0]["state"], named["rows"][0]["status"]) == (
        "offen",
        "noch nicht geprüft",
    )
    assert named["total"] == 1 and named["href"] == f"/bestand/netz/dns/{netz['zone']}"
    empty = ina.post(f"{BASE}/live-bausteine/daten", json={"kind": "dns"}).json()
    assert empty["rows"] is None and empty["note"]
    bad = ina.post(
        f"{BASE}/live-bausteine/daten", json={"kind": "dns", "zone": 1, "rtype": "HINFO"}
    )
    assert bad.status_code == 422
    denied = lea.post(f"{BASE}/live-bausteine/daten", json={"kind": "dns", "zone": netz["zone"]})
    assert denied.json()["allowed"] is False and denied.json()["rows"] is None
    options = ina.get(f"{BASE}/live-bausteine/optionen").json()
    assert {"id": netz["zone"], "name": "example.com"} in options["zones"]
    assert lea.get(f"{BASE}/live-bausteine/optionen").json()["zones"] == []

    # Rückverweise: Zone über Verweis und über den Live-Baustein, IP über Verweis
    by_ref = page_with(ina, space, "Mail-Ablauf", ref("ip", ip))
    live_page = page_with(ina, space, "SPF", {"type": "text", "text": "SPF"})
    body = {
        "type": "doc",
        "content": [
            {"type": "liveBlock", "attrs": {"kind": "dns", "zone": netz["zone"], "rtype": "TXT"}}
        ],
    }
    saved = ina.put(
        f"{BASE}/pages/{live_page['id']}",
        json={"title": "SPF", "content": body, "revision": live_page["revision"]},
    )
    assert saved.status_code == 200, saved.text
    back_zone = ina.get(f"{BASE}/backlinks", params={"kind": "zone", "id": zone}).json()
    assert [p["id"] for p in back_zone] == [live_page["id"]]
    back_ip = ina.get(f"{BASE}/backlinks", params={"kind": "ip", "id": ip}).json()
    assert [p["id"] for p in back_ip] == [by_ref["id"]]
    # Ohne Recht „Netz“ keine Rückverweise
    assert lea.get(f"{BASE}/backlinks", params={"kind": "ip", "id": ip}).json() == []
    # Ungültige Typen im Inhalt lehnt der Server ab
    wrong = {
        "type": "doc",
        "content": [{"type": "liveBlock", "attrs": {"kind": "dns", "rtype": "<b>"}}],
    }
    again = ina.get(f"{BASE}/pages/{live_page['id']}").json()
    rejected = ina.put(
        f"{BASE}/pages/{live_page['id']}",
        json={"title": "SPF", "content": wrong, "revision": again["revision"]},
    )
    assert rejected.status_code == 422
