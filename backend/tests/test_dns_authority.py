"""TTL direkt vom zuständigen Nameserver: wen der Abgleich fragt, was zählt und wann er schätzt."""

import socket
from typing import Any

import pytest

from tests.test_monitoring import response
from werkbank.modules.monitoring import dns_authority
from werkbank.modules.monitoring.compare import PublicAnswer
from werkbank.modules.monitoring.dns_authority import Authority, is_public, public_transport
from werkbank.modules.monitoring.dns_check import CheckResult, DnsCheckConfig, Soll, run_check
from werkbank.modules.tools.net import Fetched, NetError

NAME = "www.example.com"
# Öffentliche Adressen bekannter Resolver; in diesen Tests geht nichts ins Netz
FIRST, SECOND = "1.1.1.1", "9.9.9.9"
CONFIG = DnsCheckConfig(resolver="cloudflare", compare_ttl=True)


class Nameservers:
    """Antworten je Adresse: TTL des A-Eintrags, None: keine Antwort."""

    def __init__(self, ttls: dict[str, int | None], *, authoritative: bool = True) -> None:
        self.ttls = ttls
        self.authoritative = authoritative
        self.asked: list[str] = []
        self.queries: list[bytes] = []

    def __call__(self, server: str, query: bytes) -> bytes:
        self.asked.append(server)
        self.queries.append(query)
        ttl = self.ttls[server]
        if ttl is None:
            raise NetError("antwortet nicht")
        wire = bytearray(response(NAME, "A", [(NAME, "A", ttl, "192.0.2.1")]))
        if self.authoritative:
            wire[2] |= 0x04
        return bytes(wire)


def lookup(name: str, kind: str) -> PublicAnswer:
    answers = {
        ("example.com", "NS"): ["ns1.example.net.", "ns2.example.net."],
        ("ns1.example.net", "A"): [FIRST],
        ("ns2.example.net", "A"): [SECOND],
        (NAME, "A"): ["192.0.2.1"],
    }
    return PublicAnswer(values=answers.get((name, kind), []), ttl=120)


def exact(send: Nameservers, configured: int = 300, zone: str = "example.com") -> Any:
    authority = Authority(lookup, send)
    authority.prepare([zone])
    return authority, authority.ttl(zone, NAME, "A", configured)


@pytest.mark.parametrize(
    "address",
    [
        *("10.0.0.1", "127.0.0.1", "169.254.169.254", "100.64.0.1", "192.0.2.1", "0.0.0.0"),  # noqa: S104
        *("224.0.0.1", "240.0.0.1", "255.255.255.255", "::1", "2001:4860:4860::8888"),
        *("::ffff:10.0.0.1", "64:ff9b::a00:1", "ns1.example.net", "1.1.1.1 ", "010.0.0.1", ""),
    ],
)
def test_only_public_ipv4_addresses_are_asked(
    address: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    def never(*_args: Any) -> Any:
        raise AssertionError("Verbindung aufgebaut")

    monkeypatch.setattr(dns_authority, "exchange", never)
    monkeypatch.setattr(socket, "socket", never)
    assert not is_public(address)
    with pytest.raises(NetError):
        public_transport(address, b"")


def test_public_address_goes_to_the_checked_address(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(dns_authority, "exchange", lambda server, query: server.encode() + query)
    assert public_transport(FIRST, b"?") == b"1.1.1.1?"


def test_internal_address_of_a_nameserver_is_never_asked() -> None:
    """Ein fremder Nameserver-Name zeigt auf eine interne Adresse."""
    send = Nameservers({SECOND: 300})
    authority = Authority(
        lambda name, kind: (
            PublicAnswer(values=["10.0.0.1", "127.0.0.1"])
            if name == "ns1.example.net"
            else lookup(name, kind)
        ),
        send,
    )
    authority.prepare(["example.com"])
    found = authority.ttl("example.com", NAME, "A", 300)
    assert found is not None and found.server == "ns2.example.net"
    assert send.asked == [SECOND]


def test_same_ttl_needs_one_server_and_no_recursion() -> None:
    send = Nameservers({FIRST: 300, SECOND: 300})
    _, found = exact(send)
    assert found.ttl == 300 and found.server == "ns1.example.net"
    assert send.asked == [FIRST]
    assert send.queries[0][2:4] == b"\x00\x00"


def test_difference_needs_agreement() -> None:
    assert exact(Nameservers({FIRST: 600, SECOND: 600}))[1].ttl == 600
    assert exact(Nameservers({FIRST: 600, SECOND: 555}))[1] is None
    # Nur einer antwortet: Seine Angabe zählt
    assert exact(Nameservers({FIRST: None, SECOND: 600}))[1].ttl == 600


def test_answers_without_authority_do_not_count() -> None:
    authority, found = exact(Nameservers({FIRST: 600, SECOND: 600}, authoritative=False))
    assert found is None and authority.blocked


def test_ttl_beyond_the_limit_does_not_count() -> None:
    assert exact(Nameservers({FIRST: 2**31, SECOND: 2**31}))[1] is None


def test_parent_zone_answers_for_a_zone_that_is_none_in_public() -> None:
    assert exact(Nameservers({FIRST: 300, SECOND: 300}), zone="sub.example.com")[1].ttl == 300
    assert exact(Nameservers({}), zone="example.org")[1] is None


def test_silent_servers_are_dropped() -> None:
    send = Nameservers({FIRST: None, SECOND: None})
    authority = Authority(lookup, send)
    authority.prepare(["example.com"])
    for _ in range(10):
        assert authority.ttl("example.com", NAME, "A", 300) is None
    assert len(send.asked) == 2 * dns_authority.MAX_FAILURES and authority.blocked


def test_stops_when_nobody_answers_and_when_time_is_up() -> None:
    addresses = [f"9.9.9.{number}" for number in range(1, 21)]
    zones = [f"z{number}.example" for number in range(20)]

    def many(name: str, kind: str) -> PublicAnswer:
        if kind == "NS":
            return PublicAnswer(values=[f"ns.{name}"])
        return PublicAnswer(values=[addresses[zones.index(name.removeprefix("ns."))]])

    send = Nameservers(dict.fromkeys(addresses))
    authority = Authority(many, send)
    authority.prepare(zones)
    for zone in zones:
        authority.ttl(zone, NAME, "A", 300)
    assert len(send.asked) == dns_authority.BLOCKED_AFTER

    late = Nameservers({FIRST: 300})
    authority = Authority(lookup, late, budget=0)
    authority.prepare(["example.com"])
    assert authority.ttl("example.com", NAME, "A", 300) is None and late.asked == []


# --- im Lauf ----------------------------------------------------------------------------------


def soll(ttl: int, *, source: str = "oeffentlich", kind: str = "A", name: str = "www") -> Soll:
    zone = {"id": 1, "name": "example.com", "default_ttl": ttl, "status": "active"}
    value = "192.0.2.1" if kind == "A" else "ns1.example.net."
    record = {"id": 1, "zone": zone, "name": name, "type": kind, "value": value, "ttl": None}
    return Soll(zones=[{**zone, "source": source}], records=[{**record, "status": "active"}])


def check(
    monkeypatch: pytest.MonkeyPatch,
    send: Any,
    wanted: Soll,
    config: DnsCheckConfig = CONFIG,
    **extra: Any,
) -> CheckResult:
    monkeypatch.setattr(
        "werkbank.modules.monitoring.dns_check.resolve",
        lambda _fetch, _resolver, name, kind: lookup(name, kind),
    )
    return run_check(config, wanted, authority=send, **extra)


def test_run_notices_a_ttl_that_is_too_high_in_the_zone(monkeypatch: pytest.MonkeyPatch) -> None:
    send = Nameservers({FIRST: 300, SECOND: 300})
    result = check(monkeypatch, send, soll(3600))
    row = result.rows[0]
    assert (row.status, row.public_ttl, row.zone_ttl) == ("abweichend", 300, 3600)
    assert row.ttl_server == "ns1.example.net" and result.ttl_estimated is False
    assert check(monkeypatch, send, soll(300)).rows[0].status == "ok"


def test_run_estimates_without_nameserver(monkeypatch: pytest.MonkeyPatch) -> None:
    send = Nameservers({FIRST: None, SECOND: None})
    result = check(monkeypatch, send, soll(3600))
    # Restzeit 120 ist kleiner als in der Zone: keine Aussage, keine Abweichung
    assert result.rows[0].status == "ok" and result.ttl_estimated is True
    row = check(monkeypatch, send, soll(60)).rows[0]
    assert (row.status, row.public_ttl, row.ttl_server) == ("abweichend", 120, None)


def test_run_asks_no_nameserver_when_ttl_does_not_count(monkeypatch: pytest.MonkeyPatch) -> None:
    send = Nameservers({})
    without = DnsCheckConfig(resolver="cloudflare", compare_ttl=False)
    assert check(monkeypatch, send, soll(3600), without).rows[0].status == "ok"
    # NS einer Unterzone: Deren TTL sagt nichts über den Eintrag in dieser Zone
    check(monkeypatch, send, soll(3600, kind="NS", name="kunde"))
    assert send.asked == []


def test_internal_zone_never_reaches_public_servers(monkeypatch: pytest.MonkeyPatch) -> None:
    def never(*_args: Any) -> Any:
        raise AssertionError("öffentlich gefragt")

    monkeypatch.setattr("werkbank.modules.monitoring.dns_check.resolve", never)
    config = DnsCheckConfig("cloudflare", compare_ttl=True, internal_servers=("10.0.0.10",))
    answers = Nameservers({"10.0.0.10": 300})
    result = run_check(config, soll(3600, source="intern"), transport=answers, authority=never)
    row = result.rows[0]
    assert (row.status, row.public_ttl, row.ttl_server) == ("abweichend", 300, "10.0.0.10")
    # Ein weiterleitender Server nennt nur die Restzeit
    answers = Nameservers({"10.0.0.10": 300}, authoritative=False)
    result = run_check(config, soll(3600, source="intern"), transport=answers, authority=never)
    assert result.rows[0].status == "ok"


# --- Wildcard-Einträge --------------------------------------------------------------------------


def query_name(query: bytes) -> str:
    labels, pos = [], 12
    while query[pos]:
        labels.append(query[pos + 1 : pos + 1 + query[pos]].decode())
        pos += query[pos] + 1
    return ".".join(labels)


def cname_answer(query: bytes, *, authoritative: bool = False) -> bytes:
    name = query_name(query)
    wire = bytearray(response(name, "CNAME", [(name, "CNAME", 300, "ziel.example.net")]))
    wire[0:2] = query[0:2]
    if authoritative:
        wire[2] |= 0x04
    return bytes(wire)


@pytest.mark.parametrize("source", ["oeffentlich", "intern"])
@pytest.mark.parametrize("name", ["*", "*.dev"])
def test_run_compares_wildcards(source: str, name: str) -> None:
    asked: list[str] = []

    def fetch(_method: str, _url: str, body: bytes | None, *_rest: Any) -> Fetched:
        assert body is not None
        asked.append(query_name(body))
        # Nameserver der Zone gibt es hier nicht; dann zählt die Restzeit des Resolvers
        if body[-4:-2] == b"\x00\x02":
            return Fetched(200, {}, response(query_name(body), "NS", []))
        return Fetched(200, {}, cname_answer(body))

    def intern(_server: str, query: bytes) -> bytes:
        asked.append(query_name(query))
        return cname_answer(query, authoritative=True)

    config = DnsCheckConfig("cloudflare", compare_ttl=True, internal_servers=("10.0.0.10",))
    for value, status in (("ziel.example.net.", "ok"), ("alt.example.net.", "abweichend")):
        wanted = soll(300, source=source, kind="CNAME", name=name)
        wanted.records[0]["value"] = value
        row = run_check(config, wanted, fetch=fetch, transport=intern).rows[0]
        assert (row.key, row.status) == (f"{name}.example.com|CNAME", status)
        assert row.public == ["ziel.example.net."]
    assert f"{name}.example.com" in asked


def test_nameserver_tells_the_ttl_of_a_wildcard() -> None:
    authority = Authority(lookup, lambda _server, query: cname_answer(query, authoritative=True))
    authority.prepare(["example.com"])
    exact_ttl = authority.ttl("example.com", "*.example.com", "CNAME", 3600)
    assert exact_ttl is not None and exact_ttl.ttl == 300
