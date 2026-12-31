"""Belegte und freie Netzwerkanschlüsse je Switch, aus den eingetragenen Kabeln."""

from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.modules.racks.activity import NETWORK
from werkbank.modules.racks.models import RackDevice, RackPort, RackPortGroup
from werkbank.modules.racks.poe import GIVES

SWITCH = "switch"


@dataclass(frozen=True)
class PortUse:
    ports: int
    cabled: int
    # Ohne Kabel und liefert PoE
    open_poe: int

    @property
    def kept(self) -> bool:
        """Kein einziges Kabel eingetragen heißt: noch nicht gepflegt, nicht: alles frei"""
        return self.cabled > 0

    @property
    def free(self) -> int:
        return self.ports - self.cabled if self.kept else 0

    @property
    def free_poe(self) -> int:
        return self.open_poe if self.kept else 0


def port_use(db: Session) -> dict[int, PortUse]:
    """Je Switch mit Netzwerkanschlüssen"""
    rows = db.execute(
        select(
            RackDevice.id,
            func.count(),
            func.count(func.coalesce(RackPort.cable_id, RackPort.panel_port_id)),
            func.count().filter(
                RackPort.cable_id.is_(None),
                RackPort.panel_port_id.is_(None),
                RackPort.poe == GIVES,
            ),
        )
        .join(RackPortGroup, RackPortGroup.device_id == RackDevice.id)
        .join(RackPort, RackPort.group_id == RackPortGroup.id)
        .where(RackDevice.kind == SWITCH, RackPortGroup.kind.in_(NETWORK))
        .group_by(RackDevice.id)
    )
    return {device_id: PortUse(ports, cabled, poe) for device_id, ports, cabled, poe in rows}
