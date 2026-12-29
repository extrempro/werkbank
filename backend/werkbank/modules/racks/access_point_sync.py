"""Übernimmt die Access Points, die eine FortiGate verwaltet, nach jedem Abruf.

An den Plätzen ändert der Abruf nichts: Name, Lage und Zuordnung bleiben, bis eine Person sie
ändert. Fehlt ein eingezeichnetes Gerät in der FortiGate, steht das am Platz. Lässt sich die
Liste nicht lesen, heißt der Stand „unbekannt“ und nicht „fehlt“.
"""

import logging
from collections.abc import Iterable
from datetime import datetime
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, undefer

from werkbank.modules.monitoring.fortigate.models import FgDevice
from werkbank.modules.racks.common import lock_racks
from werkbank.modules.racks.plan_models import (
    ACCESS_POINT,
    BY_HAND,
    FORTIGATE,
    MISSING,
    OFFLINE,
    ONLINE,
    UNKNOWN,
    PlanDevice,
    PlanPlace,
    PlanSsid,
)

logger = logging.getLogger(__name__)
# Im Hintergrund darf es dauern: Ein Import hält die Sperre bis zu 45 Sekunden
SYNC_WAIT_SECONDS = 60


def _drop_undrawn(db: Session, rows: Iterable[PlanDevice]) -> None:
    drawn = set(db.scalars(select(PlanPlace.device_id).where(PlanPlace.device_id.is_not(None))))
    for row in rows:
        if row.id in drawn:
            row.state = MISSING
        else:
            db.delete(row)


def _take(
    db: Session,
    row: PlanDevice | None,
    item: dict[str, Any],
    gate_id: int,
    running: set[int],
    now: datetime,
    wlan: dict[str, Any] | None,
) -> None:
    online = bool(item.get("online"))
    if row is None:
        row = PlanDevice(kind=ACCESS_POINT, serial=item["serial"], source=FORTIGATE)
        db.add(row)
    elif row.fortigate_id in running - {gate_id} and row.state == ONLINE and not online:
        # Läuft schon an einer anderen FortiGate, hier steht nur noch der alte Eintrag
        return
    # Von Hand eingetragen und jetzt auch in der FortiGate: Ab jetzt gilt, was sie meldet
    row.source = FORTIGATE
    row.fortigate_id = gate_id
    row.name = str(item.get("name") or "")
    row.model = str(item.get("model") or "") or row.model
    row.firmware = str(item.get("firmware") or "")
    row.state = ONLINE if online else OFFLINE
    row.seen_at = now
    if wlan is not None:
        # Ließen sich nur die SSIDs nicht lesen, gelten die bisherigen weiter
        ssids = wlan["ssids"] if wlan["ssids"] is not None else (row.wlan or {}).get("ssids")
        row.wlan = {**wlan, "ssids": ssids}


def _take_ssids(db: Session, gate_id: int, found: list[dict[str, Any]]) -> None:
    """Was RADIUS vergibt, haben Menschen hinterlegt: Das bleibt, solange es die SSID gibt."""
    known = {
        row.name: row
        for row in db.scalars(select(PlanSsid).where(PlanSsid.fortigate_id == gate_id))
    }
    for item in found:
        row = known.pop(item["name"], None)
        if row is None:
            row = PlanSsid(fortigate_id=gate_id, name=item["name"])
            db.add(row)
        for key in ("ssid", "bridge", "vlan", "pool", "radius", "named", "schedule"):
            setattr(row, key, item[key])
    for row in known.values():
        db.delete(row)


def apply(
    db: Session,
    gate_id: int,
    found: list[dict[str, Any]] | None,
    now: datetime,
    wlan: dict[str, Any] | None = None,
) -> None:
    """`found`: gelesene Access Points; None, wenn sie sich nicht lesen ließen. `wlan`: ihre SSIDs
    und ihr Betrieb."""
    lock_racks(db, SYNC_WAIT_SECONDS)
    own = list(db.scalars(select(PlanDevice).where(PlanDevice.fortigate_id == gate_id)))
    if not found:
        # Auch eine leere Liste sagt nicht sicher, dass alle weg sind: Sie kommt ebenso, wenn dem
        # Token das Leserecht fehlt oder der Controller gerade neu startet
        for row in own:
            if row.state != MISSING:
                row.state = UNKNOWN
        return
    # Steht ein Gerät doppelt in der Liste, gilt der Eintrag, der online ist
    serials = {
        str(item["serial"]).lower(): item
        for item in sorted(found, key=lambda item: bool(item.get("online")))
    }
    running = set(db.scalars(select(FgDevice.id).where(FgDevice.enabled.is_(True))))
    known = {
        row.serial.lower(): row
        for row in db.scalars(
            select(PlanDevice)
            .where(func.lower(PlanDevice.serial).in_(serials))
            .options(undefer(PlanDevice.wlan))
        )
    }
    points = wlan["points"] if wlan is not None else {}
    for serial, item in serials.items():
        _take(db, known.get(serial), item, gate_id, running, now, points.get(serial))
    # Eine leere Liste kann auch fehlendes Leserecht heißen, dann bleibt alles, wie es ist
    if wlan is not None and wlan["ssids"]:
        try:
            with db.begin_nested():
                _take_ssids(db, gate_id, wlan["ssids"])
        except SQLAlchemyError as error:
            # Die Access Points selbst gelten trotzdem
            logger.warning(
                "FortiGate %s: SSIDs nicht übernommen (%s)", gate_id, type(error).__name__
            )
    _drop_undrawn(db, [row for row in own if row.serial.lower() not in serials])


def sync_access_points(
    db: Session,
    gate_id: int,
    found: list[dict[str, Any]] | None,
    now: datetime,
    wlan: dict[str, Any] | None = None,
) -> None:
    """In eigener Transaktion nach dem Abruf: Ein Fehler hier darf ihn nicht ungültig machen."""
    try:
        apply(db, gate_id, found, now, wlan)
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("FortiGate %s: Access Points ließen sich nicht übernehmen", gate_id)
        # Ein alter Stand darf nicht als aktuell gelten
        db.execute(
            update(PlanDevice)
            .where(PlanDevice.fortigate_id == gate_id, PlanDevice.state.in_((ONLINE, OFFLINE)))
            .values(state=UNKNOWN)
        )
        db.commit()


def drop_orphans(db: Session) -> None:
    """Nicht eingezeichnete Geräte einer entfernten FortiGate."""
    drawn = select(PlanPlace.device_id).where(PlanPlace.device_id.is_not(None))
    orphans = select(PlanDevice).where(
        PlanDevice.source != BY_HAND,
        PlanDevice.fortigate_id.is_(None),
        PlanDevice.id.not_in(drawn),
    )
    if db.scalars(orphans.limit(1)).first() is None:
        return
    try:
        # Unter der Sperre noch einmal lesen: Eins davon kann gerade eingezeichnet worden sein
        lock_racks(db, SYNC_WAIT_SECONDS)
        for row in db.scalars(orphans).all():
            db.delete(row)
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("FortiGate: Alte Access Points ließen sich nicht aufräumen")
