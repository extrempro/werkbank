"""Abruf eines Geräts und Umformung in eine schlanke, stabile Form.

Gespeichert wird nur, was die Seiten brauchen: keine Schlüssel, keine Zertifikate, keine
Benutzerkonten. Die Reihenfolge der Policies bleibt die des Geräts (First Match).
"""

import hashlib
import ipaddress
import json
import re
from dataclasses import dataclass, field
from typing import Any

from werkbank.modules.monitoring.fortigate.client import (
    FortiGateClient,
    FortiGateError,
    NotAvailableError,
)
from werkbank.modules.monitoring.fortigate.wlan import wlan

TEXT_MAX = 255
COMMENT_MAX = 1023


def _text(value: object, limit: int = TEXT_MAX) -> str:
    return str(value)[:limit] if isinstance(value, (str, int, float)) else ""


def _names(value: object, key: str = "name") -> list[str]:
    """[{"name": "a"}, …] → ["a", …]"""
    if not isinstance(value, list):
        return []
    return [_text(item.get(key)) for item in value if isinstance(item, dict) and item.get(key)]


def _on(value: object) -> bool:
    return value == "enable"


def cidr(subnet: object) -> str:
    """„10.0.0.0 255.255.255.0“ → „10.0.0.0/24“; Unlesbares bleibt, wie es ist."""
    text = _text(subnet).strip()
    parts = text.split()
    if len(parts) == 2:
        try:
            return str(ipaddress.IPv4Network(f"{parts[0]}/{parts[1]}", strict=False))
        except ValueError:
            return text
    return text


def interface_ip(value: object) -> str:
    """IP eines Interfaces mit Präfix, z. B. „10.0.0.1/24“; leer ohne Adresse."""
    text = _text(value).strip()
    parts = text.split()
    if len(parts) == 2 and parts[0] != "0.0.0.0":  # noqa: S104 (Interface ohne Adresse)
        try:
            network = ipaddress.IPv4Network(f"{parts[0]}/{parts[1]}", strict=False)
        except ValueError:
            return text
        return f"{parts[0]}/{network.prefixlen}"
    return ""


def _profiles(policy: dict[str, Any]) -> dict[str, str]:
    keys = {
        "av": "av-profile",
        "web": "webfilter-profile",
        "ips": "ips-sensor",
        "app": "application-list",
        "dns": "dnsfilter-profile",
        "ssl": "ssl-ssh-profile",
        "file": "file-filter-profile",
        "group": "profile-group",
    }
    out: dict[str, str] = {}
    if policy.get("utm-status") != "enable" and policy.get("profile-type") != "group":
        # Ohne Sicherheitsprofile; die SSL-Prüfung steht trotzdem in der Policy
        keys = {"ssl": "ssl-ssh-profile"}
    for short, key in keys.items():
        value = _text(policy.get(key))
        if value:
            out[short] = value
    return out


def policy(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": item.get("policyid"),
        "name": _text(item.get("name")),
        "status": item.get("status") != "disable",
        "srcintf": _names(item.get("srcintf")),
        "dstintf": _names(item.get("dstintf")),
        "srcaddr": _names(item.get("srcaddr")) + _names(item.get("srcaddr6")),
        "dstaddr": _names(item.get("dstaddr")) + _names(item.get("dstaddr6")),
        "srcaddr_negate": _on(item.get("srcaddr-negate")),
        "dstaddr_negate": _on(item.get("dstaddr-negate")),
        "internet_service": _names(item.get("internet-service-name"))
        + _names(item.get("internet-service-src-name")),
        "service": _names(item.get("service")),
        "service_negate": _on(item.get("service-negate")),
        "action": _text(item.get("action")) or "deny",
        "nat": _on(item.get("nat")),
        "poolname": _names(item.get("poolname")) if _on(item.get("ippool")) else [],
        "schedule": _text(item.get("schedule")),
        "log": _text(item.get("logtraffic")),
        "profiles": _profiles(item),
        "users": _names(item.get("users")) + _names(item.get("groups")),
        "comments": _text(item.get("comments"), COMMENT_MAX),
        # Sequence Group; steht nur an der ersten Policy einer Gruppe (siehe groups.py)
        "label": _text(item.get("global-label")),
    }


def address(item: dict[str, Any]) -> dict[str, Any]:
    kind = _text(item.get("type")) or "ipmask"
    out: dict[str, Any] = {
        "name": _text(item.get("name")),
        "type": kind,
        "fabric": _on(item.get("fabric-object")),
        "interface": _text(item.get("associated-interface")),
        "comment": _text(item.get("comment"), COMMENT_MAX),
    }
    if kind in ("ipmask", "interface-subnet"):
        out["value"] = cidr(item.get("subnet"))
    elif kind == "iprange":
        out["value"] = f"{_text(item.get('start-ip'))}-{_text(item.get('end-ip'))}"
    elif kind == "fqdn":
        out["value"] = _text(item.get("fqdn"))
    elif kind == "geography":
        out["value"] = _text(item.get("country"))
    elif kind == "wildcard":
        out["value"] = _text(item.get("wildcard"))
    else:
        out["value"] = ""
    return out


def group(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": _text(item.get("name")),
        "members": _names(item.get("member")),
        "exclude": _names(item.get("exclude-member")) if _on(item.get("exclude")) else [],
        "fabric": _on(item.get("fabric-object")),
        "comment": _text(item.get("comment"), COMMENT_MAX),
    }


def service(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": _text(item.get("name")),
        "protocol": _text(item.get("protocol")),
        "tcp": _text(item.get("tcp-portrange")),
        "udp": _text(item.get("udp-portrange")),
        "sctp": _text(item.get("sctp-portrange")),
        "protocol_number": item.get("protocol-number")
        if isinstance(item.get("protocol-number"), int)
        else None,
        "category": _text(item.get("category")),
        "fabric": _on(item.get("fabric-object")),
        "comment": _text(item.get("comment"), COMMENT_MAX),
    }


def vip(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": _text(item.get("name")),
        "type": _text(item.get("type")),
        "extip": _text(item.get("extip")),
        "mapped": _names(item.get("mappedip"), "range"),
        "extintf": _text(item.get("extintf")),
        "portforward": _on(item.get("portforward")),
        "protocol": _text(item.get("protocol")),
        "extport": _text(item.get("extport")),
        "mappedport": _text(item.get("mappedport")),
        "comment": _text(item.get("comment"), COMMENT_MAX),
    }


def onetime_schedule(item: dict[str, Any]) -> dict[str, Any]:
    """Einmaliger Zeitplan; das Ende hat die Form „23:59 2026/12/31“ (Gerätezeit)."""
    return {
        "name": _text(item.get("name")),
        "start": _text(item.get("start")),
        "end": _text(item.get("end")),
    }


def ippool(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": _text(item.get("name")),
        "type": _text(item.get("type")),
        "start": _text(item.get("startip")),
        "end": _text(item.get("endip")),
        "comment": _text(item.get("comments"), COMMENT_MAX),
    }


def _vlan(value: object) -> int:
    text = _text(value)
    return int(text) if re.fullmatch(r"[0-9]{1,4}", text) and int(text) <= 4094 else 0


def interface(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": _text(item.get("name")),
        "alias": _text(item.get("alias")),
        "ip": interface_ip(item.get("ip")),
        "type": _text(item.get("type")),
        "role": _text(item.get("role")),
        "parent": _text(item.get("interface")),
        # 0: kein VLAN
        "vlan": _vlan(item.get("vlanid")),
        "status": item.get("status") != "down",
    }


def zone(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": _text(item.get("name")),
        "interfaces": _names(item.get("interface"), "interface-name"),
    }


def local_in(item: dict[str, Any]) -> dict[str, Any]:
    intf = item.get("intf")
    return {
        "id": item.get("policyid"),
        "intf": _names(intf) if isinstance(intf, list) else ([_text(intf)] if intf else []),
        "srcaddr": _names(item.get("srcaddr")),
        "dstaddr": _names(item.get("dstaddr")),
        "service": _names(item.get("service")),
        "action": _text(item.get("action")),
        "status": item.get("status") != "disable",
    }


def dos_policy(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": item.get("policyid"),
        "intf": [_text(item.get("interface"))] if item.get("interface") else [],
        "srcaddr": _names(item.get("srcaddr")),
        "dstaddr": _names(item.get("dstaddr")),
        "service": _names(item.get("service")),
        "status": item.get("status") != "disable",
    }


def static_route(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "seq": item.get("seq-num"),
        "dst": cidr(item.get("dst")) or "0.0.0.0/0",
        "dstaddr": _text(item.get("dstaddr")),
        "gateway": _text(item.get("gateway")),
        "device": _text(item.get("device")),
        "distance": item.get("distance") if isinstance(item.get("distance"), int) else None,
        "blackhole": _on(item.get("blackhole")),
        "status": item.get("status") != "disable",
    }


def policy_route(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "seq": item.get("seq-num"),
        "input": _names(item.get("input-device")),
        "srcaddr": _names(item.get("srcaddr")),
        "dstaddr": _names(item.get("dstaddr")),
        "output": _text(item.get("output-device")),
        "gateway": _text(item.get("gateway")),
        "status": item.get("status") != "disable",
    }


def sdwan_rule(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": item.get("id"),
        "name": _text(item.get("name")),
        "srcaddr": _names(item.get("src")),
        "dstaddr": _names(item.get("dst")),
        "status": item.get("status") != "disable",
    }


def vpn_selector(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": _text(item.get("name")),
        "tunnel": _text(item.get("phase1name")),
        "srcaddr": [_text(item.get("src-name"))]
        if item.get("src-addr-type") in ("name", "name6") and item.get("src-name")
        else [],
        "dstaddr": [_text(item.get("dst-name"))]
        if item.get("dst-addr-type") in ("name", "name6") and item.get("dst-name")
        else [],
        "src_subnet": cidr(item.get("src-subnet")),
        "dst_subnet": cidr(item.get("dst-subnet")),
    }


def vpn_tunnel(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": _text(item.get("name")),
        "interface": _text(item.get("interface")),
        "remote_gw": _text(item.get("remote-gw")),
    }


def runtime_route(item: dict[str, Any]) -> dict[str, Any] | None:
    """Eine Zeile der Routingtabelle (monitor/router/ipv4)."""
    network = _text(item.get("ip_mask"))
    if not network and item.get("ip"):
        network = cidr(f"{_text(item.get('ip'))} {_text(item.get('mask'))}")
    try:
        network = str(ipaddress.IPv4Network(network, strict=False))
    except ValueError:
        return None
    gateway = _text(item.get("gateway"))
    return {
        "dst": network,
        "gateway": "" if gateway in ("", "0.0.0.0") else gateway,  # noqa: S104
        "interface": _text(item.get("interface")),
        "type": _text(item.get("type")),
        "distance": _number(item.get("distance")),
        "metric": _number(item.get("metric")),
    }


def digest(config: dict[str, Any]) -> str:
    raw = json.dumps(config, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(raw.encode()).hexdigest()


@dataclass
class Fetched:
    config: dict[str, Any]
    runtime: dict[str, Any]
    notes: list[str] = field(default_factory=list)


# Pflicht: ohne diese Listen ist der Stand unbrauchbar, der Abruf gilt als fehlgeschlagen
REQUIRED: dict[str, tuple[str, Any]] = {
    "policies": ("firewall/policy", policy),
    "addresses": ("firewall/address", address),
    "address_groups": ("firewall/addrgrp", group),
    "services": ("firewall.service/custom", service),
    "service_groups": ("firewall.service/group", group),
}
# Freiwillig: fehlt eine (Recht oder Funktion), bleibt sie leer und der Abruf nennt es
OPTIONAL: dict[str, tuple[str, Any]] = {
    "vips": ("firewall/vip", vip),
    "vip_groups": ("firewall/vipgrp", group),
    "ippools": ("firewall/ippool", ippool),
    "interfaces": ("system/interface", interface),
    "zones": ("system/zone", zone),
    "schedules": ("firewall.schedule/onetime", onetime_schedule),
    "local_in": ("firewall/local-in-policy", local_in),
    "dos": ("firewall/DoS-policy", dos_policy),
    "static_routes": ("router/static", static_route),
    "policy_routes": ("router/policy", policy_route),
    "vpn_selectors": ("vpn.ipsec/phase2-interface", vpn_selector),
    "vpn_tunnels": ("vpn.ipsec/phase1-interface", vpn_tunnel),
}
LABELS = {
    "vips": "VIPs",
    "vip_groups": "VIP-Gruppen",
    "ippools": "IP-Pools",
    "interfaces": "Interfaces",
    "zones": "Zonen",
    "schedules": "Einmalige Zeitpläne",
    "local_in": "Local-in-Policies",
    "dos": "DoS-Policies",
    "static_routes": "Statische Routen",
    "policy_routes": "Policy-Routen",
    "vpn_selectors": "VPN-Selektoren",
    "vpn_tunnels": "VPN-Tunnel",
    "routes": "Routingtabelle",
    "sdwan": "SD-WAN-Regeln",
    "fabric": "Security Fabric",
    "ha": "HA-Einstellungen",
    "hits": "Trefferzähler",
    "ha_peers": "HA-Mitglieder",
    "access_points": "Access Points",
    "wlan": "SSIDs",
    "switches": "Verwaltete Switches",
}


def _number(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


# „FP231F-v7.4-build0637“: Modell und Firmware
_AP_VERSION = re.compile(r"(?:([A-Z0-9]{3,16})-)?(v?[0-9].{0,60})")
_AP_MODEL = re.compile(r"FP([0-9]{2,4}[A-Z]{0,3})")


# Mehr verwaltet auch die größte FortiGate nicht; schützt vor kaputten Antworten
AP_LIMIT = 10_000
_AP_SERIAL = re.compile(r"[A-Za-z0-9._-]{1,80}")


def _ap_text(value: object) -> str:
    """Ohne Steuer-, Schreibrichtungs- und Ersatzzeichen: Die Datenbank lehnt sie teils ab."""
    return "".join(char for char in _text(value, 80) if char.isprintable()).strip()


def access_point(row: dict[str, Any]) -> dict[str, Any] | None:
    """Ein Access Point, den die FortiGate verwaltet. Bewusst ohne Clients, MAC- und IP-Adressen.

    Nicht dabei: das eingebaute WLAN einer FortiWiFi und gefundene, noch nicht freigegebene
    Geräte; die können auch einem Nachbarn gehören."""
    serial = _ap_text(row.get("serial")) or _ap_text(row.get("wtp_id"))
    if not _AP_SERIAL.fullmatch(serial) or row.get("is_local") is True:
        return None
    if _text(row.get("state")).lower() in ("discovered", "disabled", "deauthorized"):
        return None
    found = _AP_VERSION.fullmatch(_ap_text(row.get("os_version")))
    code = (found[1] if found else "") or serial[:6]
    model = _AP_MODEL.fullmatch(code)
    name = _ap_text(row.get("name"))
    return {
        "serial": serial,
        "name": "" if name == serial else name,
        "model": f"FortiAP {model[1]}" if model else code,
        "firmware": found[2] if found else "",
        "online": _text(row.get("status")).lower() == "connected",
    }


def managed_aps(client: FortiGateClient) -> list[dict[str, Any]] | None:
    """Rohe Zeilen. None: Diese FortiGate verwaltet kein WLAN (HTTP 404)."""
    try:
        rows = client.monitor("wifi/managed_ap").results
    except NotAvailableError:
        return None
    if not isinstance(rows, list):
        return None
    if len(rows) > AP_LIMIT:
        raise FortiGateError(f"Mehr als {AP_LIMIT} Einträge, nicht übernommen.")
    return [row for row in rows if isinstance(row, dict) and access_point(row) is not None]


def _read_access_points(client: FortiGateClient, runtime: dict[str, Any], notes: list[str]) -> None:
    """Access Points und, wenn es welche gibt, ihre SSIDs und ihr Betrieb (wlan.py)"""
    runtime["access_points"] = runtime["wlan"] = None
    try:
        rows = managed_aps(client)
    except FortiGateError as error:
        notes.append(f"{LABELS['access_points']}: {error}")
        return
    if rows is None:
        return
    shaped = [access_point(row) for row in rows]
    runtime["access_points"] = [item for item in shaped if item is not None]
    if rows:
        runtime["wlan"], note = wlan(client, rows)
        if note:
            notes.append(f"{LABELS['wlan']}: {note}")


# Mehr verwaltet auch die größte FortiGate nicht
SWITCH_LIMIT = 2_000
SWITCH_PORTS_MAX = 1_000


def switch_ports(item: dict[str, Any], numbers: dict[str, int]) -> list[dict[str, Any]]:
    """Anschlüsse eines verwalteten Switches mit ihren VLANs (`numbers`: Interface → Nummer).

    Mitglieder eines Bündels tragen dessen VLANs. `skip` nennt den Grund, wenn sich ein Anschluss
    nicht mit dem Eingetragenen vergleichen lässt."""
    raw = item.get("ports")
    rows = [row for row in raw if isinstance(row, dict)] if isinstance(raw, list) else []
    trunks = {
        member: row
        for row in rows
        if row.get("type") == "trunk"
        for member in _names(row.get("members"), "member-name")
    }
    out = []
    for row in rows[:SWITCH_PORTS_MAX]:
        name = _ap_text(row.get("port-name"))
        if not name or row.get("type") == "trunk":
            continue
        trunk = trunks.get(name)
        source = trunk or row
        native = _text(source.get("vlan"))
        tagged = _names(source.get("allowed-vlans"), "vlan-name")
        skip = ""
        if _is_uplink(row) or _is_uplink(source):
            skip = "Verbindung zur FortiGate oder zu einem anderen Switch"
        elif source.get("access-mode") in ("dynamic", "nac"):
            skip = "Das VLAN vergibt die FortiGate je nach Gerät"
        elif _names(source.get("untagged-vlans"), "vlan-name"):
            skip = "Gibt mehrere VLANs ohne Kennzeichnung weiter"
        elif any(vlan not in numbers for vlan in [*([native] if native else []), *tagged]):
            skip = "Die Nummer eines VLANs ist nicht lesbar"
        out.append(
            {
                "port": name,
                "untagged": numbers.get(native),
                "tagged": sorted({numbers[vlan] for vlan in tagged if vlan in numbers}),
                "all": source.get("allowed-vlans-all") == "enable",
                "lag": _ap_text(trunk.get("port-name")) if trunk else "",
                "skip": skip,
                # Für das Modell, wenn der Switch als Rack-Gerät angelegt wird
                "fiber": _is_on(row.get("fiber-port")),
                "poe": _is_on(row.get("poe-capable")),
            }
        )
    return out


def switch_neighbors(item: dict[str, Any]) -> list[dict[str, Any]]:
    """Andere Switches und die FortiGate, die der Switch-Controller je Anschluss nennt. Gleiche
    Form wie die Nachbarn aus Zabbix (racks/neighbor_readings.py)."""
    raw = item.get("ports")
    rows = [row for row in raw if isinstance(row, dict)] if isinstance(raw, list) else []
    out = []
    for row in rows[:SWITCH_PORTS_MAX]:
        port = _ap_text(row.get("port-name"))
        if not port or row.get("type") == "trunk":
            continue
        for prefix, cap in (("isl", "bridge"), ("fgt", "router")):
            name = _ap_text(row.get(f"{prefix}-peer-device-name"))
            if name:
                peer = _ap_text(row.get(f"{prefix}-peer-port-name"))
                out.append(
                    {
                        "port": port,
                        "chassis": "",
                        "port_id": peer,
                        "port_desc": "",
                        "name": name,
                        "caps": [cap],
                    }
                )
    return out


def _is_on(value: object) -> bool:
    return value in (1, "1", "enable")


def _is_uplink(row: dict[str, Any]) -> bool:
    return _is_on(row.get("fortilink-port")) or bool(
        _text(row.get("isl-local-trunk-name")) or _text(row.get("isl-peer-port-name"))
    )


def switches(
    client: FortiGateClient, interfaces: list[dict[str, Any]]
) -> list[dict[str, Any]] | None:
    """Verwaltete Switches (FortiSwitch). None: Diese FortiGate verwaltet keine (HTTP 404)."""
    try:
        rows = client.cmdb("switch-controller/managed-switch")
    except NotAvailableError:
        return None
    if len(rows) > SWITCH_LIMIT:
        raise FortiGateError(f"Mehr als {SWITCH_LIMIT} Einträge, nicht übernommen.")
    numbers = {row["name"]: row["vlan"] for row in interfaces if row.get("vlan")}
    out = []
    for row in rows:
        # Bis FortiOS 7.x steht die Seriennummer teils nur in der Kennung
        serial = _ap_text(row.get("sn")) or _ap_text(row.get("switch-id"))
        if not _AP_SERIAL.fullmatch(serial):
            continue
        ports = switch_ports(row, numbers)
        used = {number for port in ports for number in [port["untagged"], *port["tagged"]]}
        out.append(
            {
                "serial": serial,
                "name": _ap_text(row.get("name")) or _ap_text(row.get("switch-id")),
                "ports": ports,
                "neighbors": switch_neighbors(row),
                "vlans": [
                    [number, name] for name, number in sorted(numbers.items()) if number in used
                ],
            }
        )
    return out


def fetch(client: FortiGateClient) -> Fetched:
    """Liest Konfiguration und Laufzeitstand eines Geräts. Wirft FortiGateError, wenn eine
    Pflichtliste fehlt."""
    notes: list[str] = []
    status = client.monitor("system/status")
    info = status.results if isinstance(status.results, dict) else {}
    config: dict[str, Any] = {"hostname": _text(info.get("hostname"))}
    for key, (path, shape) in REQUIRED.items():
        config[key] = [shape(item) for item in client.cmdb(path)]
    for key, (path, shape) in OPTIONAL.items():
        try:
            config[key] = [shape(item) for item in client.cmdb(path)]
        except FortiGateError as error:
            config[key] = []
            notes.append(f"{LABELS[key]}: {error}")
    try:
        sdwan = client.cmdb("system/sdwan")
        rules = sdwan[0].get("service") if sdwan else None
        config["sdwan_rules"] = [sdwan_rule(item) for item in rules or [] if isinstance(item, dict)]
        # SD-WAN-Zonen mit ihren Mitgliedern (Policies verweisen auf die Zone)
        zones: dict[str, list[str]] = {}
        settings_sdwan = sdwan[0] if sdwan else {}
        for item in settings_sdwan.get("zone") or []:
            if isinstance(item, dict) and item.get("name"):
                zones[_text(item["name"])] = []
        for item in settings_sdwan.get("members") or []:
            if isinstance(item, dict) and item.get("interface"):
                zone_name = _text(item.get("zone")) or "virtual-wan-link"
                zones.setdefault(zone_name, []).append(_text(item["interface"]))
        config["sdwan_zones"] = zones
    except FortiGateError as error:
        config["sdwan_rules"] = []
        config["sdwan_zones"] = {}
        notes.append(f"{LABELS['sdwan']}: {error}")
    try:
        csf = client.cmdb("system/csf")
        settings = csf[0] if csf else {}
        config["fabric"] = {
            "status": _text(settings.get("status")),
            "upstream": _text(settings.get("upstream")),
            "unification": _text(settings.get("fabric-object-unification")),
            "configuration_sync": _text(settings.get("configuration-sync")),
            "group": _text(settings.get("group-name")),
        }
    except FortiGateError as error:
        config["fabric"] = {}
        notes.append(f"{LABELS['fabric']}: {error}")
    try:
        ha = client.cmdb("system/ha")
        settings = ha[0] if ha else {}
        config["ha"] = {
            "mode": _text(settings.get("mode")),
            "group": _text(settings.get("group-name")),
        }
    except FortiGateError as error:
        config["ha"] = {}
        notes.append(f"{LABELS['ha']}: {error}")

    runtime: dict[str, Any] = {
        "version": status.version,
        "build": status.build,
        "serial": status.serial,
        "model": _text(info.get("model_name") or info.get("model")),
        "hostname": _text(info.get("hostname")),
    }
    hits: dict[str, dict[str, int | None]] = {}
    try:
        for row in client.monitor("firewall/policy").results or []:
            if isinstance(row, dict) and _number(row.get("policyid")) is not None:
                hits[str(row["policyid"])] = {
                    "hits": _number(row.get("hit_count")),
                    "last_used": _number(row.get("last_used")),
                    "first_used": _number(row.get("first_used")),
                    "bytes": _number(row.get("bytes")),
                }
    except FortiGateError as error:
        notes.append(f"{LABELS['hits']}: {error}")
    runtime["hits"] = hits
    # Routingtabelle (auch OSPF, BGP); fehlt sie, rechnet die Pfad-Analyse mit statischen Routen
    routes: list[dict[str, Any]] = []
    try:
        for row in client.monitor("router/ipv4").results or []:
            if isinstance(row, dict):
                shaped = runtime_route(row)
                if shaped is not None:
                    routes.append(shaped)
    except NotAvailableError:
        pass
    except FortiGateError as error:
        notes.append(f"{LABELS['routes']}: {error}")
    runtime["routes"] = routes
    peers: list[dict[str, Any]] = []
    if config["ha"].get("mode") not in ("", "standalone", None):
        try:
            for row in client.monitor("system/ha-peer").results or []:
                if isinstance(row, dict):
                    peers.append(
                        {
                            "hostname": _text(row.get("hostname")),
                            "serial": _text(row.get("serial_no")),
                            "priority": _number(row.get("priority")),
                            "primary": bool(
                                row.get("is_manage_primary") or row.get("is_root_primary")
                            ),
                        }
                    )
        except NotAvailableError:
            pass
        except FortiGateError as error:
            notes.append(f"{LABELS['ha_peers']}: {error}")
    runtime["ha_peers"] = peers
    _read_access_points(client, runtime, notes)
    try:
        runtime["switches"] = switches(client, config.get("interfaces") or [])
    except FortiGateError as error:
        runtime["switches"] = None
        notes.append(f"{LABELS['switches']}: {error}")
    runtime["notes"] = notes
    return Fetched(config=config, runtime=runtime, notes=notes)
