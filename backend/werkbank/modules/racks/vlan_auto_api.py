"""Switches darauf umstellen, dass gelesene VLANs von selbst am Anschluss stehen (vlan_auto.py),
und je Anschluss festlegen, woher seine VLANs kommen.

Lesen und Ändern mit denselben Rechten wie im Abgleich: „Racks & Kabel“ und „Netz“ lesen, den
Switch pflegen. Am Switch ändert sich nie etwas.
"""

import hashlib
from datetime import datetime
from typing import Any, Literal, Self

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, or_, select, update
from sqlalchemy.orm import Session

from werkbank.core.deps import DbDep
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.network.service import plain_text
from werkbank.modules.racks.common import (
    FOREIGN,
    DbId,
    audit,
    conflict,
    device_rooms,
    invalid,
    maintainer,
    rack_access,
    request_ip,
)
from werkbank.modules.racks.models import PORTS_MAX, Rack, RackPort
from werkbank.modules.racks.port_vlans import ROWS_MAX, names_text
from werkbank.modules.racks.ports import GROUPS_MAX, port_name
from werkbank.modules.racks.vlan_auto import (
    asks_radius,
    choose,
    follow,
    origin_text,
    set_mode,
    wanted_at,
)
from werkbank.modules.racks.vlan_check_api import (
    CHANGED,
    REASON_MAX,
    BothReader,
    Labels,
    SideOut,
    lock_both,
    own_switch,
)
from werkbank.modules.racks.vlan_compare import SwitchState, Vlans, source_key, switch_states
from werkbank.modules.racks.vlan_models import (
    HELD,
    RADIUS,
    RackVlanDecision,
    RackVlanFinding,
    RackVlanPort,
)
from werkbank.modules.racks.vlan_readings import State
from werkbank.modules.racks.way_ends import uplinks

router = APIRouter(prefix="/api/racks/vlan-abgleich")

# So viele Switches lassen sich auf einmal umstellen
SWITCHES_MAX = 100
PORTS_PER_SWITCH = PORTS_MAX * GROUPS_MAX
# Verbindungen dorthin sind zum Festhalten vorgewählt: Fehlt dort ein VLAN, fällt viel aus
IMPORTANT = ("switch", "router", "firewall")


# --- Vorschau ---------------------------------------------------------------------------------


class PortNameOut(BaseModel):
    id: int
    name: str


class UplinkOut(PortNameOut):
    # „SW-1, SFP 2“
    to: str


class DifferenceOut(PortNameOut):
    entered: SideOut
    found: SideOut
    # Grund, wenn der Anschluss bewusst so gelassen ist
    kept: str | None


class ConvertOut(BaseModel):
    """Ein Switch in der Vorschau"""

    id: int
    name: str
    place: str
    # Quelle: zabbix oder fortigate; leer ohne
    kind: str
    state: State
    read_at: datetime | None
    # Lässt sich jetzt umstellen
    ready: bool
    # Einträge, die bleiben, weil unklar ist, wohin VLAN 1 führt; so lange geht es nicht
    unclear: int
    # Fingerabdruck dessen, was die Person sieht
    value: str
    same: int
    # Am Switch steht etwas, hier noch nichts
    blank: int
    different: list[DifferenceOut]
    uplinks: list[UplinkOut]
    ports: list[PortNameOut]
    # Von einer früheren Umstellung
    held: list[int]
    radius: list[int]


def _value(state: SwitchState) -> str:
    text = "|".join(
        f"{port.port.id}:{port.value}" for port in state.ports if port.differs or port.replaced
    )
    return hashlib.sha256(text.encode()).hexdigest()


def _far_ends(db: Session, states: list[SwitchState]) -> dict[int, str]:
    """Anschluss → Switch, Router oder Firewall am anderen Ende, auch über Patchfelder"""
    ids = {port.id for state in states for port in state.own_ports}
    cabled = set(
        db.scalars(
            select(RackPort.id).where(
                RackPort.id.in_(ids),
                or_(RackPort.cable_id.is_not(None), RackPort.panel_port_id.is_not(None)),
            )
        )
    )
    return {
        port_id: far.title
        for port_id, far in uplinks(db, cabled).items()
        if far.device_kind in IMPORTANT
    }


@router.get("/umstellen")
def read_plan(user: BothReader, db: DbDep) -> list[ConvertOut]:
    """Alle Switches, die die Person pflegt und die noch von Hand gepflegt werden"""
    access, vlans = maintainer(db, user), Vlans(db)
    states = [
        state
        for state in switch_states(db, vlans, now_utc())
        if not state.auto and access.may_edit(state.device.area_id)
    ]
    far, labels = _far_ends(db, states), Labels(vlans)
    rooms, racks = device_rooms(db), {row.id: row for row in db.scalars(select(Rack))}
    out = []
    for state in states:
        rack = racks.get(state.device.rack_id or 0)
        room = rooms.get((rack.room_id if rack else state.device.room_id) or 0)
        out.append(
            ConvertOut(
                id=state.device.id,
                name=state.device.name,
                place=", ".join(
                    filter(
                        None,
                        [
                            room.name if room else "",
                            rack.name if rack else "ohne Rack" if room else "",
                        ],
                    )
                ),
                kind=state.reading.kind if state.reading is not None else "",
                state=state.state,
                read_at=state.reading.read_at if state.reading is not None else None,
                ready=state.usable and not state.open_uplink,
                unclear=sum(port.unclear for port in state.ports),
                value=_value(state),
                same=sum(
                    not (port.differs or port.replaced or port.unclear or port.read.skip)
                    for port in state.ports
                )
                if state.usable
                else 0,
                blank=len(state.offer),
                different=[
                    DifferenceOut(
                        id=port.port.id,
                        name=port.name,
                        entered=labels.side(port.entered, state.site_id),
                        found=labels.side(port.found, state.site_id),
                        kept=port.kept.reason if port.kept is not None else None,
                    )
                    for port in state.to_decide
                ],
                uplinks=[
                    UplinkOut(id=port.id, name=port_name(port.prefix, port.number), to=far[port.id])
                    for port in state.own_ports
                    if port.id in far
                ],
                ports=[
                    PortNameOut(id=port.id, name=port_name(port.prefix, port.number))
                    for port in state.own_ports
                ],
                held=[key for key, mark in state.marks.items() if mark.mode == HELD],
                radius=[key for key, mark in state.marks.items() if mark.mode == RADIUS],
            )
        )
    return out


# --- Umstellen --------------------------------------------------------------------------------


class ConvertItem(BaseModel):
    id: DbId
    value: str = Field(max_length=64)
    held: list[DbId] = Field(default_factory=list, max_length=PORTS_PER_SWITCH)
    radius: list[DbId] = Field(default_factory=list, max_length=PORTS_PER_SWITCH)

    @model_validator(mode="after")
    def one_way(self) -> Self:
        if set(self.held) & set(self.radius):
            raise ValueError("Ein Anschluss ist entweder festgehalten oder folgt RADIUS.")
        return self


class ConvertIn(BaseModel):
    switches: list[ConvertItem] = Field(min_length=1, max_length=SWITCHES_MAX)

    @model_validator(mode="after")
    def once(self) -> Self:
        if len({item.id for item in self.switches}) != len(self.switches):
            raise ValueError("Jeder Switch nur einmal.")
        return self


def _check_item(state: SwitchState | None, item: ConvertItem) -> SwitchState:
    if state is None or not state.usable or state.auto or _value(state) != item.value:
        raise conflict(CHANGED)
    if state.open_uplink:
        raise conflict(
            f"An {state.device.name} ist unklar, wohin VLAN 1 über den Uplink führt. "
            "Trag zuerst das Kabel zum Switch darüber ein."
        )
    if not {*item.held, *item.radius} <= {port.id for port in state.own_ports}:
        raise conflict("Einen gewählten Anschluss gibt es am Switch nicht mehr. Bitte neu laden.")
    return state


@router.post("/umstellen")
def convert(request: Request, body: ConvertIn, user: BothReader, db: DbDep) -> dict[str, int]:
    """Stellt die gewählten Switches um, alle oder keinen"""
    maintainer(db, user)
    lock_both(db)
    access, vlans = rack_access(db, user), Vlans(db)
    wanted = {item.id: item for item in body.switches}
    found = {row.device.id: row for row in switch_states(db, vlans, now_utc(), wanted)}
    states = {}
    for key, item in wanted.items():
        state = found.get(key)
        if state is not None and not access.may_edit(state.device.area_id):
            raise HTTPException(status_code=403, detail=f"Ein gewählter Switch {FOREIGN}.")
        states[key] = _check_item(state, item)
    rows = sum(
        len(wanted_at(port, state, vlans).tagged)
        for key, state in states.items()
        for port in state.ports
        if port.port.id not in wanted[key].held and wanted_at(port, state, vlans) != port.stored
    )
    if rows > ROWS_MAX:
        raise invalid("Das sind zu viele VLANs auf einmal. Wähl weniger Switches.")
    origins = {key: origin_text(db, state.device) for key, state in states.items()}
    for key, state in states.items():
        _prepare(db, user, state, wanted[key])
    db.flush()
    db.expire_all()
    states = {row.device.id: row for row in switch_states(db, vlans, now_utc(), wanted)}
    count = follow(db, states.values(), vlans, user, origins)
    for key, item in wanted.items():
        details = {
            "anschluesse": len(states[key].fed),
            "festgehalten": len(item.held),
            "radius": len(item.radius),
        }
        audit(db, user, request_ip(request), "rack_vlans.umgestellt", "rack_geraet", key, details)
    db.commit()
    return {"switches": len(wanted), "count": count}


def _prepare(db: Session, user: CurrentUser, state: SwitchState, item: ConvertItem) -> None:
    """Herkunft je Anschluss festlegen. „Bewusst so gelassen“ gilt weiter, wo der Anschluss
    festgehalten bleibt, und nennt dort den Grund."""
    held, radius = set(item.held), set(item.radius)
    kept = {port.port.id: port.kept.reason for port in state.ports if port.kept is not None}
    old = {key: mark.reason for key, mark in state.marks.items() if mark.mode == HELD}
    own = {port.id for port in state.own_ports}
    set_mode(db, user, (set(state.marks) - held) - radius, "", {})
    set_mode(db, user, held, HELD, {**old, **kept})
    set_mode(db, user, radius, RADIUS, {})
    _forget(db, own - held)
    state.device.vlans_auto = True
    state.device.vlans_source = source_key(state.reading) if state.reading is not None else ""
    state.device.vlans_seen_at = None


def _forget(db: Session, port_ids: set[int]) -> None:
    """Folgt ein Anschluss dem Switch, gibt es dort nichts mehr zu entscheiden"""
    db.execute(delete(RackVlanFinding).where(RackVlanFinding.port_id.in_(port_ids)))
    db.execute(
        update(RackVlanDecision)
        .where(RackVlanDecision.port_id.in_(port_ids), RackVlanDecision.active.is_(True))
        .values(active=False)
    )


# --- Einzelne Anschlüsse ----------------------------------------------------------------------


class OriginIn(BaseModel):
    port_ids: list[DbId] = Field(min_length=1, max_length=PORTS_PER_SWITCH)
    # „kein_radius“: Die Frage danach ist beantwortet, der Anschluss folgt weiter dem Switch
    mode: Literal["switch", "fest", "radius", "kein_radius"]
    reason: str = Field(default="", max_length=REASON_MAX)

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, value: str) -> str:
        return plain_text(value, REASON_MAX)


@router.put("/geraete/{device_id}/herkunft")
def set_origin(
    request: Request, device_id: DbId, body: OriginIn, user: BothReader, db: DbDep
) -> dict[str, int]:
    """Woher die VLANs der gewählten Anschlüsse kommen"""
    own_switch(db, user, device_id)
    lock_both(db)
    db.expire_all()
    device, vlans = own_switch(db, user, device_id), Vlans(db)
    state = switch_states(db, vlans, now_utc(), [device.id])[0]
    chosen = set(body.port_ids)
    if not state.auto:
        raise conflict("Dieser Switch wird von Hand gepflegt. Bitte neu laden.")
    if not chosen <= {port.id for port in state.own_ports}:
        raise conflict("Einen gewählten Anschluss gibt es am Switch nicht mehr. Bitte neu laden.")
    if body.mode == "kein_radius":
        _no_radius(db, state, chosen)
    else:
        _set_origin(db, user, state, vlans, chosen, body)
    details: dict[str, Any] = {
        "herkunft": body.mode,
        "anzahl": len(chosen),
        "anschluesse": names_text(
            port_name(port.prefix, port.number) for port in state.own_ports if port.id in chosen
        ),
    }
    if body.reason:
        details["grund_zeichen"] = len(body.reason)
    audit(db, user, request_ip(request), "rack_vlans.herkunft", "rack_geraet", device.id, details)
    db.commit()
    return {"count": len(chosen)}


def _set_origin(
    db: Session,
    user: CurrentUser,
    state: SwitchState,
    vlans: Vlans,
    chosen: set[int],
    body: OriginIn,
) -> None:
    mode = {"fest": HELD, "radius": RADIUS}.get(body.mode, "")
    if mode == HELD:
        _check_known(state, chosen)
    else:
        _forget(db, chosen)
    reasons = dict.fromkeys(chosen, body.reason)
    choose(db, user, vlans, [state.device], chosen, mode, reasons)


def _check_known(state: SwitchState, chosen: set[int]) -> None:
    """Festhalten lässt sich nur ein ganzer Eintrag, nicht eine Nummer ohne VLAN"""
    unknown = [
        port
        for port in state.ports
        if port.port.id in chosen
        and (port.stored.open_untagged is not None or port.stored.open_tagged)
    ]
    if unknown:
        names = names_text(port.name for port in unknown)
        raise conflict(
            f"An Anschluss {names} steht ein VLAN, das noch nicht angelegt ist. Leg es zuerst an."
        )


def _no_radius(db: Session, state: SwitchState, port_ids: set[int]) -> None:
    if not port_ids <= set(asks_radius(state, now_utc())):
        raise conflict("Danach fragt die Werkbank an diesem Anschluss nicht mehr. Bitte neu laden.")
    db.execute(
        update(RackVlanPort)
        .where(RackVlanPort.port_id.in_(port_ids))
        .values(no_radius=True, moves=[])
    )
