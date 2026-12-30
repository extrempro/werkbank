"""Wo eine Firewall selbst ins Internet geht.

Maßgeblich sind die Standardrouten der FortiGate, aus der Konfiguration und aus der Routingtabelle
des letzten Abrufs: In der einen fehlt, was ein Anbieter vergibt, in der anderen eine Leitung, die
nur für den Ausfall da ist. Führt eine über eine WAN-Schnittstelle, ist das ein Ausgang. Über
einen Tunnel, eine eigene Leitung oder eine andere eigene FortiGate geht es zu einem anderen
Standort, nicht ins Internet. Ob eine Leitung gerade steht, sagt das nicht.
"""

from collections.abc import Iterable, Iterator, Mapping
from typing import Any

from pydantic import BaseModel

from werkbank.modules.racks.clusters import dicts
from werkbank.modules.racks.tunnels import ANY, Gate, Tunnel, way_to

# Zwei halbe Routen statt einer sind üblich, um eine vergebene zu übergehen
DEFAULTS = ("0.0.0.0/0", "0.0.0.0/1", "128.0.0.0/1")


class ExitOut(BaseModel):
    """Eine Leitung einer Firewall ins Internet"""

    interface: str
    # Bezeichnung aus der FortiGate; leer: keine
    alias: str


def _config_ways(config: Mapping[str, Any], inner: set[str]) -> Iterator[tuple[str, str]]:
    """(Schnittstelle, Gateway) der eingetragenen Standardrouten; Schnittstelle leer: Sie führt
    irgendwohin, aber wohin ist nicht zu erkennen"""
    zones = {
        name: [member for member in members if isinstance(member, str) and member not in inner]
        for name, members in (config.get("sdwan_zones") or {}).items()
    }
    lines = [members for members in zones.values() if members]
    for route in dicts(config.get("static_routes")):
        if route.get("status") is False or route.get("blackhole"):
            continue
        if route.get("dst") not in DEFAULTS or route.get("dstaddr") not in (None, "", "all"):
            continue
        device = str(route.get("device") or "")
        if device and device not in zones:
            gateway = str(route.get("gateway") or "")
            yield device, "" if gateway in ANY else gateway
            continue
        # Ohne Schnittstelle zeigt die Route auf SD-WAN, die Leitungen sind dessen Mitglieder.
        # Welche Zone gemeint ist, steht nicht im Stand: Bei mehreren zählt nur die Routingtabelle
        members = zones[device] if device else lines[0] if len(lines) == 1 else []
        if not members:
            yield "", ""
        for member in members:
            yield member, ""


def _is_off(name: str, interfaces: Mapping[str, Mapping[str, Any]]) -> bool:
    """Abgeschaltet, selbst oder die Schnittstelle, auf der ein VLAN liegt"""
    item = interfaces.get(name) or {}
    parent = interfaces.get(str(item.get("parent") or "")) or {}
    return item.get("status") is False or parent.get("status") is False


def exits_of(gate: Gate, gates: Iterable[Gate], tunnels: Iterable[Tunnel]) -> list[ExitOut] | None:
    """Leere Liste: kein eigener Ausgang. None: Die Angaben reichen nicht für eine Aussage."""
    interfaces = {str(item.get("name")): item for item in dicts(gate.config.get("interfaces"))}
    addresses = dict(gate.addresses)
    others = {own for other in gates if other.id != gate.id for _, own in other.addresses}
    mine = [tunnel for tunnel in tunnels if tunnel.gate.id == gate.id]
    inner = {tunnel.name for tunnel in mine}
    inner |= {name for name, item in interfaces.items() if item.get("type") == "tunnel"}
    # Schnittstelle → alle bekannten Gateways ihrer Standardrouten
    ways: dict[str, set[str]] = {}
    for name, gateway in _config_ways(gate.config, inner):
        ways.setdefault(name, set()).update({gateway} - {""})
    for row in gate.routes:
        if row.get("dst") in DEFAULTS and row.get("interface"):
            ways.setdefault(str(row["interface"]), set()).update(
                {str(row.get("gateway") or "")} - set(ANY)
            )
    # Ohne Routingtabelle könnte eine vom Anbieter vergebene Route fehlen
    unclear = not gate.routes or "" in ways
    out = []
    for name in sorted(ways.keys() - inner - {""}):
        if _is_off(name, interfaces):
            continue
        item = interfaces.get(name) or {}
        public = way_to(addresses.get(name, "")) == "internet"
        kinds = {tunnel.way for tunnel in mine if tunnel.interface == name}
        if not public and "eigen" in kinds and "internet" not in kinds:
            continue
        # Das Gateway sieht aus wie eine andere eigene FortiGate. Private Adressen gibt es aber
        # mehrfach, es kann auch der Router des Anbieters sein
        elsewhere = not public and bool(ways[name] & others)
        if not elsewhere and (public or item.get("role") == "wan"):
            out.append(ExitOut(interface=name, alias=str(item.get("alias") or "")))
        else:
            unclear = True
    return None if unclear and not out else out
