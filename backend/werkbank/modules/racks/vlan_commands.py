"""Befehle, mit denen eine Person einen Aruba-Switch von VLAN 1 auf das VLAN hinter seinem Uplink
umstellt (spec.md 8d). Die Werkbank zeigt sie nur an und schickt nichts an den Switch.

Falsche Befehle können ein ganzes Stockwerk vom Netz trennen. Deshalb gilt hier: Passt etwas nicht
genau, gibt es keine Befehle, sondern den Grund. In die Befehle kommt nur, was die Muster hier
zulassen, nie ein gelesener oder eingetragener Text, wie er ist.
"""

import re
from collections import defaultdict
from collections.abc import Collection, Iterable
from dataclasses import dataclass, field
from typing import Literal

from werkbank.modules.racks.poe import ports_text
from werkbank.modules.racks.vlan_compare import DEFAULT_VLAN
from werkbank.modules.racks.vlan_match import ReadPort

Family = Literal["aos-cx", "aos-s"]

# Baureihen nach ihrer Nummer; „Instant On“ und Geräte anderer Hersteller bleiben unbekannt
_CX = re.compile(
    r"\bcx\b|\b(4100i|6000|6100|6200[fm]?|6300[fmgl]?|64(00|05|10)|83(20|25|60)|8400)\b", re.I
)
_AOS_S = re.compile(r"\b(2530|2540|2920|2930[fm]?|3810m?|54(06|12)r?)\b", re.I)
_OTHER = re.compile(r"instant\s*on|cisco|catalyst|nexus|juniper|dell|fortinet|comware", re.I)

# „1/1/5“ bei AOS-CX; „5“, „1/5“, „A5“ und „1/A5“ bei AOS-S
_PORTS: dict[Family, re.Pattern[str]] = {
    "aos-cx": re.compile(r"([0-9]{1,2}/[0-9]{1,2}/)([0-9]{1,3})"),
    "aos-s": re.compile(r"((?:[0-9]{1,2}/)?[A-L]?)([0-9]{1,3})"),
}
_BUNDLES: dict[Family, re.Pattern[str]] = {
    "aos-cx": re.compile(r"lag ?([0-9]{1,3})", re.I),
    "aos-s": re.compile(r"trk([0-9]{1,3})", re.I),
}
# Stehen in derselben Liste, sind aber keine Anschlüsse, die man umstellt
_NO_PORT = re.compile(r"(vlan|loopback|mgmt|oobm).*", re.I)
_UMLAUTS = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "Ä": "Ae", "Ö": "Oe", "Ü": "Ue"})
_UMLAUTS[ord("ß")] = "ss"
NAME_LENGTH = 32
# Länger wird keine Liste von Anschlüssen in einer Zeile
LINE_LENGTH = 200
CHECKPOINT = "vor-vlan"


class NoCommandsError(Exception):
    """Warum es für diesen Switch keine Befehle gibt, als Satz für die Person"""


@dataclass(frozen=True)
class Commands:
    family: Family
    # AOS-S im Stack: Der geplante Neustart nimmt die Änderung dort nicht zurück
    stack: bool
    check: list[str]
    # Ohne die Minuten, die wählt die Person; leer: keine automatische Rücknahme
    timer: str
    change: list[str]
    keep: list[str]
    back: list[str]
    # Name des Bündels und seine Anschlüsse; leer: ein einzelner Uplink
    bundle: str
    bundle_ports: list[str]
    # Getaggt am Uplink, bleibt so
    tagged: list[int]
    count: int
    # Anschlüsse mit einem anderen VLAN: „12“ → 40
    others: list[tuple[str, int]] = field(default_factory=list)


def family_of(models: Iterable[str], names: Collection[str]) -> Family | None:
    """Welches System? Modell und Namen der Anschlüsse müssen dasselbe sagen."""
    text = " ".join(models)
    if _OTHER.search(text):
        return None
    cx, aos_s = bool(_CX.search(text)), bool(_AOS_S.search(text))
    if cx == aos_s:
        return None
    family: Family = "aos-cx" if cx else "aos-s"
    return family if any(_PORTS[family].fullmatch(name) for name in names) else None


def safe_name(name: str) -> str:
    """Name eines VLANs für den Switch: „Gäste (WLAN)“ → „Gaeste-WLAN“"""
    text = re.sub(r"[^A-Za-z0-9_]+", "-", name.translate(_UMLAUTS)).strip("-")
    return text[:NAME_LENGTH].rstrip("-")


def _matched(pattern: re.Pattern[str], name: str) -> re.Match[str]:
    """Letzte Schranke: Was hier nicht passt, kommt in keinen Befehl"""
    match = pattern.fullmatch(name)
    if match is None:
        raise NoCommandsError("Ein Anschluss hat einen Namen, den die Werkbank nicht versteht.")
    return match


def _lines(family: Family, names: Iterable[str]) -> list[str]:
    """Anschlüsse als Bereiche, „1-11,13-48“, auf mehrere Zeilen verteilt, wenn es viele sind"""
    found = []
    for name in names:
        match = _matched(_PORTS[family], name)
        found.append((match[1], int(match[2])))
    runs: list[tuple[str, int, int]] = []
    for prefix, number in sorted(set(found), key=_order):
        if runs and runs[-1][0] == prefix and runs[-1][2] == number - 1:
            runs[-1] = prefix, runs[-1][1], number
        else:
            runs.append((prefix, number, number))
    lines: list[str] = []
    for prefix, first, last in runs:
        part = f"{prefix}{first}" if first == last else f"{prefix}{first}-{prefix}{last}"
        if lines and len(lines[-1]) + len(part) < LINE_LENGTH:
            lines[-1] += f",{part}"
        else:
            lines.append(part)
    return lines


def _order(item: tuple[str, int]) -> tuple[list[tuple[int, str]], int]:
    prefix, number = item
    parts = [part for part in prefix.split("/") if part]
    return [(int(part), "") if part.isdigit() else (0, part) for part in parts], number


@dataclass(frozen=True)
class _Unit:
    """Was man umstellt: ein Anschluss oder ein ganzes Bündel"""

    name: str
    tagged: frozenset[int]
    bundle: bool


def _units(
    family: Family, reads: Iterable[ReadPort], uplinks: Collection[str]
) -> tuple[list[_Unit], _Unit]:
    """Alles mit VLAN 1 untagged, der Uplink für sich"""
    single: list[_Unit] = []
    bundles: dict[str, list[ReadPort]] = defaultdict(list)
    up: set[str] = set()
    for read in reads:
        if _BUNDLES[family].fullmatch(read.name) or _NO_PORT.fullmatch(read.name):
            continue
        if _PORTS[family].fullmatch(read.name) is None:
            raise NoCommandsError("Ein Anschluss hat einen Namen, den die Werkbank nicht versteht.")
        if read.lag:
            bundles[read.lag].append(read)
        elif read.untagged == DEFAULT_VLAN:
            single.append(_Unit(read.name, read.tagged, bundle=False))
        if read.name in uplinks:
            up.add(read.lag or read.name)
    for lag, members in bundles.items():
        match = _BUNDLES[family].fullmatch(lag)
        if match is None:
            raise NoCommandsError("Ein Bündel hat einen Namen, den die Werkbank nicht versteht.")
        if len({(read.untagged, read.tagged) for read in members}) > 1:
            raise NoCommandsError(
                "Die Anschlüsse eines Bündels melden verschiedene VLANs. Lies den Switch neu ein."
            )
        if members[0].untagged == DEFAULT_VLAN:
            single.append(_Unit(lag, members[0].tagged, bundle=True))
    if len(up) != 1:
        raise NoCommandsError(
            "Mehrere Kabel führen in dieses VLAN, und der Switch meldet kein gemeinsames Bündel."
            " Welches davon der Uplink ist, steht damit nicht fest."
            if up
            else "Der Switch meldet den Anschluss des Uplinks nicht."
        )
    top = [unit for unit in single if unit.name in up]
    if not top:
        raise NoCommandsError("Der Uplink meldet kein VLAN 1 untagged.")
    return [unit for unit in single if unit.name not in up], top[0]


def _target(family: Family, unit: _Unit) -> str:
    """So heißt der Uplink oder ein Bündel in den Befehlen"""
    if not unit.bundle:
        return unit.name
    number = int(_matched(_BUNDLES[family], unit.name)[1])
    return f"lag {number}" if family == "aos-cx" else f"Trk{number}"


def _cx_block(target: str, vlan: int, tagged: frozenset[int]) -> list[str]:
    if not tagged:
        return [f"interface {target}", f"    vlan access {vlan}", "    exit"]
    # Immer die ganze Liste: Was darin fehlt, kommt am Anschluss nicht mehr durch
    allowed = ports_text(tagged | {vlan}).replace(" ", "")
    return [
        f"interface {target}",
        f"    vlan trunk native {vlan}",
        f"    vlan trunk allowed {allowed}",
        "    exit",
    ]


def _cx_change(units: list[_Unit], top: _Unit, vlan: int, name: str) -> list[str]:
    out = [
        "configure terminal",
        f"vlan {vlan}",
        *([f"    name {name}"] if name else []),
        "    exit",
    ]
    groups: dict[frozenset[int], list[str]] = defaultdict(list)
    for unit in units:
        if not unit.bundle:
            groups[unit.tagged].append(unit.name)
    for tagged, names in sorted(groups.items(), key=lambda item: sorted(item[0])):
        for line in _lines("aos-cx", names):
            out += _cx_block(line, vlan, tagged)
    for unit in [*(unit for unit in units if unit.bundle), top]:
        out += _cx_block(_target("aos-cx", unit), vlan, unit.tagged)
    return [*out[:-1], "    end"]


def _aos_s_change(units: list[_Unit], top: _Unit, vlan: int, name: str) -> list[str]:
    lines = _lines("aos-s", [unit.name for unit in units if not unit.bundle])
    lines += [_target("aos-s", unit) for unit in units if unit.bundle]
    return [
        "configure terminal",
        f"vlan {vlan}",
        *([f'   name "{name}"'] if name else []),
        *(f"   untagged {line}" for line in [*lines, _target("aos-s", top)]),
        "   end",
    ]


def commands_for(
    family: Family,
    reads: list[ReadPort],
    uplinks: Collection[str],
    vlan: int,
    name: str,
    known: bool,
) -> Commands:
    """`uplinks`: gelesene Namen der Anschlüsse nach oben. `known`: Der Switch hat das VLAN schon,
    dann behält es dort seinen Namen."""
    units, top = _units(family, reads, uplinks)
    if not top.tagged:
        raise NoCommandsError(
            "Am Uplink ist kein VLAN getaggt. Dein Management liefe dann über VLAN 1, und das"
            " Umstellen würde dich aussperren."
        )
    target, label = _target(family, top), "" if known else safe_name(name)
    stack = family == "aos-s" and any("/" in read.name for read in reads)
    checkpoint = f"{CHECKPOINT}-{vlan}"
    if family == "aos-cx":
        check = [
            "show vlan 1",
            *(["show lacp interfaces"] if top.bundle else []),
            f"show running-config interface {target}",
            "show running-config",
            f"copy running-config checkpoint {checkpoint}",
        ]
        timer, change = "checkpoint auto", _cx_change(units, top, vlan, label)
        keep = ["checkpoint auto confirm", "write memory"]
        back = [f"checkpoint rollback {checkpoint}", "write memory"]
    else:
        check = [
            "show config status",
            "show vlans 1",
            *(["show trunks"] if top.bundle else []),
            f"show vlans ports {target} detail",
            "show running-config",
        ]
        timer, change = "" if stack else "reload after", _aos_s_change(units, top, vlan, label)
        keep = ["write memory"] if stack else ["no reload", "write memory"]
        back = [*_aos_s_change(units, top, DEFAULT_VLAN, ""), "write memory"]
    members = [read.name for read in reads if top.bundle and read.lag == top.name]
    moved = {unit.name for unit in [*units, top]}
    return Commands(
        family=family,
        stack=stack,
        check=check,
        timer=timer,
        change=change,
        keep=keep,
        back=back,
        bundle=target if top.bundle else "",
        bundle_ports=members,
        tagged=sorted(top.tagged),
        count=sum(
            1
            for read in reads
            if _PORTS[family].fullmatch(read.name) and (read.lag or read.name) in moved
        ),
        others=[
            (read.name, read.untagged)
            for read in reads
            if _PORTS[family].fullmatch(read.name)
            and read.untagged not in (None, DEFAULT_VLAN, vlan)
        ],
    )
