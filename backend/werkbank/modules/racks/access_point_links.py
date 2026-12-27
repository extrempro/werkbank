"""Access Points und ihr Anschluss am Patchfeld, dazu Angaben und Verlauf eines Platzes."""

from collections.abc import Collection

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.sessions import CurrentUser
from werkbank.modules.racks.cables import port_refs
from werkbank.modules.racks.common import area_name, audit, changes_of
from werkbank.modules.racks.models import RackPort, RackPortGroup
from werkbank.modules.racks.plan_models import PlanDevice, PlanPlace, PlanPlaceHistory

AUDIT_TYPE = "access_point"
PORT_FIELD = "Anschluss"


def device_text(row: PlanDevice | None) -> str:
    """„FortiAP 231F, FP231F0000000001“; leer ohne Gerät"""
    if row is None:
        return ""
    return ", ".join(part for part in (row.model, row.serial) if part)


def port_title(db: Session, port_id: int | None) -> str:
    found = port_refs(db, RackPort.id == port_id) if port_id is not None else []
    return found[0].title if found else ""


def _percent(value: float) -> str:
    return f"{value:g}".replace(".", ",")


def place_values(db: Session, row: PlanPlace) -> dict[str, str]:
    device = db.get(PlanDevice, row.device_id) if row.device_id is not None else None
    lage = (
        f"{_percent(row.x)} % von links, {_percent(row.y)} % von oben"
        if row.x is not None and row.y is not None
        else ""
    )
    return {
        "Name": row.name,
        "Lage": lage,
        "Bereich": area_name(db, row.area_id),
        "Gerät": device_text(device),
        PORT_FIELD: port_title(db, row.port_id),
        "Braucht PoE": "ja" if row.needs_poe else "nein",
        "Notiz": row.note,
    }


def log_place(
    db: Session,
    user: CurrentUser,
    row: PlanPlace,
    before: dict[str, str] | None,
    after: dict[str, str],
) -> bool:
    """Verlauf; ohne Änderung kein Eintrag. Sagt, ob sich etwas geändert hat."""
    changes = changes_of(before, after)
    if before is not None and not changes:
        return False
    db.add(
        PlanPlaceHistory(
            place_id=row.id,
            action="angelegt" if before is None else "geaendert",
            changes=changes,
            by=user.display_name[:200],
            by_id=user.user_id,
        )
    )
    row.updated_by = user.display_name[:200]
    row.updated_by_id = user.user_id
    return True


def release_ports(
    db: Session, user: CurrentUser, ip: str | None, port_ids: Collection[int], reason: str
) -> None:
    """Löst Access Points von Anschlüssen, die gleich wegfallen. `lock_racks` hält der Aufrufer."""
    for row in db.scalars(select(PlanPlace).where(PlanPlace.port_id.in_(port_ids))).all():
        title = port_title(db, row.port_id)
        row.port_id = None
        log_place(db, user, row, {PORT_FIELD: title}, {PORT_FIELD: ""})
        details = {"grund": reason, "name": row.name, "anschluss": title}
        audit(db, user, ip, "access_point.anschluss_geloest", AUDIT_TYPE, row.id, details)
    db.flush()


def release_devices(
    db: Session, user: CurrentUser, ip: str | None, device_ids: Collection[int], reason: str
) -> None:
    """Dasselbe für alle Anschlüsse dieser Rack-Geräte, vor dem Löschen."""
    ports = db.scalars(
        select(RackPort.id)
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .join(PlanPlace, PlanPlace.port_id == RackPort.id)
        .where(RackPortGroup.device_id.in_(device_ids))
    ).all()
    release_ports(db, user, ip, ports, reason)
