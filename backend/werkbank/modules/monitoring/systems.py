"""Zabbix, FortiGate und NetBird für „Stand der Systeme“ auf der Startseite.

Gezählt wird nur in den Monitoring- und NetBird-Bereichen, die die Person lesen darf.
"""

from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.systems import SystemItem
from werkbank.modules.monitoring.fortigate.collector import last_run as fortigate_run
from werkbank.modules.monitoring.fortigate.config import load_settings as fortigate_settings
from werkbank.modules.monitoring.fortigate.models import FgDevice, FgSnapshot
from werkbank.modules.monitoring.netbird.areas import readable
from werkbank.modules.monitoring.netbird.collector import (
    NETBIRD_JOB_INTERVAL,
    last_run,
    latest_state,
)
from werkbank.modules.monitoring.netbird.config import load_settings as netbird_settings
from werkbank.modules.monitoring.netbird.hints import CRITICAL, all_hints
from werkbank.modules.monitoring.zabbix.api import data_state
from werkbank.modules.monitoring.zabbix.areas import ROLE_READ, scope_for
from werkbank.modules.monitoring.zabbix.models import ZbxHost, ZbxProblem

ZABBIX_LINK = "/monitoring/zabbix"
FORTIGATE_LINK = "/monitoring/fortigate"
NETBIRD_LINK = "/monitoring/netbird"
OUTDATED = "Stand veraltet"
# Ab dieser Stufe („Hoch“) ist ein Problem in Zabbix eine Störung
SEVERE = 4
SEVERITIES = {
    5: "Katastrophe",
    4: "Hoch",
    3: "Durchschnitt",
    2: "Warnung",
    1: "Information",
    0: "Nicht klassifiziert",
}


def zabbix_systems(db: Session, user: CurrentUser, settings: Settings) -> list[SystemItem]:
    """Offene Probleme und nicht erreichbare Hosts, wie in der Übersicht von Zabbix."""
    if not user.has_any_role(Role.MONITORING_READER):
        return []
    try:
        scope = scope_for(db, user, "", ROLE_READ)
    except HTTPException:
        # Kein Monitoring-Bereich freigegeben: Auch die Übersicht bleibt zu
        return []
    state = data_state(db, user)
    if not state.configured or state.data_at is None:
        return []
    if state.stale:
        return [SystemItem("Zabbix", ZABBIX_LINK, "todo", OUTDATED, at=state.data_at)]
    levels = [
        severity
        for hostid, severity in db.execute(
            select(ZbxProblem.hostid, ZbxProblem.severity).where(ZbxProblem.suppressed.is_(False))
        )
        if scope.has(hostid)
    ]
    down = sum(
        1
        for hostid in db.scalars(
            select(ZbxHost.hostid).where(
                ZbxHost.monitored.is_(True),
                ZbxHost.reachable.is_(False),
                ZbxHost.in_maintenance.is_(False),
            )
        )
        if scope.has(hostid)
    )
    parts = [
        f"{levels.count(level)} {SEVERITIES.get(level, level)}"
        for level in sorted(set(levels), reverse=True)
    ]
    unreachable = "1 Host nicht erreichbar" if down == 1 else f"{down} Hosts nicht erreichbar"
    note = " · ".join(part for part in (", ".join(parts), unreachable if down else "") if part)
    if not note:
        return [SystemItem("Zabbix", ZABBIX_LINK, at=state.data_at)]
    count = len(levels)
    return [
        SystemItem(
            "Zabbix",
            ZABBIX_LINK,
            "bad" if any(level >= SEVERE for level in levels) else "todo",
            ("1 Problem" if count == 1 else f"{count} Probleme") if count else "ansehen",
            note,
            state.data_at,
        )
    ]


def fortigate_systems(db: Session, user: CurrentUser, settings: Settings) -> list[SystemItem]:
    """Ob der letzte Abruf jedes Geräts geklappt hat und der Stand frisch ist."""
    if not user.has_any_role(Role.FORTIGATE_READER):
        return []
    devices = db.scalars(select(FgDevice).where(FgDevice.enabled.is_(True))).all()
    ids = [device.id for device in devices]
    # Nur die Zeit des jüngsten Stands, nicht die ganze Konfiguration
    seen = [
        at
        for at in db.scalars(
            select(func.max(FgSnapshot.seen_at))
            .where(FgSnapshot.device_id.in_(ids))
            .group_by(FgSnapshot.device_id)
        )
        if at is not None
    ]
    if not seen:
        return []
    runs = {device.name: fortigate_run(db, device.id) for device in devices}
    failed = [name for name, run in runs.items() if run is not None and not run.ok]
    if failed:
        text = "Abruf fehlgeschlagen"
        note = failed[0] if len(failed) == 1 else f"{len(failed)} von {len(devices)} Geräten"
        return [SystemItem("FortiGate", FORTIGATE_LINK, "todo", text, note, min(seen))]
    interval = timedelta(minutes=fortigate_settings(db).interval_minutes)
    return [_fresh("FortiGate", FORTIGATE_LINK, min(seen), interval)]


def netbird_systems(db: Session, user: CurrentUser, settings: Settings) -> list[SystemItem]:
    """Netze und Dienste mit kritischem Hinweis, nur in den eigenen NetBird-Bereichen."""
    config = netbird_settings(db)
    if not user.has_any_role(Role.NETBIRD_READER) or not (config.url and config.token_set):
        return []
    state = latest_state(db)
    if state is None:
        return []
    try:
        scope = readable(db, user, state.data)
    except HTTPException:
        return []
    run = last_run(db)
    if run is not None and not run.ok:
        text = "Abruf fehlgeschlagen"
        return [SystemItem("NetBird", NETBIRD_LINK, "todo", text, at=state.fetched_at)]
    found = [
        hint
        for hint in all_hints(state.data, now_utc())
        if hint.level == CRITICAL and scope.has_subject(hint.subject)
    ]
    if found:
        count = len(found)
        return [
            SystemItem(
                "NetBird",
                NETBIRD_LINK,
                "bad",
                "1 Problem" if count == 1 else f"{count} Probleme",
                found[0].title if count == 1 else f"{found[0].title} und {count - 1} weitere",
                state.fetched_at,
            )
        ]
    return [_fresh("NetBird", NETBIRD_LINK, state.fetched_at, NETBIRD_JOB_INTERVAL)]


def _fresh(name: str, link: str, at: datetime, interval: timedelta) -> SystemItem:
    """Ohne Befund, es sei denn, drei Abrufe fehlen: Dann wäre „in Ordnung“ geraten."""
    if now_utc() - at > 3 * interval:
        return SystemItem(name, link, "todo", OUTDATED, at=at)
    return SystemItem(name, link, at=at)
