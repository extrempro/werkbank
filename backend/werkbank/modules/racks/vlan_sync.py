"""Auftrag im Hintergrund: Switches mit ihrer Quelle verknüpfen, Gelesenes an umgestellten
Switches übernehmen (vlan_auto.py), neue Abweichungen merken.

Gelesen wird in den Abrufen von Zabbix und FortiGate.
Glocke und Aufgaben zeigen, was dieser Auftrag gemerkt hat.
"""

import uuid
from collections import defaultdict
from collections.abc import Collection, Iterable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any
from urllib.parse import quote

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.models import User, UserPermissionProfile
from werkbank.core.notifications import Event
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.tasks import TaskItem, counted
from werkbank.modules.network.models import NetArea, NetAreaGrant
from werkbank.modules.racks.common import NETZ_ROLES, RACK_ROLES, lock_racks, rack_access
from werkbank.modules.racks.models import RackDevice, RackPort, RackPortGroup
from werkbank.modules.racks.port_vlans import WITH_VLANS
from werkbank.modules.racks.vlan_auto import follow_all
from werkbank.modules.racks.vlan_compare import PortState, Vlans, switch_states
from werkbank.modules.racks.vlan_links import link_by_serial
from werkbank.modules.racks.vlan_models import RackVlanDecision, RackVlanFinding, RackVlanReading

VLAN_SYNC = "racks.vlan_abgleich"
VLAN_SYNC_INTERVAL = timedelta(minutes=10)
LINK = "/bestand/netz/vlans/abgleich"
LOCK_WAIT_SECONDS = 60
DEVICES_AT_ONCE = 25


@dataclass
class _Changes:
    """Was sich an den gemerkten Abweichungen ändern müsste"""

    new: list[PortState] = field(default_factory=list)
    moved: list[PortState] = field(default_factory=list)
    # Anschlüsse ohne offene Abweichung
    gone: set[int] = field(default_factory=set)
    # „Bewusst so gelassen“, aber eine Seite hat sich seitdem geändert
    over: set[int] = field(default_factory=set)
    devices: set[int] = field(default_factory=set)


def _changes(db: Session, now: datetime, device_ids: Collection[int] | None = None) -> _Changes:
    """Ist der Stand eines Switches gerade nicht zu gebrauchen, bleibt Bekanntes stehen: Sonst
    käme dieselbe Abweichung danach noch einmal."""
    known = {row.port_id: row.value for row in db.scalars(select(RackVlanFinding))}
    kept = {
        row.port_id: row
        for row in db.scalars(select(RackVlanDecision).where(RackVlanDecision.active.is_(True)))
    }
    out = _Changes()
    for state in switch_states(db, Vlans(db), now, device_ids):
        if state.reading is not None and not state.usable and state.entered:
            continue
        own = {port.id for port in state.own_ports}
        before = len(out.new), len(out.moved), len(out.gone), len(out.over)
        open_ports = {port.port.id: port for port in state.deviations if port.kept is None}
        for port_id, port in open_ports.items():
            if port_id not in known:
                out.new.append(port)
            elif known[port_id] != port.value:
                out.moved.append(port)
        out.gone |= (own & set(known)) - set(open_ports)
        if state.usable:
            still = {port.port.id for port in state.deviations if port.kept is not None}
            out.over |= {kept[port_id].id for port_id in (own & set(kept)) - still}
        if before != (len(out.new), len(out.moved), len(out.gone), len(out.over)):
            out.devices.add(state.device.id)
    return out


def refresh_findings(db: Session, now: datetime) -> None:
    """Merkt neue Abweichungen und vergisst erledigte. Gerechnet wird ohne Sperre; geschrieben nur
    für Switches mit Änderungen, in kleinen Schritten und unter der Sperre neu geprüft: Vielleicht
    hat inzwischen jemand entschieden oder den Switch gelöscht."""
    if (
        db.scalar(select(RackVlanFinding.port_id).limit(1)) is None
        and db.scalar(select(RackVlanReading.id).limit(1)) is None
    ):
        return
    # Kein Switch mehr: Seine Anschlüsse kommen im Vergleich nicht mehr vor
    db.execute(
        delete(RackVlanFinding).where(
            RackVlanFinding.port_id.in_(
                select(RackPort.id)
                .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
                .join(RackDevice, RackDevice.id == RackPortGroup.device_id)
                .where(RackDevice.kind != WITH_VLANS)
            )
        )
    )
    devices = sorted(_changes(db, now).devices)
    db.commit()
    for start in range(0, len(devices), DEVICES_AT_ONCE):
        lock_racks(db, LOCK_WAIT_SECONDS)
        db.expire_all()
        _write(db, _changes(db, now, devices[start : start + DEVICES_AT_ONCE]), now)
        db.commit()


def _write(db: Session, found: _Changes, now: datetime) -> None:
    db.add_all(
        RackVlanFinding(port_id=port.port.id, value=port.value, since=now) for port in found.new
    )
    for port in found.moved:
        db.execute(
            update(RackVlanFinding)
            .where(RackVlanFinding.port_id == port.port.id)
            .values(value=port.value, since=now, quiet=False)
        )
    if found.gone:
        db.execute(delete(RackVlanFinding).where(RackVlanFinding.port_id.in_(found.gone)))
    if found.over:
        # Kommt derselbe Stand später wieder, entscheidet neu eine Person
        db.execute(
            update(RackVlanDecision).where(RackVlanDecision.id.in_(found.over)).values(active=False)
        )
    db.flush()


def vlan_sync_job(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    if db.scalar(select(RackVlanReading.id).limit(1)) is not None:
        lock_racks(db, LOCK_WAIT_SECONDS)
        link_by_serial(db)
        db.commit()
        follow_all(db, now_utc())
    refresh_findings(db, now_utc())


# --- Glocke -----------------------------------------------------------------------------------


class Maintainers:
    """Wer den Abgleich eines Switches bearbeiten darf, nach den Rollen der letzten Anmeldung"""

    def __init__(self, db: Session) -> None:
        self.legacy = db.scalar(select(NetArea.id).limit(1)) is None
        self.roles = {
            user_id: set(roles or ())
            for user_id, roles in db.execute(select(User.id, User.last_roles)).all()
        }
        profiles: dict[int, set[uuid.UUID]] = defaultdict(set)
        for user_id, profile_id in db.execute(
            select(UserPermissionProfile.user_id, UserPermissionProfile.profile_id)
        ).all():
            profiles[profile_id].add(user_id)
        self.areas: dict[int, set[uuid.UUID]] = defaultdict(set)
        for grant in db.scalars(select(NetAreaGrant)):
            if grant.user_id is not None:
                self.areas[grant.area_id].add(grant.user_id)
            elif grant.profile_id is not None:
                self.areas[grant.area_id] |= profiles[grant.profile_id]

    def of(self, area_id: int | None) -> frozenset[uuid.UUID]:
        out = set()
        for user_id, roles in self.roles.items():
            if not roles & set(NETZ_ROLES) or not roles & set(RACK_ROLES):
                continue
            if (
                Role.RACKS_ADMIN in roles
                or (self.legacy and Role.RACKS_EDITOR in roles)
                or user_id in self.areas.get(area_id or 0, ())
            ):
                out.add(user_id)
        return frozenset(out)


def vlan_notifications(db: Session, settings: Settings, now: datetime) -> Iterable[Event]:
    """Ein Ereignis je Switch und Zeitpunkt, an dem Abweichungen dazukamen. Auch ältere Zeitpunkte
    werden weiter genannt, damit ihre Marke nicht verfällt."""
    groups: dict[tuple[int, datetime], int] = defaultdict(int)
    devices: dict[int, tuple[str, int | None]] = {}
    for device_id, name, area_id, since in db.execute(
        select(RackDevice.id, RackDevice.name, RackDevice.area_id, RackVlanFinding.since)
        .select_from(RackVlanFinding)
        .join(RackPort, RackPort.id == RackVlanFinding.port_id)
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .join(RackDevice, RackDevice.id == RackPortGroup.device_id)
        .where(RackVlanFinding.quiet.is_(False))
    ).all():
        devices[device_id] = name, area_id
        groups[device_id, since] += 1
    if not groups:
        return
    people = Maintainers(db)
    for (device_id, since), count in sorted(groups.items()):
        name, area_id = devices[device_id]
        what = counted(count, "neue Abweichung", "neue Abweichungen")
        yield Event(
            kind="racks.vlan_abweichung",
            key=f"{device_id}-{int(since.timestamp())}",
            title=f"Switch „{name}“: {count} {what} bei den VLANs",
            link=f"{LINK}?suche={quote(name, safe='')}",
            user_ids=people.of(area_id),
        )


# --- Aufgaben ---------------------------------------------------------------------------------


def vlan_tasks(db: Session, user: CurrentUser, settings: Settings) -> list[TaskItem]:
    """Offene Abweichungen an Switches, die die Person pflegt"""
    if not user.has_any_role(*RACK_ROLES) or not user.has_any_role(*NETZ_ROLES):
        return []
    access = rack_access(db, user)
    if not access.any:
        return []
    device_ids = {
        device_id
        for device_id, area_id in db.execute(
            select(RackDevice.id, RackDevice.area_id)
            .join(RackPortGroup, RackPortGroup.device_id == RackDevice.id)
            .join(RackPort, RackPort.group_id == RackPortGroup.id)
            .join(RackVlanFinding, RackVlanFinding.port_id == RackPort.id)
            .distinct()
        ).all()
        if access.may_edit(area_id)
    }
    if not device_ids:
        return []
    # Neu gerechnet: Vielleicht ist gerade etwas davon erledigt oder der Stand zu alt
    count = sum(
        port.kept is None
        for state in switch_states(db, Vlans(db), now_utc(), device_ids)
        for port in state.deviations
    )
    if not count:
        return []
    return [
        TaskItem(
            module="IT-Bestand",
            area="Netz",
            title=counted(count, "VLAN-Abweichung klären", "VLAN-Abweichungen klären"),
            subtitle="Ein Switch meldet etwas anderes, als eingetragen ist",
            link=f"{LINK}?filter=meine",
            count=count,
        )
    ]
