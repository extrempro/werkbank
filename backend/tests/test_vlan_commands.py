"""Befehle zum Umstellen von VLAN 1 (vlan_commands.py)"""

import re

import pytest

from werkbank.modules.racks.vlan_commands import (
    LINE_LENGTH,
    Commands,
    Family,
    NoCommandsError,
    commands_for,
    family_of,
    safe_name,
)
from werkbank.modules.racks.vlan_match import ReadPort

AP, UP = frozenset({50, 60}), frozenset({50, 60, 99})


def switch(prefix: str = "", lag: str = "") -> list[ReadPort]:
    """48 Anschlüsse: 12 hat ein eigenes VLAN, an 33 und 34 hängen Access Points, nach oben 49"""
    ports = [
        ReadPort(f"{prefix}{n}", 40 if n == 12 else 1, AP if n in (33, 34) else frozenset())
        for n in range(1, 49)
    ]
    ups = (49, 50) if lag else (49,)
    return [*ports, *(ReadPort(f"{prefix}{n}", 1, UP, lag=lag) for n in ups)]


def made(family: Family, reads: list[ReadPort], *up: str, known: bool = False) -> Commands:
    return commands_for(family, reads, up, 20, "Clients", known)


def test_aos_cx() -> None:
    out = made("aos-cx", switch("1/1/"), "1/1/49")
    assert out.change == [
        "configure terminal",
        "vlan 20",
        "    name Clients",
        "    exit",
        "interface 1/1/1-1/1/11,1/1/13-1/1/32,1/1/35-1/1/48",
        "    vlan access 20",
        "    exit",
        "interface 1/1/33-1/1/34",
        "    vlan trunk native 20",
        "    vlan trunk allowed 20,50,60",
        "    exit",
        "interface 1/1/49",
        "    vlan trunk native 20",
        "    vlan trunk allowed 20,50,60,99",
        "    end",
    ]
    assert (out.timer, out.keep) == ("checkpoint auto", ["checkpoint auto confirm", "write memory"])
    assert out.check[-1] == "copy running-config checkpoint vor-vlan-20"
    assert out.back == ["checkpoint rollback vor-vlan-20", "write memory"]
    assert (out.tagged, out.count, out.others) == ([50, 60, 99], 48, [("1/1/12", 40)])


def test_aos_s() -> None:
    out = made("aos-s", switch(), "49")
    assert out.change == [
        "configure terminal",
        "vlan 20",
        '   name "Clients"',
        "   untagged 1-11,13-48",
        "   untagged 49",
        "   end",
    ]
    assert (out.stack, out.timer, out.keep) == (
        False,
        "reload after",
        ["no reload", "write memory"],
    )
    assert out.back[1:3] == ["vlan 1", "   untagged 1-11,13-48"] and out.back[-1] == "write memory"


def test_a_stack_has_no_automatic_way_back() -> None:
    out = made("aos-s", switch("1/"), "1/49")
    assert (out.stack, out.timer, out.keep) == (True, "", ["write memory"])
    assert "   untagged 1/1-1/11,1/13-1/48" in out.change


def test_a_bundle_is_changed_as_a_whole() -> None:
    out = made("aos-s", [*switch(lag="Trk1"), ReadPort("Trk1", 1, UP)], "49", "50")
    assert out.change[-3:] == ["   untagged 1-11,13-48", "   untagged Trk1", "   end"]
    assert (out.bundle, out.bundle_ports, out.count) == ("Trk1", ["49", "50"], 49)
    assert "show trunks" in out.check and "show vlans ports Trk1 detail" in out.check
    out = made("aos-cx", switch("1/1/", "lag1"), "1/1/49")
    assert out.change[-4] == "interface lag 1" and out.bundle == "lag 1"
    assert not any("1/1/49" in line or "1/1/50" in line for line in out.change)
    # Bündel zu einem Switch darunter: ebenfalls als Ganzes und vor dem Uplink
    below = [ReadPort(name, 1, AP, lag="Trk2") for name in ("51", "52")]
    out = made("aos-s", [*switch(lag="Trk1"), *below], "49")
    assert out.change[-3:] == ["   untagged Trk2", "   untagged Trk1", "   end"]


def test_the_new_vlan_was_tagged_before() -> None:
    reads = [*switch(), ReadPort("51", 1, frozenset({20, 50})), ReadPort("52", 99, frozenset({1}))]
    out = made("aos-s", reads, "49")
    assert (out.was_tagged, out.default_tagged, out.uplink) == (["51"], ["52"], "49")
    # Der Rückweg stellt auch das wieder her
    assert out.back[-4:] == ["vlan 20", "   tagged 51", "   end", "write memory"]
    assert made("aos-s", [*switch()[:-1], ReadPort("49", 1, UP | {20})], "49").tagged == [
        50,
        60,
        99,
    ]


def test_other_bundles_only_matter_in_vlan_1() -> None:
    rows = [
        ReadPort("Dyn3", 40),
        ReadPort("51", 40, lag="Dyn3"),
        ReadPort("Trk2", 99, frozenset({1})),
    ]
    out = made("aos-s", [*switch(lag="Trk1"), *rows], "49")
    assert out.default_tagged == ["Trk2"] and out.others[1:] == [("51", 40), ("Trk2", 99)]


def test_a_list_too_long_for_one_command() -> None:
    many = frozenset(range(100, 600, 2))
    with pytest.raises(NoCommandsError, match="zu viele"):
        made("aos-cx", [ReadPort("1/1/1", 1), ReadPort("1/1/49", 1, many)], "1/1/49")


def test_the_name_stays_when_the_switch_knows_the_vlan() -> None:
    assert not any("name" in line for line in made("aos-s", switch(), "49", known=True).change)


def test_nothing_unclear_gets_commands() -> None:
    plain = [ReadPort(str(n), 1) for n in range(1, 50)]
    two = [*switch(), ReadPort("50", 1, UP)]
    mixed = [*switch(lag="Trk1")[:-1], ReadPort("50", 1, AP, lag="Trk1")]
    for reads, up, words in (
        (plain, ["49"], "kein anderes VLAN getaggt"),
        ([*plain[:-1], ReadPort("49", 1, frozenset({20}))], ["49"], "kein anderes VLAN getaggt"),
        ([*switch(), ReadPort("51", 1, frozenset({70}))], ["49"], "An 51 ist VLAN 70 getaggt"),
        ([*switch(lag="Trk1"), ReadPort("51", 1, UP)], ["49"], "dieselben VLANs wie das Bündel"),
        ([*switch(), ReadPort("05", 40)], ["49"], "mehrfach"),
        ([*switch(lag="Trk1"), ReadPort("Trk1", 1, AP)], ["49"], "verschiedene VLANs"),
        ([*switch(), ReadPort("Trk2", 1)], ["49"], "zu Trk2 gehören"),
        (switch(lag="Dyn1"), ["49"], "dynamisches LACP"),
        (switch(lag="Trk0"), ["49"], "nicht versteht"),
        (two, ["49", "50"], "Mehrere Kabel"),
        (switch(), ["77"], "meldet den Anschluss"),
        (mixed, ["49"], "verschiedene VLANs"),
        ([*switch()[:-1], ReadPort("49", 20, UP)], ["49"], "kein VLAN 1"),
        ([*switch(), ReadPort("5\nreload", 1)], ["49"], "nicht versteht"),
        (switch(lag="Trk1\nreload"), ["49"], "nicht versteht"),
        (switch(lag="uplink"), ["49"], "nicht versteht"),
    ):
        with pytest.raises(NoCommandsError, match=words):
            made("aos-s", reads, *up)


def test_no_text_becomes_a_command() -> None:
    assert safe_name("Gäste (WLAN)") == "Gaeste-WLAN" and safe_name("„“") == ""
    for name in ('x"\nreload', "x; erase startup-config", "a" * 80, "\r\nno vlan 1"):
        assert re.fullmatch(r"[A-Za-z0-9_-]{0,32}", safe_name(name))
        out = commands_for("aos-s", switch(), ["49"], 20, name, False)
        assert len(out.change) == 6 and not any("\n" in line or "\r" in line for line in out.change)


def test_long_lists_are_split() -> None:
    odd = [ReadPort(f"{m}/1/{n}", 1) for m in range(1, 9) for n in range(1, 49, 2)]
    out = made("aos-cx", [*odd, ReadPort("1/1/49", 1, UP)], "1/1/49")
    lines = [line for line in out.change if line.startswith("interface ")]
    assert len(lines) > 5 and max(map(len, lines)) <= LINE_LENGTH + 12
    assert sum(line.count(",") + 1 for line in lines) == len(odd) + 1


@pytest.mark.parametrize(
    ("model", "names", "family"),
    [
        ("Aruba CX 6200F 48G", ["1/1/1"], "aos-cx"),
        ("JL663A 6300M", ["1/1/1"], "aos-cx"),
        ("R8N87A 6000 24G", ["1/1/1"], "aos-cx"),
        ("Beispiel 6300", ["1/1/1"], None),
        ("Aruba Instant-On 6000", ["1/1/1"], None),
        ("Aruba 2930F-48G", ["1"], "aos-s"),
        ("HP 5406R", ["A1"], "aos-s"),
        # Modell und Namen widersprechen sich
        ("Aruba 2930F", ["1/1/1"], None),
        ("Aruba CX 6100", ["1"], None),
        ("Aruba 2930F CX", ["1"], None),
        ("Aruba Instant On 1930", ["1"], None),
        ("Cisco Catalyst 6300", ["1/1/1"], None),
        ("", ["1/1/1"], None),
        ("Switch", ["1"], None),
    ],
)
def test_the_system_is_known_or_there_is_nothing(
    model: str, names: list[str], family: Family | None
) -> None:
    assert family_of([model], names) == family


def test_a_stack_is_named_as_one() -> None:
    both = [*switch("1/1/"), ReadPort("2/1/1", 1)]
    out = made("aos-cx", both, "1/1/49")
    assert out.stack and out.timer == "checkpoint auto"
    assert not made("aos-cx", switch("1/1/"), "1/1/49").stack
    alone = commands_for("aos-s", switch(), ["49"], 20, "Clients", False, stack=True)
    assert alone.stack and alone.timer == "" and "no reload" not in alone.keep
