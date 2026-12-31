"""Abgleich der VLANs: eingetragen gegen gelesen, Entscheidungen und Verknüpfung der Switches.

Lesen darf, wer „Racks & Kabel“ und „Netz“ lesen darf. Entscheiden darf, wer den Switch pflegt.
Eine Quelle wählen verlangt zusätzlich, sie im IT-Monitoring sehen zu dürfen. Übernommen wird hier
nur auf Wunsch; von selbst geschieht es an umgestellten Switches (vlan_auto_api.py). Am Switch
ändert sich nie etwas.
"""

import hashlib
from collections.abc import Collection, Iterable
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Any, Literal, Self, cast

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.people import oid_of, user_oids
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import Cell, Sheet, download
from werkbank.modules.network.areas import NetAccess
from werkbank.modules.network.areas import access_of as net_access
from werkbank.modules.network.ips import lock_nets
from werkbank.modules.network.responsible import Ref
from werkbank.modules.network.service import plain_text
from werkbank.modules.network.vlan_api import FirewallIn, add_switch_vlans
from werkbank.modules.network.vlans import NAME_MAX, vlan_text
from werkbank.modules.racks.common import (
    FOREIGN,
    NETZ_ROLES,
    RACK_ROLES,
    DbId,
    Reader,
    RoomRef,
    audit,
    conflict,
    device_rooms,
    invalid,
    lock_racks,
    log,
    maintainer,
    rack_access,
    request_ip,
    touch,
)
from werkbank.modules.racks.models import Rack, RackDevice, RackPort, RackPortGroup, RackStack
from werkbank.modules.racks.port_vlans import (
    ONLY_SWITCH,
    ROWS_MAX,
    WITH_VLANS,
    vlan_details,
    write_vlans,
)
from werkbank.modules.racks.room_names import room_title
from werkbank.modules.racks.stacks import MEMBERS_MAX
from werkbank.modules.racks.vlan_auto import (
    asks_radius,
    by_hand_again,
    choose,
)
from werkbank.modules.racks.vlan_compare import (
    DEFAULT_VLAN,
    KEPT,
    SAID_MAX,
    PortState,
    Side,
    SwitchState,
    Taken,
    Vlans,
    switch_states,
    taken,
)
from werkbank.modules.racks.vlan_links import (
    LINES_MAX,
    Visible,
    link_by_serial,
    names_slots,
    suggestions,
    target_of,
    visible_for,
)
from werkbank.modules.racks.vlan_match import looks_like_stack, member_of, read_ports
from werkbank.modules.racks.vlan_models import (
    FORTIGATE,
    HELD,
    RackVlanDecision,
    RackVlanFinding,
    RackVlanPortLink,
    RackVlanReading,
    RackVlanSource,
)
from werkbank.modules.racks.vlan_readings import State, hold_reading, state_of

router = APIRouter(prefix="/api/racks/vlan-abgleich")
LINK = "/bestand/netz/vlans/abgleich"
# So viele VLANs stehen einzeln an einer Seite, der Rest als Zahl
NAMED_MAX = 12
HISTORY_MAX = 50
# So viele Uplinks nennt der Hinweis am Switch
WAYS_MAX = 6
BULK_WAIT_SECONDS = 30
REASON_MAX = 500
TAKEN = "uebernommen"
REOPENED = "geoeffnet"
RELEASED = "geloest"
NOT_HELD = "ist nicht festgehalten"
CHANGED = "Der Stand hat sich inzwischen geändert. Bitte neu laden."
SETTLED = "Hier stimmt schon alles überein."
KIND_TEXT = {FORTIGATE: "FortiGate", "zabbix": "Zabbix"}


def with_nets(user: Reader) -> CurrentUser:
    if not user.has_any_role(*NETZ_ROLES):
        raise HTTPException(status_code=403, detail="Keine Berechtigung.")
    return user


BothReader = Annotated[CurrentUser, Depends(with_nets)]


# --- Ausgabe ----------------------------------------------------------------------------------


class SideOut(BaseModel):
    # „20 Arbeitsplätze“; leer: keins
    untagged: str
    # Am Switch steht VLAN 1, über den Uplink ist es dieses; leer: keine Rede davon
    via: str
    tagged: list[str]
    # Weitere, die nicht einzeln dastehen
    more: int
    everything: bool


class KeptOut(BaseModel):
    reason: str
    by: str
    by_oid: str | None
    at: datetime


class DeviationOut(BaseModel):
    # Kennung des Anschlusses
    id: int
    device_id: int
    device: str
    port: str
    entered: SideOut
    found: SideOut
    # Name des Anschlusses in der Quelle und sein Bündel
    read_port: str
    lag: str
    # Fingerabdruck; kommt bei der Entscheidung zurück
    value: str
    since: datetime | None
    # Warum sich das Gelesene gerade nicht übernehmen lässt; leer: geht
    problem: str
    missing: list[int]
    # Kennungen der VLANs, die nur auf einer Seite stehen oder anders
    changed: list[int]
    kept: KeptOut | None
    # Der Anschluss ist festgehalten, die übrigen kommen vom Switch
    held: bool
    can_edit: bool


class SourceOut(BaseModel):
    id: int
    # zabbix oder fortigate
    kind: str
    # Leer ohne das Recht im IT-Monitoring
    name: str
    auto: bool
    # Gilt für den ganzen Stack
    stack: bool
    state: State
    read_at: datetime | None
    note: str


class SuggestionOut(BaseModel):
    reading_id: int
    kind: str
    name: str
    reason: str


class LoosePort(BaseModel):
    name: str
    text: str
    # Was die Quelle dazu meldet, lässt sich verwenden
    usable: bool


class SwitchOut(BaseModel):
    id: int
    name: str
    place: str
    site: Ref | None
    stack: Ref | None
    source: SourceOut | None
    # Eine Person will hier nichts lesen lassen
    declined: bool
    suggestion: SuggestionOut | None
    # Gelesen, aber keinem Anschluss zugeordnet; bei einem Stack stehen sie an jedem Mitglied
    loose: list[LoosePort]
    # Von Hand zugeordnet: gelesener Name → Anschluss
    by_hand: dict[str, int]
    # Anschlüsse, an denen etwas gelesen, aber noch nichts eingetragen ist
    offer: int
    # Davon geht erst, wenn das VLAN angelegt ist
    offer_blocked: int
    missing: list[int]
    # VLANs, die hier an Anschlüssen gelten, aber am Standort nicht eingetragen sind
    unknown: list[int]
    # Offene Abweichungen
    open: int
    # Gelesenes steht von selbst an den Anschlüssen; so viele sind davon ausgenommen
    auto: bool
    held: int
    can_edit: bool
    # Darf eine Quelle wählen, und es gibt etwas zu wählen
    can_link: bool


class CheckOut(BaseModel):
    deviations: list[DeviationOut]
    switches: list[SwitchOut]
    # Es gibt überhaupt etwas Gelesenes
    has_readings: bool
    can_edit: bool
    # Darf Quellen sehen und damit wählen
    can_link: bool
    # Darf VLANs anlegen
    can_create: bool


class HintOut(BaseModel):
    """Kasten oben am Switch: So viel ließe sich übernehmen, im Stack an allen Mitgliedern"""

    ports: int
    devices: int


class OriginOut(BaseModel):
    """Ein Anschluss, der nicht einfach dem Switch folgt"""

    id: int
    # „fest“ oder „radius“
    mode: str
    reason: str
    by: str
    by_oid: str | None
    at: datetime | None


class UplinkWayOut(BaseModel):
    """Hier untagged VLAN 1, am anderen Ende ein anderes"""

    # „SFP 1“ oder „Anschluss 5“, bei einem anderen Switch auf dem Weg mit dessen Namen davor
    port: str
    to: str
    vlan: str


UplinkState = Literal["", "vlan1", "unklar"]
UnclearReason = Literal["", "wege", "kabel", "bereich", "firewall", "stand"]


class DefaultVlanOut(BaseModel):
    """An diesem Switch steht VLAN 1; so geht es über den Uplink weiter"""

    state: UplinkState
    # Bei „unklar“: „wege“ (verschiedene VLANs), „kabel“ (fehlt), „bereich“ (nur eingetragen, in
    # einem anderen Pflegebereich), „firewall“ (dort endet VLAN 1 jetzt) oder „stand“ (unbekannt)
    reason: UnclearReason
    # Wenn es eindeutig ist: 20 und „20 Clients“
    number: int | None
    vlan: str
    ways: list[UplinkWayOut]
    # Anschlüsse, an denen untagged VLAN 1 gelesen ist
    ports: list[int]


class SwitchDetailOut(SwitchOut):
    """Für die Seite des Switches: dazu seine Abweichungen, auch die bewusst gelassenen"""

    deviations: list[DeviationOut]
    # Gelesen, an diesen Anschlüssen steht noch nichts
    offers: list[DeviationOut]
    # Auch, wenn die Quelle bisher nur vorgeschlagen ist
    hint: HintOut | None
    # Anschlüsse, an denen das Gelesene zum Eintrag passt; nur bei aktuellem Stand
    matching: list[int]
    # Darf VLANs anlegen
    can_create: bool
    origins: list[OriginOut]
    # Anschlüsse, deren VLANs vom Switch kommen; an den übrigen trägt man sie von Hand ein
    fed: list[int]
    # Wechseln so oft, dass dort vielleicht RADIUS das VLAN vergibt
    asks_radius: list[int]
    # Gelesene Nummern, die es an mehreren Standorten gibt, während der Switch keinen hat
    unclear: list[int]
    # Lässt sich darauf umstellen, dass Gelesenes von selbst übernommen wird
    can_convert: bool
    # None: nichts zu sagen
    uplink: DefaultVlanOut | None
    # Ohne Stack, aber die offenen Anschlüsse nennen mehrere Mitglieder: ihre Nummern
    stack_members: list[int]


class Labels:
    """VLANs als Text; ohne Eintrag am Standort steht nur die Nummer da"""

    def __init__(self, vlans: Vlans) -> None:
        self.vlans = vlans

    def one(self, number: int, site_id: int | None) -> str:
        rows = self.vlans.at(number, site_id)
        return vlan_text(rows[0]) if len(rows) == 1 else str(number)

    def side(self, side: Side, site_id: int | None) -> SideOut:
        numbers = [] if side.everything else sorted(side.tagged)
        return SideOut(
            untagged=self.one(side.untagged, site_id) if side.untagged is not None else "",
            via=self.one(side.via, site_id) if side.via is not None else "",
            tagged=[self.one(number, site_id) for number in numbers[:NAMED_MAX]],
            more=max(len(numbers) - NAMED_MAX, 0),
            everything=side.everything,
        )


def _changed(port: PortState, site_id: int | None, vlans: Vlans) -> list[int]:
    """Welche eingetragenen VLANs betrifft die Abweichung? Steht auf einer Seite „alle“, sagt der
    Vergleich der einzelnen nichts. Das Eingetragene zählt mit seiner Kennung: Nach einem Umzug
    gehört es zu einem anderen Standort als der Switch."""
    entered, found, stored = port.entered, port.found, port.stored
    ids, read = set[int](), set[int]()
    if entered.untagged != found.net and not port.unclear:
        ids |= {vlan_id for vlan_id in (stored.untagged,) if vlan_id is not None}
        read |= {number for number in (found.net,) if number is not None}
    if not entered.everything and not found.everything:
        ids |= {
            vlan_id
            for vlan_id in stored.tagged
            if vlan_id in vlans.rows and vlans.rows[vlan_id].number not in found.tagged
        }
        read |= found.tagged - entered.tagged
    # Das VLAN ab Werk muss niemand eintragen
    read.discard(DEFAULT_VLAN)
    return sorted(ids | vlans.look_up(frozenset(read), site_id).ids)


def _unknown(state: SwitchState, vlans: Vlans) -> list[int]:
    """VLANs, die an Anschlüssen gelten, aber am Standort nicht eingetragen sind. Nur solche aus
    der VLAN-Liste des Switches: Ein Anschluss für „1-4094“ hieße sonst tausende fehlende."""
    ports = [port for port in state.deviations if port.kept is None] + state.offer
    numbers = {number for port in ports for number in taken(port, state, vlans).missing}
    return sorted((numbers & state.on_switch) | set(_open_numbers(state, vlans)[0]))


def _open_numbers(state: SwitchState, vlans: Vlans) -> tuple[list[int], list[int]]:
    """Nummern, die ohne VLAN an Anschlüssen stehen: noch nicht angelegt oder mehrdeutig"""
    numbers = {number for port in state.fed for number in port.stored.open_tagged}
    numbers |= {
        port.stored.open_untagged for port in state.fed if port.stored.open_untagged is not None
    }
    found = vlans.look_up(frozenset(numbers), state.site_id)
    return found.missing, found.unclear


def _deviations(
    db: Session, states: Iterable[SwitchState], vlans: Vlans, access: NetAccess
) -> list[DeviationOut]:
    found = [(state, port) for state in states for port in state.deviations]
    return _port_outs(db, found, vlans, access)


def _port_outs(
    db: Session, found: list[tuple[SwitchState, PortState]], vlans: Vlans, access: NetAccess
) -> list[DeviationOut]:
    labels = Labels(vlans)
    since = {row.port_id: row for row in db.scalars(select(RackVlanFinding))} if found else {}
    oids = user_oids(db, [port.kept.by_id for _, port in found if port.kept is not None])
    out = []
    for state, port in found:
        known, kept, take = since.get(port.port.id), port.kept, taken(port, state, vlans)
        out.append(
            DeviationOut(
                id=port.port.id,
                device_id=state.device.id,
                device=state.device.name,
                port=port.name,
                entered=labels.side(port.entered, state.site_id),
                found=labels.side(port.found, state.site_id),
                read_port=port.read.name,
                lag=port.read.lag,
                value=port.value,
                since=known.since if known is not None and known.value == port.value else None,
                problem=take.problem,
                missing=take.missing,
                changed=_changed(port, state.site_id, vlans),
                kept=KeptOut(
                    reason=kept.reason, by=kept.by, by_oid=oid_of(oids, kept.by_id), at=kept.at
                )
                if kept is not None
                else None,
                held=state.auto and port.held,
                can_edit=access.may_edit(state.device.area_id),
            )
        )
    return out


def _source_out(state: SwitchState, visible: Visible) -> SourceOut | None:
    if state.reading is None or state.source is None:
        return None
    return SourceOut(
        id=state.reading.id,
        kind=state.reading.kind,
        name=state.reading.name if visible.sees(state.reading) else "",
        auto=state.source.auto,
        stack=state.source.stack_id is not None,
        state=state.state,
        read_at=state.reading.read_at,
        note=state.reading.note,
    )


def _switches(
    db: Session,
    user: CurrentUser,
    states: list[SwitchState],
    vlans: Vlans,
    access: NetAccess,
) -> list[SwitchOut]:
    visible = visible_for(db, user)
    free = suggestions(db, visible)
    rooms, racks = device_rooms(db), {row.id: row for row in db.scalars(select(Rack))}
    stacks = {row.id: row.name for row in db.scalars(select(RackStack))}
    mates: dict[int, list[RackDevice]] = {}
    for device in db.scalars(select(RackDevice).where(RackDevice.stack_id.is_not(None))):
        mates.setdefault(device.stack_id or 0, []).append(device)
    by_hand: dict[int, dict[str, int]] = {}
    for link in db.scalars(select(RackVlanPortLink)):
        by_hand.setdefault(link.source_id, {})[link.read_port] = link.port_id
    out = []
    for state in states:
        device = state.device
        rack = racks.get(device.rack_id or 0)
        room = rooms.get((rack.room_id if rack else device.room_id) or 0)
        hint = None
        if state.source is None:
            hint = free.match(mates.get(device.stack_id or 0) or [device])
        takes = [taken(port, state, vlans) for port in state.offer]
        out.append(
            SwitchOut(
                id=device.id,
                name=device.name,
                place=", ".join(
                    filter(
                        None,
                        [
                            room.name if room else "",
                            rack.name if rack else "ohne Rack" if room else "",
                        ],
                    )
                ),
                site=Ref(id=room.site_id, name=room.site) if room else None,
                stack=Ref(id=device.stack_id, name=stacks[device.stack_id])
                if device.stack_id is not None and device.stack_id in stacks
                else None,
                source=_source_out(state, visible),
                declined=state.source is not None and state.reading is None,
                suggestion=SuggestionOut(
                    reading_id=hint[0].id, kind=hint[0].kind, name=hint[0].name, reason=hint[1]
                )
                if hint
                else None,
                loose=[
                    LoosePort(
                        name=read.name,
                        usable=not read.skip,
                        text=read.skip or Side(read.untagged, read.tagged, read.everything).text(),
                    )
                    for read in state.loose
                ],
                by_hand=by_hand.get(state.source.id, {}) if state.source is not None else {},
                offer=len(takes),
                offer_blocked=sum(bool(take.problem) for take in takes),
                missing=sorted({number for take in takes for number in take.missing}),
                unknown=_unknown(state, vlans),
                open=sum(port.kept is None for port in state.deviations),
                auto=state.auto,
                held=sum(mark.mode == HELD for mark in state.marks.values()) if state.auto else 0,
                can_edit=access.may_edit(device.area_id),
                can_link=access.may_edit(device.area_id)
                and visible.any
                and (bool(free.free) or state.source is not None),
            )
        )
    return out


@router.get("")
def read_check(user: BothReader, db: DbDep) -> CheckOut:
    access, vlans = rack_access(db, user), Vlans(db)
    states = switch_states(db, vlans, now_utc())
    return CheckOut(
        deviations=_deviations(db, states, vlans, access),
        switches=_switches(db, user, states, vlans, access),
        has_readings=db.scalar(select(RackVlanReading.id).limit(1)) is not None,
        can_edit=access.any,
        can_link=access.any and visible_for(db, user).any,
        can_create=net_access(db, user).any,
    )


@router.get("/geraete/{device_id}")
def read_switch(device_id: DbId, user: BothReader, db: DbDep) -> SwitchDetailOut:
    """Für die Seite des Switches"""
    access, vlans = rack_access(db, user), Vlans(db)
    states = switch_states(db, vlans, now_utc(), [device_id])
    if not states:
        raise HTTPException(status_code=404, detail="Diesen Switch gibt es nicht.")
    switch = _switches(db, user, states, vlans, access)[0]
    return SwitchDetailOut(
        **switch.model_dump(),
        deviations=_deviations(db, states, vlans, access),
        offers=_port_outs(db, [(states[0], port) for port in states[0].offer], vlans, access),
        hint=_hint(db, user, states[0], switch, vlans),
        matching=[
            port.port.id
            for port in states[0].ports
            if states[0].usable and not (port.differs or port.unclear or port.read.skip)
        ],
        can_create=net_access(db, user).any,
        origins=_origins(db, states[0]),
        fed=[port.port.id for port in states[0].fed],
        asks_radius=asks_radius(states[0], now_utc()) if switch.can_edit else [],
        unclear=_open_numbers(states[0], vlans)[1],
        can_convert=switch.can_edit and states[0].usable and not states[0].auto,
        uplink=_uplink(states[0], Labels(vlans)),
        stack_members=_stack_members(db, states[0]) if switch.can_edit else [],
    )


def _stack_members(db: Session, state: SwitchState) -> list[int]:
    if state.device.stack_id is not None or state.reading is None or not state.loose:
        return []
    if names_slots(db, state.device.id):
        return []
    return looks_like_stack(read_ports(state.reading.data or {}))


def _uplink(state: SwitchState, labels: Labels) -> DefaultVlanOut | None:
    if state.uplink is None or not state.uplink_state:
        return None
    number = state.uplink.number
    return DefaultVlanOut(
        state=cast(UplinkState, state.uplink_state),
        reason=cast(UnclearReason, state.why_unclear),
        number=number,
        vlan=labels.one(number, state.site_id) if number is not None else "",
        ways=[
            UplinkWayOut(
                port=("" if way.device_id == state.device.id else f"{way.device}, ")
                + (f"Anschluss {way.port}" if way.port.isdigit() else way.port),
                to=way.to,
                vlan=labels.one(way.number, state.site_id),
            )
            for way in state.uplink.ways[:WAYS_MAX]
        ],
        ports=[port.port.id for port in state.on_default],
    )


class DefaultVlanMark(BaseModel):
    """Marke in der Liste der Rack-Geräte"""

    device_id: int
    state: UplinkState
    ports: int


@router.get("/uplinks")
def read_uplinks(user: BothReader, db: DbDep) -> list[DefaultVlanMark]:
    """Switches, an denen das VLAN noch nicht eingestellt ist: Dort steht VLAN 1"""
    return [
        DefaultVlanMark(
            device_id=state.device.id,
            state=cast(UplinkState, state.uplink_state),
            ports=len(state.on_default),
        )
        for state in switch_states(db, Vlans(db), now_utc())
        if state.uplink_state
    ]


def _origins(db: Session, state: SwitchState) -> list[OriginOut]:
    marks = [mark for mark in state.marks.values() if mark.mode] if state.auto else []
    oids = user_oids(db, [mark.by_id for mark in marks])
    return [
        OriginOut(
            id=mark.port_id,
            mode=mark.mode,
            reason=mark.reason,
            by=mark.by,
            by_oid=oid_of(oids, mark.by_id),
            at=mark.at,
        )
        for mark in marks
    ]


class DecisionOut(BaseModel):
    at: datetime
    # uebernommen, gelassen, geoeffnet oder geloest
    action: str
    entered: str
    found: str
    reason: str
    by: str
    by_oid: str | None


@router.get("/anschluesse/{port_id}/verlauf")
def decisions(port_id: DbId, user: BothReader, db: DbDep) -> list[DecisionOut]:
    rows = list(
        db.scalars(
            select(RackVlanDecision)
            .where(RackVlanDecision.port_id == port_id)
            .order_by(RackVlanDecision.at.desc(), RackVlanDecision.id.desc())
            .limit(HISTORY_MAX)
        )
    )
    oids = user_oids(db, [row.by_id for row in rows])
    return [
        DecisionOut(
            at=row.at,
            action=row.action,
            entered=row.entered,
            found=row.found,
            reason=row.reason,
            by=row.by,
            by_oid=oid_of(oids, row.by_id),
        )
        for row in rows
    ]


# --- Entscheiden ------------------------------------------------------------------------------

# „loslassen“: nicht mehr festhalten, der Anschluss folgt wieder dem Switch
Action = Literal["uebernehmen", "lassen", "oeffnen", "loslassen"]


def _reason(value: str) -> str:
    return plain_text(value, REASON_MAX)


class DecideIn(BaseModel):
    action: Action
    # Fingerabdruck dessen, was die Person gesehen hat
    value: str = Field(max_length=64)
    reason: str = Field(default="", max_length=REASON_MAX)

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, value: str) -> str:
        return _reason(value)

    @model_validator(mode="after")
    def needs_reason(self) -> Self:
        if self.action == "lassen" and not self.reason:
            raise ValueError("Bitte einen Grund eintragen.")
        return self


class DecideBulk(BaseModel):
    ids: list[DbId] = Field(min_length=1, max_length=MAX_IDS)
    # Je Eintrag der Fingerabdruck, in derselben Reihenfolge
    values: list[Annotated[str, Field(max_length=64)]] = Field(max_length=MAX_IDS)
    action: Action
    reason: str = Field(default="", max_length=REASON_MAX)

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, value: str) -> str:
        return _reason(value)

    @model_validator(mode="after")
    def fits(self) -> Self:
        if len(self.values) != len(self.ids):
            raise ValueError("Zu jedem Eintrag gehört sein Stand.")
        if self.action == "lassen" and not self.reason:
            raise ValueError("Bitte einen Grund eintragen.")
        return self


def _devices_of(db: Session, port_ids: Collection[int]) -> set[int]:
    return set(
        db.scalars(
            select(RackPortGroup.device_id)
            .join(RackPort, RackPort.group_id == RackPortGroup.id)
            .where(RackPort.id.in_(port_ids))
        )
    )


def lock_both(db: Session, wait_seconds: int | None = None) -> None:
    if wait_seconds is None:
        lock_nets(db)
        lock_racks(db)
    else:
        lock_nets(db, wait_seconds)
        lock_racks(db, wait_seconds)


def _open_to(state: SwitchState) -> list[PortState]:
    """Worüber sich entscheiden lässt: Abweichungen und bloß Gelesenes"""
    return state.deviations + state.offer


Chosen = dict[int, tuple[SwitchState, list[PortState]]]


def _decide(
    db: Session,
    user: CurrentUser,
    ip: str | None,
    vlans: Vlans,
    chosen: Chosen,
    action: Action,
    reason: str = "",
) -> None:
    """Führt eine Entscheidung aus; geprüft hat der Aufrufer, die Sperren hält er auch"""
    port_ids = [port.port.id for _, ports in chosen.values() for port in ports]
    if not port_ids:
        return
    db.execute(
        update(RackVlanDecision)
        .where(RackVlanDecision.port_id.in_(port_ids), RackVlanDecision.active.is_(True))
        .values(active=False)
    )
    db.execute(delete(RackVlanFinding).where(RackVlanFinding.port_id.in_(port_ids)))
    done = {"uebernehmen": TAKEN, "lassen": KEPT, "oeffnen": REOPENED, "loslassen": RELEASED}[
        action
    ]
    now = now_utc()
    lines = []
    if action == "loslassen":
        release_ports(db, user, vlans, chosen)
    for state, ports in chosen.values():
        if action == "uebernehmen":
            before = vlan_details(db, state.device.id)
            write_vlans(db, {port.port.id: taken(port, state, vlans).wanted for port in ports})
            touch(state.device, user)
            log(db, user, state.device, before, vlan_details(db, state.device.id))
        for port in ports:
            entered, found = port.entered.text(), port.found.text()
            db.add(
                RackVlanDecision(
                    port_id=port.port.id,
                    action=done,
                    value=port.value,
                    entered=entered[:SAID_MAX],
                    found=found[:SAID_MAX],
                    reason=reason,
                    active=action == "lassen",
                    at=now,
                    by=user.display_name[:200],
                    by_id=user.user_id,
                )
            )
            if action == "oeffnen":
                db.add(
                    RackVlanFinding(port_id=port.port.id, value=port.value, since=now, quiet=True)
                )
            lines.append(f"{state.device.id}: {port.name}: {entered} / {found}"[:200])
    details: dict[str, Any] = {"anzahl": len(port_ids)}
    if reason:
        details["grund_zeichen"] = len(reason)
    parts = [lines[start : start + LINES_MAX] for start in range(0, len(lines), LINES_MAX)]
    for number, part in enumerate(parts, start=1):
        extra = {"teil": f"{number} von {len(parts)}"} if len(parts) > 1 else {}
        values = {**details, **extra, "anschluesse": part}
        audit(db, user, ip, f"rack_vlans.{done}", "rack_geraet", _object_id(chosen), values)


def release_ports(db: Session, user: CurrentUser, vlans: Vlans, chosen: Chosen) -> None:
    """Die Anschlüsse folgen wieder dem Switch und bekommen gleich, was dort gelesen ist"""
    port_ids = {port.port.id for _, ports in chosen.values() for port in ports}
    choose(db, user, vlans, [state.device for state, _ in chosen.values()], port_ids, "", {})


def _object_id(chosen: Chosen) -> str:
    return str(next(iter(chosen))) if len(chosen) == 1 else "mehrere"


def _rows_of(ports: Iterable[tuple[SwitchState, PortState]], vlans: Vlans) -> int:
    return sum(len(taken(port, state, vlans).wanted.tagged) for state, port in ports)


@router.post("/anschluesse/{port_id}")
def decide(
    request: Request, port_id: DbId, body: DecideIn, user: BothReader, db: DbDep
) -> dict[str, int]:
    maintainer(db, user)
    lock_both(db)
    access, vlans = rack_access(db, user), Vlans(db)
    states = switch_states(db, vlans, now_utc(), _devices_of(db, [port_id]))
    if not states:
        raise HTTPException(status_code=404, detail="Diesen Anschluss gibt es nicht mehr.")
    state = states[0]
    if not access.may_edit(state.device.area_id):
        raise HTTPException(status_code=403, detail=f"Der Switch {FOREIGN}.")
    port = next((row for row in _open_to(state) if row.port.id == port_id), None)
    if port is None:
        raise conflict(SETTLED if state.usable else CHANGED)
    if port.value != body.value:
        raise conflict(CHANGED)
    if (port.kept is not None) != (body.action == "oeffnen"):
        raise conflict("Das hat inzwischen schon jemand entschieden. Bitte neu laden.")
    if body.action == "uebernehmen" and (problem := taken(port, state, vlans).problem):
        raise conflict(f"{problem}.")
    if body.action == "loslassen" and not (state.auto and port.held):
        raise conflict(f"Der Anschluss {NOT_HELD}. Bitte neu laden.")
    chosen: Chosen = {state.device.id: (state, [port])}
    _decide(db, user, request_ip(request), vlans, chosen, body.action, body.reason)
    db.commit()
    return {"id": port_id}


def _plan(db: Session, user: CurrentUser, body: DecideBulk, vlans: Vlans) -> tuple[Plan, Chosen]:
    access = rack_access(db, user)
    wanted = dict(zip(body.ids, body.values, strict=True))
    states = switch_states(db, vlans, now_utc(), _devices_of(db, wanted))
    found = {port.port.id: (state, port) for state in states for port in _open_to(state)}
    plan, chosen, rows = Plan(), Chosen(), 0
    for port_id, value in wanted.items():
        pair = found.get(port_id)
        if pair is None:
            plan.add_blocked(port_id, "stimmt inzwischen überein oder ist nicht mehr da")
            continue
        state, port = pair
        problem = ""
        if body.action == "uebernehmen":
            take = taken(port, state, vlans)
            problem, rows = take.problem, rows + len(take.wanted.tagged)
        if not access.may_edit(state.device.area_id):
            plan.add_blocked(port_id, FOREIGN)
        elif port.value != value:
            plan.add_blocked(port_id, "hat sich inzwischen geändert")
        elif (port.kept is not None) != (body.action == "oeffnen"):
            plan.same.append(port_id)
        elif problem:
            plan.add_blocked(port_id, problem)
        elif body.action == "loslassen" and not (state.auto and port.held):
            plan.add_blocked(port_id, NOT_HELD)
        else:
            after = {
                "uebernehmen": port.found.text(),
                "lassen": "bewusst so gelassen",
                "oeffnen": "wieder offen",
                "loslassen": port.found.text(),
            }[body.action]
            title = f"{state.device.name}, Anschluss {port.name}"
            plan.add_change(port_id, title, port.entered.text()[:SAID_MAX], after[:SAID_MAX])
            chosen.setdefault(state.device.id, (state, []))[1].append(port)
    if rows > ROWS_MAX:
        raise invalid("Das sind zu viele VLANs auf einmal. Wähl weniger Anschlüsse.")
    return plan, chosen


@router.post("/bulk/preview")
def bulk_preview(body: DecideBulk, user: BothReader, db: DbDep) -> BulkPreview:
    maintainer(db, user)
    preview = _plan(db, user, body, Vlans(db))[0].preview(len(set(body.ids)))
    if body.action == "uebernehmen":
        preview.note = "Übernommen wird nur in die Werkbank, an den Switches ändert sich nichts."
    return preview


@router.post("/bulk/apply")
def bulk_apply(
    request: Request, body: DecideBulk, user: BothReader, db: DbDep, settings: SettingsDep
) -> BulkResult:
    maintainer(db, user)
    lock_both(db)
    plan, _ = _plan(db, user, body, Vlans(db))
    return run_bulk(db, settings, "racks.vlans", user, body, request_ip(request), plan)


@register_bulk("racks.vlans", DecideBulk, ("Anschluss", "Anschlüsse"), LINK, RACK_ROLES)
def _apply(
    db: Session, settings: Settings, user: CurrentUser, body: DecideBulk, ip: str | None
) -> BulkResult:
    with_nets(user)
    maintainer(db, user)
    lock_both(db, BULK_WAIT_SECONDS)
    vlans = Vlans(db)
    plan, chosen = _plan(db, user, body, vlans)
    _decide(db, user, ip, vlans, chosen, body.action, body.reason)
    db.commit()
    return plan.result()


# --- Quelle und Zuordnung ---------------------------------------------------------------------


class ReadingOut(BaseModel):
    id: int
    kind: str
    name: str
    serial: str
    ports: int
    # Warum sie passen könnte; leer: kein Vorschlag
    reason: str


def own_switch(db: Session, user: CurrentUser, device_id: int) -> RackDevice:
    access = maintainer(db, user)
    device = db.get(RackDevice, device_id)
    if device is None:
        raise HTTPException(status_code=404, detail="Diesen Switch gibt es nicht mehr.")
    if not access.may_edit(device.area_id):
        raise HTTPException(status_code=403, detail=f"Der Switch {FOREIGN}.")
    if device.kind != WITH_VLANS:
        raise invalid(ONLY_SWITCH)
    return device


def mates_of(db: Session, device: RackDevice) -> list[RackDevice]:
    if device.stack_id is None:
        return [device]
    return list(db.scalars(select(RackDevice).where(RackDevice.stack_id == device.stack_id)))


@router.get("/geraete/{device_id}/quellen")
def source_choices(device_id: DbId, user: BothReader, db: DbDep) -> list[ReadingOut]:
    """Freie Quellen für diesen Switch, ein Vorschlag zuerst"""
    device = own_switch(db, user, device_id)
    free = suggestions(db, visible_for(db, user))
    hint = free.match(mates_of(db, device))
    ports = {
        row_id: count
        for row_id, count in db.execute(
            select(
                RackVlanReading.id, func.jsonb_array_length(RackVlanReading.data["ports"])
            ).where(RackVlanReading.id.in_({row.id for row in free.free}))
        ).all()
    }
    out = [
        ReadingOut(
            id=row.id,
            kind=row.kind,
            name=row.name,
            serial=row.serial,
            ports=ports.get(row.id) or 0,
            reason=hint[1] if hint is not None and hint[0].id == row.id else "",
        )
        for row in free.free
    ]
    return sorted(out, key=lambda row: not row.reason)


class SourceIn(BaseModel):
    # „automatisch“: nach der Seriennummer; „keine“: hier nichts lesen
    choice: Literal["quelle", "keine", "automatisch"]
    reading_id: DbId | None = None

    @model_validator(mode="after")
    def complete(self) -> Self:
        if (self.choice == "quelle") != (self.reading_id is not None):
            raise ValueError("Bitte eine Quelle wählen.")
        return self


def _current(db: Session, device: RackDevice) -> RackVlanSource | None:
    """Die eigene, sonst die des Stacks"""
    own = db.scalars(select(RackVlanSource).where(RackVlanSource.device_id == device.id)).first()
    if own is not None or device.stack_id is None:
        return own
    return db.scalars(
        select(RackVlanSource).where(RackVlanSource.stack_id == device.stack_id)
    ).first()


def _check_stack(db: Session, user: CurrentUser, device: RackDevice) -> None:
    """Die Quelle eines Stacks gilt für alle Mitglieder"""
    access = rack_access(db, user)
    if any(not access.may_edit(row.area_id) for row in mates_of(db, device)):
        raise HTTPException(
            status_code=403, detail="Zum Stack gehören Switches, die du nicht pflegst."
        )


def _source_text(db: Session, source: RackVlanSource | None) -> str:
    if source is None:
        return "noch keine"
    reading = db.get(RackVlanReading, source.reading_id) if source.reading_id else None
    return f"{KIND_TEXT[reading.kind]}" if reading is not None else "bewusst keine"


@router.put("/geraete/{device_id}/quelle")
def set_source(
    request: Request, device_id: DbId, body: SourceIn, user: BothReader, db: DbDep
) -> dict[str, int]:
    own_switch(db, user, device_id)
    lock_racks(db)
    db.expire_all()
    _set_source(db, user, request_ip(request), own_switch(db, user, device_id), body)
    db.commit()
    return {"id": device_id}


def _set_source(
    db: Session, user: CurrentUser, ip: str | None, device: RackDevice, body: SourceIn
) -> None:
    """`lock_racks` und `commit` hat der Aufrufer"""
    visible = visible_for(db, user)
    if not visible.any:
        raise HTTPException(
            status_code=403, detail="Dafür brauchst du auch Zugriff auf Zabbix oder FortiGate."
        )
    old = _current(db, device)
    before = _source_text(db, old)
    chosen = _chosen(db, visible, body)
    kind, key = "geraet", device.id
    if chosen is not None:
        kind, key = target_of(device, chosen.kind)
    elif old is not None and old.stack_id is not None:
        kind, key = "stack", old.stack_id
    whole = kind == "stack"
    if whole:
        _check_stack(db, user, device)
    # Eine eigene Quelle geht der des Stacks vor und lässt diese für die übrigen Mitglieder stehen
    gone = _replaced(db, device, whole, chosen is not None)
    readings = {row.reading_id for row in [*gone, *([old] if old is not None else [])]}
    for reading in db.scalars(select(RackVlanReading).where(RackVlanReading.id.in_(readings))):
        if not visible.sees(reading):
            raise HTTPException(status_code=403, detail="Die jetzige Quelle darfst du nicht sehen.")
    if (old.reading_id if old is not None else None) != (chosen.id if chosen else None):
        by_hand_again(db, {row.id for row in mates_of(db, device)} if whole else {device.id})
    if gone:
        # Samt der Anschlüsse, die von Hand zugeordnet waren: Sie gelten nur für diese Quelle
        db.execute(delete(RackVlanSource).where(RackVlanSource.id.in_({row.id for row in gone})))
    if chosen is not None:
        if db.scalar(select(RackVlanSource.id).where(RackVlanSource.reading_id == chosen.id)):
            db.rollback()
            raise conflict("Diese Quelle gehört schon zu einem anderen Switch.")
        _add_source(db, kind, key, chosen.id)
    elif body.choice == "keine":
        _add_source(db, kind, key, None)
    else:
        link_by_serial(db)
    after = _source_text(db, _current(db, device))
    log(db, user, device, {"VLANs lesen aus": before}, {"VLANs lesen aus": after})
    details = {"vorher": before, "nachher": after, "wahl": body.choice, "stack": whole}
    audit(db, user, ip, "rack_vlans.quelle", "rack_geraet", device.id, details)


def _chosen(db: Session, visible: Visible, body: SourceIn) -> RackVlanReading | None:
    if body.reading_id is None:
        return None
    chosen = db.get(RackVlanReading, body.reading_id)
    if chosen is None or not visible.sees(chosen) or not hold_reading(db, chosen.id):
        raise HTTPException(status_code=404, detail="Diese Quelle gibt es nicht mehr.")
    return chosen


def _replaced(
    db: Session, device: RackDevice, whole: bool, with_members: bool
) -> list[RackVlanSource]:
    """Was die neue Wahl ablöst: die eigene Quelle oder die des ganzen Stacks. Bekommt der Stack
    eine neue, gehen auch die eigenen der Mitglieder: Sie gingen ihr sonst vor."""
    wanted = [RackVlanSource.device_id == device.id]
    if whole:
        wanted = [RackVlanSource.stack_id == device.stack_id]
        if with_members:
            wanted.append(RackVlanSource.device_id.in_({row.id for row in mates_of(db, device)}))
    return list(db.scalars(select(RackVlanSource).where(or_(*wanted))))


def _add_source(db: Session, kind: str, key: int, reading_id: int | None) -> None:
    db.add(
        RackVlanSource(
            device_id=key if kind == "geraet" else None,
            stack_id=key if kind == "stack" else None,
            reading_id=reading_id,
        )
    )
    db.flush()


class PortLinkIn(BaseModel):
    read_port: str = Field(min_length=1, max_length=80)
    # None: Zuordnung aufheben
    port_id: DbId | None = None


def _check_member(
    db: Session,
    user: CurrentUser,
    device: RackDevice,
    source: RackVlanSource,
    read_port: str,
    old: RackVlanPortLink | None,
) -> None:
    """In einem Stack gehört ein gelesener Anschluss zum Mitglied, das sein Name nennt, oder zu
    dem, dem er zugeordnet ist. Wer nur ein anderes pflegt, nimmt ihn nicht weg."""
    if source.stack_id is None:
        return
    number = member_of(read_port)
    named = next(
        (row for row in mates_of(db, device) if number is not None and row.stack_no == number), None
    )
    owners = {named.id: named} if named is not None else {}
    if old is not None and (named is None or named.id != device.id):
        owners |= {
            row.id: row for row in mates_of(db, device) if row.id in _devices_of(db, [old.port_id])
        }
    access = rack_access(db, user)
    if any(not access.may_edit(row.area_id) for row in owners.values()):
        raise HTTPException(
            status_code=403,
            detail="Der Anschluss gehört zu einem Switch des Stacks, den du nicht pflegst.",
        )


@router.put("/geraete/{device_id}/zuordnung")
def set_port_link(
    request: Request, device_id: DbId, body: PortLinkIn, user: BothReader, db: DbDep
) -> dict[str, int]:
    """Einen gelesenen Anschluss einmal von Hand zuordnen"""
    own_switch(db, user, device_id)
    lock_racks(db)
    db.expire_all()
    device = own_switch(db, user, device_id)
    source = _current(db, device)
    reading = db.get(RackVlanReading, source.reading_id or 0) if source is not None else None
    names = {item["port"] for item in (reading.data or {}).get("ports") or []} if reading else set()
    if source is None or body.read_port not in names:
        raise conflict("Diesen Anschluss meldet die Quelle nicht mehr. Bitte neu laden.")
    old = db.get(RackVlanPortLink, (source.id, body.read_port))
    _check_member(db, user, device, source, body.read_port, old)
    if old is not None:
        db.delete(old)
        db.flush()
    if body.port_id is not None:
        # Nur Anschlüsse dieses Switches, die VLANs haben können
        states = switch_states(db, Vlans(db), now_utc(), [device.id])
        if not states or body.port_id not in {port.id for port in states[0].own_ports}:
            raise conflict("Diesen Anschluss gibt es am Switch nicht mehr. Bitte neu laden.")
        db.execute(delete(RackVlanPortLink).where(RackVlanPortLink.port_id == body.port_id))
        db.add(
            RackVlanPortLink(source_id=source.id, read_port=body.read_port, port_id=body.port_id)
        )
    details = {"gelesen": body.read_port, "anschluss": body.port_id}
    audit(db, user, request_ip(request), "rack_vlans.zugeordnet", "rack_geraet", device.id, details)
    db.commit()
    return {"id": device_id}


# --- Gelesenes übernehmen ---------------------------------------------------------------------


@dataclass
class Offer:
    """Woraus und wofür übernommen würde: ein Switch oder alle Mitglieder seines Stacks"""

    reading: RackVlanReading
    # Schon verknüpft, sonst geschieht es beim Übernehmen
    linked: bool
    whole: bool
    states: list[SwitchState]

    def value(self, state: SwitchState) -> str:
        """Fingerabdruck dessen, was an einem Switch zu übernehmen ist"""
        text = "|".join(f"{port.port.id}:{port.value}" for port in state.offer)
        return hashlib.sha256(text.encode()).hexdigest()


def _offer(
    db: Session, user: CurrentUser, device: RackDevice, reading_id: int | None, vlans: Vlans
) -> Offer | None:
    """None: Es ist keine Quelle verknüpft, und keine ist gewählt"""
    source = _current(db, device)
    if source is not None and source.reading_id is not None:
        if reading_id is not None and reading_id != source.reading_id:
            raise conflict(CHANGED)
        reading = db.get_one(RackVlanReading, source.reading_id)
        whole = source.stack_id is not None
        states = switch_states(db, vlans, now_utc(), {row.id for row in _switch_mates(db, device)})
        same = [state for state in states if state.source is source]
        return Offer(reading, True, whole, same)
    if reading_id is None:
        return None
    chosen = db.get(RackVlanReading, reading_id)
    if chosen is None or not visible_for(db, user).sees(chosen):
        raise HTTPException(status_code=404, detail="Diese Quelle gibt es nicht mehr.")
    if db.scalar(select(RackVlanSource.id).where(RackVlanSource.reading_id == chosen.id)):
        raise conflict("Diese Quelle gehört schon zu einem anderen Switch.")
    kind, key = target_of(device, chosen.kind)
    whole = kind == "stack"
    trial = RackVlanSource(stack_id=key if whole else None, device_id=None if whole else key)
    ids = {row.id for row in _switch_mates(db, device)} if whole else {device.id}
    return Offer(
        chosen, False, whole, switch_states(db, vlans, now_utc(), ids, trial=(trial, chosen))
    )


def _switch_mates(db: Session, device: RackDevice) -> list[RackDevice]:
    return [row for row in mates_of(db, device) if row.kind == WITH_VLANS]


def _hint(
    db: Session, user: CurrentUser, state: SwitchState, switch: SwitchOut, vlans: Vlans
) -> HintOut | None:
    """Nur für Leute, die hier auch übernehmen dürfen"""
    suggested = switch.suggestion.reading_id if switch.suggestion is not None else None
    if not switch.can_edit or (state.reading is None and not switch.can_link):
        return None
    found = _offer(db, user, state.device, suggested, vlans)
    if found is None:
        return None
    access = rack_access(db, user)
    mates = mates_of(db, state.device) if found.whole and not found.linked else []
    # Verknüpfen gilt für den ganzen Stack, das darf nur, wer alle Mitglieder pflegt
    if any(not access.may_edit(row.area_id) for row in mates):
        return None
    mine = [row for row in found.states if access.may_edit(row.device.area_id)]
    counts = [len(row.offer) for row in mine if row.offer]
    return HintOut(ports=sum(counts), devices=len(counts)) if counts else None


class OfferDeviceOut(BaseModel):
    id: int
    name: str
    # Rack, sonst der Raum
    place: str
    can_edit: bool
    # Anschlüsse, an denen noch nichts steht
    ports: int
    # Fingerabdruck; kommt beim Übernehmen zurück
    value: str


class OfferPortsOut(BaseModel):
    device_id: int
    count: int
    names: list[str]


class OfferGroupOut(BaseModel):
    """Anschlüsse, die dasselbe bekämen"""

    found: SideOut
    ports: list[OfferPortsOut]
    # VLANs, die sich gleich mit anlegen lassen
    missing: list[int]
    # Warum es auch danach nicht geht; leer: geht
    problem: str


class OfferVlanOut(BaseModel):
    number: int
    name: str


class OfferOut(BaseModel):
    kind: str
    # Leer ohne das Recht im IT-Monitoring
    name: str
    reading_id: int
    linked: bool
    read_at: datetime | None
    state: State
    # Der Name des Stacks, wenn die Quelle für ihn gilt
    stack: str
    site: Ref | None
    devices: list[OfferDeviceOut]
    groups: list[OfferGroupOut]
    missing: list[OfferVlanOut]
    can_create: bool
    # Mitglieder, deren eigene Quelle beim Verknüpfen des Stacks entfällt
    replaces: list[str]


def _groups(found: Offer, vlans: Vlans) -> list[OfferGroupOut]:
    labels = Labels(vlans)
    groups: dict[tuple[Side, int | None], list[tuple[SwitchState, PortState]]] = {}
    for state in found.states:
        for port in state.offer:
            groups.setdefault((port.found, state.site_id), []).append((state, port))
    out = []
    for (side, site_id), rows in groups.items():
        state, port = rows[0]
        take = taken(port, state, vlans)
        # Ein Anschluss für „1-4094“ nennt Tausende, angelegt wird nur, was der Switch führt
        missing = sorted(set(take.missing) & state.on_switch)
        beyond = Taken(take.wanted, sorted(set(take.missing) - state.on_switch), take.unclear)
        names: dict[int, list[str]] = {}
        for own, item in rows:
            names.setdefault(own.device.id, []).append(item.name)
        out.append(
            OfferGroupOut(
                found=labels.side(side, site_id),
                ports=[
                    OfferPortsOut(device_id=key, count=len(ports), names=ports)
                    for key, ports in names.items()
                ],
                missing=missing,
                problem=beyond.problem,
            )
        )
    return sorted(out, key=lambda row: -sum(ports.count for ports in row.ports))


def _seat(device: RackDevice, racks: dict[int, Rack], rooms: dict[int, RoomRef]) -> str:
    if (rack := racks.get(device.rack_id or 0)) is not None:
        return f"Rack {rack.name}"
    room = rooms.get(device.room_id or 0)
    return room_title(room.name) if room is not None else ""


@router.get("/geraete/{device_id}/angebot")
def read_offer(
    device_id: DbId, user: BothReader, db: DbDep, reading_id: DbId | None = None
) -> OfferOut:
    """Alles Gelesene, das sich an diesem Switch oder seinem Stack eintragen ließe"""
    device = own_switch(db, user, device_id)
    vlans, access = Vlans(db), rack_access(db, user)
    found = _offer(db, user, device, reading_id, vlans)
    if found is None:
        raise conflict("Für diesen Switch ist noch keine Quelle gewählt.")
    groups = _groups(found, vlans)
    wanted = {number for group in groups for number in group.missing}
    names = {vlan[0]: vlan[1] or "" for vlan in (found.reading.data or {}).get("vlans") or []}
    rooms, racks = device_rooms(db), {row.id: row for row in db.scalars(select(Rack))}
    rack = racks.get(device.rack_id or 0)
    room = rooms.get((rack.room_id if rack else device.room_id) or 0)
    stack = db.get(RackStack, device.stack_id) if found.whole and device.stack_id else None
    can_create = net_access(db, user).any
    own = (
        set()
        if found.linked
        else {row.device_id for row in _replaced(db, device, found.whole, True)}
    )
    return OfferOut(
        kind=found.reading.kind,
        name=found.reading.name if visible_for(db, user).sees(found.reading) else "",
        reading_id=found.reading.id,
        linked=found.linked,
        read_at=found.reading.read_at,
        state=state_of(found.reading, now_utc()),
        stack=stack.name if stack is not None else "",
        site=Ref(id=room.site_id, name=room.site) if room is not None else None,
        devices=[
            OfferDeviceOut(
                id=state.device.id,
                name=state.device.name,
                place=_seat(state.device, racks, rooms),
                can_edit=access.may_edit(state.device.area_id),
                ports=len(state.offer),
                value=found.value(state),
            )
            for state in found.states
        ],
        groups=groups,
        missing=[
            OfferVlanOut(
                number=number,
                name=plain_text(names.get(number, ""), NAME_MAX) if can_create else "",
            )
            for number in sorted(wanted)
        ],
        can_create=can_create,
        replaces=sorted(row.name for row in mates_of(db, device) if row.id in own),
    )


class OfferDeviceIn(BaseModel):
    id: DbId
    value: str = Field(max_length=64)


class OfferIn(BaseModel):
    reading_id: DbId
    devices: list[OfferDeviceIn] = Field(min_length=1, max_length=MEMBERS_MAX)
    # Fehlende VLANs, die gleich mit angelegt werden
    vlans: FirewallIn | None = None


@router.post("/geraete/{device_id}/angebot")
def take_offer(
    request: Request, device_id: DbId, body: OfferIn, user: BothReader, db: DbDep
) -> dict[str, int]:
    """Verknüpft die Quelle, legt fehlende VLANs an und trägt das Gelesene an allen gewählten
    Switches ein: alles oder nichts. Was schon eingetragen ist, bleibt."""
    own_switch(db, user, device_id)
    lock_both(db)
    db.expire_all()
    device, ip = own_switch(db, user, device_id), request_ip(request)
    seen = _offer(db, user, device, body.reading_id, Vlans(db))
    if seen is None:
        raise conflict(CHANGED)
    if not seen.linked:
        _set_source(db, user, ip, device, SourceIn(choice="quelle", reading_id=body.reading_id))
    created = add_switch_vlans(db, user, ip, body.vlans) if body.vlans is not None else 0
    # Neu gelesen: mit der echten Quelle und den neuen VLANs
    vlans, access = Vlans(db), rack_access(db, user)
    found = _offer(db, user, device, body.reading_id, vlans)
    states = {state.device.id: state for state in found.states} if found is not None else {}
    chosen: Chosen = {}
    left = 0
    for item in body.devices:
        state = states.get(item.id)
        if found is None or state is None or found.value(state) != item.value:
            raise conflict(CHANGED)
        if not access.may_edit(state.device.area_id):
            raise HTTPException(status_code=403, detail=f"Der Switch {FOREIGN}.")
        ports = [port for port in state.offer if not taken(port, state, vlans).problem]
        left += len(state.offer) - len(ports)
        if ports:
            chosen[item.id] = (state, ports)
    if not chosen:
        raise conflict("Die gelesenen VLANs sind noch nicht angelegt. Leg sie zuerst an.")
    rows = [(state, port) for state, ports in chosen.values() for port in ports]
    if _rows_of(rows, vlans) > ROWS_MAX:
        raise invalid("Das sind zu viele VLANs auf einmal. Wähl weniger Switches.")
    _decide(db, user, ip, vlans, chosen, "uebernehmen")
    db.commit()
    return {"count": len(rows), "vlans": created, "left": left}


# --- Excel ------------------------------------------------------------------------------------


class ExportIn(BaseModel):
    # None: alle
    ids: list[DbId] | None = Field(default=None, max_length=MAX_IDS)


@router.post("/export")
def export_check(request: Request, body: ExportIn, user: BothReader, db: DbDep) -> Response:
    wanted = None if body.ids is None else set(body.ids)
    states = switch_states(db, Vlans(db), now_utc())
    rows: list[list[Cell]] = [
        ["Switch", "Anschluss", "Eingetragen", "Gelesen", "Gelesen am", "Stand", "Grund"]
    ]
    for state in states:
        for port in state.deviations:
            if wanted is not None and port.port.id not in wanted:
                continue
            rows.append(
                [
                    state.device.name,
                    port.name,
                    port.entered.text(),
                    port.found.text(),
                    state.reading.read_at.date()
                    if state.reading is not None and state.reading.read_at is not None
                    else None,
                    "bewusst so gelassen" if port.kept is not None else "offen",
                    port.kept.reason if port.kept is not None else None,
                ]
            )
    details = {"anzahl": len(rows) - 1}
    audit(db, user, request_ip(request), "rack_vlans.exportiert", "rack_geraet", "mehrere", details)
    db.commit()
    return download([Sheet(name="Abweichungen", rows=rows)], "vlan-abgleich.xlsx")
