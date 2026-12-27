"""Nachfolge an einer besetzten Stelle: In der Übergabezeit gibt es zwei Personen.

An der Stelle steht weiter genau eine, die bisherige; sie bleibt bis zum Wechsel zuständig. Die
neue steht im offenen Eintritt (``InventoryEntry.succession``). Geräte, die sie in dieser Zeit
bekommt, tragen ihren Vermerk (``InventoryHardware.owner_oid``): Sonst forderte der Austritt der
bisherigen Person sie zurück. Den Wechsel macht immer ein Mensch.
"""

from collections.abc import Iterable

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from werkbank.modules.inventory.models import (
    InventoryEntry,
    InventoryEntryTask,
    InventoryHardware,
    InventoryPosition,
)


def running(db: Session, position_ids: Iterable[int] | None = None) -> list[InventoryEntry]:
    """Offene Eintritte, deren Person die Stelle noch übernehmen wird; je Stelle höchstens einer."""
    handed_over = select(InventoryEntryTask.entry_id).where(
        InventoryEntryTask.kind == "wechsel", InventoryEntryTask.done_at.is_not(None)
    )
    query = (
        select(InventoryEntry)
        .join(InventoryPosition, InventoryPosition.id == InventoryEntry.position_id)
        .where(
            InventoryEntry.succession.is_(True),
            InventoryEntry.state == "offen",
            InventoryEntry.id.not_in(handed_over),
            or_(
                InventoryEntry.person_oid.is_(None),
                InventoryPosition.person_oid.is_distinct_from(InventoryEntry.person_oid),
            ),
        )
        .order_by(InventoryEntry.id)
    )
    if position_ids is not None:
        query = query.where(InventoryEntry.position_id.in_(set(position_ids)))
    return list(db.scalars(query))


def successor_oid(db: Session, position_id: int) -> str | None:
    """Bestätigtes Konto der Nachfolge an dieser Stelle."""
    return next((row.person_oid for row in running(db, [position_id])), None)


def by_account(db: Session) -> dict[str, int]:
    """Konto der Nachfolge → Stelle."""
    return {
        row.person_oid: row.position_id
        for row in running(db)
        if row.person_oid is not None and row.position_id is not None
    }


def shared_positions(db: Session) -> set[int]:
    """Stellen mit Übergabezeit: Beide Personen brauchen eine Lizenz.

    Geht die bisherige vor dem ersten Tag der neuen, reicht eine.
    """
    return set(
        db.scalars(
            select(InventoryPosition.id).where(
                InventoryPosition.id.in_(
                    [
                        row.position_id
                        for row in running(db)
                        if row.leave_on is None or row.leave_on >= row.first_day
                    ]
                ),
                or_(InventoryPosition.person_oid.is_not(None), InventoryPosition.person_text != ""),
            )
        )
    )


def owners(db: Session) -> dict[str, str]:
    """Personen, denen Geräte an einer fremden Stelle gehören (Konto → Name)."""
    rows = db.execute(
        select(InventoryHardware.owner_oid, InventoryHardware.owner_name)
        .where(InventoryHardware.owner_oid.is_not(None))
        .distinct()
    )
    return {oid: name for oid, name in rows if oid is not None}


def take_over_devices(db: Session, position_id: int, oid: str) -> None:
    """Die Person steht jetzt selbst an der Stelle: Der Vermerk an ihren Geräten entfällt."""
    for device in db.scalars(
        select(InventoryHardware).where(
            InventoryHardware.position_id == position_id, InventoryHardware.owner_oid == oid
        )
    ):
        device.owner_oid, device.owner_name = None, ""
