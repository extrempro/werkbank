"""HA-Verbund im Netzplan: FortiGates, die laut IT-Monitoring zusammengehören.

Erkannt werden sie bei jedem Aufruf an den Seriennummern der Mitglieder. Grundlage ist der letzte
Abruf der FortiGate; wie alt er ist, steht dabei (`read_at`).
Welches Mitglied gerade arbeitet, wechselt mit einem Failover. Alles, was am Verbund hängt, hängt
deshalb am Mitglied mit der kleinsten Nummer (`anchor`): So ändert ein Failover den Plan nicht.
"""

from collections.abc import Hashable, Iterable, Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.modules.monitoring.fortigate.models import FgDevice
from werkbank.modules.monitoring.zabbix.inventory import norm_serial

# Eine FortiGate kennt höchstens vier Mitglieder; mehr wäre kein Verbund
MEMBERS_MAX = 16


@dataclass(frozen=True)
class Cluster:
    # Geräte im Plan, aufsteigend
    units: tuple[int, ...]
    # Beim letzten Abruf aktiv; None: Das aktive steht nicht im Plan
    active: int | None
    # Alle am selben Ort: Der Plan zeigt sie als ein Gerät
    together: bool
    # Von wann die Angaben sind; None: unbekannt oder die FortiGate wird nicht mehr abgerufen
    read_at: datetime | None = None

    @property
    def anchor(self) -> int:
        return self.units[0]


@dataclass(frozen=True)
class Clusters:
    rows: list[Cluster] = field(default_factory=list)

    @property
    def of(self) -> dict[int, Cluster]:
        return {unit: row for row in self.rows for unit in row.units}

    @property
    def anchors(self) -> dict[int, int]:
        """Mitglied → das Gerät, das für den Verbund steht"""
        return {unit: row.anchor for row in self.rows for unit in row.units}

    @property
    def merged(self) -> dict[int, int]:
        """Mitglied → das Gerät, unter dem der Plan es zeigt; nur am selben Ort"""
        return {unit: row.anchor for row in self.rows if row.together for unit in row.units}


def dicts(value: object) -> list[dict[str, Any]]:
    """Gespeichertes ist nicht geprüft: Was keine Liste von Objekten ist, fällt weg"""
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


@dataclass(frozen=True)
class Members:
    """Was eine FortiGate über sich und ihre HA-Mitglieder sagt"""

    # Seriennummern, die eigene zuerst
    serials: list[str]
    active: str
    # Seriennummer → Rechnername
    hosts: dict[str, str]
    read_at: datetime | None = None


def members_of(serial: object, hostname: object, peers: object) -> Members:
    own = norm_serial(str(serial or "")) or ""
    hosts = {own: str(hostname)} if own and hostname else {}
    # Als dict: Nachschlagen bleibt auch bei langen Listen schnell, die Reihenfolge erhalten
    serials = {own: None} if own else {}
    primary = []
    for peer in dicts(peers)[:MEMBERS_MAX]:
        key = norm_serial(str(peer.get("serial") or ""))
        if not key:
            continue
        serials.setdefault(key)
        if peer.get("hostname"):
            hosts.setdefault(key, str(peer["hostname"]))
        if peer.get("primary") is True:
            primary.append(key)
    # Über eine eigene Verwaltungsadresse kann auch das wartende Mitglied antworten
    return Members(list(serials), primary[0] if len(primary) == 1 else own, hosts)


def read_members(db: Session) -> list[tuple[str, Members]]:
    """Je FortiGate ihr Name im IT-Monitoring und ihre Mitglieder"""
    # Nur einzelne Angaben: Der ganze Laufzeitstand ist groß
    fields = [FgDevice.runtime[key] for key in ("serial", "hostname", "ha_peers")]
    rows = db.execute(
        select(FgDevice.name, FgDevice.enabled, FgDevice.runtime_at, *fields).order_by(
            FgDevice.position, FgDevice.id
        )
    )
    return [
        (name, replace(members_of(*parts), read_at=read_at if enabled else None))
        for name, enabled, read_at, *parts in rows.all()
    ]


def clusters_of(
    found: Iterable[Members], serials: dict[str, int], places: Mapping[int, Hashable | None]
) -> Clusters:
    """`serials`: Seriennummer → Firewall im Plan, `places`: deren Ort, None: unbekannt"""
    rows: list[Cluster] = []
    taken: set[int] = set()
    for item in found:
        units = tuple(sorted({serials[key] for key in item.serials if key in serials}))
        # Steht ein Verbund zweimal im IT-Monitoring, zählt er einmal
        if len(units) < 2 or taken & set(units):
            continue
        taken |= set(units)
        found_at = {places.get(unit) for unit in units}
        together = len(found_at) == 1 and None not in found_at
        rows.append(Cluster(units, serials.get(item.active), together, item.read_at))
    return Clusters(rows)
