"""VLANs an Anschlüssen eines Switches eintragen, für mehrere Anschlüsse auf einmal.

Verlangt: das Gerät pflegen und „Netz“ lesen. Die VLANs selbst entstehen unter „VLANs“; sie an
einem Anschluss einzutragen, ändert an ihnen nichts.
"""

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.sessions import CurrentUser
from werkbank.modules.network.ips import lock_nets
from werkbank.modules.racks.common import NETZ_ROLES, DbId, Reader, conflict, invalid, maintainer
from werkbank.modules.racks.devices import device_values, own_device, save_device
from werkbank.modules.racks.models import PORTS_MAX, RackDevice, RackPort, RackPortGroup
from werkbank.modules.racks.port_vlans import (
    ONLY_SWITCH,
    ROWS_MAX,
    TAGGED_MAX,
    WITH_VLANS,
    PortVlans,
    VlanRef,
    check_vlans,
    choices_for,
    names_text,
    stored,
    vlan_details,
    write_vlans,
)
from werkbank.modules.racks.ports import GROUPS_MAX, port_details
from werkbank.modules.racks.supply import POWER
from werkbank.modules.racks.vlan_auto import end_stray, fed_ports

router = APIRouter(prefix="/api/racks")


def _check_rights(db: Session, user: CurrentUser) -> None:
    maintainer(db, user)
    if not user.has_any_role(*NETZ_ROLES):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")


@router.get("/geraete/{device_id}/vlans")
def vlan_choices(device_id: DbId, user: Reader, db: DbDep) -> list[VlanRef]:
    """VLANs, die sich an diesem Gerät eintragen lassen"""
    _check_rights(db, user)
    if db.get(RackDevice, device_id) is None:
        raise HTTPException(status_code=404, detail="Dieses Gerät gibt es nicht.")
    return choices_for(db, device_id)


def _check_not_fed(db: Session, device_id: int, port_ids: set[int]) -> None:
    fed = [port for port in fed_ports(db, [device_id]) if port.port.id in port_ids]
    if fed:
        one = len(fed) == 1
        names = names_text(port.name for port in fed)
        raise conflict(
            f"Die VLANs von {'Anschluss' if one else 'den Anschlüssen'} {names} kommen vom Switch. "
            f"Halte {'ihn' if one else 'sie'} zuerst fest, dann kannst du sie ändern."
        )


class PortVlansIn(BaseModel):
    port_ids: list[DbId] = Field(min_length=1, max_length=PORTS_MAX * GROUPS_MAX)
    untagged: DbId | None = None
    tagged: list[DbId] = Field(default_factory=list, max_length=TAGGED_MAX)
    # Gibt alle VLANs tagged weiter, auch künftige
    everything: bool = False

    @model_validator(mode="after")
    def _one_way(self) -> PortVlansIn:
        if self.everything and self.tagged:
            raise ValueError("Entweder alle VLANs oder einzelne, beides zugleich geht nicht.")
        return self


@router.put("/geraete/{device_id}/vlans")
def set_vlans(
    request: Request, device_id: DbId, body: PortVlansIn, user: Reader, db: DbDep
) -> dict[str, int]:
    """Setzt dieselben VLANs an allen gewählten Anschlüssen"""
    _check_rights(db, user)
    lock_nets(db)
    device, _ = own_device(db, user, device_id)
    if device.kind != WITH_VLANS:
        raise invalid(ONLY_SWITCH)
    chosen = set(body.port_ids)
    kinds = {
        port_id: kind
        for port_id, kind in db.execute(
            select(RackPort.id, RackPortGroup.kind)
            .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
            .where(RackPortGroup.device_id == device.id, RackPort.id.in_(chosen))
        ).all()
    }
    if len(kinds) != len(chosen):
        raise conflict("Einen gewählten Anschluss gibt es am Gerät nicht mehr. Bitte neu laden.")
    if POWER in kinds.values():
        raise invalid("An einem Stromanschluss gibt es keine VLANs.")
    _check_not_fed(db, device.id, chosen)
    # Was untagged ankommt, geht nicht zugleich tagged
    tagged = set(body.tagged) - {body.untagged}
    if len(chosen) * len(tagged) > ROWS_MAX:
        raise invalid("Das sind zu viele VLANs auf einmal. Wähl weniger Anschlüsse oder „alle“.")
    check_vlans(db, device, tagged | ({body.untagged} if body.untagged is not None else set()))
    wanted = PortVlans(body.untagged, tagged, body.everything)
    # Kam dasselbe über den Uplink, ist es ab jetzt eine Angabe dieser Person
    if all(state == wanted and not state.uplink for state in stored(db, chosen).values()):
        return {"id": device_id}
    before = {
        **device_values(db, device),
        **port_details(db, device.id),
        **vlan_details(db, device.id),
    }
    end_stray(db, [device.id])
    write_vlans(db, dict.fromkeys(chosen, wanted))
    return save_device(db, request, user, device, before, "vlans_geaendert", ports=True)
