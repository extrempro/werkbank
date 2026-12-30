"""Wo eine Firewall selbst ins Internet geht.

Maßgeblich sind die Standardrouten der FortiGate, aus der Konfiguration und aus der Routingtabelle
des letzten Abrufs: In der einen fehlt, was ein Anbieter vergibt, in der anderen eine Leitung, die
nur für den Ausfall da ist. Führt eine über eine WAN-Schnittstelle, ist das ein Ausgang. Über
einen Tunnel, eine eigene Leitung oder eine andere eigene FortiGate geht es zu einem anderen
Standort, nicht ins Internet. Ob eine Leitung gerade steht, sagt das nicht.
"""

from collections.abc import Iterable, Mapping
from typing import Any

from pydantic import BaseModel

from werkbank.modules.monitoring.fortigate.findings import wan_names
from werkbank.modules.racks.clusters import dicts
from werkbank.modules.racks.tunnels import Gate, Tunnel, way_to

DEFAULT = "0.0.0.0/0"


class ExitOut(BaseModel):
    """Eine Leitung einer Firewall ins Internet"""

    interface: str
    # Bezeichnung aus der FortiGate; leer: keine
    alias: str


def default_routes(
    config: Mapping[str, Any], table: Iterable[Mapping[str, Any]]
) -> list[tuple[str, str]]:
    """(Schnittstelle, Gateway) aller Standardrouten, auch der für den Ausfall"""
    zones = config.get("sdwan_zones") or {}
    out: list[tuple[str, str]] = []
    for route in dicts(config.get("static_routes")):
        if route.get("status") is False or route.get("blackhole"):
            continue
        if route.get("dst") != DEFAULT or route.get("dstaddr") not in (None, "", "all"):
            continue
        device = str(route.get("device") or "")
        if device and device not in zones:
            out.append((device, str(route.get("gateway") or "")))
            continue
        # Ohne Schnittstelle zeigt die Route auf SD-WAN, die Leitungen sind dessen Mitglieder
        chosen = [zones[device]] if device else list(zones.values())
        out += [(str(name), "") for members in chosen for name in members or []]
    out += [
        (str(row["interface"]), str(row.get("gateway") or ""))
        for row in table
        if row.get("dst") == DEFAULT and row.get("interface")
    ]
    return list(dict.fromkeys(out))


def exits_of(gate: Gate, gates: Iterable[Gate], tunnels: Iterable[Tunnel]) -> list[ExitOut] | None:
    """Leere Liste: kein eigener Ausgang. None: Die Angaben reichen nicht für eine Aussage."""
    interfaces = {str(item.get("name")): item for item in dicts(gate.config.get("interfaces"))}
    addresses = dict(gate.addresses)
    others = {own for other in gates if other.id != gate.id for _, own in other.addresses}
    mine = [tunnel for tunnel in tunnels if tunnel.gate.id == gate.id]
    inner = {tunnel.name for tunnel in mine}
    wan = wan_names(gate.config)
    out: dict[str, ExitOut] = {}
    # Ohne Routingtabelle könnte eine vom Anbieter vergebene Route fehlen
    unclear = not gate.routes
    for name, gateway in default_routes(gate.config, gate.routes):
        item: dict[str, Any] = interfaces.get(name) or {}
        if name in inner or item.get("type") == "tunnel" or item.get("status") is False:
            continue
        public = way_to(addresses.get(name, "")) == "internet"
        ways = {tunnel.way for tunnel in mine if tunnel.interface == name}
        own_line = not public and "eigen" in ways and "internet" not in ways
        if own_line or gateway in others:
            continue
        if public or name in wan:
            out[name] = ExitOut(interface=name, alias=str(item.get("alias") or ""))
        else:
            unclear = True
    if not out and unclear:
        return None
    return [out[name] for name in sorted(out)]
