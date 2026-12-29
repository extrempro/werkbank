"""SSIDs und Betrieb der Access Points, die eine FortiGate verwaltet.

Gelesen werden nur benannte Felder. Der WLAN-Schlüssel und andere Zugangsdaten stehen in derselben
Tabelle der FortiGate: Sie werden weder abgefragt noch übernommen, auch wenn ein Gerät mehr
schickt als verlangt. Nicht dabei sind außerdem WLAN-Clients und ihre Zahl, MAC- und IP-Adressen.

Welche SSIDs ein Access Point ausstrahlt, steht in seinem Profil oder als Abweichung an ihm selbst:
je Funkmodul „alle im Tunnel“, „alle in Bridge“ oder eine Auswahl, auch über Gruppen.
"""

import logging
import re
from collections.abc import Iterable
from typing import Any

from werkbank.modules.monitoring.fortigate.client import (
    FortiGateClient,
    FortiGateError,
    NotAvailableError,
)

VAP_FIELDS = (
    "name",
    "ssid",
    "local-bridging",
    "mesh-backhaul",
    "vlanid",
    "dynamic-vlan",
    "vlan-pooling",
    "vlan-pool",
    "vlan-name",
    "schedule",
)
RADIOS = ("radio-1", "radio-2", "radio-3", "radio-4")
VLAN_MAX = 4094
SSID_LIMIT = 2_000
# Mehr strahlt kein Funkmodul aus; darüber gilt die Antwort als nicht lesbar
RADIO_LIMIT = 64
_NUMBER = re.compile(r"(?<![0-9])[0-9]{1,4}(?![0-9])")
_ADDRESS = re.compile(
    r"(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}|(?:[0-9a-f]{4}\.){2}[0-9a-f]{4}"
    r"|[0-9]{1,3}(?:\.[0-9]{1,3}){3}|(?:[0-9a-f]{0,4}:){3,}[0-9a-f]{0,4}",
    re.IGNORECASE,
)

logger = logging.getLogger(__name__)


def text(value: object, limit: int = 80) -> str:
    """Ohne Steuer-, Schreibrichtungs- und Ersatzzeichen"""
    found = str(value)[:limit] if isinstance(value, (str, int)) else ""
    return "".join(char for char in found if char.isprintable()).strip()


def free_text(value: object) -> str:
    """Freitext der FortiGate, MAC- und IP-Adressen darin werden zu „…“"""
    return _ADDRESS.sub("…", text(value))


def _port_text(value: object) -> str:
    """Manche Switches nennen statt des Anschlusses eine Adresse: Das hilft nicht weiter"""
    found = text(value)
    return "" if _ADDRESS.search(found) else found


def number(value: object, most: int = 2**31 - 1) -> int | None:
    """Zahl größer null; FortiOS schickt für „keine“ 0 oder -1"""
    good = isinstance(value, int) and not isinstance(value, bool) and 0 < value <= most
    return value if good and isinstance(value, int) else None


def vlans(value: object) -> list[int]:
    """Nummern aus einer Zahl, „41 42“ oder [{"id": 41}]"""
    found: set[int] = set()
    # Nur eine Ebene: Tiefer Verschachteltes gibt es bei FortiOS nicht
    for item in value if isinstance(value, list) else [value]:
        raw = item.get("id", item.get("vlan-id")) if isinstance(item, dict) else item
        if isinstance(raw, str):
            found.update(int(part) for part in _NUMBER.findall(raw))
        elif (one := number(raw)) is not None:
            found.add(one)
    return sorted(vlan for vlan in found if 1 <= vlan <= VLAN_MAX)


def _names(value: object) -> list[str]:
    """[{"name": "a"}], ["a"] oder "a b" """
    if isinstance(value, str):
        raw: list[Any] = value.split()
    elif isinstance(value, list):
        raw = [item.get("name") if isinstance(item, dict) else item for item in value]
    else:
        return []
    return [name for name in map(text, raw) if name]


def ssid(row: dict[str, Any]) -> dict[str, Any] | None:
    """Eine SSID ohne ihre Zugangsdaten. None: unbrauchbar oder nur für das Mesh."""
    name = text(row.get("name"))
    if not name or row.get("mesh-backhaul") == "enable":
        return None
    named = row.get("vlan-name")
    schedule = " ".join(_names(row.get("schedule")))
    pooled = row.get("vlan-pooling") not in (None, "", "disable")
    return {
        "name": name,
        "ssid": text(row.get("ssid")) or name,
        "bridge": row.get("local-bridging") == "enable",
        # 0: ohne Kennzeichnung, im selben VLAN wie die Verwaltung des Access Points
        "vlan": number(row.get("vlanid"), VLAN_MAX) or 0,
        "pool": vlans(row.get("vlan-pool")) if pooled else [],
        "radius": row.get("dynamic-vlan") == "enable",
        # Namen, unter denen RADIUS ein VLAN vergeben kann, stehen schon in der FortiGate
        "named": vlans(named) if isinstance(named, list) else [],
        "schedule": "" if schedule == "always" else schedule[:80],
    }


def band(kind: object, channel: int | None = None) -> str:
    """„802.11ax-5G“ → „5 GHz“; ohne eindeutige Art zählt der Kanal"""
    name = text(kind).lower()
    for mark, label in (("6g", "6 GHz"), ("5g", "5 GHz"), ("2g", "2,4 GHz")):
        if mark in name:
            return label
    if re.search(r"11ac|11a\b", name):
        return "5 GHz"
    if re.search(r"11[bg]\b|\bg\b|n-only|g-only", name):
        return "2,4 GHz"
    if channel is None:
        return ""
    return "2,4 GHz" if channel <= 14 else "5 GHz"


def _dicts(value: object) -> list[dict[str, Any]]:
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def _radio(value: object) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


class Setup:
    """Was die FortiGate ihren Access Points vorgibt"""

    def __init__(
        self,
        ssids: list[dict[str, Any]],
        groups: Iterable[dict[str, Any]],
        profiles: Iterable[dict[str, Any]],
        own: Iterable[dict[str, Any]],
    ) -> None:
        self.ssids = ssids
        self.names = {item["name"] for item in ssids}
        self.groups = {text(row.get("name")): _names(row.get("vaps")) for row in groups}
        self.profiles = {text(row.get("name")): row for row in profiles}
        self.own = {text(row.get("wtp-id")): row for row in own}
        # Viele Access Points teilen sich ein Profil: je Profil und Funkmodul einmal auflösen
        self._profiled: dict[tuple[str, str], set[str] | None] = {}

    def _all(self, bridge: bool) -> set[str]:
        return {item["name"] for item in self.ssids if item["bridge"] == bridge}

    def _chosen(self, mode: str, names: Iterable[str]) -> set[str] | None:
        """None: unbekannte Namen oder mehr, als ein Funkmodul ausstrahlen kann"""
        flat: set[str] = set()
        if mode in ("tunnel", "bridge"):
            flat = self._all(mode == "bridge")
        else:
            for name in names:
                flat.update(self.groups.get(name, [name]))
                if len(flat) > RADIO_LIMIT:
                    break
        return flat if flat <= self.names and len(flat) <= RADIO_LIMIT else None

    def _of_radio(self, row: dict[str, Any], place: int) -> set[str] | None:
        """None: unklar, welche SSIDs hier gelten"""
        key = RADIOS[place]
        special = _radio(self.own.get(text(row.get("wtp_id")), {}).get(key))
        if special.get("override-vaps") == "enable":
            return self._chosen(text(special.get("vap-all")), _names(special.get("vaps")))
        name = text(row.get("ap_profile"))
        if (name, key) not in self._profiled:
            profile = _radio(self.profiles.get(name, {}).get(key))
            self._profiled[name, key] = (
                self._chosen(text(profile.get("vap-all")), _names(profile.get("vaps")))
                if "vap-all" in profile
                else None
            )
        return self._profiled[name, key]

    def ssids_of(self, row: dict[str, Any]) -> list[dict[str, Any]] | None:
        """[{"name": …, "bands": […]}] nach Namen. None: nicht lesbar."""
        profile = self.profiles.get(text(row.get("ap_profile")), {})
        reported = {number(item.get("radio_id")): item for item in _dicts(row.get("radio"))}
        found: dict[str, set[str]] = {}
        for place, key in enumerate(RADIOS):
            radio, planned = reported.get(place + 1), _radio(profile.get(key))
            mode = text((radio or {}).get("mode") or planned.get("mode")).lower()
            if mode != "ap":
                continue
            names = self._of_radio(row, place)
            if names is None:
                return None
            channel = number((radio or {}).get("oper_chan"))
            label = band(planned.get("band")) or band((radio or {}).get("radio_type"), channel)
            for name in names:
                found.setdefault(name, set()).update({label} - {""})
        return [{"name": name, "bands": sorted(bands)} for name, bands in sorted(found.items())]


def operation(row: dict[str, Any]) -> dict[str, Any]:
    """Betrieb eines Access Points, ohne Clients und Adressen"""
    neighbours = _dicts(row.get("lldp"))
    lines = [
        number(item.get("link_speed_mbps"))
        for item in _dicts(row.get("wan_status"))
        if item.get("carrier_link") is not False
    ]
    speeds = [speed for speed in lines if speed is not None]
    return {
        "mgmt_vlan": number(row.get("mgmt_vlanid"), VLAN_MAX) or 0,
        "mesh": text(row.get("mesh_uplink")).lower() not in ("", "ethernet"),
        "joined": number(row.get("join_time_raw")),
        "restarted": number(row.get("last_reboot_time_raw")),
        "failure": free_text(row.get("last_failure")),
        "speed": max(speeds, default=None),
        "lldp": {
            "switch": _port_text(neighbours[0].get("system_name")),
            "port": _port_text(neighbours[0].get("port_id")),
            "text": _port_text(neighbours[0].get("port_description")),
        }
        # Mehrere Nachbarn: Welcher am Kabel hängt, ist offen
        if len(neighbours) == 1
        else None,
        "radios": [
            {
                "band": band(item.get("radio_type"), number(item.get("oper_chan"))),
                "channel": number(item.get("oper_chan")),
                "load": number(item.get("channel_utilization_percent"), 100) or 0,
            }
            for item in _dicts(row.get("radio"))
            if text(item.get("mode")).lower() == "ap" and number(item.get("oper_chan"))
        ][: len(RADIOS)],
    }


def _table(client: FortiGateClient, path: str, fields: Iterable[str]) -> list[dict[str, Any]]:
    try:
        rows = client.get(f"cmdb/wireless-controller/{path}", format="|".join(fields)).results
    except NotAvailableError:
        return []
    return _dicts(rows)


def read_setup(client: FortiGateClient) -> Setup:
    shaped = [ssid(row) for row in _table(client, "vap", VAP_FIELDS)]
    if len(shaped) > SSID_LIMIT:
        raise FortiGateError(f"Mehr als {SSID_LIMIT} SSIDs, nicht übernommen.")
    # Bereinigte Namen können gleich sein: Dann gilt die erste SSID
    named = {item["name"]: item for item in reversed(shaped) if item is not None}
    return Setup(
        list(named.values()),
        _table(client, "vap-group", ("name", "vaps")),
        _table(client, "wtp-profile", ("name", *RADIOS)),
        _table(client, "wtp", ("wtp-id", *RADIOS)),
    )


def wlan(client: FortiGateClient, rows: list[dict[str, Any]]) -> tuple[dict[str, Any], str]:
    """Wie `_wlan`; eine unerwartete Antwort darf den übrigen Abruf nicht aufhalten"""
    try:
        return _wlan(client, rows)
    except Exception as error:
        # Ohne den Text des Fehlers: Er könnte Werte aus der Antwort enthalten
        logger.warning("FortiGate: SSIDs nicht verarbeitet (%s)", type(error).__name__)
        return {"ssids": None, "points": {}}, "Die Antwort hat ein unerwartetes Format."


def _wlan(client: FortiGateClient, rows: list[dict[str, Any]]) -> tuple[dict[str, Any], str]:
    """SSIDs dieser FortiGate und je Access Point (Nummer `wtp_id` oder Seriennummer) sein
    Betrieb. `ssids` None: nicht gelesen, dazu der Grund."""
    setup, note = None, ""
    try:
        setup = read_setup(client)
    except FortiGateError as error:
        note = str(error)
    points = {}
    for row in rows:
        serial = text(row.get("serial")) or text(row.get("wtp_id"))
        if serial.lower() in points and text(row.get("status")).lower() != "connected":
            # Doppelt in der Liste: Es gilt der Eintrag, der online ist
            continue
        points[serial.lower()] = {
            **operation(row),
            "ssids": setup.ssids_of(row) if setup is not None else None,
        }
    return {"ssids": setup.ssids if setup is not None else None, "points": points}, note
