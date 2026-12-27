"""Übernimmt die Access Points, die eine FortiGate verwaltet, nach jedem Abruf.

An den Plätzen ändert der Abruf nichts: Name, Lage und Zuordnung bleiben, bis eine Person sie
ändert. Fehlt ein eingezeichnetes Gerät in der FortiGate, steht das am Platz. Lässt sich die
Liste nicht lesen, heißt der Stand „unbekannt“ und nicht „fehlt“.
"""

import logging
from collections.abc import Iterable
from datetime import datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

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
)

logger = logging.getLogger(__name__)


def _drop_undrawn(db: Session, rows: Iterable[PlanDevice]) -> None:
    drawn = set(db.scalars(select(PlanPlace.device_id).where(PlanPlace.device_id.is_not(None))))
    for row in rows:
        if row.id in drawn:
            row.state = MISSING
        else:
            db.delete(row)


def _take(
    db: Session, row: PlanDevice | None, item: dict[str, Any], gate_id: int, now: datetime
) -> None:
    online = bool(item.get("online"))
    if row is None:
        row = PlanDevice(kind=ACCESS_POINT, serial=item["serial"], source=FORTIGATE)
        db.add(row)
    elif row.fortigate_id not in (None, gate_id) and row.state == ONLINE and not online:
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


def apply(db: Session, gate_id: int, found: list[dict[str, Any]] | None, now: datetime) -> None:
    """`found`: gelesene Access Points; None, wenn sie sich nicht lesen ließen."""
    lock_racks(db)
    own = list(db.scalars(select(PlanDevice).where(PlanDevice.fortigate_id == gate_id)))
    if not found:
        # Auch eine leere Liste sagt nicht sicher, dass alle weg sind: Sie kommt ebenso, wenn dem
        # Token das Leserecht fehlt oder der Controller gerade neu startet
        for row in own:
            if row.state != MISSING:
                row.state = UNKNOWN
        return
    serials = {str(item["serial"]).lower(): item for item in found}
    known = {
        row.serial.lower(): row
        for row in db.scalars(select(PlanDevice).where(func.lower(PlanDevice.serial).in_(serials)))
    }
    for serial, item in serials.items():
        _take(db, known.get(serial), item, gate_id, now)
    _drop_undrawn(db, [row for row in own if row.serial.lower() not in serials])


def sync_access_points(
    db: Session, gate_id: int, found: list[dict[str, Any]] | None, now: datetime
) -> None:
    """In eigener Transaktion nach dem Abruf: Ein Fehler hier darf ihn nicht ungültig machen."""
    try:
        apply(db, gate_id, found, now)
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("FortiGate %s: Access Points ließen sich nicht übernehmen", gate_id)


def drop_orphans(db: Session) -> None:
    """Nicht eingezeichnete Geräte einer entfernten FortiGate."""
    drawn = select(PlanPlace.device_id).where(PlanPlace.device_id.is_not(None))
    for row in db.scalars(
        select(PlanDevice).where(
            PlanDevice.source != BY_HAND,
            PlanDevice.fortigate_id.is_(None),
            PlanDevice.id.not_in(drawn),
        )
    ).all():
        db.delete(row)
    db.commit()
