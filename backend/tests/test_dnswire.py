"""Grenzen beim Lesen von DNS-Antworten: Was von fremden Servern kommt, bleibt billig."""

import struct
import time

import pytest

from tests.test_monitoring import response
from werkbank.modules.monitoring.compare import PublicAnswer, build_row, caa_normalized
from werkbank.modules.monitoring.dns_check import fingerprint, resolve_internal
from werkbank.modules.monitoring.dnswire import WireError, parse_response

NAME = "www.example.com"


def header(answers: int, flags: int = 0x8400) -> bytes:
    return struct.pack(">HHHHHH", 0, flags, 0, answers, 0, 0)


def entry(name: bytes, data: bytes, kind: int = 1) -> bytes:
    return name + struct.pack(">HHIH", kind, 1, 60, len(data)) + data


def test_long_names_and_many_entries_are_refused_quickly() -> None:
    labels = (b"\x01a" * 16_000) + b"\0"
    block = entry(b"\0", labels, 99)
    start = 12 + 11
    pointers = b"".join(
        entry(struct.pack(">H", 0xC000 | start), b"\x01\x02\x03\x04") for _ in range(1000)
    )
    began = time.monotonic()
    for wire in (
        header(1) + labels,
        header(1001) + entry(b"\0", labels, 5) + pointers,
        header(65_535) + block,
    ):
        with pytest.raises(WireError):
            parse_response(wire)
    assert time.monotonic() - began < 1


@pytest.mark.parametrize("target", [12, 14, 40])
def test_pointers_only_lead_back(target: int) -> None:
    name = b"\x01a" + struct.pack(">H", 0xC000 | target)
    with pytest.raises(WireError):
        parse_response(header(1) + entry(name, b"\x01\x02\x03\x04") + b"\0" * 20)


def test_truncated_answer_is_no_answer() -> None:
    wire = bytearray(response(NAME, "A", []))
    wire[2] |= 0x02
    with pytest.raises(WireError):
        parse_response(bytes(wire))


def test_internal_referral_is_an_error_not_a_missing_entry() -> None:
    def ask(flags: int) -> PublicAnswer:
        wire = bytearray(response(NAME, "A", []))
        wire[2:4] = struct.pack(">H", flags)
        return resolve_internal(lambda _server, _query: bytes(wire), "10.0.0.1", NAME, "A")

    assert "nicht zuständig" in (ask(0x8000).error or "")
    # Zuständig oder ein Server, der für andere nachfragt: Den Eintrag gibt es nicht
    assert ask(0x8400).error is None and ask(0x8080).error is None


def test_impossible_ttl_does_not_count() -> None:
    wire = response(NAME, "A", [(NAME, "A", 4_294_967_295, "192.0.2.1")])
    answer = resolve_internal(lambda _server, _query: wire, "10.0.0.1", NAME, "A")
    assert answer.values == ["192.0.2.1"] and answer.ttl is None


def test_unreadable_caa_value_does_not_stop_the_run() -> None:
    assert caa_normalized("\\# 3 zz") == "\\# 3 zz"
    row = build_row(
        fqdn="example.com",
        type_name="CAA",
        zone="example.com",
        expected=["\\# 3 zz"],
        inactive=[],
        answer=PublicAnswer(values=['0 issue "ca.example.net"']),
        configured_ttl=300,
        compare_ttl=True,
    )
    assert row.status == "abweichend"


def test_accepted_entry_opens_again_when_cname_or_second_server_change() -> None:
    old = {"netbox": ["192.0.2.1"], "inactive": [], "public": []}
    mark = fingerprint("fehlt", old)
    # Ohne beides gelten frühere Entscheidungen weiter
    assert mark == fingerprint("fehlt", {**old, "cname": None, "second": None})
    marks = {
        mark,
        fingerprint("fehlt", {**old, "cname": "a.example.net"}),
        fingerprint("fehlt", {**old, "cname": "b.example.net"}),
        fingerprint("fehlt", {**old, "second": []}),
        fingerprint("fehlt", {**old, "second": ["192.0.2.9"]}),
    }
    assert len(marks) == 5
