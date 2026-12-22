"""DNS-Abgleich: Wire-Format, Vergleich, Lauf ohne Datenbank und das Lesen aus NetBox (für die
Übernahme). Lauf, API und Verwaltung mit Datenbank stehen in test_network.py."""

import struct
from typing import Any

import pytest

from werkbank.core.sessions import now_utc
from werkbank.modules.monitoring import compare
from werkbank.modules.monitoring.dns_check import (
    DnsCheckConfig,
    Soll,
    fingerprint,
    run_check,
)
from werkbank.modules.monitoring.dnswire import WireError, parse_response
from werkbank.modules.monitoring.netbox import (
    NetboxConfig,
    NetboxError,
    auth_header,
    list_all,
    valid_netbox_url,
)
from werkbank.modules.tools.net import Fetched

CODES = {"A": 1, "NS": 2, "CNAME": 5, "SOA": 6, "MX": 15, "TXT": 16, "AAAA": 28}
NOW = now_utc().replace(microsecond=0)


# --- Wire-Format ------------------------------------------------------------------------


def encode_name(name: str) -> bytes:
    out = b""
    for label in name.rstrip(".").split("."):
        out += bytes([len(label)]) + label.encode()
    return out + b"\0"


def rdata(type_name: str, value: str) -> bytes:
    if type_name == "A":
        return bytes(int(part) for part in value.split("."))
    if type_name in ("CNAME", "NS"):
        return encode_name(value)
    if type_name == "MX":
        preference, target = value.split()
        return struct.pack(">H", int(preference)) + encode_name(target)
    if type_name == "TXT":
        raw = value.encode()
        return bytes([len(raw)]) + raw
    if type_name == "SOA":
        mname, rname, *numbers = value.split()
        return encode_name(mname) + encode_name(rname) + struct.pack(">IIIII", *map(int, numbers))
    raise ValueError(type_name)


def response(
    name: str, qtype: str, answers: list[tuple[str, str, int, str]], rcode: int = 0
) -> bytes:
    """Antwort mit Frage und Einträgen (Name, Typ, TTL, Wert); Name der Frage komprimiert."""
    out = struct.pack(">HHHHHH", 0, 0x8180 | rcode, 1, len(answers), 0, 0)
    out += encode_name(name) + struct.pack(">HH", CODES[qtype], 1)
    for owner, type_name, ttl, value in answers:
        head = b"\xc0\x0c" if owner == name else encode_name(owner)
        data = rdata(type_name, value)
        out += head + struct.pack(">HHIH", CODES[type_name], 1, ttl, len(data)) + data
    return out


def test_wire_reads_compressed_names_and_types() -> None:
    parsed = parse_response(
        response(
            "www.example.com",
            "A",
            [
                ("www.example.com", "CNAME", 300, "web.example.net"),
                ("web.example.net", "A", 60, "192.0.2.1"),
                ("www.example.com", "TXT", 10, "v=spf1 -all"),
            ],
        )
    )
    assert parsed.rcode == 0
    assert [(a.name, a.type, a.ttl, a.data) for a in parsed.answers] == [
        ("www.example.com.", "CNAME", 300, "web.example.net."),
        ("web.example.net.", "A", 60, "192.0.2.1"),
        ("www.example.com.", "TXT", 10, '"v=spf1 -all"'),
    ]
    with pytest.raises(WireError):
        parse_response(
            response("x.example.com", "A", [("x.example.com", "A", 1, "192.0.2.1")])[:-2]
        )
    # Zeiger auf sich selbst
    loop = struct.pack(">HHHHHH", 0, 0x8180, 1, 0, 0, 0) + b"\xc0\x0c" + struct.pack(">HH", 1, 1)
    with pytest.raises(WireError):
        parse_response(loop)


# --- Vergleich ----------------------------------------------------------------------------


def test_normalize_and_compare_values() -> None:
    assert compare.normalize_value("MX", "10 mail", "example.com") == ["10 mail.example.com"]
    assert compare.normalize_value("AAAA", "2001:0db8:0:0:0:0:0:1") == ["2001:db8::1"]
    assert compare.normalize_value("CNAME", "web.example.net", "example.com") == [
        "web.example.net",
        "web.example.net.example.com",
    ]
    assert compare.compare_values(
        "TXT", "example.com", ['"v=spf1 -all"'], ['"v=spf1" " -all"']
    ) == (
        [],
        [],
    )
    assert compare.compare_values(
        "MX", "example.com", ["10 mail"], ["10 mail.example.com.", "20 x.example.com."]
    ) == ([], ["20 x.example.com."])
    assert compare.caa_normalized('0 issue "letsencrypt.org"') == "0 issue letsencrypt.org"
    assert (
        compare.caa_normalized("\\# 22 00 05 69737375 65 6C657473656E63727970742E6F7267")
        == "0 issue letsencrypt.org"
    )
    # SOA: Seriennummer zählt nicht
    mine = "ns1.example.com. hostmaster.example.com. 2026111601 3600 900 604800 300"
    theirs = "ns1.example.com. hostmaster.example.com. 2026111602 3600 900 604800 300"
    assert compare.compare_values("SOA", "example.com", [mine], [theirs]) == ([], [])


def test_private_reverse_zones_and_delegations() -> None:
    assert compare.is_private_reverse_zone("16.172.in-addr.arpa")
    assert compare.is_private_reverse_zone("168.192.in-addr.arpa")
    assert not compare.is_private_reverse_zone("2.0.192.in-addr.arpa")
    assert compare.is_private_reverse_zone("d.f.ip6.arpa")
    records = [
        {
            "type": "NS",
            "status": "active",
            "name": "kunde",
            "zone": {"name": "example.com"},
            "value": "ns1.example.net.",
        },
    ]
    delegations = compare.find_delegations(records, {"example.com"})
    assert [d.fqdn for d in delegations] == ["kunde.example.com"]
    assert compare.excluded_by_delegation("www.kunde.example.com", "A", delegations)
    assert not compare.excluded_by_delegation("kunde.example.com", "NS", delegations)


def test_build_row_statuses() -> None:
    def row(expected: list[str], answer: compare.PublicAnswer, **kw: Any) -> compare.Row:
        return compare.build_row(
            fqdn="a.example.com",
            type_name="A",
            zone="example.com",
            expected=expected,
            inactive=kw.get("inactive", []),
            answer=answer,
            configured_ttl=kw.get("ttl"),
            compare_ttl=True,
        )

    assert row(["192.0.2.1"], compare.PublicAnswer(["192.0.2.1"], 60), ttl=300).status == "ok"
    assert row(["192.0.2.1"], compare.PublicAnswer(["192.0.2.1"], 600), ttl=300).status == (
        "abweichend"
    )
    assert row(["192.0.2.1"], compare.PublicAnswer(["192.0.2.2"])).status == "abweichend"
    assert row(["192.0.2.1"], compare.PublicAnswer()).status == "fehlt"
    assert row(["192.0.2.1"], compare.PublicAnswer(error="Zeit")).status == "fehler"
    assert row([], compare.PublicAnswer(), inactive=["192.0.2.9"]).status == "inaktiv"
    assert row([], compare.PublicAnswer(["192.0.2.9"]), inactive=["192.0.2.9"]).status == (
        "abweichend"
    )


# --- NetBox und Lauf ----------------------------------------------------------------------


def test_netbox_url_token_and_paging() -> None:
    assert valid_netbox_url("https://netbox.example.com")
    assert valid_netbox_url("https://10.0.0.5/netbox")
    assert not valid_netbox_url("http://netbox.example.com")
    assert not valid_netbox_url("https://user:pw@netbox.example.com")
    assert not valid_netbox_url("https://netbox.example.com/?x=1")
    assert auth_header("nbt_abc") == "Bearer nbt_abc"
    assert auth_header("0123") == "Token 0123"

    pages = [
        {"count": 3, "next": "x", "results": [{"id": 1}, {"id": 2}]},
        {"count": 3, "next": None, "results": [{"id": 3}]},
    ]
    calls: list[list[tuple[str, str]]] = []

    def get(config: NetboxConfig, path: str, params: list[tuple[str, str]]) -> Any:
        calls.append(params)
        return pages[len(calls) - 1]

    config = NetboxConfig("https://netbox.example.com", "t")
    assert [item["id"] for item in list_all(get, config, "x/")] == [1, 2, 3]
    assert ("offset", "2") in calls[1]
    with pytest.raises(NetboxError):
        list_all(lambda c, p, q: {"oops": 1}, config, "x/")


ZONES: list[dict[str, Any]] = [
    {"id": 1, "name": "example.com", "status": "active", "default_ttl": 3600},
    {"id": 2, "name": "168.192.in-addr.arpa", "status": "active"},
    {"id": 3, "name": "alt.example.org", "status": "deprecated"},
]
RECORDS: list[dict[str, Any]] = [
    {
        "id": 10,
        "zone": {"id": 1, "name": "example.com"},
        "name": "www",
        "type": "A",
        "value": "192.0.2.1",
        "status": "active",
        "display_url": "https://netbox.example.com/x/10",
    },
    {
        "id": 11,
        "zone": {"id": 1, "name": "example.com"},
        "name": "mail",
        "type": "A",
        "value": "192.0.2.5",
        "status": "active",
    },
    {
        "id": 12,
        "zone": {"id": 1, "name": "example.com"},
        "name": "@",
        "type": "MX",
        "value": "10 mail",
        "status": "active",
    },
    {
        "id": 13,
        "zone": {"id": 1, "name": "example.com"},
        "name": "alt",
        "type": "A",
        "value": "192.0.2.9",
        "status": "inactive",
    },
    {
        "id": 14,
        "zone": {"id": 1, "name": "example.com"},
        "name": "kunde",
        "type": "NS",
        "value": "ns1.example.net.",
        "status": "active",
    },
    {
        "id": 15,
        "zone": {"id": 1, "name": "example.com"},
        "name": "www.kunde",
        "type": "A",
        "value": "198.51.100.1",
        "status": "active",
    },
    {
        "id": 16,
        "zone": {"id": 1, "name": "example.com"},
        "name": "@",
        "type": "HINFO",
        "value": "x y",
        "status": "active",
    },
]
PUBLIC: dict[tuple[str, str], list[tuple[str, str, int, str]]] = {
    ("www.example.com", "A"): [("www.example.com", "A", 60, "192.0.2.1")],
    ("mail.example.com", "A"): [("mail.example.com", "A", 60, "192.0.2.6")],
    ("example.com", "MX"): [("example.com", "MX", 60, "10 mail.example.com")],
    ("kunde.example.com", "NS"): [("kunde.example.com", "NS", 60, "ns1.example.net")],
}


def fake_get(config: NetboxConfig, path: str, params: list[tuple[str, str]]) -> Any:
    if path.endswith("zones/"):
        return {"count": len(ZONES), "next": None, "results": ZONES}
    if path.endswith("records/"):
        ids = {int(value) for key, value in params if key == "zone_id"}
        found = [r for r in RECORDS if r["zone"]["id"] in ids]
        return {"count": len(found), "next": None, "results": found}
    if path == "status/":
        return {"netbox-version": "4.4.1", "plugins": {"netbox_dns": "1.4.0"}}
    if path.endswith("views/"):
        return {"count": 1, "next": None, "results": [{"id": 7, "name": "extern"}]}
    raise AssertionError(path)


def question(body: bytes) -> tuple[str, str]:
    pos, labels = 12, []
    while body[pos]:
        labels.append(body[pos + 1 : pos + 1 + body[pos]].decode())
        pos += body[pos] + 1
    code = int.from_bytes(body[pos + 1 : pos + 3], "big")
    return ".".join(labels), {v: k for k, v in CODES.items()}[code]


def fake_fetch(
    method: str, url: str, body: bytes | None, headers: dict[str, str], timeout: float, size: int
) -> Fetched:
    assert url == "https://cloudflare-dns.com/dns-query" and body
    name, qtype = question(body)
    answers = PUBLIC.get((name, qtype))
    return Fetched(200, {}, response(name, qtype, answers or [], rcode=0 if answers else 3))


CONFIG = DnsCheckConfig(resolver="cloudflare", compare_ttl=True)


def soll_from_netbox() -> Soll:
    """Die NetBox-Beispieldaten im Format des Abgleichs (Link wie aus der Werkbank)."""
    records = [
        {**record, "link": f"/bestand/netz/dns/1?auswahl={record['id']}"} for record in RECORDS
    ]
    return Soll(zones=ZONES, records=records)


def test_run_check_only_soll_records() -> None:
    result = run_check(CONFIG, soll_from_netbox(), fetch=fake_fetch)
    by_key = {row.key: row for row in result.rows}
    assert result.zones == 1
    assert result.delegations == ["kunde.example.com"]
    assert result.skipped_types == {"HINFO": 1}
    assert set(by_key) == {
        "www.example.com|A",
        "mail.example.com|A",
        "example.com|MX",
        "alt.example.com|A",
        "kunde.example.com|NS",
    }
    assert by_key["www.example.com|A"].status == "ok"
    assert by_key["www.example.com|A"].netbox_url == "/bestand/netz/dns/1?auswahl=10"
    assert by_key["mail.example.com|A"].status == "abweichend"
    assert by_key["mail.example.com|A"].missing == ["192.0.2.5"]
    assert by_key["example.com|MX"].status == "ok"
    assert by_key["alt.example.com|A"].status == "inaktiv"
    assert by_key["kunde.example.com|NS"].status == "ok"


def test_fingerprint_changes_with_values() -> None:
    first = fingerprint("abweichend", {"netbox": ["192.0.2.5"], "public": ["192.0.2.6"]})
    assert first == fingerprint("abweichend", {"public": ["192.0.2.6"], "netbox": ["192.0.2.5"]})
    assert first != fingerprint("abweichend", {"netbox": ["192.0.2.5"], "public": ["192.0.2.7"]})
    assert first != fingerprint("fehlt", {"netbox": ["192.0.2.5"], "public": ["192.0.2.6"]})
