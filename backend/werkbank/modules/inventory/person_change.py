"""Personenwechsel an einer Stelle: Was passiert mit den Geräten der bisherigen Person?

Geräte hängen an der Stelle. Wechselt oder geht die Person, ist deshalb nicht klar, ob das
Notebook zurückkommt, für die Nachfolge bleibt oder mitgeht. Die Werkbank rät nicht: Je Gerät ist
eine Entscheidung nötig, sonst ändert sich nichts. Das gilt für jeden Weg, der die Person einer
Stelle ändert (IT-Bestand, Lizenzverwaltung, Mehrfachbearbeitung, Vorgänge, Personalliste).

- „zurueck“: sofort eine Rückgabe für die bisherige Person, auch bei aktivem Konto. Das Gerät
  bleibt bis zum Abschluss der Rückgabe an der Stelle.
- „bleibt“: Das Gerät bleibt an der Stelle, für die Nachfolge oder an der freien Stelle.
- „mit“: Das Gerät zieht an eine andere Stelle um, auf der die Person auch steht.

Geräte, die schon in einer offenen Rückgabe stehen, sind entschieden. Ein Name ohne Konto in
Entra hat keine Rückgabe; dort fragt die Werkbank nicht nach. Geräte der Nachfolge in der
Übergabezeit (``successions.py``) sind nicht dabei.
"""

from collections.abc import Collection, Iterable
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import AfterValidator, BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from werkbank.core.bulk import BulkId
from werkbank.core.sessions import CurrentUser
from werkbank.modules.inventory.models import (
    InventoryHardware,
    InventoryKind,
    InventoryPosition,
    InventoryReturn,
    InventoryReturnItem,
)
from werkbank.modules.inventory.successions import take_over_devices

BACK: Literal["zurueck"] = "zurueck"
STAYS: Literal["bleibt"] = "bleibt"
ALONG: Literal["mit"] = "mit"
MAX_CHOICES = 10_000
# Grund in Vorschau und Meldung einer Mehrfachaktion, wenn eine Entscheidung fehlt
DEVICES_OPEN = "bei einem Gerät fehlt die Entscheidung"
# So viele Geräte nennt eine Fehlermeldung beim Namen
NAMED_MAX = 5
# Eine Reihe für alle Personenwechsel und neuen Rückgaben: So entstehen nie zwei offene
# Rückgaben für dieselbe Person, und zwei Wechsel warten nicht gegenseitig aufeinander
LOCK_NAME = "inventar:personenwechsel"


class DeviceChoice(BaseModel):
    hardware_id: BulkId
    # Person, für die entschieden wurde: Ist die Stelle inzwischen anders besetzt, gilt sie nicht
    person_oid: str = Field(min_length=36, max_length=36)
    action: Literal["zurueck", "bleibt", "mit"]
    # bei „mit“: die andere Stelle der Person
    position_id: BulkId | None = None


def _once(value: list[DeviceChoice]) -> list[DeviceChoice]:
    if len({item.hardware_id for item in value}) != len(value):
        raise ValueError("Je Gerät geht nur eine Entscheidung")
    return value


DeviceChoices = Annotated[list[DeviceChoice], Field(max_length=MAX_CHOICES), AfterValidator(_once)]


class PositionRef(BaseModel):
    id: int
    number: str
    name: str


class LeavingDevice(BaseModel):
    id: int
    name: str
    kind: str
    inventory_no: str | None
    # Nummer der offenen Rückgabe, in der das Gerät schon steht (leer: Entscheidung nötig)
    return_number: str


class PositionDevices(PositionRef):
    """Geräte einer Stelle, über die beim Wechsel der Person zu entscheiden ist."""

    person_oid: str
    person_name: str
    devices: list[LeavingDevice]
    # Andere Stellen derselben Person (für „geht mit“)
    others: list[PositionRef]


def lock_changes(db: Session) -> None:
    """Hält die Reihe bis zum Ende der Transaktion.

    Zuerst aufrufen, vor dem Lesen von Stellen und vor jeder anderen Sperre: So gilt der gelesene
    Stand bis zum Speichern, und niemand wartet mit einer Sperre in der Hand auf die Reihe.
    """
    db.execute(select(func.pg_advisory_xact_lock(func.hashtext(LOCK_NAME))))


def in_return(db: Session, hardware_ids: Collection[int]) -> dict[int, str]:
    """Nummer der offenen Rückgabe je Gerät.

    Nur wenn das Gerät noch dort ist, woher die Rückgabe es holt: Wer es von Hand umhängt, gibt
    es der nächsten Person, und für die ist wieder zu entscheiden.
    """
    if not hardware_ids:
        return {}
    rows = db.execute(
        select(InventoryReturnItem.hardware_id, InventoryReturn.number)
        .join(InventoryReturn, InventoryReturn.id == InventoryReturnItem.return_id)
        .join(InventoryHardware, InventoryHardware.id == InventoryReturnItem.hardware_id)
        .where(
            InventoryReturn.state == "offen",
            or_(
                InventoryReturnItem.position_id == InventoryHardware.position_id,
                InventoryReturnItem.loan_id.is_not(None),
            ),
            InventoryReturnItem.hardware_id.in_(set(hardware_ids)),
        )
    ).all()
    return {row[0]: row[1] for row in rows}


def devices_of(db: Session, positions: Iterable[InventoryPosition]) -> list[PositionDevices]:
    """Je Stelle mit Person und Geräten: worüber beim Wechsel zu entscheiden ist."""
    from werkbank.modules.inventory.api import STATUS_RETIRED

    rows = {row.id: row for row in positions if row.person_oid}
    if not rows:
        return []
    found: dict[int, list[tuple[InventoryHardware, str]]] = {}
    for device, kind in db.execute(
        select(InventoryHardware, InventoryKind.name)
        .join(InventoryKind, InventoryKind.id == InventoryHardware.kind_id)
        .where(
            InventoryHardware.position_id.in_(rows),
            InventoryHardware.owner_oid.is_(None),
            InventoryHardware.status != STATUS_RETIRED,
        )
        .order_by(InventoryKind.name, InventoryHardware.label, InventoryHardware.id)
    ).all():
        found.setdefault(device.position_id or 0, []).append((device, kind))
    returns = in_return(db, [device.id for items in found.values() for device, _ in items])
    people = {rows[position_id].person_oid for position_id in found}
    others: dict[str, list[PositionRef]] = {}
    for row in db.scalars(
        select(InventoryPosition)
        .where(InventoryPosition.person_oid.in_(people))
        .order_by(InventoryPosition.number)
    ):
        others.setdefault(row.person_oid or "", []).append(
            PositionRef(id=row.id, number=row.number, name=row.name)
        )
    return [
        PositionDevices(
            id=row.id,
            number=row.number,
            name=row.name,
            person_oid=row.person_oid or "",
            person_name=row.person_name,
            devices=[
                LeavingDevice(
                    id=device.id,
                    name=device.full_label,
                    kind=kind,
                    inventory_no=device.inventory_no,
                    return_number=returns.get(device.id, ""),
                )
                for device, kind in found[row.id]
            ],
            others=[ref for ref in others.get(row.person_oid or "", []) if ref.id != row.id],
        )
        for row in rows.values()
        if row.id in found
    ]


def undecided(
    db: Session, positions: Iterable[InventoryPosition], choices: Iterable[DeviceChoice]
) -> dict[int, list[str]]:
    """Stellen, an denen eine gültige Entscheidung fehlt, mit den Namen dieser Geräte.

    Alle ``positions`` werden zusammen frei; dorthin geht deshalb nichts mit.
    """
    rows = list(positions)
    leaving = {row.id for row in rows}
    given = {item.hardware_id: item for item in choices}
    result: dict[int, list[str]] = {}
    for entry in devices_of(db, rows):
        targets = {other.id for other in entry.others} - leaving
        decided = {
            (item.hardware_id, item.person_oid.lower())
            for device in entry.devices
            if (item := given.get(device.id)) is not None
            and (item.action != ALONG or item.position_id in targets)
        }
        missing = [
            device.name
            for device in entry.devices
            if not device.return_number and (device.id, entry.person_oid) not in decided
        ]
        if missing:
            result[entry.id] = missing
    return result


def named(names: list[str]) -> str:
    text = ", ".join(names[:NAMED_MAX])
    rest = len(names) - NAMED_MAX
    return f"{text} und {rest} weitere" if rest > 0 else text


def _stale() -> HTTPException:
    return HTTPException(
        status_code=409,
        detail="Die Stelle ist inzwischen anders besetzt. Lade die Seite neu.",
    )


def change_person(
    db: Session,
    user: CurrentUser,
    position: InventoryPosition,
    new_oid: str | None,
    successor: str,
    choices: Iterable[DeviceChoice],
    *,
    target: InventoryPosition | None = None,
    leaving: Collection[int] = (),
) -> dict[str, int]:
    """Vor jeder Änderung der Person aufrufen: verlangt und vollzieht die Entscheidungen.

    ``successor``: Name der neuen Person, leer für eine freie Stelle. ``target``: neue Stelle der
    Person beim Umsetzen, dann gilt „mit“ für sie. ``leaving``: Stellen, die im selben Vorgang
    auch frei werden; dorthin geht nichts mit. Liefert die Zahl der Geräte je Entscheidung.
    """
    from werkbank.modules.inventory.api import STATUS_RETIRED, add_event, position_label
    from werkbank.modules.inventory.issues import return_devices

    seen = (position.person_oid, position.person_text)
    db.flush()
    lock_changes(db)
    # Stand nach dem Warten: Ein gleichzeitiger Wechsel oder ein Löschen gilt schon
    row = db.get(
        InventoryPosition, position.id, with_for_update={"key_share": True}, populate_existing=True
    )
    if row is None:
        raise HTTPException(status_code=409, detail="Die Stelle gibt es nicht mehr.")
    if (row.person_oid, row.person_text) != seen:
        raise _stale()
    coming = (new_oid or "").lower()
    if not row.person_oid or row.person_oid == coming:
        take_over_devices(db, position.id, coming)
        return {}
    old_oid, old_name = row.person_oid, row.person_name or "die Person"
    devices = list(
        db.scalars(
            select(InventoryHardware)
            .where(
                InventoryHardware.position_id == position.id,
                # Was schon der Nachfolge gehört, betrifft die bisherige Person nicht
                InventoryHardware.owner_oid.is_(None),
                InventoryHardware.status != STATUS_RETIRED,
            )
            .order_by(InventoryHardware.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )
    # Erst danach: Ihre eigenen Geräte aus der Übergabezeit brauchen keine Entscheidung
    take_over_devices(db, position.id, coming)
    returning = in_return(db, [device.id for device in devices])
    pending = [device for device in devices if device.id not in returning]
    given = {item.hardware_id: item for item in choices}
    if any(
        given[device.id].person_oid.lower() != old_oid for device in pending if device.id in given
    ):
        raise _stale()
    missing = [device.label for device in pending if device.id not in given]
    if missing:
        raise HTTPException(
            status_code=422,
            detail=f"Wähle bei {position.number} für jedes Gerät von {old_name}, was damit "
            f"passiert. Offen: {named(missing)}.",
        )
    here = position_label(position)
    done: dict[str, int] = {}
    back: list[InventoryHardware] = []
    for device in pending:
        choice = given[device.id]
        done[choice.action] = done.get(choice.action, 0) + 1
        if choice.action == BACK:
            back.append(device)
        elif choice.action == STAYS:
            text = f"{successor} übernimmt von {old_name}" if successor else "Stelle jetzt frei"
            add_event(db, device.id, user, f"Bleibt an {here}: {text}")
        else:
            other = target or _other(db, choice.position_id, old_oid, position.id, leaving)
            device.position_id = other.id
            add_event(
                db, device.id, user, f"Zuordnung: {here} → {position_label(other)} (geht mit)"
            )
    if back:
        return_devices(db, old_oid, old_name, user, [(item.id, position.id, None) for item in back])
    return done


def _other(
    db: Session, position_id: int | None, oid: str, own_id: int, leaving: Collection[int]
) -> InventoryPosition:
    """Die andere Stelle der Person; sie muss auch nach dem Vorgang dort stehen."""
    row = (
        db.get(
            InventoryPosition,
            position_id,
            with_for_update={"key_share": True},
            populate_existing=True,
        )
        if position_id is not None
        else None
    )
    if row is None or row.id == own_id or row.person_oid != oid or row.id in leaving:
        raise HTTPException(
            status_code=422,
            detail="Mitgehen kann ein Gerät nur an eine andere Stelle, auf der die Person bleibt.",
        )
    return row
