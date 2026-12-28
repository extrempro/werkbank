"""Auftrag im Hintergrund: Switches mit ihrer Quelle verknüpfen, neue Abweichungen merken.

Gelesen wird in den Abrufen von Zabbix und FortiGate; hier wird nur verknüpft und verglichen.
Glocke und Aufgaben zeigen, was dieser Auftrag gemerkt hat.
"""

import uuid
from collections import defaultdict
from collections.abc import Iterable
from datetime import datetime, timedelta
from typing import Any
from urllib.parse import quote

from sqlalchemy import delete, select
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
from werkbank.modules.racks.vlan_compare import Vlans, switch_states
from werkbank.modules.racks.vlan_links import link_by_serial
from werkbank.modules.racks.vlan_models import RackVlanFinding, RackVlanReading

VLAN_SYNC = "racks.vlan_abgleich"
VLAN_SYNC_INTERVAL = timedelta(minutes=10)
LINK = "/bestand/netz/vlans/abgleich"
LOCK_WAIT_SECONDS = 60


def refresh_findings(db: Session, now: datetime) -> int:
    """Merkt neue Abweichungen und vergisst erledigte. Ist der Stand eines Switches gerade nicht
    zu gebrauchen, bleibt Bekanntes stehen: Sonst käme dieselbe Abweichung danach noch einmal."""
    known = {row.port_id: row for row in db.scalars(select(RackVlanFinding))}
    if not known and db.scalar(select(RackVlanReading.id).limit(1)) is None:
        return 0
    waiting: set[int] = set()
    seen: set[int] = set()
    for state in switch_states(db, Vlans(db), now):
        if state.reading is not None and not state.usable and state.entered:
            waiting |= {port.id for port in state.own_ports}
            continue
        for port in state.deviations:
            if port.kept is not None:
                continue
            seen.add(port.port.id)
            row = known.get(port.port.id)
            if row is None:
                db.add(RackVlanFinding(port_id=port.port.id, value=port.value, since=now))
            elif row.value != port.value:
                row.value, row.since, row.quiet = port.value, now, False
    gone = set(known) - seen - waiting
    if gone:
        db.execute(delete(RackVlanFinding).where(RackVlanFinding.port_id.in_(gone)))
    db.flush()
    return len(seen)


def vlan_sync_job(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    if db.scalar(select(RackVlanReading.id).limit(1)) is not None:
        lock_racks(db, LOCK_WAIT_SECONDS)
        link_by_serial(db)
        db.commit()
    refresh_findings(db, now_utc())
    db.commit()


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
