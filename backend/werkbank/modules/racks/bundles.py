"""Geräte, die nach außen wie eines arbeiten: Switch-Stacks und HA-Cluster von FortiGates.

Für die Liste „Infrastruktur“, die Seite eines Geräts und die IP-Adressen. Cluster erkennt die
Werkbank wie im Netzplan an dem, was die FortiGate über ihre Mitglieder meldet (clusters.py);
eingetragen wird dafür nichts.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from functools import cached_property
from typing import Literal

from pydantic import BaseModel
from sqlalchemy.orm import Session

from werkbank.modules.racks.models import RackDevice
from werkbank.modules.racks.topology import ha_of, units_of

FIREWALL = "firewall"


@dataclass(frozen=True)
class Member:
    id: int
    name: str


@dataclass(frozen=True)
class Bundle:
    kind: Literal["stack", "cluster"]
    name: str
    # Gemeinsame Adressen hängen am ersten: beim Stack dem Master, beim Cluster dem Gerät, das auch
    # im Netzplan für ihn steht. Ein Failover ändert daran nichts.
    members: tuple[Member, ...]

    @property
    def main(self) -> int:
        return self.members[0].id

    @cached_property
    def ids(self) -> frozenset[int]:
        return frozenset(member.id for member in self.members)


class ClusterRef(BaseModel):
    """HA-Cluster an einem Gerät"""

    id: int
    name: str
    # Platz in der Liste der Knoten, ab 1; sagt nichts darüber, welcher gerade arbeitet
    number: int
    count: int


class ClusterNodeOut(BaseModel):
    device_id: int
    name: str


class ClusterOut(BaseModel):
    name: str
    # Der erste trägt die gemeinsamen Adressen
    nodes: list[ClusterNodeOut]


def _bundle(kind: Literal["stack", "cluster"], name: str, rows: Iterable[RackDevice]) -> Bundle:
    members = tuple(Member(row.id, row.name) for row in rows)
    return Bundle(kind, name or " / ".join(member.name for member in members), members)


def bundles(db: Session) -> dict[int, Bundle]:
    """Gerät → sein Stack oder Cluster, nur mit mindestens zwei Mitgliedern"""
    units = units_of(db)
    found = [
        _bundle("stack", unit.name, unit.devices)
        for unit in units.values()
        if unit.id < 0 and len(unit.devices) > 1
    ]
    found += [
        _bundle("cluster", "", (units[key].main for key in row.units))
        for row in ha_of(db, units).rows
    ]
    return {member.id: bundle for bundle in found for member in bundle.members}


def _clusters(db: Session, rows: Iterable[RackDevice]) -> dict[int, Bundle]:
    """Nur, wenn überhaupt eine Firewall dabei ist: Dafür liest die Werkbank alle Geräte"""
    if not any(row.kind == FIREWALL for row in rows):
        return {}
    return {key: one for key, one in bundles(db).items() if one.kind == "cluster"}


def cluster_refs(db: Session, rows: Iterable[RackDevice]) -> dict[int, ClusterRef]:
    """Gerät → sein Cluster"""
    return {
        member.id: ClusterRef(
            id=bundle.main, name=bundle.name, number=number, count=len(bundle.members)
        )
        for bundle in _clusters(db, rows).values()
        for number, member in enumerate(bundle.members, 1)
    }


def cluster_of(db: Session, row: RackDevice) -> ClusterOut | None:
    bundle = _clusters(db, [row]).get(row.id)
    if bundle is None:
        return None
    return ClusterOut(
        name=bundle.name,
        nodes=[ClusterNodeOut(device_id=one.id, name=one.name) for one in bundle.members],
    )
