"""Erfundene Beispielkonfiguration für Tests und die Test-Umgebung (keine echten Netze).

Drei Geräte einer Fabric: fw-edge (Root, Internet), fw-core (intern), fw-standort-b (über IPsec).
Die Antworten haben die Form der FortiOS-API, damit normalize.fetch sie verarbeiten kann.
"""

from collections.abc import Mapping
from typing import Any

from werkbank.modules.monitoring.fortigate.client import DeviceConfig, NotAvailableError


def _n(*names: str) -> list[dict[str, str]]:
    return [{"name": name} for name in names]


def _switch_port(
    number: int, native: str, *tagged: str, trunk: str = "", fiber: bool = False
) -> dict[str, Any]:
    return {
        "port-name": f"port{number}",
        "type": "physical",
        "vlan": native,
        "allowed-vlans": [{"vlan-name": name} for name in tagged],
        "allowed-vlans-all": "disable",
        "access-mode": "static",
        "isl-local-trunk-name": trunk,
        "fortilink-port": 0,
        "fiber-port": int(fiber),
        "poe-capable": int(not fiber),
    }


def _switch_48(name: str, serial: str) -> dict[str, Any]:
    """Switch mit 48 Kupferanschlüssen (PoE) und vier für LWL"""
    return {
        "switch-id": serial,
        "sn": serial,
        "name": name,
        "ports": [
            *(_switch_port(number, "clients", "telefone") for number in range(1, 49)),
            *(_switch_port(number, "clients", fiber=True) for number in range(49, 53)),
            {"port-name": "internal", "type": "physical", "vlan": "clients"},
        ],
    }


def _ap(
    name: str,
    serial: str,
    *,
    online: bool = True,
    version: str = "FP231F-v7.4-build0637",
    port: str = "",
) -> dict[str, Any]:
    """Verwalteter Access Point; FortiOS schickt viel mehr Felder, die Werkbank liest nur diese"""
    return {
        "name": name,
        "serial": serial,
        "is_local": False,
        "state": "authorized",
        "status": "connected" if online else "disconnected",
        "os_version": version,
        "clients": 7,
        "connecting_from": "10.0.90.12",
        "wtp_id": serial,
        "ap_profile": "buero",
        "mgmt_vlanid": 0,
        "mesh_uplink": "ethernet",
        "join_time_raw": 1795800000,
        "last_reboot_time_raw": 1795700000,
        "last_failure": "N/A",
        "wan_status": [{"interface": "lan1", "link_speed_mbps": 1000, "carrier_link": True}],
        "lldp": [{"system_name": "SW-1", "port_id": port, "chassis_id": "mac 00:00:5e:00:53:01"}]
        if port
        else [],
        "radio": [
            {"radio_id": 1, "mode": "AP", "radio_type": "802.11ax-2G", "oper_chan": 6},
            {
                "radio_id": 2,
                "mode": "AP",
                "radio_type": "802.11ax-5G",
                "oper_chan": 44,
                "channel_utilization_percent": 12,
                "client_count": 7,
            },
            {"radio_id": 3, "mode": "Not Exist"},
        ],
    }


def _vap(name: str, ssid: str, **more: Any) -> dict[str, Any]:
    """SSID; der Schlüssel steht hier nur, um zu prüfen, dass ihn die Werkbank nie übernimmt"""
    return {
        "name": name,
        "ssid": ssid,
        "passphrase": "ENC beispiel-geheim",
        "local-bridging": "enable",
        "vlanid": 0,
        "dynamic-vlan": "disable",
        "vlan-pooling": "disable",
        "schedule": _n("always"),
        **more,
    }


def _addr(name: str, subnet: str, fabric: bool = False, **extra: Any) -> dict[str, Any]:
    return {
        "name": name,
        "type": "ipmask",
        "subnet": subnet,
        "fabric-object": "enable" if fabric else "disable",
        **extra,
    }


COMMON_ADDRESSES = [
    _addr("all", "0.0.0.0 0.0.0.0"),
    _addr("Netz-Buero", "10.20.30.0 255.255.255.0", fabric=True),
    _addr("srv-datei", "10.20.30.15 255.255.255.255", fabric=True),
    _addr("srv-druck", "10.20.30.16 255.255.255.255", fabric=True),
    _addr("srv-app", "10.20.31.10 255.255.255.255", fabric=True),
    _addr("Netz-Gast-alt", "10.99.0.0 255.255.255.0", fabric=True),
]
COMMON_SERVICES = [
    {"name": "ALL", "protocol": "IP", "protocol-number": 0},
    {"name": "HTTPS", "protocol": "TCP/UDP/UDP-Lite/SCTP", "tcp-portrange": "443"},
    {"name": "HTTP", "protocol": "TCP/UDP/UDP-Lite/SCTP", "tcp-portrange": "80"},
    {
        "name": "DNS",
        "protocol": "TCP/UDP/UDP-Lite/SCTP",
        "tcp-portrange": "53",
        "udp-portrange": "53",
    },
    {"name": "SMB", "protocol": "TCP/UDP/UDP-Lite/SCTP", "tcp-portrange": "445"},
    {"name": "RDP", "protocol": "TCP/UDP/UDP-Lite/SCTP", "tcp-portrange": "3389"},
]

DEVICES: dict[str, dict[str, Any]] = {
    "fw-edge": {
        "status": {"hostname": "fw-edge", "model_name": "FortiGate 200G"},
        "serial": "FGT200GTK0000001",
        "firewall/policy": [
            {
                "policyid": 15,
                "name": "Standorte DNS",
                "srcintf": _n("ipsec-standort-b"),
                "dstintf": _n("wan1"),
                "srcaddr": _n("Netz-Standort-B"),
                "dstaddr": _n("all"),
                "service": _n("DNS"),
                "action": "accept",
                "nat": "enable",
                "logtraffic": "all",
            },
            {
                "policyid": 12,
                "name": "LAN ins Internet",
                "global-label": "10_INTERNET",
                "comments": "Normales Surfen aus dem Büro",
                "srcintf": _n("lan"),
                "dstintf": _n("wan1"),
                "srcaddr": _n("Netz-Buero"),
                "dstaddr": _n("all"),
                "service": _n("WEB-Dienste"),
                "action": "accept",
                "nat": "enable",
                "logtraffic": "all",
            },
            {
                "policyid": 7,
                "name": "Fernwartung Altsystem",
                "comments": "Ablösung geplant",
                "srcintf": _n("wan1"),
                "dstintf": _n("lan"),
                "srcaddr": _n("all"),
                "dstaddr": _n("VIP-Fernwartung"),
                "service": _n("ALL"),
                "action": "accept",
                "logtraffic": "disable",
            },
            {
                "policyid": 18,
                "name": "Standorte ins Internet",
                "srcintf": _n("ipsec-standort-b"),
                "dstintf": _n("wan1"),
                "srcaddr": _n("Netz-Standort-B"),
                "dstaddr": _n("all"),
                "service": _n("WEB-Dienste"),
                "action": "accept",
                "nat": "enable",
                "utm-status": "enable",
                "webfilter-profile": "Standard",
                "ips-sensor": "Standard",
                "ssl-ssh-profile": "certificate-inspection",
                "logtraffic": "all",
            },
        ],
        "firewall/address": [
            *COMMON_ADDRESSES,
            _addr("Netz-Standort-B", "10.40.0.0 255.255.0.0", fabric=True),
            _addr("test-host-1", "10.20.40.9 255.255.255.255"),
        ],
        "firewall/addrgrp": [
            {
                "name": "Grp-Server",
                "member": _n("srv-datei", "srv-druck", "srv-app"),
                "fabric-object": "enable",
            },
            {"name": "Grp-Alt-Buero", "member": _n("test-host-1", "srv-datei")},
        ],
        "firewall.service/custom": COMMON_SERVICES,
        "firewall.service/group": [{"name": "WEB-Dienste", "member": _n("HTTP", "HTTPS")}],
        "firewall/vip": [
            {
                "name": "VIP-Fernwartung",
                "type": "static-nat",
                "extip": "192.0.2.10",
                "mappedip": [{"range": "10.20.30.50"}],
                "extintf": "wan1",
                "portforward": "enable",
                "protocol": "tcp",
                "extport": "3389",
                "mappedport": "3389",
            }
        ],
        "firewall/vipgrp": [],
        "firewall/ippool": [],
        "system/interface": [
            {"name": "wan1", "ip": "192.0.2.2 255.255.255.248", "type": "physical", "role": "wan"},
            {"name": "lan", "ip": "10.20.0.1 255.255.0.0", "type": "physical", "role": "lan"},
            {
                "name": "ipsec-standort-b",
                "ip": "0.0.0.0 0.0.0.0",
                "type": "tunnel",
                "role": "undefined",
            },
        ],
        "system/zone": [],
        "system/csf": [
            {
                "status": "enable",
                "upstream": "",
                "fabric-object-unification": "default",
                "group-name": "fabric-a",
            }
        ],
        "system/ha": [{"mode": "a-p", "group-name": "cluster-edge"}],
        "firewall.schedule/onetime": [
            {"name": "bis-Jahresende", "start": "00:00 2026/12/01", "end": "23:59 2026/12/31"},
        ],
        "firewall/local-in-policy": [
            {
                "policyid": 1,
                "intf": _n("lan"),
                "srcaddr": _n("Netz-Buero"),
                "dstaddr": _n("all"),
                "service": _n("HTTPS"),
                "action": "accept",
            },
        ],
        "router/static": [
            {
                "seq-num": 1,
                "dst": "0.0.0.0 0.0.0.0",
                "gateway": "192.0.2.1",
                "device": "wan1",
                "distance": 10,
            },
            {
                "seq-num": 2,
                "dst": "0.0.0.0 0.0.0.0",
                "dstaddr": "Netz-Standort-B",
                "device": "ipsec-standort-b",
            },
        ],
        "vpn.ipsec/phase1-interface": [
            {"name": "ipsec-standort-b", "interface": "wan1", "remote-gw": "198.51.100.2"},
        ],
        "monitor/firewall/policy-lookup": {"success": True, "policy_id": 18},
        "vpn.ipsec/phase2-interface": [
            {
                "name": "standort-b-p2",
                "phase1name": "ipsec-standort-b",
                "src-addr-type": "name",
                "src-name": "Netz-Buero",
                "dst-addr-type": "name",
                "dst-name": "Netz-Standort-B",
            },
        ],
        "system/sdwan": {
            "status": "enable",
            "service": [
                {"id": 1, "name": "Server bevorzugt", "src": _n("Netz-Buero"), "dst": _n("srv-app")}
            ],
        },
        "monitor/firewall/policy": [
            {"policyid": 15, "hit_count": 1200, "last_used": 1795800000},
            {
                "policyid": 12,
                "hit_count": 1284302,
                "last_used": 1795810000,
                "first_used": 1790000000,
            },
            {"policyid": 7, "hit_count": 41, "last_used": 1795500000},
            {"policyid": 18, "hit_count": 220415, "last_used": 1795809000},
        ],
        "monitor/system/ha-peer": [
            {"hostname": "fw-edge-a", "serial_no": "FGT200GTK0000001", "priority": 200},
            {"hostname": "fw-edge-b", "serial_no": "FGT200GTK0000002", "priority": 100},
        ],
    },
    "fw-core": {
        "status": {"hostname": "fw-core", "model_name": "FortiGate 120G"},
        "serial": "FGT120GTK0000003",
        "firewall/policy": [
            {
                "policyid": 31,
                "name": "Buero zu Servern",
                "global-label": "10_SERVER(31)",
                "comments": "Dateiablage und Anwendungen",
                "srcintf": _n("lan"),
                "dstintf": _n("server"),
                "srcaddr": _n("Netz-Buero"),
                "dstaddr": _n("Grp-Server"),
                "service": _n("HTTPS", "SMB"),
                "action": "accept",
                "logtraffic": "all",
                "utm-status": "enable",
                "ips-sensor": "Standard",
            },
            {
                "policyid": 44,
                "name": "Buero zu Servern (alt)",
                "srcintf": _n("lan"),
                "dstintf": _n("server"),
                "srcaddr": _n("Netz-Buero"),
                "dstaddr": _n("Grp-Server"),
                "service": _n("HTTPS"),
                "action": "accept",
                "logtraffic": "all",
            },
            {
                "policyid": 60,
                "name": "Büro ins Internet",
                "srcintf": _n("lan"),
                "dstintf": _n("uplink"),
                "srcaddr": _n("Netz-Buero"),
                "dstaddr": _n("all"),
                "service": _n("HTTPS", "HTTP"),
                "action": "accept",
                "logtraffic": "all",
            },
            {
                "policyid": 52,
                "name": "Testzugang",
                "status": "disable",
                "srcintf": _n("lan"),
                "dstintf": _n("server"),
                "srcaddr": _n("test-host-1"),
                "dstaddr": _n("srv-app"),
                "service": _n("RDP"),
                "action": "accept",
            },
        ],
        "firewall/address": [
            *COMMON_ADDRESSES,
            _addr("test-host-1", "10.20.40.9 255.255.255.255"),
            _addr("Drucker-Netz", "10.20.30.0 255.255.255.128"),
        ],
        "firewall/addrgrp": [
            {
                "name": "Grp-Server",
                "member": _n("srv-datei", "srv-druck", "srv-app"),
                "fabric-object": "enable",
            },
        ],
        "firewall.service/custom": COMMON_SERVICES,
        "firewall.service/group": [],
        "firewall/vip": [],
        "firewall/vipgrp": [],
        "firewall/ippool": [],
        "system/interface": [
            {"name": "lan", "ip": "10.20.30.1 255.255.255.0", "type": "physical", "role": "lan"},
            {"name": "server", "ip": "10.20.31.1 255.255.255.0", "type": "physical", "role": "lan"},
            {"name": "uplink", "ip": "10.20.0.2 255.255.255.0", "type": "physical", "role": "lan"},
            {"name": "clients", "type": "vlan", "interface": "fortilink", "vlanid": 20},
            {"name": "telefone", "type": "vlan", "interface": "fortilink", "vlanid": 30},
        ],
        "switch-controller/managed-switch": [
            {
                "switch-id": "S124FP0000000007",
                "sn": "S124FP0000000007",
                "name": "switch-07",
                "ports": [
                    *(_switch_port(number, "clients", "telefone") for number in range(1, 5)),
                    _switch_port(23, "clients", trunk="uplink-07"),
                    _switch_port(24, "clients", trunk="uplink-07"),
                ],
            },
            _switch_48("switch-11", "S148FP0000000011"),
            _switch_48("switch-12", "S148FP0000000012"),
        ],
        "router/static": [
            {"seq-num": 1, "dst": "0.0.0.0 0.0.0.0", "gateway": "10.20.0.1", "device": "uplink"},
        ],
        "monitor/firewall/policy-lookup": {"success": True, "policy_id": 60},
        "system/zone": [],
        "system/csf": [{"status": "enable", "upstream": "fw-edge.example.com"}],
        "system/ha": [{"mode": "a-p", "group-name": "cluster-core"}],
        "monitor/wifi/managed_ap": [
            _ap("AP-012", "FP231F0000000012"),
            _ap("AP-014", "FP231F0000000014", online=False),
            _ap("AP-021", "FP431G0000000021", version="FP431G-v7.6-build1021"),
        ],
        "wireless-controller/vap": [
            _vap("intern", "Intern", vlanid=20),
            _vap("geraete", "Geräte", vlanid=30, schedule=_n("Betriebszeit")),
            _vap("projekt", "Projekt", **{"vlanid": 40, "dynamic-vlan": "enable"}),
            _vap("gaeste", "Gäste", **{"local-bridging": "disable"}),
        ],
        "wireless-controller/vap-group": [{"name": "alle-fest", "vaps": _n("intern", "geraete")}],
        "wireless-controller/wtp-profile": [
            {
                "name": "buero",
                "radio-1": {"mode": "ap", "band": "802.11ax-2G", "vap-all": "bridge"},
                "radio-2": {
                    "mode": "ap",
                    "band": "802.11ax-5G",
                    "vap-all": "manual",
                    "vaps": _n("alle-fest", "gaeste"),
                },
            }
        ],
        "wireless-controller/wtp": [
            {
                "wtp-id": "FP431G0000000021",
                "radio-1": {
                    "override-vaps": "enable",
                    "vap-all": "manual",
                    "vaps": _n("intern"),
                },
                "radio-2": {"override-vaps": "disable"},
            }
        ],
        "monitor/firewall/policy": [
            {"policyid": 31, "hit_count": 882110, "last_used": 1795810000},
            {"policyid": 44, "hit_count": 0},
            {"policyid": 60, "hit_count": 51200, "last_used": 1795810000},
            {"policyid": 52, "hit_count": 0},
        ],
        "monitor/system/ha-peer": [
            {"hostname": "fw-core-a", "serial_no": "FGT120GTK0000003", "priority": 200},
            {"hostname": "fw-core-b", "serial_no": "FGT120GTK0000004", "priority": 100},
        ],
    },
    "fw-standort-b": {
        "status": {"hostname": "fw-standort-b", "model_name": "FortiGate 70G"},
        "serial": "FGT70GTK00000005",
        "firewall/policy": [
            {
                "policyid": 3,
                "name": "Standort B ins Internet",
                "srcintf": _n("lan"),
                "dstintf": _n("ipsec-zentrale"),
                "srcaddr": _n("Netz-Standort-B"),
                "dstaddr": _n("all"),
                "service": _n("ALL"),
                "action": "accept",
                "logtraffic": "all",
            },
            {
                "policyid": 9,
                "name": "Alles sperren",
                "srcintf": _n("any"),
                "dstintf": _n("any"),
                "srcaddr": _n("all"),
                "dstaddr": _n("all"),
                "service": _n("ALL"),
                "action": "deny",
            },
        ],
        "firewall/address": [
            *COMMON_ADDRESSES,
            _addr("Netz-Standort-B", "10.40.0.0 255.255.0.0", fabric=True),
            _addr("Drucker-Netz", "10.40.5.0 255.255.255.0"),
        ],
        "firewall/addrgrp": [
            {"name": "Grp-Server", "member": _n("srv-datei", "srv-app"), "fabric-object": "enable"},
        ],
        "firewall.service/custom": COMMON_SERVICES,
        "firewall.service/group": [],
        "firewall/vip": [],
        "firewall/vipgrp": [],
        "firewall/ippool": [],
        "system/interface": [
            {"name": "lan", "ip": "10.40.0.1 255.255.0.0", "type": "physical", "role": "lan"},
            {"name": "ipsec-zentrale", "ip": "0.0.0.0 0.0.0.0", "type": "tunnel"},
            {
                "name": "wan1",
                "ip": "198.51.100.2 255.255.255.248",
                "type": "physical",
                "role": "wan",
            },
        ],
        "vpn.ipsec/phase1-interface": [
            {"name": "ipsec-zentrale", "interface": "wan1", "remote-gw": "192.0.2.2"},
        ],
        "monitor/router/ipv4": [
            {
                "ip_mask": "0.0.0.0/0",
                "gateway": "0.0.0.0",  # noqa: S104
                "interface": "ipsec-zentrale",
                "type": "ospf",
                "distance": 110,
                "metric": 20,
            },
            {"ip_mask": "10.40.0.0/16", "interface": "lan", "type": "connect", "distance": 0},
            {"ip_mask": "198.51.100.0/29", "interface": "wan1", "type": "connect", "distance": 0},
        ],
        "monitor/firewall/policy-lookup": {"success": True, "policy_id": 3},
        "system/zone": [],
        "system/csf": [
            {
                "status": "enable",
                "upstream": "fw-edge.example.com",
                "fabric-object-unification": "local",
            }
        ],
        "system/ha": [{"mode": "standalone"}],
        "monitor/firewall/policy": [
            {"policyid": 3, "hit_count": 220415, "last_used": 1795809500},
            {"policyid": 9, "hit_count": 1902, "last_used": 1795810100},
        ],
    },
}


def sample_transport(config: DeviceConfig, path: str, params: Mapping[str, str]) -> Any:
    """Antwortet wie FortiOS für die erfundenen Geräte (nach Gerätename)."""
    device = DEVICES.get(config.name)
    if device is None:
        raise NotAvailableError(f"Unbekanntes Beispielgerät {config.name}.")
    envelope: dict[str, Any] = {
        "status": "success",
        "serial": device["serial"],
        "version": "v7.6.1",
        "build": 3510,
    }
    if path == "monitor/system/status":
        return {**envelope, "results": device["status"]}
    key = path.removeprefix("cmdb/")
    if key in device:
        return {**envelope, "results": device[key]}
    raise NotAvailableError(f"Den Endpunkt {path} gibt es auf diesem Gerät nicht.")
